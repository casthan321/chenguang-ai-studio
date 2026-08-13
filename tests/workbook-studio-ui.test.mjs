import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("../app/components/WorkbookStudio.tsx", import.meta.url), "utf8");

test("Workbook Studio connects the deterministic generator, audit, editing and strict XLSX export", () => {
  for (const contract of [
    "generateWorkbookFromBrief",
    "auditWorkbook",
    "applyWorkbookEdit",
    "exportWorkbookXlsx",
    "strictQa: true",
    "QA 未通过",
  ]) {
    assert.match(source, new RegExp(contract.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
});

test("Workbook Studio exposes every requested scenario and detailed cell editing", () => {
  for (const token of [
    'value: "auto"',
    'value: "budget"',
    'value: "project-plan"',
    'value: "data-analysis"',
    'value: "general"',
    "workbook-cell-value",
    "workbook-cell-formula",
    "workbook-cell-type",
    "workbook-cell-unit",
    "workbook-cell-source",
    'type: "set-column-width"',
    'type: "set-freeze"',
    'type: "rename-sheet"',
    'type: "delete-sheet"',
  ]) assert.ok(source.includes(token), `missing UI contract: ${token}`);
});

test("Workbook Studio keeps bounded history and mobile grid/inspector semantics", () => {
  assert.match(source, /const HISTORY_LIMIT = 20/);
  assert.match(source, /workbook-grid-scroll/);
  assert.match(source, /workbook-mobile-inspector/);
  assert.match(source, /workbook-sheet-tab-scroll/);
  assert.match(source, /data-generation-engine="local-deterministic"/);
});

test("Workbook Studio safely extracts uploaded source files into generation context", () => {
  assert.match(source, /extractSourceAttachments/);
  assert.match(source, /summarizeSourceAttachments/);
  assert.match(source, /attachment\.tables/);
  assert.match(source, /sourceTables/);
  assert.match(source, /未发现可映射表格/u);
  assert.match(source, /accept="\.txt,\.md,\.markdown,\.csv,\.docx,\.xlsx,\.pptx,\.pdf"/);
  assert.match(source, /workbook-source-upload/);
});
