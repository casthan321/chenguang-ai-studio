import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  applyStudioOperations,
  createStudioDocument,
} from "../lib/studio-core.ts";
import {
  coreOperationsForVisualPlacementReview,
  createStudioChatVisualPlacementReview,
} from "../lib/studio-chat-visual-assets.ts";
import { summarizeSourceAttachments } from "../lib/source-attachments.ts";
import { BUILT_IN_TEMPLATES } from "../lib/templates.ts";
import {
  intakeVisualAssetBytes,
  isVisualAssetPlacementInstruction,
} from "../lib/visual-assets.ts";

const imageBytes = readFileSync(new URL("../public/og.png", import.meta.url));

function fixture() {
  const document = createStudioDocument(
    {
      title: "附件图片 AI 编辑",
      language: "zh-CN",
      slides: [
        {
          id: "slide-current",
          type: "content",
          title: "产品体验已具备规模化基础",
          content: ["核心工作流已经打通", "下一步扩大团队试用"],
          visualHint: "产品界面截图作为右侧证据图",
        },
        {
          id: "slide-other",
          type: "content",
          title: "下一步行动",
          content: ["扩大试点"],
        },
      ],
    },
    BUILT_IN_TEMPLATES[0],
  );
  const brief = intakeVisualAssetBytes(
    {
      id: "asset-chat-product",
      name: "product.png",
      mime: "image/png",
      userDescription: "蓝色桌面端产品界面截图，展示核心工作流",
      usage: "evidence",
      priority: "required",
    },
    imageBytes,
  );
  document.assets.push({
    id: brief.id,
    kind: "image",
    name: brief.name,
    source: brief.dataUrl,
    mediaType: brief.mime,
    width: brief.width,
    height: brief.height,
    checksum: brief.checksum,
    tags: ["uploaded", "ai-source"],
  });
  return { document, brief };
}

function attachment(brief, overrides = {}) {
  return {
    assetId: brief.id,
    description: brief.userDescription,
    kind: "image",
    name: brief.name,
    priority: "high",
    use: "本页右侧主证据图",
    ...overrides,
  };
}

function slideImages(slide) {
  return slide.sections.flatMap((section) =>
    section.blocks.flatMap((block) =>
      block.elements.filter((element) => element.type === "image"),
    ),
  );
}

test("chat image command creates a text-only review proposal and applies only after confirmation", () => {
  const { document, brief } = fixture();
  const before = structuredClone(document);
  const result = createStudioChatVisualPlacementReview(
    document,
    [attachment(brief)],
    "slide-current",
    "把附件图片放本页右侧",
  );
  assert.equal(result.ok, true);
  assert.equal(result.review.proposal.requiresConfirmation, true);
  assert.equal(result.review.proposal.operations.length, 1);
  assert.doesNotMatch(JSON.stringify(result.review.proposal), /data:image\//iu);
  assert.deepEqual(document, before, "planning must not silently mutate the deck");

  const selected = new Set(
    result.review.proposal.operations.map((operation) => operation.id),
  );
  const localOperations = coreOperationsForVisualPlacementReview(
    result.review.coreOperationsByReviewId,
    selected,
  );
  assert.ok(localOperations.length >= 1);
  assert.match(JSON.stringify(localOperations), /data:image\/png;base64,/u);

  const applied = applyStudioOperations(document, localOperations);
  const current = applied.document.slides.find(
    (slide) => slide.id === "slide-current",
  );
  const other = applied.document.slides.find((slide) => slide.id === "slide-other");
  const placed = slideImages(current).find(
    (element) => element.assetId === brief.id,
  );
  assert.ok(placed);
  assert.ok(
    placed.frame.x + placed.frame.width / 2 > document.canvas.width / 2,
    "the explicit right-side preference must be reflected by the placed frame",
  );
  assert.equal(
    slideImages(other).some((element) => element.assetId === brief.id),
    false,
    "the command must remain scoped to the current slide",
  );

  const undone = applyStudioOperations(
    applied.document,
    applied.inverseOperations,
  ).document;
  assert.equal(
    slideImages(undone.slides.find((slide) => slide.id === "slide-current")).some(
      (element) => element.assetId === brief.id,
    ),
    false,
    "the confirmed placement transaction must be undoable",
  );
  assert.ok(
    undone.assets.some((asset) => asset.id === brief.id),
    "undoing placement keeps the previously registered source asset",
  );
});

test("missing descriptions and locked slide structure fail visibly without partial operations", () => {
  const { document, brief } = fixture();
  const missing = createStudioChatVisualPlacementReview(
    document,
    [attachment(brief, { description: "" })],
    "slide-current",
    "把附件图片放本页右侧",
  );
  assert.equal(missing.ok, false);
  assert.equal(missing.code, "MISSING_DESCRIPTION");
  assert.match(missing.message, /不会假装识别图片/u);

  const slide = document.slides.find((item) => item.id === "slide-current");
  for (const section of slide.sections) section.locked = true;
  const locked = createStudioChatVisualPlacementReview(
    document,
    [attachment(brief)],
    "slide-current",
    "把附件图片放本页右侧",
  );
  assert.equal(locked.ok, false);
  assert.equal(locked.code, "NO_SAFE_PLACEMENT");
  assert.equal(locked.placementProposal.operations.length, 0);
  assert.match(locked.message, /锁定|安全/u);
});

test("attachment context strips inline image bytes but retains the user's factual description", () => {
  const { brief } = fixture();
  const rawDataUrl = brief.dataUrl;
  const context = summarizeSourceAttachments([
    {
      ...attachment(brief),
      id: "attachment-image",
      mediaType: "image/png",
      size: imageBytes.byteLength,
      text: `本地图片 ${rawDataUrl}`,
      truncated: false,
      description: `产品截图 ${rawDataUrl}`,
    },
  ]);
  assert.match(context, /产品截图/u);
  assert.match(context, /图片原始数据已在本地保留/u);
  assert.doesNotMatch(context, /data:image\//iu);
  assert.doesNotMatch(context, new RegExp(brief.dataUrl.slice(0, 80), "u"));
});

test("StudioEditor routes visual placement to local review operations", () => {
  const source = readFileSync(
    new URL("../app/components/StudioEditor.tsx", import.meta.url),
    "utf8",
  );
  assert.match(
    source,
    /isVisualAssetPlacementInstruction\(taskInstruction, hasImageAttachment\)/u,
  );
  assert.match(source, /createStudioChatVisualPlacementReview/u);
  assert.match(source, /directOperationsByReviewId/u);
  assert.match(source, /coreOperationsForVisualPlacementReview/u);
  assert.match(source, /applyStudioOperations\(document, directOperations\)/u);
});

test("attached-image follow-ups may omit the image noun without hijacking other targets", () => {
  for (const instruction of [
    "放到当前页右侧",
    "把它放右边",
    "用在封面",
    "设为背景",
  ]) {
    assert.equal(
      isVisualAssetPlacementInstruction(instruction, true),
      true,
      instruction,
    );
    assert.equal(
      isVisualAssetPlacementInstruction(instruction, false),
      false,
      `without an image attachment: ${instruction}`,
    );
  }
  assert.equal(
    isVisualAssetPlacementInstruction("把标题放右边", true),
    false,
  );
  assert.equal(
    isVisualAssetPlacementInstruction("把图表用在封面", true),
    false,
  );
  assert.equal(
    isVisualAssetPlacementInstruction("把附件图片放本页右侧", true),
    true,
  );
});
