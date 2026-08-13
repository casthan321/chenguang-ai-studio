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
    "通过四类试套用并保存模板",
  ]) {
    assert.match(source, new RegExp(contract.replaceAll("/", "\\/")));
  }
  assert.match(source, /finalizeImportedTemplate/);
  assert.match(source, /createImportedTemplateRepresentativeDocument/);
  assert.match(source, /selectedLayoutIds\.length/);
  assert.match(source, /disabled=!\{representative\}|disabled=\{!representative\}/);

  const css = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(css, /\.modal-template-workbench\s*\{[^}]*width:\s*min\(1180px/s);
  assert.match(css, /\.template-import-scroll\s*\{[^}]*overflow-y:\s*auto/s);
  assert.match(css, /@media \(max-width:\s*720px\)[\s\S]*?\.modal-template-workbench\s*\{[^}]*height:\s*100dvh/s);
  assert.match(css, /@media \(max-width:\s*720px\)[\s\S]*?\.template-import-scroll\s*\{[^}]*100dvh/s);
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
