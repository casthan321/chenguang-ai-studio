import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { LAYOUT_RECIPES } from "../lib/studio-catalog";
import {
  applyStudioOperations,
  createStudioDocument,
  normalizeStudioDocument,
} from "../lib/studio-core";
import {
  createComponentInstantiationOperations,
  createApplySlideLayoutOperations,
  createFindReplaceOperations,
  createImageAdjustmentOperations,
  createImageAssetInsertion,
  createLayerStepOperations,
  createLayoutRecipeOperations,
  createNudgeOperations,
  createPasteOperations,
  createStudioClipboardPayload,
} from "../lib/studio-editing";
import { BUILT_IN_TEMPLATES } from "../lib/templates";

function fixture() {
  return createStudioDocument(
    {
      title: "Professional editing",
      language: "zh-CN",
      slides: [
        {
          id: "slide-1",
          type: "content",
          title: "旧名称驱动每个细节",
          content: ["旧名称可以被全稿替换", "第二条内容"],
        },
      ],
    },
    BUILT_IN_TEMPLATES[0],
  );
}

function ids(prefix, index) {
  return `${prefix}-${index}-${Math.random().toString(36).slice(2, 8)}`;
}

function bodyBlock(document) {
  return document.slides[0].sections
    .flatMap((section) => section.blocks)
    .find((block) => block.kind === "content");
}

test("uploaded images become both reusable assets and undoable image elements", () => {
  const document = fixture();
  const block = bodyBlock(document);
  const insertion = createImageAssetInsertion(document, block.id, {
    assetId: "asset-upload",
    elementId: "image-upload",
    name: "launch.png",
    source: "data:image/png;base64,AAAA",
    mediaType: "image/png",
    width: 1600,
    height: 900,
    idFactory: ids,
  });
  const result = applyStudioOperations(document, insertion.operations);
  assert.equal(result.document.assets.at(-1).id, "asset-upload");
  const image = result.document.slides[0].elements.find(
    (element) => element.id === "image-upload",
  );
  assert.equal(image.assetId, "asset-upload");
  assert.deepEqual(image.focalPoint, { x: 0.5, y: 0.5 });
  const undone = applyStudioOperations(
    result.document,
    result.inverseOperations,
  ).document;
  assert.equal(
    undone.assets.some((asset) => asset.id === "asset-upload"),
    false,
  );
  assert.equal(
    undone.slides[0].elements.some((element) => element.id === "image-upload"),
    false,
  );
});

test("normalization preserves a real image data URL larger than 300 KB without diverging asset and element sources", () => {
  const document = fixture();
  const block = bodyBlock(document);
  const imageBytes = readFileSync(new URL("../public/og.png", import.meta.url));
  assert.ok(imageBytes.byteLength > 300 * 1024);
  assert.ok(imageBytes.byteLength <= 8 * 1024 * 1024);
  const source = `data:image/png;base64,${imageBytes.toString("base64")}`;
  const insertion = createImageAssetInsertion(document, block.id, {
    assetId: "asset-large-valid",
    elementId: "image-large-valid",
    name: "large-valid.png",
    source,
    mediaType: "image/png",
    idFactory: ids,
  });

  const output = applyStudioOperations(document, insertion.operations).document;
  const asset = output.assets.find((item) => item.id === "asset-large-valid");
  const element = output.slides[0].elements.find(
    (item) => item.id === "image-large-valid",
  );
  assert.equal(asset.source, source);
  assert.equal(element.source, source);
  assert.equal(element.source, asset.source);
});

test("normalization explicitly rejects inline images larger than 8 MiB", () => {
  const document = fixture();
  const oversizedBytes = Buffer.alloc(8 * 1024 * 1024 + 1);
  document.assets.push({
    id: "asset-too-large",
    kind: "image",
    name: "too-large.png",
    source: `data:image/png;base64,${oversizedBytes.toString("base64")}`,
    mediaType: "image/png",
    tags: ["uploaded"],
  });

  assert.throws(
    () => normalizeStudioDocument(document),
    (error) =>
      error?.name === "StudioModelError" &&
      error?.code === "IMAGE_SOURCE_TOO_LARGE" &&
      /8 MiB/u.test(error.message),
  );
});

test("image crop, focal point, fit and alt text are applied atomically", () => {
  let document = fixture();
  const block = bodyBlock(document);
  const insertion = createImageAssetInsertion(document, block.id, {
    assetId: "asset-adjust",
    elementId: "image-adjust",
    name: "portrait.png",
    source: "data:image/png;base64,AAAA",
    mediaType: "image/png",
    idFactory: ids,
  });
  document = applyStudioOperations(document, insertion.operations).document;
  const image = document.slides[0].elements.find(
    (element) => element.id === "image-adjust",
  );
  const operations = createImageAdjustmentOperations(
    image,
    {
      fit: "contain",
      altText: "主讲人在舞台上展示产品",
      crop: { left: 0.1, right: 0.2 },
      focalPoint: { x: 0.72, y: 0.35 },
    },
    ids,
  );
  const adjusted = applyStudioOperations(document, operations).document;
  const output = adjusted.slides[0].elements.find(
    (element) => element.id === "image-adjust",
  );
  assert.equal(output.fit, "contain");
  assert.equal(output.altText, "主讲人在舞台上展示产品");
  assert.deepEqual(output.crop, { left: 0.1, top: 0, right: 0.2, bottom: 0 });
  assert.deepEqual(output.focalPoint, { x: 0.72, y: 0.35 });
  assert.throws(
    () =>
      createImageAdjustmentOperations(
        output,
        { crop: { left: 0.7, right: 0.4 } },
        ids,
      ),
    /至少保留/,
  );
});

test("nudge, layer order, copy and paste stay operation-based", () => {
  let document = fixture();
  const block = bodyBlock(document);
  const first = block.elements[0];
  const second = block.elements[1];
  const beforeX = first.frame.x;
  document = applyStudioOperations(
    document,
    createNudgeOperations(document, [first.id], { x: 0.1, y: -0.1 }, ids),
  ).document;
  assert.equal(
    document.slides[0].elements.find((element) => element.id === first.id).frame
      .x,
    beforeX + 0.1,
  );
  const layerOps = createLayerStepOperations(document, first.id, "front", ids);
  document = applyStudioOperations(document, layerOps).document;
  assert.ok(
    document.slides[0].elements.find((element) => element.id === first.id)
      .zIndex >
      document.slides[0].elements.find((element) => element.id === second.id)
        .zIndex,
  );
  const payload = createStudioClipboardPayload(document, [first.id, second.id]);
  const pasted = createPasteOperations(document, block.id, payload, ids);
  document = applyStudioOperations(document, pasted.operations).document;
  assert.equal(pasted.elementIds.length, 2);
  assert.ok(
    pasted.elementIds.every((id) =>
      document.slides[0].elements.some((element) => element.id === id),
    ),
  );
});

test("find and replace updates supported rich element content without corrupting arrays", () => {
  let document = fixture();
  const block = bodyBlock(document);
  const chart = {
    id: "chart-replace",
    name: "Chart",
    type: "chart",
    frame: { x: 1, y: 4, width: 4, height: 2 },
    rotation: 0,
    zIndex: 70,
    locked: false,
    visible: true,
    opacity: 1,
    chartType: "column",
    categories: ["旧名称 A", "旧名称 B"],
    series: [{ name: "旧名称系列", values: [1, 2] }],
    showLegend: true,
  };
  document = applyStudioOperations(document, [
    {
      id: "insert-chart-replace",
      type: "insert",
      parent: { kind: "block", id: block.id },
      value: chart,
    },
  ]).document;
  const operations = createFindReplaceOperations(
    document,
    "旧名称",
    "新名称",
    false,
    ids,
  );
  assert.ok(operations.length >= 4);
  const output = applyStudioOperations(document, operations).document;
  assert.equal(
    output.slides[0].elements.find((element) => element.role === "slide-title")
      .text,
    "新名称驱动每个细节",
  );
  const outputChart = output.slides[0].elements.find(
    (element) => element.id === chart.id,
  );
  assert.deepEqual(outputChart.categories, ["新名称 A", "新名称 B"]);
  assert.equal(outputChart.series[0].name, "新名称系列");
});

test("theme components instantiate editable clones and layout recipes materialize valid layouts", () => {
  let document = fixture();
  const block = bodyBlock(document);
  const source = block.elements[0];
  const component = {
    id: "component-title-card",
    name: "Title card",
    category: "content",
    tags: ["card"],
    elements: [{ ...structuredClone(source), id: "component-source" }],
    slots: [],
  };
  const instance = createComponentInstantiationOperations(
    document,
    block.id,
    component,
    ids,
  );
  document = applyStudioOperations(document, instance.operations).document;
  const inserted = document.slides[0].elements.find(
    (element) => element.id === instance.elementIds[0],
  );
  assert.equal(inserted.metadata.componentSourceId, component.id);
  assert.notEqual(inserted.id, "component-source");

  const recipe = LAYOUT_RECIPES[0];
  const recipeOps = createLayoutRecipeOperations(
    document,
    document.slides[0].id,
    block.id,
    recipe,
    ids,
  );
  const output = applyStudioOperations(document, recipeOps).document;
  const activeLayout = output.theme.layouts.find(
    (layout) => layout.id === output.slides[0].layoutId,
  );
  assert.ok(activeLayout, "slide layoutId must resolve to a real theme layout");
  for (const role of recipe.constraints.requiredRoles) {
    assert.ok(
      output.slides[0].elements.some(
        (element) =>
          element.metadata?.recipeRole === role ||
          (role === "title" &&
            ["slide-title", "deck-title"].includes(element.role)),
      ),
      `expected required role ${role}`,
    );
  }
});

test("layer changes update only the moving object and can cross a locked sibling", () => {
  let document = fixture();
  const block = bodyBlock(document);
  const ordered = [...block.elements].sort((left, right) => left.zIndex - right.zIndex);
  const moving = ordered[0];
  const lockedSibling = ordered.at(-1);
  lockedSibling.locked = true;
  const lockedZ = lockedSibling.zIndex;

  const operations = createLayerStepOperations(
    document,
    moving.id,
    "front",
    ids,
  );
  assert.equal(operations.length, 1);
  assert.equal(operations[0].target.id, moving.id);
  document = applyStudioOperations(document, operations).document;
  const outputBlock = bodyBlock(document);
  assert.equal(
    outputBlock.elements.find((element) => element.id === lockedSibling.id).zIndex,
    lockedZ,
  );
  assert.ok(
    outputBlock.elements.find((element) => element.id === moving.id).zIndex >
      lockedZ,
  );
});

test("block frame and layout updates visibly transform their child elements", () => {
  let document = fixture();
  const block = bodyBlock(document);
  const beforeBlock = structuredClone(block.frame);
  const beforeFrames = block.elements.map((element) => structuredClone(element.frame));

  document = applyStudioOperations(document, [
    {
      id: "move-block-x",
      type: "update",
      target: { kind: "block", id: block.id },
      path: ["frame", "x"],
      value: beforeBlock.x + 1,
    },
  ]).document;
  let outputBlock = bodyBlock(document);
  outputBlock.elements.forEach((element, index) => {
    assert.equal(element.frame.x, beforeFrames[index].x + 1);
  });

  document = applyStudioOperations(document, [
    {
      id: "layout-block-horizontal",
      type: "update",
      target: { kind: "block", id: block.id },
      path: ["layout"],
      value: "horizontal",
    },
  ]).document;
  outputBlock = bodyBlock(document);
  assert.equal(outputBlock.layout, "horizontal");
  assert.equal(
    new Set(outputBlock.elements.map((element) => element.frame.y)).size,
    1,
  );
  assert.ok(
    outputBlock.elements.every(
      (element) =>
        element.frame.x >= outputBlock.frame.x &&
        element.frame.x + element.frame.width <=
          outputBlock.frame.x + outputBlock.frame.width + 0.001,
    ),
  );
});

test("the slide layout helper maps semantic elements into real regions", () => {
  let document = fixture();
  const slide = document.slides[0];
  document.theme.layouts.push({
    id: "layout-audit-two-region",
    name: "Audit two region",
    category: "content",
    masterId: document.theme.masters[0]?.id,
    regions: [
      {
        id: "layout-audit-title",
        name: "Title",
        role: "title",
        frame: { x: 0.7, y: 0.45, width: 11.9, height: 0.8 },
        accepts: ["text", "shape"],
        required: true,
      },
      {
        id: "layout-audit-body",
        name: "Body",
        role: "body",
        frame: { x: 1.1, y: 1.8, width: 11.1, height: 4.8 },
        accepts: [
          "text",
          "shape",
          "image",
          "icon",
          "chart",
          "table",
          "timeline",
          "metric",
          "quote",
        ],
      },
    ],
  });
  const operations = createApplySlideLayoutOperations(
    document,
    slide.id,
    "layout-audit-two-region",
    ids,
  );
  document = applyStudioOperations(document, operations).document;
  const outputSlide = document.slides[0];
  const title = outputSlide.elements.find(
    (element) =>
      element.role === "slide-title" || element.role === "deck-title",
  );
  assert.equal(outputSlide.layoutId, "layout-audit-two-region");
  assert.ok(title);
  assert.ok(title.frame.x >= 0.7 && title.frame.y >= 0.45);
  assert.ok(title.frame.x + title.frame.width <= 12.6 + 0.001);
  assert.ok(title.frame.y + title.frame.height <= 1.25 + 0.001);
  assert.ok(
    outputSlide.elements.some(
      (element) =>
        element.id !== title.id && element.frame.y >= 1.8,
    ),
  );
});
