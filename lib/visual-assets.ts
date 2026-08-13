import { inlineImageDimensions } from "./studio-image-layout";
import type {
  JsonValue,
  StudioAsset,
  StudioBlock,
  StudioDocument,
  StudioElement,
  StudioFrame,
  StudioImageElement,
  StudioOperation,
  StudioShapeElement,
  StudioSlide,
} from "./studio-types";

export const VISUAL_ASSET_ALLOWED_MIME = [
  "image/png",
  "image/jpeg",
  "image/gif",
] as const;
export const VISUAL_ASSET_MAX_BYTES = 8 * 1024 * 1024;
export const VISUAL_ASSET_MAX_TOTAL_BYTES = 32 * 1024 * 1024;
export const VISUAL_ASSET_MAX_COUNT = 20;

export type VisualAssetMime = (typeof VISUAL_ASSET_ALLOWED_MIME)[number];
export type VisualAssetUsage =
  | "hero"
  | "evidence"
  | "background"
  | "logo"
  | "illustration"
  | "supporting";
export type VisualAssetPriority = "required" | "preferred" | "optional";
export type VisualAssetDescriptionStatus =
  | "described"
  | "missing"
  | "explicitly-undescribed";

export type VisualAssetScope =
  | { kind: "deck"; slideIds: [] }
  | { kind: "slides"; slideIds: string[] };

export interface VisualAssetBrief {
  id: string;
  name: string;
  mime: VisualAssetMime;
  /** Exact, complete inline source. Intake never slices this value. */
  dataUrl: string;
  byteLength: number;
  checksum: string;
  width?: number;
  height?: number;
  /** The user's description is authoritative; it is not a vision claim. */
  userDescription: string;
  descriptionStatus: VisualAssetDescriptionStatus;
  usage: VisualAssetUsage;
  priority: VisualAssetPriority;
  scope: VisualAssetScope;
  focalPoint: { x: number; y: number };
  crop: { left: number; top: number; right: number; bottom: number };
  altText: string;
}

export type VisualAssetErrorCode =
  | "UNSUPPORTED_IMAGE_TYPE"
  | "INVALID_IMAGE_DATA"
  | "IMAGE_TOO_LARGE"
  | "VISUAL_ASSET_TOTAL_TOO_LARGE"
  | "TOO_MANY_VISUAL_ASSETS"
  | "DUPLICATE_VISUAL_ASSET"
  | "DUPLICATE_VISUAL_ASSET_ID"
  | "INVALID_VISUAL_ASSET_ID";

export class VisualAssetError extends Error {
  readonly code: VisualAssetErrorCode;

  constructor(code: VisualAssetErrorCode, message: string) {
    super(message);
    this.name = "VisualAssetError";
    this.code = code;
  }
}

export interface VisualAssetIntakeMetadata {
  id?: string;
  name: string;
  mime: string;
  userDescription?: string;
  descriptionStatus?: VisualAssetDescriptionStatus;
  usage?: VisualAssetUsage;
  priority?: VisualAssetPriority;
  scope?: VisualAssetScope;
  focalPoint?: Partial<VisualAssetBrief["focalPoint"]>;
  crop?: Partial<VisualAssetBrief["crop"]>;
  altText?: string;
}

export interface VisualAssetIntakeLimits {
  maxBytes?: number;
  maxTotalBytes?: number;
  maxCount?: number;
}

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/u;
const VISUAL_USAGES = new Set<VisualAssetUsage>([
  "hero",
  "evidence",
  "background",
  "logo",
  "illustration",
  "supporting",
]);
const VISUAL_PRIORITIES = new Set<VisualAssetPriority>([
  "required",
  "preferred",
  "optional",
]);

function clamp(value: unknown, fallback = 0.5): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.min(1, value))
    : fallback;
}

function normalizedMime(value: string): VisualAssetMime | undefined {
  const mime = value.trim().toLowerCase();
  if (mime === "image/jpg") return "image/jpeg";
  return VISUAL_ASSET_ALLOWED_MIME.includes(mime as VisualAssetMime)
    ? (mime as VisualAssetMime)
    : undefined;
}

function normalizedName(value: string): string {
  const leaf = value.trim().split(/[\\/]/u).at(-1)?.trim() || "image";
  return (
    [...leaf]
      .filter((character) => {
        const code = character.codePointAt(0) ?? 0;
        return code >= 32 && code !== 127;
      })
      .join("")
      .slice(0, 160) || "image"
  );
}

function slug(value: string): string {
  return (
    value
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/gu, "")
      .slice(0, 42) || "image"
  );
}

function normalizedScope(value: VisualAssetScope | undefined): VisualAssetScope {
  if (value?.kind !== "slides") return { kind: "deck", slideIds: [] };
  const slideIds = [...new Set(value.slideIds)]
    .filter((id) => SAFE_ID.test(id))
    .slice(0, 100);
  return slideIds.length
    ? { kind: "slides", slideIds }
    : { kind: "deck", slideIds: [] };
}

function normalizedCrop(
  value: Partial<VisualAssetBrief["crop"]> | undefined,
): VisualAssetBrief["crop"] {
  const crop = {
    left: clamp(value?.left, 0),
    top: clamp(value?.top, 0),
    right: clamp(value?.right, 0),
    bottom: clamp(value?.bottom, 0),
  };
  if (crop.left + crop.right >= 0.98) {
    const ratio = 0.97 / (crop.left + crop.right);
    crop.left *= ratio;
    crop.right *= ratio;
  }
  if (crop.top + crop.bottom >= 0.98) {
    const ratio = 0.97 / (crop.top + crop.bottom);
    crop.top *= ratio;
    crop.bottom *= ratio;
  }
  return crop;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 32_768;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return globalThis.btoa(binary);
}

function base64ToBytes(payload: string): Uint8Array {
  let binary: string;
  try {
    binary = globalThis.atob(payload);
  } catch {
    throw new VisualAssetError(
      "INVALID_IMAGE_DATA",
      "图片必须是完整、有效的 Base64 数据。",
    );
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1)
    bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function assertMagic(bytes: Uint8Array, mime: VisualAssetMime): void {
  const png =
    bytes.length >= 8 &&
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every(
      (value, index) => bytes[index] === value,
    );
  const jpeg =
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff;
  const gifHeader =
    bytes.length >= 6
      ? String.fromCharCode(...bytes.subarray(0, 6))
      : "";
  const gif = gifHeader === "GIF87a" || gifHeader === "GIF89a";
  const valid =
    (mime === "image/png" && png) ||
    (mime === "image/jpeg" && jpeg) ||
    (mime === "image/gif" && gif);
  if (!valid)
    throw new VisualAssetError(
      "INVALID_IMAGE_DATA",
      "文件扩展类型与真实图片内容不一致，仅接受有效 PNG、JPEG 或 GIF。",
    );
}

function checksum(bytes: Uint8Array): string {
  let first = 0x811c9dc5;
  let second = 5381;
  for (const byte of bytes) {
    first ^= byte;
    first = Math.imul(first, 0x01000193) >>> 0;
    second = ((second << 5) + second + byte) >>> 0;
  }
  return `fnv-${first.toString(16).padStart(8, "0")}${second
    .toString(16)
    .padStart(8, "0")}`;
}

export function visualAssetPayloadBytes(asset: Pick<VisualAssetBrief, "dataUrl">): number {
  const match = asset.dataUrl.match(
    /^data:image\/(?:png|jpeg|gif);base64,([A-Za-z0-9+/]*={0,2})$/u,
  );
  if (!match || match[1].length % 4 !== 0) return 0;
  const padding = match[1].endsWith("==") ? 2 : match[1].endsWith("=") ? 1 : 0;
  return (match[1].length / 4) * 3 - padding;
}

function uniqueAssetId(
  requested: string | undefined,
  name: string,
  digest: string,
  existing: readonly VisualAssetBrief[],
): string {
  if (requested && !SAFE_ID.test(requested))
    throw new VisualAssetError(
      "INVALID_VISUAL_ASSET_ID",
      "图片素材 ID 只能包含字母、数字、点、下划线、冒号或连字符。",
    );
  if (requested && existing.some((asset) => asset.id === requested))
    throw new VisualAssetError(
      "DUPLICATE_VISUAL_ASSET_ID",
      `素材 ID ${requested} 已存在。`,
    );
  if (requested) return requested;
  const base = `visual-${slug(name)}-${digest.slice(-8)}`.slice(0, 150);
  if (!existing.some((asset) => asset.id === base)) return base;
  let suffix = 2;
  while (existing.some((asset) => asset.id === `${base}-${suffix}`)) suffix += 1;
  return `${base}-${suffix}`;
}

function assertIntakeCapacity(
  bytes: Uint8Array,
  existing: readonly VisualAssetBrief[],
  limits: VisualAssetIntakeLimits,
): void {
  const maxBytes = limits.maxBytes ?? VISUAL_ASSET_MAX_BYTES;
  const maxTotalBytes = limits.maxTotalBytes ?? VISUAL_ASSET_MAX_TOTAL_BYTES;
  const maxCount = limits.maxCount ?? VISUAL_ASSET_MAX_COUNT;
  if (bytes.byteLength > maxBytes)
    throw new VisualAssetError(
      "IMAGE_TOO_LARGE",
      `单张图片不能超过 ${Math.floor(maxBytes / 1024 / 1024)} MiB。`,
    );
  if (existing.length >= maxCount)
    throw new VisualAssetError(
      "TOO_MANY_VISUAL_ASSETS",
      `一个项目最多可暂存 ${maxCount} 张待编排图片。`,
    );
  const total = existing.reduce(
    (sum, asset) => sum + (asset.byteLength || visualAssetPayloadBytes(asset)),
    0,
  );
  if (total + bytes.byteLength > maxTotalBytes)
    throw new VisualAssetError(
      "VISUAL_ASSET_TOTAL_TOO_LARGE",
      `图片总量不能超过 ${Math.floor(maxTotalBytes / 1024 / 1024)} MiB。`,
    );
}

function buildBrief(
  metadata: VisualAssetIntakeMetadata,
  bytes: Uint8Array,
  dataUrl: string,
  existing: readonly VisualAssetBrief[],
  limits: VisualAssetIntakeLimits,
): VisualAssetBrief {
  const mime = normalizedMime(metadata.mime);
  if (!mime)
    throw new VisualAssetError(
      "UNSUPPORTED_IMAGE_TYPE",
      "只支持 PNG、JPEG 与 GIF 图片；暂不接收 SVG、WebP 或可执行媒体。",
    );
  assertIntakeCapacity(bytes, existing, limits);
  assertMagic(bytes, mime);
  const digest = checksum(bytes);
  if (
    existing.some(
      (asset) => asset.checksum === digest && asset.byteLength === bytes.byteLength,
    )
  )
    throw new VisualAssetError(
      "DUPLICATE_VISUAL_ASSET",
      "这张图片已经在素材列表中，无需重复上传。",
    );

  const name = normalizedName(metadata.name);
  const description = (metadata.userDescription ?? "").trim().slice(0, 1_200);
  const descriptionStatus: VisualAssetDescriptionStatus = description
    ? "described"
    : metadata.descriptionStatus === "explicitly-undescribed"
      ? "explicitly-undescribed"
      : "missing";
  const source = `data:${mime};base64,`;
  if (!dataUrl.startsWith(source))
    throw new VisualAssetError(
      "INVALID_IMAGE_DATA",
      "图片数据声明的 MIME 类型与上传文件不一致。",
    );
  const dimensions = inlineImageDimensions(dataUrl);
  return {
    id: uniqueAssetId(metadata.id, name, digest, existing),
    name,
    mime,
    dataUrl,
    byteLength: bytes.byteLength,
    checksum: digest,
    width: dimensions?.width,
    height: dimensions?.height,
    userDescription: description,
    descriptionStatus,
    usage: VISUAL_USAGES.has(metadata.usage as VisualAssetUsage)
      ? (metadata.usage as VisualAssetUsage)
      : "supporting",
    priority: VISUAL_PRIORITIES.has(metadata.priority as VisualAssetPriority)
      ? (metadata.priority as VisualAssetPriority)
      : "preferred",
    scope: normalizedScope(metadata.scope),
    focalPoint: {
      x: clamp(metadata.focalPoint?.x),
      y: clamp(metadata.focalPoint?.y),
    },
    crop: normalizedCrop(metadata.crop),
    altText: (metadata.altText?.trim() || description).slice(0, 1_000),
  };
}

/** Safely intakes inert bytes and emits a complete, non-truncated data URL. */
export function intakeVisualAssetBytes(
  metadata: VisualAssetIntakeMetadata,
  bytes: Uint8Array,
  existing: readonly VisualAssetBrief[] = [],
  limits: VisualAssetIntakeLimits = {},
): VisualAssetBrief {
  const mime = normalizedMime(metadata.mime);
  if (!mime)
    throw new VisualAssetError(
      "UNSUPPORTED_IMAGE_TYPE",
      "只支持 PNG、JPEG 与 GIF 图片。",
    );
  assertIntakeCapacity(bytes, existing, limits);
  const dataUrl = `data:${mime};base64,${bytesToBase64(bytes)}`;
  return buildBrief({ ...metadata, mime }, bytes, dataUrl, existing, limits);
}

/** Validates an existing inline source without shortening or re-encoding it. */
export function intakeVisualAssetDataUrl(
  metadata: VisualAssetIntakeMetadata,
  dataUrl: string,
  existing: readonly VisualAssetBrief[] = [],
  limits: VisualAssetIntakeLimits = {},
): VisualAssetBrief {
  const match = dataUrl.match(
    /^data:(image\/(?:png|jpeg|gif));base64,([A-Za-z0-9+/]*={0,2})$/u,
  );
  if (!match || match[2].length === 0 || match[2].length % 4 !== 0)
    throw new VisualAssetError(
      "INVALID_IMAGE_DATA",
      "图片必须是完整的 PNG、JPEG 或 GIF Base64 数据 URL。",
    );
  const declared = normalizedMime(match[1]);
  const expected = normalizedMime(metadata.mime);
  if (!declared || declared !== expected)
    throw new VisualAssetError(
      "INVALID_IMAGE_DATA",
      "图片数据声明的 MIME 类型与上传文件不一致。",
    );
  const bytes = base64ToBytes(match[2]);
  return buildBrief({ ...metadata, mime: declared }, bytes, dataUrl, existing, limits);
}

export async function intakeVisualAssetFile(
  file: Pick<File, "name" | "type" | "arrayBuffer">,
  metadata: Omit<VisualAssetIntakeMetadata, "name" | "mime"> = {},
  existing: readonly VisualAssetBrief[] = [],
  limits: VisualAssetIntakeLimits = {},
): Promise<VisualAssetBrief> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  return intakeVisualAssetBytes(
    { ...metadata, name: file.name, mime: file.type },
    bytes,
    existing,
    limits,
  );
}

export interface VisualAssetPromptManifest {
  policy: string;
  assets: Array<{
    id: string;
    name: string;
    mime: VisualAssetMime;
    dimensions?: { width: number; height: number };
    userDescription: string | null;
    descriptionStatus: VisualAssetDescriptionStatus;
    usage: VisualAssetUsage;
    priority: VisualAssetPriority;
    targetSlideIds: string[];
    altText: string | null;
  }>;
}

/** Small text manifest for an AI request. Raw image bytes stay out of prompts. */
export function buildVisualAssetPromptManifest(
  assets: readonly VisualAssetBrief[],
): VisualAssetPromptManifest {
  return {
    policy:
      "用户说明是图片语义的唯一权威来源。未说明的图片不得被猜测、自动放置或描述为已完成视觉识别。",
    assets: assets.map((asset) => ({
      id: asset.id,
      name: asset.name,
      mime: asset.mime,
      dimensions:
        asset.width && asset.height
          ? { width: asset.width, height: asset.height }
          : undefined,
      userDescription:
        asset.descriptionStatus === "described" ? asset.userDescription : null,
      descriptionStatus: asset.descriptionStatus,
      usage: asset.usage,
      priority: asset.priority,
      targetSlideIds: asset.scope.kind === "slides" ? asset.scope.slideIds : [],
      altText: asset.altText || null,
    })),
  };
}

export function inferVisualAssetPlacementPreference(
  instruction: string,
): NonNullable<VisualAssetPlacementOptions["preferredPlacement"]> {
  if (/(?:右侧|右边|靠右|right\s*(?:side)?)/iu.test(instruction)) return "right";
  if (/(?:左侧|左边|靠左|left\s*(?:side)?)/iu.test(instruction)) return "left";
  if (/(?:底部|下方|下面|靠下|bottom)/iu.test(instruction)) return "bottom";
  if (/(?:顶部|上方|上面|靠上|top)/iu.test(instruction)) return "top";
  if (/(?:背景|铺满|全屏|background|full[- ]?bleed)/iu.test(instruction))
    return "background";
  return "auto";
}

export function isVisualAssetPlacementInstruction(
  instruction: string,
  hasImageAttachment: boolean,
): boolean {
  const text = instruction.trim();
  if (!text || !hasImageAttachment) return false;
  const placementAction =
    /(?:放|摆|置于|插入|添加|用(?:在|作)?|使用|安排|加入|移到|挪到|设(?:置)?为|作为|place|insert|add|use|set\s+as)/iu;
  if (!placementAction.test(text)) return false;
  if (/(?:附件|上传|这张|此图|图片|照片|配图|image|photo)/iu.test(text))
    return true;

  // With an attached image, short follow-ups commonly omit the noun (“把它放
  // 右边”“设为背景”). An explicitly named non-image target still belongs to
  // the regular AI editing path.
  if (
    /(?:把|将)?\s*(?:标题|文字|文本|文案|段落|图表|表格|形状|按钮|图标|数据|页码|备注|动画|元素|title|text|copy|chart|table|shape|button|icon).{0,12}(?:放|摆|置|移|挪|用|使用|设|作为|place|use|set)/iu.test(
      text,
    )
  )
    return false;
  return /(?:当前页|本页|这一页|封面|首页|背景|右侧|右边|靠右|左侧|左边|靠左|顶部|上方|底部|下方|cover|background|right|left|top|bottom)/iu.test(
    text,
  );
}

function usageFromDescription(value: string): VisualAssetUsage {
  if (/(?:logo|标志|标识|品牌角标)/iu.test(value)) return "logo";
  if (/(?:背景|铺满|全屏|background|full[- ]?bleed)/iu.test(value))
    return "background";
  if (/(?:截图|证据|实拍|evidence|screenshot)/iu.test(value)) return "evidence";
  if (/(?:主视觉|hero|封面大图)/iu.test(value)) return "hero";
  if (/(?:配图|插画|illustration)/iu.test(value)) return "illustration";
  return "supporting";
}

export interface StudioAssetVisualBriefInput {
  description: string;
  use?: string;
  priority?: "low" | "normal" | "high";
  targetSlideIds: string[];
}

/** Rehydrates a local Studio image asset for deterministic chat placement. */
export function visualAssetBriefFromStudioAsset(
  asset: StudioAsset,
  input: StudioAssetVisualBriefInput,
): VisualAssetBrief {
  if (asset.kind !== "image" && asset.kind !== "logo")
    throw new VisualAssetError(
      "INVALID_IMAGE_DATA",
      `项目素材「${asset.name}」不是可放置图片。`,
    );
  const description = input.description.trim();
  const use = input.use?.trim() ?? "";
  const brief = intakeVisualAssetDataUrl(
    {
      id: asset.id,
      name: asset.name,
      mime: asset.mediaType || "",
      userDescription: description,
      descriptionStatus: description ? "described" : "missing",
      usage: usageFromDescription(`${description} ${use}`),
      priority:
        input.priority === "high"
          ? "required"
          : input.priority === "low"
            ? "optional"
            : "preferred",
      scope: input.targetSlideIds.length
        ? { kind: "slides", slideIds: input.targetSlideIds }
        : { kind: "deck", slideIds: [] },
      altText: description,
    },
    asset.source,
  );
  return {
    ...brief,
    width: asset.width ?? brief.width,
    height: asset.height ?? brief.height,
    checksum: asset.checksum ?? brief.checksum,
  };
}

export type VisualPlacementStatus =
  | "ready"
  | "needs-description"
  | "blocked"
  | "already-placed";

export interface VisualAssetPlacement {
  id: string;
  assetId: string;
  assetName: string;
  status: VisualPlacementStatus;
  slideId?: string;
  slideName?: string;
  blockId?: string;
  elementId?: string;
  frame?: StudioFrame;
  score: number;
  confidence: number;
  reasons: string[];
  risks: string[];
  operationIds: string[];
}

export interface VisualAssetPlacementProposal {
  id: string;
  title: string;
  summary: string;
  scope: "deck" | "slide";
  intent: "layout";
  affectedIds: string[];
  operations: StudioOperation[];
  placements: VisualAssetPlacement[];
  rationale: string[];
  risks: string[];
  confidence: number;
}

export interface VisualAssetPlacementOptions {
  /** New generation, incremental editing, or a whole-deck re-layout pass. */
  mode?: "new-deck" | "edit" | "reflow-deck";
  /** Narrows a deck-scoped asset for commands such as “只放到第 3 页”. */
  targetSlideIds?: string[];
  maxAssetsPerSlide?: number;
  /** Lets edit/reflow update an existing image instead of making a duplicate. */
  replaceExistingImages?: boolean;
  /** Reflows only unlocked content when an explicitly requested region is occupied. */
  allowContentReflow?: boolean;
  preferredPlacement?: "auto" | "left" | "right" | "top" | "bottom" | "background";
}

interface LocatedElement {
  slide: StudioSlide;
  block: StudioBlock;
  element: StudioElement;
  effectiveLocked: boolean;
}

interface FrameCandidate {
  frame: StudioFrame;
  source: string;
  baseScore: number;
  replace?: LocatedElement;
  composition?: "template" | "image-led" | "grid";
}

interface SlideMatch {
  slide: StudioSlide;
  score: number;
  reasons: string[];
}

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "this",
  "that",
  "图片",
  "照片",
  "用于",
  "展示",
  "一个",
  "这张",
  "这一",
]);

function textTokens(value: string): Set<string> {
  const normalized = value.normalize("NFKC").toLowerCase();
  const output = new Set<string>();
  for (const word of normalized.match(/[a-z0-9][a-z0-9_-]{1,31}/gu) ?? []) {
    if (!STOP_WORDS.has(word)) output.add(word);
  }
  for (const sequence of normalized.match(/[\p{Script=Han}]{2,24}/gu) ?? []) {
    if (sequence.length <= 6 && !STOP_WORDS.has(sequence)) output.add(sequence);
    for (let size = 2; size <= Math.min(4, sequence.length); size += 1) {
      for (let start = 0; start <= sequence.length - size; start += 1) {
        const token = sequence.slice(start, start + size);
        if (!STOP_WORDS.has(token)) output.add(token);
      }
    }
  }
  return output;
}

function tokenOverlap(left: Set<string>, right: Set<string>): number {
  if (!left.size || !right.size) return 0;
  let score = 0;
  for (const token of left) {
    if (right.has(token)) score += Math.min(4, Math.max(1, token.length - 1));
  }
  return score;
}

const SEMANTIC_PATTERNS: Array<[string, RegExp]> = [
  ["data", /数据|图表|趋势|增长|下降|营收|利润|指标|dashboard|chart|metric|revenue|growth/iu],
  ["team", /团队|员工|人物|合影|会议|协作|team|people|meeting|portrait/iu],
  ["product", /产品|界面|截图|设备|手机|网页|软件|应用|product|screen|app|device/iu],
  ["technology", /科技|芯片|人工智能|算法|云|代码|ai|technology|cloud|code/iu],
  ["location", /地图|城市|地点|区域|门店|map|city|location|region/iu],
  ["finance", /金融|投资|预算|成本|收入|finance|investment|budget|cost/iu],
  ["nature", /自然|风景|环境|绿色|可持续|nature|landscape|green|sustainability/iu],
  ["brand", /品牌|标志|logo|brand|identity/iu],
  ["process", /流程|路径|步骤|时间线|process|workflow|timeline/iu],
];

function semantics(value: string): Set<string> {
  return new Set(
    SEMANTIC_PATTERNS.filter(([, pattern]) => pattern.test(value)).map(
      ([name]) => name,
    ),
  );
}

function elementText(element: StudioElement): string {
  if (element.type === "text") return element.text;
  if (element.type === "shape") return element.text ?? "";
  if (element.type === "metric")
    return `${element.value} ${element.label} ${element.change ?? ""}`;
  if (element.type === "quote")
    return `${element.quote} ${element.attribution ?? ""}`;
  if (element.type === "chart")
    return `${element.categories.join(" ")} ${element.series.map((item) => item.name).join(" ")}`;
  if (element.type === "table")
    return `${element.columns.map((item) => item.label).join(" ")} ${element.rows
      .flatMap((row) => Object.values(row).map((cell) => String(cell.value)))
      .join(" ")}`;
  if (element.type === "timeline")
    return element.items
      .map((item) => `${item.label} ${item.date ?? ""} ${item.description ?? ""}`)
      .join(" ");
  return "";
}

function legacyVisualHint(slide: StudioSlide): string {
  if (!slide.legacy || typeof slide.legacy !== "object" || Array.isArray(slide.legacy))
    return "";
  const raw = slide.legacy as Record<string, JsonValue>;
  const nested =
    raw.slide && typeof raw.slide === "object" && !Array.isArray(raw.slide)
      ? (raw.slide as Record<string, JsonValue>)
      : undefined;
  const hint = raw.visualHint ?? nested?.visualHint;
  return typeof hint === "string" ? hint : "";
}

function slideText(slide: StudioSlide): {
  title: string;
  body: string;
  hint: string;
} {
  const elements = slide.sections.flatMap((section) =>
    section.blocks.flatMap((block) => block.elements),
  );
  const titles = elements
    .filter(
      (element) =>
        element.role === "deck-title" || element.role === "slide-title",
    )
    .map(elementText);
  return {
    title: [slide.name, ...titles].filter(Boolean).join(" "),
    body: elements.map(elementText).filter(Boolean).join(" "),
    hint: legacyVisualHint(slide),
  };
}

function usageScore(asset: VisualAssetBrief, slide: StudioSlide): number {
  if (asset.usage === "hero")
    return ["cover", "section", "closing"].includes(slide.type) ? 22 : 2;
  if (asset.usage === "background")
    return ["cover", "section", "closing"].includes(slide.type) ? 18 : 4;
  if (asset.usage === "logo")
    return ["cover", "closing"].includes(slide.type) ? 20 : 5;
  if (asset.usage === "evidence")
    return ["data", "content"].includes(slide.type)
      ? 18
      : ["cover", "section", "closing"].includes(slide.type)
        ? -24
        : 4;
  if (["cover", "section", "closing"].includes(slide.type)) return -20;
  return ["content", "quote", "custom"].includes(slide.type) ? 12 : 6;
}

function slideMatches(asset: VisualAssetBrief, slides: readonly StudioSlide[]): SlideMatch[] {
  const assetText = `${asset.name} ${asset.userDescription}`;
  const assetTokens = textTokens(assetText);
  const assetSemantics = semantics(assetText);
  return slides
    .map((slide, index) => {
      const text = slideText(slide);
      const titleOverlap = tokenOverlap(assetTokens, textTokens(text.title));
      const hintOverlap = tokenOverlap(assetTokens, textTokens(text.hint));
      const bodyOverlap = tokenOverlap(assetTokens, textTokens(text.body));
      const slideSemantics = semantics(`${text.title} ${text.hint} ${text.body}`);
      const semanticOverlap = [...assetSemantics].filter((item) =>
        slideSemantics.has(item),
      );
      const reasons: string[] = [];
      if (titleOverlap) reasons.push("用户说明与页面结论标题匹配");
      if (hintOverlap) reasons.push("用户说明与页面视觉意图匹配");
      if (bodyOverlap) reasons.push("用户说明与页面正文语义匹配");
      if (semanticOverlap.length)
        reasons.push(`主题匹配：${semanticOverlap.join("、")}`);
      const roleScore = usageScore(asset, slide);
      if (roleScore >= 15) reasons.push("素材用途与页面类型匹配");
      return {
        slide,
        score:
          5 +
          titleOverlap * 5 +
          hintOverlap * 7 +
          bodyOverlap * 2 +
          semanticOverlap.length * 9 +
          roleScore -
          index * 0.001,
        reasons: reasons.length ? reasons : ["按素材用途选择当前最合适页面"],
      };
    })
    .sort((left, right) => right.score - left.score);
}

/** Exported for deterministic QA and AI explanations without exposing bytes. */
export function scoreVisualAssetSlides(
  document: Pick<StudioDocument, "slides">,
  asset: VisualAssetBrief,
): Array<{ slideId: string; slideName: string; score: number; reasons: string[] }> {
  return slideMatches(asset, document.slides).map((match) => ({
    slideId: match.slide.id,
    slideName: match.slide.name,
    score: match.score,
    reasons: match.reasons,
  }));
}

function locatedElements(document: StudioDocument, slide: StudioSlide): LocatedElement[] {
  const output: LocatedElement[] = [];
  for (const section of slide.sections) {
    for (const block of section.blocks) {
      for (const element of block.elements) {
        output.push({
          slide,
          block,
          element,
          effectiveLocked: section.locked || block.locked || element.locked,
        });
      }
    }
  }
  const master = document.theme.masters.find((item) => item.id === slide.masterId);
  if (master) {
    const fallback = slide.sections[0]?.blocks[0];
    if (fallback)
      for (const element of master.elements)
        output.push({
          slide,
          block: fallback,
          element,
          effectiveLocked: true,
        });
  }
  return output;
}

function writableBlocks(slide: StudioSlide): StudioBlock[] {
  return slide.sections.flatMap((section) =>
    section.visible && !section.locked
      ? section.blocks.filter((block) => block.visible && !block.locked)
      : [],
  );
}

function area(frame: StudioFrame): number {
  return Math.max(0, frame.width) * Math.max(0, frame.height);
}

function intersection(left: StudioFrame, right: StudioFrame): number {
  const width = Math.max(
    0,
    Math.min(left.x + left.width, right.x + right.width) -
      Math.max(left.x, right.x),
  );
  const height = Math.max(
    0,
    Math.min(left.y + left.height, right.y + right.height) -
      Math.max(left.y, right.y),
  );
  return width * height;
}

function overlapRatio(left: StudioFrame, right: StudioFrame): number {
  return intersection(left, right) / Math.max(0.0001, Math.min(area(left), area(right)));
}

function boundedFrame(frame: StudioFrame, canvas: StudioDocument["canvas"]): StudioFrame {
  const width = Math.max(0.25, Math.min(frame.width, canvas.width));
  const height = Math.max(0.25, Math.min(frame.height, canvas.height));
  return {
    x: Math.max(0, Math.min(frame.x, canvas.width - width)),
    y: Math.max(0, Math.min(frame.y, canvas.height - height)),
    width,
    height,
  };
}

function candidateFrames(
  document: StudioDocument,
  slide: StudioSlide,
  asset: VisualAssetBrief,
  replaceExistingImages: boolean,
  imageLedComposition: boolean,
  preferredPlacement: NonNullable<VisualAssetPlacementOptions["preferredPlacement"]>,
): FrameCandidate[] {
  const candidates: FrameCandidate[] = [];
  const elements = locatedElements(document, slide);
  const placeholder = elements.filter(
    (entry) =>
      entry.element.type === "image" &&
      !entry.effectiveLocked &&
      (!entry.element.source ||
        !entry.element.assetId ||
        entry.element.metadata?.placeholder === true),
  );
  for (const entry of placeholder)
    candidates.push({
      frame: entry.element.frame,
      source: "复用模板中的可编辑媒体占位区",
      baseScore: 78,
      replace: entry,
      composition: "template",
    });
  if (replaceExistingImages) {
    for (const entry of elements.filter(
      (item) => item.element.type === "image" && !item.effectiveLocked,
    ))
      candidates.push({
        frame: entry.element.frame,
        source: "替换用户允许调整的现有图片位",
        baseScore: 74,
        replace: entry,
        composition: "template",
      });
  }

  const layout = document.theme.layouts.find((item) => item.id === slide.layoutId);
  for (const region of layout?.regions ?? []) {
    if (region.role === "media" && region.accepts.includes("image"))
      candidates.push({
        frame: region.frame,
        source: `使用模板媒体区域「${region.name}」`,
        baseScore: 72,
        composition: "template",
      });
  }
  for (const block of writableBlocks(slide).filter(
    (item) => item.kind === "media" && item.elements.length === 0,
  ))
    candidates.push({
      frame: block.frame,
      source: `使用空媒体板块「${block.name}」`,
      baseScore: 70,
      composition: "template",
    });

  const { width, height } = document.canvas;
  const marginX = width * 0.055;
  const top = height * 0.19;
  const bottom = height * 0.07;
  const usableHeight = height - top - bottom;
  const gap = width * 0.025;
  const portrait = (asset.height ?? 1) > (asset.width ?? 1) * 1.12;
  const rightWidth = portrait ? width * 0.3 : width * 0.41;
  const sideHeight = Math.min(usableHeight, portrait ? height * 0.68 : height * 0.58);
  const sideY = top + (usableHeight - sideHeight) / 2;
  const leftX = marginX;
  const rightX = width - marginX - rightWidth;
  if (asset.usage === "logo") {
    candidates.push(
      {
        frame: { x: width - marginX - width * 0.16, y: height * 0.055, width: width * 0.16, height: height * 0.1 },
        source: "右上品牌安全区",
        baseScore: 44,
      },
      {
        frame: { x: marginX, y: height * 0.055, width: width * 0.16, height: height * 0.1 },
        source: "左上品牌安全区",
        baseScore: 42,
      },
    );
  } else if (asset.usage === "background") {
    candidates.push({
      frame: { x: 0, y: 0, width, height },
      source: "整页背景层（位于文字后方）",
      baseScore: 45,
    });
  } else {
    if (imageLedComposition) {
      const contentWidth = width - marginX * 2;
      const contentArea = contentWidth * usableHeight;
      const intrinsicRatio = Math.max(
        0.32,
        Math.min(3.2, (asset.width ?? 16) / Math.max(1, asset.height ?? 9)),
      );
      const targetArea = contentArea * 0.54;
      let heroWidth = Math.sqrt(targetArea * intrinsicRatio);
      let heroHeight = targetArea / heroWidth;
      const maxHeroWidth = contentWidth * 0.76;
      if (heroWidth > maxHeroWidth) {
        heroWidth = maxHeroWidth;
        heroHeight = heroWidth / intrinsicRatio;
      }
      if (heroHeight > usableHeight) {
        heroHeight = usableHeight;
        heroWidth = Math.min(maxHeroWidth, heroHeight * intrinsicRatio);
      }
      // Portrait evidence remains large enough to read without destructive crop.
      // The frame is intentionally wider than the bitmap; `contain` preserves it.
      if (intrinsicRatio < 0.9) {
        heroHeight = usableHeight;
        heroWidth = Math.max(heroWidth, contentWidth * 0.45);
      }
      const heroY = top + (usableHeight - heroHeight) / 2;
      candidates.push(
        {
          frame: {
            x: marginX,
            y: heroY,
            width: heroWidth,
            height: heroHeight,
          },
          source: "新稿左侧主视觉构图（图片承担主要证据）",
          baseScore: 66,
          composition: "image-led",
        },
        {
          frame: {
            x: width - marginX - heroWidth,
            y: heroY,
            width: heroWidth,
            height: heroHeight,
          },
          source: "新稿右侧主视觉构图（图片承担主要证据）",
          baseScore: 64,
          composition: "image-led",
        },
      );
    }
    candidates.push(
      {
        frame: { x: rightX, y: sideY, width: rightWidth, height: sideHeight },
        source: "右侧主视觉安全区",
        baseScore: 38,
        composition: "grid",
      },
      {
        frame: { x: leftX, y: sideY, width: rightWidth, height: sideHeight },
        source: "左侧主视觉安全区",
        baseScore: 36,
        composition: "grid",
      },
      {
        frame: { x: marginX, y: height * 0.55, width: width - marginX * 2, height: height * 0.36 },
        source: "页脚上方宽幅证据区",
        baseScore: 34,
        composition: "grid",
      },
    );
    const cellWidth = (width - marginX * 2 - gap) / 2;
    const cellHeight = (usableHeight - gap) / 2;
    for (let row = 0; row < 2; row += 1) {
      for (let column = 0; column < 2; column += 1) {
        candidates.push({
          frame: {
            x: marginX + column * (cellWidth + gap),
            y: top + row * (cellHeight + gap),
            width: cellWidth,
            height: cellHeight,
          },
          source: "响应式内容网格空位",
          baseScore: 28 - row - column,
          composition: "grid",
        });
      }
    }
  }
  return candidates.map((candidate) => {
    const source = candidate.source;
    const preferenceBonus =
      preferredPlacement === "right" && /右侧/u.test(source)
        ? 100
        : preferredPlacement === "left" && /左侧/u.test(source)
          ? 100
          : preferredPlacement === "top" && /上方|上品牌|顶部/u.test(source)
            ? 100
            : preferredPlacement === "bottom" && /页脚|下方|底部/u.test(source)
              ? 100
              : preferredPlacement === "background" && /背景/u.test(source)
                ? 120
                : 0;
    return {
      ...candidate,
      baseScore: candidate.baseScore + preferenceBonus,
      frame: boundedFrame(candidate.frame, document.canvas),
    };
  });
}

function placementCandidate(
  document: StudioDocument,
  slide: StudioSlide,
  asset: VisualAssetBrief,
  replaceExistingImages: boolean,
  allowContentReflow: boolean,
  imageLedComposition: boolean,
  preferredPlacement: NonNullable<VisualAssetPlacementOptions["preferredPlacement"]>,
): { candidate: FrameCandidate; block: StudioBlock; reason: string } | undefined {
  const blocks = writableBlocks(slide);
  if (!blocks.length) return undefined;
  const obstacles = locatedElements(document, slide).filter(
    (entry) =>
      entry.element.visible &&
      entry.element.opacity > 0 &&
      entry.element.role !== "background" &&
      !(
        entry.element.role === "decorative" &&
        entry.element.type !== "image"
      ),
  );
  const scored = candidateFrames(
    document,
    slide,
    asset,
    replaceExistingImages,
    imageLedComposition,
    preferredPlacement,
  )
    .map((candidate) => {
      const relevant = obstacles.filter(
        (entry) => entry.element.id !== candidate.replace?.element.id,
      );
      const lockedOverlap = Math.max(
        0,
        ...relevant
          .filter((entry) => entry.effectiveLocked)
          .map((entry) => overlapRatio(candidate.frame, entry.element.frame)),
      );
      const unlockedOverlap = Math.max(
        0,
        ...relevant
          .filter((entry) => !entry.effectiveLocked)
          .map((entry) => overlapRatio(candidate.frame, entry.element.frame)),
      );
      const intentionalBackground = asset.usage === "background";
      const canReflowUnlockedContent =
        allowContentReflow && lockedOverlap <= 0.015;
      const valid =
        intentionalBackground ||
        canReflowUnlockedContent ||
        (lockedOverlap <= 0.015 && unlockedOverlap <= 0.08);
      return {
        candidate,
        valid,
        score:
          candidate.baseScore -
          lockedOverlap * 180 -
          unlockedOverlap * (canReflowUnlockedContent ? 4 : 90),
      };
    })
    .filter((item) => item.valid)
    .sort((left, right) => right.score - left.score);
  const best = scored[0]?.candidate;
  if (!best) return undefined;
  const block =
    best.replace?.block ??
    blocks.find((item) => item.kind === "media") ??
    blocks.find((item) => item.kind === "content" || item.kind === "custom") ??
    blocks[0];
  return { candidate: best, block, reason: best.source };
}

function reflowAroundVisualOperations(
  document: StudioDocument,
  slide: StudioSlide,
  visualFrame: StudioFrame,
  excludedElementId: string | undefined,
  seed: string,
): StudioOperation[] {
  const overlapping = locatedElements(document, slide)
    .filter(
      (entry) =>
        !entry.effectiveLocked &&
        entry.element.id !== excludedElementId &&
        entry.element.visible &&
        entry.element.role !== "background" &&
        entry.element.role !== "decorative" &&
        entry.element.role !== "deck-title" &&
        entry.element.role !== "slide-title" &&
        overlapRatio(visualFrame, entry.element.frame) > 0.04,
    )
    .sort(
      (left, right) =>
        left.element.frame.y - right.element.frame.y ||
        left.element.zIndex - right.element.zIndex,
    );
  if (!overlapping.length) return [];

  const { width, height } = document.canvas;
  const marginX = width * 0.055;
  const top = height * 0.19;
  const bottom = height * 0.07;
  const gap = Math.max(0.12, width * 0.018);
  const rightSide = visualFrame.x + visualFrame.width / 2 >= width * 0.58;
  const leftSide = visualFrame.x + visualFrame.width / 2 <= width * 0.42;
  let available: StudioFrame;
  if (rightSide) {
    available = {
      x: marginX,
      y: top,
      width: Math.max(1.2, visualFrame.x - gap - marginX),
      height: height - top - bottom,
    };
  } else if (leftSide) {
    const x = visualFrame.x + visualFrame.width + gap;
    available = {
      x,
      y: top,
      width: Math.max(1.2, width - marginX - x),
      height: height - top - bottom,
    };
  } else if (visualFrame.y >= height * 0.45) {
    available = {
      x: marginX,
      y: top,
      width: width - marginX * 2,
      height: Math.max(0.8, visualFrame.y - gap - top),
    };
  } else {
    const y = visualFrame.y + visualFrame.height + gap;
    available = {
      x: marginX,
      y,
      width: width - marginX * 2,
      height: Math.max(0.8, height - bottom - y),
    };
  }
  available = boundedFrame(available, document.canvas);
  // Commercial composition keeps the original bound copy editable at
  // opacity 0 while displaying purpose-built native visuals above it. Those
  // dormant bindings still have real geometry and must leave the image frame,
  // but they must not consume extra layout rows or shrink visible content.
  const renderedOverlapping = overlapping.filter(
    (entry) => entry.element.opacity > 0,
  );
  const layoutCount = Math.max(
    1,
    renderedOverlapping.length || overlapping.length,
  );
  const itemGap = Math.min(0.16, available.height * 0.025);
  const cellHeight = Math.max(
    0.24,
    (available.height - itemGap * Math.max(0, layoutCount - 1)) / layoutCount,
  );
  const operations: StudioOperation[] = [];
  let renderedIndex = 0;
  let dormantIndex = 0;
  overlapping.forEach((entry) => {
    const index =
      entry.element.opacity > 0
        ? renderedIndex++
        : renderedOverlapping.length
          ? dormantIndex++ % renderedOverlapping.length
          : dormantIndex++;
    operations.push({
      id: operationId(`${seed}:reflow:${entry.element.id}:frame`, 0),
      type: "update",
      actor: "ai",
      label: `为用户图片腾出安全区域：${entry.element.name}`,
      target: { kind: "element", id: entry.element.id },
      path: ["frame"],
      value: json({
        x: available.x,
        y: available.y + index * (cellHeight + itemGap),
        width: available.width,
        height: cellHeight,
      }),
    });
    if (
      entry.element.type === "timeline" &&
      available.width < available.height * 0.92 &&
      entry.element.direction !== "vertical"
    ) {
      operations.push({
        id: operationId(`${seed}:reflow:${entry.element.id}:direction`, 0),
        type: "update",
        actor: "ai",
        label: `将时间线改为纵向以适配图片主视觉：${entry.element.name}`,
        target: { kind: "element", id: entry.element.id },
        path: ["direction"],
        value: "vertical",
      });
    }
  });
  return operations;
}

function operationId(seed: string, index: number): string {
  const bytes = new TextEncoder().encode(`${seed}:${index}`);
  return `visual-op-${checksum(bytes).slice(-12)}-${index}`;
}

function json<T>(value: T): JsonValue {
  return value as unknown as JsonValue;
}

function assetRecord(asset: VisualAssetBrief): StudioAsset {
  return {
    id: asset.id,
    kind: "image",
    name: asset.name,
    source: asset.dataUrl,
    mediaType: asset.mime,
    width: asset.width,
    height: asset.height,
    checksum: asset.checksum,
    tags: [
      "uploaded",
      "user-described",
      `usage:${asset.usage}`,
      `priority:${asset.priority}`,
    ],
  };
}

function imageElement(
  asset: VisualAssetBrief,
  id: string,
  frame: StudioFrame,
  block: StudioBlock,
  composition: FrameCandidate["composition"] = "template",
): StudioImageElement {
  const zValues = block.elements.map((element) => element.zIndex);
  const background = asset.usage === "background";
  return {
    id,
    name: asset.name,
    type: "image",
    frame,
    rotation: 0,
    zIndex: background
      ? Math.min(0, ...zValues) - 1
      : Math.max(0, ...zValues) + 1,
    locked: false,
    visible: true,
    opacity: 1,
    role: background ? "background" : "body",
    source: asset.dataUrl,
    assetId: asset.id,
    fit:
      asset.usage === "logo" || asset.usage === "evidence"
        ? "contain"
        : "cover",
    crop: asset.crop,
    focalPoint: asset.focalPoint,
    altText: asset.altText || asset.userDescription,
    metadata: {
      visualAssetId: asset.id,
      userDescription: asset.userDescription,
      descriptionSource: "user",
      usage: asset.usage,
      priority: asset.priority,
      placementComposition: composition,
    },
  };
}

function imageBackdropElement(
  document: StudioDocument,
  asset: VisualAssetBrief,
  image: StudioImageElement,
  id: string,
): StudioShapeElement {
  return {
    id,
    name: `${asset.name} 主视觉衬底`,
    type: "shape",
    shape: "rounded-rectangle",
    frame: image.frame,
    rotation: 0,
    zIndex: image.zIndex - 1,
    locked: false,
    visible: true,
    opacity: 1,
    role: "decorative",
    altText: "",
    style: {
      fill: {
        type: "solid",
        color: document.theme.colors.surface,
        opacity: 0.92,
      },
      stroke: {
        color: document.theme.colors.muted,
        width: 0.7,
        opacity: 0.28,
      },
      shadow: {
        color: document.theme.colors.text,
        opacity: 0.12,
        blur: 1.4,
        offsetX: 0,
        offsetY: 0.1,
      },
      cornerRadius: 0.16,
    },
    metadata: {
      visualAssetId: asset.id,
      visualAssetBackdrop: true,
      placementComposition: "image-led",
    },
  };
}

function updateImageOperations(
  seed: string,
  asset: VisualAssetBrief,
  element: StudioImageElement,
  frame: StudioFrame,
): StudioOperation[] {
  const updated = imageElement(
    asset,
    element.id,
    frame,
    {
      id: "existing",
      name: "existing",
      kind: "media",
      frame,
      layout: "absolute",
      locked: false,
      visible: true,
      elements: [element],
    },
    "template",
  );
  const changes: Array<[string[], JsonValue, string]> = [
    [["name"], updated.name, "更新图片名称"],
    [["frame"], json(updated.frame), "移动到安全媒体区域"],
    [["source"], updated.source ?? "", "绑定完整图片数据"],
    [["assetId"], updated.assetId ?? "", "绑定可复用图片素材"],
    [["fit"], updated.fit, "匹配图片比例"],
    [["crop"], json(updated.crop), "应用用户裁切"],
    [["focalPoint"], json(updated.focalPoint), "应用用户焦点"],
    [["altText"], updated.altText ?? "", "写入图片替代文本"],
    [["role"], updated.role ?? "decorative", "设置图片语义层级"],
    [["metadata"], json(updated.metadata), "记录用户图片说明"],
  ];
  return changes.map(([path, value, label], index) => ({
    id: operationId(seed, index),
    type: "update" as const,
    actor: "ai" as const,
    label,
    target: { kind: "element" as const, id: element.id },
    path,
    value,
  }));
}

function safeAssetSlides(
  document: StudioDocument,
  asset: VisualAssetBrief,
  options: VisualAssetPlacementOptions,
): StudioSlide[] {
  const optionTargets = new Set(
    (options.targetSlideIds ?? []).filter((id) => SAFE_ID.test(id)),
  );
  const assetTargets = new Set(
    asset.scope.kind === "slides" ? asset.scope.slideIds : [],
  );
  return document.slides.filter(
    (slide) =>
      !slide.hidden &&
      (!optionTargets.size || optionTargets.has(slide.id)) &&
      (!assetTargets.size || assetTargets.has(slide.id)),
  );
}

/**
 * Produces a reviewable, deterministic proposal. It never mutates the deck.
 * Apply `proposal.operations` through `applyStudioOperations` only after the
 * user confirms the preview.
 */
export function planVisualAssetPlacements(
  document: StudioDocument,
  assets: readonly VisualAssetBrief[],
  options: VisualAssetPlacementOptions = {},
): VisualAssetPlacementProposal {
  const mode = options.mode ?? "edit";
  const maxPerSlide = Math.max(1, Math.min(6, options.maxAssetsPerSlide ?? 1));
  const replaceExistingImages =
    options.replaceExistingImages || mode === "reflow-deck";
  const allowContentReflow =
    options.allowContentReflow || mode === "new-deck" || mode === "reflow-deck";
  const preferredPlacement = options.preferredPlacement ?? "auto";
  const placements: VisualAssetPlacement[] = [];
  const elementOperations: StudioOperation[] = [];
  const newAssetRecords: StudioAsset[] = [];
  const slideUse = new Map<string, number>();

  const ordered = [...assets].sort((left, right) => {
    const weight = { required: 3, preferred: 2, optional: 1 };
    return weight[right.priority] - weight[left.priority] || left.id.localeCompare(right.id);
  });
  for (const asset of ordered) {
    const placementBase = {
      id: `placement-${asset.id}`.slice(0, 160),
      assetId: asset.id,
      assetName: asset.name,
      score: 0,
      confidence: 0,
      reasons: [] as string[],
      risks: [] as string[],
      operationIds: [] as string[],
    };
    if (asset.descriptionStatus !== "described" || !asset.userDescription.trim()) {
      placements.push({
        ...placementBase,
        status: "needs-description",
        reasons: ["需要用户先说明图片内容，系统不会猜测图像语义"],
        risks: [
          asset.descriptionStatus === "explicitly-undescribed"
            ? "用户已明确暂不说明，因此图片不会自动放置"
            : "缺少图片说明与替代文本",
        ],
      });
      continue;
    }
    const existingAsset = document.assets.find((item) => item.id === asset.id);
    if (existingAsset && existingAsset.source !== asset.dataUrl) {
      placements.push({
        ...placementBase,
        status: "blocked",
        reasons: ["项目中已有同名素材 ID"],
        risks: ["素材 ID 冲突；为避免错误替换，未生成操作"],
      });
      continue;
    }
    const existingLocations = document.slides.flatMap((slide) =>
      locatedElements(document, slide).filter(
        (entry) =>
          entry.element.type === "image" && entry.element.assetId === asset.id,
      ),
    );
    if (existingLocations.length && mode !== "reflow-deck") {
      const current = existingLocations[0];
      placements.push({
        ...placementBase,
        status: "already-placed",
        slideId: current.slide.id,
        slideName: current.slide.name,
        blockId: current.block.id,
        elementId: current.element.id,
        frame: current.element.frame,
        score: 100,
        confidence: 1,
        reasons: ["图片已在稿件中，未重复插入"],
      });
      continue;
    }

    const eligible = safeAssetSlides(document, asset, options);
    const matches = slideMatches(asset, eligible)
      .map((match) => ({
        ...match,
        score: match.score - (slideUse.get(match.slide.id) ?? 0) * 25,
      }))
      .sort((left, right) => right.score - left.score);
    let selected:
      | {
          match: SlideMatch;
          candidate: FrameCandidate;
          block: StudioBlock;
          reason: string;
        }
      | undefined;
    for (const match of matches) {
      if ((slideUse.get(match.slide.id) ?? 0) >= maxPerSlide) continue;
      let candidate = placementCandidate(
        document,
        match.slide,
        asset,
        replaceExistingImages,
        allowContentReflow,
        mode === "new-deck",
        preferredPlacement,
      );
      if (!candidate && mode === "new-deck") {
        candidate = placementCandidate(
          document,
          match.slide,
          asset,
          replaceExistingImages,
          true,
          true,
          preferredPlacement,
        );
        if (candidate)
          candidate.reason = `${candidate.reason}；新稿确认时由宿主同步重排未锁定内容`;
      }
      if (candidate) {
        selected = { match, ...candidate };
        break;
      }
    }
    if (!selected) {
      placements.push({
        ...placementBase,
        status: "blocked",
        reasons: eligible.length
          ? ["目标页面没有不遮挡内容且不触碰锁定对象的安全区域"]
          : ["素材范围内没有可见目标页面"],
        risks: ["未生成重叠或越过锁定边界的操作"],
      });
      continue;
    }

    const { match, candidate, block, reason } = selected;
    const seed = `${document.id}:${asset.id}:${match.slide.id}:${candidate.source}`;
    const elementId = candidate.replace?.element.id ?? `visual-${checksum(new TextEncoder().encode(seed)).slice(-14)}`;
    const reflowOperations =
      allowContentReflow
        ? reflowAroundVisualOperations(
            document,
            match.slide,
            candidate.frame,
            candidate.replace?.element.id,
            seed,
          )
        : [];
    const imageOperations = candidate.replace
      ? updateImageOperations(
          seed,
          asset,
          candidate.replace.element as StudioImageElement,
          candidate.frame,
        )
      : (() => {
          const image = imageElement(
            asset,
            elementId,
            candidate.frame,
            block,
            candidate.composition,
          );
          const insertions: StudioOperation[] = [];
          if (
            candidate.composition === "image-led" &&
            asset.usage !== "background" &&
            asset.usage !== "logo"
          ) {
            const backdropId = `${elementId}-backdrop`.slice(0, 160);
            insertions.push({
              id: operationId(`${seed}:backdrop`, 0),
              type: "insert",
              actor: "ai",
              label: `添加图片主视觉衬底 ${asset.name}`,
              parent: { kind: "block", id: block.id },
              index: block.elements.length,
              value: json(
                imageBackdropElement(document, asset, image, backdropId),
              ),
            });
          }
          insertions.push({
            id: operationId(`${seed}:image`, 0),
            type: "insert",
            actor: "ai",
            label: `放置图片 ${asset.name}`,
            parent: { kind: "block", id: block.id },
            index: block.elements.length + insertions.length,
            value: json(image),
          });
          return insertions;
        })();
    const operations = [...reflowOperations, ...imageOperations];
    elementOperations.push(...operations);
    if (!existingAsset && !newAssetRecords.some((item) => item.id === asset.id))
      newAssetRecords.push(assetRecord(asset));
    slideUse.set(match.slide.id, (slideUse.get(match.slide.id) ?? 0) + 1);
    const confidence = Math.max(0.52, Math.min(0.98, 0.56 + match.score / 220));
    placements.push({
      ...placementBase,
      status: "ready",
      slideId: match.slide.id,
      slideName: match.slide.name,
      blockId: block.id,
      elementId,
      frame: candidate.frame,
      score: Math.round(match.score * 10) / 10,
      confidence,
      reasons: [...match.reasons, reason],
      risks: [],
      operationIds: operations.map((operation) => operation.id),
    });
  }

  const operations: StudioOperation[] = [];
  if (newAssetRecords.length) {
    operations.push({
      id: operationId(
        `${document.id}:assets:${newAssetRecords.map((item) => item.id).join(":")}`,
        0,
      ),
      type: "update",
      actor: "ai",
      label: `保存 ${newAssetRecords.length} 张用户图片素材`,
      target: { kind: "document", id: document.id },
      path: ["assets"],
      value: json([...document.assets, ...newAssetRecords]),
    });
  }
  operations.push(...elementOperations);
  const ready = placements.filter((item) => item.status === "ready");
  const risks = placements.flatMap((item) => item.risks);
  const affectedIds = [
    ...new Set(
      ready.flatMap((item) =>
        [item.assetId, item.slideId, item.blockId, item.elementId].filter(
          (value): value is string => Boolean(value),
        ),
      ),
    ),
  ];
  return {
    id: `visual-proposal-${checksum(
      new TextEncoder().encode(
        `${document.id}:${assets.map((asset) => asset.id).join(":")}:${mode}`,
      ),
    ).slice(-14)}`,
    title: "用户图片智能放置提案",
    summary: ready.length
      ? `已为 ${ready.length} 张图片找到可解释且不遮挡的版面位置；确认后才会应用。`
      : "没有生成可安全应用的图片放置操作。",
    scope:
      options.targetSlideIds?.length ||
      assets.every((asset) => asset.scope.kind === "slides")
        ? "slide"
        : "deck",
    intent: "layout",
    affectedIds,
    operations,
    placements,
    rationale: [
      "以用户提供的图片说明匹配页面标题、正文与 visualHint",
      "优先复用模板 media 区域和空媒体板块",
      "避开锁定对象、已有内容与页面边界，并保留可撤销操作",
    ],
    risks,
    confidence: ready.length
      ? ready.reduce((sum, item) => sum + item.confidence, 0) / ready.length
      : 0,
  };
}

export function planVisualAssetPlacement(
  document: StudioDocument,
  asset: VisualAssetBrief,
  options: VisualAssetPlacementOptions = {},
): VisualAssetPlacementProposal {
  return planVisualAssetPlacements(document, [asset], options);
}
