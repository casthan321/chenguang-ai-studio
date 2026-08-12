import { mkdir, writeFile } from "node:fs/promises";
import JSZip from "jszip";
import PptxGenJSImport from "pptxgenjs";

import { createLocalDeckSpec } from "../lib/outline";
import { BUILT_IN_TEMPLATES } from "../lib/templates";
import type { DeckSpec } from "../lib/types";

const raw = createLocalDeckSpec({
  topic: "Q3 业务复盘：增长、利润与下一步行动",
  audience: "董事会",
  pageCount: 8,
  language: "zh",
  theme: "稳重、数据驱动",
});

const deck = raw as DeckSpec;
const PptxGenJS = (PptxGenJSImport as unknown as { default?: typeof PptxGenJSImport }).default ?? PptxGenJSImport;
const pptx = new PptxGenJS();
pptx.layout = "LAYOUT_WIDE";
pptx.author = "呈光 AI";
pptx.title = deck.title;
for (const [index, spec] of deck.slides.entries()) {
  const slide = pptx.addSlide();
  slide.background = { color: BUILT_IN_TEMPLATES[0].colors.background };
  slide.addText(spec.title, { x: .8, y: 1, w: 11.7, h: 1, fontSize: index === 0 ? 34 : 27, bold: true, color: BUILT_IN_TEMPLATES[0].colors.text, margin: 0, fit: "shrink" });
  slide.addText((spec.content || []).join("\n"), { x: .85, y: 2.3, w: 10.8, h: 3.8, fontSize: 18, color: BUILT_IN_TEMPLATES[0].colors.text, breakLine: false, fit: "shrink" });
  slide.addNotes(spec.notes || "呈光 AI 生成");
}
const output = await pptx.write({ outputType: "arraybuffer", compression: true });
const bytes = new Uint8Array(output as ArrayBuffer);
const zip = await JSZip.loadAsync(bytes);
const slideFiles = Object.keys(zip.files).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name));
const noteFiles = Object.keys(zip.files).filter((name) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(name));

if (slideFiles.length !== 8) throw new Error(`期望 8 页，实际 ${slideFiles.length} 页。`);
if (noteFiles.length !== 8) throw new Error(`期望 8 份备注，实际 ${noteFiles.length} 份。`);
if (!zip.file("ppt/presentation.xml")) throw new Error("缺少 ppt/presentation.xml。 ");

await mkdir("outputs", { recursive: true });
await writeFile("outputs/chenguang-smoke-test.pptx", bytes);
console.log(`PPTX 烟雾测试通过：${slideFiles.length} 页、${noteFiles.length} 份备注、${bytes.byteLength} 字节。`);
