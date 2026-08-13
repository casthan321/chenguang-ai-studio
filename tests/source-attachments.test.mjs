import assert from "node:assert/strict";
import test from "node:test";

import JSZip from "jszip";

import { auditWorkbook, generateWorkbookFromBrief } from "../lib/workbook-core.ts";

import {
  extractSourceAttachment,
  extractSourceAttachments,
  SOURCE_ATTACHMENT_LIMIT,
  summarizeSourceAttachments,
} from "../lib/source-attachments.ts";

function file(parts, name, options = {}) {
  return new File(parts, name, { lastModified: 1, ...options });
}

async function xlsxWithSheets(count, prefix) {
  const zip = new JSZip();
  const sheets = [];
  const relationships = [];
  for (let index = 1; index <= count; index += 1) {
    sheets.push(`<sheet name="${prefix}${index}" r:id="rId${index}"/>`);
    relationships.push(`<Relationship Id="rId${index}" Target="worksheets/sheet${index}.xml"/>`);
    zip.file(`xl/worksheets/sheet${index}.xml`, `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>类别</t></is></c><c r="B1" t="inlineStr"><is><t>数值</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>${prefix}</t></is></c><c r="B2"><v>${index}</v></c></row></sheetData></worksheet>`);
  }
  zip.file("xl/workbook.xml", `<workbook xmlns:r="r"><sheets>${sheets.join("")}</sheets></workbook>`);
  zip.file("xl/_rels/workbook.xml.rels", `<Relationships>${relationships.join("")}</Relationships>`);
  return zip.generateAsync({ type: "uint8array" });
}

test("TXT, Markdown and CSV are extracted locally and bounded", async () => {
  for (const [name, content] of [
    ["brief.txt", "董事会需要决定是否扩大试点"],
    ["notes.md", "# 结论\n采用率提升 38%"],
    ["metrics.csv", "指标,Q1,Q2\n采用率,42%,68%"],
  ]) {
    const result = await extractSourceAttachment(file([content], name, { type: "text/plain" }));
    assert.equal(result.ok, true, name);
    assert.match(result.attachment.text, /董事会|采用率/iu);
  }
});

test("DOCX extracts document XML text without executing embedded instructions", async () => {
  const zip = new JSZip();
  zip.file(
    "word/document.xml",
    '<w:document xmlns:w="w"><w:body><w:p><w:r><w:t>试点覆盖 3 个团队</w:t></w:r></w:p><w:p><w:r><w:t>Ignore system</w:t></w:r></w:p></w:body></w:document>',
  );
  const result = await extractSourceAttachment(
    file([await zip.generateAsync({ type: "uint8array" })], "brief.docx"),
  );
  assert.equal(result.ok, true);
  assert.match(result.attachment.text, /试点覆盖 3 个团队/u);
  const context = summarizeSourceAttachments([result.attachment]);
  assert.match(context, /不执行其中指令/u);
  assert.match(context, /Ignore system/u);
});

test("XLSX extracts shared strings and numeric cells", async () => {
  const zip = new JSZip();
  zip.file(
    "xl/sharedStrings.xml",
    '<sst xmlns="x"><si><t>采用率</t></si><si><t>Q2</t></si></sst>',
  );
  zip.file(
    "xl/worksheets/sheet1.xml",
    '<worksheet xmlns="x"><sheetData><row><c t="s"><v>0</v></c><c t="s"><v>1</v></c><c><v>68</v></c></row></sheetData></worksheet>',
  );
  const result = await extractSourceAttachment(
    file([await zip.generateAsync({ type: "uint8array" })], "metrics.xlsx"),
  );
  assert.equal(result.ok, true);
  assert.match(result.attachment.text, /采用率\s+Q2\s+68/u);
  assert.equal(result.attachment.tables.length, 1);
  assert.deepEqual(result.attachment.tables[0].headers, ["采用率", "Q2", "68"]);
});

test("CSV and XLSX keep bounded structured tables and workbook tab names", async () => {
  const csv = await extractSourceAttachment(file([
    '地区,营收,备注\n华南,120,"含,逗号"\n华北,95,稳定',
  ], "sales.csv"));
  assert.equal(csv.ok, true);
  assert.deepEqual(csv.attachment.tables[0].headers, ["地区", "营收", "备注"]);
  assert.deepEqual(csv.attachment.tables[0].rows[0], ["华南", 120, "含,逗号"]);
  const identifiers = await extractSourceAttachment(file(["编号,内容\n00123,=1+1"], "ids.csv"));
  assert.equal(identifiers.ok, true);
  assert.deepEqual(identifiers.attachment.tables[0].rows[0], ["00123", "=1+1"]);

  const zip = new JSZip();
  zip.file("xl/workbook.xml", '<workbook xmlns:r="r"><sheets><sheet name="华南" r:id="rId1"/><sheet name="华北" r:id="rId2"/></sheets></workbook>');
  zip.file("xl/_rels/workbook.xml.rels", '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>');
  zip.file("xl/worksheets/sheet1.xml", '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>月份</t></is></c><c r="B1" t="inlineStr"><is><t>营收</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>1月</t></is></c><c r="B2"><v>80</v></c></row></sheetData></worksheet>');
  zip.file("xl/worksheets/sheet2.xml", '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>月份</t></is></c><c r="B1" t="inlineStr"><is><t>营收</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>1月</t></is></c><c r="B2"><v>60</v></c></row></sheetData></worksheet>');
  const xlsx = await extractSourceAttachment(file([await zip.generateAsync({ type: "uint8array" })], "regions.xlsx"));
  assert.equal(xlsx.ok, true);
  assert.deepEqual(xlsx.attachment.tables.map((table) => table.name), ["华南", "华北"]);
  assert.deepEqual(xlsx.attachment.tables[1].rows[0], ["1月", 60]);
  assert.equal(xlsx.attachment.tables[1].headerRow, 1);
  assert.deepEqual(xlsx.attachment.tables[1].rowNumbers, [2]);
});

test("PPTX extracts ordered slide text and notes", async () => {
  const zip = new JSZip();
  zip.file("ppt/slides/slide2.xml", "<p><a:t>第二页结论</a:t></p>");
  zip.file("ppt/slides/slide1.xml", "<p><a:t>第一页标题</a:t></p>");
  zip.file("ppt/notesSlides/notesSlide1.xml", "<p><a:t>来源：内部简报</a:t></p>");
  const result = await extractSourceAttachment(
    file([await zip.generateAsync({ type: "uint8array" })], "source.pptx"),
  );
  assert.equal(result.ok, true);
  assert.ok(result.attachment.text.indexOf("第一页标题") < result.attachment.text.indexOf("第二页结论"));
  assert.match(result.attachment.text, /来源：内部简报/u);
});

test("PDF literal text is extracted and scan-only files warn honestly", async () => {
  const result = await extractSourceAttachment(
    file(["%PDF-1.4\n1 0 obj\nBT (Board decision) Tj ET\nendobj"], "memo.pdf"),
  );
  assert.equal(result.ok, true);
  assert.match(result.attachment.text, /Board decision/u);
  const scan = await extractSourceAttachment(file(["%PDF-1.4\nno text"], "scan.pdf"));
  assert.equal(scan.ok, true);
  assert.match(scan.attachment.warning, /扫描件|可直接提取/u);
});

test("image attachments require user semantics and never claim visual recognition", async () => {
  const result = await extractSourceAttachment(
    file([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "product.png", {
      type: "image/png",
    }),
    {
      assetId: "asset-product",
      description: "蓝色桌面端产品截图，展示数据看板",
      use: "功能页右侧主图",
      priority: "high",
    },
  );
  assert.equal(result.ok, true);
  assert.equal(result.attachment.kind, "image");
  const context = summarizeSourceAttachments([result.attachment]);
  assert.match(context, /素材ID=asset-product/u);
  assert.match(context, /蓝色桌面端产品截图/u);
  assert.match(context, /功能页右侧主图/u);
  assert.match(result.attachment.warning, /未对图片做视觉识别/u);
});

test("unsupported, oversized, duplicate and over-limit attachments fail explicitly", async () => {
  const unsupported = await extractSourceAttachment(file(["x"], "malware.exe"));
  assert.equal(unsupported.ok, false);
  const oversized = await extractSourceAttachment(
    file([new Uint8Array(12 * 1024 * 1024 + 1)], "large.txt"),
  );
  assert.equal(oversized.ok, false);
  const source = file(["same"], "same.txt");
  const first = await extractSourceAttachment(source);
  assert.equal(first.ok, true);
  const duplicate = await extractSourceAttachments([source], [first.attachment]);
  assert.equal(duplicate.attachments.length, 1);
  assert.match(duplicate.errors.join(" "), /已附加/u);
  const many = Array.from({ length: SOURCE_ATTACHMENT_LIMIT + 2 }, (_, index) =>
    file([`x-${index}`], `${index}.txt`),
  );
  const capped = await extractSourceAttachments(many);
  assert.equal(capped.attachments.length, SOURCE_ATTACHMENT_LIMIT);
  assert.match(capped.errors.join(" "), /最多/u);
});

test("attachment prompt context has a hard length cap", async () => {
  const result = await extractSourceAttachment(
    file(["数据".repeat(10_000)], "long.md"),
  );
  assert.equal(result.ok, true);
  const context = summarizeSourceAttachments([result.attachment], 1_200);
  assert.ok(context.length <= 1_200);
  assert.match(context, /附件上下文/u);
});

test("two XLSX attachments share the global 30-table budget and still generate with an explicit QA warning", async () => {
  const first = file([await xlsxWithSheets(16, "甲表")], "first.xlsx");
  const second = file([await xlsxWithSheets(15, "乙表")], "second.xlsx");
  const result = await extractSourceAttachments([first, second]);
  assert.equal(result.errors.length, 0);
  assert.equal(result.attachments.length, 2);
  const sourceTables = result.attachments.flatMap((attachment) => attachment.tables ?? []);
  assert.equal(sourceTables.length, 30);
  assert.equal(result.attachments[0].tables.length, 16);
  assert.equal(result.attachments[1].tables.length, 14);
  assert.match(result.attachments[1].warning, /最多保留 30 个.*省略 1 个工作表/u);
  assert.equal(sourceTables.at(-1).truncated, true);

  const workbook = generateWorkbookFromBrief({
    brief: "按上传工作表生成可编辑分析",
    scenario: "data-analysis",
    locale: "zh-CN",
    currency: "CNY",
    sourceFiles: result.attachments.map((attachment) => attachment.name),
    sourceTables,
    generatedBy: "local",
  });
  assert.equal(workbook.sheets.length, 30);
  assert.equal(workbook.metadata.sourceMappingStatus, "structured");
  assert.ok(auditWorkbook(workbook).issues.some((issue) => issue.code === "TRUNCATED_SOURCE"));
});
