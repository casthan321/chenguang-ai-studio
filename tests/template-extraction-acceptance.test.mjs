import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import JSZip from "jszip";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { importPptxDocument } from "../lib/pptx-document-import.ts";
import { importPptxTemplate } from "../lib/pptx-import.ts";
import { createStudioDocument, runStudioQa } from "../lib/studio-core.ts";
import { exportStudioPptxBlob } from "../lib/studio-presentation.ts";
import { resolveStudioSlideScene } from "../lib/studio-scene.ts";
import {
  createImportedTemplateRepresentativeDocument,
  finalizeImportedTemplate,
} from "../lib/studio-template.ts";
import { validatePptxPackage } from "../lib/pptx-package-validator.ts";
import {
  createRealisticTemplateFixture,
  createSingleGenericLayoutFixture,
} from "./helpers/realistic-template-fixture.mjs";

function layoutNamed(imported, name) {
  const layout = imported.metadata.inferredLayouts.find(
    (candidate) => candidate.name === name,
  );
  assert.ok(layout, `expected imported layout ${name}`);
  return layout;
}

function regionNamed(layout, name) {
  const region = layout.regions.find((candidate) => candidate.name === name);
  assert.ok(region, `expected region ${name} in ${layout.name}`);
  return region;
}

function assertFrame(actual, expected, message) {
  assert.deepEqual(
    {
      x: Number(actual.x.toFixed(2)),
      y: Number(actual.y.toFixed(2)),
      width: Number(actual.width.toFixed(2)),
      height: Number(actual.height.toFixed(2)),
    },
    expected,
    message,
  );
}

function assertSourceContentIsolated(value, sentinels, stage) {
  const serialized = JSON.stringify(value);
  for (const sentinel of sentinels) {
    assert.equal(
      serialized.includes(sentinel),
      false,
      `${stage} leaked slide-only content: ${sentinel}`,
    );
  }
}

async function renderTemplateWorkbench(imported) {
  // The production Vite transform injects the JSX runtime. The test loader's
  // classic transform needs React on globalThis before dynamically evaluating
  // the client component.
  globalThis.React = React;
  const { TemplateImportWorkbench } = await import(
    "../app/components/TemplateImportWorkbench.tsx"
  );
  return renderToStaticMarkup(
    React.createElement(TemplateImportWorkbench, {
      imported,
      onSave() {},
    }),
  );
}

function primarySaveTag(html) {
  const classOffset = html.lastIndexOf("button button-primary");
  assert.ok(classOffset >= 0, "template workbench should render its save action");
  const start = html.lastIndexOf("<button", classOffset);
  const end = html.indexOf(">", classOffset);
  return html.slice(start, end + 1);
}

test("external OOXML inherits placeholder geometry without turning decorative or slide content into template slots", async () => {
  const fixture = await createRealisticTemplateFixture();
  const imported = await importPptxTemplate(fixture.file);

  assert.equal(imported.metadata.slideCount, 4);
  assert.deepEqual(imported.metadata.pageSize, {
    width: 10,
    height: 7.5,
    unit: "inches",
  });
  assert.equal(imported.metadata.headingFont, "Fixture Display A");
  assert.equal(imported.metadata.bodyFont, "Fixture Body A");
  assert.equal(imported.metadata.themeColors.accent1, "C4475D");
  assert.deepEqual(
    imported.metadata.themes?.map((theme) => theme.name),
    ["Corporate Warm", "Closing Blue"],
  );
  assert.equal(imported.metadata.masters.length, 2);
  assert.equal(imported.metadata.inferredLayouts.length, 5);
  assertSourceContentIsolated(
    { template: imported.template, metadata: imported.metadata },
    fixture.sourceOnlyText,
    "raw extraction",
  );

  const cover = layoutNamed(imported, "Board Cover");
  const content = layoutNamed(imported, "Evidence Content");
  const data = layoutNamed(imported, "Decision Data");
  const closing = layoutNamed(imported, "Executive Closing");
  const unused = layoutNamed(imported, "Unused Appendix");
  assert.deepEqual(
    [cover.category, content.category, data.category, closing.category],
    ["cover", "content", "data", "closing"],
    "the four representative page jobs must not silently collapse onto one layout",
  );
  assert.notEqual(cover.masterId, closing.masterId);
  assert.equal(cover.masterId, content.masterId);
  assert.equal(content.masterId, data.masterId);
  for (const [layout, slideNumber] of [
    [cover, 1],
    [content, 2],
    [data, 3],
    [closing, 4],
  ]) {
    assert.equal(layout.usageCount, 1);
    assert.deepEqual(layout.sourceSlideNumbers, [slideNumber]);
  }
  assert.equal(unused.usageCount, 0);
  assert.deepEqual(unused.sourceSlideNumbers, []);

  assertFrame(regionNamed(cover, "Cover title").frame, {
    x: 0.8,
    y: 0.48,
    width: 8.4,
    height: 0.72,
  }, "cover title should inherit the real master placeholder frame");
  assert.equal(regionNamed(cover, "Cover title").geometrySource, "inherited");
  assert.equal(
    regionNamed(cover, "Cover title").derivationSource,
    "master-placeholder",
  );
  assertFrame(regionNamed(cover, "Cover subtitle").frame, {
    x: 0.9,
    y: 4.5,
    width: 5.8,
    height: 0.8,
  }, "cover subtitle should inherit by placeholder index");
  assertFrame(regionNamed(content, "Content body").frame, {
    x: 0.85,
    y: 1.55,
    width: 4.05,
    height: 4.85,
  }, "obj placeholder should inherit the body frame with the same idx");
  assertFrame(regionNamed(content, "Content image").frame, {
    x: 5.35,
    y: 1.7,
    width: 3.7,
    height: 4.55,
  }, "layout-local geometry must win over inherited geometry");
  assertFrame(regionNamed(data, "Native chart").frame, {
    x: 3.5,
    y: 1.55,
    width: 5.65,
    height: 4.85,
  }, "chart placeholder should inherit its master frame");

  for (const layout of [cover, content, data, closing]) {
    assert.ok(
      layout.regions.every((region) => region.placeholderType),
      `${layout.name} must expose placeholders only as reusable regions`,
    );
    assert.equal(
      layout.regions.some((region) => /accent|rail/i.test(region.name)),
      false,
      `${layout.name} decorative geometry must remain preview-only`,
    );
  }
  assert.ok(
    cover.previewPrimitives.some(
      (primitive) => primitive.name === "Board Cover accent",
    ),
    "layout decoration should remain visible in the structural preview",
  );

  const corporate = imported.metadata.masters.find(
    (master) => master.name === "Corporate master",
  );
  const closingMaster = imported.metadata.masters.find(
    (master) => master.name === "Closing master",
  );
  assert.ok(corporate && closingMaster);
  assert.equal(corporate.background, "F6F4EF");
  assert.equal(closingMaster.background, "EEF4FF");
  assert.equal(corporate.themeName, "Corporate Warm");
  assert.equal(corporate.headingFont, "Fixture Display A");
  assert.equal(corporate.bodyFont, "Fixture Body A");
  assert.equal(closingMaster.themeName, "Closing Blue");
  assert.equal(closingMaster.headingFont, "Fixture Display B");
  assert.equal(closingMaster.bodyFont, "Fixture Body B");
  assert.ok(
    corporate.previewPrimitives.some(
      (primitive) =>
        primitive.name === "Corporate brand rail" &&
        primitive.fill === "C4475D",
    ),
    "master scheme color must resolve through its related theme",
  );
  assert.ok(
    closingMaster.previewPrimitives.some(
      (primitive) =>
        primitive.name === "Closing top bar" && primitive.fill === "315FDE",
    ),
    "each master must use its own related theme rather than theme1 globally",
  );
});

test("template usage and source page numbers follow presentation relationship order", async () => {
  const source = await createRealisticTemplateFixture();
  const zip = await JSZip.loadAsync(source.bytes);
  const presentation = await zip.file("ppt/presentation.xml").async("string");
  zip.file(
    "ppt/presentation.xml",
    presentation.replace(
      /<p:sldIdLst>[\s\S]*?<\/p:sldIdLst>/,
      `<p:sldIdLst>
        <p:sldId id="259" r:id="rId6"/><p:sldId id="256" r:id="rId3"/>
        <p:sldId id="258" r:id="rId5"/><p:sldId id="257" r:id="rId4"/>
      </p:sldIdLst>`,
    ),
  );
  const bytes = await zip.generateAsync({ type: "uint8array" });
  const imported = await importPptxTemplate(
    new File([bytes], "relationship-order.pptx", {
      type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    }),
  );

  assert.equal(imported.metadata.slideCount, 4);
  assert.deepEqual(layoutNamed(imported, "Executive Closing").sourceSlideNumbers, [1]);
  assert.deepEqual(layoutNamed(imported, "Board Cover").sourceSlideNumbers, [2]);
  assert.deepEqual(layoutNamed(imported, "Decision Data").sourceSlideNumbers, [3]);
  assert.deepEqual(layoutNamed(imported, "Evidence Content").sourceSlideNumbers, [4]);
});

test("source-page reference keeps ordinary slide content visible for comparison but isolated from the reusable template", async () => {
  const fixture = await createRealisticTemplateFixture();
  const source = await importPptxDocument(fixture.file);
  const sourceDocumentJson = JSON.stringify(source.document);
  assert.equal(source.document.slides.length, 4);
  for (const sentinel of fixture.sourceOnlyText) {
    assert.ok(
      sourceDocumentJson.includes(sentinel),
      `source reference should show its own ordinary slide content: ${sentinel}`,
    );
  }
  assertSourceContentIsolated(
    {
      template: source.templateResult.template,
      metadata: source.templateResult.metadata,
    },
    fixture.sourceOnlyText,
    "template extracted alongside source reference",
  );
});

test("a hand-authored deck with one generic linked layout derives honest reusable page structures and fills only missing jobs", async () => {
  const fixture = await createSingleGenericLayoutFixture();
  const imported = await importPptxTemplate(fixture.file);
  assertSourceContentIsolated(
    { template: imported.template, metadata: imported.metadata },
    fixture.slideOnlySentinels,
    "generic-layout template extraction",
  );

  const generic = layoutNamed(imported, "Generic Canvas");
  assert.equal(generic.usageCount, 0);
  assert.deepEqual(generic.sourceSlideNumbers, []);

  const derived = imported.metadata.inferredLayouts.filter(
    (layout) => layout.derivationSource === "slide-derived",
  );
  assert.ok(derived.length >= 3, "distinct hand-authored page geometries should form useful clusters");
  assert.ok(
    derived.some(
      (layout) =>
        layout.usageCount === 2 &&
        JSON.stringify(layout.sourceSlideNumbers) === JSON.stringify([2, 3]),
    ),
    "two content slides with the same role/geometry signature should share one reusable cluster",
  );
  for (const layout of derived) {
    assert.match(layout.sourceEntry || "", /^observed:ppt\/slides\/slide\d+\.xml/);
    assert.ok((layout.usageCount ?? 0) > 0);
    assert.equal(layout.sourceSlideNumbers?.length, layout.usageCount);
    assert.ok(
      layout.regions.every(
        (region) =>
          region.derivationSource === "slide-derived" &&
          region.geometrySource === "observed",
      ),
    );
  }

  const requiredJobs = ["cover", "content", "data", "closing"];
  for (const category of requiredJobs) {
    const candidates = imported.metadata.inferredLayouts.filter(
      (layout) => layout.category === category,
    );
    assert.ok(candidates.length, `missing representative layout job: ${category}`);
    for (const fallback of candidates.filter(
      (layout) => layout.derivationSource === "semantic-fallback",
    )) {
      assert.equal(fallback.sourceEntry, "inferred:safe-fallback");
      assert.equal(fallback.usageCount, 0);
      assert.deepEqual(fallback.sourceSlideNumbers, []);
      assert.ok(
        fallback.regions.every((region) => region.geometrySource === "inferred"),
      );
    }
  }
  const preferredIds = imported.metadata.inferredLayouts
    .filter((layout) => (layout.usageCount ?? 0) > 0)
    .map((layout) => layout.id);
  assert.ok(preferredIds.length, "the workbench should prefer layouts actually evidenced by source pages");
  const selected = finalizeImportedTemplate(imported, {
    name: "Generic-source derived system",
    layoutIds: imported.metadata.inferredLayouts
      .filter(
        (layout) =>
          (layout.usageCount ?? 0) > 0 ||
          requiredJobs.some(
            (category) =>
              layout.category === category &&
              !imported.metadata.inferredLayouts.some(
                (candidate) =>
                  candidate.category === category &&
                  (candidate.usageCount ?? 0) > 0,
              ),
          ),
      )
      .map((layout) => layout.id),
  });
  const trial = createImportedTemplateRepresentativeDocument(selected);
  assert.deepEqual(
    trial.slides.map(
      (slide) =>
        trial.theme.layouts.find((layout) => layout.id === slide.layoutId)
          ?.category,
    ),
    requiredJobs,
  );
  assert.equal(new Set(trial.slides.map((slide) => slide.layoutId)).size, 4);
  assertSourceContentIsolated(
    trial,
    fixture.slideOnlySentinels,
    "generic-layout representative trial",
  );
});

test("generic-layout workbench starts with a complete honest trial, while strict source-used selection remains blocked", async () => {
  const fixture = await createSingleGenericLayoutFixture();
  const imported = await importPptxTemplate(fixture.file);
  const defaultHtml = await renderTemplateWorkbench(imported);
  assert.doesNotMatch(
    primarySaveTag(defaultHtml),
    /\bdisabled\b/,
    "default selection should add only the semantic fallbacks needed to complete four representative jobs",
  );

  const usedLayouts = imported.metadata.inferredLayouts.filter(
    (layout) => (layout.usageCount ?? 0) > 0,
  );
  const usedIds = new Set(usedLayouts.map((layout) => layout.id));
  const strictUsedOnly = structuredClone(imported);
  strictUsedOnly.metadata.inferredLayouts = usedLayouts;
  strictUsedOnly.template.studioDesignSystem.layouts =
    strictUsedOnly.template.studioDesignSystem.layouts.filter((layout) =>
      usedIds.has(layout.id),
    );
  strictUsedOnly.template.studioDesignSystem.importedMasters =
    strictUsedOnly.template.studioDesignSystem.importedMasters || [];
  const strictHtml = await renderTemplateWorkbench(strictUsedOnly);
  assert.match(
    primarySaveTag(strictHtml),
    /\bdisabled\b/,
    "selecting source-used layouts only must not let one generic content family masquerade as a four-job trial",
  );
});

test("template import UI reuses the document import result and keeps a template-only fallback", async () => {
  const appSource = await readFile(
    new URL("../app/components/ChenguangApp.tsx", import.meta.url),
    "utf8",
  );
  assert.match(appSource, /sourceDocument\?: StudioDocument/);
  assert.match(appSource, /const source = await importPptxDocument\(file\)/);
  assert.match(appSource, /result = source\.templateResult/);
  assert.match(appSource, /sourceDocument = source\.document/);
  assert.match(appSource, /catch \(previewError\)[\s\S]*importPptxTemplate\(file\)/);
  assert.match(appSource, /sourceDocument=\{prepared\.sourceDocument\}/);
});

test("extract → preview four jobs → persist → create with template → editable PPTX export is a real end-to-end journey", async () => {
  const fixture = await createRealisticTemplateFixture();
  const imported = await importPptxTemplate(fixture.file);
  const usedLayoutIds = imported.metadata.inferredLayouts
    .filter((layout) => (layout.usageCount ?? 0) > 0)
    .map((layout) => layout.id);
  const saved = finalizeImportedTemplate(imported, {
    name: "External board template",
    layoutIds: usedLayoutIds,
  });
  assertSourceContentIsolated(saved, fixture.sourceOnlyText, "saved personal template");

  // localStorage persists JSON, so exercise the exact serialization boundary.
  const persisted = JSON.parse(JSON.stringify(saved));
  assert.equal(persisted.name, "External board template");
  assert.equal(persisted.studioDesignSystem.layouts.length, 4);
  assert.equal(
    persisted.studioDesignSystem.layouts.some(
      (layout) => layout.name === "Unused Appendix",
    ),
    false,
    "an unused source layout must not be saved merely because it exists in the package",
  );
  assertSourceContentIsolated(
    persisted,
    fixture.sourceOnlyText,
    "reloaded personal template",
  );

  const representative = createImportedTemplateRepresentativeDocument(persisted);
  assert.deepEqual(
    representative.slides.map((slide) => slide.type),
    ["cover", "content", "data", "closing"],
  );
  assert.deepEqual(
    representative.slides.map((slide) =>
      representative.theme.layouts.find((layout) => layout.id === slide.layoutId)
        ?.category,
    ),
    ["cover", "content", "data", "closing"],
  );
  assert.equal(
    new Set(representative.slides.map((slide) => slide.layoutId)).size,
    4,
    "the four-page gate is invalid if representative pages reuse one fallback layout",
  );
  assert.deepEqual(
    representative.slides.map((slide) => slide.name),
    [
      "让重要观点一眼被看见",
      "内容页需要稳定的阅读顺序",
      "数据页必须让证据支持结论",
      "下一步：把模板用于真实内容",
    ],
    "representative pages must use explicit synthetic trial copy",
  );
  assertSourceContentIsolated(
    representative,
    fixture.sourceOnlyText,
    "representative trial document",
  );

  const deck = {
    title: "New decision deck",
    language: "zh-CN",
    slides: [
      { id: "new-cover", type: "cover", title: "A fresh decision" },
      {
        id: "new-content",
        type: "content",
        title: "Evidence has a deliberate reading order",
        content: ["Fact one", "Fact two"],
      },
      {
        id: "new-data",
        type: "data",
        title: "The trend supports action",
        chart: {
          type: "column",
          categories: ["Baseline", "Current", "Target"],
          series: [{ name: "Index", values: [40, 68, 91] }],
        },
      },
      {
        id: "new-closing",
        type: "closing",
        title: "Approve the next step",
        body: "Confirm the owner and date.",
      },
    ],
  };
  const created = createStudioDocument(deck, persisted);
  assert.deepEqual(created.canvas, { width: 10, height: 7.5, unit: "inches" });
  assert.deepEqual(
    created.slides.map((slide) =>
      created.theme.layouts.find((layout) => layout.id === slide.layoutId)
        ?.category,
    ),
    ["cover", "content", "data", "closing"],
  );
  assert.equal(new Set(created.slides.map((slide) => slide.layoutId)).size, 4);
  assert.equal(created.theme.masters.length, 2);
  const createdCoverTitle = created.slides[0].elements.find(
    (element) => element.role === "deck-title",
  );
  const createdClosingTitle = created.slides[3].elements.find(
    (element) => element.role === "slide-title",
  );
  assert.equal(
    createdCoverTitle?.type === "text"
      ? createdCoverTitle.textStyle.fontFamily
      : undefined,
    "Fixture Display A",
  );
  assert.equal(
    createdClosingTitle?.type === "text"
      ? createdClosingTitle.textStyle.fontFamily
      : undefined,
    "Fixture Display B",
    "content created on a second-master layout must use that master's theme font",
  );
  assert.equal(
    created.theme.masters.find((master) => master.name === "Closing master")
      ?.theme?.colors.accent1,
    "315FDE",
    "per-master theme colors must survive the template serialization boundary",
  );
  const coverScene = resolveStudioSlideScene(created, created.slides[0]);
  assert.ok(
    coverScene.elements.some(
      (entry) =>
        entry.source === "master" &&
        entry.element.name === "Corporate brand rail",
    ),
    "applied document must retain safe master furniture",
  );
  assert.ok(
    coverScene.elements.some(
      (entry) =>
        entry.source === "layout" && entry.element.name === "Board Cover accent",
    ),
    "layout-local decoration must survive template application rather than exist only in the extraction report",
  );
  const closingScene = resolveStudioSlideScene(created, created.slides[3]);
  assert.ok(
    closingScene.elements.some(
      (entry) =>
        entry.source === "master" && entry.element.name === "Closing top bar",
    ),
    "the closing layout must inherit its own master visual",
  );
  assertSourceContentIsolated(created, fixture.sourceOnlyText, "new document");

  const qa = runStudioQa(created);
  assert.equal(
    qa.issues.some((issue) => issue.code === "OUT_OF_BOUNDS"),
    false,
    qa.issues.map((issue) => issue.message).join("\n"),
  );

  const blob = await exportStudioPptxBlob(created);
  const report = await validatePptxPackage(blob, {
    expectations: { slideCount: 4, widthInches: 10, heightInches: 7.5 },
  });
  assert.equal(report.valid, true, report.errors.join("\n"));
  assert.equal(report.chartCount, 1, "data evidence must remain a native chart");

  const exportedZip = await JSZip.loadAsync(await blob.arrayBuffer());
  const exportedXml = (
    await Promise.all(
      Object.values(exportedZip.files)
        .filter((entry) => !entry.dir && /\.xml$/i.test(entry.name))
        .map((entry) => entry.async("string")),
    )
  ).join("\n");
  assert.match(exportedXml, /A fresh decision/);
  assert.match(exportedXml, /The trend supports action/);
  const coverXml = await exportedZip
    .file("ppt/slides/slide1.xml")
    ?.async("string");
  const closingXml = await exportedZip
    .file("ppt/slides/slide4.xml")
    ?.async("string");
  assert.match(
    coverXml || "",
    /C4475D/,
    "cover export must contain the corporate-master brand rail",
  );
  assert.match(
    coverXml || "",
    /2D7D74/,
    "cover export must contain layout-specific accent furniture",
  );
  assert.match(
    closingXml || "",
    /315FDE/,
    "closing export must contain its second-master visual",
  );
  for (const sentinel of fixture.sourceOnlyText) {
    assert.equal(
      exportedXml.includes(sentinel),
      false,
      `exported PPTX leaked source-only slide content: ${sentinel}`,
    );
  }
});
