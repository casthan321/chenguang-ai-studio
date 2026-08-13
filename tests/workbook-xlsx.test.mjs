import assert from "node:assert/strict";
import test from "node:test";

import JSZip from "jszip";

import { createBuiltInArtifactRegistry } from "../lib/artifacts.ts";
import { generateWorkbookFromBrief } from "../lib/workbook-core.ts";
import { exportWorkbookXlsx, exportWorkbookXlsxBytes, safeWorkbookFileName, WorkbookXlsxError } from "../lib/workbook-xlsx.ts";

const generated = (scenario = "budget") => generateWorkbookFromBrief({
  brief: scenario === "budget" ? "年度预算 1200 万" : scenario === "project-plan" ? "软件项目计划 100 万" : "月度营收数据分析 1200 万",
  scenario,
  locale: "zh-CN",
  currency: "CNY",
  sourceFiles: ["source.xlsx"],
  generatedBy: "local",
});

test("XLSX export contains editable sheets, formulas, styles, freeze panes, tables, filters, and charts", async () => {
  const bytes = await exportWorkbookXlsxBytes(generated("budget"));
  assert.ok(bytes.byteLength > 8_000);
  const zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
  const names = Object.keys(zip.files);
  for (const expected of [
    "[Content_Types].xml",
    "_rels/.rels",
    "xl/workbook.xml",
    "xl/styles.xml",
    "xl/worksheets/sheet1.xml",
    "xl/worksheets/sheet2.xml",
    "xl/tables/table1.xml",
    "xl/drawings/drawing1.xml",
    "xl/charts/chart1.xml",
  ]) assert.ok(names.includes(expected), `missing ${expected}`);

  const workbookXml = await zip.file("xl/workbook.xml").async("string");
  assert.match(workbookXml, /name="预算看板"/);
  assert.match(workbookXml, /fullCalcOnLoad="1"/);
  assert.match(workbookXml, /calcMode="auto"/);

  const summaryXml = await zip.file("xl/worksheets/sheet1.xml").async("string");
  const detailsXml = await zip.file("xl/worksheets/sheet2.xml").async("string");
  assert.match(summaryXml, /<f>SUM\(&apos;预算明细&apos;!C6:C10\)<\/f>/);
  assert.match(summaryXml, /<drawing r:id="rId1"\/>/);
  assert.match(detailsXml, /state="frozen"/);
  assert.match(detailsXml, /xSplit="2"/);
  assert.match(detailsXml, /ySplit="5"/);
  assert.match(detailsXml, /<tablePart r:id="rId1"\/>/);

  const tableXml = await zip.file("xl/tables/table1.xml").async("string");
  assert.match(tableXml, /<autoFilter ref="A5:F10"\/>/);
  assert.match(tableXml, /name="BudgetTable"/);
  assert.match(tableXml, /tableColumn id="1" name="科目"/);

  const stylesXml = await zip.file("xl/styles.xml").async("string");
  assert.match(stylesXml, /<numFmts count="[1-9]/);
  assert.match(stylesXml, /applyNumberFormat="1"/);
  assert.match(stylesXml, /patternType="solid"/);

  const chartXml = await zip.file("xl/charts/chart1.xml").async("string");
  assert.match(chartXml, /预算与实际支出/);
  assert.match(chartXml, /&apos;预算明细&apos;!\$A\$6:\$A\$10/);
  assert.match(chartXml, /<c:barDir val="col"\/>/);
});

test("all generated workbook scenarios create macro-free, external-link-free OOXML packages", async () => {
  for (const scenario of ["budget", "project-plan", "data-analysis"]) {
    const zip = await JSZip.loadAsync(await exportWorkbookXlsxBytes(generated(scenario)), { checkCRC32: true });
    const names = Object.keys(zip.files).map((name) => name.toLocaleLowerCase());
    assert.equal(names.some((name) => /vbaproject|macrosheet|externallink|connections|oleobject|embeddings/.test(name)), false, scenario);
    for (const entry of Object.values(zip.files).filter((entry) => entry.name.endsWith(".rels"))) {
      const rels = await entry.async("string");
      assert.doesNotMatch(rels, /TargetMode="External"/i);
      assert.doesNotMatch(rels, /Target="(?:https?|ftp):/i);
    }
    const contentTypes = await zip.file("[Content_Types].xml").async("string");
    assert.doesNotMatch(contentTypes, /macroEnabled|vbaProject/i);
  }
});

test("export returns a real XLSX Blob and sanitizes file names", async () => {
  const blob = await exportWorkbookXlsx(generated("data-analysis"));
  assert.equal(blob.type, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  assert.ok(blob.size > 8_000);
  assert.equal(safeWorkbookFileName('  经营:分析/2027?.xlsx  '), "经营-分析-2027-.xlsx");
});

test("strict XLSX export refuses formula-error workbooks", async () => {
  const workbook = generated("budget");
  workbook.sheets[1].cells.push({ address: "G6", type: "number", formula: "=A999/0", cachedValue: 0, unit: "CNY" });
  await assert.rejects(() => exportWorkbookXlsxBytes(workbook), (error) => error instanceof WorkbookXlsxError && error.code === "QA_FAILED");
  await assert.doesNotReject(() => exportWorkbookXlsxBytes(workbook, { strictQa: false }));
});

test("built-in artifact registry generates and exports workbook as the second artifact", async () => {
  const registry = await createBuiltInArtifactRegistry();
  assert.deepEqual(registry.kinds(), ["workbook"]);
  const progress = [];
  const workbook = await registry.generate("workbook", {
    brief: "创建年度预算 500 万",
    scenario: "budget",
    locale: "zh-CN",
    currency: "CNY",
    sourceFiles: [],
    generatedBy: "local",
  }, { onProgress: (event) => progress.push(event) });
  const output = await registry.export("workbook", workbook, { fileName: "董事会:预算" }, { onProgress: (event) => progress.push(event) });
  assert.equal(output.fileName, "董事会-预算.xlsx");
  assert.equal(output.mediaType, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  assert.equal(output.metadata.macroFree, true);
  assert.ok(output.bytes instanceof Blob);
  assert.ok(progress.some((event) => event.stage === "generate" && event.progress === 1));
  assert.ok(progress.some((event) => event.stage === "export" && event.progress === 1));
});
