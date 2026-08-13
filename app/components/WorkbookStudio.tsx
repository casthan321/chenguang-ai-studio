"use client";

import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  LoaderCircle,
  Paperclip,
  Plus,
  Redo2,
  ShieldCheck,
  Snowflake,
  Trash2,
  Undo2,
  WandSparkles,
  X,
} from "lucide-react";
import {
  useMemo,
  useState,
  type CSSProperties,
} from "react";

import {
  applyWorkbookEdit,
  auditWorkbook,
  columnIndex,
  columnName,
  generateWorkbookFromBrief,
  splitCellAddress,
  type WorkbookEditOperation,
  type WorkbookQaIssue,
} from "@/lib/workbook-core";
import type {
  WorkbookCell,
  WorkbookCellValue,
  WorkbookDocument,
  WorkbookGenerateRequest,
  WorkbookSheet,
} from "@/lib/workbook-types";
import {
  exportWorkbookXlsx,
  safeWorkbookFileName,
} from "@/lib/workbook-xlsx";
import {
  extractSourceAttachments,
  SOURCE_ATTACHMENT_LIMIT,
  summarizeSourceAttachments,
  type SourceAttachment,
} from "@/lib/source-attachments";

const HISTORY_LIMIT = 20;
const DEFAULT_VISIBLE_ROWS = 24;
const DEFAULT_VISIBLE_COLUMNS = 10;
const MAX_VISIBLE_ROWS = 100;
const MAX_VISIBLE_COLUMNS = 30;

type NotifyTone = "success" | "error" | "info";
type InspectorTab = "cell" | "qa";

export interface WorkbookStudioInitialSource {
  title?: string;
  brief?: string;
  sourceContext?: string;
  fileNames?: readonly string[];
}

export interface WorkbookStudioProps {
  onBack: () => void;
  onNotify?: (message: string, tone?: NotifyTone) => void;
  initialSource?: WorkbookStudioInitialSource;
}

interface CellDraft {
  type: WorkbookCell["type"];
  value: string;
  formula: string;
  unit: string;
  source: string;
}

interface LocalNotice {
  message: string;
  tone: NotifyTone;
}

const SCENARIOS: Array<{
  value: WorkbookGenerateRequest["scenario"];
  label: string;
}> = [
  { value: "auto", label: "自动判断" },
  { value: "budget", label: "预算与财务" },
  { value: "project-plan", label: "项目计划" },
  { value: "data-analysis", label: "数据分析" },
  { value: "general", label: "通用工作簿" },
];

const CELL_TYPES: Array<{ value: WorkbookCell["type"]; label: string }> = [
  { value: "text", label: "文本" },
  { value: "number", label: "数字" },
  { value: "boolean", label: "布尔值" },
  { value: "date", label: "日期" },
  { value: "blank", label: "空白" },
];

function draftFromCell(cell?: WorkbookCell): CellDraft {
  const rawValue = cell?.formula ? cell.cachedValue : cell?.value;
  return {
    type: cell?.type ?? "text",
    value: rawValue === null || rawValue === undefined ? "" : String(rawValue),
    formula: cell?.formula ?? "",
    unit: cell?.unit ?? "",
    source: cell?.source ?? "",
  };
}

function parseBoolean(value: string): boolean {
  const normalized = value.trim().toLocaleLowerCase();
  if (["true", "1", "yes", "y", "是"].includes(normalized)) return true;
  if (["false", "0", "no", "n", "否"].includes(normalized)) return false;
  throw new Error("布尔值请填写 true / false、是 / 否或 1 / 0。");
}

function parseCellValue(type: WorkbookCell["type"], value: string): WorkbookCellValue {
  if (type === "blank") return null;
  if (type === "number") {
    if (!value.trim()) return null;
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) throw new Error("数字单元格必须填写有效数字。");
    return parsed;
  }
  if (type === "boolean") return parseBoolean(value);
  if (type === "date") {
    const normalized = value.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized) || !Number.isFinite(Date.parse(`${normalized}T00:00:00Z`))) {
      throw new Error("日期请使用 YYYY-MM-DD 格式。");
    }
    return normalized;
  }
  return value;
}

function displayCellValue(cell?: WorkbookCell): string {
  if (!cell) return "";
  const value = cell.formula ? cell.cachedValue : cell.value;
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number" && cell.style?.numberFormat?.includes("%")) {
    return `${(value * 100).toFixed(1)}%`;
  }
  if (typeof value === "number") return new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 }).format(value);
  return String(value);
}

function sheetCellMap(sheet: WorkbookSheet): Map<string, WorkbookCell> {
  return new Map(sheet.cells.map((cell) => [cell.address, cell]));
}

function visibleGridSize(sheet: WorkbookSheet): { rows: number; columns: number } {
  let maxRow = 1;
  let maxColumn = 1;
  for (const cell of sheet.cells) {
    const address = splitCellAddress(cell.address);
    maxRow = Math.max(maxRow, address.row);
    maxColumn = Math.max(maxColumn, columnIndex(address.column));
  }
  return {
    rows: Math.min(MAX_VISIBLE_ROWS, Math.max(DEFAULT_VISIBLE_ROWS, maxRow + 3)),
    columns: Math.min(MAX_VISIBLE_COLUMNS, Math.max(DEFAULT_VISIBLE_COLUMNS, maxColumn + 2)),
  };
}

function columnPixelWidth(sheet: WorkbookSheet, column: string): number {
  return Math.max(74, Math.min(420, Math.round((sheet.columnWidths[column] ?? 14) * 7.4)));
}

function rowPixelHeight(sheet: WorkbookSheet, row: number): number {
  return Math.max(32, Math.min(96, Math.round(sheet.rowHeights[String(row)] ?? 34)));
}

function frozenColumnLeft(sheet: WorkbookSheet, columnNumber: number): number {
  let left = 46;
  for (let index = 1; index < columnNumber; index += 1) {
    left += columnPixelWidth(sheet, columnName(index));
  }
  return left;
}

function frozenRowTop(sheet: WorkbookSheet, row: number): number {
  let top = 34;
  for (let index = 1; index < row; index += 1) top += rowPixelHeight(sheet, index);
  return top;
}

function nextSheetName(sheets: readonly WorkbookSheet[]): string {
  const names = new Set(sheets.map((sheet) => sheet.name.toLocaleLowerCase()));
  for (let index = 1; index <= 100; index += 1) {
    const candidate = `工作表 ${index}`;
    if (!names.has(candidate.toLocaleLowerCase())) return candidate;
  }
  return `工作表 ${Date.now().toString(36).slice(-5)}`;
}

function createSheet(sheets: readonly WorkbookSheet[]): WorkbookSheet {
  const name = nextSheetName(sheets);
  const suffix = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    id: `sheet-${suffix}`.slice(0, 80),
    name,
    cells: [
      {
        address: "A1",
        type: "text",
        value: name,
        style: {
          bold: true,
          fontSize: 18,
          fontColor: "#0F172A",
          fillColor: "#EEF2FF",
        },
      },
    ],
    columnWidths: { A: 20 },
    rowHeights: { "1": 32 },
    freeze: { rows: 0, columns: 0 },
    tables: [],
    charts: [],
    hideGridLines: true,
    sourceNotes: [],
  };
}

function issueLabel(issue: WorkbookQaIssue): string {
  if (issue.severity === "error") return "错误";
  if (issue.severity === "warning") return "建议";
  return "提示";
}

export function WorkbookStudio({ onBack, onNotify, initialSource }: WorkbookStudioProps) {
  const [title, setTitle] = useState(initialSource?.title ?? "");
  const [brief, setBrief] = useState(initialSource?.brief ?? "");
  const [scenario, setScenario] = useState<WorkbookGenerateRequest["scenario"]>("auto");
  const [locale, setLocale] = useState("zh-CN");
  const [currency, setCurrency] = useState("CNY");
  const [sourceContext, setSourceContext] = useState(initialSource?.sourceContext ?? "");
  const [sourceFilesText, setSourceFilesText] = useState((initialSource?.fileNames ?? []).join("、"));
  const [sourceAttachments, setSourceAttachments] = useState<SourceAttachment[]>([]);
  const [readingSources, setReadingSources] = useState(false);
  const [sourceErrors, setSourceErrors] = useState<string[]>([]);
  const [workbook, setWorkbook] = useState<WorkbookDocument | null>(null);
  const [history, setHistory] = useState<WorkbookDocument[]>([]);
  const [future, setFuture] = useState<WorkbookDocument[]>([]);
  const [selectedAddress, setSelectedAddress] = useState("A1");
  const [cellDraft, setCellDraft] = useState<CellDraft>(() => draftFromCell());
  const [renameDraft, setRenameDraft] = useState("");
  const [columnWidthDraft, setColumnWidthDraft] = useState("14");
  const [freezeRowsDraft, setFreezeRowsDraft] = useState("0");
  const [freezeColumnsDraft, setFreezeColumnsDraft] = useState("0");
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("cell");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState<LocalNotice | null>(null);

  const activeSheet = useMemo(
    () => workbook?.sheets.find((sheet) => sheet.id === workbook.activeSheetId) ?? workbook?.sheets[0],
    [workbook],
  );
  const cellMap = useMemo(() => activeSheet ? sheetCellMap(activeSheet) : new Map<string, WorkbookCell>(), [activeSheet]);
  const selectedCell = cellMap.get(selectedAddress);
  const selectedColumn = splitCellAddress(selectedAddress).column;
  const qa = useMemo(() => workbook ? auditWorkbook(workbook) : null, [workbook]);
  const sourceTables = useMemo(
    () => sourceAttachments.flatMap((attachment) => attachment.tables ?? []),
    [sourceAttachments],
  );

  const notify = (message: string, tone: NotifyTone = "info") => {
    setNotice({ message, tone });
    onNotify?.(message, tone);
  };

  const addSourceFiles = async (files: File[]) => {
    if (!files.length) return;
    setReadingSources(true);
    try {
      const result = await extractSourceAttachments(files, sourceAttachments);
      setSourceAttachments(result.attachments);
      setSourceErrors(result.errors);
      setSourceContext(summarizeSourceAttachments(result.attachments));
      setSourceFilesText(result.attachments.map((attachment) => attachment.name).join("、"));
      if (result.attachments.length) {
        const tableCount = result.attachments.reduce((sum, attachment) => sum + (attachment.tables?.length ?? 0), 0);
        notify(
          tableCount > 0
            ? `已安全读取 ${result.attachments.length} 个来源文件，并保留 ${tableCount} 个结构化数据表。`
            : `已安全读取 ${result.attachments.length} 个来源文件；未发现可映射表格，生成时会明确标记为示例。`,
          tableCount > 0 ? "success" : "info",
        );
      }
    } finally {
      setReadingSources(false);
    }
  };

  const syncEditorDrafts = (
    next: WorkbookDocument,
    sheetId = next.activeSheetId,
    address = selectedAddress,
  ) => {
    const sheet = next.sheets.find((candidate) => candidate.id === sheetId) ?? next.sheets[0];
    const column = splitCellAddress(address).column;
    setCellDraft(draftFromCell(sheet.cells.find((cell) => cell.address === address)));
    setRenameDraft(sheet.name);
    setColumnWidthDraft(String(sheet.columnWidths[column] ?? 14));
    setFreezeRowsDraft(String(sheet.freeze.rows));
    setFreezeColumnsDraft(String(sheet.freeze.columns));
    setConfirmDeleteId(null);
  };

  const commitDocument = (next: WorkbookDocument, message?: string) => {
    if (!workbook) return;
    setHistory((current) => [...current.slice(-(HISTORY_LIMIT - 1)), workbook]);
    setFuture([]);
    setWorkbook(next);
    syncEditorDrafts(next);
    if (message) notify(message, "success");
  };

  const commitOperation = (operation: WorkbookEditOperation, message?: string) => {
    if (!workbook) return;
    try {
      commitDocument(applyWorkbookEdit(workbook, operation), message);
    } catch (error) {
      notify(error instanceof Error ? error.message : "无法完成此编辑。", "error");
    }
  };

  const generate = async () => {
    if (brief.trim().length < 2) {
      notify("请先填写至少 2 个字的工作簿简报。", "error");
      return;
    }
    const normalizedCurrency = currency.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(normalizedCurrency)) {
      notify("币种请填写 3 位 ISO 代码，例如 CNY、USD。", "error");
      return;
    }
    const combinedBrief = sourceContext.trim()
      ? `${brief.trim()}\n\n已提取来源上下文：\n${sourceContext.trim()}`
      : brief.trim();
    if (combinedBrief.length > 20_000) {
      notify("简报与来源上下文合计不能超过 20,000 字。", "error");
      return;
    }
    const sourceFiles = sourceFilesText
      .split(/[、,，;；\n]/)
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 100);
    setGenerating(true);
    try {
      await Promise.resolve();
      const next = generateWorkbookFromBrief({
        brief: combinedBrief,
        title: title.trim() || undefined,
        scenario,
        locale,
        currency: normalizedCurrency,
        sourceFiles,
        sourceTables,
        generatedBy: "local",
      });
      setWorkbook(next);
      setHistory([]);
      setFuture([]);
      setSelectedAddress("A1");
      syncEditorDrafts(next, next.activeSheetId, "A1");
      setInspectorTab("cell");
      const report = auditWorkbook(next);
      notify(
        next.metadata.sourceMappingStatus === "unmapped"
          ? `未能把来源文件映射为结构化数据；已生成可编辑示例并加入 QA 警告（${report.score} 分）。`
          : `工作簿已可靠生成，QA ${report.score} 分。`,
        next.metadata.sourceMappingStatus === "unmapped" ? "info" : report.passed ? "success" : "info",
      );
    } catch (error) {
      notify(error instanceof Error ? error.message : "生成失败，请检查输入后重试。", "error");
    } finally {
      setGenerating(false);
    }
  };

  const activateSheet = (sheetId: string, address = "A1") => {
    if (!workbook) return;
    const next = { ...workbook, activeSheetId: sheetId };
    setWorkbook(next);
    setSelectedAddress(address);
    syncEditorDrafts(next, sheetId, address);
  };

  const selectCell = (address: string) => {
    if (!activeSheet) return;
    setSelectedAddress(address);
    setCellDraft(draftFromCell(cellMap.get(address)));
    setColumnWidthDraft(String(activeSheet.columnWidths[splitCellAddress(address).column] ?? 14));
  };

  const applyCellDraft = () => {
    if (!activeSheet) return;
    try {
      const formula = cellDraft.formula.trim();
      const base = {
        address: selectedAddress,
        type: cellDraft.type,
        ...(selectedCell?.style ? { style: selectedCell.style } : {}),
        ...(selectedCell?.comment ? { comment: selectedCell.comment } : {}),
        ...(cellDraft.unit.trim() ? { unit: cellDraft.unit.trim() } : {}),
        ...(cellDraft.source.trim() ? { source: cellDraft.source.trim() } : {}),
      };
      const cell: WorkbookCell = formula
        ? { ...base, formula: formula.startsWith("=") ? formula : `=${formula}`, cachedValue: selectedCell?.cachedValue ?? null }
        : { ...base, value: parseCellValue(cellDraft.type, cellDraft.value) };
      commitOperation({ type: "set-cell", sheetId: activeSheet.id, cell }, `${activeSheet.name}!${selectedAddress} 已更新。`);
    } catch (error) {
      notify(error instanceof Error ? error.message : "单元格内容无效。", "error");
    }
  };

  const updateFormulaBar = (value: string) => {
    if (value.startsWith("=")) {
      setCellDraft((current) => ({ ...current, formula: value }));
    } else {
      setCellDraft((current) => ({ ...current, formula: "", value }));
    }
  };

  const renameSheet = () => {
    if (!activeSheet || renameDraft.trim() === activeSheet.name) return;
    commitOperation({ type: "rename-sheet", sheetId: activeSheet.id, name: renameDraft.trim() }, "工作表已重命名，跨表公式引用同步更新。" );
  };

  const addSheet = () => {
    if (!workbook) return;
    try {
      const sheet = createSheet(workbook.sheets);
      const next = applyWorkbookEdit(
        applyWorkbookEdit(workbook, { type: "add-sheet", sheet }),
        { type: "set-active-sheet", sheetId: sheet.id },
      );
      commitDocument(next, `已新增 ${sheet.name}。`);
      setSelectedAddress("A1");
      syncEditorDrafts(next, sheet.id, "A1");
    } catch (error) {
      notify(error instanceof Error ? error.message : "新增工作表失败。", "error");
    }
  };

  const deleteSheet = () => {
    if (!workbook) return;
    if (!activeSheet || confirmDeleteId !== activeSheet.id) {
      setConfirmDeleteId(activeSheet?.id ?? null);
      return;
    }
    try {
      const next = applyWorkbookEdit(workbook, { type: "delete-sheet", sheetId: activeSheet.id });
      commitDocument(next, `${activeSheet.name} 已删除。`);
      setConfirmDeleteId(null);
      setSelectedAddress("A1");
      syncEditorDrafts(next, next.activeSheetId, "A1");
    } catch (error) {
      notify(error instanceof Error ? error.message : "删除工作表失败。", "error");
    }
  };

  const applyViewSettings = () => {
    if (!activeSheet) return;
    const width = Number(columnWidthDraft);
    const rows = Number(freezeRowsDraft);
    const columns = Number(freezeColumnsDraft);
    if (!Number.isFinite(width) || width < 3 || width > 80) {
      notify("列宽必须在 3 到 80 之间。", "error");
      return;
    }
    if (!Number.isInteger(rows) || rows < 0 || rows > 100 || !Number.isInteger(columns) || columns < 0 || columns > 100) {
      notify("冻结行列必须是 0 到 100 的整数。", "error");
      return;
    }
    try {
      let next = applyWorkbookEdit(workbook!, { type: "set-column-width", sheetId: activeSheet.id, column: selectedColumn, width });
      next = applyWorkbookEdit(next, { type: "set-freeze", sheetId: activeSheet.id, rows, columns });
      commitDocument(next, "列宽与冻结窗格已更新。" );
    } catch (error) {
      notify(error instanceof Error ? error.message : "视图设置无效。", "error");
    }
  };

  const undo = () => {
    if (!workbook || history.length === 0) return;
    const previous = history[history.length - 1];
    setHistory((current) => current.slice(0, -1));
    setFuture((current) => [workbook, ...current].slice(0, HISTORY_LIMIT));
    setWorkbook(previous);
    syncEditorDrafts(previous);
    notify("已撤销上一步编辑。", "info");
  };

  const redo = () => {
    if (!workbook || future.length === 0) return;
    const next = future[0];
    setFuture((current) => current.slice(1));
    setHistory((current) => [...current.slice(-(HISTORY_LIMIT - 1)), workbook]);
    setWorkbook(next);
    syncEditorDrafts(next);
    notify("已重做编辑。", "info");
  };

  const selectIssue = (issue: WorkbookQaIssue) => {
    if (!workbook || !issue.sheetId) return;
    activateSheet(issue.sheetId, issue.cellAddress ?? "A1");
    setInspectorTab(issue.cellAddress ? "cell" : "qa");
  };

  const exportXlsx = async () => {
    if (!workbook || !qa) return;
    if (!qa.passed) {
      setInspectorTab("qa");
      notify(`工作簿 QA 未通过：存在 ${qa.issues.filter((issue) => issue.severity === "error").length} 个阻断错误，请修复后再导出。`, "error");
      return;
    }
    setExporting(true);
    try {
      const blob = await exportWorkbookXlsx(workbook, { strictQa: true });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = safeWorkbookFileName(workbook.title);
      anchor.click();
      globalThis.setTimeout(() => URL.revokeObjectURL(url), 1_000);
      notify("XLSX 已通过严格 QA 并开始下载。", "success");
    } catch (error) {
      setInspectorTab("qa");
      notify(error instanceof Error ? error.message : "XLSX 导出失败。", "error");
    } finally {
      setExporting(false);
    }
  };

  if (!workbook || !activeSheet || !qa) {
    return (
      <main className="workbook-studio workbook-studio-setup" data-generation-engine="local-deterministic">
        <header className="workbook-studio-setup-header">
          <button type="button" className="workbook-icon-button" onClick={onBack} aria-label="返回作品库">
            <ArrowLeft size={18} />
          </button>
          <div>
            <span className="workbook-eyebrow"><FileSpreadsheet size={14} /> Excel 工作簿</span>
            <h1>从简报生成可审计的工作簿</h1>
            <p>当前采用本地确定性生成，始终可用；所有输入、公式、单位和来源都能逐格检查。</p>
          </div>
        </header>

        {notice ? (
          <div className={`workbook-notice is-${notice.tone}`} role={notice.tone === "error" ? "alert" : "status"}>
            {notice.tone === "error" ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
            <span>{notice.message}</span>
            <button type="button" onClick={() => setNotice(null)} aria-label="关闭提示"><X size={14} /></button>
          </div>
        ) : null}

        <section className="workbook-brief-card" aria-label="工作簿生成设置">
          <div className="workbook-field workbook-field-wide">
            <label htmlFor="workbook-brief">希望生成什么工作簿？</label>
            <textarea
              id="workbook-brief"
              value={brief}
              onChange={(event) => setBrief(event.target.value)}
              placeholder="例如：制作 2027 年市场预算，全年预算 1200 万，按部门展示预算、实际、差异和执行率。"
              rows={6}
              maxLength={20_000}
            />
            <small>{brief.length.toLocaleString()} / 20,000</small>
          </div>

          <div className="workbook-brief-grid">
            <div className="workbook-field">
              <label htmlFor="workbook-title">文件标题（选填）</label>
              <input id="workbook-title" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={160} placeholder="AI 工作簿" />
            </div>
            <div className="workbook-field">
              <label htmlFor="workbook-scenario">业务场景</label>
              <select id="workbook-scenario" value={scenario} onChange={(event) => setScenario(event.target.value as WorkbookGenerateRequest["scenario"])}>
                {SCENARIOS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
            </div>
            <div className="workbook-field">
              <label htmlFor="workbook-locale">语言与地区</label>
              <select id="workbook-locale" value={locale} onChange={(event) => setLocale(event.target.value)}>
                <option value="zh-CN">简体中文（中国）</option>
                <option value="zh-HK">繁体中文（香港）</option>
                <option value="en-US">English (United States)</option>
              </select>
            </div>
            <div className="workbook-field">
              <label htmlFor="workbook-currency">币种</label>
              <input id="workbook-currency" value={currency} onChange={(event) => setCurrency(event.target.value.toUpperCase())} maxLength={3} spellCheck={false} />
            </div>
          </div>

          <details className="workbook-source-context" open={Boolean(initialSource?.sourceContext || initialSource?.fileNames?.length)}>
            <summary>来源上下文与文件记录</summary>
            <div className="workbook-source-grid">
              <label className="workbook-source-upload workbook-field-wide">
                <input
                  type="file"
                  multiple
                  accept=".txt,.md,.markdown,.csv,.docx,.xlsx,.pptx,.pdf"
                  disabled={readingSources || sourceAttachments.length >= SOURCE_ATTACHMENT_LIMIT}
                  onChange={(event) => {
                    const files = Array.from(event.currentTarget.files ?? []);
                    event.currentTarget.value = "";
                    void addSourceFiles(files);
                  }}
                />
                {readingSources ? <LoaderCircle className="spin" size={17} /> : <Paperclip size={17} />}
                <span>
                  <b>{readingSources ? "正在安全提取…" : "上传来源文件"}</b>
                  <small>TXT、Markdown、CSV、DOCX、XLSX、PPTX 或 PDF，最多 {SOURCE_ATTACHMENT_LIMIT} 个</small>
                </span>
              </label>
              {sourceAttachments.length ? (
                <div className="workbook-source-files workbook-field-wide">
                  {sourceAttachments.map((attachment) => (
                    <span key={attachment.id}>
                      <FileSpreadsheet size={14} />
                      <b>{attachment.name}</b>
                      <small>
                        {attachment.tables?.length ? `${attachment.tables.length} 个数据表` : "文本上下文"}
                        {attachment.warning ? ` · ${attachment.warning}` : ""}
                      </small>
                      <button
                        type="button"
                        aria-label={`移除 ${attachment.name}`}
                        onClick={() => {
                          const next = sourceAttachments.filter((item) => item.id !== attachment.id);
                          setSourceAttachments(next);
                          setSourceContext(summarizeSourceAttachments(next));
                          setSourceFilesText(next.map((item) => item.name).join("、"));
                        }}
                      >
                        <X size={13} />
                      </button>
                    </span>
                  ))}
                </div>
              ) : null}
              {sourceErrors.length ? (
                <ul className="workbook-source-errors workbook-field-wide" role="alert">
                  {sourceErrors.map((error) => <li key={error}>{error}</li>)}
                </ul>
              ) : null}
              <div className="workbook-field">
                <label htmlFor="workbook-source-files">来源文件名</label>
                <input id="workbook-source-files" value={sourceFilesText} onChange={(event) => setSourceFilesText(event.target.value)} placeholder="预算说明.docx、销售数据.csv" />
              </div>
              <div className="workbook-field workbook-field-wide">
                <label htmlFor="workbook-source-text">已提取的来源内容</label>
                <textarea id="workbook-source-text" value={sourceContext} onChange={(event) => setSourceContext(event.target.value)} rows={5} placeholder="宿主可把已上传文件的提取文本传入这里；内容将纳入生成简报与来源记录。" />
              </div>
            </div>
          </details>

          <footer className="workbook-brief-footer">
            <span><ShieldCheck size={15} /> 真实公式 · 单位与来源 · 错误阻断导出</span>
            <button type="button" className="workbook-primary-button" onClick={generate} disabled={generating}>
              <WandSparkles size={17} /> {generating ? "正在生成…" : "可靠生成工作簿"}
            </button>
          </footer>
        </section>
      </main>
    );
  }

  const grid = visibleGridSize(activeSheet);
  const columns = Array.from({ length: grid.columns }, (_, index) => columnName(index + 1));
  const rows = Array.from({ length: grid.rows }, (_, index) => index + 1);
  const formulaBarValue = cellDraft.formula || cellDraft.value;
  const errorCount = qa.issues.filter((issue) => issue.severity === "error").length;
  const warningCount = qa.issues.filter((issue) => issue.severity === "warning").length;

  return (
    <main className="workbook-studio workbook-studio-editor" data-generation-engine="local-deterministic">
      <header className="workbook-toolbar">
        <button type="button" className="workbook-icon-button" onClick={onBack} aria-label="返回作品库"><ArrowLeft size={18} /></button>
        <div className="workbook-title-block">
          <FileSpreadsheet size={18} />
          <span><b>{workbook.title}</b><small>{workbook.sheets.length} 个工作表 · 本地可靠生成</small></span>
        </div>
        <div className="workbook-toolbar-actions">
          <button type="button" className="workbook-icon-button" onClick={undo} disabled={!history.length} aria-label="撤销"><Undo2 size={17} /></button>
          <button type="button" className="workbook-icon-button" onClick={redo} disabled={!future.length} aria-label="重做"><Redo2 size={17} /></button>
          <button type="button" className={`workbook-qa-button ${qa.passed ? "is-passed" : "is-blocked"}`} onClick={() => setInspectorTab("qa")}>
            {qa.passed ? <ShieldCheck size={16} /> : <AlertTriangle size={16} />} QA {qa.score}
          </button>
          <button type="button" className="workbook-primary-button" onClick={exportXlsx} disabled={exporting || !qa.passed} title={!qa.passed ? "请先修复 QA 错误" : "导出 XLSX"}>
            <Download size={16} /> {exporting ? "导出中…" : "导出 Excel"}
          </button>
        </div>
      </header>

      {notice ? (
        <div className={`workbook-notice workbook-editor-notice is-${notice.tone}`} role={notice.tone === "error" ? "alert" : "status"}>
          {notice.tone === "error" ? <AlertTriangle size={15} /> : <CheckCircle2 size={15} />}
          <span>{notice.message}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="关闭提示"><X size={13} /></button>
        </div>
      ) : null}

      <nav className="workbook-sheet-tabs" aria-label="工作表">
        <div className="workbook-sheet-tab-scroll">
          {workbook.sheets.map((sheet) => (
            <button key={sheet.id} type="button" className={sheet.id === activeSheet.id ? "active" : ""} onClick={() => activateSheet(sheet.id)}>
              {sheet.name}
            </button>
          ))}
        </div>
        <button type="button" className="workbook-add-sheet" onClick={addSheet}><Plus size={15} /> 新建</button>
      </nav>

      <section className="workbook-editor-body">
        <div className="workbook-grid-area">
          <div className="workbook-formula-bar">
            <strong>{selectedAddress}</strong>
            <span>fx</span>
            <input
              aria-label="公式栏"
              value={formulaBarValue}
              onChange={(event) => updateFormulaBar(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") applyCellDraft();
              }}
              placeholder="输入值，或以 = 开头输入公式"
              spellCheck={false}
            />
            <button type="button" onClick={applyCellDraft}>应用</button>
          </div>

          <div className="workbook-grid-scroll" role="region" aria-label={`${activeSheet.name} 数据网格`}>
            <table className="workbook-grid-table">
              <thead>
                <tr>
                  <th className="workbook-grid-corner" style={{ position: "sticky", top: 0, left: 0, zIndex: 8 }} aria-hidden="true" />
                  {columns.map((column, columnOffset) => {
                    const number = columnOffset + 1;
                    const frozen = number <= activeSheet.freeze.columns;
                    return (
                      <th
                        key={column}
                        scope="col"
                        className={frozen ? "workbook-column-header is-frozen-column" : "workbook-column-header"}
                        style={{
                          width: columnPixelWidth(activeSheet, column),
                          minWidth: columnPixelWidth(activeSheet, column),
                          position: "sticky",
                          top: 0,
                          left: frozen ? frozenColumnLeft(activeSheet, number) : undefined,
                          zIndex: frozen ? 7 : 5,
                        }}
                      >{column}</th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const height = rowPixelHeight(activeSheet, row);
                  const frozenRow = row <= activeSheet.freeze.rows;
                  return (
                    <tr key={row} style={{ height }}>
                      <th scope="row" className={frozenRow ? "workbook-row-header is-frozen-row" : "workbook-row-header"} style={{ position: "sticky", left: 0, top: frozenRow ? frozenRowTop(activeSheet, row) : undefined, zIndex: frozenRow ? 7 : 4 }}>{row}</th>
                      {columns.map((column, columnOffset) => {
                        const address = `${column}${row}`;
                        const cell = cellMap.get(address);
                        const frozenColumn = columnOffset + 1 <= activeSheet.freeze.columns;
                        const selected = address === selectedAddress;
                        const fill = cell?.style?.fillColor ?? (frozenRow || frozenColumn ? "#FFFFFF" : undefined);
                        const tdStyle: CSSProperties = {
                          width: columnPixelWidth(activeSheet, column),
                          minWidth: columnPixelWidth(activeSheet, column),
                          position: frozenRow || frozenColumn ? "sticky" : undefined,
                          top: frozenRow ? frozenRowTop(activeSheet, row) : undefined,
                          left: frozenColumn ? frozenColumnLeft(activeSheet, columnOffset + 1) : undefined,
                          zIndex: frozenRow && frozenColumn ? 6 : frozenRow || frozenColumn ? 3 : 1,
                          background: fill,
                        };
                        const buttonStyle: CSSProperties = {
                          color: cell?.style?.fontColor,
                          background: fill,
                          fontFamily: cell?.style?.fontFamily,
                          fontSize: cell?.style?.fontSize,
                          fontWeight: cell?.style?.bold ? 700 : undefined,
                          fontStyle: cell?.style?.italic ? "italic" : undefined,
                          textAlign: cell?.style?.horizontalAlign,
                          whiteSpace: cell?.style?.wrapText ? "normal" : "nowrap",
                        };
                        const classNames = [
                          "workbook-grid-cell",
                          cell?.formula ? "is-formula" : "",
                          selected ? "is-selected" : "",
                          frozenRow ? "is-frozen-row" : "",
                          frozenColumn ? "is-frozen-column" : "",
                        ].filter(Boolean).join(" ");
                        return (
                          <td key={address} className={classNames} style={tdStyle} data-address={address}>
                            <button type="button" style={buttonStyle} title={cell?.formula ?? displayCellValue(cell)} onClick={() => selectCell(address)}>
                              {displayCellValue(cell)}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <aside className="workbook-mobile-inspector workbook-inspector" aria-label="工作簿检查器">
          <div className="workbook-inspector-tabs" role="tablist" aria-label="检查器类型">
            <button type="button" role="tab" aria-selected={inspectorTab === "cell"} className={inspectorTab === "cell" ? "active" : ""} onClick={() => setInspectorTab("cell")}>单元格</button>
            <button type="button" role="tab" aria-selected={inspectorTab === "qa"} className={inspectorTab === "qa" ? "active" : ""} onClick={() => setInspectorTab("qa")}>
              质量检查 {errorCount ? <span>{errorCount}</span> : null}
            </button>
          </div>

          {inspectorTab === "cell" ? (
            <div className="workbook-inspector-scroll workbook-cell-inspector" role="tabpanel">
              <section className="workbook-inspector-section">
                <div className="workbook-section-title"><span><b>{activeSheet.name}!{selectedAddress}</b><small>{selectedCell?.formula ? "公式单元格" : selectedCell ? "输入单元格" : "空单元格"}</small></span></div>
                <div className="workbook-field">
                  <label htmlFor="workbook-cell-type">数据类型</label>
                  <select id="workbook-cell-type" value={cellDraft.type} onChange={(event) => setCellDraft((current) => ({ ...current, type: event.target.value as WorkbookCell["type"] }))}>
                    {CELL_TYPES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                  </select>
                </div>
                <div className="workbook-field">
                  <label htmlFor="workbook-cell-value">值</label>
                  <input id="workbook-cell-value" value={cellDraft.value} onChange={(event) => setCellDraft((current) => ({ ...current, value: event.target.value }))} disabled={Boolean(cellDraft.formula)} placeholder={cellDraft.formula ? "公式单元格使用计算结果" : "单元格值"} />
                </div>
                <div className="workbook-field">
                  <label htmlFor="workbook-cell-formula">公式</label>
                  <input id="workbook-cell-formula" value={cellDraft.formula} onChange={(event) => setCellDraft((current) => ({ ...current, formula: event.target.value }))} placeholder="例如 =SUM(B2:B8)" spellCheck={false} />
                </div>
                <div className="workbook-field-row">
                  <div className="workbook-field">
                    <label htmlFor="workbook-cell-unit">单位</label>
                    <input id="workbook-cell-unit" value={cellDraft.unit} onChange={(event) => setCellDraft((current) => ({ ...current, unit: event.target.value }))} placeholder="CNY / % / 人" />
                  </div>
                  <div className="workbook-field">
                    <label htmlFor="workbook-cell-source">来源</label>
                    <input id="workbook-cell-source" value={cellDraft.source} onChange={(event) => setCellDraft((current) => ({ ...current, source: event.target.value }))} placeholder="文件、页码或 URL" />
                  </div>
                </div>
                <div className="workbook-inspector-actions">
                  <button type="button" className="workbook-secondary-button" onClick={() => commitOperation({ type: "clear-cell", sheetId: activeSheet.id, address: selectedAddress }, `${activeSheet.name}!${selectedAddress} 已清空。`)}>清空</button>
                  <button type="button" className="workbook-primary-button" onClick={applyCellDraft}>应用改单元格</button>
                </div>
              </section>

              <section className="workbook-inspector-section">
                <div className="workbook-section-title"><span><b>工作表</b><small>结构与可读性设置</small></span></div>
                <div className="workbook-field">
                  <label htmlFor="workbook-sheet-name">工作表名称</label>
                  <div className="workbook-inline-control"><input id="workbook-sheet-name" value={renameDraft} onChange={(event) => setRenameDraft(event.target.value)} maxLength={31} /><button type="button" onClick={renameSheet}>重命名</button></div>
                </div>
                <div className="workbook-field-row workbook-view-settings">
                  <div className="workbook-field">
                    <label htmlFor="workbook-column-width">{selectedColumn} 列宽</label>
                    <input id="workbook-column-width" type="number" min={3} max={80} step={1} value={columnWidthDraft} onChange={(event) => setColumnWidthDraft(event.target.value)} />
                  </div>
                  <div className="workbook-field">
                    <label htmlFor="workbook-freeze-rows"><Snowflake size={12} /> 冻结行</label>
                    <input id="workbook-freeze-rows" type="number" min={0} max={100} step={1} value={freezeRowsDraft} onChange={(event) => setFreezeRowsDraft(event.target.value)} />
                  </div>
                  <div className="workbook-field">
                    <label htmlFor="workbook-freeze-columns"><Snowflake size={12} /> 冻结列</label>
                    <input id="workbook-freeze-columns" type="number" min={0} max={100} step={1} value={freezeColumnsDraft} onChange={(event) => setFreezeColumnsDraft(event.target.value)} />
                  </div>
                </div>
                <button type="button" className="workbook-secondary-button workbook-full-button" onClick={applyViewSettings}>应用列宽与冻结</button>

                <div className="workbook-sheet-danger-zone">
                  {confirmDeleteId === activeSheet.id ? (
                    <div><span>确认删除“{activeSheet.name}”？此操作可撤销。</span><button type="button" onClick={() => setConfirmDeleteId(null)}>取消</button></div>
                  ) : null}
                  <button type="button" className="workbook-danger-button" onClick={deleteSheet} disabled={workbook.sheets.length === 1}>
                    <Trash2 size={14} /> {confirmDeleteId === activeSheet.id ? "确认删除工作表" : "删除工作表"}
                  </button>
                </div>
              </section>
            </div>
          ) : (
            <div className="workbook-inspector-scroll workbook-qa-panel" role="tabpanel">
              <section className={`workbook-qa-summary ${qa.passed ? "is-passed" : "is-blocked"}`}>
                {qa.passed ? <ShieldCheck size={26} /> : <AlertTriangle size={26} />}
                <span><b>{qa.score} / 100</b><small>{qa.passed ? "通过严格导出门槛" : "存在必须修复的错误"}</small></span>
              </section>
              <div className="workbook-qa-metrics">
                <span><b>{qa.checkedCellCount}</b><small>已检查单元格</small></span>
                <span><b>{qa.formulaCount}</b><small>已校验公式</small></span>
                <span><b>{errorCount}</b><small>阻断错误</small></span>
                <span><b>{warningCount}</b><small>优化建议</small></span>
              </div>
              <div className="workbook-qa-list">
                {qa.issues.length === 0 ? (
                  <div className="workbook-qa-empty"><CheckCircle2 size={20} /><span><b>未发现问题</b><small>公式、引用、表格与图表范围均已通过检查。</small></span></div>
                ) : qa.issues.map((issue, index) => (
                  <button key={`${issue.code}-${issue.sheetId ?? "workbook"}-${issue.cellAddress ?? index}`} type="button" className={`workbook-qa-issue is-${issue.severity}`} onClick={() => selectIssue(issue)}>
                    {issue.severity === "error" ? <AlertTriangle size={15} /> : <CheckCircle2 size={15} />}
                    <span><b>{issueLabel(issue)} · {issue.code}</b><small>{issue.message}</small></span>
                  </button>
                ))}
              </div>
              <button type="button" className="workbook-primary-button workbook-full-button" onClick={exportXlsx} disabled={exporting || !qa.passed}>
                <Download size={16} /> {qa.passed ? "通过 QA 并导出 Excel" : `先修复 ${errorCount} 个错误`}
              </button>
            </div>
          )}
        </aside>
      </section>
    </main>
  );
}
