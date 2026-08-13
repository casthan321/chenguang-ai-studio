import {
  studioProposalSchema,
  type StudioProposal,
} from "./ai-director";
import type { SourceAttachment } from "./source-attachments";
import type {
  StudioDocument,
  StudioOperation as CoreStudioOperation,
} from "./studio-types";
import {
  inferVisualAssetPlacementPreference,
  planVisualAssetPlacements,
  visualAssetBriefFromStudioAsset,
  type VisualAssetPlacementProposal,
} from "./visual-assets";

export type StudioChatVisualAttachment = Pick<
  SourceAttachment,
  | "assetId"
  | "description"
  | "kind"
  | "name"
  | "priority"
  | "use"
>;

export interface StudioChatVisualPlacementReview {
  proposal: StudioProposal;
  /**
   * Trusted local editor operations. These may contain the inline image source,
   * so they must never be serialized into the provider request or chat history.
   */
  coreOperationsByReviewId: Record<string, CoreStudioOperation[]>;
  warnings: string[];
  placementProposal: VisualAssetPlacementProposal;
}

export type StudioChatVisualPlacementResult =
  | { ok: true; review: StudioChatVisualPlacementReview }
  | {
      ok: false;
      code:
        | "NO_IMAGE_ATTACHMENT"
        | "MISSING_DESCRIPTION"
        | "MISSING_LOCAL_ASSET"
        | "NO_SAFE_PLACEMENT";
      message: string;
      warnings: string[];
      placementProposal?: VisualAssetPlacementProposal;
    };

function short(value: string, max: number): string {
  const normalized = [...value]
    .map((character) => {
      const codePoint = character.codePointAt(0) ?? 0;
      return codePoint < 32 || codePoint === 127 ? " " : character;
    })
    .join("")
    .trim();
  return normalized.length <= max
    ? normalized
    : `${normalized.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}

function stableToken(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function preferenceLabel(
  preference: ReturnType<typeof inferVisualAssetPlacementPreference>,
): string {
  switch (preference) {
    case "left":
      return "左侧";
    case "right":
      return "右侧";
    case "top":
      return "上方";
    case "bottom":
      return "下方";
    case "background":
      return "背景层";
    case "auto":
      return "最合适的媒体区域";
  }
}

function placementWarning(
  placement: VisualAssetPlacementProposal["placements"][number],
): string | undefined {
  if (placement.status === "ready") return undefined;
  if (placement.status === "already-placed")
    return `「${placement.assetName}」已经在${placement.slideName ?? "稿件"}中，未重复插入。`;
  const detail = [...placement.reasons, ...placement.risks].find(Boolean);
  return `「${placement.assetName}」未放置：${detail ?? "没有安全位置"}`;
}

/**
 * Turns image chat attachments into a text-only review proposal plus a private
 * local operation map. The returned `proposal` is safe to render/persist; only
 * `coreOperationsByReviewId` carries image bytes and must stay inside the editor.
 */
export function createStudioChatVisualPlacementReview(
  document: StudioDocument,
  attachments: readonly StudioChatVisualAttachment[],
  targetSlideId: string,
  instruction: string,
): StudioChatVisualPlacementResult {
  const imageAttachments = attachments.filter(
    (attachment) => attachment.kind === "image",
  );
  if (!imageAttachments.length)
    return {
      ok: false,
      code: "NO_IMAGE_ATTACHMENT",
      message: "请先在 AI 对话中上传一张图片。",
      warnings: [],
    };

  const undescribed = imageAttachments.filter(
    (attachment) => !attachment.description?.trim(),
  );
  if (undescribed.length)
    return {
      ok: false,
      code: "MISSING_DESCRIPTION",
      message: `请先说明${undescribed.map((item) => `「${item.name}」`).join("、")}是什么；系统不会假装识别图片。`,
      warnings: [],
    };

  const missingAssets: string[] = [];
  const invalidAssets: string[] = [];
  const briefs = imageAttachments.flatMap((attachment) => {
    const asset = attachment.assetId
      ? document.assets.find((item) => item.id === attachment.assetId)
      : undefined;
    if (!asset) {
      missingAssets.push(attachment.name);
      return [];
    }
    try {
      return [
        visualAssetBriefFromStudioAsset(asset, {
          description: attachment.description ?? "",
          use: `${attachment.use ?? ""} ${instruction}`.trim(),
          priority: attachment.priority,
          targetSlideIds: [targetSlideId],
        }),
      ];
    } catch (error) {
      invalidAssets.push(
        `${attachment.name}：${error instanceof Error ? error.message : "图片素材无效"}`,
      );
      return [];
    }
  });
  if (!briefs.length)
    return {
      ok: false,
      code: "MISSING_LOCAL_ASSET",
      message: missingAssets.length
        ? `图片${missingAssets.map((name) => `「${name}」`).join("、")}尚未保存到项目素材，请重新上传。`
        : invalidAssets[0] ?? "图片素材无效，请重新上传。",
      warnings: invalidAssets,
    };

  const preference = inferVisualAssetPlacementPreference(instruction);
  const placementProposal = planVisualAssetPlacements(document, briefs, {
    mode: "edit",
    targetSlideIds: [targetSlideId],
    maxAssetsPerSlide: Math.min(3, Math.max(1, briefs.length)),
    replaceExistingImages: false,
    allowContentReflow: true,
    preferredPlacement: preference,
  });
  const warnings = [
    ...missingAssets.map((name) => `「${name}」尚未保存到项目素材。`),
    ...invalidAssets,
    ...placementProposal.placements.flatMap((placement) => {
      const warning = placementWarning(placement);
      return warning ? [warning] : [];
    }),
  ].slice(0, 12);
  const ready = placementProposal.placements.filter(
    (placement) => placement.status === "ready",
  );
  if (!ready.length)
    return {
      ok: false,
      code: "NO_SAFE_PLACEMENT",
      message:
        warnings[0] ??
        "本页没有避开锁定对象的安全图片区域，因此没有生成可应用操作。",
      warnings,
      placementProposal,
    };

  const operationIndex = new Map(
    placementProposal.operations.map((operation) => [operation.id, operation]),
  );
  const coreOperationsByReviewId: Record<string, CoreStudioOperation[]> = {};
  const reviewOperations = ready.flatMap((placement, index) => {
    const coreOperations = placement.operationIds.flatMap((operationId) => {
      const operation = operationIndex.get(operationId);
      return operation ? [operation] : [];
    });
    if (!coreOperations.length) return [];
    const reviewId = `visual-review-${stableToken(`${placementProposal.id}:${placement.id}:${index}`)}`;
    coreOperationsByReviewId[reviewId] = coreOperations;
    const frame = placement.frame;
    const coordinate = frame
      ? `x=${frame.x.toFixed(2)}, y=${frame.y.toFixed(2)}, ${frame.width.toFixed(2)}×${frame.height.toFixed(2)} 英寸`
      : preferenceLabel(preference);
    const reflowCount = Math.max(0, coreOperations.length - 1);
    const after = `${preferenceLabel(preference)} · ${coordinate}${reflowCount ? `；同步重排 ${reflowCount} 个未锁定对象` : ""}`;
    return [
      {
        id: reviewId,
        type: "insert" as const,
        scope: "slide" as const,
        targetId: placement.slideId ?? targetSlideId,
        description: short(
          `将「${placement.assetName}」放到${placement.slideName ?? "本页"}${preferenceLabel(preference)}`,
          500,
        ),
        changes: [
          {
            field: "visual.placement",
            before: "未放置",
            after: short(after, 2_000),
          },
        ],
      },
    ];
  });
  if (!reviewOperations.length)
    return {
      ok: false,
      code: "NO_SAFE_PLACEMENT",
      message: "图片布局没有产生完整的可应用对象操作。",
      warnings,
      placementProposal,
    };

  const proposalId = `visual-chat-${stableToken(
    `${document.id}:${targetSlideId}:${instruction}:${ready.map((item) => item.assetId).join(":")}`,
  )}`;
  const affectedIds = [
    ...new Set(reviewOperations.map((operation) => operation.targetId)),
  ];
  const proposal = studioProposalSchema.parse({
    id: proposalId,
    proposalId,
    status: "proposal",
    requiresConfirmation: true,
    scope: "slide",
    intent: "layout",
    title: "附件图片放置提案",
    summary: `已为 ${reviewOperations.length} 张附件图片规划本地对象级位置；确认前不会修改页面。`,
    rationale: [
      ...placementProposal.rationale,
      `遵循“${preferenceLabel(preference)}”位置要求；只移动未锁定内容，并把图片原始数据留在本地。`,
    ].slice(0, 12),
    risks: warnings,
    confidence: placementProposal.confidence,
    affectedIds,
    operations: reviewOperations,
    diffs: reviewOperations.flatMap((operation) =>
      operation.changes.map((change) => ({
        operationId: operation.id,
        targetId: operation.targetId,
        field: change.field,
        before: change.before,
        after: change.after,
      })),
    ),
  });

  return {
    ok: true,
    review: {
      proposal,
      coreOperationsByReviewId,
      warnings,
      placementProposal,
    },
  };
}

/** Selects whole, atomic placement groups from the local review map. */
export function coreOperationsForVisualPlacementReview(
  coreOperationsByReviewId: Readonly<Record<string, readonly CoreStudioOperation[]>>,
  selectedReviewIds: ReadonlySet<string>,
): CoreStudioOperation[] {
  const seen = new Set<string>();
  return [...selectedReviewIds].flatMap((reviewId) =>
    (coreOperationsByReviewId[reviewId] ?? []).filter((operation) => {
      if (seen.has(operation.id)) return false;
      seen.add(operation.id);
      return true;
    }),
  );
}
