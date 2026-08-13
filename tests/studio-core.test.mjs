import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function importTypeScriptModule(relativePath) {
  return import(new URL(relativePath, import.meta.url));
}

const template = {
  id: "test-template",
  name: "Test template",
  description: "A test theme",
  category: "test",
  style: "custom",
  colors: { background: "FFFFFF", text: "111827", primary: "4455EE", accent: "FF7755" },
  palette: {
    primary: "4455EE",
    secondary: "22AA99",
    accent: "FF7755",
    background: "FFFFFF",
    surface: "F5F7FA",
    text: "111827",
    muted: "667085",
    positive: "008844",
    negative: "CC3344",
  },
  typography: { headingFont: "Aptos Display", bodyFont: "Aptos", monoFont: "Consolas" },
  source: { kind: "built-in" },
  author: "Tests",
  tags: ["test"],
};

const deck = {
  title: "Studio lifecycle",
  subtitle: "Round-trip and edit",
  author: "Presentation team",
  company: "Chenguang",
  subject: "Studio model",
  fileName: "studio-lifecycle.pptx",
  language: "en",
  slides: [
    { id: "cover", type: "cover", title: "Studio lifecycle", subtitle: "Round-trip and edit", author: "Presentation team", date: "2026-08-13" },
    { id: "content", type: "content", title: "Every object stays editable", content: ["Edit the story", "Edit the layout", "Edit the evidence"], notes: "Presenter note" },
    {
      id: "data",
      type: "data",
      title: "Evidence remains native",
      chart: { type: "column", categories: ["Q1", "Q2"], series: [{ name: "Adoption", values: [42, 68] }], showLegend: false },
      metrics: [{ value: "68%", label: "Adoption", change: "+26pp", trend: "up" }],
      insight: "The workflow is gaining traction.",
    },
    {
      id: "comparison",
      type: "content",
      title: "Compare options clearly",
      columns: [{ title: "Manual", body: "Slow", bullets: ["Many handoffs"] }, { title: "Studio", body: "Fast", bullets: ["One workflow"] }],
    },
  ],
};

test("DeckSpec upgrades to a layered Studio document and round-trips rich legacy data", async () => {
  const studio = await importTypeScriptModule("../lib/studio-core.ts");
  const first = studio.createStudioDocument(deck, template);
  const second = studio.createStudioDocument(deck, template);

  assert.equal(first.canvas.width, 13.333);
  assert.equal(first.canvas.height, 7.5);
  assert.notEqual(first.id, second.id, "each creation must be a distinct persisted project");
  assert.deepEqual(
    first.slides.flatMap((slide) => slide.elements.map((element) => element.id)),
    second.slides.flatMap((slide) => slide.elements.map((element) => element.id)),
    "child object ids remain stable for editing and AI diffs",
  );
  assert.equal(first.slides[1].sections[0].blocks.length, 2);
  assert.deepEqual(
    first.slides[1].elements.map((element) => element.id),
    first.slides[1].sections.flatMap((section) => section.blocks.flatMap((block) => block.elements)).sort((a, b) => a.zIndex - b.zIndex || a.id.localeCompare(b.id)).map((element) => element.id),
  );
  assert.ok(first.slides[2].elements.some((element) => element.type === "chart"));
  assert.ok(first.slides[2].elements.some((element) => element.type === "metric"));
  assert.ok(first.slides[3].elements.some((element) => element.type === "table"));

  const legacy = studio.studioDocumentToDeckSpec(first);
  assert.equal(legacy.fileName, deck.fileName);
  assert.deepEqual(legacy.slides[1].content, deck.slides[1].content);
  assert.deepEqual(legacy.slides[2].chart.categories, deck.slides[2].chart.categories);
  assert.deepEqual(legacy.slides[2].metrics, deck.slides[2].metrics);
  assert.deepEqual(legacy.slides[3].columns, deck.slides[3].columns);
});

test("independent creations never overwrite an earlier project with the same brief", async () => {
  const studio = await importTypeScriptModule("../lib/studio-core.ts");
  const first = studio.createStudioDocument(deck, template);
  const second = studio.createStudioDocument(deck, template);
  assert.notEqual(first.id, second.id);
  assert.deepEqual(
    first.slides.map((slide) => slide.id),
    second.slides.map((slide) => slide.id),
    "child IDs remain stable for template bindings and AI diffs",
  );
});

test("Studio operations are immutable, object-level, serializable and undoable", async () => {
  const studio = await importTypeScriptModule("../lib/studio-core.ts");
  const original = studio.createStudioDocument(deck, template);
  const contentSlide = original.slides[1];
  const title = contentSlide.elements.find((element) => element.binding?.path === "slide.title");
  const bullets = contentSlide.elements.filter((element) => element.binding?.path?.startsWith("slide.content."));
  assert.ok(title);
  assert.equal(bullets.length, 3);

  const result = studio.applyStudioOperations(original, [
    { id: "op-update-title", type: "update", target: { kind: "element", id: title.id }, path: ["text"], value: "Every detail has an AI copilot" },
    { id: "op-duplicate-bullet", type: "duplicate", target: { kind: "element", id: bullets[0].id }, newId: "new-bullet" },
    { id: "op-align-bullets", type: "align", slideId: contentSlide.id, elementIds: bullets.map((element) => element.id), alignment: "left" },
    { id: "op-distribute-bullets", type: "distribute", slideId: contentSlide.id, elementIds: bullets.map((element) => element.id), axis: "vertical" },
  ]);

  assert.equal(original.slides[1].elements.find((element) => element.id === title.id).text, "Every object stays editable");
  assert.equal(result.document.slides[1].elements.find((element) => element.id === title.id).text, "Every detail has an AI copilot");
  assert.ok(result.document.slides[1].elements.some((element) => element.id === "new-bullet"));
  assert.deepEqual(result.appliedOperationIds, ["op-update-title", "op-duplicate-bullet", "op-align-bullets", "op-distribute-bullets"]);
  assert.doesNotThrow(() => JSON.stringify(result.inverseOperations));

  const exported = studio.studioDocumentToDeckSpec(result.document);
  assert.equal(exported.slides[1].title, "Every detail has an AI copilot");
  const undone = studio.applyStudioOperations(result.document, result.inverseOperations).document;
  assert.equal(studio.studioDocumentToDeckSpec(undone).slides[1].title, deck.slides[1].title);
  assert.equal(undone.slides[1].elements.some((element) => element.id === "new-bullet"), false);
});

test("plain text updates invalidate stale rich runs unless the batch explicitly replaces runs", async () => {
  const studio = await importTypeScriptModule("../lib/studio-core.ts");
  const document = studio.createStudioDocument(deck, template);
  const title = document.slides[1].elements.find(
    (element) => element.type === "text" && element.role === "slide-title",
  );
  assert.ok(title);
  title.runs = [
    { text: "STALE RICH TEXT", style: { bold: true, color: "FF0000" } },
  ];

  const plain = studio.applyStudioOperations(document, [
    {
      id: "plain-text-edit",
      type: "update",
      target: { kind: "element", id: title.id },
      path: ["text"],
      value: "Fresh plain text",
    },
  ]).document;
  const plainTitle = plain.slides[1].elements.find(
    (element) => element.id === title.id,
  );
  assert.equal(plainTitle.text, "Fresh plain text");
  assert.equal(plainTitle.runs, undefined);

  const rich = studio.applyStudioOperations(document, [
    {
      id: "explicit-runs-first",
      type: "update",
      target: { kind: "element", id: title.id },
      path: ["runs"],
      value: [
        { text: "Fresh ", style: { bold: true } },
        { text: "rich text", style: { italic: true } },
      ],
    },
    {
      id: "matching-plain-text",
      type: "update",
      target: { kind: "element", id: title.id },
      path: ["text"],
      value: "Fresh rich text",
    },
  ]).document;
  const richTitle = rich.slides[1].elements.find(
    (element) => element.id === title.id,
  );
  assert.equal(richTitle.text, "Fresh rich text");
  assert.deepEqual(
    richTitle.runs.map((run) => run.text),
    ["Fresh ", "rich text"],
  );
});

test("insert, move, reorder and remove preserve the hierarchy and flat canvas projection", async () => {
  const studio = await importTypeScriptModule("../lib/studio-core.ts");
  let document = studio.createStudioDocument(deck, template);
  const slide = document.slides[1];
  const header = slide.sections[0].blocks.find((block) => block.kind === "header");
  const body = slide.sections[0].blocks.find((block) => block.kind === "content");
  const insertedElement = {
    id: "inserted-caption",
    name: "Inserted caption",
    type: "text",
    frame: { x: 1, y: 6.5, width: 4, height: 0.35 },
    rotation: 0,
    zIndex: 8,
    locked: false,
    visible: true,
    opacity: 1,
    role: "caption",
    text: "A new editable detail",
    textStyle: { fontFamily: "Aptos", fontSize: 14, color: "111827", align: "left", verticalAlign: "top" },
  };
  document = studio.applyStudioOperations(document, [{ id: "insert-caption", type: "insert", parent: { kind: "block", id: body.id }, value: insertedElement }]).document;
  assert.ok(document.slides[1].elements.some((element) => element.id === "inserted-caption"));

  document = studio.applyStudioOperations(document, [{ id: "move-caption", type: "move", target: { kind: "element", id: "inserted-caption" }, parent: { kind: "block", id: header.id }, index: 0 }]).document;
  assert.equal(document.slides[1].sections[0].blocks.find((block) => block.id === header.id).elements[0].id, "inserted-caption");

  document = studio.applyStudioOperations(document, [{ id: "duplicate-slide", type: "duplicate", target: { kind: "slide", id: slide.id }, newId: "slide-copy" }]).document;
  assert.equal(document.slides.length, deck.slides.length + 1);
  document = studio.applyStudioOperations(document, [{ id: "reorder-slide", type: "reorder", target: { kind: "slide", id: "slide-copy" }, index: 0 }]).document;
  assert.equal(document.slides[0].id, "slide-copy");
  document = studio.applyStudioOperations(document, [{ id: "remove-slide", type: "remove", target: { kind: "slide", id: "slide-copy" } }]).document;
  assert.equal(document.slides.some((candidate) => candidate.id === "slide-copy"), false);
});

test("the core preserves a recoverable editing container on every slide", async () => {
  const studio = await importTypeScriptModule("../lib/studio-core.ts");
  const document = studio.createStudioDocument(deck, template);
  const slide = document.slides[0];
  const onlySection = slide.sections[0];
  assert.equal(slide.sections.length, 1);
  assert.throws(
    () =>
      studio.applyStudioOperations(document, [
        {
          id: "remove-last-section",
          type: "remove",
          target: { kind: "section", id: onlySection.id },
        },
      ]),
    (error) => error instanceof studio.StudioModelError && error.code === "LAST_SECTION",
  );

  let narrowed = document;
  const sourceSection = slide.sections[0];
  for (const block of sourceSection.blocks.slice(1)) {
    narrowed = studio.applyStudioOperations(narrowed, [
      {
        id: `remove-extra-${block.id}`,
        type: "remove",
        target: { kind: "block", id: block.id },
      },
    ]).document;
  }
  const sectionWithOneBlock = narrowed.slides[0].sections[0];
  assert.equal(sectionWithOneBlock.blocks.length, 1);
  assert.throws(
    () =>
      studio.applyStudioOperations(narrowed, [
        {
          id: "remove-last-block",
          type: "remove",
          target: { kind: "block", id: sectionWithOneBlock.blocks[0].id },
        },
      ]),
    (error) => error instanceof studio.StudioModelError && error.code === "LAST_BLOCK",
  );
});

test("operation paths and normalized JSON resist prototype pollution", async () => {
  const studio = await importTypeScriptModule("../lib/studio-core.ts");
  const document = studio.createStudioDocument(deck, template);
  const title = document.slides[0].elements[0];
  assert.throws(() => studio.applyStudioOperations(document, [{
    id: "unsafe-op",
    type: "update",
    target: { kind: "element", id: title.id },
    path: ["__proto__", "polluted"],
    value: true,
  }]), studio.StudioModelError);
  assert.equal({}.polluted, undefined);

  const malicious = JSON.parse('{"safe":1,"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}}');
  assert.deepEqual(studio.sanitizeJsonValue(malicious), { safe: 1 });
  assert.equal({}.polluted, undefined);
});

test("QA detects boundary, typography, density, contrast, overlap, title and empty-content risks", async () => {
  const studio = await importTypeScriptModule("../lib/studio-core.ts");
  const document = studio.createStudioDocument(deck, template);
  const slide = document.slides[1];
  const title = slide.elements.find((element) => element.role === "slide-title");
  const firstBody = slide.elements.find((element) => element.role === "body");
  const secondBody = slide.elements.filter((element) => element.role === "body")[1];
  title.text = "";
  firstBody.frame.x = -0.5;
  firstBody.frame.width = 0.7;
  firstBody.frame.height = 0.15;
  firstBody.text = "Dense text ".repeat(100);
  firstBody.textStyle.fontSize = 8;
  firstBody.textStyle.color = "FFFFFF";
  secondBody.frame = { ...firstBody.frame };
  const report = studio.runStudioQa(document);
  const codes = new Set(report.issues.map((item) => item.code));

  for (const expected of ["MISSING_TITLE", "EMPTY_ELEMENT", "OUT_OF_BOUNDS", "FONT_TOO_SMALL", "TEXT_FRAME_TOO_SHORT", "TEXT_TOO_DENSE", "LOW_CONTRAST", "OVERLAP_RISK"]) {
    assert.ok(codes.has(expected), `expected ${expected}`);
  }
  assert.ok(report.score < 100);
  assert.equal(report.passed, false);
  assert.ok(report.summary.errors > 0);
});

test("shared scene resolution cascades visibility and locking across master, section, block and element", async () => {
  const studio = await importTypeScriptModule("../lib/studio-core.ts");
  const { resolveStudioSlideScene } = await importTypeScriptModule("../lib/studio-scene.ts");
  const document = studio.createStudioDocument(deck, template);
  const slide = document.slides[1];
  const section = slide.sections[0];
  const header = section.blocks.find((block) => block.kind === "header");
  const body = section.blocks.find((block) => block.kind === "content");
  const title = header.elements[0];
  const hiddenBodyId = body.elements[0].id;
  body.elements[0].visible = false;
  body.locked = true;

  const master = document.theme.masters.find((candidate) => candidate.id === slide.masterId);
  assert.ok(master);
  master.elements.push(
    { ...structuredClone(title), id: "master-visible", name: "Master visible", zIndex: -10, locked: false, visible: true },
    { ...structuredClone(title), id: "master-hidden", name: "Master hidden", zIndex: 100, locked: false, visible: false },
  );

  let scene = resolveStudioSlideScene(document, slide);
  assert.equal(scene.elements[0].element.id, "master-visible");
  assert.equal(scene.elements[0].source, "master");
  assert.equal(scene.elements[0].effectiveLocked, true, "inherited master objects are locked on a slide");
  assert.equal(scene.elements.some((entry) => entry.element.id === "master-hidden"), false);
  assert.equal(scene.elements.some((entry) => entry.element.id === hiddenBodyId), false);
  assert.ok(
    scene.elements
      .filter((entry) => entry.block?.id === body.id)
      .every((entry) => entry.effectiveLocked),
    "a locked block must lock all of its visible descendants",
  );

  section.visible = false;
  scene = resolveStudioSlideScene(document, slide);
  assert.deepEqual(scene.elements.map((entry) => entry.element.id), ["master-visible"]);

  const [canvasSource, exportSource] = await Promise.all([
    readFile(new URL("../app/components/StudioCanvas.tsx", import.meta.url), "utf8"),
    readFile(new URL("../lib/studio-presentation.ts", import.meta.url), "utf8"),
  ]);
  assert.match(canvasSource, /resolveStudioSlideScene\(studioDocument, slide\)/);
  assert.match(exportSource, /resolveStudioSlideScene\(document, sourceSlide\)/);
});

test("locked targets and locked ancestors reject destructive object operations but allow self-unlock", async () => {
  const studio = await importTypeScriptModule("../lib/studio-core.ts");
  const document = studio.createStudioDocument(deck, template);
  const slide = document.slides[1];
  const section = slide.sections[0];
  const header = section.blocks.find((block) => block.kind === "header");
  const body = section.blocks.find((block) => block.kind === "content");
  const element = body.elements[0];
  section.locked = true;

  const operations = [
    { id: "locked-update", type: "update", target: { kind: "element", id: element.id }, path: ["name"], value: "Blocked" },
    { id: "locked-remove", type: "remove", target: { kind: "element", id: element.id } },
    { id: "locked-duplicate", type: "duplicate", target: { kind: "element", id: element.id }, newId: "blocked-copy" },
    { id: "locked-move", type: "move", target: { kind: "element", id: element.id }, parent: { kind: "block", id: header.id }, index: 0 },
    { id: "locked-reorder", type: "reorder", target: { kind: "element", id: element.id }, index: 0 },
  ];
  for (const operation of operations) {
    assert.throws(
      () => studio.applyStudioOperations(document, [operation]),
      (error) => error instanceof studio.StudioModelError && error.code === "LOCKED_TARGET",
      `${operation.type} should reject a target protected by a locked ancestor`,
    );
  }

  const unlockedSection = studio.applyStudioOperations(document, [{
    id: "unlock-section",
    type: "update",
    target: { kind: "section", id: section.id },
    path: ["locked"],
    value: false,
  }]).document;
  assert.equal(unlockedSection.slides[1].sections[0].locked, false);

  const unlockedBody = unlockedSection.slides[1].sections[0].blocks.find((block) => block.id === body.id);
  unlockedBody.locked = true;
  const unlockedBlock = studio.applyStudioOperations(unlockedSection, [{
    id: "unlock-block",
    type: "update",
    target: { kind: "block", id: body.id },
    path: ["locked"],
    value: false,
  }]).document;
  assert.equal(
    unlockedBlock.slides[1].sections[0].blocks.find((block) => block.id === body.id).locked,
    false,
  );
});

test("switching a shape to a line creates a visible native stroke and QA catches unsafe legacy lines", async () => {
  const studio = await importTypeScriptModule("../lib/studio-core.ts");
  let document = studio.createStudioDocument(deck, template);
  const block = document.slides[1].sections[0].blocks.find(
    (candidate) => candidate.kind === "content",
  );
  document = studio.applyStudioOperations(document, [
    {
      id: "insert-shape-for-line",
      type: "insert",
      parent: { kind: "block", id: block.id },
      value: {
        id: "shape-for-line",
        name: "Shape for line",
        type: "shape",
        shape: "rounded-rectangle",
        frame: { x: 1, y: 5.5, width: 3, height: 0.5 },
        rotation: 0,
        zIndex: 100,
        locked: false,
        visible: true,
        opacity: 1,
        style: { fill: { type: "solid", color: "4455EE" } },
      },
    },
    {
      id: "shape-to-line",
      type: "update",
      target: { kind: "element", id: "shape-for-line" },
      path: ["shape"],
      value: "line",
    },
  ]).document;
  const line = document.slides[1].elements.find(
    (candidate) => candidate.id === "shape-for-line",
  );
  assert.equal(line.shape, "line");
  assert.equal(line.style.fill.type, "none");
  assert.ok(line.style.stroke.width > 0);
  assert.equal(
    studio
      .runStudioQa(document)
      .issues.some(
        (issue) =>
          issue.code === "INVISIBLE_LINE" && issue.elementId === line.id,
      ),
    false,
  );

  line.style.stroke.width = 0;
  const unsafeReport = studio.runStudioQa(document);
  assert.ok(
    unsafeReport.issues.some(
      (issue) =>
        issue.code === "INVISIBLE_LINE" && issue.elementId === line.id,
    ),
  );
});

test("QA reports rotated bounds, gradient approximation and honest complex-data preview limits", async () => {
  const studio = await importTypeScriptModule("../lib/studio-core.ts");
  const document = studio.createStudioDocument(deck, template);
  const slide = document.slides[1];
  const title = slide.elements.find(
    (element) => element.type === "text" && element.role === "slide-title",
  );
  title.rotation = 45;
  title.frame = { x: 0.02, y: 0.02, width: 4, height: 1 };
  title.style.fill = {
    type: "gradient",
    gradient: {
      angle: 90,
      stops: [
        { offset: 0, color: "FF0000" },
        { offset: 1, color: "0000FF" },
      ],
    },
  };
  const block = slide.sections[0].blocks.find(
    (candidate) => candidate.kind === "content",
  );
  const chart = {
    id: "dense-preview-chart",
    name: "Dense chart",
    type: "chart",
    frame: { x: 1, y: 3, width: 6, height: 2.5 },
    rotation: 12,
    zIndex: 500,
    locked: false,
    visible: true,
    opacity: 1,
    chartType: "column",
    categories: Array.from({ length: 31 }, (_, index) => `C${index + 1}`),
    series: Array.from({ length: 7 }, (_, seriesIndex) => ({
      name: `S${seriesIndex + 1}`,
      values: Array.from({ length: 31 }, (_, index) => index + seriesIndex),
    })),
    showLegend: true,
    style: { fill: { type: "solid", color: "F5F6FF" } },
  };
  block.elements.push(chart);
  block.elements.push({
    id: "styled-rotated-table",
    name: "Styled rotated table",
    type: "table",
    frame: { x: 7.5, y: 3, width: 4.5, height: 2.5 },
    rotation: 8,
    zIndex: 501,
    locked: false,
    visible: true,
    opacity: 1,
    columns: [{ key: "value", label: "Value", width: 2 }],
    rows: [
      {
        value: {
          value: "42",
          style: {
            bold: true,
            fill: "FFF4CC",
            lineHeight: 1.5,
            overflow: "ellipsis",
          },
        },
      },
    ],
    headerVisible: true,
  });
  const normalized = studio.normalizeStudioDocument(document);
  const normalizedTable = normalized.slides[1].elements.find(
    (element) => element.id === "styled-rotated-table",
  );
  assert.equal(normalizedTable.rows[0].value.style.bold, true);
  assert.equal(normalizedTable.rows[0].value.style.fill, "FFF4CC");
  assert.equal(normalizedTable.rows[0].value.style.lineHeight, 1.5);
  const report = studio.runStudioQa(document);
  assert.ok(report.issues.some((issue) => issue.code === "ROTATED_BOUNDS_RISK"));
  assert.ok(
    report.issues.some(
      (issue) => issue.code === "GRADIENT_EXPORT_APPROXIMATION",
    ),
  );
  assert.ok(
    report.issues.some((issue) => issue.code === "CHART_PREVIEW_LIMITATION"),
  );
  assert.ok(
    report.issues.some(
      (issue) => issue.code === "ROTATION_EXPORT_LIMITATION",
    ),
  );
  assert.ok(
    report.issues.some((issue) => issue.code === "CHART_EXPORT_LIMITATION"),
  );
  assert.ok(
    report.issues.some((issue) => issue.code === "TABLE_PREVIEW_LIMITATION"),
  );
  assert.ok(
    report.issues.some((issue) => issue.code === "TABLE_EXPORT_LIMITATION"),
  );
});

test("hyperlinks accept safe destinations, strip unsafe URLs and flag missing slides", async () => {
  const studio = await importTypeScriptModule("../lib/studio-core.ts");
  let document = studio.createStudioDocument(deck, template);
  const title = document.slides[1].elements.find(
    (element) => element.type === "text" && element.role === "slide-title",
  );
  document = studio.applyStudioOperations(document, [
    {
      id: "unsafe-hyperlink",
      type: "update",
      target: { kind: "element", id: title.id },
      path: ["hyperlink"],
      value: { url: "javascript:alert(1)" },
    },
  ]).document;
  let outputTitle = document.slides[1].elements.find(
    (element) => element.id === title.id,
  );
  assert.equal(outputTitle.hyperlink, undefined);

  document = studio.applyStudioOperations(document, [
    {
      id: "missing-slide-hyperlink",
      type: "update",
      target: { kind: "element", id: title.id },
      path: ["hyperlink"],
      value: { slideId: "missing-slide", tooltip: "Missing" },
    },
  ]).document;
  outputTitle = document.slides[1].elements.find(
    (element) => element.id === title.id,
  );
  assert.equal(outputTitle.hyperlink.slideId, "missing-slide");
  assert.ok(
    studio
      .runStudioQa(document)
      .issues.some(
        (issue) =>
          issue.code === "INVALID_HYPERLINK" && issue.elementId === title.id,
      ),
  );
});

test("story membership is unique, honors explicit slide chapters and follows document order", async () => {
  const studio = await importTypeScriptModule("../lib/studio-core.ts");
  const document = studio.createStudioDocument(deck, template);
  const [first, second, third, fourth] = document.slides;
  document.slides = [fourth, first, third, second];
  document.storySections = [
    { id: "chapter-a", name: "A", slideIds: [third.id, first.id, first.id] },
    { id: "chapter-b", name: "B", slideIds: [second.id] },
  ];
  fourth.storySectionId = "chapter-b";
  first.storySectionId = undefined;
  second.storySectionId = undefined;
  third.storySectionId = undefined;

  const normalized = studio.normalizeStudioDocument(document);
  const chapterA = normalized.storySections.find((section) => section.id === "chapter-a");
  const chapterB = normalized.storySections.find((section) => section.id === "chapter-b");
  assert.deepEqual(chapterA.slideIds, [first.id, third.id]);
  assert.deepEqual(chapterB.slideIds, [fourth.id, second.id]);
  const memberships = normalized.storySections.flatMap((section) => section.slideIds);
  assert.equal(memberships.length, normalized.slides.length);
  assert.equal(new Set(memberships).size, normalized.slides.length);
  for (const slide of normalized.slides) {
    assert.ok(
      normalized.storySections.some(
        (section) => section.id === slide.storySectionId && section.slideIds.includes(slide.id),
      ),
    );
  }
});

test("QA gates safe area, chart/table integrity, sources, brand constraints and speaker notes", async () => {
  const studio = await importTypeScriptModule("../lib/studio-core.ts");
  const document = studio.createStudioDocument(deck, template);
  const dataSlide = document.slides.find((slide) => slide.type === "data");
  const chart = dataSlide.elements.find((element) => element.type === "chart");
  const title = dataSlide.elements.find((element) => element.role === "slide-title");
  const comparison = document.slides.find((slide) => slide.id.includes("comparison"));
  const table = comparison.elements.find((element) => element.type === "table");
  chart.series[0].values = [42];
  chart.frame.x = 0.1;
  title.textStyle.color = "FF0000";
  table.rows = Array.from({ length: 20 }, (_, index) => ({
    title: { value: `Row ${index + 1}` },
    body: { value: index },
    bullets: { value: "Evidence" },
  }));
  dataSlide.notes = "";
  document.brand.forbiddenColors = ["FF0000"];
  document.generation.includeSpeakerNotes = true;
  document.generation.sourcePolicy = "provided-only";

  const codes = new Set(studio.runStudioQa(document).issues.map((item) => item.code));
  for (const expected of [
    "SAFE_AREA",
    "CHART_DATA_MISMATCH",
    "TABLE_TOO_DENSE",
    "MISSING_SOURCE",
    "BRAND_CONSTRAINT",
    "MISSING_NOTES",
  ]) {
    assert.ok(codes.has(expected), `expected ${expected}`);
  }
});

test("QA blocks external image URLs that the editable PPTX exporter cannot embed", async () => {
  const studio = await importTypeScriptModule("../lib/studio-core.ts");
  const document = studio.createStudioDocument(deck, template);
  const body = document.slides[1].sections[0].blocks.find((block) => block.kind === "content");
  body.elements.push({
    id: "external-image",
    name: "Remote hero",
    type: "image",
    frame: { x: 8, y: 2, width: 4, height: 3 },
    rotation: 0,
    zIndex: 5,
    locked: false,
    visible: true,
    opacity: 1,
    role: "media",
    source: "https://images.example.test/hero.png",
    fit: "cover",
    altText: "Hero",
  });
  const report = studio.runStudioQa(document);
  const external = report.issues.find((item) => item.code === "EXTERNAL_IMAGE_NOT_EMBEDDED");
  assert.equal(external?.severity, "error");
  assert.equal(report.passed, false);
});

test("QA does not mistake quarter labels or slide ordinals for unsourced evidence", async () => {
  const studio = await importTypeScriptModule("../lib/studio-core.ts");
  const document = studio.createStudioDocument(
    {
      title: "Q3 业务复盘",
      audience: "管理层",
      language: "zh",
      slides: [
        {
          id: "q3-cover",
          type: "cover",
          title: "Q3 业务复盘",
          subtitle: "第三季度关键决策",
          content: [],
          notes: "开场说明复盘范围。",
        },
      ],
    },
    template,
  );
  document.generation.sourcePolicy = "provided-only";

  assert.equal(
    studio.runStudioQa(document).issues.some((item) => item.code === "MISSING_SOURCE"),
    false,
  );
});

test("DeckSpec conversion consumes the requested layout regions and consolidates overflow without dropping copy", async () => {
  const studio = await importTypeScriptModule("../lib/studio-core.ts");
  const seedDocument = studio.createStudioDocument(deck, template);
  const customTheme = structuredClone(seedDocument.theme);
  customTheme.layouts.push({
    id: "layout-right-title",
    name: "Right-side title",
    category: "content",
    masterId: customTheme.masters[0].id,
    maxElements: 6,
    regions: [
      {
        id: "right-title",
        name: "Right title",
        role: "title",
        frame: { x: 9, y: 5, width: 3, height: 1 },
        accepts: ["text"],
        required: true,
      },
      {
        id: "left-body",
        name: "Left body",
        role: "body",
        frame: { x: 0.8, y: 0.8, width: 7.4, height: 5.8 },
        accepts: ["text"],
      },
    ],
  });
  const content = Array.from({ length: 12 }, (_, index) => `Point ${index + 1}`);
  const customDeck = {
    ...deck,
    slides: [
      {
        id: "custom-layout-slide",
        type: "content",
        layoutId: "layout-right-title",
        title: "The template controls this title",
        content,
        notes: "Explain the custom composition.",
      },
    ],
  };
  const document = studio.createStudioDocument(customDeck, {
    ...template,
    studioDesignSystem: { theme: customTheme },
  });
  const slide = document.slides[0];
  const title = slide.elements.find((element) => element.binding?.path === "slide.title");
  const renderedCopy = slide.elements
    .filter((element) => element.type === "text")
    .map((element) => element.text)
    .join("\n");

  assert.equal(slide.layoutId, "layout-right-title");
  assert.deepEqual(title.frame, { x: 9, y: 5, width: 3, height: 1 });
  assert.ok(slide.elements.length <= 6, "layout maxElements should constrain object count");
  for (const point of content) assert.match(renderedCopy, new RegExp(`\\b${point}\\b`));
});

test("representative ten-slide generation has no systemic overlap or text-density warnings", async () => {
  const studio = await importTypeScriptModule("../lib/studio-core.ts");
  const representativeDeck = {
    title: "A complete presentation system",
    subtitle: "From direction to delivery",
    author: "Presentation team",
    language: "en",
    slides: [
      { id: "r01", type: "cover", title: "A complete presentation system", subtitle: "From direction to delivery", author: "Presentation team", date: "August 2026", notes: "Open with the decision." },
      { id: "r02", type: "section", title: "Frame the opportunity", subtitle: "Start with the audience and outcome", content: ["Define the decision", "Name the evidence"], notes: "Transition to context." },
      { id: "r03", type: "content", title: "One workflow keeps the story coherent", content: ["Plan the narrative", "Choose a deliberate layout", "Keep every object editable"], notes: "Explain the workflow." },
      { id: "r04", type: "data", title: "Evidence and context occupy distinct regions", content: ["Use verified inputs", "State the implication"], metrics: [{ value: "92", label: "Quality score" }, { value: "6", label: "Native object types" }], chart: { type: "column", categories: ["Plan", "Build", "Review"], series: [{ name: "Readiness", values: [60, 78, 92] }] }, insight: "The visual hierarchy keeps the conclusion visible.", notes: "Discuss the evidence." },
      { id: "r05", type: "quote", title: "A useful principle", quote: "A slide should make one important relationship easier to understand.", quoteAttribution: "Editorial standard", content: [], notes: "Pause after the quote." },
      { id: "r06", type: "content", title: "Options remain easy to compare", columns: [{ title: "Manual", body: "Fragmented" }, { title: "Studio", body: "Coherent" }], content: [], notes: "Compare the choices." },
      { id: "r07", type: "data", title: "A compact scorecard preserves hierarchy", metrics: [{ value: "A", label: "Story" }, { value: "A", label: "Layout" }, { value: "A", label: "Editability" }, { value: "A", label: "QA" }], content: [], notes: "Review each dimension." },
      { id: "r08", type: "section", title: "Move from design to delivery", subtitle: "Validate before export", content: ["Inspect every page"], notes: "Transition to delivery." },
      { id: "r09", type: "content", title: "Quality gates make delivery predictable", body: "The same scene graph drives editing, QA, and export.", content: ["Check boundaries", "Check readability"], notes: "Explain the shared model." },
      { id: "r10", type: "closing", title: "Turn the story into the next move", subtitle: "Agree on one concrete commitment", content: ["Choose the owner", "Confirm the first milestone", "Set the review date"], callToAction: "Start with the next decision", contact: "presentation@example.test", notes: "Close with a direct ask." },
    ],
  };
  const document = studio.createStudioDocument(representativeDeck, template);
  const report = studio.runStudioQa(document);
  const layoutIssues = report.issues.filter((issue) =>
    ["OVERLAP_RISK", "TEXT_TOO_DENSE"].includes(issue.code),
  );
  assert.deepEqual(
    layoutIssues.map((issue) => ({ code: issue.code, slideId: issue.slideId, elementId: issue.elementId })),
    [],
  );

  const dataSlide = document.slides.find((slide) => slide.id === "r04");
  const dataLayout = document.theme.layouts.find((layout) => layout.id === dataSlide.layoutId);
  const bodyRegion = dataLayout.regions.find((region) => region.role === "body");
  const dataRegion = dataLayout.regions.find((region) => region.role === "data");
  const bodyElements = dataSlide.elements.filter((element) => element.role === "body");
  const dataElements = dataSlide.elements.filter((element) => ["chart", "table", "metric"].includes(element.type));
  assert.ok(bodyElements.every((element) => element.frame.x >= bodyRegion.frame.x && element.frame.x + element.frame.width <= bodyRegion.frame.x + bodyRegion.frame.width));
  assert.ok(dataElements.every((element) => element.frame.x >= dataRegion.frame.x && element.frame.x + element.frame.width <= dataRegion.frame.x + dataRegion.frame.width));
});

test("commercial CJK titles reserve their rendered height before tables and quotes", async () => {
  const studio = await importTypeScriptModule("../lib/studio-core.ts");
  const commercialDeck = {
    title: "经营复盘",
    language: "zh-CN",
    slides: [
      {
        id: "long-table-title",
        type: "content",
        title: "增长质量的主要矛盾，已经从规模不足转向效率分化",
        content: [],
        columns: [
          { title: "继续投入", body: "复购会员运营" },
          { title: "重点修复", body: "区域复制效率" },
        ],
      },
      {
        id: "long-quote-title",
        type: "quote",
        title: "下半年不是追求更多动作，而是证明哪些动作值得复制",
        content: [],
        quote: "把每一笔新增投入都变成可验证、可停止、可复制的经营实验。",
        quoteAttribution: "经营复盘结论",
      },
    ],
  };
  const document = studio.createStudioDocument(commercialDeck, {
    ...template,
    style: "blueprint",
  });
  for (const slide of document.slides) {
    const title = slide.elements.find(
      (element) => element.type === "text" && element.role === "slide-title",
    );
    const evidence = slide.elements.find((element) =>
      ["table", "quote"].includes(element.type),
    );
    assert.ok(title && evidence);
    assert.ok(
      evidence.frame.y >= title.frame.y + title.frame.height + 0.13,
      `${evidence.type} must begin below the title's rendered multi-line box`,
    );
  }
});
