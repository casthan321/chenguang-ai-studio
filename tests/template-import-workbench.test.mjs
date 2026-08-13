import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { importPptxTemplate } from "../lib/pptx-import.ts";
import {
  createImportedTemplateRepresentativeDocument,
  finalizeImportedTemplate,
} from "../lib/studio-template.ts";
import { createStudioDocument } from "../lib/studio-core.ts";
import { exportStudioPptxBlob } from "../lib/studio-presentation.ts";
import { validatePptxPackage } from "../lib/pptx-package-validator.ts";
import { BUILT_IN_TEMPLATES } from "../lib/templates.ts";

test("PPTX upload exposes two explicit, retryable import paths", async () => {
  const source = await readFile(
    new URL("../app/components/ChenguangApp.tsx", import.meta.url),
    "utf8",
  );
  assert.match(source, /导入整稿编辑/);
  assert.match(source, /提取为模板/);
  assert.match(source, /mode === "document"/);
  assert.match(source, /importPptxDocument/);
  assert.match(source, /importPptxTemplate/);
  assert.match(source, /event\.currentTarget\.value = ""/);
  assert.match(source, /重新选择文件/);
  assert.match(source, /TemplateImportWorkbench/);
  assert.doesNotMatch(source, />\s*仅保存模板\s*</);
  assert.match(source, /customTemplates\.filter\(\(item\) => item\.id !== template\.id\)/);
  assert.match(source, /useState<Template\[\]>\(\[\]\)/);
  assert.doesNotMatch(
    source,
    /useState<Template\[\]>\(\(\) =>\s*safeParse\("chenguang-templates"/s,
  );
  assert.match(
    source,
    /const storedTemplates = safeParse<unknown>\("chenguang-templates", \[\]\)/,
  );
  assert.match(
    source,
    /const \[provider, setProvider\] = useState<ProviderSettings>\(\{/,
  );
  assert.doesNotMatch(
    source,
    /useState<ProviderSettings>\(\(\) =>[\s\S]*?chenguang-provider-v2/,
  );
});

test("template extraction gate requires real structure, layout selection and four representative pages", async () => {
  const source = await readFile(
    new URL("../app/components/TemplateImportWorkbench.tsx", import.meta.url),
    "utf8",
  );
  for (const contract of [
    "OOXML 结构预览",
    "母版清单",
    "选择要保存的版式",
    "保存前代表页试套用",
    "封面 / 内容 / 数据 / 结尾",
    "已观察",
    "已推断",
    "不支持",
    "结构解析完成",
    "代表页可预览",
    "默认选择源稿实际使用版式",
    "源稿使用",
    "示例内容，仅用于测试版式",
    "四类版式尚未全部匹配，保存已暂停",
    "通过四类试套用并保存模板",
  ]) {
    assert.match(source, new RegExp(contract.replaceAll("/", "\\/")));
  }
  assert.match(source, /finalizeImportedTemplate/);
  assert.match(source, /createImportedTemplateRepresentativeDocument/);
  assert.match(source, /selectedLayoutIds\.length/);
  assert.match(source, /disabled=!\{previewReady\}|disabled=\{!previewReady\}/);
  assert.match(source, /layout\?\.category === expectedCategory/);
  assert.match(source, /new Set\(trialChecks\.map\(\(check\) => check\.layoutId\)\.filter\(Boolean\)\)\.size/);
  assert.match(source, /missingTrialCategories\.length === 0/);
  assert.match(source, /\.filter\(\(layout\) => \(layout\.usageCount \?\? 0\) > 0\)/);
  assert.match(source, /sourceSlideNumbers\.slice\(0, 8\)/);
  assert.match(source, /仅选源稿使用/);
  assert.match(source, /不会从源 PPT\s*提取，也不会保存为模板正文/);
  assert.match(source, /boundedPreviewFrame\(primitive, pageSize\)/);
  assert.match(source, /data-preview-layer=\{layer\.id\}/);
  assert.match(source, /template-preview-layer-\$\{layer\.id\}/);
  assert.match(source, /id:\s*"master"/);
  assert.match(source, /id:\s*"layout"/);
  assert.match(source, /id:\s*"regions"/);
  assert.match(source, /\.filter\(\s*\(primitive\) => primitive\.kind !== "placeholder"/s);
  assert.match(source, /layout\?\.regions\.map/);
  assert.doesNotMatch(source, /layout\?\.previewPrimitives \?\?\s*layout\?\.regions\.map/s);
  assert.match(source, /template-representative-preview/);
  assert.doesNotMatch(source, /primitive\.frame\.x\s*\/\s*pageSize\.width/);

  const css = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(css, /\.modal-template-workbench\s*\{[^}]*width:\s*min\(1180px/s);
  assert.match(css, /\.template-import-scroll\s*\{[^}]*overflow-y:\s*auto/s);
  assert.match(css, /@media \(max-width:\s*720px\)[\s\S]*?\.modal-template-workbench\s*\{[^}]*height:\s*100dvh/s);
  assert.match(css, /@media \(max-width:\s*720px\)[\s\S]*?\.template-import-scroll\s*\{[^}]*max-height:\s*none/s);
});

test("template previews contain every absolute layer inside the real-ratio stage", async () => {
  const source = await readFile(
    new URL("../app/components/TemplateImportWorkbench.tsx", import.meta.url),
    "utf8",
  );
  const css = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");

  assert.match(source, /aspectRatio:\s*`\$\{pageSize\.width\}\/\$\{pageSize\.height\}`/);
  assert.match(source, /data-page-width=\{pageSize\.width\}/);
  assert.match(source, /sourceDocument\?: StudioDocument/);
  assert.match(source, /sourceDocument\.slides\.slice\(0, 6\)/);
  assert.match(source, /源页面参考/);
  assert.match(source, /模板只保存设计结构，不会把这些正文带入新演示文稿/);
  assert.match(source, /Math\.max\(0, Math\.min\(pageSize\.width, x\)\)/);
  assert.match(source, /Math\.max\(0, Math\.min\(pageSize\.height, y\)\)/);
  assert.match(css, /\.template-structure-preview\s*\{[^}]*overflow:\s*hidden;[^}]*isolation:\s*isolate;[^}]*contain:\s*layout paint style;/s);
  assert.match(css, /\.template-preview-layer\s*\{[^}]*position:\s*absolute;[^}]*inset:\s*0;[^}]*overflow:\s*hidden;/s);

  // Regression for the screenshot failure: outside the slide-list context,
  // thumbnail children used to position themselves against the modal.
  assert.match(css, /\.studio-static-thumbnail\s*\{[^}]*position:\s*relative;[^}]*overflow:\s*hidden;[^}]*isolation:\s*isolate;/s);
  assert.match(css, /\.template-representative-grid article > div\s*\{[^}]*position:\s*relative;[^}]*overflow:\s*hidden;/s);
  assert.match(css, /\.template-trial-badge\s*\{[^}]*position:\s*absolute;[^}]*z-index:\s*5;/s);
  assert.match(css, /body:has\(\.modal-template-workbench\)\s*\{[^}]*overflow:\s*hidden;/s);
  assert.match(css, /\.template-import-footer \.button-primary:disabled\s*\{[^}]*background:\s*#e7e9ee;[^}]*opacity:\s*1;/s);
});

test("template structural previews render validated inline media and label unsupported media", async () => {
  const source = await readFile(
    new URL("../app/components/TemplateImportWorkbench.tsx", import.meta.url),
    "utf8",
  );
  const css = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");

  assert.match(source, /primitive\.imageDataUrl/);
  assert.match(source, /backgroundImage:\s*hasSafeMediaPreview/);
  assert.match(source, /backgroundSize:\s*hasSafeMediaPreview/);
  assert.match(source, /is-media-placeholder/);
  assert.match(source, /template-preview-media-label/);
  assert.match(css, /\.template-preview-primitive\.has-media-preview/);
  assert.match(css, /\.template-preview-primitive\.is-media-placeholder/);
  assert.match(css, /\.template-preview-media-label/);
});

test("template workbench has explicit phone portrait contracts for 390x844 and 360x800", async () => {
  const css = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");
  const start = css.indexOf("@media (max-width: 720px) {", css.indexOf("PPTX template extraction workbench"));
  const narrowStart = css.indexOf("@media (max-width: 420px) {", start);
  const mobile = css.slice(start, narrowStart);
  const narrow = css.slice(narrowStart);

  assert.notEqual(start, -1);
  assert.notEqual(narrowStart, -1);
  for (const viewport of ["390x844", "360x800"]) {
    assert.match(mobile, /\.modal-backdrop:has\(\.modal-template-workbench\)\s*\{[^}]*padding:\s*0;/s, viewport);
    assert.match(mobile, /\.modal-template-workbench\s*\{[^}]*height:\s*100dvh;[^}]*max-height:\s*100dvh;/s, viewport);
    assert.match(mobile, /\.template-import-scroll\s*\{[^}]*max-height:\s*none;[^}]*scroll-padding:/s, viewport);
    assert.match(mobile, /\.template-import-footer\s*\{[^}]*bottom:\s*-1px;/s, viewport);
    assert.match(narrow, /\.template-preview-grid,[\s\S]*?\.template-source-grid\s*\{[^}]*grid-template-columns:\s*1fr;/s, viewport);
  }
});

test("template workbench has a compact, independently scrollable 667x390 landscape contract", async () => {
  const css = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");
  const marker = "@media (max-width: 720px) and (max-height: 500px) {";
  const start = css.indexOf(marker, css.indexOf("PPTX template extraction workbench"));
  const landscape = css.slice(start);
  assert.notEqual(start, -1);
  assert.match(landscape, /\.modal-template-workbench\s*\{[^}]*padding:\s*8px 10px 6px;/s);
  assert.match(landscape, /\.template-import-scroll\s*\{[^}]*scroll-padding-bottom:\s*72px;/s);
  assert.match(landscape, /\.template-import-status\s*\{[^}]*repeat\(3,/s);
  assert.match(landscape, /\.template-preview-grid,[\s\S]*?\.template-source-grid\s*\{[^}]*repeat\(2,/s);
  assert.match(landscape, /\.template-import-footer\s*\{[^}]*flex-direction:\s*row;/s);
});

test("repository-generated 4:3 chart deck completes extract, save, market-preview and new-deck journey", async () => {
  const sourceTemplate = {
    ...structuredClone(BUILT_IN_TEMPLATES[0]),
    id: "main-journey-4x3",
    name: "Main journey 4:3",
    pageSize: { width: 10, height: 7.5, unit: "inches" },
  };
  const sourceDocument = createStudioDocument(
    {
      title: "Template main journey",
      language: "zh-CN",
      slides: [
        { id: "journey-cover", type: "cover", title: "Template main journey" },
        {
          id: "journey-content",
          type: "content",
          title: "Content remains editable",
          content: ["Theme", "Layout", "Placeholder"],
        },
        {
          id: "journey-data",
          type: "data",
          title: "Chart remains a native evidence object",
          chart: {
            type: "column",
            categories: ["Plan", "Build", "Review"],
            series: [{ name: "Readiness", values: [35, 72, 94] }],
          },
        },
        { id: "journey-close", type: "closing", title: "Use the extracted template" },
      ],
    },
    sourceTemplate,
  );
  assert.deepEqual(sourceDocument.canvas, {
    width: 10,
    height: 7.5,
    unit: "inches",
  });
  const sourceBlob = await exportStudioPptxBlob(sourceDocument);
  const sourcePackage = await validatePptxPackage(sourceBlob, {
    expectations: { slideCount: 4, widthInches: 10, heightInches: 7.5 },
  });
  assert.equal(sourcePackage.valid, true, sourcePackage.errors.join("\n"));
  assert.equal(sourcePackage.chartCount, 1);

  const file = new File([sourceBlob], "repository-generated-4x3.pptx", {
    type: sourceBlob.type,
  });
  const extracted = await importPptxTemplate(file);
  assert.equal(extracted.metadata.pageSize.width, 10);
  assert.equal(extracted.metadata.pageSize.height, 7.5);
  assert.ok(extracted.metadata.masters.length >= 1);
  assert.ok(extracted.metadata.inferredLayouts.length >= 1);
  assert.ok(
    extracted.metadata.extractionEvidence.some((item) => item.level === "observed"),
  );
  assert.ok(
    extracted.metadata.extractionEvidence.some((item) => item.level === "unsupported"),
  );

  const saved = finalizeImportedTemplate(extracted, {
    name: "Repository 4:3 reusable",
    layoutIds: extracted.metadata.inferredLayouts.map((layout) => layout.id),
  });
  const trial = createImportedTemplateRepresentativeDocument(saved);
  assert.deepEqual(
    trial.slides.map((slide) => slide.type),
    ["cover", "content", "data", "closing"],
  );
  assert.equal(trial.canvas.width, 10);
  assert.equal(trial.canvas.height, 7.5);

  const newDocument = createStudioDocument(
    {
      title: "New presentation from extracted template",
      slides: [
        { id: "new-cover", type: "cover", title: "A new story" },
        {
          id: "new-content",
          type: "content",
          title: "The saved template is reusable",
          content: ["Editable content"],
        },
        {
          id: "new-data",
          type: "data",
          title: "Evidence uses the extracted system",
          chart: {
            categories: ["A", "B"],
            series: [{ name: "Series", values: [1, 2] }],
          },
        },
        { id: "new-close", type: "closing", title: "Next step" },
      ],
    },
    saved,
  );
  assert.equal(newDocument.canvas.width, 10);
  assert.equal(newDocument.canvas.height, 7.5);
  assert.equal(newDocument.slides.length, 4);
  assert.ok(
    newDocument.slides[2].elements.some((element) => element.type === "chart"),
  );
  assert.ok(
    newDocument.slides.every((slide) =>
      newDocument.theme.layouts.some((layout) => layout.id === slide.layoutId),
    ),
  );

  const appSource = await readFile(
    new URL("../app/components/ChenguangApp.tsx", import.meta.url),
    "utf8",
  );
  assert.match(appSource, /template-art-structural/);
  assert.match(appSource, /TemplateStructuralPreview/);
});
