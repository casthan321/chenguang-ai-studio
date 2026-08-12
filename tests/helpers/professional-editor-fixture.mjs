import { generateRequestSchema } from "../../lib/ai-schema.ts";
import {
  GENERATION_STAGE_IDS,
  runLocalGenerationPipeline,
} from "../../lib/generation-pipeline.ts";
import {
  applyStudioOperations,
  createStudioDocument,
} from "../../lib/studio-core.ts";
import {
  createApplySlideLayoutOperations,
  createImageAssetInsertion,
} from "../../lib/studio-editing.ts";
import {
  applyStudioTextRangeStyle,
  createStudioGroupOperations,
  resizeStudioBounds,
  rotateStudioFrames,
  scaleStudioFrames,
  snapStudioBounds,
  studioSelectionBounds,
  translateStudioFrames,
} from "../../lib/studio-interactions.ts";
import { BUILT_IN_TEMPLATES } from "../../lib/templates.ts";

export const ACCEPTANCE_IMAGE_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

const RICH_TEXT = "Reviewable changes preserve meaning and visual hierarchy.";

function baseElement(id, name, type, frame, zIndex) {
  return {
    id,
    name,
    type,
    frame,
    rotation: 0,
    zIndex,
    locked: false,
    visible: true,
    opacity: 1,
  };
}
function textStyle(fontSize, color = "172033") {
  return {
    fontFamily: "Aptos",
    fontSize,
    color,
    align: "left",
    verticalAlign: "top",
    lineHeight: 1.18,
    paragraphSpacing: 4,
    list: "none",
    columns: 1,
    overflow: "shrink",
  };
}

function findSlide(document, slideId) {
  const slide = document.slides.find((candidate) => candidate.id === slideId);
  if (!slide) throw new Error(`Acceptance slide ${slideId} was not found.`);
  return slide;
}

function findElement(document, slideId, elementId) {
  const element = findSlide(document, slideId).elements.find(
    (candidate) => candidate.id === elementId,
  );
  if (!element)
    throw new Error(`Acceptance element ${elementId} was not found.`);
  return element;
}

function apply(document, operations) {
  return applyStudioOperations(document, operations).document;
}

/**
 * Builds one deterministic, fully editable acceptance document exclusively
 * through production-facing generation and Studio operation APIs.
 */
export function buildProfessionalEditorAcceptanceFixture() {
  const request = generateRequestSchema.parse({
    topic: "AI-native presentation review",
    audience: "Product review board",
    pageCount: 6,
    language: "en",
    provider: "local",
    profileId: "professional",
    scenario: "Product readiness review",
    objective: "Approve the editor for controlled daily use",
    desiredOutcome: "Confirm that every exported object remains reviewable",
    includeSpeakerNotes: true,
    sourcePolicy: "provided-only",
    qaThreshold: 90,
  });
  const generated = runLocalGenerationPipeline(request);
  let document = createStudioDocument(generated.deck, BUILT_IN_TEMPLATES[0]);

  let sequence = 0;
  const idFactory = (prefix) => `acceptance-${prefix}-${++sequence}`;
  const targetSlide = document.slides.find((slide) => slide.type === "content");
  if (!targetSlide) throw new Error("The generated deck has no content slide.");
  const targetSection = targetSlide.sections[0];
  const targetBlock =
    targetSection.blocks.find((block) => block.kind === "content") ??
    targetSection.blocks.at(-1);
  if (!targetBlock) throw new Error("The acceptance slide has no editable block.");

  const removableBodyIds = targetSlide.elements
    .filter((element) => element.role === "body")
    .map((element) => element.id);
  document = apply(
    document,
    removableBodyIds.map((id) => ({
      id: idFactory("remove-body"),
      type: "remove",
      actor: "user",
      label: "Prepare acceptance composition",
      target: { kind: "element", id },
    })),
  );

  const richText = {
    ...baseElement(
      "acceptance-rich-text",
      "Acceptance narrative",
      "text",
      { x: 0.8, y: 1.45, width: 3.1, height: 1.65 },
      40,
    ),
    role: "body",
    text: RICH_TEXT,
    textStyle: textStyle(18),
  };
  const chart = {
    ...baseElement(
      "acceptance-chart",
      "Readiness chart",
      "chart",
      { x: 4.25, y: 1.45, width: 4, height: 4.25 },
      50,
    ),
    altText: "Readiness rises from plan through review in supplied test data.",
    chartType: "column",
    categories: ["Plan", "Build", "Review"],
    series: [{ name: "Readiness", values: [31, 68, 94], color: "655CEB" }],
    showLegend: false,
    showLabels: true,
    valueSuffix: "%",
  };
  const table = {
    ...baseElement(
      "acceptance-table",
      "Review owners table",
      "table",
      { x: 8.55, y: 1.45, width: 4, height: 4.25 },
      60,
    ),
    columns: [
      { key: "stage", label: "Stage", width: 1.35 },
      { key: "owner", label: "Owner", width: 1.2 },
      { key: "status", label: "Status", width: 1.35 },
    ],
    rows: [
      {
        stage: { value: "Plan", style: { bold: true } },
        owner: { value: "Product" },
        status: { value: "Done", style: { color: "167A5B" } },
      },
      {
        stage: { value: "Build", style: { bold: true } },
        owner: { value: "Engineering" },
        status: { value: "Done", style: { color: "167A5B" } },
      },
      {
        stage: { value: "Review", style: { bold: true } },
        owner: { value: "QA" },
        status: { value: "Ready", style: { color: "655CEB" } },
      },
    ],
    headerVisible: true,
    striped: true,
  };

  document = apply(document, [
    {
      id: idFactory("insert-rich-text"),
      type: "insert",
      actor: "user",
      label: "Insert editable rich text",
      parent: { kind: "block", id: targetBlock.id },
      value: richText,
    },
    {
      id: idFactory("insert-chart"),
      type: "insert",
      actor: "user",
      label: "Insert native chart",
      parent: { kind: "block", id: targetBlock.id },
      value: chart,
    },
    {
      id: idFactory("insert-table"),
      type: "insert",
      actor: "user",
      label: "Insert native table",
      parent: { kind: "block", id: targetBlock.id },
      value: table,
    },
  ]);

  const imageInsertion = createImageAssetInsertion(document, targetBlock.id, {
    assetId: "acceptance-image-asset",
    elementId: "acceptance-image",
    name: "Embedded acceptance image",
    source: ACCEPTANCE_IMAGE_DATA_URL,
    mediaType: "image/png",
    width: 1,
    height: 1,
    frame: { x: 0.8, y: 3.45, width: 3.1, height: 2.25 },
    altText: "A locally embedded one-pixel acceptance fixture.",
    idFactory,
  });
  document = apply(document, imageInsertion.operations);

  const acceptanceLayout = {
    id: "layout-professional-acceptance",
    name: "Narrative, media, chart and table",
    category: "acceptance",
    masterId: targetSlide.masterId,
    regions: [
      {
        id: "acceptance-region-title",
        name: "Conclusion title",
        role: "title",
        frame: { x: 0.75, y: 0.45, width: 11.8, height: 0.75 },
        accepts: ["text"],
        required: true,
      },
      {
        id: "acceptance-region-body",
        name: "Narrative",
        role: "body",
        frame: { x: 0.8, y: 1.45, width: 3.1, height: 1.65 },
        accepts: ["text"],
        required: true,
      },
      {
        id: "acceptance-region-media",
        name: "Evidence image",
        role: "media",
        frame: { x: 0.8, y: 3.45, width: 3.1, height: 2.25 },
        accepts: ["image"],
        required: true,
      },
      {
        id: "acceptance-region-chart",
        name: "Evidence chart",
        role: "data",
        frame: { x: 4.25, y: 1.45, width: 4, height: 4.25 },
        accepts: ["chart"],
        required: true,
      },
      {
        id: "acceptance-region-table",
        name: "Evidence table",
        role: "data",
        frame: { x: 8.55, y: 1.45, width: 4, height: 4.25 },
        accepts: ["table"],
        required: true,
      },
    ],
    minElements: 5,
    maxElements: 12,
  };
  document = apply(document, [
    {
      id: idFactory("register-layout"),
      type: "update",
      actor: "user",
      label: "Register acceptance layout",
      target: { kind: "theme", id: document.theme.id },
      path: ["layouts"],
      value: [...document.theme.layouts, acceptanceLayout],
    },
  ]);
  document = apply(
    document,
    createApplySlideLayoutOperations(
      document,
      targetSlide.id,
      acceptanceLayout.id,
      idFactory,
    ),
  );

  let runs = applyStudioTextRangeStyle(
    RICH_TEXT,
    undefined,
    0,
    "Reviewable".length,
    { bold: true, color: document.theme.colors.primary },
  );
  const emphasisStart = RICH_TEXT.indexOf("visual hierarchy");
  runs = applyStudioTextRangeStyle(
    RICH_TEXT,
    runs,
    emphasisStart,
    emphasisStart + "visual hierarchy".length,
    { italic: true, underline: true },
  );
  document = apply(document, [
    {
      id: idFactory("style-text-runs"),
      type: "update",
      actor: "user",
      label: "Apply character-level emphasis",
      target: { kind: "element", id: richText.id },
      path: ["runs"],
      value: runs,
    },
    {
      id: idFactory("source-notes"),
      type: "update",
      actor: "user",
      label: "Document supplied test evidence",
      target: { kind: "slide", id: targetSlide.id },
      path: ["notes"],
      value:
        "Explain the review sequence and the editable evidence objects.\n\n[Sources]\n- Supplied acceptance fixture; all values are synthetic test data.",
    },
  ]);

  const groupedShapeIds = ["acceptance-shape-a", "acceptance-shape-b"];
  const groupedShapes = [
    {
      ...baseElement(
        groupedShapeIds[0],
        "Grouped checkpoint one",
        "shape",
        { x: 4.45, y: 6.05, width: 1.55, height: 0.58 },
        80,
      ),
      shape: "rounded-rectangle",
      text: "Scope",
      textStyle: {
        ...textStyle(16, "FFFFFF"),
        bold: true,
        align: "center",
        verticalAlign: "middle",
      },
      style: {
        fill: { type: "solid", color: "655CEB", opacity: 1 },
        stroke: { color: "4238C7", width: 1, opacity: 1, dash: "solid" },
        cornerRadius: 0.12,
      },
    },
    {
      ...baseElement(
        groupedShapeIds[1],
        "Grouped checkpoint two",
        "shape",
        { x: 6.55, y: 6.05, width: 1.55, height: 0.58 },
        90,
      ),
      shape: "rounded-rectangle",
      text: "Review",
      textStyle: {
        ...textStyle(16, "FFFFFF"),
        bold: true,
        align: "center",
        verticalAlign: "middle",
      },
      style: {
        fill: { type: "solid", color: "167A5B", opacity: 1 },
        stroke: { color: "0E5D43", width: 1, opacity: 1, dash: "solid" },
        cornerRadius: 0.12,
      },
    },
  ];
  document = apply(
    document,
    groupedShapes.map((element) => ({
      id: idFactory("insert-group-shape"),
      type: "insert",
      actor: "user",
      label: "Insert grouped checkpoint",
      parent: { kind: "block", id: targetBlock.id },
      value: element,
    })),
  );
  document = apply(
    document,
    createStudioGroupOperations(
      document,
      targetSlide.id,
      groupedShapeIds,
      "acceptance-group",
      idFactory,
    ),
  );

  const initialFrames = Object.fromEntries(
    groupedShapeIds.map((id) => [
      id,
      structuredClone(findElement(document, targetSlide.id, id).frame),
    ]),
  );
  const initialBounds = studioSelectionBounds(
    Object.values(initialFrames).map((frame) => ({ frame })),
  );
  if (!initialBounds) throw new Error("The grouped selection has no bounds.");
  const translated = translateStudioFrames(
    initialFrames,
    { x: 0.35, y: -0.08 },
    document.canvas,
  );
  const translatedBounds = studioSelectionBounds(
    Object.values(translated).map((frame) => ({ frame })),
  );
  if (!translatedBounds)
    throw new Error("The translated selection has no bounds.");
  const resizedBounds = resizeStudioBounds(
    translatedBounds,
    "se",
    { x: 0.4, y: 0.1 },
    { minWidth: 0.2, minHeight: 0.2 },
  );
  const scaled = scaleStudioFrames(translated, translatedBounds, resizedBounds);
  const rotated = rotateStudioFrames(scaled, resizedBounds, 8);
  const rotatedBounds = studioSelectionBounds(
    Object.values(rotated).map((frame) => ({ frame })),
  );
  if (!rotatedBounds) throw new Error("The rotated selection has no bounds.");
  const snap = snapStudioBounds(rotatedBounds, [], document.canvas, 0.18);
  const finalFrames = translateStudioFrames(rotated, snap.delta, document.canvas);
  document = apply(
    document,
    groupedShapeIds.flatMap((id, index) => [
      {
        id: idFactory("commit-group-frame"),
        type: "update",
        actor: "user",
        label: "Commit grouped geometry",
        target: { kind: "element", id },
        path: ["frame"],
        value: finalFrames[id],
      },
      {
        id: idFactory("commit-group-rotation"),
        type: "update",
        actor: "user",
        label: "Commit grouped rotation",
        target: { kind: "element", id },
        path: ["rotation"],
        value: 8 + index * 2,
      },
    ]),
  );

  const storySections = [
    {
      id: "story-decision",
      name: "Decision framing",
      objective: "Establish the decision and acceptance criteria.",
      slideIds: document.slides.slice(0, 3).map((slide) => slide.id),
    },
    {
      id: "story-proof",
      name: "Evidence and next action",
      objective: "Review editable evidence and close with an action.",
      slideIds: document.slides.slice(3).map((slide) => slide.id),
    },
  ];
  document = apply(document, [
    {
      id: idFactory("restructure-story"),
      type: "update",
      actor: "user",
      label: "Restructure the story",
      target: { kind: "document", id: document.id },
      path: ["storySections"],
      value: storySections,
    },
  ]);

  return {
    document,
    generated,
    targetSlideId: targetSlide.id,
    targetBlockId: targetBlock.id,
    richTextId: richText.id,
    chartId: chart.id,
    tableId: table.id,
    imageId: imageInsertion.element.id,
    groupedShapeIds,
    acceptanceLayout,
    initialFrames,
    finalFrames,
    snap,
    expectedStageIds: [...GENERATION_STAGE_IDS],
  };
}
