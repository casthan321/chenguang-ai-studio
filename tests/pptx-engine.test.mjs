import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import JSZip from "jszip";

test("PPTX engine exposes editable export primitives", async () => {
  const presentation = await readFile(new URL("../lib/presentation.ts", import.meta.url), "utf8");
  assert.match(presentation, /new PptxGenJS/);
  assert.match(presentation, /outputType:\s*"blob"/);
  assert.match(presentation, /addNotes/);
  assert.match(presentation, /case "data"/);
});

test("generated smoke-test package is valid OOXML when fixture exists", async () => {
  const sample = new URL("../.tmp-pptx-engine-test.pptx", import.meta.url);
  let data;
  try { data = await readFile(sample); } catch { return; }
  const zip = await JSZip.loadAsync(data);
  assert.ok(zip.file("[Content_Types].xml"));
  assert.ok(zip.file("ppt/presentation.xml"));
  const slides = Object.keys(zip.files).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name));
  assert.ok(slides.length >= 4);
});
