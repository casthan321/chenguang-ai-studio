import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { generateRequestSchema } from "../lib/ai-schema.ts";
import { runLocalGenerationPipeline } from "../lib/generation-pipeline.ts";
import {
  buildGenerationSourcePayload,
  GENERATION_SOURCE_CONTEXT_LIMIT,
  GENERATION_SOURCE_NAME_LIMIT,
} from "../lib/generation-source-context.ts";
import { applyStudioOperations, createStudioDocument } from "../lib/studio-core.ts";
import { BUILT_IN_TEMPLATES } from "../lib/templates.ts";
import {
  intakeVisualAssetBytes,
  planVisualAssetPlacements,
} from "../lib/visual-assets.ts";

const imageBytes = readFileSync(new URL("../public/og.png", import.meta.url));

function visualAsset() {
  return intakeVisualAssetBytes(
    {
      id: "visual-generation-team",
      name: "team-launch.png",
      mime: "image/png",
      userDescription:
        "产品发布会议中的跨职能团队合影，适合用于发布准备或团队协作页面",
      usage: "evidence",
      priority: "required",
      scope: { kind: "deck", slideIds: [] },
    },
    imageBytes,
  );
}

test("generation source payload contains image text metadata but never raw image bytes", () => {
  const asset = visualAsset();
  const payload = buildGenerationSourcePayload(
    [
      {
        id: "attachment-brief",
        name: "brief.md",
        kind: "text",
        mediaType: "text/markdown",
        size: 80,
        text: "发布会需要说明团队协作与产品准备状态。data:image/png;base64,AAAA",
        truncated: false,
      },
    ],
    [
      {
        ...asset,
        altText: `${asset.altText} data:image/png;base64,AAAA`,
      },
    ],
  );
  assert.ok(payload.sourceContext);
  assert.match(payload.sourceContext, /team-launch\.png/u);
  assert.match(payload.sourceContext, /跨职能团队合影/u);
  assert.match(payload.sourceContext, /用户图片素材文本清单/u);
  assert.doesNotMatch(payload.sourceContext, /data:image\//iu);
  assert.doesNotMatch(payload.sourceContext, /"dataUrl"/u);
  assert.equal(payload.sourceContext.includes(asset.dataUrl), false);
  assert.ok(payload.sourceContext.length <= GENERATION_SOURCE_CONTEXT_LIMIT);
  assert.ok(payload.sourceNames.length <= GENERATION_SOURCE_NAME_LIMIT);
  assert.equal(payload.sourceNames[0], "team-launch.png");
  assert.doesNotThrow(() =>
    generateRequestSchema.parse({
      topic: "产品发布复盘",
      audience: "管理层",
      pageCount: 6,
      language: "zh",
      provider: "local",
      ...payload,
    }),
  );
});

test("a generated Studio deck applies described images through semantic new-deck placement", () => {
  const asset = visualAsset();
  const sources = buildGenerationSourcePayload([], [asset]);
  const request = generateRequestSchema.parse({
    topic: "产品发布准备复盘",
    audience: "管理层",
    objective: "确认跨职能团队已经做好发布准备",
    desiredOutcome: "批准产品发布",
    pageCount: 6,
    language: "zh",
    provider: "local",
    ...sources,
  });
  const generated = runLocalGenerationPipeline(request);
  const localDeckText = JSON.stringify(generated.deck);
  assert.doesNotMatch(localDeckText, /descriptionStatus|team-launch\.png/u);
  const document = createStudioDocument(
    generated.deck,
    BUILT_IN_TEMPLATES[0],
  );
  const proposal = planVisualAssetPlacements(document, [asset], {
    mode: "new-deck",
    maxAssetsPerSlide: 2,
  });
  const placement = proposal.placements[0];
  assert.equal(placement.status, "ready");
  assert.ok(placement.slideId);
  assert.ok(placement.reasons.length >= 2);
  const applied = applyStudioOperations(document, proposal.operations).document;
  assert.equal(
    applied.assets.some(
      (item) => item.id === asset.id && item.source === asset.dataUrl,
    ),
    true,
  );
  assert.equal(
    applied.slides
      .flatMap((slide) => slide.elements)
      .some(
        (element) => element.type === "image" && element.assetId === asset.id,
      ),
    true,
  );
});

test("the creation journey uses the bounded metadata payload and applies only planned operations", () => {
  const source = readFileSync(
    new URL("../app/components/ChenguangApp.tsx", import.meta.url),
    "utf8",
  );
  assert.match(source, /buildGenerationSourcePayload\([\s\S]*brief\.visualAssets/u);
  assert.match(source, /sourceContext:\s*generationSources\.sourceContext/u);
  assert.match(source, /sourceNames:\s*generationSources\.sourceNames/u);
  assert.match(
    source,
    /enrichDeckWithSourceBackedVisuals\([\s\S]*generationSources\.sourceContext[\s\S]*generationSources\.sourceNames/u,
  );
  assert.match(
    source,
    /planVisualAssetPlacements\([\s\S]*mode:\s*"new-deck"/u,
  );
  assert.match(
    source,
    /applyStudioOperations\([\s\S]*visualProposal\.operations/u,
  );
  assert.match(source, /needs-description/u);
  assert.match(source, /status === "blocked"/u);
});
