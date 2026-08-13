import {
  WORKBOOK_DOCUMENT_VERSION,
  workbookDocumentSchema,
  workbookGenerateRequestSchema,
  type WorkbookCell,
  type WorkbookCellStyle,
  type WorkbookCellValue,
  type WorkbookDocument,
  type WorkbookGenerateRequest,
  type WorkbookSheet,
  type WorkbookSourceTable,
} from "@/lib/workbook-types";

const DEFAULT_THEME = {
  primary: "#4F46E5",
  accent: "#14B8A6",
  danger: "#DC2626",
  surface: "#F8FAFC",
  text: "#0F172A",
} as const;

const TITLE_STYLE: WorkbookCellStyle = {
  fontFamily: "Aptos Display",
  fontSize: 20,
  bold: true,
  fontColor: "#0F172A",
  fillColor: "#EEF2FF",
  verticalAlign: "center",
};

const HEADER_STYLE: WorkbookCellStyle = {
  fontFamily: "Aptos",
  fontSize: 11,
  bold: true,
  fontColor: "#FFFFFF",
  fillColor: "#4F46E5",
  horizontalAlign: "center",
  verticalAlign: "center",
  wrapText: true,
  borderBottom: "medium",
};

const LABEL_STYLE: WorkbookCellStyle = {
  bold: true,
  fontColor: "#334155",
  fillColor: "#F1F5F9",
};

const INPUT_STYLE: WorkbookCellStyle = {
  fontColor: "#1D4ED8",
  fillColor: "#EFF6FF",
};

const FORMULA_STYLE: WorkbookCellStyle = {
  fontColor: "#0F172A",
  fillColor: "#F8FAFC",
};

const TOTAL_STYLE: WorkbookCellStyle = {
  bold: true,
  fontColor: "#0F172A",
  fillColor: "#E2E8F0",
  borderBottom: "double",
};

export type WorkbookScenario = WorkbookDocument["metadata"]["scenario"];

export type WorkbookQaSeverity = "error" | "warning" | "info";

export interface WorkbookQaIssue {
  code:
    | "DUPLICATE_CELL"
    | "FORMULA_ERROR"
    | "DIVIDE_BY_ZERO"
    | "EMPTY_REFERENCE"
    | "CIRCULAR_REFERENCE"
    | "UNSUPPORTED_FORMULA"
    | "COLUMN_TOO_NARROW"
    | "COLUMN_TOO_WIDE"
    | "MISSING_SOURCE"
    | "UNMAPPED_SOURCE"
    | "TRUNCATED_SOURCE"
    | "MISSING_UNIT"
    | "INVALID_TABLE"
    | "INVALID_CHART_RANGE"
    | "MISSING_FREEZE"
    | "EMPTY_SHEET";
  severity: WorkbookQaSeverity;
  message: string;
  sheetId?: string;
  cellAddress?: string;
}

export interface WorkbookQaReport {
  passed: boolean;
  score: number;
  formulaCount: number;
  checkedCellCount: number;
  issues: WorkbookQaIssue[];
}

export type WorkbookEditOperation =
  | { type: "set-cell"; sheetId: string; cell: WorkbookCell }
  | { type: "clear-cell"; sheetId: string; address: string }
  | { type: "rename-sheet"; sheetId: string; name: string }
  | { type: "add-sheet"; sheet: WorkbookSheet }
  | { type: "delete-sheet"; sheetId: string }
  | { type: "set-column-width"; sheetId: string; column: string; width: number }
  | { type: "set-freeze"; sheetId: string; rows: number; columns: number }
  | { type: "set-active-sheet"; sheetId: string };

export class FormulaEvaluationError extends Error {
  constructor(
    readonly code:
      | "DIVIDE_BY_ZERO"
      | "EMPTY_REFERENCE"
      | "CIRCULAR_REFERENCE"
      | "UNSUPPORTED_FORMULA",
    message: string,
  ) {
    super(message);
    this.name = "FormulaEvaluationError";
  }
}

function hashString(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function compactTitle(brief: string, fallback: string): string {
  const firstLine = brief.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? fallback;
  return firstLine.replace(/[。.!！?？].*$/, "").slice(0, 48) || fallback;
}

export function inferWorkbookScenario(brief: string): WorkbookScenario {
  const normalized = brief.toLocaleLowerCase();
  if (/(预算|成本|费用|财务|现金流|budget|expense|finance|forecast)/i.test(normalized)) {
    return "budget";
  }
  if (/(项目|任务|里程碑|排期|甘特|进度|负责人|project|task|milestone|timeline)/i.test(normalized)) {
    return "project-plan";
  }
  if (/(数据|分析|销售|营收|趋势|指标|看板|data|analysis|sales|revenue|dashboard)/i.test(normalized)) {
    return "data-analysis";
  }
  return "general";
}

function numericScaleFromBrief(brief: string, fallback: number): number {
  const amountPattern = /(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s*(亿|万元?|千|k|m|million|billion)?/giu;
  const candidates = [...brief.matchAll(amountPattern)]
    .map((match) => {
      const rawValue = Number(match[1].replace(/,/gu, ""));
      const unit = (match[2] ?? "").toLocaleLowerCase();
      const multiplier =
        unit === "亿" || unit === "billion"
          ? 100_000_000
          : unit === "万" || unit === "万元"
            ? 10_000
            : unit === "千" || unit === "k"
              ? 1_000
              : unit === "m" || unit === "million"
                ? 1_000_000
                : 1;
      const offset = match.index ?? 0;
      const context = brief.slice(Math.max(0, offset - 20), offset + match[0].length + 20);
      let score = unit ? 8 : rawValue >= 1_000 ? 3 : 0;
      if (/(预算|上限|金额|总额|成本|费用|营收|收入|budget|amount|limit|cost|revenue)/iu.test(context)) score += 12;
      if (/(个月|月|页|张|人|天|年|分钟|小时|%|％|slides?|months?|days?|years?|minutes?|hours?)/iu.test(context)) score -= 12;
      return { value: rawValue * multiplier, score, offset };
    })
    .filter((candidate) => Number.isFinite(candidate.value) && candidate.value > 0)
    .sort((left, right) => right.score - left.score || left.offset - right.offset);
  const selected = candidates[0];
  if (!selected || selected.score <= 0) return fallback;
  return Math.min(Math.max(selected.value, 1), 1_000_000_000_000);
}

function valueCell(
  address: string,
  type: WorkbookCell["type"],
  value: WorkbookCellValue,
  options: Partial<Omit<WorkbookCell, "address" | "type" | "value" | "formula" | "cachedValue">> = {},
): WorkbookCell {
  return { address, type, value, ...options };
}

function formulaCell(
  address: string,
  type: WorkbookCell["type"],
  formula: string,
  cachedValue: WorkbookCellValue,
  options: Partial<Omit<WorkbookCell, "address" | "type" | "value" | "formula" | "cachedValue">> = {},
): WorkbookCell {
  return { address, type, formula, cachedValue, style: FORMULA_STYLE, ...options };
}

function sourceNote(sourceFiles: readonly string[]): string {
  return sourceFiles.length > 0
    ? `来源文件：${sourceFiles.join("、")}；未取得可验证的结构化表格映射，当前内容是可编辑示例，请核对或替换蓝色输入单元格。`
    : "来源：用户简报与本地确定性示例数据；正式使用前请替换蓝色输入单元格。";
}

function sourceTableNote(table: WorkbookSourceTable): string {
  return `结构化来源：${table.sourceFile} / ${table.name}${table.truncated ? "（安全截断，详见 QA）" : ""}。`;
}

function safeSourceSheetName(value: string, used: Set<string>): string {
  const base = value.replace(/[\\/?*:]/gu, " ").replaceAll("[", " ").replaceAll("]", " ").replace(/\s+/gu, " ").trim().slice(0, 31) || "源数据";
  let candidate = base;
  for (let index = 2; used.has(candidate.toLocaleLowerCase()); index += 1) {
    const suffix = ` ${index}`;
    candidate = `${base.slice(0, 31 - suffix.length)}${suffix}`;
  }
  used.add(candidate.toLocaleLowerCase());
  return candidate;
}

function sourceCell(address: string, value: WorkbookCellValue, source: string): WorkbookCell {
  if (value === null) return valueCell(address, "blank", null, { source });
  if (typeof value === "number") return valueCell(address, "number", value, { style: { ...INPUT_STYLE, numberFormat: "#,##0.00" }, source });
  if (typeof value === "boolean") return valueCell(address, "boolean", value, { style: INPUT_STYLE, source });
  const text = String(value);
  const type = /^\d{4}-\d{2}-\d{2}$/u.test(text) && Number.isFinite(Date.parse(`${text}T00:00:00Z`)) ? "date" : "text";
  return valueCell(address, type, text, { style: type === "date" ? { ...INPUT_STYLE, numberFormat: "yyyy-mm-dd" } : INPUT_STYLE, source });
}

function makeSourceDrivenSheets(sourceTables: readonly WorkbookSourceTable[]): WorkbookSheet[] {
  const usedNames = new Set<string>();
  return sourceTables.map((table, tableIndex) => {
    const name = safeSourceSheetName(table.name, usedNames);
    const note = sourceTableNote(table);
    const cells: WorkbookCell[] = [
      valueCell("A1", "text", name, { style: TITLE_STYLE }),
      valueCell("A2", "text", note, { style: { italic: true, fontColor: "#64748B", wrapText: true } }),
    ];
    table.headers.forEach((header, column) => {
      const sourceAddress = `${columnName(column + 1)}${table.headerRow ?? 1}`;
      cells.push(valueCell(`${columnName(column + 1)}4`, "text", header, {
        style: HEADER_STYLE,
        source: `${table.sourceFile}#${table.name}!${sourceAddress}`,
      }));
    });
    table.rows.forEach((row, rowIndex) => {
      const sourceRow = table.rowNumbers?.[rowIndex] ?? (table.headerRow ?? 1) + rowIndex + 1;
      table.headers.forEach((_, column) => {
        const sourceAddress = `${columnName(column + 1)}${sourceRow}`;
        cells.push(sourceCell(
          `${columnName(column + 1)}${rowIndex + 5}`,
          row[column] ?? null,
          `${table.sourceFile}#${table.name}!${sourceAddress}`,
        ));
      });
    });
    const lastColumn = columnName(table.headers.length);
    const lastRow = Math.max(4, table.rows.length + 4);
    const safeHash = hashString(`${table.id}:${tableIndex}`);
    const allNumericColumns = table.headers
      .map((header, column) => ({ header, column }))
      .filter(({ column }) => table.rows.some((row) => typeof row[column] === "number"));
    const textCategoryColumn = table.headers.findIndex((_, column) =>
      table.rows.some((row) => typeof row[column] === "string"),
    );
    const categoryColumn = textCategoryColumn >= 0 ? textCategoryColumn : 0;
    const numericColumns = (allNumericColumns.length > 1
      ? allNumericColumns.filter(({ column }) => column !== categoryColumn)
      : allNumericColumns).slice(0, 3);
    const quotedName = `'${name.replaceAll("'", "''")}'`;
    return {
      id: `source-${safeHash}`,
      name,
      cells,
      columnWidths: Object.fromEntries(table.headers.map((header, column) => [columnName(column + 1), Math.min(36, Math.max(12, header.length * 2 + 4))])),
      rowHeights: { "1": 32, "2": 38, "4": 28 },
      freeze: { rows: 4, columns: table.headers.length > 1 ? 1 : 0 },
      tables: [{
        id: `source-table-${safeHash}`,
        name: `SourceTable_${safeHash}`,
        range: `A4:${lastColumn}${lastRow}`,
        showFilters: true,
        showBandedRows: true,
        styleName: "TableStyleMedium2",
      }],
      charts: table.rows.length > 0 && categoryColumn >= 0 && numericColumns.length > 0 ? [{
        id: `source-chart-${safeHash}`,
        title: `${name} · 数据概览`,
        type: "column",
        categoryRange: `${quotedName}!$${columnName(categoryColumn + 1)}$5:$${columnName(categoryColumn + 1)}$${lastRow}`,
        series: numericColumns.map(({ header, column }, index) => ({
          name: header,
          valuesRange: `${quotedName}!$${columnName(column + 1)}$5:$${columnName(column + 1)}$${lastRow}`,
          color: ["#4F46E5", "#14B8A6", "#F59E0B"][index],
        })),
        anchor: {
          fromColumn: Math.min(table.headers.length + 1, 16_370),
          fromRow: 3,
          toColumn: Math.min(table.headers.length + 9, 16_383),
          toRow: 18,
        },
        showLegend: numericColumns.length > 1,
        yAxisNumberFormat: "#,##0.00",
      }] : [],
      hideGridLines: true,
      sourceNotes: [note, ...(table.warning ? [table.warning] : [])],
    };
  });
}

function makeBudgetSheets(scale: number, sourceFiles: readonly string[], currency: string): WorkbookSheet[] {
  const categories = [
    ["市场推广", "增长中心", 0.28, 0.25],
    ["产品研发", "产品中心", 0.34, 0.31],
    ["销售渠道", "销售中心", 0.2, 0.22],
    ["客户成功", "服务中心", 0.1, 0.095],
    ["管理支持", "职能中心", 0.08, 0.075],
  ] as const;
  const details: WorkbookCell[] = [
    valueCell("A1", "text", "年度预算明细", { style: TITLE_STYLE }),
    valueCell("A3", "text", sourceNote(sourceFiles), { style: { italic: true, fontColor: "#64748B", wrapText: true } }),
  ];
  ["科目", "部门", "预算", "实际", "差异", "执行率"].forEach((label, index) => {
    details.push(valueCell(`${columnName(index + 1)}5`, "text", label, { style: HEADER_STYLE }));
  });
  categories.forEach(([category, owner, budgetRatio, actualRatio], index) => {
    const row = index + 6;
    details.push(
      valueCell(`A${row}`, "text", category),
      valueCell(`B${row}`, "text", owner),
      valueCell(`C${row}`, "number", Math.round(scale * budgetRatio), { style: { ...INPUT_STYLE, numberFormat: "#,##0" }, unit: currency, source: sourceNote(sourceFiles) }),
      valueCell(`D${row}`, "number", Math.round(scale * actualRatio), { style: { ...INPUT_STYLE, numberFormat: "#,##0" }, unit: currency, source: sourceNote(sourceFiles) }),
      formulaCell(`E${row}`, "number", `=D${row}-C${row}`, Math.round(scale * (actualRatio - budgetRatio)), { style: { ...FORMULA_STYLE, numberFormat: "#,##0;[Red]-#,##0" }, unit: currency }),
      formulaCell(`F${row}`, "number", `=IF(C${row}=0,0,D${row}/MAX(C${row},1))`, actualRatio / budgetRatio, { style: { ...FORMULA_STYLE, numberFormat: "0.0%" }, unit: "%" }),
    );
  });
  details.push(
    valueCell("A11", "text", "合计", { style: TOTAL_STYLE }),
    valueCell("B11", "text", "全部部门", { style: TOTAL_STYLE }),
    formulaCell("C11", "number", "=SUM(C6:C10)", Math.round(scale), { style: { ...TOTAL_STYLE, numberFormat: "#,##0" }, unit: currency }),
    formulaCell("D11", "number", "=SUM(D6:D10)", Math.round(scale * 0.95), { style: { ...TOTAL_STYLE, numberFormat: "#,##0" }, unit: currency }),
    formulaCell("E11", "number", "=D11-C11", Math.round(scale * -0.05), { style: { ...TOTAL_STYLE, numberFormat: "#,##0;[Red]-#,##0" }, unit: currency }),
    formulaCell("F11", "number", "=IF(C11=0,0,D11/MAX(C11,1))", 0.95, { style: { ...TOTAL_STYLE, numberFormat: "0.0%" }, unit: "%" }),
  );

  const summary: WorkbookCell[] = [
    valueCell("A1", "text", "预算执行仪表盘", { style: TITLE_STYLE }),
    valueCell("A3", "text", "核心指标", { style: HEADER_STYLE }),
    valueCell("A4", "text", "预算总额", { style: LABEL_STYLE }),
    formulaCell("B4", "number", "=SUM('预算明细'!C6:C10)", Math.round(scale), { style: { ...TOTAL_STYLE, numberFormat: "#,##0" }, unit: currency }),
    valueCell("A5", "text", "实际支出", { style: LABEL_STYLE }),
    formulaCell("B5", "number", "=SUM('预算明细'!D6:D10)", Math.round(scale * 0.95), { style: { ...TOTAL_STYLE, numberFormat: "#,##0" }, unit: currency }),
    valueCell("A6", "text", "预算差异", { style: LABEL_STYLE }),
    formulaCell("B6", "number", "=B5-B4", Math.round(scale * -0.05), { style: { ...TOTAL_STYLE, numberFormat: "#,##0;[Red]-#,##0" }, unit: currency }),
    valueCell("A7", "text", "整体执行率", { style: LABEL_STYLE }),
    formulaCell("B7", "number", "=IF(B4=0,0,B5/MAX(B4,1))", 0.95, { style: { ...TOTAL_STYLE, numberFormat: "0.0%" }, unit: "%" }),
    valueCell("A10", "text", sourceNote(sourceFiles), { style: { italic: true, fontColor: "#64748B", wrapText: true } }),
  ];

  return [
    {
      id: "budget-summary",
      name: "预算看板",
      cells: summary,
      columnWidths: { A: 18, B: 18, C: 3, D: 14, E: 14, F: 14, G: 14, H: 14, I: 14, J: 14 },
      rowHeights: { "1": 32, "3": 24 },
      freeze: { rows: 3, columns: 0 },
      tables: [],
      charts: [
        {
          id: "budget-vs-actual",
          title: "预算与实际支出",
          type: "column",
          categoryRange: "'预算明细'!$A$6:$A$10",
          series: [
            { name: "预算", valuesRange: "'预算明细'!$C$6:$C$10", color: "#4F46E5" },
            { name: "实际", valuesRange: "'预算明细'!$D$6:$D$10", color: "#14B8A6" },
          ],
          anchor: { fromColumn: 3, fromRow: 2, toColumn: 10, toRow: 16 },
          showLegend: true,
          yAxisNumberFormat: "#,##0",
        },
      ],
      hideGridLines: true,
      sourceNotes: [sourceNote(sourceFiles)],
    },
    {
      id: "budget-detail",
      name: "预算明细",
      cells: details,
      columnWidths: { A: 18, B: 18, C: 16, D: 16, E: 16, F: 14 },
      rowHeights: { "1": 32, "3": 36, "5": 28 },
      freeze: { rows: 5, columns: 2 },
      tables: [{ id: "budget-table", name: "BudgetTable", range: "A5:F10", showFilters: true, showBandedRows: true, styleName: "TableStyleMedium2" }],
      charts: [],
      hideGridLines: true,
      sourceNotes: [sourceNote(sourceFiles)],
    },
  ];
}

function addIsoDays(date: string, days: number): string {
  const result = new Date(`${date}T00:00:00.000Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

function makeProjectSheets(scale: number, sourceFiles: readonly string[], currency: string): WorkbookSheet[] {
  const tasks = [
    ["需求确认", "产品负责人", 0, 4, "已完成", 1, 0.1],
    ["方案设计", "设计负责人", 5, 11, "进行中", 0.65, 0.18],
    ["核心开发", "技术负责人", 12, 32, "未开始", 0.15, 0.42],
    ["联调验收", "测试负责人", 33, 41, "未开始", 0, 0.18],
    ["上线复盘", "项目经理", 42, 46, "未开始", 0, 0.12],
  ] as const;
  const baseDate = "2026-09-01";
  const cells: WorkbookCell[] = [
    valueCell("A1", "text", "项目执行计划", { style: TITLE_STYLE }),
    valueCell("A3", "text", sourceNote(sourceFiles), { style: { italic: true, fontColor: "#64748B", wrapText: true } }),
  ];
  ["任务", "负责人", "开始日期", "结束日期", "状态", "完成率", "预算", "工期(天)", "进度判断"].forEach((label, index) => {
    cells.push(valueCell(`${columnName(index + 1)}5`, "text", label, { style: HEADER_STYLE }));
  });
  tasks.forEach(([task, owner, startOffset, endOffset, status, progress, budgetRatio], index) => {
    const row = index + 6;
    cells.push(
      valueCell(`A${row}`, "text", task),
      valueCell(`B${row}`, "text", owner, { style: INPUT_STYLE }),
      valueCell(`C${row}`, "date", addIsoDays(baseDate, startOffset), { style: { ...INPUT_STYLE, numberFormat: "yyyy-mm-dd" }, source: sourceNote(sourceFiles) }),
      valueCell(`D${row}`, "date", addIsoDays(baseDate, endOffset), { style: { ...INPUT_STYLE, numberFormat: "yyyy-mm-dd" }, source: sourceNote(sourceFiles) }),
      valueCell(`E${row}`, "text", status, { style: INPUT_STYLE }),
      valueCell(`F${row}`, "number", progress, { style: { ...INPUT_STYLE, numberFormat: "0%" }, unit: "%", source: sourceNote(sourceFiles) }),
      valueCell(`G${row}`, "number", Math.round(scale * budgetRatio), { style: { ...INPUT_STYLE, numberFormat: "#,##0" }, unit: currency, source: sourceNote(sourceFiles) }),
      formulaCell(`H${row}`, "number", `=MAX(0,D${row}-C${row}+1)`, endOffset - startOffset + 1, { style: { ...FORMULA_STYLE, numberFormat: "0" }, unit: "天" }),
      formulaCell(`I${row}`, "text", `=IF(F${row}=1,"已完成",IF(F${row}=0,"未开始","进行中"))`, progress === 1 ? "已完成" : progress === 0 ? "未开始" : "进行中"),
    );
  });
  cells.push(
    valueCell("A11", "text", "项目合计", { style: TOTAL_STYLE }),
    formulaCell("F11", "number", "=AVERAGE(F6:F10)", 0.36, { style: { ...TOTAL_STYLE, numberFormat: "0%" }, unit: "%" }),
    formulaCell("G11", "number", "=SUM(G6:G10)", Math.round(scale), { style: { ...TOTAL_STYLE, numberFormat: "#,##0" }, unit: currency }),
    formulaCell("H11", "number", "=SUM(H6:H10)", 51, { style: { ...TOTAL_STYLE, numberFormat: "0" }, unit: "人天" }),
  );

  const overview: WorkbookCell[] = [
    valueCell("A1", "text", "项目驾驶舱", { style: TITLE_STYLE }),
    valueCell("A3", "text", "指标", { style: HEADER_STYLE }),
    valueCell("A4", "text", "总体完成率", { style: LABEL_STYLE }),
    formulaCell("B4", "number", "=AVERAGE('任务计划'!F6:F10)", 0.36, { style: { ...TOTAL_STYLE, numberFormat: "0%" }, unit: "%" }),
    valueCell("A5", "text", "总预算", { style: LABEL_STYLE }),
    formulaCell("B5", "number", "=SUM('任务计划'!G6:G10)", Math.round(scale), { style: { ...TOTAL_STYLE, numberFormat: "#,##0" }, unit: currency }),
    valueCell("A6", "text", "计划工期", { style: LABEL_STYLE }),
    formulaCell("B6", "number", "=MAX('任务计划'!D6:D10)-MIN('任务计划'!C6:C10)+1", 47, { style: { ...TOTAL_STYLE, numberFormat: "0" }, unit: "天" }),
    valueCell("A9", "text", sourceNote(sourceFiles), { style: { italic: true, fontColor: "#64748B", wrapText: true } }),
  ];

  return [
    {
      id: "project-overview",
      name: "项目看板",
      cells: overview,
      columnWidths: { A: 20, B: 18, C: 3, D: 16, E: 16, F: 16, G: 16, H: 16, I: 16, J: 16 },
      rowHeights: { "1": 32, "3": 24 },
      freeze: { rows: 3, columns: 0 },
      tables: [],
      charts: [
        {
          id: "project-progress",
          title: "各任务完成率",
          type: "bar",
          categoryRange: "'任务计划'!$A$6:$A$10",
          series: [{ name: "完成率", valuesRange: "'任务计划'!$F$6:$F$10", color: "#14B8A6" }],
          anchor: { fromColumn: 3, fromRow: 2, toColumn: 10, toRow: 16 },
          showLegend: false,
          yAxisNumberFormat: "0%",
        },
      ],
      hideGridLines: true,
      sourceNotes: [sourceNote(sourceFiles)],
    },
    {
      id: "project-tasks",
      name: "任务计划",
      cells,
      columnWidths: { A: 20, B: 18, C: 14, D: 14, E: 14, F: 12, G: 16, H: 12, I: 14 },
      rowHeights: { "1": 32, "3": 36, "5": 30 },
      freeze: { rows: 5, columns: 2 },
      tables: [{ id: "project-table", name: "ProjectTasks", range: "A5:I10", showFilters: true, showBandedRows: true, styleName: "TableStyleMedium4" }],
      charts: [],
      hideGridLines: true,
      sourceNotes: [sourceNote(sourceFiles)],
    },
  ];
}

function makeAnalysisSheets(scale: number, sourceFiles: readonly string[], currency: string): WorkbookSheet[] {
  const monthLabels = ["1月", "2月", "3月", "4月", "5月", "6月", "7月", "8月", "9月", "10月", "11月", "12月"];
  const revenueRatios = [0.068, 0.071, 0.075, 0.078, 0.081, 0.084, 0.088, 0.091, 0.087, 0.092, 0.089, 0.096];
  const costRatios = [0.043, 0.045, 0.046, 0.047, 0.049, 0.05, 0.052, 0.054, 0.052, 0.055, 0.054, 0.057];
  const cells: WorkbookCell[] = [
    valueCell("A1", "text", "月度经营数据", { style: TITLE_STYLE }),
    valueCell("A3", "text", sourceNote(sourceFiles), { style: { italic: true, fontColor: "#64748B", wrapText: true } }),
  ];
  ["月份", "营收", "成本", "利润", "利润率", "同比增长"].forEach((label, index) => {
    cells.push(valueCell(`${columnName(index + 1)}5`, "text", label, { style: HEADER_STYLE }));
  });
  monthLabels.forEach((month, index) => {
    const row = index + 6;
    const revenue = Math.round(scale * revenueRatios[index]);
    const cost = Math.round(scale * costRatios[index]);
    const profit = revenue - cost;
    cells.push(
      valueCell(`A${row}`, "text", month),
      valueCell(`B${row}`, "number", revenue, { style: { ...INPUT_STYLE, numberFormat: "#,##0" }, unit: currency, source: sourceNote(sourceFiles) }),
      valueCell(`C${row}`, "number", cost, { style: { ...INPUT_STYLE, numberFormat: "#,##0" }, unit: currency, source: sourceNote(sourceFiles) }),
      formulaCell(`D${row}`, "number", `=B${row}-C${row}`, profit, { style: { ...FORMULA_STYLE, numberFormat: "#,##0" }, unit: currency }),
      formulaCell(`E${row}`, "number", `=IF(B${row}=0,0,D${row}/MAX(B${row},1))`, profit / revenue, { style: { ...FORMULA_STYLE, numberFormat: "0.0%" }, unit: "%" }),
      valueCell(`F${row}`, "number", 0.05 + (index % 5) * 0.012, { style: { ...INPUT_STYLE, numberFormat: "0.0%" }, unit: "%", source: sourceNote(sourceFiles) }),
    );
  });
  cells.push(
    valueCell("A18", "text", "合计/平均", { style: TOTAL_STYLE }),
    formulaCell("B18", "number", "=SUM(B6:B17)", Math.round(scale), { style: { ...TOTAL_STYLE, numberFormat: "#,##0" }, unit: currency }),
    formulaCell("C18", "number", "=SUM(C6:C17)", Math.round(scale * costRatios.reduce((sum, value) => sum + value, 0)), { style: { ...TOTAL_STYLE, numberFormat: "#,##0" }, unit: currency }),
    formulaCell("D18", "number", "=B18-C18", Math.round(scale - scale * costRatios.reduce((sum, value) => sum + value, 0)), { style: { ...TOTAL_STYLE, numberFormat: "#,##0" }, unit: currency }),
    formulaCell("E18", "number", "=IF(B18=0,0,D18/MAX(B18,1))", 1 - costRatios.reduce((sum, value) => sum + value, 0), { style: { ...TOTAL_STYLE, numberFormat: "0.0%" }, unit: "%" }),
    formulaCell("F18", "number", "=AVERAGE(F6:F17)", 0.071, { style: { ...TOTAL_STYLE, numberFormat: "0.0%" }, unit: "%" }),
  );

  const overview: WorkbookCell[] = [
    valueCell("A1", "text", "经营分析看板", { style: TITLE_STYLE }),
    valueCell("A3", "text", "核心 KPI", { style: HEADER_STYLE }),
    valueCell("A4", "text", "全年营收", { style: LABEL_STYLE }),
    formulaCell("B4", "number", "=SUM('月度数据'!B6:B17)", Math.round(scale), { style: { ...TOTAL_STYLE, numberFormat: "#,##0" }, unit: currency }),
    valueCell("A5", "text", "全年利润", { style: LABEL_STYLE }),
    formulaCell("B5", "number", "=SUM('月度数据'!D6:D17)", Math.round(scale - scale * costRatios.reduce((sum, value) => sum + value, 0)), { style: { ...TOTAL_STYLE, numberFormat: "#,##0" }, unit: currency }),
    valueCell("A6", "text", "平均利润率", { style: LABEL_STYLE }),
    formulaCell("B6", "number", "=AVERAGE('月度数据'!E6:E17)", revenueRatios.reduce((sum, value, index) => sum + (value - costRatios[index]) / value, 0) / 12, { style: { ...TOTAL_STYLE, numberFormat: "0.0%" }, unit: "%" }),
    valueCell("A9", "text", sourceNote(sourceFiles), { style: { italic: true, fontColor: "#64748B", wrapText: true } }),
  ];

  return [
    {
      id: "analysis-overview",
      name: "分析看板",
      cells: overview,
      columnWidths: { A: 20, B: 18, C: 3, D: 16, E: 16, F: 16, G: 16, H: 16, I: 16, J: 16, K: 16 },
      rowHeights: { "1": 32, "3": 24 },
      freeze: { rows: 3, columns: 0 },
      tables: [],
      charts: [
        {
          id: "revenue-cost-trend",
          title: "月度营收与成本趋势",
          type: "line",
          categoryRange: "'月度数据'!$A$6:$A$17",
          series: [
            { name: "营收", valuesRange: "'月度数据'!$B$6:$B$17", color: "#4F46E5" },
            { name: "成本", valuesRange: "'月度数据'!$C$6:$C$17", color: "#F59E0B" },
          ],
          anchor: { fromColumn: 3, fromRow: 2, toColumn: 11, toRow: 17 },
          showLegend: true,
          yAxisNumberFormat: "#,##0",
        },
      ],
      hideGridLines: true,
      sourceNotes: [sourceNote(sourceFiles)],
    },
    {
      id: "analysis-data",
      name: "月度数据",
      cells,
      columnWidths: { A: 12, B: 16, C: 16, D: 16, E: 14, F: 14 },
      rowHeights: { "1": 32, "3": 36, "5": 28 },
      freeze: { rows: 5, columns: 1 },
      tables: [{ id: "analysis-table", name: "MonthlyData", range: "A5:F17", showFilters: true, showBandedRows: true, styleName: "TableStyleMedium2" }],
      charts: [],
      hideGridLines: true,
      sourceNotes: [sourceNote(sourceFiles)],
    },
  ];
}

export function generateWorkbookFromBrief(input: WorkbookGenerateRequest): WorkbookDocument {
  const request = workbookGenerateRequestSchema.parse(input);
  const scenario = request.scenario === "auto" ? inferWorkbookScenario(request.brief) : request.scenario;
  const normalizedScenario = scenario === "general" ? "data-analysis" : scenario;
  const fallbackScale = normalizedScenario === "project-plan" ? 1_000_000 : 12_000_000;
  const scale = numericScaleFromBrief(request.brief, fallbackScale);
  const title = request.title ?? compactTitle(request.brief, "AI 工作簿");
  const sourceFiles = Array.from(new Set([
    ...request.sourceFiles,
    ...request.sourceTables.map((table) => table.sourceFile),
  ])).slice(0, 100);
  const sheets = request.sourceTables.length > 0
    ? makeSourceDrivenSheets(request.sourceTables)
    : normalizedScenario === "budget"
      ? makeBudgetSheets(scale, sourceFiles, request.currency)
      : normalizedScenario === "project-plan"
        ? makeProjectSheets(scale, sourceFiles, request.currency)
        : makeAnalysisSheets(scale, sourceFiles, request.currency);
  const now = new Date().toISOString();
  const document: WorkbookDocument = {
    version: WORKBOOK_DOCUMENT_VERSION,
    id: `workbook-${hashString(`${title}|${scenario}|${request.brief}`)}`,
    title,
    description: request.sourceTables.length > 0
      ? `由 ${request.sourceTables.length} 个本地解析的结构化源表生成；数据单元格可编辑，图表直接引用源表。`
      : `由 AI 简报生成的${scenario === "budget" ? "预算" : scenario === "project-plan" ? "项目计划" : "数据分析"}工作簿。蓝色单元格为输入，灰色单元格为公式。`,
    activeSheetId: sheets[0].id,
    sheets,
    metadata: {
      scenario,
      locale: request.locale,
      currency: request.currency,
      createdAt: now,
      updatedAt: now,
      generatedBy: request.sourceTables.length > 0 ? "import" : request.generatedBy,
      sourceFiles,
      sourceSummary: request.sourceTables.length > 0
        ? `已结构化映射 ${request.sourceTables.length} 个源表：${request.sourceTables.map((table) => `${table.sourceFile}/${table.name}`).join("、")}`.slice(0, 2_000)
        : sourceNote(sourceFiles),
      sourceMappingStatus: request.sourceTables.length > 0 ? "structured" : sourceFiles.length > 0 ? "unmapped" : "none",
    },
    theme: { ...DEFAULT_THEME },
  };
  return recalculateWorkbook(workbookDocumentSchema.parse(document));
}

export function columnName(index: number): string {
  if (!Number.isInteger(index) || index < 1 || index > 16_384) throw new RangeError("Column index out of range.");
  let value = index;
  let result = "";
  while (value > 0) {
    value -= 1;
    result = String.fromCharCode(65 + (value % 26)) + result;
    value = Math.floor(value / 26);
  }
  return result;
}

export function columnIndex(name: string): number {
  if (!/^[A-Z]{1,3}$/.test(name)) throw new RangeError("Invalid column name.");
  return [...name].reduce((value, character) => value * 26 + character.charCodeAt(0) - 64, 0);
}

export function splitCellAddress(address: string): { column: string; row: number } {
  const match = /^([A-Z]{1,3})([1-9][0-9]{0,6})$/.exec(address);
  if (!match) throw new RangeError(`Invalid cell address: ${address}`);
  return { column: match[1], row: Number(match[2]) };
}

function excelSerialFromIso(value: string): number {
  const timestamp = Date.parse(`${value.slice(0, 10)}T00:00:00.000Z`);
  if (!Number.isFinite(timestamp)) throw new FormulaEvaluationError("UNSUPPORTED_FORMULA", `Invalid date: ${value}`);
  return timestamp / 86_400_000 + 25_569;
}

function normalizeSheetName(value: string): string {
  return value.replace(/''/g, "'");
}

interface FormulaReference {
  sheetName: string;
  start: string;
  end?: string;
}

const FORMULA_REFERENCE = /(?:'((?:[^']|'')+)'!)?\$?([A-Z]{1,3})\$?([1-9][0-9]{0,6})(?::\$?([A-Z]{1,3})\$?([1-9][0-9]{0,6}))?/g;

function formulaReferences(formula: string, currentSheetName: string): FormulaReference[] {
  const result: FormulaReference[] = [];
  for (const match of formula.matchAll(FORMULA_REFERENCE)) {
    result.push({
      sheetName: match[1] ? normalizeSheetName(match[1]) : currentSheetName,
      start: `${match[2]}${match[3]}`,
      end: match[4] ? `${match[4]}${match[5]}` : undefined,
    });
  }
  return result;
}

function expandRange(start: string, end: string): string[] {
  const startParts = splitCellAddress(start);
  const endParts = splitCellAddress(end);
  const startColumn = columnIndex(startParts.column);
  const endColumn = columnIndex(endParts.column);
  const addresses: string[] = [];
  for (let row = Math.min(startParts.row, endParts.row); row <= Math.max(startParts.row, endParts.row); row += 1) {
    for (let column = Math.min(startColumn, endColumn); column <= Math.max(startColumn, endColumn); column += 1) {
      addresses.push(`${columnName(column)}${row}`);
    }
  }
  return addresses;
}

type FormulaResult = WorkbookCellValue | WorkbookCellValue[];

interface FormulaToken {
  kind: "number" | "string" | "identifier" | "reference" | "operator" | "punctuation";
  value: string;
  sheetName?: string;
  address?: string;
}

function tokenizeFormula(expression: string): FormulaToken[] {
  const tokens: FormulaToken[] = [];
  let index = 0;
  while (index < expression.length) {
    const remaining = expression.slice(index);
    const whitespace = /^\s+/.exec(remaining);
    if (whitespace) {
      index += whitespace[0].length;
      continue;
    }
    const quotedReference = /^'((?:[^']|'')+)'!\$?([A-Z]{1,3})\$?([1-9][0-9]{0,6})/.exec(remaining);
    if (quotedReference) {
      tokens.push({ kind: "reference", value: quotedReference[0], sheetName: normalizeSheetName(quotedReference[1]), address: `${quotedReference[2]}${quotedReference[3]}` });
      index += quotedReference[0].length;
      continue;
    }
    const string = /^"((?:[^"]|"")*)"/.exec(remaining);
    if (string) {
      tokens.push({ kind: "string", value: string[1].replace(/""/g, '"') });
      index += string[0].length;
      continue;
    }
    const number = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?/.exec(remaining);
    if (number) {
      tokens.push({ kind: "number", value: number[0] });
      index += number[0].length;
      continue;
    }
    const reference = /^\$?([A-Z]{1,3})\$?([1-9][0-9]{0,6})/.exec(remaining);
    if (reference) {
      tokens.push({ kind: "reference", value: reference[0], address: `${reference[1]}${reference[2]}` });
      index += reference[0].length;
      continue;
    }
    const identifier = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(remaining);
    if (identifier) {
      tokens.push({ kind: "identifier", value: identifier[0].toUpperCase() });
      index += identifier[0].length;
      continue;
    }
    const operator = /^(<=|>=|<>|[+\-*/^&=<>])/.exec(remaining);
    if (operator) {
      tokens.push({ kind: "operator", value: operator[0] });
      index += operator[0].length;
      continue;
    }
    if (/^[(),:]/.test(remaining)) {
      tokens.push({ kind: "punctuation", value: remaining[0] });
      index += 1;
      continue;
    }
    throw new FormulaEvaluationError("UNSUPPORTED_FORMULA", `Unsupported formula token near: ${remaining.slice(0, 16)}`);
  }
  return tokens;
}

function scalar(value: FormulaResult): WorkbookCellValue {
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

function numeric(value: FormulaResult): number {
  const item = scalar(value);
  if (item === null || item === "") return 0;
  if (typeof item === "number") return item;
  if (typeof item === "boolean") return item ? 1 : 0;
  if (typeof item === "string" && /^\d{4}-\d{2}-\d{2}/.test(item)) return excelSerialFromIso(item);
  const parsed = Number(item);
  if (!Number.isFinite(parsed)) throw new FormulaEvaluationError("UNSUPPORTED_FORMULA", `Expected a number, received ${String(item)}.`);
  return parsed;
}

function truthy(value: FormulaResult): boolean {
  const item = scalar(value);
  return typeof item === "number" ? item !== 0 : Boolean(item);
}

function flatten(values: FormulaResult[]): WorkbookCellValue[] {
  return values.flatMap((value) => Array.isArray(value) ? value : [value]);
}

function evaluateFunction(name: string, args: FormulaResult[]): FormulaResult {
  const values = flatten(args);
  switch (name) {
    case "SUM":
      return values.reduce<number>((sum, value) => sum + numeric(value), 0);
    case "AVERAGE": {
      const numbers = values.filter((value) => value !== null && value !== "").map((value) => numeric(value));
      if (numbers.length === 0) throw new FormulaEvaluationError("DIVIDE_BY_ZERO", "AVERAGE has no numeric values.");
      return numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
    }
    case "MIN":
      return Math.min(...values.map((value) => numeric(value)));
    case "MAX":
      return Math.max(...values.map((value) => numeric(value)));
    case "COUNT":
      return values.filter((value) => typeof value === "number").length;
    case "IF":
      if (args.length < 2 || args.length > 3) throw new FormulaEvaluationError("UNSUPPORTED_FORMULA", "IF requires 2 or 3 arguments.");
      return truthy(args[0]) ? scalar(args[1]) : scalar(args[2] ?? false);
    case "ROUND":
      return Math.round(numeric(args[0]) * 10 ** numeric(args[1] ?? 0)) / 10 ** numeric(args[1] ?? 0);
    case "ABS":
      return Math.abs(numeric(args[0]));
    default:
      throw new FormulaEvaluationError("UNSUPPORTED_FORMULA", `Unsupported function: ${name}.`);
  }
}

class FormulaParser {
  private index = 0;

  constructor(
    private readonly tokens: FormulaToken[],
    private readonly currentSheetName: string,
    private readonly resolveCell: (sheetName: string, address: string) => WorkbookCellValue,
  ) {}

  parse(): WorkbookCellValue {
    const result = scalar(this.parseComparison());
    if (this.index !== this.tokens.length) {
      throw new FormulaEvaluationError("UNSUPPORTED_FORMULA", `Unexpected token ${this.tokens[this.index].value}.`);
    }
    return result;
  }

  private peek(value?: string): FormulaToken | undefined {
    const token = this.tokens[this.index];
    return value === undefined || token?.value === value ? token : undefined;
  }

  private consume(value?: string): FormulaToken {
    const token = this.peek(value);
    if (!token) throw new FormulaEvaluationError("UNSUPPORTED_FORMULA", `Expected ${value ?? "formula token"}.`);
    this.index += 1;
    return token;
  }

  private parseComparison(): FormulaResult {
    let left = this.parseConcatenation();
    while (this.peek() && ["=", "<>", "<", ">", "<=", ">="].includes(this.peek()!.value)) {
      const operator = this.consume().value;
      const right = this.parseConcatenation();
      const a = scalar(left);
      const b = scalar(right);
      if (operator === "=") left = a === b;
      else if (operator === "<>") left = a !== b;
      else {
        const numericComparison = typeof a === "number" || typeof b === "number" || (typeof a === "string" && /^\d{4}-/.test(a)) || (typeof b === "string" && /^\d{4}-/.test(b));
        const comparison = numericComparison ? numeric(a) - numeric(b) : String(a).localeCompare(String(b));
        left = operator === "<" ? comparison < 0 : operator === ">" ? comparison > 0 : operator === "<=" ? comparison <= 0 : comparison >= 0;
      }
    }
    return left;
  }

  private parseConcatenation(): FormulaResult {
    let left = this.parseAddition();
    while (this.peek("&")) {
      this.consume("&");
      left = `${String(scalar(left) ?? "")}${String(scalar(this.parseAddition()) ?? "")}`;
    }
    return left;
  }

  private parseAddition(): FormulaResult {
    let left = this.parseMultiplication();
    while (this.peek("+") || this.peek("-")) {
      const operator = this.consume().value;
      const right = this.parseMultiplication();
      left = operator === "+" ? numeric(left) + numeric(right) : numeric(left) - numeric(right);
    }
    return left;
  }

  private parseMultiplication(): FormulaResult {
    let left = this.parsePower();
    while (this.peek("*") || this.peek("/")) {
      const operator = this.consume().value;
      const right = this.parsePower();
      if (operator === "/" && numeric(right) === 0) throw new FormulaEvaluationError("DIVIDE_BY_ZERO", "Formula divides by zero.");
      left = operator === "*" ? numeric(left) * numeric(right) : numeric(left) / numeric(right);
    }
    return left;
  }

  private parsePower(): FormulaResult {
    let left = this.parseUnary();
    while (this.peek("^")) {
      this.consume("^");
      left = numeric(left) ** numeric(this.parseUnary());
    }
    return left;
  }

  private parseUnary(): FormulaResult {
    if (this.peek("+")) {
      this.consume("+");
      return numeric(this.parseUnary());
    }
    if (this.peek("-")) {
      this.consume("-");
      return -numeric(this.parseUnary());
    }
    return this.parsePrimary();
  }

  private parsePrimary(): FormulaResult {
    const token = this.peek();
    if (!token) throw new FormulaEvaluationError("UNSUPPORTED_FORMULA", "Formula ended unexpectedly.");
    if (token.kind === "number") {
      this.consume();
      return Number(token.value);
    }
    if (token.kind === "string") {
      this.consume();
      return token.value;
    }
    if (token.kind === "identifier") {
      this.consume();
      if (token.value === "TRUE") return true;
      if (token.value === "FALSE") return false;
      this.consume("(");
      const args: FormulaResult[] = [];
      if (!this.peek(")")) {
        do {
          args.push(this.parseComparison());
          if (!this.peek(",")) break;
          this.consume(",");
        } while (!this.peek(")"));
      }
      this.consume(")");
      return evaluateFunction(token.value, args);
    }
    if (token.kind === "reference") {
      this.consume();
      const sheetName = token.sheetName ?? this.currentSheetName;
      if (this.peek(":")) {
        this.consume(":");
        const end = this.consume();
        if (end.kind !== "reference" || !end.address) throw new FormulaEvaluationError("UNSUPPORTED_FORMULA", "Range is missing an end cell.");
        const endSheet = end.sheetName ?? sheetName;
        if (endSheet !== sheetName) throw new FormulaEvaluationError("UNSUPPORTED_FORMULA", "A range cannot span worksheets.");
        return expandRange(token.address!, end.address).map((address) => this.resolveCell(sheetName, address));
      }
      return this.resolveCell(sheetName, token.address!);
    }
    if (token.value === "(") {
      this.consume("(");
      const result = this.parseComparison();
      this.consume(")");
      return result;
    }
    throw new FormulaEvaluationError("UNSUPPORTED_FORMULA", `Unsupported formula token ${token.value}.`);
  }
}

function createFormulaResolver(workbook: WorkbookDocument) {
  const sheetsByName = new Map(workbook.sheets.map((sheet) => [sheet.name, sheet]));
  const cellsBySheet = new Map(workbook.sheets.map((sheet) => [sheet.id, new Map(sheet.cells.map((cell) => [cell.address, cell]))]));
  const cache = new Map<string, WorkbookCellValue>();
  const stack = new Set<string>();

  const resolveCell = (sheetName: string, address: string): WorkbookCellValue => {
    const sheet = sheetsByName.get(sheetName);
    if (!sheet) throw new FormulaEvaluationError("EMPTY_REFERENCE", `Worksheet ${sheetName} does not exist.`);
    const cell = cellsBySheet.get(sheet.id)?.get(address);
    if (!cell) throw new FormulaEvaluationError("EMPTY_REFERENCE", `${sheetName}!${address} is empty.`);
    const key = `${sheet.id}!${address}`;
    if (cache.has(key)) return cache.get(key)!;
    if (stack.has(key)) throw new FormulaEvaluationError("CIRCULAR_REFERENCE", `Circular reference at ${sheetName}!${address}.`);
    if (!cell.formula) {
      const value = cell.value ?? null;
      cache.set(key, value);
      return value;
    }
    stack.add(key);
    try {
      const parser = new FormulaParser(tokenizeFormula(cell.formula.slice(1)), sheet.name, resolveCell);
      const value = parser.parse();
      cache.set(key, value);
      return value;
    } finally {
      stack.delete(key);
    }
  };
  return { resolveCell, cache };
}

export function evaluateWorkbookFormula(workbook: WorkbookDocument, sheetId: string, address: string): WorkbookCellValue {
  const parsed = workbookDocumentSchema.parse(workbook);
  const sheet = parsed.sheets.find((candidate) => candidate.id === sheetId);
  if (!sheet) throw new FormulaEvaluationError("EMPTY_REFERENCE", `Worksheet ${sheetId} does not exist.`);
  return createFormulaResolver(parsed).resolveCell(sheet.name, address);
}

export function recalculateWorkbook(workbook: WorkbookDocument): WorkbookDocument {
  const parsed = workbookDocumentSchema.parse(workbook);
  const result = structuredClone(parsed) as WorkbookDocument;
  const resolver = createFormulaResolver(result);
  for (const sheet of result.sheets) {
    for (const cell of sheet.cells) {
      if (!cell.formula) continue;
      try {
        cell.cachedValue = resolver.resolveCell(sheet.name, cell.address);
      } catch {
        // Preserve the last known cached value. QA reports the exact formula error.
      }
    }
  }
  result.metadata.updatedAt = new Date().toISOString();
  return workbookDocumentSchema.parse(result);
}

function rangeContains(sheet: WorkbookSheet, range: string): boolean {
  const [start, end] = range.split(":");
  if (!start || !end) return false;
  const present = new Set(sheet.cells.map((cell) => cell.address));
  return expandRange(start, end).every((address) => present.has(address));
}

function chartReferenceExists(workbook: WorkbookDocument, reference: string): boolean {
  const match = /^'((?:[^']|'')+)'!\$?([A-Z]{1,3})\$?([1-9][0-9]{0,6}):\$?([A-Z]{1,3})\$?([1-9][0-9]{0,6})$/.exec(reference);
  if (!match) return false;
  const sheet = workbook.sheets.find((candidate) => candidate.name === normalizeSheetName(match[1]));
  if (!sheet) return false;
  return rangeContains(sheet, `${match[2]}${match[3]}:${match[4]}${match[5]}`);
}

export function auditWorkbook(workbook: WorkbookDocument): WorkbookQaReport {
  const parsed = workbookDocumentSchema.parse(workbook);
  const issues: WorkbookQaIssue[] = [];
  let formulaCount = 0;
  let checkedCellCount = 0;
  const resolver = createFormulaResolver(parsed);

  if (parsed.metadata.sourceMappingStatus === "unmapped" && parsed.metadata.sourceFiles.length > 0) {
    issues.push({
      code: "UNMAPPED_SOURCE",
      severity: "warning",
      message: `已登记 ${parsed.metadata.sourceFiles.length} 个来源文件，但没有可验证的结构化表格；当前工作簿为示例，不能视为已按文件生成。`,
    });
  }

  for (const sheet of parsed.sheets) {
    checkedCellCount += sheet.cells.length;
    if (sheet.cells.length === 0) {
      issues.push({ code: "EMPTY_SHEET", severity: "error", sheetId: sheet.id, message: `${sheet.name} 没有内容。` });
    }
    if (sheet.cells.length >= 20 && sheet.freeze.rows === 0 && sheet.freeze.columns === 0) {
      issues.push({ code: "MISSING_FREEZE", severity: "warning", sheetId: sheet.id, message: `${sheet.name} 数据较多，建议冻结表头。` });
    }
    if (sheet.sourceNotes.some((note) => /安全截断/u.test(note))) {
      issues.push({ code: "TRUNCATED_SOURCE", severity: "warning", sheetId: sheet.id, message: `${sheet.name} 的源数据超过安全上限，仅导入了受控范围。` });
    }
    for (const [column, width] of Object.entries(sheet.columnWidths)) {
      const hasContent = sheet.cells.some((cell) => splitCellAddress(cell.address).column === column);
      if (width < 6 && hasContent) issues.push({ code: "COLUMN_TOO_NARROW", severity: "warning", sheetId: sheet.id, message: `${sheet.name} 的 ${column} 列可能显示不全。` });
      if (width > 50) issues.push({ code: "COLUMN_TOO_WIDE", severity: "warning", sheetId: sheet.id, message: `${sheet.name} 的 ${column} 列过宽。` });
    }
    for (const table of sheet.tables) {
      if (!rangeContains(sheet, table.range)) {
        issues.push({ code: "INVALID_TABLE", severity: "error", sheetId: sheet.id, message: `${table.name} 的范围包含空单元格。` });
      }
    }
    for (const chart of sheet.charts) {
      if (!chartReferenceExists(parsed, chart.categoryRange) || chart.series.some((series) => !chartReferenceExists(parsed, series.valuesRange))) {
        issues.push({ code: "INVALID_CHART_RANGE", severity: "error", sheetId: sheet.id, message: `${chart.title} 引用了不存在的数据范围。` });
      }
    }
    for (const cell of sheet.cells) {
      if (!cell.formula) {
        if (cell.type === "number" && cell.value !== null && cell.value !== undefined) {
          if (!cell.unit && parsed.metadata.sourceMappingStatus !== "structured") issues.push({ code: "MISSING_UNIT", severity: "warning", sheetId: sheet.id, cellAddress: cell.address, message: `${sheet.name}!${cell.address} 缺少单位。` });
          if (!cell.source && sheet.sourceNotes.length === 0) issues.push({ code: "MISSING_SOURCE", severity: "warning", sheetId: sheet.id, cellAddress: cell.address, message: `${sheet.name}!${cell.address} 缺少来源。` });
        }
        continue;
      }
      formulaCount += 1;
      if (/#(?:REF!|DIV\/0!|VALUE!|NAME\?|N\/A)/i.test(cell.formula)) {
        issues.push({ code: "FORMULA_ERROR", severity: "error", sheetId: sheet.id, cellAddress: cell.address, message: `${sheet.name}!${cell.address} 含公式错误。` });
        continue;
      }
      try {
        resolver.resolveCell(sheet.name, cell.address);
      } catch (error) {
        if (error instanceof FormulaEvaluationError) {
          issues.push({ code: error.code, severity: "error", sheetId: sheet.id, cellAddress: cell.address, message: error.message });
        } else {
          issues.push({ code: "FORMULA_ERROR", severity: "error", sheetId: sheet.id, cellAddress: cell.address, message: `${sheet.name}!${cell.address} 无法计算。` });
        }
      }
      for (const reference of formulaReferences(cell.formula, sheet.name)) {
        const targetSheet = parsed.sheets.find((candidate) => candidate.name === reference.sheetName);
        const present = new Set(targetSheet?.cells.map((candidate) => candidate.address) ?? []);
        const addresses = reference.end ? expandRange(reference.start, reference.end) : [reference.start];
        if (!targetSheet || addresses.some((address) => !present.has(address))) {
          const exists = issues.some((issue) => issue.sheetId === sheet.id && issue.cellAddress === cell.address && issue.code === "EMPTY_REFERENCE");
          if (!exists) issues.push({ code: "EMPTY_REFERENCE", severity: "error", sheetId: sheet.id, cellAddress: cell.address, message: `${sheet.name}!${cell.address} 引用了空单元格。` });
        }
      }
    }
  }

  const errorCount = issues.filter((issue) => issue.severity === "error").length;
  const warningCount = issues.filter((issue) => issue.severity === "warning").length;
  const score = Math.max(0, Math.min(100, 100 - errorCount * 20 - warningCount * 3));
  return { passed: errorCount === 0, score, formulaCount, checkedCellCount, issues };
}

function replaceSheetReferences(formula: string, oldName: string, newName: string): string {
  const escapedOld = oldName.replace(/'/g, "''").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const replacement = `'${newName.replace(/'/g, "''")}'!`;
  return formula.replace(new RegExp(`'${escapedOld}'!`, "g"), replacement);
}

export function applyWorkbookEdit(workbook: WorkbookDocument, operation: WorkbookEditOperation): WorkbookDocument {
  const result = structuredClone(workbookDocumentSchema.parse(workbook)) as WorkbookDocument;
  if (operation.type === "add-sheet") {
    result.sheets.push(operation.sheet);
  } else if (operation.type === "set-active-sheet") {
    result.activeSheetId = operation.sheetId;
  } else {
    const index = result.sheets.findIndex((sheet) => sheet.id === operation.sheetId);
    if (index < 0) throw new Error(`Worksheet ${operation.sheetId} does not exist.`);
    const sheet = result.sheets[index];
    if (operation.type === "set-cell") {
      const cellIndex = sheet.cells.findIndex((cell) => cell.address === operation.cell.address);
      if (cellIndex >= 0) sheet.cells[cellIndex] = operation.cell;
      else sheet.cells.push(operation.cell);
    } else if (operation.type === "clear-cell") {
      sheet.cells = sheet.cells.filter((cell) => cell.address !== operation.address);
    } else if (operation.type === "rename-sheet") {
      const oldName = sheet.name;
      sheet.name = operation.name;
      for (const candidate of result.sheets) {
        for (const cell of candidate.cells) if (cell.formula) cell.formula = replaceSheetReferences(cell.formula, oldName, operation.name);
        for (const chart of candidate.charts) {
          chart.categoryRange = replaceSheetReferences(chart.categoryRange, oldName, operation.name);
          for (const series of chart.series) series.valuesRange = replaceSheetReferences(series.valuesRange, oldName, operation.name);
        }
      }
    } else if (operation.type === "delete-sheet") {
      if (result.sheets.length === 1) throw new Error("A workbook must contain at least one worksheet.");
      result.sheets.splice(index, 1);
      if (result.activeSheetId === operation.sheetId) result.activeSheetId = result.sheets[0].id;
    } else if (operation.type === "set-column-width") {
      sheet.columnWidths[operation.column] = operation.width;
    } else if (operation.type === "set-freeze") {
      sheet.freeze = { rows: operation.rows, columns: operation.columns };
    }
  }
  result.metadata.updatedAt = new Date().toISOString();
  return recalculateWorkbook(workbookDocumentSchema.parse(result));
}
