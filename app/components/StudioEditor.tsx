"use client";

import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignStartVertical,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BarChart3,
  Blocks,
  Bot,
  Box,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  ClipboardPaste,
  Combine,
  Copy,
  Download,
  EyeOff,
  FileImage,
  FileText,
  Gauge,
  Grid3X3,
  Image as ImageIcon,
  Layers3,
  LayoutDashboard,
  LayoutTemplate,
  ListTree,
  Lock,
  Maximize2,
  MoveHorizontal,
  MoveVertical,
  Paperclip,
  Palette,
  PanelLeftClose,
  PanelRightClose,
  Presentation,
  Plus,
  Quote,
  Redo2,
  RotateCcw,
  Save,
  Search,
  Send,
  Settings2,
  Shapes,
  Sparkles,
  Square,
  Table2,
  Trash2,
  Type,
  Undo2,
  Ungroup,
  Upload,
  WandSparkles,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  adaptStudioProposal,
  buildStudioAiContext,
  createStudioProposalBase,
  isStudioProposalCurrent,
} from "@/lib/ai-studio-adapter";
import type {
  StudioAiIntent,
  StudioAiScope,
  StudioProposal,
} from "@/lib/ai-director";
import {
  applyStudioOperations,
  createStudioDocument,
  runStudioQa,
} from "@/lib/studio-core";
import {
  createComponentInstantiationOperations,
  createFindReplaceOperations,
  createImageAssetInsertion,
  createLayerStepOperations,
  createLayoutRecipeOperations,
  createNudgeOperations,
  createPasteOperations,
  createStudioClipboardPayload,
  type StudioClipboardPayload,
} from "@/lib/studio-editing";
import {
  applyStudioTextRangeStyle,
  createStudioGroupOperations,
  createStudioUngroupOperations,
  studioGroupMemberIds,
} from "@/lib/studio-interactions";
import {
  appendStudioChatMessage,
  buildStudioChatTargets,
  compactStudioChatContext,
  insertStudioChatMention,
  normalizeStudioChatMessages,
  resolveStudioChatTurn,
  studioChatMentionSuggestions,
  studioChatStorageKey,
  studioChatTargetKey,
  type StudioChatMessage,
  type StudioChatRequestMeta,
} from "@/lib/studio-chat";
import {
  coreOperationsForVisualPlacementReview,
  createStudioChatVisualPlacementReview,
} from "@/lib/studio-chat-visual-assets";
import {
  compileStudioChatAttachmentContext,
  readStudioChatAttachment,
  STUDIO_CHAT_ATTACHMENT_LIMIT,
  type StudioChatAttachment,
} from "@/lib/source-attachments";
import { fitMobileStudioZoom, STUDIO_MIN_ZOOM } from "@/lib/studio-mobile";
import { resolveStudioSlideScene } from "@/lib/studio-scene";
import {
  CHART_TYPE_LABELS,
  IMAGE_FIT_LABELS,
  SHAPE_LABELS,
  studioAiScopeLabel,
  studioAssetKindLabel,
  studioBlockKindLabel,
  studioBlockLayoutLabel,
  studioElementTypeLabel,
  studioProviderLabel,
  studioQaCodeLabel,
  studioSectionRoleLabel,
  studioSlideTypeLabel,
} from "@/lib/studio-ui-labels";
import {
  COMPONENT_RECIPES,
  LAYOUT_RECIPES,
  type StudioRecipe,
} from "@/lib/studio-catalog";
import type {
  JsonValue,
  StudioAsset,
  StudioBlock,
  StudioComponent,
  StudioDocument,
  StudioElement,
  StudioElementStyle,
  StudioFrame,
  StudioOperation,
  StudioQaReport,
  StudioSection,
  StudioSlide,
  StudioStorySection,
  StudioTarget,
  StudioTextStyle,
} from "@/lib/studio-types";
import type { DeckSlide, Template } from "@/lib/types";
import {
  StudioFindReplaceControls,
  StudioImageCropControls,
  StudioThemeComponents,
} from "./StudioAdvancedTools";
import { StudioCanvas, StudioCanvasThumbnail } from "./StudioCanvas";
import { StudioPlaybackOverlay } from "./StudioPlayback";
import { VisualAssetWorkbench } from "./VisualAssetWorkbench";
import type {
  VisualAssetBrief,
  VisualAssetPlacementProposal,
} from "@/lib/visual-assets";
import { isVisualAssetPlacementInstruction } from "@/lib/visual-assets";

export type StudioToast = {
  title: string;
  message: string;
  tone?: "success" | "warning" | "error";
};

export interface StudioProviderSettings {
  provider: "local" | "deepseek" | "openai" | "compatible" | "codex-bridge";
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs?: number;
  reasoningEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max";
  reasoningMode?: "standard" | "pro";
}

export interface StudioEditorProps {
  document: StudioDocument;
  template: Template;
  provider: StudioProviderSettings;
  exporting: boolean;
  autoSaveEnabled: boolean;
  onChange: (document: StudioDocument) => void;
  onSave: () => void;
  onBack: () => void;
  onExport: (qa: StudioQaReport) => void;
  onOpenTemplateDesigner: () => void;
  onNotify: (toast: StudioToast) => void;
  saveStatus?: ReactNode;
}

type LeftTab = "slides" | "story" | "layers" | "insert";
type RightTab = "design" | "ai" | "qa";

type LocatedSelection = {
  kind: StudioTarget["kind"];
  id?: string;
  slide?: StudioSlide;
  section?: StudioSection;
  block?: StudioBlock;
  element?: StudioElement;
};

type ProposalState = {
  value: StudioProposal;
  provider: string;
  selectedOperationIds: Set<string>;
  baseUpdatedAt: string;
  baseHash: string;
  boundary: {
    scope: StudioAiScope;
    selection: ReturnType<typeof buildStudioAiContext>["selection"];
  };
  /** Local-only core operations keyed by their safe, text-only review row. */
  directOperationsByReviewId?: Record<string, StudioOperation[]>;
};

const AI_INTENTS: Array<{
  id: StudioAiIntent;
  label: string;
  description: string;
}> = [
  { id: "rewrite", label: "重写", description: "重写为结论先行的演示文案" },
  { id: "shorten", label: "精简", description: "压缩文字，保留核心意思" },
  { id: "expand", label: "扩写", description: "补充论证和行动含义" },
  { id: "tone", label: "调整语气", description: "适配受众与品牌表达" },
  { id: "translate", label: "翻译", description: "翻译并做演示场景本地化" },
  { id: "summarize", label: "提炼结论", description: "凝练单一核心 takeaway" },
  { id: "layout", label: "智能排版", description: "根据内容关系重排元素" },
  { id: "style", label: "视觉优化", description: "应用品牌化视觉令牌" },
  {
    id: "data-to-visual",
    label: "数据转图表",
    description: "只用已有数字创建原生图表",
  },
  { id: "critique", label: "专业审阅", description: "添加可定位的设计批评" },
  { id: "fix-all", label: "修复问题", description: "生成全稿 QA 修复提案" },
  { id: "create", label: "新增内容", description: "在当前叙事位置补充内容" },
];

const ELEMENT_TOOLS: Array<{
  type: StudioElement["type"];
  label: string;
  icon: React.ReactNode;
}> = [
  { type: "text", label: "文本", icon: <Type size={16} /> },
  { type: "shape", label: "形状", icon: <Shapes size={16} /> },
  { type: "image", label: "图片", icon: <ImageIcon size={16} /> },
  { type: "icon", label: "图标", icon: <Sparkles size={16} /> },
  { type: "metric", label: "指标", icon: <Gauge size={16} /> },
  { type: "chart", label: "图表", icon: <BarChart3 size={16} /> },
  { type: "table", label: "表格", icon: <Table2 size={16} /> },
  { type: "timeline", label: "时间线", icon: <MoveHorizontal size={16} /> },
  { type: "quote", label: "引语", icon: <Quote size={16} /> },
];

function uid(prefix: string): string {
  const entropy =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 12)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  return `${prefix}-${entropy}`;
}

function asJson(value: unknown): JsonValue {
  return JSON.parse(JSON.stringify(value)) as JsonValue;
}

function hex(value: string | undefined, fallback = "000000"): string {
  const normalized = (value ?? "").replace(/^#/, "").trim();
  return /^[0-9a-f]{6}$/i.test(normalized)
    ? normalized.toUpperCase()
    : fallback;
}

function locate(
  document: StudioDocument,
  target: StudioTarget,
): LocatedSelection {
  if (target.kind === "document") return { kind: "document", id: document.id };
  if (target.kind === "theme") return { kind: "theme", id: document.theme.id };
  for (const slide of document.slides) {
    if (target.kind === "slide" && slide.id === target.id)
      return { kind: "slide", id: slide.id, slide };
    for (const section of slide.sections) {
      if (target.kind === "section" && section.id === target.id)
        return { kind: "section", id: section.id, slide, section };
      for (const block of section.blocks) {
        if (target.kind === "block" && block.id === target.id)
          return { kind: "block", id: block.id, slide, section, block };
        const element = block.elements.find((item) => item.id === target.id);
        if (target.kind === "element" && element)
          return {
            kind: "element",
            id: element.id,
            slide,
            section,
            block,
            element,
          };
      }
    }
  }
  return { kind: "document", id: document.id };
}

function containingBlock(slide: StudioSlide): StudioBlock | undefined {
  const blocks = slide.sections
    .filter((section) => !section.locked)
    .flatMap((section) => section.blocks);
  return (
    blocks.find(
      (block) =>
        !block.locked &&
        ["content", "media", "data", "custom"].includes(block.kind),
    ) ??
    blocks.find((block) => !block.locked)
  );
}

function readImageDimensions(
  source: string,
): Promise<{ width: number; height: number } | undefined> {
  return new Promise((resolve) => {
    const image = new window.Image();
    image.onload = () =>
      resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => resolve(undefined);
    image.src = source;
  });
}

function textStyle(
  document: StudioDocument,
  role: "title" | "body" | "caption" = "body",
): StudioTextStyle {
  return {
    fontFamily:
      role === "title"
        ? document.theme.fonts.heading
        : document.theme.fonts.body,
    fontSize: role === "title" ? 28 : role === "caption" ? 13 : 18,
    color:
      role === "caption"
        ? document.theme.colors.muted
        : document.theme.colors.text,
    bold: role === "title",
    lineHeight: role === "title" ? 1.05 : 1.25,
    align: "left",
    verticalAlign: "middle",
    overflow: "shrink",
  };
}

function baseElement(
  document: StudioDocument,
  type: StudioElement["type"],
  offset = 0,
): Omit<StudioElement, "type"> & { type: StudioElement["type"] } {
  return {
    id: uid(`element-${type}`),
    name: ELEMENT_TOOLS.find((tool) => tool.type === type)?.label ?? type,
    type,
    frame: {
      x: 1 + offset * 0.25,
      y: 1.65 + offset * 0.2,
      width: 4.8,
      height: 1.15,
    },
    rotation: 0,
    zIndex: 20 + offset,
    locked: false,
    visible: true,
    opacity: 1,
    style: { fill: { type: "none" } },
  } as Omit<StudioElement, "type"> & { type: StudioElement["type"] };
}

function newElement(
  document: StudioDocument,
  type: StudioElement["type"],
  offset = 0,
): StudioElement {
  const base = baseElement(document, type, offset);
  switch (type) {
    case "text":
      return {
        ...base,
        type,
        role: "body",
        tokenBindings: { textColor: "text", fontFamily: "body" },
        text: "输入你的文字",
        textStyle: textStyle(document),
      };
    case "shape":
      return {
        ...base,
        type,
        name: "圆角矩形",
        tokenBindings: {
          fillColor: "primary",
          textColor: "background",
          fontFamily: "body",
        },
        shape: "rounded-rectangle",
        text: "",
        textStyle: textStyle(document),
        style: {
          fill: {
            type: "solid",
            color: document.theme.colors.primary,
            opacity: 1,
          },
          cornerRadius: 0.12,
        },
      };
    case "image":
      return {
        ...base,
        type,
        name: "图片",
        frame: { ...base.frame, width: 5.4, height: 3.2 },
        fit: "cover",
        altText: "待补充图片描述",
        style: {
          fill: { type: "solid", color: document.theme.colors.surface },
        },
      };
    case "icon":
      return {
        ...base,
        type,
        name: "图标",
        tokenBindings: { iconColor: "primary" },
        frame: { ...base.frame, width: 0.8, height: 0.8 },
        icon: "✦",
        color: document.theme.colors.primary,
      };
    case "metric":
      return {
        ...base,
        type,
        name: "关键指标",
        tokenBindings: {
          textColor: "primary",
          fontFamily: "heading",
          fillColor: "surface",
        },
        frame: { ...base.frame, width: 3.1, height: 1.8 },
        value: "38%",
        label: "关键指标",
        change: "+8%",
        trend: "up",
        valueStyle: {
          ...textStyle(document, "title"),
          fontSize: 36,
          color: document.theme.colors.primary,
        },
        labelStyle: { ...textStyle(document, "caption"), fontSize: 15 },
        style: {
          fill: { type: "solid", color: document.theme.colors.surface },
          cornerRadius: 0.16,
        },
      };
    case "chart":
      return {
        ...base,
        type,
        name: "可编辑图表",
        frame: { ...base.frame, width: 7.1, height: 3.8 },
        chartType: "column",
        categories: ["Q1", "Q2", "Q3", "Q4"],
        series: [{ name: "业务指标", values: [42, 58, 71, 86] }],
        showLegend: false,
        showLabels: true,
      };
    case "table":
      return {
        ...base,
        type,
        name: "可编辑表格",
        frame: { ...base.frame, width: 7.2, height: 3.5 },
        columns: [
          { key: "item", label: "项目" },
          { key: "owner", label: "负责人" },
          { key: "status", label: "状态" },
        ],
        rows: [
          {
            item: { value: "关键行动" },
            owner: { value: "负责人" },
            status: { value: "进行中" },
          },
          {
            item: { value: "下一里程碑" },
            owner: { value: "团队" },
            status: { value: "待开始" },
          },
        ],
        headerVisible: true,
        striped: true,
      };
    case "timeline":
      return {
        ...base,
        type,
        name: "时间线",
        frame: { ...base.frame, width: 9.8, height: 2.2 },
        direction: "horizontal",
        items: [
          {
            id: uid("milestone"),
            label: "启动",
            date: "阶段 1",
            status: "past",
          },
          {
            id: uid("milestone"),
            label: "验证",
            date: "阶段 2",
            status: "current",
          },
          {
            id: uid("milestone"),
            label: "扩展",
            date: "阶段 3",
            status: "future",
          },
        ],
      };
    case "quote":
      return {
        ...base,
        type,
        name: "引语",
        tokenBindings: { textColor: "text", fontFamily: "heading" },
        frame: { ...base.frame, width: 9.4, height: 2.4 },
        quote: "一句值得被记住的话。",
        attribution: "署名",
        quoteStyle: {
          ...textStyle(document, "title"),
          fontSize: 25,
          italic: true,
        },
        attributionStyle: textStyle(document, "caption"),
      };
  }
}

function elementIcon(type: StudioElement["type"], size = 14): React.ReactNode {
  switch (type) {
    case "text":
      return <Type size={size} />;
    case "shape":
      return <Shapes size={size} />;
    case "image":
      return <ImageIcon size={size} />;
    case "icon":
      return <Sparkles size={size} />;
    case "chart":
      return <BarChart3 size={size} />;
    case "table":
      return <Table2 size={size} />;
    case "timeline":
      return <MoveHorizontal size={size} />;
    case "metric":
      return <Gauge size={size} />;
    case "quote":
      return <Quote size={size} />;
  }
}

function valuePreview(value: unknown): string {
  if (value === undefined) return "（删除）";
  if (Array.isArray(value)) return value.join("；");
  if (typeof value === "object" && value !== null) return JSON.stringify(value);
  return String(value);
}

function selectionTarget(selection: LocatedSelection): StudioTarget {
  return { kind: selection.kind, id: selection.id };
}

class StudioAiResponseError extends Error {
  readonly code?: string;
  readonly retryable: boolean;

  constructor(message: string, code?: string, retryable = false) {
    super(message);
    this.name = "StudioAiResponseError";
    this.code = code;
    this.retryable = retryable;
  }
}

function studioAiRecoveryMessage(error: unknown): string {
  if (!(error instanceof StudioAiResponseError)) {
    return error instanceof Error ? error.message : "请稍后重试。";
  }
  const advice: Record<string, string> = {
    PROVIDER_API_KEY_MISSING: "请到“设置 → AI 与模型”填写密钥并测试连接。",
    PROVIDER_AUTH_FAILED: "请检查 API Key 是否正确、有效且属于当前服务商。",
    PROVIDER_BALANCE_INSUFFICIENT: "请先补充账户余额，或切换到仍有额度的模型。",
    PROVIDER_RATE_LIMITED: "服务正在限流，请稍后手动重试；本次不会自动再次扣费。",
    PROVIDER_TIMEOUT: "服务响应超时，请缩小到单页或单个元素后手动重试。",
    PROVIDER_UNAVAILABLE: "模型服务暂时不可用，请稍后手动重试。",
    PROVIDER_NETWORK_ERROR: "无法连接模型服务，请检查网络和服务地址。",
    PROVIDER_OUTPUT_TRUNCATED: "请缩小作用范围或缩短指令后手动重试。",
    PROVIDER_PROPOSAL_EMPTY: "请明确要修改的页面或元素，并说明期望结果。",
    PROVIDER_TARGET_MISMATCH: "AI 试图修改当前选择之外的对象；请重新选择目标后再试。",
    PROVIDER_SCOPE_MISMATCH: "AI 试图超出当前作用范围；请缩小范围后再试。",
    PROVIDER_SCHEMA_MISMATCH: "模型结果未能安全转换为修改提案；请手动重试当前请求。",
  };
  const recovery = error.code ? advice[error.code] : undefined;
  return recovery && !error.message.includes(recovery)
    ? `${error.message} ${recovery}`
    : error.message;
}

async function requestStudioAiProposal({
  document,
  target,
  scope,
  intent,
  instruction,
  provider,
  signal,
  conversationContext,
  attachmentContext,
}: {
  document: StudioDocument;
  target: StudioTarget;
  scope: StudioAiScope;
  intent: StudioAiIntent;
  instruction: string;
  provider: StudioProviderSettings;
  signal?: AbortSignal;
  conversationContext?: string;
  attachmentContext?: string;
}): Promise<ProposalState> {
  const base = createStudioProposalBase(document);
  const context = buildStudioAiContext(document, target, scope);
  const attachmentBudget = attachmentContext ? 10_000 : 0;
  const contextSummary = [
    context.contextSummary.slice(0, 18_000 - attachmentBudget),
    conversationContext?.slice(0, 1_800),
    attachmentContext?.slice(0, attachmentBudget),
  ]
    .filter(Boolean)
    .join("\n\n")
    .slice(0, 20_000);
  const request = {
    scope,
    intent,
    instruction,
    ...context,
    contextSummary,
    audience: {
      description: document.generation.audience,
      knowledgeLevel: "mixed" as const,
      desiredDecision: document.generation.desiredOutcome,
      objections: [],
    },
    durationMinutes: Math.max(1, Math.round(document.slides.length * 1.3)),
    profile: {
      language: document.language.startsWith("en")
        ? ("en-US" as const)
        : ("zh-CN" as const),
      tone: document.generation.tone,
      creativity: 0.45,
      density:
        document.generation.contentDensity === "low"
          ? ("airy" as const)
          : document.generation.contentDensity === "high"
            ? ("dense" as const)
            : ("balanced" as const),
      narrativeStyle: "executive" as const,
      visualStyle: document.generation.visualStyle,
      accessibility:
        document.generation.accessibility.minContrastRatio >= 7
          ? ("high-contrast" as const)
          : ("standard" as const),
      speakerNotes: document.generation.includeSpeakerNotes,
      chartPreference: "auto" as const,
    },
    provider: provider.provider,
    providerConfig: {
      ...(provider.baseUrl ? { baseUrl: provider.baseUrl } : {}),
      ...(provider.model ? { model: provider.model } : {}),
      ...(provider.timeoutMs ? { timeoutMs: provider.timeoutMs } : {}),
      ...(provider.provider === "openai" && provider.reasoningEffort
        ? { reasoningEffort: provider.reasoningEffort }
        : {}),
      ...(provider.provider === "openai" && provider.reasoningMode === "pro"
        ? { reasoningMode: "pro" as const }
        : {}),
    },
  };
  const response = await fetch("/api/studio/ai", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(provider.apiKey ? { "x-ai-api-key": provider.apiKey } : {}),
    },
    body: JSON.stringify(request),
    signal,
  });
  const payload = (await response.json()) as {
    proposal?: StudioProposal;
    provider?: string;
    error?: string;
    code?: string;
    retryable?: boolean;
  };
  if (!response.ok || !payload.proposal)
    throw new StudioAiResponseError(
      payload.error || "AI 没有返回有效提案",
      payload.code,
      Boolean(payload.retryable),
    );
  const boundary = { scope, selection: context.selection };
  const reconciled = adaptStudioProposal(
    document,
    payload.proposal,
    boundary,
  );
  const preview = {
    ...reconciled.preview,
    risks: [
      ...new Set([
        ...reconciled.preview.risks,
        ...reconciled.warnings,
      ]),
    ],
  };
  return {
    value: preview,
    provider: payload.provider || "local",
    selectedOperationIds: new Set(
      preview.operations.map((operation) => operation.id),
    ),
    boundary,
    ...base,
  };
}

type PersistedStudioHistory = {
  past: StudioDocument[];
  future: StudioDocument[];
};

function historyStorageKey(documentId: string): string {
  return `chenguang:studio-history:${documentId}`;
}

function loadStudioHistory(documentId: string): PersistedStudioHistory {
  if (typeof window === "undefined") return { past: [], future: [] };
  try {
    const raw = window.sessionStorage.getItem(historyStorageKey(documentId));
    if (!raw) return { past: [], future: [] };
    const parsed = JSON.parse(raw) as Partial<PersistedStudioHistory>;
    return {
      past: Array.isArray(parsed.past) ? parsed.past.slice(-20) : [],
      future: Array.isArray(parsed.future) ? parsed.future.slice(0, 20) : [],
    };
  } catch {
    return { past: [], future: [] };
  }
}

function persistStudioHistory(
  documentId: string,
  history: PersistedStudioHistory,
): boolean {
  if (typeof window === "undefined") return true;
  const write = (limit: number) =>
    window.sessionStorage.setItem(
      historyStorageKey(documentId),
      JSON.stringify({
        past: history.past.slice(-limit),
        future: history.future.slice(0, limit),
      }),
    );
  try {
    write(20);
    return true;
  } catch {
    try {
      write(5);
      return true;
    } catch {
      return false;
    }
  }
}

function PanelHeader({
  icon,
  title,
  subtitle,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle?: string;
}) {
  return (
    <div className="studio-panel-heading">
      <span>{icon}</span>
      <div>
        <b>{title}</b>
        {subtitle ? <small>{subtitle}</small> : null}
      </div>
    </div>
  );
}

function InspectorField({
  label,
  children,
  hint,
}: {
  label: string;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <label className="inspector-field">
      <span>{label}</span>
      {children}
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}

function HexColorControl({
  value,
  fallback = "000000",
  ariaLabel,
  compact = false,
  onCommit,
}: {
  value?: string;
  fallback?: string;
  ariaLabel: string;
  compact?: boolean;
  onCommit: (value: string) => void;
}) {
  const normalized = hex(value, fallback);
  const [draft, setDraft] = useState(normalized);
  const [dirty, setDirty] = useState(false);
  const displayedValue = dirty ? draft : normalized;
  const commitDraft = () => {
    const candidate = draft.replace(/^#/, "").trim();
    if (/^[0-9a-f]{6}$/i.test(candidate)) onCommit(candidate.toUpperCase());
    setDraft(normalized);
    setDirty(false);
  };
  return (
    <div className={compact ? "compact-color" : "color-input"}>
      <input
        type="color"
        aria-label={`${ariaLabel}取色器`}
        value={`#${normalized}`}
        onChange={(event) => onCommit(hex(event.target.value, fallback))}
      />
      <input
        aria-label={ariaLabel}
        value={displayedValue}
        maxLength={7}
        spellCheck={false}
        onChange={(event) => {
          setDraft(event.target.value);
          setDirty(true);
        }}
        onBlur={commitDraft}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            setDraft(normalized);
            setDirty(false);
          }
        }}
      />
    </div>
  );
}

function NumberInput({
  value,
  onChange,
  min = -100,
  max = 100,
  step = 0.05,
}: {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
}) {
  const normalized = String(Number(value.toFixed(3)));
  const [draft, setDraft] = useState(normalized);
  const [dirty, setDirty] = useState(false);
  const displayedValue = dirty ? draft : normalized;
  const commitDraft = () => {
    const candidate = Number(draft);
    if (Number.isFinite(candidate)) {
      const next = Math.min(max, Math.max(min, candidate));
      if (next !== value) onChange(next);
      setDraft(String(Number(next.toFixed(3))));
    } else setDraft(normalized);
    setDirty(false);
  };
  return (
    <input
      type="number"
      value={displayedValue}
      min={min}
      max={max}
      step={step}
      onChange={(event) => {
        setDraft(event.target.value);
        setDirty(true);
      }}
      onBlur={commitDraft}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        } else if (event.key === "Escape") {
          setDraft(normalized);
          setDirty(false);
        }
      }}
    />
  );
}

function PropertyInspector({
  document,
  selection,
  onUpdate,
  onUpdateMany,
  onDelete,
  onDuplicate,
  onReplaceImage,
  onOpenTemplateDesigner,
}: {
  document: StudioDocument;
  selection: LocatedSelection;
  onUpdate: (
    target: StudioTarget,
    path: string[],
    value: JsonValue,
    label: string,
  ) => void;
  onUpdateMany: (
    target: StudioTarget,
    changes: Array<{ path: string[]; value: JsonValue }>,
    label: string,
  ) => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onReplaceImage: (elementId: string, file: File) => void;
  onOpenTemplateDesigner: () => void;
}) {
  const target: StudioTarget = { kind: selection.kind, id: selection.id };
  const update = (path: string[], value: unknown, label = "修改属性") =>
    onUpdate(target, path, asJson(value), label);
  const updateMany = (
    changes: Array<{ path: string[]; value: unknown }>,
    label = "修改属性",
  ) =>
    onUpdateMany(
      target,
      changes.map((change) => ({
        path: change.path,
        value: asJson(change.value),
      })),
      label,
    );
  const element = selection.element;
  if (selection.kind === "document" || selection.kind === "theme")
    return (
      <div className="inspector-scroll">
        <PanelHeader
          icon={<LayoutDashboard size={17} />}
          title="演示文稿"
          subtitle="全局策略与设计系统"
        />
        <div className="inspector-section">
          <h3>文档信息</h3>
          <InspectorField label="标题">
            <input
              value={document.title}
              onChange={(event) =>
                onUpdate(
                  { kind: "document", id: document.id },
                  ["title"],
                  event.target.value,
                  "修改文档标题",
                )
              }
            />
          </InspectorField>
          <InspectorField label="副标题">
            <textarea
              rows={3}
              value={document.subtitle || ""}
              onChange={(event) =>
                onUpdate(
                  { kind: "document", id: document.id },
                  ["subtitle"],
                  event.target.value,
                  "修改副标题",
                )
              }
            />
          </InspectorField>
        </div>
        <div className="inspector-section">
          <h3>生成策略</h3>
          <InspectorField label="目标受众">
            <input
              value={document.generation.audience}
              onChange={(event) =>
                onUpdate(
                  { kind: "document", id: document.id },
                  ["generation", "audience"],
                  event.target.value,
                  "修改受众",
                )
              }
            />
          </InspectorField>
          <InspectorField label="核心结论">
            <textarea
              rows={4}
              value={document.generation.centralTakeaway}
              onChange={(event) =>
                onUpdate(
                  { kind: "document", id: document.id },
                  ["generation", "centralTakeaway"],
                  event.target.value,
                  "修改核心结论",
                )
              }
            />
          </InspectorField>
          <InspectorField label="表达语气">
            <input
              value={document.generation.tone}
              onChange={(event) =>
                onUpdate(
                  { kind: "document", id: document.id },
                  ["generation", "tone"],
                  event.target.value,
                  "修改语气",
                )
              }
            />
          </InspectorField>
        </div>
        <div className="inspector-section">
          <h3>网页放映</h3>
          <label className="inspector-check">
            <input
              type="checkbox"
              checked={document.playback.autoAdvance}
              onChange={(event) =>
                onUpdate(
                  { kind: "document", id: document.id },
                  ["playback", "autoAdvance"],
                  event.target.checked,
                  "切换自动播放",
                )
              }
            />
            自动翻页
          </label>
          <InspectorField label="每页停留（秒）">
            <NumberInput
              value={document.playback.autoAdvanceSeconds}
              min={1}
              max={300}
              step={0.5}
              onChange={(value) =>
                onUpdate(
                  { kind: "document", id: document.id },
                  ["playback", "autoAdvanceSeconds"],
                  value,
                  "修改自动翻页间隔",
                )
              }
            />
          </InspectorField>
          <label className="inspector-check">
            <input
              type="checkbox"
              checked={document.playback.loop}
              onChange={(event) =>
                onUpdate(
                  { kind: "document", id: document.id },
                  ["playback", "loop"],
                  event.target.checked,
                  "切换循环放映",
                )
              }
            />
            循环播放
          </label>
          <label className="inspector-check">
            <input
              type="checkbox"
              checked={document.playback.showSpeakerNotes}
              onChange={(event) =>
                onUpdate(
                  { kind: "document", id: document.id },
                  ["playback", "showSpeakerNotes"],
                  event.target.checked,
                  "切换放映备注",
                )
              }
            />
            放映时默认显示讲者备注
          </label>
        </div>
        <button
          className="open-template-designer"
          onClick={onOpenTemplateDesigner}
        >
          <Palette size={17} />
          <span>
            <b>打开模板设计器</b>
            <small>主题、母版、版式、组件与品牌规则</small>
          </span>
          <ArrowRight size={16} />
        </button>
      </div>
    );
  if (selection.slide && selection.kind === "slide")
    return (
      <div className="inspector-scroll">
        <PanelHeader
          icon={<FileText size={17} />}
          title="页面属性"
          subtitle={`${studioSlideTypeLabel(selection.slide.type)} · ${selection.slide.elements.length} 个元素`}
        />
        <div className="inspector-section">
          <InspectorField label="页面名称">
            <input
              value={selection.slide.name}
              onChange={(event) =>
                update(["name"], event.target.value, "重命名页面")
              }
            />
          </InspectorField>
          <div className="inspector-two">
            <InspectorField label="版式">
              <select
                value={selection.slide.layoutId}
                onChange={(event) =>
                  update(["layoutId"], event.target.value, "切换版式")
                }
              >
                {document.theme.layouts.map((layout) => (
                  <option value={layout.id} key={layout.id}>
                    {layout.name}
                  </option>
                ))}
              </select>
            </InspectorField>
            <InspectorField label="页面类型">
              <select
                value={selection.slide.type}
                onChange={(event) =>
                  update(["type"], event.target.value, "切换页面类型")
                }
                disabled
              >
                <option value={selection.slide.type}>
                  {studioSlideTypeLabel(selection.slide.type)}
                </option>
              </select>
            </InspectorField>
          </div>
          <InspectorField label="背景色">
            <HexColorControl
              value={selection.slide.background?.color}
              fallback="FFFFFF"
              ariaLabel="页面背景色"
              onCommit={(value) =>
                update(["background", "color"], value, "修改背景色")
              }
            />
          </InspectorField>
          <InspectorField label="讲者备注">
            <textarea
              rows={8}
              value={selection.slide.notes}
              onChange={(event) =>
                update(["notes"], event.target.value, "修改讲者备注")
              }
            />
          </InspectorField>
          <label className="inspector-check">
            <input
              type="checkbox"
              checked={selection.slide.hidden}
              onChange={(event) =>
                update(["hidden"], event.target.checked, "隐藏页面")
              }
            />
            <span>放映时隐藏此页</span>
          </label>
          <div className="inspector-two">
            <InspectorField label="页面切换">
              <select
                value={selection.slide.transition?.type ?? "none"}
                onChange={(event) =>
                  update(
                    ["transition", "type"],
                    event.target.value,
                    "修改页面切换效果",
                  )
                }
              >
                <option value="none">无</option>
                <option value="fade">淡化</option>
                <option value="push">推进</option>
                <option value="wipe">擦除</option>
              </select>
            </InspectorField>
            <InspectorField label="时长（毫秒）">
              <NumberInput
                value={selection.slide.transition?.durationMs ?? 550}
                min={0}
                max={10_000}
                step={50}
                onChange={(value) =>
                  update(
                    ["transition", "durationMs"],
                    value,
                    "修改页面切换时长",
                  )
                }
              />
            </InspectorField>
          </div>
          <InspectorField label="切换方向">
            <select
              value={selection.slide.transition?.direction ?? "right"}
              onChange={(event) =>
                update(
                  ["transition", "direction"],
                  event.target.value,
                  "修改页面切换方向",
                )
              }
              disabled={
                !["push", "wipe"].includes(
                  selection.slide.transition?.type ?? "none",
                )
              }
            >
              <option value="left">从左</option>
              <option value="right">从右</option>
              <option value="up">从上</option>
              <option value="down">从下</option>
            </select>
          </InspectorField>
          <div className="studio-capability-boundary">
            <b>动态效果的导出边界</b>
            <p>
              上述切换会在 Studio 网页放映中播放，并可撤销、保存和再次编辑。当前可编辑 PPTX 导出仍为静态对象；QA 与导入报告会明确标注，不伪称 PowerPoint 原生动画兼容。
            </p>
          </div>
        </div>
        <div className="inspector-object-actions">
          <button onClick={onDuplicate}>
            <Copy size={15} />
            复制页面
          </button>
          <button className="danger" onClick={onDelete}>
            <Trash2 size={15} />
            删除页面
          </button>
        </div>
      </div>
    );
  if (selection.section && selection.kind === "section")
    return (
      <div className="inspector-scroll">
        <PanelHeader
          icon={<ListTree size={17} />}
          title="区块组"
          subtitle={`${selection.section.blocks.length} 个板块`}
        />
        <div className="inspector-section">
          <InspectorField label="名称">
            <input
              value={selection.section.name}
              onChange={(event) =>
                update(["name"], event.target.value, "重命名区块组")
              }
            />
          </InspectorField>
          <InspectorField label="叙事角色">
            <select
              value={selection.section.role}
              onChange={(event) =>
                update(["role"], event.target.value, "修改区块角色")
              }
            >
              {([
                "hero",
                "content",
                "evidence",
                "transition",
                "closing",
                "custom",
              ] as const).map((role) => (
                <option key={role} value={role}>
                  {studioSectionRoleLabel(role)}
                </option>
              ))}
            </select>
          </InspectorField>
          <label className="inspector-check">
            <input
              type="checkbox"
              checked={selection.section.locked}
              onChange={(event) =>
                update(["locked"], event.target.checked, "锁定区块组")
              }
            />
            锁定区块组
          </label>
          <label className="inspector-check">
            <input
              type="checkbox"
              checked={selection.section.visible}
              onChange={(event) =>
                update(["visible"], event.target.checked, "切换区块组可见性")
              }
            />
            显示区块组
          </label>
        </div>
        <div className="inspector-object-actions">
          <button onClick={onDuplicate}>
            <Copy size={15} />
            复制
          </button>
          <button className="danger" onClick={onDelete}>
            <Trash2 size={15} />
            删除
          </button>
        </div>
      </div>
    );
  if (selection.block && selection.kind === "block")
    return (
      <div className="inspector-scroll">
        <PanelHeader
          icon={<Box size={17} />}
          title="板块属性"
          subtitle={`${selection.block.elements.length} 个元素`}
        />
        <div className="inspector-section">
          <InspectorField label="名称">
            <input
              value={selection.block.name}
              onChange={(event) =>
                update(["name"], event.target.value, "重命名板块")
              }
            />
          </InspectorField>
          <div className="inspector-two">
            <InspectorField label="板块类型">
              <select
                value={selection.block.kind}
                onChange={(event) =>
                  update(["kind"], event.target.value, "修改板块类型")
                }
              >
                {([
                  "header",
                  "content",
                  "media",
                  "data",
                  "footer",
                  "group",
                  "custom",
                ] as const).map((kind) => (
                  <option key={kind} value={kind}>
                    {studioBlockKindLabel(kind)}
                  </option>
                ))}
              </select>
            </InspectorField>
            <InspectorField label="内部布局">
              <select
                value={selection.block.layout}
                onChange={(event) =>
                  update(["layout"], event.target.value, "修改板块布局")
                }
              >
                {(["absolute", "horizontal", "vertical", "grid"] as const).map(
                  (layout) => (
                    <option key={layout} value={layout}>
                      {studioBlockLayoutLabel(layout)}
                    </option>
                  ),
                )}
              </select>
            </InspectorField>
          </div>
          <FrameEditor
            frame={selection.block.frame}
            onChange={(field, value) =>
              update(["frame", field], value, "调整板块位置")
            }
          />
          <label className="inspector-check">
            <input
              type="checkbox"
              checked={selection.block.locked}
              onChange={(event) =>
                update(["locked"], event.target.checked, "锁定板块")
              }
            />
            锁定板块
          </label>
          <label className="inspector-check">
            <input
              type="checkbox"
              checked={selection.block.visible}
              onChange={(event) =>
                update(["visible"], event.target.checked, "切换板块可见性")
              }
            />
            显示板块
          </label>
        </div>
        <div className="inspector-object-actions">
          <button onClick={onDuplicate}>
            <Copy size={15} />
            复制
          </button>
          <button className="danger" onClick={onDelete}>
            <Trash2 size={15} />
            删除
          </button>
        </div>
      </div>
    );
  if (!element) return null;
  const style = element.style ?? {};
  return (
    <div className="inspector-scroll">
      <PanelHeader
        icon={elementIcon(element.type, 17)}
        title={element.name}
        subtitle={`${studioElementTypeLabel(element.type)} · ${element.id.slice(-8)}`}
      />
      <div className="inspector-section">
        <h3>对象</h3>
        <InspectorField label="图层名称">
          <input
            value={element.name}
            onChange={(event) =>
              update(["name"], event.target.value, "重命名元素")
            }
          />
        </InspectorField>
        <FrameEditor
          frame={element.frame}
          onChange={(field, value) =>
            update(["frame", field], value, "调整元素位置")
          }
        />
        <div className="inspector-two">
          <InspectorField label="旋转">
            <NumberInput
              value={element.rotation}
              min={-360}
              max={360}
              step={1}
              onChange={(value) => update(["rotation"], value, "旋转元素")}
            />
          </InspectorField>
          <InspectorField label="透明度">
            <NumberInput
              value={Math.round(element.opacity * 100)}
              min={0}
              max={100}
              step={1}
              onChange={(value) =>
                update(["opacity"], value / 100, "调整透明度")
              }
            />
          </InspectorField>
        </div>
        <div className="inspector-two">
          <label className="inspector-check">
            <input
              type="checkbox"
              checked={element.locked}
              onChange={(event) =>
                update(["locked"], event.target.checked, "锁定元素")
              }
            />
            锁定
          </label>
          <label className="inspector-check">
            <input
              type="checkbox"
              checked={element.visible}
              onChange={(event) =>
                update(["visible"], event.target.checked, "切换可见性")
              }
            />
            显示
          </label>
        </div>
      </div>
      <div className="inspector-section">
        <h3>对象入场（网页放映）</h3>
        <div className="inspector-two">
          <InspectorField label="效果">
            <select
              value={element.entrance?.type ?? "none"}
              onChange={(event) =>
                update(
                  ["entrance", "type"],
                  event.target.value,
                  "修改对象入场效果",
                )
              }
            >
              <option value="none">无</option>
              <option value="appear">出现</option>
              <option value="fade">淡入</option>
              <option value="float-in">浮入</option>
            </select>
          </InspectorField>
          <InspectorField label="方向">
            <select
              value={element.entrance?.direction ?? "up"}
              onChange={(event) =>
                update(
                  ["entrance", "direction"],
                  event.target.value,
                  "修改对象入场方向",
                )
              }
              disabled={element.entrance?.type !== "float-in"}
            >
              <option value="left">从左</option>
              <option value="right">从右</option>
              <option value="up">从上</option>
              <option value="down">从下</option>
            </select>
          </InspectorField>
        </div>
        <div className="inspector-two">
          <InspectorField label="时长（毫秒）">
            <NumberInput
              value={element.entrance?.durationMs ?? 500}
              min={0}
              max={10_000}
              step={50}
              onChange={(value) =>
                update(
                  ["entrance", "durationMs"],
                  value,
                  "修改对象入场时长",
                )
              }
            />
          </InspectorField>
          <InspectorField label="延迟（毫秒）">
            <NumberInput
              value={element.entrance?.delayMs ?? 0}
              min={0}
              max={60_000}
              step={50}
              onChange={(value) =>
                update(
                  ["entrance", "delayMs"],
                  value,
                  "修改对象入场延迟",
                )
              }
            />
          </InspectorField>
        </div>
        <small className="inspector-help">
          可在顶部“放映”中重播效果。当前 PPTX 导出保持可编辑静态对象。
        </small>
      </div>
      {element.type === "text" ? (
        <TextInspector
          element={element}
          update={update}
          updateMany={updateMany}
        />
      ) : null}
      {element.type === "shape" ? (
        <>
          <div className="inspector-section">
            <h3>形状内容</h3>
            <InspectorField label="形状">
              <select
                value={element.shape}
                onChange={(event) =>
                  update(["shape"], event.target.value, "切换形状")
                }
              >
                {([
                  "rectangle",
                  "rounded-rectangle",
                  "ellipse",
                  "line",
                  "arrow",
                  "triangle",
                  "hexagon",
                ] as const).map((shape) => (
                  <option key={shape} value={shape}>
                    {SHAPE_LABELS[shape]}
                  </option>
                ))}
              </select>
            </InspectorField>
            <InspectorField label="内部文字">
              <textarea
                rows={4}
                value={element.text || ""}
                onChange={(event) =>
                  update(["text"], event.target.value, "修改形状文字")
                }
              />
            </InspectorField>
          </div>
          <StyleInspector style={style} update={update} />
        </>
      ) : null}
      {element.type === "image" ? (
        <>
          <div className="inspector-section">
            <h3>图片</h3>
            <InspectorField label="替换图片">
              <input
                type="file"
                accept="image/png,image/jpeg,image/gif"
                aria-label="替换当前图片"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) onReplaceImage(element.id, file);
                  event.currentTarget.value = "";
                }}
              />
              <small className="inspector-help">
                {element.source?.startsWith("data:")
                  ? "图片已安全嵌入项目；源数据不会暴露在属性面板。"
                  : "请上传 PNG、JPEG 或 GIF；外部 URL 不会进入可编辑 PPTX。"}
              </small>
            </InspectorField>
            <InspectorField label="适配方式">
              <select
                value={element.fit}
                onChange={(event) =>
                  update(["fit"], event.target.value, "修改图片适配")
                }
              >
                {(["cover", "contain", "fill"] as const).map((fit) => (
                  <option key={fit} value={fit}>
                    {IMAGE_FIT_LABELS[fit]}
                  </option>
                ))}
              </select>
            </InspectorField>
            <InspectorField label="替代文本">
              <textarea
                rows={3}
                value={element.altText || ""}
                onChange={(event) =>
                  update(["altText"], event.target.value, "修改图片描述")
                }
              />
            </InspectorField>
          </div>
          <StudioImageCropControls
            element={element}
            onChange={(path, value, label) => update(path, value, label)}
          />
        </>
      ) : null}
      {element.type === "icon" ? (
        <div className="inspector-section">
          <h3>图标</h3>
          <InspectorField label="字符或名称">
            <input
              value={element.icon}
              onChange={(event) =>
                update(["icon"], event.target.value, "更换图标")
              }
            />
          </InspectorField>
          <InspectorField label="颜色">
            <HexColorControl
              value={element.color}
              fallback="655CEB"
              ariaLabel="图标颜色"
              onCommit={(value) => update(["color"], value, "修改图标颜色")}
            />
          </InspectorField>
        </div>
      ) : null}
      {element.type === "metric" ? (
        <div className="inspector-section">
          <h3>指标</h3>
          <div className="inspector-two">
            <InspectorField label="数值">
              <input
                value={element.value}
                onChange={(event) =>
                  update(["value"], event.target.value, "修改指标值")
                }
              />
            </InspectorField>
            <InspectorField label="变化">
              <input
                value={element.change || ""}
                onChange={(event) =>
                  update(["change"], event.target.value, "修改指标变化")
                }
              />
            </InspectorField>
          </div>
          <InspectorField label="标签">
            <input
              value={element.label}
              onChange={(event) =>
                update(["label"], event.target.value, "修改指标标签")
              }
            />
          </InspectorField>
          <InspectorField label="趋势">
            <select
              value={element.trend || "neutral"}
              onChange={(event) =>
                update(["trend"], event.target.value, "修改指标趋势")
              }
            >
              <option value="up">上升</option>
              <option value="down">下降</option>
              <option value="neutral">中性</option>
            </select>
          </InspectorField>
          <TextStyleFields
            prefix="valueStyle"
            title="数值样式"
            style={element.valueStyle}
            update={update}
          />
          <TextStyleFields
            prefix="labelStyle"
            title="标签样式"
            style={element.labelStyle}
            update={update}
          />
        </div>
      ) : null}
      {element.type === "quote" ? (
        <div className="inspector-section">
          <h3>引语</h3>
          <InspectorField label="引语内容">
            <textarea
              rows={6}
              value={element.quote}
              onChange={(event) =>
                update(["quote"], event.target.value, "修改引语")
              }
            />
          </InspectorField>
          <InspectorField label="署名">
            <input
              value={element.attribution || ""}
              onChange={(event) =>
                update(["attribution"], event.target.value, "修改引语署名")
              }
            />
          </InspectorField>
          <TextStyleFields
            prefix="quoteStyle"
            title="引语样式"
            style={element.quoteStyle}
            update={update}
          />
        </div>
      ) : null}
      {element.type === "chart" ? (
        <ChartInspector
          element={element}
          update={update}
          updateMany={updateMany}
        />
      ) : null}
      {element.type === "table" ? (
        <TableInspector
          element={element}
          update={update}
          updateMany={updateMany}
        />
      ) : null}
      {element.type === "timeline" ? (
        <TimelineInspector element={element} update={update} />
      ) : null}
      {element.type !== "shape" &&
      element.type !== "image" &&
      element.type !== "chart" &&
      element.type !== "table" &&
      element.type !== "timeline" ? (
        <StyleInspector style={style} update={update} />
      ) : null}
      <ElementHyperlinkInspector
        document={document}
        element={element}
        update={update}
      />
      <div className="inspector-object-actions">
        <button onClick={onDuplicate}>
          <Copy size={15} />
          复制
        </button>
        <button className="danger" onClick={onDelete}>
          <Trash2 size={15} />
          删除
        </button>
      </div>
    </div>
  );
}

function FrameEditor({
  frame,
  onChange,
}: {
  frame: StudioFrame;
  onChange: (field: keyof StudioFrame, value: number) => void;
}) {
  return (
    <div className="frame-editor">
      {(["x", "y", "width", "height"] as const).map((field) => (
        <InspectorField
          label={
            field === "width"
              ? "W"
              : field === "height"
                ? "H"
                : field.toUpperCase()
          }
          key={field}
        >
          <NumberInput
            value={frame[field]}
            min={field === "x" || field === "y" ? -20 : 0.05}
            max={30}
            onChange={(value) => onChange(field, value)}
          />
        </InspectorField>
      ))}
    </div>
  );
}

function TextStyleFields({
  prefix,
  title,
  style,
  update,
}: {
  prefix: string;
  title: string;
  style: StudioTextStyle;
  update: (path: string[], value: unknown, label?: string) => void;
}) {
  return (
    <div className="text-style-group">
      <h4>{title}</h4>
      <InspectorField label="字体">
        <input
          value={style.fontFamily}
          onChange={(event) =>
            update([prefix, "fontFamily"], event.target.value, "修改字体")
          }
        />
      </InspectorField>
      <div className="inspector-two">
        <InspectorField label="字号">
          <NumberInput
            value={style.fontSize}
            min={6}
            max={200}
            step={1}
            onChange={(value) =>
              update([prefix, "fontSize"], value, "修改字号")
            }
          />
        </InspectorField>
        <InspectorField label="颜色">
          <HexColorControl
            compact
            value={style.color}
            ariaLabel={`${title}颜色`}
            onCommit={(value) =>
              update([prefix, "color"], value, "修改文字颜色")
            }
          />
        </InspectorField>
      </div>
    </div>
  );
}

function TextInspector({
  element,
  update,
  updateMany,
}: {
  element: Extract<StudioElement, { type: "text" }>;
  update: (path: string[], value: unknown, label?: string) => void;
  updateMany: (
    changes: Array<{ path: string[]; value: unknown }>,
    label?: string,
  ) => void;
}) {
  const textAreaRef = useRef<HTMLTextAreaElement>(null);
  const toggleRunStyle = (
    patch: Partial<StudioTextStyle>,
    wholeTextPatch: Partial<StudioTextStyle>,
    label: string,
  ) => {
    const start = textAreaRef.current?.selectionStart ?? 0;
    const end = textAreaRef.current?.selectionEnd ?? 0;
    if (start !== end) {
      update(
        ["runs"],
        applyStudioTextRangeStyle(element.text, element.runs, start, end, patch),
        label,
      );
      requestAnimationFrame(() => {
        textAreaRef.current?.focus();
        textAreaRef.current?.setSelectionRange(start, end);
      });
      return;
    }
    updateMany(
      [
        {
          path: ["textStyle"],
          value: { ...element.textStyle, ...wholeTextPatch },
        },
        { path: ["runs"], value: [] },
      ],
      label,
    );
  };
  return (
    <div className="inspector-section">
      <h3>文本与排版</h3>
      <InspectorField label="文字">
        <textarea
          ref={textAreaRef}
          rows={7}
          value={element.text}
          onChange={(event) => update(["text"], event.target.value, "修改文字")}
        />
      </InspectorField>
      <InspectorField label="字体">
        <input
          value={element.textStyle.fontFamily}
          onChange={(event) =>
            update(["textStyle", "fontFamily"], event.target.value, "修改字体")
          }
        />
      </InspectorField>
      <div className="inspector-two">
        <InspectorField label="字号">
          <NumberInput
            value={element.textStyle.fontSize}
            min={6}
            max={200}
            step={1}
            onChange={(value) =>
              update(["textStyle", "fontSize"], value, "修改字号")
            }
          />
        </InspectorField>
        <InspectorField label="行距">
          <NumberInput
            value={element.textStyle.lineHeight ?? 1.2}
            min={0.7}
            max={3}
            step={0.05}
            onChange={(value) =>
              update(["textStyle", "lineHeight"], value, "修改行距")
            }
          />
        </InspectorField>
      </div>
      <div className="format-buttons">
        <button
          className={element.textStyle.bold ? "active" : ""}
          aria-label="粗体；选择文字时仅应用到选区"
          onClick={() =>
            toggleRunStyle(
              { bold: true },
              { bold: !element.textStyle.bold },
              "切换粗体",
            )
          }
        >
          <b>B</b>
        </button>
        <button
          className={element.textStyle.italic ? "active" : ""}
          aria-label="斜体；选择文字时仅应用到选区"
          onClick={() =>
            toggleRunStyle(
              { italic: true },
              { italic: !element.textStyle.italic },
              "切换斜体",
            )
          }
        >
          <i>I</i>
        </button>
        <button
          className={element.textStyle.underline ? "active" : ""}
          aria-label="下划线；选择文字时仅应用到选区"
          onClick={() =>
            toggleRunStyle(
              { underline: true },
              { underline: !element.textStyle.underline },
              "切换下划线",
            )
          }
        >
          <u>U</u>
        </button>
        {(["left", "center", "right", "justify"] as const).map((align) => (
          <button
            key={align}
            className={element.textStyle.align === align ? "active" : ""}
            onClick={() => update(["textStyle", "align"], align, "修改对齐")}
          >
            {align.slice(0, 1).toUpperCase()}
          </button>
        ))}
      </div>
      <div className="inspector-two">
        <InspectorField label="列表">
          <select
            value={element.textStyle.list ?? "none"}
            onChange={(event) =>
              update(["textStyle", "list"], event.target.value, "修改列表样式")
            }
          >
            <option value="none">无</option>
            <option value="bullet">项目符号</option>
            <option value="number">编号</option>
          </select>
        </InspectorField>
        <InspectorField label="垂直对齐">
          <select
            value={element.textStyle.verticalAlign ?? "top"}
            onChange={(event) =>
              update(
                ["textStyle", "verticalAlign"],
                event.target.value,
                "修改垂直对齐",
              )
            }
          >
            <option value="top">顶部</option>
            <option value="middle">居中</option>
            <option value="bottom">底部</option>
          </select>
        </InspectorField>
      </div>
      <div className="inspector-two">
        <InspectorField label="字距">
          <NumberInput
            value={element.textStyle.letterSpacing ?? 0}
            min={-5}
            max={20}
            step={0.1}
            onChange={(value) =>
              update(["textStyle", "letterSpacing"], value, "修改字距")
            }
          />
        </InspectorField>
        <InspectorField label="段后距">
          <NumberInput
            value={element.textStyle.paragraphSpacing ?? 0}
            min={0}
            max={100}
            step={1}
            onChange={(value) =>
              update(["textStyle", "paragraphSpacing"], value, "修改段落间距")
            }
          />
        </InspectorField>
      </div>
      <InspectorField label="文字颜色">
        <HexColorControl
          value={element.textStyle.color}
          ariaLabel="文字颜色"
          onCommit={(value) =>
            update(["textStyle", "color"], value, "修改文字颜色")
          }
        />
      </InspectorField>
    </div>
  );
}

function StyleInspector({
  style,
  update,
}: {
  style: StudioElementStyle;
  update: (path: string[], value: unknown, label?: string) => void;
}) {
  return (
    <div className="inspector-section">
      <h3>外观</h3>
      <InspectorField label="填充">
        <HexColorControl
          value={style.fill?.color}
          fallback="FFFFFF"
          ariaLabel="填充颜色"
          onCommit={(value) =>
            update(
              ["style", "fill"],
              { ...style.fill, type: "solid", color: value },
              "修改填充色",
            )
          }
        />
      </InspectorField>
      <div className="inspector-two">
        <InspectorField label="描边颜色">
          <HexColorControl
            compact
            value={style.stroke?.color}
            ariaLabel="描边颜色"
            onCommit={(value) =>
              update(["style", "stroke", "color"], value, "修改描边")
            }
          />
        </InspectorField>
        <InspectorField label="描边宽度">
          <NumberInput
            value={style.stroke?.width ?? 0}
            min={0}
            max={20}
            step={0.25}
            onChange={(value) =>
              update(["style", "stroke", "width"], value, "修改描边宽度")
            }
          />
        </InspectorField>
      </div>
      <InspectorField label="圆角">
        <NumberInput
          value={style.cornerRadius ?? 0}
          min={0}
          max={3}
          step={0.05}
          onChange={(value) =>
            update(["style", "cornerRadius"], value, "修改圆角")
          }
        />
      </InspectorField>
    </div>
  );
}

function ChartInspector({
  element,
  update,
  updateMany,
}: {
  element: Extract<StudioElement, { type: "chart" }>;
  update: (path: string[], value: unknown, label?: string) => void;
  updateMany: (
    changes: Array<{ path: string[]; value: unknown }>,
    label?: string,
  ) => void;
}) {
  const matrix = [
    ["分类", ...element.series.map((series) => series.name)].join("\t"),
    ...element.categories.map((category, categoryIndex) =>
      [
        category,
        ...element.series.map((series) => series.values[categoryIndex] ?? ""),
      ].join("\t"),
    ),
  ].join("\n");
  return (
    <div className="inspector-section">
      <h3>图表数据</h3>
      <div className="inspector-two">
        <InspectorField label="类型">
          <select
            value={element.chartType}
            onChange={(event) =>
              update(["chartType"], event.target.value, "切换图表类型")
            }
          >
            {(["bar", "column", "line", "area", "pie", "doughnut"] as const).map(
              (type) => (
                <option key={type} value={type}>
                  {CHART_TYPE_LABELS[type]}
                </option>
              ),
            )}
          </select>
        </InspectorField>
        <InspectorField label="数值后缀">
          <input
            value={element.valueSuffix ?? ""}
            onChange={(event) =>
              update(["valueSuffix"], event.target.value, "修改数值后缀")
            }
          />
        </InspectorField>
      </div>
      <InspectorField
        label="图表矩阵"
        hint="首列为分类，其余列为系列；使用制表符粘贴 Excel 数据。"
      >
        <CommitDraftTextarea
          rows={8}
          ariaLabel="编辑图表分类与全部系列"
          value={matrix}
          onApply={(value) => {
            const rows = value
              .split(/\r?\n/)
              .map((row) => row.split("\t"))
              .filter((row) => row.some((cell) => cell.trim()));
            if (rows.length < 2 || rows[0].length < 2) return;
            const categories = rows.slice(1).map((row, index) =>
              row[0]?.trim() || `分类 ${index + 1}`,
            );
            const series = rows[0].slice(1).map((name, seriesIndex) => ({
              ...(element.series[seriesIndex] ?? {}),
              name: name.trim() || `系列 ${seriesIndex + 1}`,
              values: rows.slice(1).map((row) => {
                const parsed = Number(row[seriesIndex + 1]);
                return Number.isFinite(parsed) ? parsed : 0;
              }),
            }));
            updateMany(
              [
                { path: ["categories"], value: categories },
                { path: ["series"], value: series },
              ],
              "修改图表数据",
            );
          }}
        />
      </InspectorField>
      <div className="inspector-two">
        <label className="inspector-check">
          <input
            type="checkbox"
            checked={element.showLegend}
            onChange={(event) =>
              update(["showLegend"], event.target.checked, "切换图例")
            }
          />
          显示图例
        </label>
        <label className="inspector-check">
          <input
            type="checkbox"
            checked={element.showLabels || false}
            onChange={(event) =>
              update(["showLabels"], event.target.checked, "切换数据标签")
            }
          />
          数据标签
        </label>
      </div>
    </div>
  );
}

function CommitDraftTextarea({
  value,
  rows,
  ariaLabel,
  onApply,
}: {
  value: string;
  rows: number;
  ariaLabel: string;
  onApply: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [dirty, setDirty] = useState(false);
  const displayedValue = dirty ? draft : value;
  return (
    <div className="studio-data-draft">
      <textarea
        rows={rows}
        aria-label={ariaLabel}
        value={displayedValue}
        onChange={(event) => {
          setDraft(event.target.value);
          setDirty(event.target.value !== value);
        }}
      />
      {dirty ? (
        <div className="studio-data-draft-actions">
          <button
            onClick={() => {
              setDraft(value);
              setDirty(false);
            }}
          >
            取消
          </button>
          <button
            onClick={() => {
              onApply(draft);
              setDirty(false);
            }}
          >
            应用数据
          </button>
        </div>
      ) : null}
    </div>
  );
}

function CommitDraftInput({
  value,
  ariaLabel,
  placeholder,
  onApply,
}: {
  value: string;
  ariaLabel: string;
  placeholder?: string;
  onApply: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [dirty, setDirty] = useState(false);
  const displayedValue = dirty ? draft : value;
  const commitDraft = () => {
    if (dirty) onApply(draft.trim());
    setDirty(false);
  };
  return (
    <input
      value={displayedValue}
      aria-label={ariaLabel}
      placeholder={placeholder}
      onChange={(event) => {
        setDraft(event.target.value);
        setDirty(event.target.value !== value);
      }}
      onBlur={commitDraft}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        } else if (event.key === "Escape") {
          setDraft(value);
          setDirty(false);
        }
      }}
    />
  );
}

function ElementHyperlinkInspector({
  document,
  element,
  update,
}: {
  document: StudioDocument;
  element: StudioElement;
  update: (path: string[], value: unknown, label?: string) => void;
}) {
  const tooltip = element.hyperlink?.tooltip;
  return (
    <div className="inspector-section">
      <h3>链接与跳转</h3>
      <InspectorField
        label="网页或邮箱"
        hint="支持 https://、http:// 与 mailto:；设置后会替换页面跳转。"
      >
        <CommitDraftInput
          value={element.hyperlink?.url ?? ""}
          ariaLabel="对象外部链接"
          placeholder="https://example.com"
          onApply={(value) => {
            if (value && !/^(?:https?:\/\/|mailto:)/iu.test(value)) return;
            update(
              ["hyperlink"],
              value ? { url: value, ...(tooltip ? { tooltip } : {}) } : null,
              value ? "设置对象链接" : "移除对象链接",
            );
          }}
        />
      </InspectorField>
      <InspectorField
        label="跳转到页面"
        hint="设置页面跳转后会替换外部链接。"
      >
        <select
          value={element.hyperlink?.slideId ?? ""}
          onChange={(event) =>
            update(
              ["hyperlink"],
              event.target.value
                ? {
                    slideId: event.target.value,
                    ...(tooltip ? { tooltip } : {}),
                  }
                : null,
              event.target.value ? "设置页面跳转" : "移除页面跳转",
            )
          }
        >
          <option value="">不跳转</option>
          {document.slides.map((slide, index) => (
            <option key={slide.id} value={slide.id}>
              {index + 1}. {slide.name}
            </option>
          ))}
        </select>
      </InspectorField>
      {element.hyperlink ? (
        <InspectorField label="悬停提示">
          <CommitDraftInput
            value={tooltip ?? ""}
            ariaLabel="链接悬停提示"
            onApply={(value) =>
              update(
                ["hyperlink"],
                {
                  ...(element.hyperlink?.url
                    ? { url: element.hyperlink.url }
                    : { slideId: element.hyperlink?.slideId }),
                  ...(value ? { tooltip: value } : {}),
                },
                "修改链接提示",
              )
            }
          />
        </InspectorField>
      ) : null}
      {element.type === "chart" && element.hyperlink ? (
        <small className="inspector-help">
          原生图表整体链接暂不写入 PPTX；请改用覆盖在图表上的透明形状。
        </small>
      ) : null}
    </div>
  );
}

function TableInspector({
  element,
  update,
  updateMany,
}: {
  element: Extract<StudioElement, { type: "table" }>;
  update: (path: string[], value: unknown, label?: string) => void;
  updateMany: (
    changes: Array<{ path: string[]; value: unknown }>,
    label?: string,
  ) => void;
}) {
  const csv = [
    element.columns.map((column) => column.label).join("\t"),
    ...element.rows.map((row) =>
      element.columns
        .map((column) => String(row[column.key]?.value ?? ""))
        .join("\t"),
    ),
  ].join("\n");
  const parse = (value: string) => {
    const lines = value.split(/\r?\n/).filter((line) => line.trim());
    if (!lines.length) return;
    const headers = lines[0].split("\t");
    const columns = headers.map((label, index) => ({
      ...(element.columns[index] ?? {}),
      key: element.columns[index]?.key ?? `column-${index + 1}`,
      label: label.trim() || `列 ${index + 1}`,
    }));
    const rows = lines
      .slice(1)
      .map((line, rowIndex) =>
        Object.fromEntries(
          line.split("\t").map((cell, index) => {
            const key = columns[index]?.key ?? `column-${index + 1}`;
            return [
              key,
              { ...(element.rows[rowIndex]?.[key] ?? {}), value: cell },
            ];
          }),
        ),
      );
    updateMany(
      [
        { path: ["columns"], value: columns },
        { path: ["rows"], value: rows },
      ],
      "修改表格数据",
    );
  };
  return (
    <div className="inspector-section">
      <h3>表格数据</h3>
      <InspectorField
        label="制表符数据"
        hint="第一行为表头；可从 Excel 直接粘贴"
      >
        <CommitDraftTextarea
          rows={9}
          ariaLabel="编辑表格制表符数据"
          value={csv}
          onApply={parse}
        />
      </InspectorField>
      <div className="inspector-two">
        <label className="inspector-check">
          <input
            type="checkbox"
            checked={element.headerVisible}
            onChange={(event) =>
              update(["headerVisible"], event.target.checked, "切换表头")
            }
          />
          显示表头
        </label>
        <label className="inspector-check">
          <input
            type="checkbox"
            checked={element.striped || false}
            onChange={(event) =>
              update(["striped"], event.target.checked, "切换斑马纹")
            }
          />
          隔行底色
        </label>
      </div>
    </div>
  );
}

function TimelineInspector({
  element,
  update,
}: {
  element: Extract<StudioElement, { type: "timeline" }>;
  update: (path: string[], value: unknown, label?: string) => void;
}) {
  const rows = element.items
    .map(
      (item) => `${item.date || ""}\t${item.label}\t${item.description || ""}`,
    )
    .join("\n");
  return (
    <div className="inspector-section">
      <h3>时间线</h3>
      <InspectorField label="方向">
        <select
          value={element.direction}
          onChange={(event) =>
            update(["direction"], event.target.value, "切换时间线方向")
          }
        >
          <option value="horizontal">横向</option>
          <option value="vertical">纵向</option>
        </select>
      </InspectorField>
      <InspectorField label="阶段数据" hint="日期、标题、说明，用制表符分隔">
        <CommitDraftTextarea
          rows={8}
          ariaLabel="编辑时间线阶段数据"
          value={rows}
          onApply={(value) => {
            const items = value
              .split(/\r?\n/)
              .filter(Boolean)
              .map((row, index) => {
                const [date, label, description] = row.split("\t");
                return {
                  id: element.items[index]?.id || uid("milestone"),
                  date,
                  label: label || `阶段 ${index + 1}`,
                  description,
                  status:
                    element.items[index]?.status ??
                    (index === 0 ? "past" : index === 1 ? "current" : "future"),
                };
              });
            update(["items"], items, "修改时间线数据");
          }}
        />
      </InspectorField>
    </div>
  );
}

function LayersPanel({
  slide,
  target,
  selectedElementIds,
  onSelect,
  onAddSection,
  onAddBlock,
}: {
  slide: StudioSlide;
  target: StudioTarget;
  selectedElementIds: string[];
  onSelect: (target: StudioTarget, additive?: boolean) => void;
  onAddSection: () => void;
  onAddBlock: () => void;
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const toggle = (id: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <div className="studio-layer-tree">
      <div className="layer-structure-actions">
        <button onClick={onAddSection}>
          <Plus size={13} /> 新增区块组
        </button>
        <button onClick={onAddBlock}>
          <Plus size={13} /> 新增板块
        </button>
      </div>
      <button
        className={
          target.kind === "slide" ? "tree-row root active" : "tree-row root"
        }
        onClick={() => onSelect({ kind: "slide", id: slide.id })}
      >
        <Layers3 size={15} />
        <span>
          <b>{slide.name}</b>
          <small>{slide.elements.length} 个元素</small>
        </span>
      </button>
      {slide.sections.map((section) => (
        <div className="tree-group" key={section.id}>
          <button
            className={
              target.kind === "section" && target.id === section.id
                ? "tree-row active"
                : "tree-row"
            }
            onClick={() => {
              onSelect({ kind: "section", id: section.id });
              toggle(section.id);
            }}
          >
            <span className="tree-chevron">
              {collapsed.has(section.id) ? (
                <ChevronRight size={13} />
              ) : (
                <ChevronDown size={13} />
              )}
            </span>
            <ListTree size={14} />
            <span>
              <b>{section.name}</b>
              <small>{studioSectionRoleLabel(section.role)}</small>
            </span>
          </button>
          {!collapsed.has(section.id)
            ? section.blocks.map((block) => (
                <div className="tree-block" key={block.id}>
                  <button
                    className={
                      target.kind === "block" && target.id === block.id
                        ? "tree-row active"
                        : "tree-row"
                    }
                    onClick={() => {
                      onSelect({ kind: "block", id: block.id });
                      toggle(block.id);
                    }}
                  >
                    <span className="tree-chevron">
                      {collapsed.has(block.id) ? (
                        <ChevronRight size={13} />
                      ) : (
                        <ChevronDown size={13} />
                      )}
                    </span>
                    <Box size={14} />
                    <span>
                      <b>{block.name}</b>
                      <small>{studioBlockKindLabel(block.kind)}</small>
                    </span>
                    {block.locked ? <Lock size={11} /> : null}
                  </button>
                  {!collapsed.has(block.id)
                    ? block.elements
                        .slice()
                        .sort((a, b) => b.zIndex - a.zIndex)
                        .map((element) => (
                          <button
                            key={element.id}
                            className={
                              selectedElementIds.includes(element.id)
                                ? "tree-row element active"
                                : "tree-row element"
                            }
                            onClick={(event) =>
                              onSelect(
                                { kind: "element", id: element.id },
                                event.shiftKey,
                              )
                            }
                          >
                            {elementIcon(element.type)}
                            <span>
                              <b>{element.name}</b>
                              <small>{studioElementTypeLabel(element.type)}</small>
                            </span>
                            {element.locked ? (
                              <Lock size={11} />
                            ) : !element.visible ? (
                              <EyeOff size={11} />
                            ) : null}
                          </button>
                        ))
                    : null}
                </div>
              ))
            : null}
        </div>
      ))}
    </div>
  );
}

function SlideThumb({
  slide,
  index,
  document,
  active,
  onClick,
  onReorder,
}: {
  slide: StudioSlide;
  index: number;
  document: StudioDocument;
  active: boolean;
  onClick: () => void;
  onReorder: (slideId: string, index: number) => void;
}) {
  return (
    <button
      className={active ? "studio-slide-thumb active" : "studio-slide-thumb"}
      onClick={onClick}
      draggable
      aria-label={`第 ${index + 1} 页：${slide.name}；可拖动排序`}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/x-studio-slide", slide.id);
      }}
      onDragOver={(event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
      }}
      onDrop={(event) => {
        event.preventDefault();
        const slideId = event.dataTransfer.getData("text/x-studio-slide");
        if (slideId) onReorder(slideId, index);
      }}
    >
      <span>{index + 1}</span>
      <StudioCanvasThumbnail document={document} slide={slide} />
    </button>
  );
}

function StoryPanel({
  document,
  activeSlideId,
  onSelectSlide,
  onCommit,
  onNotify,
}: {
  document: StudioDocument;
  activeSlideId: string;
  onSelectSlide: (id: string) => void;
  onCommit: (sections: StudioStorySection[], label: string) => void;
  onNotify: (toast: StudioToast) => void;
}) {
  const replaceSection = (
    sectionId: string,
    patch: Partial<StudioStorySection>,
    label: string,
  ) =>
    onCommit(
      document.storySections.map((section) =>
        section.id === sectionId ? { ...section, ...patch } : section,
      ),
      label,
    );
  const moveSection = (index: number, delta: number) => {
    const nextIndex = Math.max(
      0,
      Math.min(document.storySections.length - 1, index + delta),
    );
    if (nextIndex === index) return;
    const next = document.storySections.map((section) => ({
      ...section,
      slideIds: [...section.slideIds],
    }));
    const [moved] = next.splice(index, 1);
    next.splice(nextIndex, 0, moved);
    onCommit(next, "已调整故事章节顺序");
  };
  const createChapterAtActiveSlide = () => {
    const ownerIndex = document.storySections.findIndex((section) =>
      section.slideIds.includes(activeSlideId),
    );
    if (ownerIndex < 0) return;
    const next = document.storySections.map((section) => ({
      ...section,
      slideIds: section.slideIds.filter((id) => id !== activeSlideId),
    }));
    next.splice(ownerIndex + 1, 0, {
      id: uid("story"),
      name: "新章节",
      objective: "说明这一章节要推动的判断或行动",
      slideIds: [activeSlideId],
    });
    onCommit(
      next.filter((section) => section.slideIds.length),
      "已从当前页新建故事章节",
    );
  };
  const removeSection = (index: number) => {
    if (document.storySections.length <= 1) {
      onNotify({
        title: "至少保留一个故事章节",
        message: "请先新建其他章节，再删除当前章节。",
        tone: "warning",
      });
      return;
    }
    const next = document.storySections.map((section) => ({
      ...section,
      slideIds: [...section.slideIds],
    }));
    const [removed] = next.splice(index, 1);
    const destination = next[Math.min(index, next.length - 1)];
    destination.slideIds.push(...removed.slideIds);
    onCommit(next, "已删除故事章节并保留其中页面");
  };
  const moveSlide = (slideId: string, destinationId: string) => {
    const next = document.storySections.map((section) => ({
      ...section,
      slideIds: section.slideIds.filter((id) => id !== slideId),
    }));
    next.find((section) => section.id === destinationId)?.slideIds.push(slideId);
    onCommit(
      next.filter((section) => section.slideIds.length),
      "已移动页面到新章节",
    );
  };
  return (
    <div className="story-tree story-editor">
      {document.storySections.map((section, index) => (
        <article key={section.id}>
          <header>
            <span>{String(index + 1).padStart(2, "0")}</span>
            <div className="story-fields">
              <CommitDraftInput
                value={section.name}
                ariaLabel={`第 ${index + 1} 章名称`}
                onApply={(value) =>
                  replaceSection(section.id, { name: value || section.name }, "已重命名故事章节")
                }
              />
              <CommitDraftInput
                value={section.objective ?? ""}
                ariaLabel={`第 ${index + 1} 章目标`}
                placeholder="这一章要推动什么判断？"
                onApply={(value) =>
                  replaceSection(section.id, { objective: value }, "已更新章节目标")
                }
              />
            </div>
            <div className="story-actions">
              <button
                aria-label="上移故事章节"
                disabled={index === 0}
                onClick={() => moveSection(index, -1)}
              >
                <ArrowUp size={12} />
              </button>
              <button
                aria-label="下移故事章节"
                disabled={index === document.storySections.length - 1}
                onClick={() => moveSection(index, 1)}
              >
                <ArrowDown size={12} />
              </button>
              <button
                aria-label="删除故事章节"
                onClick={() => removeSection(index)}
              >
                <Trash2 size={12} />
              </button>
            </div>
          </header>
          {section.slideIds.map((id) => {
            const slide = document.slides.find((item) => item.id === id);
            return slide ? (
              <div className="story-slide-row" key={id}>
                <button
                  className={id === activeSlideId ? "active" : ""}
                  onClick={() => onSelectSlide(id)}
                >
                  <i />
                  {slide.name}
                </button>
                <select
                  aria-label={`移动页面 ${slide.name} 到章节`}
                  value={section.id}
                  onChange={(event) => moveSlide(id, event.target.value)}
                >
                  {document.storySections.map((candidate, candidateIndex) => (
                    <option key={candidate.id} value={candidate.id}>
                      {candidateIndex + 1}
                    </option>
                  ))}
                </select>
              </div>
            ) : null;
          })}
        </article>
      ))}
      <button className="story-add" onClick={createChapterAtActiveSlide}>
        <Plus size={14} />
        从当前页新建章节
      </button>
    </div>
  );
}

function InsertPanel({
  document,
  onInsert,
  onRecipe,
  onComponent,
  onFindReplace,
  onUpload,
  onInsertAsset,
  onOpenVisualAssets,
}: {
  document: StudioDocument;
  onInsert: (type: StudioElement["type"]) => void;
  onRecipe: (recipe: StudioRecipe) => void;
  onComponent: (component: StudioComponent) => void;
  onFindReplace: (
    search: string,
    replacement: string,
    matchCase: boolean,
  ) => void;
  onUpload: (file: File) => void;
  onInsertAsset: (assetId: string, source?: string) => void;
  onOpenVisualAssets: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const recipes = [...LAYOUT_RECIPES, ...COMPONENT_RECIPES]
    .filter((recipe) =>
      `${recipe.name} ${recipe.description} ${recipe.tags.join(" ")}`
        .toLowerCase()
        .includes(query.toLowerCase()),
    )
    .slice(0, 18);
  return (
    <div className="insert-panel">
      <label className="studio-search">
        <Search size={14} />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索元素、版式、组件"
        />
      </label>
      <div className="insert-section">
        <h3>基础元素</h3>
        <div className="element-tool-grid">
          {ELEMENT_TOOLS.map((tool) => (
            <button key={tool.type} onClick={() => onInsert(tool.type)}>
              {tool.icon}
              <span>{tool.label}</span>
            </button>
          ))}
        </div>
        <button
          className="upload-asset"
          onClick={() => inputRef.current?.click()}
        >
          <Upload size={15} />
          上传本地图片
        </button>
        <input
          ref={inputRef}
          hidden
          type="file"
          accept="image/png,image/jpeg,image/gif"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) onUpload(file);
            event.currentTarget.value = "";
          }}
        />
        <button
          type="button"
          className="upload-asset visual-asset-launch"
          onClick={onOpenVisualAssets}
        >
          <Sparkles size={15} />
          AI 图片自动编排
        </button>
      </div>
      <StudioThemeComponents
        components={document.theme.components}
        onInstantiate={onComponent}
      />
      <StudioFindReplaceControls onReplace={onFindReplace} />
      <div className="insert-section">
        <h3>版式与组件配方</h3>
        <div className="recipe-list">
          {recipes.map((recipe) => (
            <button key={recipe.id} onClick={() => onRecipe(recipe)}>
              <span>
                {recipe.recipeKind === "layout" ? (
                  <LayoutTemplate size={15} />
                ) : (
                  <Blocks size={15} />
                )}
              </span>
              <div>
                <b>{recipe.name}</b>
                <small>{recipe.description}</small>
                <em>
                  {recipe.family} · {recipe.constraints.maxWords} 字以内
                </em>
              </div>
              <Plus size={14} />
            </button>
          ))}
        </div>
      </div>
      <div className="insert-section">
        <h3>项目素材</h3>
        {document.assets.length ? (
          document.assets.map((asset) => (
            <button
              type="button"
              className="asset-row"
              key={asset.id}
              onClick={() => onInsertAsset(asset.id, asset.source)}
              title="插入到当前页面"
            >
              <FileImage size={15} />
              <span>
                <b>{asset.name}</b>
                <small>
                  {studioAssetKindLabel(asset.kind)} · {asset.license || "未标许可"}
                </small>
              </span>
              <Plus size={14} />
            </button>
          ))
        ) : (
          <p className="empty-copy">上传的图片、Logo 与数据会显示在这里。</p>
        )}
      </div>
    </div>
  );
}

function AiPanel({
  document,
  selection,
  provider,
  proposal,
  setProposal,
  onApply,
  onRegisterSourceImage,
  onNotify,
  externalLoading = false,
}: {
  document: StudioDocument;
  selection: LocatedSelection;
  provider: StudioProviderSettings;
  proposal: ProposalState | null;
  setProposal: React.Dispatch<React.SetStateAction<ProposalState | null>>;
  onApply: (proposal: ProposalState) => number;
  onRegisterSourceImage: (file: File) => Promise<string>;
  onNotify: (toast: StudioToast) => void;
  externalLoading?: boolean;
}) {
  const readMessages = useCallback((): StudioChatMessage[] => {
    if (typeof window === "undefined") return [];
    try {
      return normalizeStudioChatMessages(
        JSON.parse(window.localStorage.getItem(studioChatStorageKey(document.id)) ?? "[]"),
      ).map((message) =>
        message.status === "pending"
          ? {
              ...message,
              status: "cancelled" as const,
              content: "上一次请求在离开 AI 面板时已取消，可以重试。",
            }
          : message,
      );
    } catch {
      return [];
    }
  }, [document.id]);
  const [instruction, setInstruction] = useState("");
  const [intent, setIntent] = useState<StudioAiIntent | "auto">("auto");
  const [scopeOverride, setScopeOverride] = useState<StudioAiScope | null>(null);
  const [messages, setMessages] = useState<StudioChatMessage[]>([]);
  const [chatReady, setChatReady] = useState(false);
  const [attachments, setAttachments] = useState<StudioChatAttachment[]>([]);
  const [readingAttachments, setReadingAttachments] = useState(false);
  const [pinnedTargetKey, setPinnedTargetKey] = useState("auto");
  const [loading, setLoading] = useState(false);
  const requestRef = useRef<{
    id: number;
    controller?: AbortController;
    pendingMessageId?: string;
  }>({
    id: 0,
  });
  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const attachmentInputRef = useRef<HTMLInputElement | null>(null);
  const targets = useMemo(
    () => buildStudioChatTargets(document, selection.slide?.id),
    [document, selection.slide?.id],
  );
  const automaticTarget = useMemo(() => {
    const target = selectionTarget(selection);
    return (
      targets.find((candidate) => candidate.key === studioChatTargetKey(target)) ??
      targets[0]
    );
  }, [selection, targets]);
  const effectivePinnedTargetKey =
    pinnedTargetKey !== "auto" &&
    targets.some((candidate) => candidate.key === pinnedTargetKey)
      ? pinnedTargetKey
      : "auto";
  const pinnedTarget = useMemo(
    () =>
      effectivePinnedTargetKey === "auto"
        ? automaticTarget
        : targets.find((candidate) => candidate.key === effectivePinnedTargetKey) ??
          automaticTarget,
    [automaticTarget, effectivePinnedTargetKey, targets],
  );
  const scope = scopeOverride ?? pinnedTarget.scope;
  const mentionSuggestions = useMemo(
    () => studioChatMentionSuggestions(instruction, targets),
    [instruction, targets],
  );
  const busy = loading || externalLoading;
  const stale = proposal ? !isStudioProposalCurrent(document, proposal) : false;
  const quick = [
    { intent: "shorten" as const, label: "精简当前内容" },
    { intent: "layout" as const, label: "重新组织版式" },
    { intent: "critique" as const, label: "指出这一页的问题" },
    { intent: "data-to-visual" as const, label: "把数字转成图表" },
  ];

  useEffect(() => {
    const handle = window.setTimeout(() => {
      setMessages(readMessages());
      setChatReady(true);
    }, 0);
    return () => window.clearTimeout(handle);
  }, [readMessages]);

  useEffect(() => {
    if (!chatReady || typeof window === "undefined") return;
    try {
      window.localStorage.setItem(
        studioChatStorageKey(document.id),
        JSON.stringify(messages),
      );
    } catch {
      // Chat remains available for the current editor session when storage is full.
    }
  }, [chatReady, document.id, messages]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ block: "nearest" });
  }, [messages, proposal]);

  useEffect(() => {
    return () => requestRef.current.controller?.abort();
  }, []);

  const updateMessage = useCallback(
    (messageId: string, update: Partial<StudioChatMessage>) =>
      setMessages((current) =>
        current.map((message) =>
          message.id === messageId ? { ...message, ...update } : message,
        ),
      ),
    [],
  );

  const cancelRequest = useCallback(() => {
    const current = requestRef.current;
    if (!current.controller) return;
    current.controller.abort();
    requestRef.current = { id: current.id + 1 };
    if (current.pendingMessageId)
      updateMessage(current.pendingMessageId, {
        status: "cancelled",
        content: "已取消这次生成。原稿没有发生变化。",
      });
    setLoading(false);
  }, [updateMessage]);

  const runRequest = useCallback(
    async (requestMeta: StudioChatRequestMeta, appendUser: boolean) => {
      requestRef.current.controller?.abort();
      const controller = new AbortController();
      const requestId = requestRef.current.id + 1;
      const now = new Date().toISOString();
      const userMessage: StudioChatMessage = {
        id: uid("chat-user"),
        role: "user",
        content: requestMeta.instruction,
        createdAt: now,
        status: "sent",
        request: requestMeta,
      };
      const pendingMessage: StudioChatMessage = {
        id: uid("chat-assistant"),
        role: "assistant",
        content: `正在分析${requestMeta.targetLabel}，并生成可逐项审阅的修改提案…`,
        createdAt: now,
        status: "pending",
        request: requestMeta,
      };
      const contextMessages = appendUser
        ? appendStudioChatMessage(messages, userMessage)
        : messages;
      requestRef.current = {
        id: requestId,
        controller,
        pendingMessageId: pendingMessage.id,
      };
      setLoading(true);
      setProposal(null);
      setMessages((current) => {
        const dismissed = current.map((message) =>
          message.status === "proposal"
            ? { ...message, status: "dismissed" as const }
            : message,
        );
        const withUser = appendUser
          ? appendStudioChatMessage(dismissed, userMessage)
          : dismissed;
        return appendStudioChatMessage(withUser, pendingMessage);
      });
      try {
        const nextProposal = await requestStudioAiProposal({
          document,
          target: requestMeta.target,
          scope: requestMeta.scope,
          intent: requestMeta.intent,
          instruction: requestMeta.instruction,
          provider,
          signal: controller.signal,
          conversationContext: compactStudioChatContext(contextMessages),
          attachmentContext: compileStudioChatAttachmentContext(attachments),
        });
        if (requestRef.current.id !== requestId || controller.signal.aborted) return;
        setProposal(nextProposal);
        updateMessage(pendingMessage.id, {
          content: nextProposal.value.summary,
          status: "proposal",
          proposalId: nextProposal.value.proposalId,
          provider: nextProposal.provider,
        });
        setInstruction("");
      } catch (error) {
        if (controller.signal.aborted) return;
        const message = studioAiRecoveryMessage(error);
        updateMessage(pendingMessage.id, {
          content: `没有生成提案：${message}`,
          status: "failed",
        });
        // Provider failures already have a durable inline error and a retry
        // action in the chat thread. Avoid showing the same failure again as
        // a transient global toast; reserve that surface for unexpected UI
        // faults that do not carry a structured route error.
        if (!(error instanceof StudioAiResponseError)) {
          onNotify({
            title: "AI 对话遇到意外错误",
            message,
            tone: "error",
          });
        }
      } finally {
        if (requestRef.current.id === requestId) {
          requestRef.current = { id: requestId };
          setLoading(false);
        }
      }
    },
    [attachments, document, messages, onNotify, provider, setProposal, updateMessage],
  );

  const proposeVisualPlacement = useCallback(
    (
      requestMeta: StudioChatRequestMeta,
      targetSlideId: string,
      appendUser: boolean,
    ): boolean => {
      const result = createStudioChatVisualPlacementReview(
        document,
        attachments,
        targetSlideId,
        requestMeta.instruction,
      );
      const now = new Date().toISOString();
      const userMessage: StudioChatMessage = {
        id: uid("chat-user"),
        role: "user",
        content: requestMeta.instruction,
        createdAt: now,
        status: "sent",
        request: requestMeta,
      };
      if (!result.ok) {
        const failedMessage: StudioChatMessage = {
          id: uid("chat-assistant"),
          role: "assistant",
          content: `没有生成图片放置提案：${result.message}`,
          createdAt: now,
          status: "failed",
          request: requestMeta,
          provider: "local-layout",
        };
        setProposal(null);
        setMessages((current) => {
          const dismissed = current.map((message) =>
            message.status === "proposal"
              ? { ...message, status: "dismissed" as const }
              : message,
          );
          const withUser = appendUser
            ? appendStudioChatMessage(dismissed, userMessage)
            : dismissed;
          return appendStudioChatMessage(withUser, failedMessage);
        });
        onNotify({
          title: "图片暂未放置",
          message: result.message,
          tone: "warning",
        });
        return true;
      }

      const context = buildStudioAiContext(
        document,
        { kind: "slide", id: targetSlideId },
        "slide",
      );
      const state: ProposalState = {
        value: result.review.proposal,
        provider: "local-layout",
        selectedOperationIds: new Set(
          result.review.proposal.operations.map((operation) => operation.id),
        ),
        boundary: { scope: "slide", selection: context.selection },
        directOperationsByReviewId: result.review.coreOperationsByReviewId,
        ...createStudioProposalBase(document),
      };
      const proposalMessage: StudioChatMessage = {
        id: uid("chat-assistant"),
        role: "assistant",
        content: result.review.proposal.summary,
        createdAt: now,
        status: "proposal",
        request: requestMeta,
        proposalId: result.review.proposal.proposalId,
        provider: "local-layout",
      };
      setProposal(state);
      setMessages((current) => {
        const dismissed = current.map((message) =>
          message.status === "proposal"
            ? { ...message, status: "dismissed" as const }
            : message,
        );
        const withUser = appendUser
          ? appendStudioChatMessage(dismissed, userMessage)
          : dismissed;
        return appendStudioChatMessage(withUser, proposalMessage);
      });
      setInstruction("");
      if (result.review.warnings.length)
        onNotify({
          title: "部分图片需要确认",
          message: result.review.warnings[0],
          tone: "warning",
        });
      return true;
    },
    [attachments, document, onNotify, setProposal],
  );

  const ask = async (
    overrideIntent?: StudioAiIntent,
    overrideInstruction?: string,
  ) => {
    const undescribedImage = attachments.find(
      (attachment) =>
        attachment.kind === "image" && !attachment.description?.trim(),
    );
    if (undescribedImage) {
      onNotify({
        title: "请先说明图片内容",
        message: `应用不会假装识别「${undescribedImage.name}」。请填写“这张图是什么”，再让 AI 使用它。`,
        tone: "warning",
      });
      return;
    }
    const rawInstruction = overrideInstruction ?? instruction;
    const resolved = resolveStudioChatTurn(rawInstruction, targets, pinnedTarget, {
      intent,
      scope,
    });
    const taskInstruction = resolved.instruction;
    if (!taskInstruction) return;
    const taskIntent = overrideIntent ?? resolved.intent;
    const taskScope = resolved.scope;
    if (resolved.mentioned) {
      setPinnedTargetKey(resolved.target.key);
      setScopeOverride(null);
    }
    const requestMeta: StudioChatRequestMeta = {
      instruction: taskInstruction,
      intent: taskIntent,
      scope: taskScope,
      target: resolved.target.target,
      targetLabel: resolved.target.label,
      attachmentNames: attachments.map((attachment) => attachment.name),
    };
    const targetSlideId =
      resolved.target.slideId ??
      (resolved.target.target.kind === "slide"
        ? resolved.target.target.id
        : selection.slide?.id);
    const hasImageAttachment = attachments.some(
      (attachment) => attachment.kind === "image",
    );
    if (
      isVisualAssetPlacementInstruction(taskInstruction, hasImageAttachment)
    ) {
      if (!targetSlideId) {
        onNotify({
          title: "请先选择目标页面",
          message: "图片放置必须限定到一页；请选择页面或使用 @第 N 页 后重试。",
          tone: "warning",
        });
        return;
      }
      proposeVisualPlacement(
        {
          ...requestMeta,
          intent: "layout",
          scope: "slide",
          target: { kind: "slide", id: targetSlideId },
        },
        targetSlideId,
        true,
      );
      return;
    }
    await runRequest(requestMeta, true);
  };

  const dismissProposal = () => {
    if (proposal)
      setMessages((current) =>
        current.map((message) =>
          message.proposalId === proposal.value.proposalId
            ? { ...message, status: "dismissed" as const }
            : message,
        ),
      );
    setProposal(null);
  };

  const applyReviewedProposal = () => {
    if (!proposal) return;
    const appliedCount = onApply(proposal);
    if (!appliedCount) return;
    setMessages((current) => {
      const applied = current.map((message) =>
        message.proposalId === proposal.value.proposalId
          ? { ...message, status: "applied" as const }
          : message,
      );
      return appendStudioChatMessage(applied, {
        id: uid("chat-system"),
        role: "system",
        content: `已应用 ${appliedCount} 项经过你确认的修改；可以继续告诉 AI 下一步怎么改。`,
        createdAt: new Date().toISOString(),
        status: "applied",
      });
    });
  };

  const clearConversation = () => {
    if (
      messages.length &&
      typeof window !== "undefined" &&
      !window.confirm("清空这份文稿的 AI 对话记录？未应用的提案也会关闭。")
    )
      return;
    cancelRequest();
    setMessages([]);
    setAttachments([]);
    setProposal(null);
    if (typeof window !== "undefined")
      window.localStorage.removeItem(studioChatStorageKey(document.id));
  };

  const retryMessage = (message: StudioChatMessage) => {
    if (!message.request) return;
    const target = targets.find(
      (candidate) => candidate.key === studioChatTargetKey(message.request!.target),
    );
    if (!target) {
      onNotify({
        title: "原编辑目标已不存在",
        message: "请选择当前页面或对象后重新发送这条要求。",
        tone: "warning",
      });
      return;
    }
    const requestMeta = {
      ...message.request,
      target: target.target,
      targetLabel: target.label,
    };
    const hasImageAttachment = attachments.some(
      (attachment) => attachment.kind === "image",
    );
    if (
      target.slideId &&
      isVisualAssetPlacementInstruction(
        requestMeta.instruction,
        hasImageAttachment,
      )
    ) {
      proposeVisualPlacement(
        {
          ...requestMeta,
          intent: "layout",
          scope: "slide",
          target: { kind: "slide", id: target.slideId },
        },
        target.slideId,
        false,
      );
      return;
    }
    void runRequest(requestMeta, false);
  };

  const addAttachments = async (files: FileList | null) => {
    if (!files?.length) return;
    setReadingAttachments(true);
    const next = [...attachments];
    const errors: string[] = [];
    try {
      for (const file of Array.from(files)) {
        if (next.length >= STUDIO_CHAT_ATTACHMENT_LIMIT) {
          errors.push(`每次对话最多附加 ${STUDIO_CHAT_ATTACHMENT_LIMIT} 个文件。`);
          break;
        }
        const result = await readStudioChatAttachment(file);
        if (!result.ok) {
          errors.push(result.error);
          continue;
        }
        if (next.some((attachment) => attachment.id === result.attachment.id)) {
          errors.push(`${file.name} 已附加。`);
          continue;
        }
        let attachment = result.attachment;
        if (attachment.kind === "image") {
          try {
            const assetId = await onRegisterSourceImage(file);
            attachment = { ...attachment, assetId };
          } catch (error) {
            errors.push(
              `${file.name} 无法加入项目素材：${error instanceof Error ? error.message : "请重试。"}`,
            );
          }
        }
        next.push(attachment);
      }
      setAttachments(next);
      if (errors.length)
        onNotify({
          title: "部分附件未能加入",
          message: errors.slice(0, 3).join(" "),
          tone: "warning",
        });
    } finally {
      setReadingAttachments(false);
    }
  };

  const updateAttachment = (
    id: string,
    changes: Partial<StudioChatAttachment>,
  ) =>
    setAttachments((current) =>
      current.map((attachment) =>
        attachment.id === id ? { ...attachment, ...changes } : attachment,
      ),
    );

  return (
    <div className="ai-director-panel">
      <PanelHeader
        icon={<WandSparkles size={17} />}
        title="AI 对话编辑"
        subtitle={`${provider.provider === "local" ? "本地确定性模式" : studioProviderLabel(provider.provider)} · 对话生成提案，不会静默改稿`}
      />
      <div className="ai-context-chip">
        <span>
          <Sparkles size={13} />
        </span>
        <div>
          <b>{effectivePinnedTargetKey === "auto" ? "跟随当前选区" : "已固定编辑目标"}</b>
          <small>{pinnedTarget.label}</small>
        </div>
      </div>
      <div className="ai-scope-row">
        <label>
          <span>目标（支持 @）</span>
          <select
            aria-label="AI 编辑目标"
            value={effectivePinnedTargetKey}
            onChange={(event) => {
              const key = event.target.value;
              setPinnedTargetKey(key);
              setScopeOverride(null);
            }}
          >
            <option value="auto">自动 · {automaticTarget.label}</option>
            {targets.map((target) => (
              <option key={target.key} value={target.key}>
                {target.label} · {target.detail}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>动作意图</span>
          <select
            value={intent}
            onChange={(event) =>
              setIntent(event.target.value as StudioAiIntent | "auto")
            }
          >
            <option value="auto">自动判断</option>
            {AI_INTENTS.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="ai-scope-control">
        <span>安全作用范围</span>
        <select
          aria-label="AI 安全作用范围"
          value={scope}
          onChange={(event) => setScopeOverride(event.target.value as StudioAiScope)}
        >
          {["deck", "story", "slide", "section", "block", "element", "template", "qa"].map(
            (item) => (
              <option key={item} value={item}>
                {studioAiScopeLabel(item as StudioAiScope)}
              </option>
            ),
          )}
        </select>
      </label>

      <div className="ai-chat-thread" role="log" aria-live="polite" aria-label="AI 对话记录">
        {!messages.length ? (
          <div className="ai-welcome">
            <span>
              <Bot size={18} />
            </span>
            <p>
              直接说“把标题改成董事会结论”，或输入 @ 选择某一页、当前页对象。AI 只会生成可审阅提案，确认前原稿不会变化。
            </p>
          </div>
        ) : null}
        {messages.map((message) => (
          <article
            className={`ai-chat-message ${message.role} ${message.status}`}
            key={message.id}
            aria-label={`${message.role === "user" ? "你" : message.role === "assistant" ? "AI" : "系统"}消息`}
          >
            <header>
              <b>{message.role === "user" ? "你" : message.role === "assistant" ? "AI" : "系统"}</b>
              {message.request ? <span>{message.request.targetLabel}</span> : null}
              {message.provider ? <span>{studioProviderLabel(message.provider)}</span> : null}
            </header>
            <p>{message.content}</p>
            {message.request?.attachmentNames?.length ? (
              <small>
                附件：{message.request.attachmentNames.join("、")}
              </small>
            ) : null}
            {message.status === "pending" ? (
              <small>正在生成结构化修改，不会自动应用</small>
            ) : null}
            {message.status === "applied" ? <small>已由你确认应用</small> : null}
            {message.status === "dismissed" ? <small>提案已放弃</small> : null}
            {(message.status === "failed" || message.status === "cancelled") && message.request ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => retryMessage(message)}
              >
                <RotateCcw size={13} />
                重试这条请求
              </button>
            ) : null}
          </article>
        ))}
        <div ref={threadEndRef} />
      </div>

      {proposal ? (
        <div className="proposal-review">
          <div className="proposal-title">
            <span>
              <Check size={16} />
            </span>
            <div>
              <b>{proposal.value.title}</b>
              <small>{proposal.value.summary}</small>
            </div>
            <button
              aria-label="关闭 AI 提案"
              onClick={dismissProposal}
            >
              <X size={15} />
            </button>
          </div>
          <div className="proposal-meta">
            <span>置信度 {Math.round(proposal.value.confidence * 100)}%</span>
            <span>{studioProviderLabel(proposal.provider)}</span>
            <span>{proposal.value.operations.length} 项变更</span>
          </div>
          {proposal.value.risks.length ? (
            <div className="proposal-risks">
              <CircleHelp size={15} />
              <div>
                {proposal.value.risks.map((risk) => (
                  <p key={risk}>{risk}</p>
                ))}
              </div>
            </div>
          ) : null}
          {stale ? (
            <div className="proposal-risks">
              <CircleHelp size={15} />
              <div>
                <p>文稿已在提案生成后发生变化。请重新生成，避免覆盖新修改。</p>
              </div>
            </div>
          ) : null}
          <div className="proposal-diffs">
            {proposal.value.operations.map((operation) => (
              <label
                aria-label={`选择变更：${operation.description}`}
                key={operation.id}
              >
                <input
                  type="checkbox"
                  checked={proposal.selectedOperationIds.has(operation.id)}
                  onChange={(event) =>
                    setProposal((current) => {
                      if (!current) return current;
                      const selectedOperationIds = new Set(
                        current.selectedOperationIds,
                      );
                      if (event.target.checked)
                        selectedOperationIds.add(operation.id);
                      else selectedOperationIds.delete(operation.id);
                      return { ...current, selectedOperationIds };
                    })
                  }
                />
                <span>
                  <b>{operation.description}</b>
                  <small>
                    {operation.changes.map((change) => (
                      <span key={change.field}>
                        <em>{change.field}</em>
                        <del>{valuePreview(change.before)}</del>
                        <i>→</i>
                        <ins>{valuePreview(change.after)}</ins>
                      </span>
                    ))}
                  </small>
                </span>
              </label>
            ))}
          </div>
          <div className="proposal-reasons">
            <b>为什么这样改</b>
            {proposal.value.rationale.map((item) => (
              <p key={item}>· {item}</p>
            ))}
          </div>
          <div className="proposal-actions">
            <button onClick={dismissProposal}>放弃</button>
            <button
              disabled={!proposal.selectedOperationIds.size || stale}
              onClick={applyReviewedProposal}
            >
              <Check size={15} />
              应用 {proposal.selectedOperationIds.size} 项
            </button>
          </div>
        </div>
      ) : null}

      <div className="ai-quick-grid" aria-label="AI 快捷请求">
        {quick.map((item) => (
          <button
            key={item.intent}
            disabled={busy}
            onClick={() => void ask(item.intent, item.label)}
          >
            <span>
              {item.intent === "layout" ? (
                <LayoutTemplate size={15} />
              ) : item.intent === "data-to-visual" ? (
                <BarChart3 size={15} />
              ) : item.intent === "critique" ? (
                <CircleHelp size={15} />
              ) : (
                <Sparkles size={15} />
              )}
            </span>
            {item.label}
          </button>
        ))}
      </div>
      {attachments.length ? (
        <div className="ai-chat-attachments" aria-label="待发送资料附件">
          {attachments.map((attachment) => (
            <article className="ai-chat-attachment" key={attachment.id}>
              <header>
                <Paperclip size={14} />
                <span>
                  <b>{attachment.name}</b>
                  <small>
                    {attachment.kind.toUpperCase()} · {(attachment.size / 1024).toFixed(1)}KB
                    {attachment.truncated ? " · 已按上限截断" : ""}
                  </small>
                </span>
                <button
                  type="button"
                  aria-label={`移除附件 ${attachment.name}`}
                  onClick={() =>
                    setAttachments((current) =>
                      current.filter((item) => item.id !== attachment.id),
                    )
                  }
                >
                  <X size={14} />
                </button>
              </header>
              {attachment.kind === "image" ? (
                <div className="ai-image-attachment-fields">
                  <label>
                    <span>这张图是什么</span>
                    <input
                      value={attachment.description ?? ""}
                      maxLength={1_000}
                      onChange={(event) =>
                        updateAttachment(attachment.id, {
                          description: event.target.value,
                        })
                      }
                      placeholder="例如：蓝色桌面端产品截图，展示数据看板"
                    />
                  </label>
                  <label>
                    <span>用途</span>
                    <input
                      value={attachment.use ?? ""}
                      maxLength={500}
                      onChange={(event) =>
                        updateAttachment(attachment.id, { use: event.target.value })
                      }
                      placeholder="例如：功能页右侧主图 / 替换当前图片"
                    />
                  </label>
                  <label>
                    <span>优先级</span>
                    <select
                      value={attachment.priority ?? "normal"}
                      onChange={(event) =>
                        updateAttachment(attachment.id, {
                          priority: event.target.value as "low" | "normal" | "high",
                        })
                      }
                    >
                      <option value="low">低</option>
                      <option value="normal">普通</option>
                      <option value="high">高</option>
                    </select>
                  </label>
                </div>
              ) : null}
              {attachment.warning ? <p>{attachment.warning}</p> : null}
            </article>
          ))}
        </div>
      ) : null}
      <div className="ai-director-composer">
        <textarea
          rows={4}
          maxLength={4_000}
          value={instruction}
          onChange={(event) => setInstruction(event.target.value)}
          placeholder="告诉 AI 哪部分怎么改。输入 @ 可选择页面或当前页对象；Ctrl/⌘ + Enter 发送。"
          aria-label="告诉 AI 哪部分需要怎样修改"
          onKeyDown={(event) => {
            if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
              event.preventDefault();
              void ask();
            }
          }}
        />
        <button
          type="button"
          aria-label="添加资料附件"
          title="添加 TXT、MD、CSV、DOCX、XLSX、PPTX、PDF 或图片"
          disabled={
            readingAttachments || attachments.length >= STUDIO_CHAT_ATTACHMENT_LIMIT
          }
          onClick={() => attachmentInputRef.current?.click()}
        >
          {readingAttachments ? (
            <RotateCcw className="spin" size={16} />
          ) : (
            <Paperclip size={16} />
          )}
        </button>
        {loading ? (
          <button type="button" aria-label="取消 AI 生成" onClick={cancelRequest}>
            <Square size={16} />
          </button>
        ) : (
          <button
            type="button"
            aria-label="发送给 AI 并生成可审阅提案"
            disabled={busy || !instruction.trim()}
            onClick={() => void ask()}
          >
            <Send size={17} />
          </button>
        )}
      </div>
      <input
        ref={attachmentInputRef}
        hidden
        multiple
        type="file"
        accept=".txt,.md,.markdown,.csv,.docx,.xlsx,.pptx,.pdf,image/png,image/jpeg,image/gif"
        onChange={(event) => {
          void addAttachments(event.target.files);
          event.currentTarget.value = "";
        }}
      />
      {mentionSuggestions.length ? (
        <div className="ai-mention-suggestions" role="listbox" aria-label="可引用目标">
          {mentionSuggestions.map((target) => (
            <button
              type="button"
              role="option"
              aria-selected={target.key === effectivePinnedTargetKey}
              key={target.key}
              onClick={() => {
                setInstruction((current) => insertStudioChatMention(current, target));
                setPinnedTargetKey(target.key);
                setScopeOverride(null);
              }}
            >
              <b>@{target.label}</b>
              <small>{target.detail}</small>
            </button>
          ))}
        </div>
      ) : null}
      <div className="ai-footnote">
        <span>
          <Lock size={12} />
          选区上下文 · 有界对话记忆 · 逐项确认 · 可撤销
        </span>
        <button type="button" disabled={!messages.length && !proposal} onClick={clearConversation}>
          <Trash2 size={12} />
          清空对话
        </button>
      </div>
    </div>
  );
}

function QaPanel({
  report,
  onSelectIssue,
  onAskFix,
  loading = false,
}: {
  report: StudioQaReport;
  onSelectIssue: (slideId: string, elementId?: string) => void;
  onAskFix: () => void;
  loading?: boolean;
}) {
  const circumference = 2 * Math.PI * 39;
  return (
    <div className="qa-panel">
      <PanelHeader
        icon={<Gauge size={17} />}
        title="全稿质量检查"
        subtitle="结构、版式、可读性与无障碍"
      />
      <div className={`qa-score ${report.passed ? "passed" : "needs-work"}`}>
        <svg viewBox="0 0 92 92">
          <circle cx="46" cy="46" r="39" />
          <circle
            cx="46"
            cy="46"
            r="39"
            style={{
              strokeDasharray: circumference,
              strokeDashoffset: circumference * (1 - report.score / 100),
            }}
          />
        </svg>
        <div>
          <strong>{report.score}</strong>
          <span>/ 100</span>
        </div>
      </div>
      <div className="qa-summary">
        <span className="error">
          <b>{report.summary.errors}</b>阻断
        </span>
        <span className="warning">
          <b>{report.summary.warnings}</b>警告
        </span>
        <span>
          <b>{report.summary.info}</b>建议
        </span>
      </div>
      <button className="qa-fix-button" disabled={loading} onClick={onAskFix}>
        {loading ? (
          <RotateCcw className="spin" size={15} />
        ) : (
          <Sparkles size={15} />
        )}
        {loading ? "正在生成修复提案…" : "让 AI 生成修复提案"}
      </button>
      <div className="qa-issues">
        {report.issues.length ? (
          report.issues.map((issue) => (
            <button
              key={issue.id}
              onClick={() => onSelectIssue(issue.slideId, issue.elementId)}
            >
              <span className={issue.severity}>
                {issue.severity === "error"
                  ? "!"
                  : issue.severity === "warning"
                    ? "△"
                    : "i"}
              </span>
              <div>
                <b>{issue.message}</b>
                <small>
                  {studioQaCodeLabel(issue.code)} ·{" "}
                  {issue.elementId
                    ? `元素 ${issue.elementId.slice(-6)}`
                    : "页面"}
                </small>
              </div>
              <ArrowRight size={13} />
            </button>
          ))
        ) : (
          <div className="qa-clean">
            <Check size={22} />
            <b>未发现质量问题</b>
            <p>对象级检查已通过；导出引擎还会检查演示文件内部结构。</p>
          </div>
        )}
      </div>
    </div>
  );
}

export function StudioEditor({
  document,
  template,
  provider,
  exporting,
  autoSaveEnabled,
  onChange,
  onSave,
  onBack,
  onExport,
  onOpenTemplateDesigner,
  onNotify,
  saveStatus,
}: StudioEditorProps) {
  const [activeSlideId, setActiveSlideId] = useState(
    document.slides[0]?.id || "",
  );
  const [selectedTarget, setSelectedTarget] = useState<StudioTarget>({
    kind: "slide",
    id: document.slides[0]?.id,
  });
  const [selectedElementIds, setSelectedElementIds] = useState<string[]>([]);
  const [leftTab, setLeftTab] = useState<LeftTab>("slides");
  const [rightTab, setRightTab] = useState<RightTab>("design");
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [zoom, setZoom] = useState(78);
  const [showPlayback, setShowPlayback] = useState(false);
  const [showVisualAssets, setShowVisualAssets] = useState(false);
  const [visualAssets, setVisualAssets] = useState<VisualAssetBrief[]>([]);

  useEffect(() => {
    const compactViewport = window.matchMedia("(max-width: 720px)");
    const fitCompactCanvas = () => {
      if (!compactViewport.matches) return;
      const viewportWidth = window.visualViewport?.width ?? window.innerWidth;
      const fitZoom = fitMobileStudioZoom(viewportWidth);
      setZoom(fitZoom);
    };
    const enterCompactStudio = () => {
      if (!compactViewport.matches) return;
      setLeftOpen(false);
      setRightOpen(false);
      fitCompactCanvas();
    };
    enterCompactStudio();
    compactViewport.addEventListener("change", enterCompactStudio);
    window.addEventListener("resize", fitCompactCanvas);
    return () => {
      compactViewport.removeEventListener("change", enterCompactStudio);
      window.removeEventListener("resize", fitCompactCanvas);
    };
  }, []);

  const toggleLeftPanel = () => {
    const next = !leftOpen;
    setLeftOpen(next);
    if (next && window.matchMedia("(max-width: 720px)").matches) {
      setRightOpen(false);
    }
  };

  const toggleRightPanel = () => {
    const next = !rightOpen;
    setRightOpen(next);
    if (next && window.matchMedia("(max-width: 720px)").matches) {
      setLeftOpen(false);
    }
  };
  const [showGrid, setShowGrid] = useState(false);
  const [showSafeArea, setShowSafeArea] = useState(true);
  const [past, setPast] = useState<StudioDocument[]>(
    () => loadStudioHistory(document.id).past,
  );
  const [future, setFuture] = useState<StudioDocument[]>(
    () => loadStudioHistory(document.id).future,
  );
  const [proposal, setProposal] = useState<ProposalState | null>(null);
  const [externalAiLoading, setExternalAiLoading] = useState(false);
  const historyStorageWarningShown = useRef(false);
  const historyTransactionRef = useRef<{ key?: string; at: number }>({
    at: 0,
  });
  const elementClipboard = useRef<StudioClipboardPayload | null>(null);
  const documentRef = useRef(document);
  const activeSlide =
    document.slides.find((slide) => slide.id === activeSlideId) ??
    document.slides[0];
  const writableElementIds = useMemo(
    () =>
      new Set(
        activeSlide
          ? resolveStudioSlideScene(document, activeSlide).elements
              .filter(
                (entry) =>
                  entry.source === "slide" && !entry.effectiveLocked,
              )
              .map((entry) => entry.element.id)
          : [],
      ),
    [activeSlide, document],
  );
  const selection = useMemo(
    () => locate(document, selectedTarget),
    [document, selectedTarget],
  );
  const qaDocument = useDeferredValue(document);
  const qa = useMemo(() => runStudioQa(qaDocument), [qaDocument]);

  useEffect(() => {
    documentRef.current = document;
  }, [document]);

  useEffect(() => {
    const persisted = persistStudioHistory(document.id, { past, future });
    if (!persisted && !historyStorageWarningShown.current) {
      historyStorageWarningShown.current = true;
      onNotify({
        title: "撤销历史未能持久化",
        message:
          "浏览器会话存储空间不足；当前编辑不受影响，但离开编辑器后可能无法保留撤销记录。",
        tone: "warning",
      });
    }
  }, [document.id, past, future, onNotify]);

  const commit = useCallback(
    (operations: StudioOperation[], label?: string) => {
      if (!operations.length) return;
      try {
        const currentDocument = documentRef.current;
        const result = applyStudioOperations(currentDocument, operations);
        const typingOperation =
          operations.length === 1 &&
          operations[0].type === "update" &&
          (operations[0].path.join(".") === "text" ||
            (operations[0].target.kind === "document" &&
              operations[0].path.join(".") === "title"))
            ? operations[0]
            : undefined;
        const transactionKey = typingOperation
          ? `${typingOperation.target.kind}:${typingOperation.target.id ?? ""}:${typingOperation.path.join(".")}`
          : undefined;
        const now = Date.now();
        const coalescing = Boolean(
          transactionKey &&
            historyTransactionRef.current.key === transactionKey &&
            now - historyTransactionRef.current.at < 1_500,
        );
        historyTransactionRef.current = { key: transactionKey, at: now };
        documentRef.current = result.document;
        if (!coalescing)
          setPast((current) => [...current.slice(-19), currentDocument]);
        setFuture([]);
        onChange(result.document);
        if (label && !transactionKey)
          onNotify({
            title: label,
            message: `已应用 ${result.appliedOperationIds.length} 项对象操作，可随时撤销。`,
            tone: "success",
          });
      } catch (error) {
        onNotify({
          title: "这项修改没有应用",
          message: error instanceof Error ? error.message : "对象操作无效。",
          tone: "error",
        });
      }
    },
    [onChange, onNotify],
  );

  const undo = useCallback(() => {
    const previous = past.at(-1);
    if (!previous) return;
    historyTransactionRef.current = { at: 0 };
    setPast((current) => current.slice(0, -1));
    setFuture((current) => [document, ...current].slice(0, 20));
    onChange(previous);
  }, [past, document, onChange]);

  const redo = useCallback(() => {
    const next = future[0];
    if (!next) return;
    historyTransactionRef.current = { at: 0 };
    setFuture((current) => current.slice(1));
    setPast((current) => [...current.slice(-19), document]);
    onChange(next);
  }, [future, document, onChange]);

  const updateTarget = useCallback(
    (target: StudioTarget, path: string[], value: JsonValue, label: string) =>
      commit([
        {
          id: uid("op-update"),
          type: "update",
          actor: "user",
          label,
          target,
          path,
          value,
        },
      ]),
    [commit],
  );

  const updateTargetMany = useCallback(
    (
      target: StudioTarget,
      changes: Array<{ path: string[]; value: JsonValue }>,
      label: string,
    ) =>
      commit(
        changes.map((change) => ({
          id: uid("op-update"),
          type: "update" as const,
          actor: "user" as const,
          label,
          target,
          path: change.path,
          value: change.value,
        })),
      ),
    [commit],
  );

  const selectTarget = useCallback(
    (target: StudioTarget, additive = false) => {
      setProposal(null);
      if (target.kind === "element" && target.id) {
        const located = locate(document, target);
        if (located.slide) setActiveSlideId(located.slide.id);
        setSelectedElementIds((current) =>
          additive
            ? current.includes(target.id!)
              ? current.filter((id) => id !== target.id)
              : [...current, target.id!]
            : [target.id!],
        );
      } else setSelectedElementIds([]);
      setSelectedTarget(target);
    },
    [document],
  );

  const selectSlide = useCallback((id: string) => {
    setProposal(null);
    setActiveSlideId(id);
    setSelectedTarget({ kind: "slide", id });
    setSelectedElementIds([]);
  }, []);

  const selectElements = useCallback(
    (ids: string[], additive = false) => {
      setProposal(null);
      const expanded = ids.flatMap((id) =>
        activeSlide
          ? studioGroupMemberIds(document, activeSlide.id, id)
          : [id],
      ).filter((id) => writableElementIds.has(id));
      setSelectedElementIds((current) => {
        if (!additive) return [...new Set(expanded)];
        const next = new Set(current);
        for (const id of expanded) {
          if (next.has(id)) next.delete(id);
          else next.add(id);
        }
        return [...next];
      });
      const last = expanded.at(-1);
      if (last) setSelectedTarget({ kind: "element", id: last });
      else if (!additive) selectSlide(activeSlide?.id ?? "");
    },
    [activeSlide, document, selectSlide, writableElementIds],
  );

  const commitTransforms = useCallback(
    (
      changes: Record<
        string,
        { frame?: StudioFrame; rotation?: number }
      >,
    ) => {
      const operations: StudioOperation[] = [];
      for (const [elementId, change] of Object.entries(changes)) {
        if (change.frame)
          operations.push({
            id: uid("op-transform-frame"),
            type: "update",
            actor: "user",
            label: "变换元素",
            target: { kind: "element", id: elementId },
            path: ["frame"],
            value: asJson(change.frame),
          });
        if (change.rotation !== undefined)
          operations.push({
            id: uid("op-transform-rotation"),
            type: "update",
            actor: "user",
            label: "旋转元素",
            target: { kind: "element", id: elementId },
            path: ["rotation"],
            value: change.rotation,
          });
      }
      commit(operations, "已变换所选元素");
    },
    [commit],
  );

  const groupSelection = useCallback(() => {
    if (!activeSlide || selectedElementIds.length < 2) return;
    commit(
      createStudioGroupOperations(
        document,
        activeSlide.id,
        selectedElementIds,
        uid("element-group"),
        (prefix, index) => uid(`${prefix}-${index}`),
      ),
      "已组合所选元素",
    );
  }, [activeSlide, commit, document, selectedElementIds]);

  const ungroupSelection = useCallback(() => {
    if (!activeSlide || !selectedElementIds.length) return;
    commit(
      createStudioUngroupOperations(
        document,
        activeSlide.id,
        selectedElementIds,
        (prefix, index) => uid(`${prefix}-${index}`),
      ),
      "已取消组合",
    );
  }, [activeSlide, commit, document, selectedElementIds]);

  const insertElement = useCallback(
    (type: StudioElement["type"], source?: string, assetId?: string) => {
      if (!activeSlide) return;
      const preferredBlock =
        selection.block && !selection.block.locked && !selection.section?.locked
          ? selection.block
          : selection.section && !selection.section.locked
            ? selection.section.blocks.find((candidate) => !candidate.locked)
            : undefined;
      const block = preferredBlock ?? containingBlock(activeSlide);
      if (!block) return;
      const element = newElement(
        document,
        type,
        activeSlide.elements.length % 6,
      );
      if (type === "image" && source)
        (element as Extract<StudioElement, { type: "image" }>).source = source;
      if (type === "image" && assetId)
        (element as Extract<StudioElement, { type: "image" }>).assetId = assetId;
      commit([
        {
          id: uid("op-insert"),
          type: "insert",
          actor: "user",
          label: `添加${element.name}`,
          parent: { kind: "block", id: block.id },
          index: block.elements.length,
          value: asJson(element),
        },
      ]);
      setSelectedTarget({ kind: "element", id: element.id });
      setSelectedElementIds([element.id]);
    },
    [activeSlide, document, commit, selection.block, selection.section],
  );

  const addSection = useCallback(() => {
    if (!activeSlide) return;
    const sectionId = uid("section");
    const blockId = uid("block");
    const section: StudioSection = {
      id: sectionId,
      name: "新区块组",
      role: "custom",
      locked: false,
      visible: true,
      blocks: [
        {
          id: blockId,
          name: "内容板块",
          kind: "content",
          frame: { x: 0.75, y: 1.2, width: 11.83, height: 5.5 },
          layout: "absolute",
          locked: false,
          visible: true,
          elements: [],
        },
      ],
    };
    commit(
      [
        {
          id: uid("op-insert-section"),
          type: "insert",
          actor: "user",
          label: "新增区块组",
          parent: { kind: "slide", id: activeSlide.id },
          index: activeSlide.sections.length,
          value: asJson(section),
        },
      ],
      "已新增可编辑区块组",
    );
    setSelectedTarget({ kind: "section", id: sectionId });
    setSelectedElementIds([]);
  }, [activeSlide, commit]);

  const addBlock = useCallback(() => {
    if (!activeSlide) return;
    const targetSection =
      selection.section ??
      activeSlide.sections.find((section) => !section.locked) ??
      activeSlide.sections[0];
    if (!targetSection || targetSection.locked) {
      onNotify({
        title: "没有可写入的区块组",
        message: "请先解锁当前区块组，或新建一个区块组。",
        tone: "warning",
      });
      return;
    }
    const blockId = uid("block");
    const block: StudioBlock = {
      id: blockId,
      name: "新板块",
      kind: "content",
      frame: { x: 0.75, y: 1.2, width: 11.83, height: 5.5 },
      layout: "absolute",
      locked: false,
      visible: true,
      elements: [],
    };
    commit(
      [
        {
          id: uid("op-insert-block"),
          type: "insert",
          actor: "user",
          label: "新增板块",
          parent: { kind: "section", id: targetSection.id },
          index: targetSection.blocks.length,
          value: asJson(block),
        },
      ],
      "已新增可编辑板块",
    );
    setSelectedTarget({ kind: "block", id: blockId });
    setSelectedElementIds([]);
  }, [activeSlide, commit, onNotify, selection.section]);

  const uploadImage = useCallback(
    (file: File) => {
      if (!/^image\/(png|jpeg|gif)$/i.test(file.type)) {
        onNotify({
          title: "不支持的图片格式",
          message: "请选择可被 PowerPoint 原生嵌入的 PNG、JPEG 或 GIF 图片。",
          tone: "warning",
        });
        return;
      }
      if (file.size > 8 * 1024 * 1024) {
        onNotify({
          title: "图片过大",
          message: "请选择不超过 8MB 的 PNG、JPEG 或 GIF。",
          tone: "warning",
        });
        return;
      }
      const reader = new FileReader();
      reader.onload = async () => {
        if (typeof reader.result !== "string" || !activeSlide) return;
        const block = containingBlock(activeSlide);
        if (!block) return;
        try {
          const dimensions = await readImageDimensions(reader.result);
          const insertion = createImageAssetInsertion(documentRef.current, block.id, {
            assetId: uid("asset-image"),
            elementId: uid("element-image"),
            name: file.name,
            source: reader.result,
            mediaType: file.type,
            width: dimensions?.width,
            height: dimensions?.height,
            idFactory: (prefix, index) => uid(`${prefix}-${index}`),
          });
          commit(insertion.operations, "图片已加入项目素材");
          setSelectedTarget({ kind: "element", id: insertion.element.id });
          setSelectedElementIds([insertion.element.id]);
        } catch (error) {
          onNotify({
            title: "图片没有加入项目",
            message:
              error instanceof Error ? error.message : "请更换图片后重试。",
            tone: "error",
          });
        }
      };
      reader.onerror = () =>
        onNotify({
          title: "图片读取失败",
          message: "请更换文件后重试。",
          tone: "error",
        });
      reader.readAsDataURL(file);
    },
    [activeSlide, commit, onNotify],
  );

  const registerAiSourceImage = useCallback(
    async (file: File): Promise<string> => {
      if (!/^image\/(png|jpeg|gif)$/iu.test(file.type))
        throw new Error("只支持 PNG、JPEG 或 GIF 图片。");
      if (file.size > 8 * 1024 * 1024)
        throw new Error("用于 PPT 的图片不能超过 8MB。");
      const source = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () =>
          typeof reader.result === "string"
            ? resolve(reader.result)
            : reject(new Error("图片读取结果无效。"));
        reader.onerror = () => reject(new Error("图片读取失败。"));
        reader.readAsDataURL(file);
      });
      const dimensions = await readImageDimensions(source);
      const assetId = uid("asset-ai-source");
      const asset: StudioAsset = {
        id: assetId,
        kind: "image",
        name: file.name,
        source,
        mediaType: file.type,
        width: dimensions?.width,
        height: dimensions?.height,
        tags: ["uploaded", "ai-source"],
      };
      const current = documentRef.current;
      commit(
        [
          {
            id: uid("op-ai-source-image"),
            type: "update",
            actor: "user",
            label: "保存 AI 对话图片素材",
            target: { kind: "document", id: current.id },
            path: ["assets"],
            value: asJson([...current.assets, asset]),
          },
        ],
        "图片已加入项目素材",
      );
      return assetId;
    },
    [commit],
  );

  const replaceImage = useCallback(
    (elementId: string, file: File) => {
      if (!/^image\/(png|jpeg|gif)$/i.test(file.type)) {
        onNotify({
          title: "不支持的图片格式",
          message: "请选择 PNG、JPEG 或 GIF 图片。",
          tone: "warning",
        });
        return;
      }
      if (file.size > 8 * 1024 * 1024) {
        onNotify({
          title: "图片过大",
          message: "替换图片不能超过 8MB。",
          tone: "warning",
        });
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result !== "string") return;
        commit(
          [
            {
              id: uid("op-replace-image"),
              type: "update",
              actor: "user",
              label: "替换图片",
              target: { kind: "element", id: elementId },
              path: ["source"],
              value: reader.result,
            },
            {
              id: uid("op-detach-image-asset"),
              type: "update",
              actor: "user",
              label: "更新图片来源",
              target: { kind: "element", id: elementId },
              path: ["assetId"],
              value: null,
            },
          ],
          "图片已替换",
        );
      };
      reader.onerror = () =>
        onNotify({
          title: "图片读取失败",
          message: "请更换文件后重试。",
          tone: "error",
        });
      reader.readAsDataURL(file);
    },
    [commit, onNotify],
  );

  const deleteSelection = useCallback(() => {
    const targets = selectedElementIds.length
      ? selectedElementIds.map((id) => ({ kind: "element" as const, id }))
      : [selectedTarget];
    if (
      targets.some((target) => target.kind === "slide") &&
      document.slides.length <= 1
    ) {
      onNotify({
        title: "至少保留一页",
        message: "演示文稿不能删除最后一页。",
        tone: "warning",
      });
      return;
    }
    const wouldRemoveRequiredContainer = targets.some((target) => {
      if (target.kind !== "section" && target.kind !== "block") return false;
      const located = target.id ? locate(document, target) : undefined;
      if (target.kind === "section")
        return Boolean(located?.slide && located.slide.sections.length <= 1);
      return Boolean(located?.section && located.section.blocks.length <= 1);
    });
    if (wouldRemoveRequiredContainer) {
      onNotify({
        title: "至少保留一个可编辑区块",
        message:
          "页面必须保留至少一个章节和一个区块，才能继续插入与编辑内容。你可以删除区块内的对象，或先新建其他区块。",
        tone: "warning",
      });
      return;
    }
    if (
      targets.some(
        (target) => target.kind === "document" || target.kind === "theme",
      )
    )
      return;
    commit(
      targets.map((target) => ({
        id: uid("op-remove"),
        type: "remove" as const,
        actor: "user" as const,
        label: "删除对象",
        target,
      })),
    );
    selectSlide(activeSlide?.id ?? document.slides[0]?.id ?? "");
  }, [
    selectedElementIds,
    selectedTarget,
    document,
    commit,
    selectSlide,
    activeSlide,
    onNotify,
  ]);

  const duplicateSelection = useCallback(() => {
    const targets = selectedElementIds.length
      ? selectedElementIds.map((id) => ({ kind: "element" as const, id }))
      : [selectedTarget];
    if (
      targets.some(
        (target) => target.kind === "document" || target.kind === "theme",
      )
    )
      return;
    commit(
      targets.map((target) => ({
        id: uid("op-copy"),
        type: "duplicate" as const,
        actor: "user" as const,
        label: "复制对象",
        target,
      })),
    );
  }, [selectedElementIds, selectedTarget, commit]);

  const addSlide = useCallback(() => {
    const pageId = uid("slide");
    const deckSlide: DeckSlide = {
      id: pageId,
      type: "content",
      title: "新页面",
      subtitle: "用一句结论概括这一页",
      content: ["第一条关键信息", "第二条关键信息"],
      notes: "说明这一页在故事线中的作用。",
    };
    const created = createStudioDocument(
      {
        title: `${document.title}-${pageId}`,
        language: document.language,
        slides: [deckSlide],
      },
      template,
    ).slides[0];
    const newSlide = {
      ...created,
      id: pageId,
      name: "新页面",
      storySectionId: activeSlide?.storySectionId,
      layoutId:
        document.theme.layouts.find((layout) =>
          layout.category.toLowerCase().includes("content"),
        )?.id ?? created.layoutId,
      masterId: document.theme.masters[0]?.id,
    };
    commit([
      {
        id: uid("op-slide"),
        type: "insert",
        actor: "user",
        label: "添加页面",
        parent: { kind: "document", id: document.id },
        index: activeSlide
          ? document.slides.findIndex((slide) => slide.id === activeSlide.id) +
            1
          : document.slides.length,
        value: asJson(newSlide),
      },
    ]);
    setActiveSlideId(pageId);
    setSelectedTarget({ kind: "slide", id: pageId });
  }, [activeSlide, commit, document, template]);

  const reorderSlide = useCallback(
    (direction: -1 | 1) => {
      if (!activeSlide) return;
      const current = document.slides.findIndex(
        (slide) => slide.id === activeSlide.id,
      );
      const index = Math.max(
        0,
        Math.min(document.slides.length - 1, current + direction),
      );
      if (index !== current)
        commit([
          {
            id: uid("op-reorder"),
            type: "reorder",
            actor: "user",
            label: "重排页面",
            target: { kind: "slide", id: activeSlide.id },
            index,
          },
        ]);
    },
    [activeSlide, document.slides, commit],
  );

  const reorderSlideTo = useCallback(
    (slideId: string, index: number) => {
      const current = document.slides.findIndex((slide) => slide.id === slideId);
      if (current < 0 || current === index) return;
      commit([
        {
          id: uid("op-reorder"),
          type: "reorder",
          actor: "user",
          label: "拖拽重排页面",
          target: { kind: "slide", id: slideId },
          index,
        },
      ]);
    },
    [commit, document.slides],
  );

  const align = useCallback(
    (alignment: Extract<StudioOperation, { type: "align" }>["alignment"]) => {
      if (!activeSlide || selectedElementIds.length < 2) return;
      commit([
        {
          id: uid("op-align"),
          type: "align",
          actor: "user",
          label: "对齐元素",
          slideId: activeSlide.id,
          elementIds: selectedElementIds,
          alignment,
        },
      ]);
    },
    [activeSlide, selectedElementIds, commit],
  );

  const distribute = useCallback(
    (axis: "horizontal" | "vertical") => {
      if (!activeSlide || selectedElementIds.length < 3) return;
      commit([
        {
          id: uid("op-distribute"),
          type: "distribute",
          actor: "user",
          label: "等距分布",
          slideId: activeSlide.id,
          elementIds: selectedElementIds,
          axis,
        },
      ]);
    },
    [activeSlide, selectedElementIds, commit],
  );

  const stepLayer = useCallback(
    (direction: "forward" | "backward" | "front" | "back") => {
      const elementId = selectedElementIds.at(-1);
      if (!elementId) return;
      const operations = createLayerStepOperations(
        document,
        elementId,
        direction,
        (prefix, index) => uid(`${prefix}-${index}`),
      );
      commit(operations);
    },
    [commit, document, selectedElementIds],
  );

  const copySelectedElements = useCallback(() => {
    if (!selectedElementIds.length) return;
    elementClipboard.current = createStudioClipboardPayload(
      document,
      selectedElementIds,
    );
    onNotify({
      title: "已复制元素",
      message: `已复制 ${elementClipboard.current.elements.length} 个可编辑对象，可在任意页面粘贴。`,
      tone: "success",
    });
  }, [document, onNotify, selectedElementIds]);

  const pasteSelectedElements = useCallback(() => {
    if (!activeSlide || !elementClipboard.current) return;
    const block = containingBlock(activeSlide);
    if (!block) return;
    try {
      const pasted = createPasteOperations(
        document,
        block.id,
        elementClipboard.current,
        (prefix, index) => uid(`${prefix}-${index}`),
      );
      commit(pasted.operations, "已粘贴元素");
      setSelectedElementIds(pasted.elementIds);
      if (pasted.elementIds.at(-1))
        setSelectedTarget({ kind: "element", id: pasted.elementIds.at(-1) });
    } catch (error) {
      onNotify({
        title: "无法粘贴元素",
        message: error instanceof Error ? error.message : "剪贴板内容无效。",
        tone: "error",
      });
    }
  }, [activeSlide, commit, document, onNotify]);

  const nudgeSelection = useCallback(
    (x: number, y: number) => {
      commit(
        createNudgeOperations(
          document,
          selectedElementIds,
          { x, y },
          (prefix, index) => uid(`${prefix}-${index}`),
        ),
      );
    },
    [commit, document, selectedElementIds],
  );

  const instantiateComponent = useCallback(
    (component: StudioComponent) => {
      if (!activeSlide) return;
      const block = containingBlock(activeSlide);
      if (!block) return;
      try {
        const instance = createComponentInstantiationOperations(
          document,
          block.id,
          component,
          (prefix, index) => uid(`${prefix}-${index}`),
        );
        commit(instance.operations, `已插入「${component.name}」`);
        setSelectedElementIds(instance.elementIds);
        if (instance.elementIds.at(-1))
          setSelectedTarget({
            kind: "element",
            id: instance.elementIds.at(-1),
          });
      } catch (error) {
        onNotify({
          title: "组件没有插入",
          message: error instanceof Error ? error.message : "组件数据无效。",
          tone: "error",
        });
      }
    },
    [activeSlide, commit, document, onNotify],
  );

  const replaceAcrossDocument = useCallback(
    (search: string, replacement: string, matchCase: boolean) => {
      const operations = createFindReplaceOperations(
        document,
        search,
        replacement,
        matchCase,
        (prefix, index) => uid(`${prefix}-${index}`),
      );
      if (!operations.length) {
        onNotify({
          title: "没有找到匹配文字",
          message: "请检查查找内容或大小写选项。",
          tone: "warning",
        });
        return;
      }
      commit(operations, `已替换全稿 ${operations.length} 处内容`);
    },
    [commit, document, onNotify],
  );

  const applyRecipe = useCallback(
    (recipe: StudioRecipe) => {
      if (!activeSlide) return;
      const block = containingBlock(activeSlide);
      if (!block) return;
      if (recipe.recipeKind === "layout") {
        const ops = createLayoutRecipeOperations(
          document,
          activeSlide.id,
          block.id,
          recipe,
          (prefix, index) => uid(`${prefix}-${index}`),
        );
        commit(ops, `已应用「${recipe.name}」`);
        return;
      }
      const operations: StudioOperation[] = recipe.skeleton
        .slice(0, 8)
        .map((skeleton, index) => {
          const supported: StudioElement["type"] =
            skeleton.type === "connector" || skeleton.type === "group"
              ? "shape"
              : skeleton.type;
          const element = newElement(document, supported, index);
          element.name = skeleton.role;
          element.frame = {
            x: 0.85 + (index % 2) * 5.85,
            y: 1.55 + Math.floor(index / 2) * 1.45,
            width: 5.45,
            height: 1.1,
          };
          return {
            id: uid("op-component"),
            type: "insert",
            actor: "user",
            label: `插入${recipe.name}`,
            parent: { kind: "block", id: block.id },
            index: block.elements.length + index,
            value: asJson(element),
          };
        });
      commit(operations, `已插入「${recipe.name}」`);
    },
    [activeSlide, document, commit],
  );

  const applyProposal = useCallback(
    (state: ProposalState) => {
      if (!isStudioProposalCurrent(document, state)) {
        onNotify({
          title: "提案已过期",
          message:
            "文稿在提案生成后已经变化。请重新生成提案，避免覆盖刚完成的修改。",
          tone: "warning",
        });
        return 0;
      }
      if (state.directOperationsByReviewId) {
        const directOperations = coreOperationsForVisualPlacementReview(
          state.directOperationsByReviewId,
          state.selectedOperationIds,
        );
        if (!directOperations.length) {
          onNotify({
            title: "没有选中图片放置操作",
            message: "请至少勾选一项图片位置后再应用。",
            tone: "warning",
          });
          return 0;
        }
        try {
          // Revalidate locks and object targets against the current document.
          // `commit` performs the real transaction only after this succeeds.
          applyStudioOperations(document, directOperations);
        } catch (error) {
          onNotify({
            title: "图片放置提案不能应用",
            message:
              error instanceof Error
                ? error.message
                : "页面对象或锁定状态已经变化，请重新生成提案。",
            tone: "warning",
          });
          return 0;
        }
        commit(directOperations, "附件图片放置提案已应用");
        setProposal(null);
        return directOperations.length;
      }
      const operations = state.value.operations.filter((operation) =>
        state.selectedOperationIds.has(operation.id),
      );
      const operationIds = new Set(operations.map((operation) => operation.id));
      const subset: StudioProposal = {
        ...state.value,
        operations,
        diffs: state.value.diffs.filter((diff) =>
          operationIds.has(diff.operationId),
        ),
        affectedIds: [
          ...new Set(operations.map((operation) => operation.targetId)),
        ],
      };
      const adapted = adaptStudioProposal(document, subset, state.boundary);
      if (!adapted.operations.length) {
        onNotify({
          title: "这份提案仅供审阅",
          message: adapted.warnings[0] || "没有可自动应用的安全对象操作。",
          tone: "warning",
        });
        return 0;
      }
      commit(adapted.operations, "AI 提案已应用");
      setProposal(null);
      if (adapted.warnings.length)
        onNotify({
          title: "部分提案需要手动确认",
          message: adapted.warnings[0],
          tone: "warning",
        });
      return adapted.operations.length;
    },
    [document, commit, onNotify],
  );

  const selectQaIssue = useCallback((slideId: string, elementId?: string) => {
    setActiveSlideId(slideId);
    setSelectedTarget(
      elementId
        ? { kind: "element", id: elementId }
        : { kind: "slide", id: slideId },
    );
    setSelectedElementIds(elementId ? [elementId] : []);
    setRightTab("design");
  }, []);

  const askQaFix = useCallback(async () => {
    setRightTab("ai");
    setSelectedTarget({ kind: "document", id: document.id });
    setSelectedElementIds([]);
    setProposal(null);
    setExternalAiLoading(true);
    try {
      setProposal(
        await requestStudioAiProposal({
          document,
          target: { kind: "document", id: document.id },
          scope: "qa",
          intent: "fix-all",
          instruction:
            "根据当前 QA 报告生成对象级修复提案；先修复阻断项，再处理警告，保留事实、引用和品牌约束。",
          provider,
        }),
      );
    } catch (error) {
      onNotify({
        title: "AI 修复提案没有完成",
        message: error instanceof Error ? error.message : "请稍后重试。",
        tone: "error",
      });
    } finally {
      setExternalAiLoading(false);
    }
  }, [document, provider, onNotify]);

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (showPlayback) return;
      const editable =
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement ||
        event.target instanceof HTMLSelectElement ||
        (event.target instanceof HTMLElement && event.target.isContentEditable);
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      } else if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "y"
      ) {
        event.preventDefault();
        redo();
      } else if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "a" &&
        !editable
      ) {
        event.preventDefault();
        setSelectedElementIds(
          activeSlide?.elements
            .filter((element) => writableElementIds.has(element.id))
            .map((element) => element.id) ?? [],
        );
      } else if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "g" &&
        !editable
      ) {
        event.preventDefault();
        if (event.shiftKey) ungroupSelection();
        else groupSelection();
      } else if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "d" &&
        !editable
      ) {
        event.preventDefault();
        duplicateSelection();
      } else if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "c" &&
        !editable &&
        selectedElementIds.length
      ) {
        event.preventDefault();
        copySelectedElements();
      } else if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "v" &&
        !editable
      ) {
        event.preventDefault();
        pasteSelectedElements();
      } else if (
        (event.ctrlKey || event.metaKey) &&
        (event.key === "]" || event.key === "[") &&
        !editable
      ) {
        event.preventDefault();
        stepLayer(event.key === "]" ? "forward" : "backward");
      } else if (
        (event.key === "Delete" || event.key === "Backspace") &&
        !editable &&
        selectedElementIds.length
      ) {
        event.preventDefault();
        deleteSelection();
      } else if (
        !editable &&
        selectedElementIds.length &&
        ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)
      ) {
        event.preventDefault();
        const step = event.shiftKey ? 0.1 : 0.02;
        nudgeSelection(
          event.key === "ArrowLeft"
            ? -step
            : event.key === "ArrowRight"
              ? step
              : 0,
          event.key === "ArrowUp"
            ? -step
            : event.key === "ArrowDown"
              ? step
              : 0,
        );
      } else if (event.key === "Escape")
        selectSlide(activeSlide?.id ?? document.slides[0]?.id ?? "");
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [
    undo,
    redo,
    duplicateSelection,
    copySelectedElements,
    pasteSelectedElements,
    stepLayer,
    nudgeSelection,
    deleteSelection,
    groupSelection,
    ungroupSelection,
    selectedElementIds.length,
    selectSlide,
    activeSlide,
    writableElementIds,
    document.slides,
    showPlayback,
  ]);

  if (!activeSlide) return null;
  const compactTargetName =
    selection.element?.name ??
    selection.block?.name ??
    selection.section?.name ??
    selection.slide?.name ??
    document.title;
  return (
    <main
      className={`professional-studio ${leftOpen ? "" : "left-collapsed"} ${rightOpen ? "" : "right-collapsed"}`}
    >
      <header className="studio-topbar">
        <button
          aria-label="返回作品库"
          className="studio-back"
          onClick={onBack}
        >
          <ArrowLeft size={17} />
          <span>作品库</span>
        </button>
        <div className="studio-document-title">
          <input
            value={document.title}
            onChange={(event) =>
              updateTarget(
                { kind: "document", id: document.id },
                ["title"],
                event.target.value,
                "修改文档标题",
              )
            }
            aria-label="演示文稿名称"
          />
          <small>
            <span />
            {autoSaveEnabled ? "本地自动保存" : "手动保存模式"} ·{" "}
            {document.slides.length} 页
          </small>
        </div>
        <div className="studio-top-actions">
          <button
            className="studio-mobile-keep"
            onClick={undo}
            disabled={!past.length}
            title="撤销 Ctrl+Z"
            aria-label="撤销"
          >
            <Undo2 size={17} />
          </button>
          <button
            className="studio-mobile-keep"
            onClick={redo}
            disabled={!future.length}
            title="重做 Ctrl+Y"
            aria-label="重做"
          >
            <Redo2 size={17} />
          </button>
          <span className="studio-divider" />
          <button
            className={showGrid ? "active" : ""}
            onClick={() => setShowGrid((value) => !value)}
            title="网格"
          >
            <Grid3X3 size={17} />
          </button>
          <button
            className={showSafeArea ? "active" : ""}
            onClick={() => setShowSafeArea((value) => !value)}
            title="安全区"
          >
            <Maximize2 size={17} />
          </button>
          <button onClick={onOpenTemplateDesigner}>
            <Palette size={16} />
            <span>模板设计</span>
          </button>
          <button
            className="studio-playback-open"
            onClick={() => setShowPlayback(true)}
            title="从当前页开始网页放映"
            aria-label="从当前页开始放映"
          >
            <Presentation size={16} />
            <span>放映</span>
          </button>
          <button
            className="studio-save"
            onClick={onSave}
            title={
              autoSaveEnabled
                ? "立即保存并创建版本检查点"
                : "保存到本设备项目库并创建版本检查点"
            }
            aria-label="保存并创建版本检查点"
          >
            <Save size={16} />
            <span>{autoSaveEnabled ? "保存版本" : "保存"}</span>
          </button>
          <button
            aria-label={exporting ? "正在导出演示文稿" : "检查并导出演示文稿"}
            className="studio-export"
            onClick={() => onExport(qa)}
            disabled={exporting}
          >
            {exporting ? (
              <RotateCcw className="spin" size={16} />
            ) : (
              <Download size={16} />
            )}
            <span>检查并导出</span>
            <em>{qa.score}</em>
          </button>
        </div>
      </header>
      <div className="studio-commandbar">
        <button
          onClick={toggleLeftPanel}
          title="切换左侧面板"
        >
          <PanelLeftClose size={16} />
        </button>
        <div className="studio-insert-tools">
          {ELEMENT_TOOLS.slice(0, 6).map((tool) => (
            <button
              key={tool.type}
              onClick={() => insertElement(tool.type)}
              title={`插入${tool.label}`}
            >
              {tool.icon}
              <span>{tool.label}</span>
            </button>
          ))}
        </div>
        <span className="studio-divider" />
        <div className="studio-align-tools">
          <button
            disabled={selectedElementIds.length < 2}
            onClick={() => align("left")}
            title="左对齐"
          >
            <AlignStartVertical size={16} />
          </button>
          <button
            disabled={selectedElementIds.length < 2}
            onClick={() => align("center-x")}
            title="水平居中"
          >
            <AlignCenterVertical size={16} />
          </button>
          <button
            disabled={selectedElementIds.length < 2}
            onClick={() => align("right")}
            title="右对齐"
          >
            <AlignEndVertical size={16} />
          </button>
          <button
            disabled={selectedElementIds.length < 2}
            onClick={() => align("top")}
            title="顶对齐"
          >
            <AlignStartHorizontal size={16} />
          </button>
          <button
            disabled={selectedElementIds.length < 2}
            onClick={() => align("center-y")}
            title="垂直居中"
          >
            <AlignCenterHorizontal size={16} />
          </button>
          <button
            disabled={selectedElementIds.length < 2}
            onClick={() => align("bottom")}
            title="底对齐"
          >
            <AlignEndHorizontal size={16} />
          </button>
          <button
            disabled={selectedElementIds.length < 3}
            onClick={() => distribute("horizontal")}
            title="水平等距"
          >
            <MoveHorizontal size={16} />
          </button>
          <button
            disabled={selectedElementIds.length < 3}
            onClick={() => distribute("vertical")}
            title="垂直等距"
          >
            <MoveVertical size={16} />
          </button>
          <button
            disabled={selectedElementIds.length !== 1}
            onClick={() => stepLayer("forward")}
            title="上移一层 Ctrl+]"
          >
            <ArrowUp size={16} />
          </button>
          <button
            disabled={selectedElementIds.length !== 1}
            onClick={() => stepLayer("backward")}
            title="下移一层 Ctrl+["
          >
            <ArrowDown size={16} />
          </button>
          <button
            disabled={!selectedElementIds.length}
            onClick={copySelectedElements}
            title="复制元素 Ctrl+C"
          >
            <Copy size={16} />
          </button>
          <button onClick={pasteSelectedElements} title="粘贴元素 Ctrl+V">
            <ClipboardPaste size={16} />
          </button>
          <button
            disabled={selectedElementIds.length < 2}
            onClick={groupSelection}
            title="组合所选元素 Ctrl+G"
            aria-label="组合所选元素"
          >
            <Combine size={16} />
          </button>
          <button
            disabled={!selectedElementIds.some((id) =>
              Boolean(
                activeSlide.elements.find((element) => element.id === id)
                  ?.metadata?.groupId,
              ),
            )}
            onClick={ungroupSelection}
            title="取消组合 Ctrl+Shift+G"
            aria-label="取消组合"
          >
            <Ungroup size={16} />
          </button>
        </div>
        <span className="studio-selection-label">
          {selectedElementIds.length > 1
            ? `已选择 ${selectedElementIds.length} 个元素`
            : compactTargetName}
        </span>
        <div className="studio-zoom">
          <button
            aria-label="缩小画布"
            onClick={() =>
              setZoom((value) => Math.max(STUDIO_MIN_ZOOM, value - 10))
            }
          >
            <ZoomOut size={15} />
          </button>
          <input
            type="range"
            min={STUDIO_MIN_ZOOM}
            max="140"
            value={zoom}
            onChange={(event) => setZoom(Number(event.target.value))}
          />
          <span>{zoom}%</span>
          <button
            aria-label="放大画布"
            onClick={() => setZoom((value) => Math.min(140, value + 10))}
          >
            <ZoomIn size={15} />
          </button>
        </div>
        <button
          onClick={toggleRightPanel}
          title="切换右侧面板"
        >
          <PanelRightClose size={16} />
        </button>
      </div>
      {leftOpen || rightOpen ? (
        <button
          className="studio-mobile-panel-backdrop"
          onClick={() => {
            setLeftOpen(false);
            setRightOpen(false);
          }}
          aria-label="关闭侧边面板"
        />
      ) : null}
      {leftOpen ? (
        <aside className="studio-left">
          <div className="studio-left-tabs">
            {(
              [
                { id: "slides", icon: <FileText size={16} />, label: "页面" },
                { id: "story", icon: <ListTree size={16} />, label: "故事" },
                { id: "layers", icon: <Layers3 size={16} />, label: "图层" },
                { id: "insert", icon: <Plus size={17} />, label: "插入" },
              ] as Array<{ id: LeftTab; icon: React.ReactNode; label: string }>
            ).map((item) => (
              <button
                key={item.id}
                className={leftTab === item.id ? "active" : ""}
                onClick={() => setLeftTab(item.id)}
                title={item.label}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </div>
          <div className="studio-left-content">
            {leftTab === "slides" ? (
              <>
                <div className="studio-side-title">
                  <div>
                    <b>页面</b>
                    <small>{document.slides.length} 页 · 可拖拽对象</small>
                  </div>
                  <div>
                    <button onClick={() => reorderSlide(-1)} title="上移当前页">
                      <ArrowUp size={14} />
                    </button>
                    <button onClick={() => reorderSlide(1)} title="下移当前页">
                      <ArrowDown size={14} />
                    </button>
                    <button onClick={addSlide} title="添加页面">
                      <Plus size={15} />
                    </button>
                  </div>
                </div>
                <div className="studio-slide-list">
                  {document.slides.map((slide, index) => (
                    <SlideThumb
                      key={slide.id}
                      slide={slide}
                      index={index}
                      document={document}
                      active={slide.id === activeSlide.id}
                      onClick={() => selectSlide(slide.id)}
                      onReorder={reorderSlideTo}
                    />
                  ))}
                </div>
              </>
            ) : null}
            {leftTab === "story" ? (
              <>
                <div className="studio-side-title">
                  <div>
                    <b>故事线</b>
                    <small>章节与论证节奏</small>
                  </div>
                </div>
                <StoryPanel
                  document={document}
                  activeSlideId={activeSlide.id}
                  onSelectSlide={selectSlide}
                  onCommit={(sections, label) =>
                    updateTarget(
                      { kind: "document", id: document.id },
                      ["storySections"],
                      asJson(sections),
                      label,
                    )
                  }
                  onNotify={onNotify}
                />
              </>
            ) : null}
            {leftTab === "layers" ? (
              <>
                <div className="studio-side-title">
                  <div>
                    <b>页面结构</b>
                    <small>页面 → 区块 → 板块 → 元素</small>
                  </div>
                </div>
                <LayersPanel
                  slide={activeSlide}
                  target={selectedTarget}
                  selectedElementIds={selectedElementIds}
                  onSelect={selectTarget}
                  onAddSection={addSection}
                  onAddBlock={addBlock}
                />
              </>
            ) : null}
            {leftTab === "insert" ? (
              <InsertPanel
                document={document}
                onInsert={insertElement}
                onRecipe={applyRecipe}
                onComponent={instantiateComponent}
                onFindReplace={replaceAcrossDocument}
                onUpload={uploadImage}
                onInsertAsset={(assetId, source) =>
                  insertElement("image", source, assetId)
                }
                onOpenVisualAssets={() => setShowVisualAssets(true)}
              />
            ) : null}
          </div>
        </aside>
      ) : null}
      <section className="studio-center">
        <div className="studio-canvas-meta">
          <span>
            页面{" "}
            {document.slides.findIndex((slide) => slide.id === activeSlide.id) +
              1}{" "}
            / {document.slides.length}
          </span>
          <span>
            {document.canvas.width.toFixed(3)} ×{" "}
            {document.canvas.height.toFixed(3)} in · {document.theme.name}
          </span>
        </div>
        <StudioCanvas
          document={document}
          slide={activeSlide}
          selectedElementIds={selectedElementIds}
          zoom={zoom}
          showGrid={showGrid}
          showSafeArea={showSafeArea}
          onSelectElements={selectElements}
          onCommitTransforms={commitTransforms}
          onCommitText={(elementId, text) =>
            updateTarget(
              { kind: "element", id: elementId },
              ["text"],
              text,
              "在画布中编辑文字",
            )
          }
        />
        <div className="studio-bottom-status">
          {saveStatus ?? (
            <span className="studio-save-status-default">
              <Check size={13} />
              {autoSaveEnabled ? "更改将自动保存" : "手动保存模式；离开前请保存"}
            </span>
          )}
          <span>选中对象后可在右侧精调，也可按 Ctrl+D 复制</span>
          <span>质量 {qa.score} / 100</span>
        </div>
      </section>
      {rightOpen ? (
        <aside className="studio-right">
          <div className="studio-right-tabs">
            <button
              className={rightTab === "design" ? "active" : ""}
              onClick={() => setRightTab("design")}
            >
              <Settings2 size={15} />
              属性
            </button>
            <button
              className={rightTab === "ai" ? "active" : ""}
              onClick={() => setRightTab("ai")}
            >
              <Sparkles size={15} />
              AI
            </button>
            <button
              className={rightTab === "qa" ? "active" : ""}
              onClick={() => setRightTab("qa")}
            >
              <Gauge size={15} />
              质检
              <span className={qa.summary.errors ? "error" : ""}>
                {qa.summary.errors + qa.summary.warnings}
              </span>
            </button>
          </div>
          {rightTab === "design" ? (
            <PropertyInspector
              document={document}
              selection={selection}
              onUpdate={updateTarget}
              onUpdateMany={updateTargetMany}
              onDelete={deleteSelection}
              onDuplicate={duplicateSelection}
              onReplaceImage={replaceImage}
              onOpenTemplateDesigner={onOpenTemplateDesigner}
            />
          ) : null}
          {rightTab === "ai" ? (
            <AiPanel
              key={document.id}
              document={document}
              selection={selection}
              provider={provider}
              proposal={proposal}
              setProposal={setProposal}
              onApply={applyProposal}
              onRegisterSourceImage={registerAiSourceImage}
              onNotify={onNotify}
              externalLoading={externalAiLoading}
            />
          ) : null}
          {rightTab === "qa" ? (
            <QaPanel
              report={qa}
              onSelectIssue={selectQaIssue}
              onAskFix={() => void askQaFix()}
              loading={externalAiLoading}
            />
          ) : null}
        </aside>
      ) : null}
      <nav className="studio-mobile-dock" aria-label="手机编辑主导航">
        <button
          type="button"
          className={leftOpen && leftTab === "slides" ? "active" : ""}
          aria-pressed={leftOpen && leftTab === "slides"}
          onClick={() => {
            const close = leftOpen && leftTab === "slides";
            setLeftTab("slides");
            setRightOpen(false);
            setLeftOpen(!close);
          }}
        >
          <FileText size={20} />
          <span>页面</span>
        </button>
        <button
          type="button"
          className={leftOpen && leftTab === "insert" ? "active" : ""}
          aria-pressed={leftOpen && leftTab === "insert"}
          onClick={() => {
            const close = leftOpen && leftTab === "insert";
            setLeftTab("insert");
            setRightOpen(false);
            setLeftOpen(!close);
          }}
        >
          <Plus size={20} />
          <span>插入</span>
        </button>
        <button
          type="button"
          className={rightOpen && rightTab === "ai" ? "active" : ""}
          aria-pressed={rightOpen && rightTab === "ai"}
          onClick={() => {
            const close = rightOpen && rightTab === "ai";
            setRightTab("ai");
            setLeftOpen(false);
            setRightOpen(!close);
          }}
        >
          <Sparkles size={20} />
          <span>AI 助理</span>
        </button>
        <button
          type="button"
          className={rightOpen && rightTab === "design" ? "active" : ""}
          aria-pressed={rightOpen && rightTab === "design"}
          onClick={() => {
            const close = rightOpen && rightTab === "design";
            setRightTab("design");
            setLeftOpen(false);
            setRightOpen(!close);
          }}
        >
          <Settings2 size={20} />
          <span>属性</span>
        </button>
        <button
          type="button"
          className="studio-mobile-present"
          onClick={() => {
            setLeftOpen(false);
            setRightOpen(false);
            setShowPlayback(true);
          }}
        >
          <Presentation size={20} />
          <span>放映</span>
        </button>
      </nav>
      {showPlayback ? (
        <StudioPlaybackOverlay
          document={document}
          initialSlideId={activeSlide.id}
          onNavigate={selectSlide}
          onClose={() => setShowPlayback(false)}
        />
      ) : null}
      {showVisualAssets ? (
        <div className="visual-asset-modal" role="dialog" aria-modal="true">
          <div className="visual-asset-modal-card">
            <VisualAssetWorkbench
              document={document}
              assets={visualAssets}
              activeSlideId={activeSlide.id}
              mode="edit"
              onAssetsChange={setVisualAssets}
              onApply={(visualProposal: VisualAssetPlacementProposal) => {
                const ready = visualProposal.placements.filter(
                  (item) => item.status === "ready",
                ).length;
                commit(
                  visualProposal.operations,
                  `已应用 ${ready} 张图片的智能编排`,
                );
                setShowVisualAssets(false);
              }}
              onClose={() => setShowVisualAssets(false)}
            />
          </div>
        </div>
      ) : null}
    </main>
  );
}
