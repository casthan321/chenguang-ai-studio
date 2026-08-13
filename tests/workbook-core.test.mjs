import assert from "node:assert/strict";
import test from "node:test";

import {
  applyWorkbookEdit,
  auditWorkbook,
  evaluateWorkbookFormula,
  generateWorkbookFromBrief,
  inferWorkbookScenario,
} from "../lib/workbook-core.ts";
import { workbookDocumentSchema } from "../lib/workbook-types.ts";

const request = (brief, scenario = "auto") => ({
  brief,
  scenario,
  locale: "zh-CN",
  currency: "CNY",
  sourceFiles: [],
  generatedBy: "local",
});

test("workbook scenario inference covers budgets, project plans, and analysis", () => {
  assert.equal(inferWorkbookScenario("2027 年度预算与费用预测"), "budget");
  assert.equal(inferWorkbookScenario("产品发布项目、负责人、里程碑和排期"), "project-plan");
  assert.equal(inferWorkbookScenario("分析 12 个月销售营收趋势"), "data-analysis");
  assert.equal(inferWorkbookScenario("帮我创建一个清晰的表格"), "general");
});

for (const [scenario, brief] of [
  ["budget", "制作 1200 万年度预算和实际支出分析"],
  ["project-plan", "制作 100 万软件项目计划、任务和里程碑"],
  ["data-analysis", "分析 1200 万月度营收、成本和利润趋势"],
]) {
  test(`${scenario} generation is structured, formula-driven, and QA-clean`, () => {
    const workbook = generateWorkbookFromBrief(request(brief, scenario));
    assert.doesNotThrow(() => workbookDocumentSchema.parse(workbook));
    assert.equal(workbook.sheets.length, 2);
    assert.equal(workbook.metadata.scenario, scenario);
    assert.deepEqual(workbook.metadata.sourceFiles, []);
    assert.ok(workbook.sheets.some((sheet) => sheet.tables.length > 0));
    assert.ok(workbook.sheets.some((sheet) => sheet.charts.length > 0));
    assert.ok(workbook.sheets.flatMap((sheet) => sheet.cells).some((cell) => cell.formula?.startsWith("=")));
    assert.ok(workbook.sheets.flatMap((sheet) => sheet.cells).filter((cell) => cell.formula).every((cell) => cell.value === undefined));
    const qa = auditWorkbook(workbook);
    assert.equal(qa.passed, true, JSON.stringify(qa.issues));
    assert.equal(qa.score, 100, JSON.stringify(qa.issues));
    assert.ok(qa.formulaCount >= 10);
  });
}

test("formula engine evaluates SUM, AVERAGE, IF, MAX, ranges, and cross-sheet references", () => {
  const budget = generateWorkbookFromBrief(request("年度预算 1000 万", "budget"));
  assert.equal(evaluateWorkbookFormula(budget, "budget-detail", "C11"), 10_000_000);
  assert.equal(evaluateWorkbookFormula(budget, "budget-summary", "B4"), 10_000_000);
  assert.equal(evaluateWorkbookFormula(budget, "budget-detail", "F11"), 0.95);

  const project = generateWorkbookFromBrief(request("项目计划 100 万", "project-plan"));
  assert.equal(evaluateWorkbookFormula(project, "project-tasks", "H6"), 5);
  assert.equal(evaluateWorkbookFormula(project, "project-tasks", "I6"), "已完成");
  assert.equal(evaluateWorkbookFormula(project, "project-overview", "B6"), 47);
});

test("structured source tables generate editable source-derived sheets, tables, charts and provenance", () => {
  const workbook = generateWorkbookFromBrief({
    ...request("根据上传销售数据制作分析工作簿", "data-analysis"),
    sourceFiles: ["sales.csv"],
    sourceTables: [{
      id: "source-sales",
      name: "区域销售",
      sourceFile: "sales.csv",
      headers: ["地区", "营收", "订单"],
      rows: [["华南", 120, 12], ["华北", 95, 10], ["华东", 140, 15]],
      headerRow: 3,
      rowNumbers: [7, 9, 12],
      truncated: false,
    }],
  });
  assert.equal(workbook.metadata.sourceMappingStatus, "structured");
  assert.equal(workbook.metadata.generatedBy, "import");
  assert.equal(workbook.sheets.length, 1);
  assert.equal(workbook.sheets[0].name, "区域销售");
  assert.equal(workbook.sheets[0].cells.find((cell) => cell.address === "B5")?.value, 120);
  assert.equal(workbook.sheets[0].cells.find((cell) => cell.address === "B5")?.source, "sales.csv#区域销售!B7");
  assert.equal(workbook.sheets[0].tables[0].range, "A4:C7");
  assert.match(workbook.sheets[0].charts[0].series[0].valuesRange, /\$B\$5:\$B\$7/u);
  assert.equal(auditWorkbook(workbook).score, 100, JSON.stringify(auditWorkbook(workbook).issues));
});

test("named files without a structured mapping are labeled as examples and produce a QA warning", () => {
  const workbook = generateWorkbookFromBrief({
    ...request("根据附件生成预算", "budget"),
    sourceFiles: ["scan.pdf"],
  });
  assert.equal(workbook.metadata.sourceMappingStatus, "unmapped");
  assert.doesNotMatch(workbook.metadata.sourceSummary, /已按上传文件生成/u);
  assert.match(workbook.metadata.sourceSummary, /可编辑示例/u);
  const qa = auditWorkbook(workbook);
  assert.equal(qa.passed, true);
  assert.ok(qa.issues.some((issue) => issue.code === "UNMAPPED_SOURCE"));
  assert.ok(qa.score < 100);
});

test("brief amount extraction prefers budget amounts over durations and keeps the selected currency", () => {
  const workbook = generateWorkbookFromBrief({
    ...request("为 3 个月产品发布项目制作预算，预算上限 30 万元", "budget"),
    currency: "HKD",
  });
  assert.equal(evaluateWorkbookFormula(workbook, "budget-summary", "B4"), 300_000);
  assert.equal(
    workbook.sheets
      .flatMap((sheet) => sheet.cells)
      .find((cell) => cell.address === "C6" && cell.type === "number")?.unit,
    "HKD",
  );
});

test("cell edits recalculate dependent formulas and preserve zero-safe IF formulas", () => {
  const budget = generateWorkbookFromBrief(request("年度预算 1000 万", "budget"));
  const updated = applyWorkbookEdit(budget, {
    type: "set-cell",
    sheetId: "budget-detail",
    cell: {
      address: "C6",
      type: "number",
      value: 0,
      unit: "CNY",
      source: "用户调整",
      style: { fontColor: "#1D4ED8", fillColor: "#EFF6FF", numberFormat: "#,##0" },
    },
  });
  assert.equal(evaluateWorkbookFormula(updated, "budget-detail", "F6"), 0);
  assert.equal(evaluateWorkbookFormula(updated, "budget-summary", "B4"), 7_200_000);
  assert.equal(auditWorkbook(updated).passed, true);
});

test("sheet rename updates formulas and chart references atomically", () => {
  const workbook = generateWorkbookFromBrief(request("月度经营数据分析", "data-analysis"));
  const renamed = applyWorkbookEdit(workbook, { type: "rename-sheet", sheetId: "analysis-data", name: "经营数据" });
  const summaryFormula = renamed.sheets[0].cells.find((cell) => cell.address === "B4")?.formula;
  assert.match(summaryFormula ?? "", /'经营数据'!/);
  assert.match(renamed.sheets[0].charts[0].categoryRange, /'经营数据'!/);
  assert.equal(auditWorkbook(renamed).passed, true);
});

test("QA blocks divide-by-zero, empty references, and literal Excel errors", () => {
  const workbook = generateWorkbookFromBrief(request("月度经营数据分析", "data-analysis"));
  const dataSheet = workbook.sheets.find((sheet) => sheet.id === "analysis-data");
  assert.ok(dataSheet);
  dataSheet.cells.push({ address: "G6", type: "number", formula: "=B6/0", cachedValue: 0, unit: "%" });
  dataSheet.cells.push({ address: "G7", type: "number", formula: "=Z999+1", cachedValue: 0, unit: "CNY" });
  dataSheet.cells.push({ address: "G8", type: "number", formula: "=#REF!", cachedValue: 0, unit: "CNY" });
  const qa = auditWorkbook(workbook);
  assert.equal(qa.passed, false);
  assert.ok(qa.issues.some((issue) => issue.code === "DIVIDE_BY_ZERO"));
  assert.ok(qa.issues.some((issue) => issue.code === "EMPTY_REFERENCE"));
  assert.ok(qa.issues.some((issue) => issue.code === "FORMULA_ERROR"));
});
