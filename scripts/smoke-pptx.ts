import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import JSZip from "jszip";

import { exportPptxBlob } from "../lib/presentation";
import { BUILT_IN_TEMPLATES } from "../lib/templates";
import type { DeckSpec } from "../lib/types";

const deck: DeckSpec = {
  title: "呈光 PPTX 引擎验收",
  subtitle: "原生文本、形状、图表与演讲备注",
  author: "呈光 AI",
  language: "zh-CN",
  slides: [
    {
      id: "slide-01",
      type: "cover",
      title: "从想法到可编辑演示稿",
      subtitle: "真正的 16:9 PowerPoint",
      eyebrow: "ENGINE SMOKE TEST",
      content: [],
      notes: "封面备注：说明本次验收覆盖的核心能力。",
    },
    {
      id: "slide-02",
      type: "section",
      title: "结构先行，让观点自然推进",
      subtitle: "章节页会复用内容页的稳定布局",
      content: ["先给出背景与判断", "再用证据支持结论", "最后落到明确行动"],
      notes: "章节备注：承上启下，并预告接下来的内容。",
    },
    {
      id: "slide-03",
      type: "content",
      title: "每一页只承担一个叙事任务",
      subtitle: "所有文字与装饰形状都保持原生可编辑",
      content: ["标题直接表达结论", "正文保持低密度与清晰层级", "模板统一配色、字体和间距"],
      notes: "内容备注：逐项解释页面的表达原则。",
    },
    {
      id: "slide-04",
      type: "quote",
      title: "好演示让复杂问题变得容易理解",
      content: ["设计不是装饰，而是帮助受众更快抵达结论。", "呈光 AI"],
      notes: "引用备注：停顿片刻，让核心观点被记住。",
    },
    {
      id: "slide-05",
      type: "data",
      title: "数据页把证据转化为决策信息",
      subtitle: "图表与数据工作簿均可在 PowerPoint 中继续编辑",
      content: [],
      metrics: [
        { value: "+38%", label: "核心业务增长", change: "同比", trend: "up" },
        { value: "4.2×", label: "转化效率", change: "较基线", trend: "up" },
      ],
      chart: {
        type: "column",
        categories: ["Q1", "Q2", "Q3", "Q4"],
        series: [{ name: "增长率", values: [12, 18, 26, 38] }],
      },
      insight: "增长来自聚焦高价值场景，而不是单纯增加投入。",
      notes: "数据备注：先讲趋势，再解释增长背后的驱动因素。",
    },
    {
      id: "slide-06",
      type: "closing",
      title: "下一步，让共识变成行动",
      subtitle: "从一项明确决定开始",
      content: ["确认负责人并设定复盘节点"],
      notes: "结束备注：推动一个具体承诺，而不是泛泛支持。",
    },
  ],
};

const template = BUILT_IN_TEMPLATES[0];
assert.ok(template, "缺少内置模板，无法执行 PPTX smoke test。");

const blob = await exportPptxBlob(deck, template);
const bytes = new Uint8Array(await blob.arrayBuffer());
assert.ok(bytes.byteLength > 50_000, `PPTX 体积异常：${bytes.byteLength} 字节。`);

const zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
const names = Object.keys(zip.files);
const slideFiles = names
  .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
  .sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));
const noteFiles = names
  .filter((name) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(name))
  .sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));
const chartFiles = names.filter((name) => /^ppt\/charts\/chart\d+\.xml$/.test(name));
const chartWorkbookFiles = names.filter((name) => /^ppt\/embeddings\/[^/]+\.xlsx$/i.test(name));
const mediaFiles = names.filter((name) => /^ppt\/media\//.test(name) && !zip.files[name]?.dir);

assert.equal(slideFiles.length, deck.slides.length, `期望 ${deck.slides.length} 页，实际 ${slideFiles.length} 页。`);
assert.equal(noteFiles.length, deck.slides.length, `期望 ${deck.slides.length} 份备注，实际 ${noteFiles.length} 份。`);
assert.equal(chartFiles.length, 1, `期望 1 个原生图表，实际 ${chartFiles.length} 个。`);
assert.equal(chartWorkbookFiles.length, 1, `期望 1 个可编辑图表工作簿，实际 ${chartWorkbookFiles.length} 个。`);
assert.equal(mediaFiles.length, 0, "验收稿不应包含扁平化位图；文字、形状和图表必须是原生对象。");

const contentTypes = await requiredText(zip, "[Content_Types].xml");
const presentationXml = await requiredText(zip, "ppt/presentation.xml");
const slideXml = await Promise.all(slideFiles.map((name) => requiredText(zip, name)));
const noteXml = await Promise.all(noteFiles.map((name) => requiredText(zip, name)));
const relationshipXml = await Promise.all(
  names.filter((name) => name.endsWith(".rels")).map((name) => requiredText(zip, name)),
);

const size = presentationXml.match(/<p:sldSz\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/);
assert.ok(size, "presentation.xml 缺少幻灯片尺寸。");
const width = Number(size[1]);
const height = Number(size[2]);
assert.ok(Math.abs(width / height - 16 / 9) < 0.001, `页面比例不是 16:9：${width} × ${height} EMU。`);

for (const [index, xml] of slideXml.entries()) {
  assert.match(xml, /<p:sp>/, `第 ${index + 1} 页缺少可编辑原生形状/文本对象。`);
  assert.match(xml, /<a:t>/, `第 ${index + 1} 页缺少可编辑文本节点。`);
}
assert.match(slideXml[4] ?? "", /<p:graphicFrame>/, "数据页缺少可编辑图表框架。");

for (const [index, xml] of noteXml.entries()) {
  const expectedMarker = deck.slides[index]?.notes?.split("：")[0];
  assert.ok(expectedMarker && xml.includes(expectedMarker), `第 ${index + 1} 页的演讲备注未写入。`);
}

const chartXml = await requiredText(zip, chartFiles[0]);
assert.match(chartXml, /<c:barChart>/, "图表不是原生 PowerPoint 柱形图。 ");
assert.match(chartXml, /<c:v>38<\/c:v>/, "图表缓存中缺少预期数据 38。");

const workbookBytes = await zip.file(chartWorkbookFiles[0])!.async("uint8array");
const workbook = await JSZip.loadAsync(workbookBytes, { checkCRC32: true });
const worksheetXml = await requiredText(workbook, "xl/worksheets/sheet1.xml");
assert.match(worksheetXml, /<v>38<\/v>/, "图表数据工作簿中缺少预期数据 38。");

const forbiddenPaths = names.filter((name) =>
  /(?:^|\/)(?:vbaProject\.bin|activeX|oleObjects?|customXml)(?:\/|$)/i.test(name),
);
assert.deepEqual(forbiddenPaths, [], `发现危险部件：${forbiddenPaths.join(", ")}`);
assert.doesNotMatch(contentTypes, /macroEnabled|vbaProject|activeX|oleObject/i, "内容类型声明含宏或危险对象。");
assert.ok(
  relationshipXml.every((xml) => !/TargetMode="External"/i.test(xml)),
  "发现外部关系，验收稿不应依赖外部文件或网络资源。",
);

await mkdir("outputs", { recursive: true });
await writeFile("outputs/chenguang-smoke-test.pptx", bytes);

console.log([
  "PPTX 烟雾测试通过",
  `${slideFiles.length} 页`,
  `${noteFiles.length} 份备注`,
  `${chartFiles.length} 个原生图表`,
  `${chartWorkbookFiles.length} 个可编辑图表工作簿`,
  `${mediaFiles.length} 个位图`,
  "0 个宏/ActiveX/OLE/外部关系",
  `${width}×${height} EMU (16:9)`,
  `${bytes.byteLength} 字节`,
].join("；") + "。 ");

async function requiredText(archive: JSZip, path: string): Promise<string> {
  const entry = archive.file(path);
  assert.ok(entry, `PPTX 缺少 ${path}。`);
  return entry.async("string");
}
