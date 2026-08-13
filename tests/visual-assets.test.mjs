import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import JSZip from "jszip";

import { applyStudioOperations, createStudioDocument } from "../lib/studio-core.ts";
import { exportStudioPptxBlob } from "../lib/studio-presentation.ts";
import { BUILT_IN_TEMPLATES } from "../lib/templates.ts";
import {
  intakeVisualAssetBytes,
  intakeVisualAssetDataUrl,
  planVisualAssetPlacements,
  VISUAL_ASSET_MAX_BYTES,
} from "../lib/visual-assets.ts";

const imageBytes = readFileSync(new URL("../public/og.png", import.meta.url));
const imageDataUrl = `data:image/png;base64,${imageBytes.toString("base64")}`;

function fixture() {
  return createStudioDocument(
    {
      title: "AI 产品季度复盘",
      language: "zh-CN",
      slides: [
        {
          id: "slide-cover",
          type: "cover",
          title: "AI 产品季度复盘",
          subtitle: "从经营数据到下一步行动",
          visualHint: "抽象科技背景，不使用团队照片",
        },
        {
          id: "slide-growth",
          type: "data",
          title: "企业客户推动季度营收增长",
          content: ["企业客户收入同比增长 36%", "续费率保持稳定"],
          visualHint: "产品数据看板截图或营收趋势证据",
        },
        {
          id: "slide-team",
          type: "content",
          title: "跨职能团队已经完成产品发布准备",
          content: ["产品、设计与销售共同评审", "发布会进入最后彩排"],
          visualHint: "产品发布会议中的团队合影",
        },
      ],
    },
    BUILT_IN_TEMPLATES[0],
  );
}

function describedAsset(overrides = {}) {
  return intakeVisualAssetBytes(
    {
      id: overrides.id ?? "visual-team-photo",
      name: "team-launch.png",
      mime: "image/png",
      userDescription:
        overrides.userDescription ??
        "产品发布会议中的跨职能团队合影，产品、设计与销售成员同框",
      usage: overrides.usage ?? "evidence",
      priority: "required",
      scope: overrides.scope ?? { kind: "deck", slideIds: [] },
    },
    imageBytes,
  );
}

test("real PNG intake preserves the complete data URL and dimensions", () => {
  const asset = intakeVisualAssetDataUrl(
    {
      id: "visual-real-og",
      name: "og.png",
      mime: "image/png",
      userDescription: "晨光 AI 的产品品牌封面图",
      usage: "hero",
    },
    imageDataUrl,
  );
  assert.equal(asset.dataUrl, imageDataUrl);
  assert.equal(asset.byteLength, imageBytes.byteLength);
  assert.ok(asset.width > 0);
  assert.ok(asset.height > 0);
  assert.equal(asset.descriptionStatus, "described");
  assert.equal(asset.altText, "晨光 AI 的产品品牌封面图");
});

test("user descriptions deterministically match the intended slide", () => {
  const document = fixture();
  const asset = describedAsset();
  const proposal = planVisualAssetPlacements(document, [asset], {
    mode: "new-deck",
  });
  const placement = proposal.placements[0];
  assert.equal(placement.status, "ready");
  assert.equal(placement.slideId, "slide-team");
  assert.ok(placement.reasons.some((reason) => /视觉意图|标题|正文/u.test(reason)));
  assert.ok(proposal.operations.length >= 2);
});

test("supporting screenshots prefer an editable content page over the cover", () => {
  const document = fixture();
  const asset = describedAsset({
    id: "visual-product-screen",
    usage: "supporting",
    userDescription:
      "AI 产品的软件主界面截图，展示团队在产品发布前完成的产品与设计评审",
  });
  const proposal = planVisualAssetPlacements(document, [asset], {
    mode: "new-deck",
  });
  assert.equal(proposal.placements[0].status, "ready");
  assert.notEqual(proposal.placements[0].slideId, "slide-cover");
  assert.equal(proposal.placements[0].slideId, "slide-team");
});

test("an unexplained image remains a visible boundary instead of a vision claim", () => {
  const asset = intakeVisualAssetBytes(
    {
      id: "visual-unexplained",
      name: "unknown.png",
      mime: "image/png",
      descriptionStatus: "explicitly-undescribed",
    },
    imageBytes,
  );
  const proposal = planVisualAssetPlacements(fixture(), [asset]);
  assert.equal(proposal.placements[0].status, "needs-description");
  assert.match(proposal.placements[0].reasons[0], /不会猜测/u);
  assert.equal(proposal.operations.length, 0);
});

test("locked slides are not crossed and yield no partial operation", () => {
  const document = fixture();
  for (const slide of document.slides)
    for (const section of slide.sections) section.locked = true;
  const proposal = planVisualAssetPlacements(document, [describedAsset()]);
  assert.equal(proposal.placements[0].status, "blocked");
  assert.equal(proposal.operations.length, 0);
  assert.match(proposal.placements[0].risks[0], /锁定/u);
});

test("duplicate, per-image and total capacity checks fail with explicit codes", () => {
  const first = describedAsset();
  assert.throws(
    () =>
      intakeVisualAssetBytes(
        {
          id: "visual-duplicate",
          name: "same.png",
          mime: "image/png",
          userDescription: "同一张图片",
        },
        imageBytes,
        [first],
      ),
    (error) => error?.code === "DUPLICATE_VISUAL_ASSET",
  );
  assert.throws(
    () =>
      intakeVisualAssetBytes(
        { id: "visual-too-large", name: "large.png", mime: "image/png" },
        new Uint8Array(VISUAL_ASSET_MAX_BYTES + 1),
      ),
    (error) => error?.code === "IMAGE_TOO_LARGE",
  );
  assert.throws(
    () =>
      intakeVisualAssetBytes(
        { id: "visual-total", name: "second.png", mime: "image/png" },
        Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        [first],
        { maxTotalBytes: first.byteLength + 7 },
      ),
    (error) => error?.code === "VISUAL_ASSET_TOTAL_TOO_LARGE",
  );
});

test("confirmed placement is undoable and the exact uploaded PNG survives PPTX export", async () => {
  const document = fixture();
  const asset = describedAsset({
    id: "visual-export-photo",
    scope: { kind: "slides", slideIds: ["slide-team"] },
  });
  const proposal = planVisualAssetPlacements(document, [asset], {
    mode: "new-deck",
  });
  assert.ok(proposal.operations.length);
  const applied = applyStudioOperations(document, proposal.operations);
  const stored = applied.document.assets.find((item) => item.id === asset.id);
  assert.equal(stored.source, imageDataUrl);
  const image = applied.document.slides
    .flatMap((slide) => slide.elements)
    .find((element) => element.type === "image" && element.assetId === asset.id);
  assert.equal(image.source, imageDataUrl);
  assert.equal(image.metadata.userDescription, asset.userDescription);

  const undone = applyStudioOperations(
    applied.document,
    applied.inverseOperations,
  ).document;
  assert.equal(undone.assets.some((item) => item.id === asset.id), false);
  assert.equal(
    undone.slides
      .flatMap((slide) => slide.elements)
      .some((element) => element.type === "image" && element.assetId === asset.id),
    false,
  );

  const blob = await exportStudioPptxBlob(applied.document);
  const zip = await JSZip.loadAsync(new Uint8Array(await blob.arrayBuffer()), {
    checkCRC32: true,
  });
  const media = Object.keys(zip.files).filter(
    (name) => /^ppt\/media\//u.test(name) && !zip.files[name].dir,
  );
  assert.ok(media.length >= 1);
  assert.ok(
    media.some(
      (name) => zip.files[name]._data?.uncompressedSize === imageBytes.byteLength,
    ),
    "The exact-size uploaded PNG should remain embedded in the package.",
  );
  const exactPath = media.find(
    (name) => zip.files[name]._data?.uncompressedSize === imageBytes.byteLength,
  );
  const exported = await zip.files[exactPath].async("uint8array");
  assert.deepEqual(
    [...exported.subarray(0, 32)],
    [...imageBytes.subarray(0, 32)],
  );
});
