import type {
  DeckSlide,
  DeckSpec,
  TemplateSource,
  TemplateStyle,
} from "./types";
import type {
  JsonValue,
  StudioBlock,
  StudioDocument,
  StudioFill,
  StudioFrame,
  StudioIconElement,
  StudioShapeElement,
  StudioSlide,
  StudioTextStyle,
  StudioTimelineElement,
} from "./studio-types";

const BASE_WIDTH = 13.333;
const BASE_HEIGHT = 7.5;
const CONTENT_BINDING = /^slide\.(?:content|bullets)(?:\.|$)/u;
const IMAGE_INTENT =
  /(?:image|photo|picture|screenshot|illustration|full[- ]?bleed|图片|照片|配图|截图|插画|合影|背景图|主视觉)/iu;
const PROCESS_INTENT =
  /(?:timeline|roadmap|process|workflow|flow|sequence|steps?|phases?|milestones?|journey|loop|时间线|路线图|路标|流程|步骤|阶段|里程碑|闭环|链路|路径|波次|阶梯)/iu;
const COMPARISON_INTENT =
  /(?:compare|comparison|versus|\bvs\.?\b|alternatives?|options?|trade[- ]?offs?|matrix|对比|比较|差异|方案|选择|优缺点|矩阵|象限)/iu;
const HIERARCHY_INTENT =
  /(?:hierarchy|pyramid|pillars?|ecosystem|architecture|map|concentric|dashboard|层级|金字塔|支柱|架构|全景|地图|同心圆|仪表盘|指标卡)/iu;

type NativeShape = StudioShapeElement["shape"];
type ProfileId = "aurora" | "midnight" | "editorial" | "blueprint" | "custom";
type VisualIntent =
  | "cover"
  | "section"
  | "closing"
  | "quote"
  | "hero-metric"
  | "data-chart"
  | "data-table"
  | "process"
  | "comparison"
  | "relationship"
  | "image-slot"
  | "none";

interface VisualStyleProfile {
  id: ProfileId;
  nodeShape: NativeShape;
  cardShape: NativeShape;
  radius: number;
  strokeWidth: number;
  strokeDash: "solid" | "dash" | "dot";
  cardFillOpacity: number;
  shadow: boolean;
  timelineDirection: "horizontal" | "vertical";
  icons: readonly string[];
}

export interface VisualCompositionOptions {
  templateStyle?: TemplateStyle;
  templateSourceKind?: TemplateSource["kind"];
  /** Useful for template QA fixtures; normal generation is enabled by visualHint. */
  force?: boolean;
}

const PROFILES: Record<ProfileId, VisualStyleProfile> = {
  aurora: {
    id: "aurora",
    nodeShape: "ellipse",
    cardShape: "rounded-rectangle",
    radius: 0.22,
    strokeWidth: 0.7,
    strokeDash: "solid",
    cardFillOpacity: 0.96,
    shadow: true,
    timelineDirection: "horizontal",
    icons: ["✦", "●", "◇", "✓"],
  },
  midnight: {
    id: "midnight",
    nodeShape: "triangle",
    cardShape: "rectangle",
    radius: 0,
    strokeWidth: 1.35,
    strokeDash: "solid",
    cardFillOpacity: 0.9,
    shadow: true,
    timelineDirection: "vertical",
    icons: ["◆", "→", "■", "✓"],
  },
  editorial: {
    id: "editorial",
    nodeShape: "ellipse",
    cardShape: "rectangle",
    radius: 0,
    strokeWidth: 0.65,
    strokeDash: "solid",
    cardFillOpacity: 0.34,
    shadow: false,
    timelineDirection: "vertical",
    icons: ["●", "—", "○", "✓"],
  },
  blueprint: {
    id: "blueprint",
    nodeShape: "hexagon",
    cardShape: "rectangle",
    radius: 0,
    strokeWidth: 1.05,
    strokeDash: "dash",
    cardFillOpacity: 0.72,
    shadow: false,
    timelineDirection: "horizontal",
    icons: ["⬢", "+", "→", "✓"],
  },
  custom: {
    id: "custom",
    nodeShape: "ellipse",
    cardShape: "rounded-rectangle",
    radius: 0.12,
    strokeWidth: 0.8,
    strokeDash: "solid",
    cardFillOpacity: 0.92,
    shadow: false,
    timelineDirection: "horizontal",
    icons: ["●", "→", "◇", "✓"],
  },
};

function hash(value: string): string {
  let output = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    output ^= value.charCodeAt(index);
    output = Math.imul(output, 0x01000193) >>> 0;
  }
  return output.toString(36).padStart(7, "0");
}

function id(prefix: string, seed: string): string {
  const safe = seed
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 36);
  return `${prefix}-${safe || "visual"}-${hash(`${prefix}:${seed}`)}`.slice(0, 96);
}

function profileFor(style: TemplateStyle | undefined): VisualStyleProfile {
  return PROFILES[style && style in PROFILES ? (style as ProfileId) : "custom"];
}

function scaleFrame(document: StudioDocument, frame: StudioFrame): StudioFrame {
  const scaleX = document.canvas.width / BASE_WIDTH;
  const scaleY = document.canvas.height / BASE_HEIGHT;
  return {
    x: Number((frame.x * scaleX).toFixed(4)),
    y: Number((frame.y * scaleY).toFixed(4)),
    width: Number((frame.width * scaleX).toFixed(4)),
    height: Number((frame.height * scaleY).toFixed(4)),
  };
}

function fill(color: string, opacity = 1): StudioFill {
  return { type: "solid", color, opacity };
}

function metadata(
  profile: VisualStyleProfile,
  intent: VisualIntent,
  source: "structural" | "explicit-data" = "structural",
): Record<string, JsonValue> {
  return {
    visualComposer: true,
    visualProfile: profile.id,
    visualIntent: intent,
    evidencePolicy: source,
  };
}

function shape(
  document: StudioDocument,
  profile: VisualStyleProfile,
  seed: string,
  frame: StudioFrame,
  options: {
    shape?: NativeShape;
    role?: StudioShapeElement["role"];
    zIndex?: number;
    fillToken?: string;
    fillOpacity?: number;
    strokeToken?: string;
    strokeWidth?: number;
    strokeDash?: "solid" | "dash" | "dot";
    rotation?: number;
    text?: string;
    textStyle?: Partial<StudioTextStyle>;
    intent?: VisualIntent;
  } = {},
): StudioShapeElement {
  const fillToken = options.fillToken ?? "surface";
  const strokeToken = options.strokeToken ?? "primary";
  const role = options.role ?? "decorative";
  const textStyle: StudioTextStyle | undefined = options.text
    ? {
        fontFamily: document.theme.fonts.body,
        fontSize: 17,
        color: document.theme.colors.text,
        bold: false,
        align: "center",
        verticalAlign: "middle",
        lineHeight: 1.12,
        paragraphSpacing: 0,
        list: "none",
        columns: 1,
        overflow: "shrink",
        ...options.textStyle,
      }
    : undefined;
  return {
    id: id("visual-shape", seed),
    name: seed,
    type: "shape",
    shape: options.shape ?? profile.cardShape,
    frame: scaleFrame(document, frame),
    rotation: options.rotation ?? 0,
    zIndex: options.zIndex ?? (role === "decorative" ? -50 : 20),
    locked: false,
    visible: true,
    opacity: 1,
    role,
    text: options.text,
    textStyle,
    tokenBindings: {
      fillColor: fillToken,
      strokeColor: strokeToken,
      ...(options.text
        ? { textColor: "text", fontFamily: "body" as const }
        : {}),
    },
    style: {
      fill:
        options.shape === "line"
          ? { type: "none" }
          : fill(document.theme.colors[fillToken] ?? document.theme.colors.surface, options.fillOpacity ?? profile.cardFillOpacity),
      stroke: {
        color: document.theme.colors[strokeToken] ?? document.theme.colors.primary,
        width: options.strokeWidth ?? profile.strokeWidth,
        opacity: 1,
        dash: options.strokeDash ?? profile.strokeDash,
      },
      cornerRadius: options.shape === "rounded-rectangle" || (!options.shape && profile.radius)
        ? profile.radius
        : undefined,
      shadow:
        profile.shadow && role !== "decorative"
          ? {
              color: "000000",
              opacity: 0.14,
              blur: 7,
              offsetX: 0,
              offsetY: 2,
            }
          : undefined,
    },
    metadata: metadata(profile, options.intent ?? "relationship"),
  };
}

function icon(
  document: StudioDocument,
  profile: VisualStyleProfile,
  seed: string,
  glyph: string,
  frame: StudioFrame,
  intent: VisualIntent,
  colorToken = "primary",
  zIndex = 30,
): StudioIconElement {
  return {
    id: id("visual-icon", seed),
    name: seed,
    type: "icon",
    icon: glyph,
    color: document.theme.colors[colorToken] ?? document.theme.colors.primary,
    frame: scaleFrame(document, frame),
    rotation: 0,
    zIndex,
    locked: false,
    visible: true,
    opacity: 1,
    role: "decorative",
    altText: "Decorative brand symbol",
    tokenBindings: { iconColor: colorToken },
    metadata: metadata(profile, intent),
  };
}

function line(
  document: StudioDocument,
  profile: VisualStyleProfile,
  seed: string,
  frame: StudioFrame,
  intent: VisualIntent,
  colorToken = "primary",
  width = profile.strokeWidth,
  dash = profile.strokeDash,
): StudioShapeElement {
  return shape(document, profile, seed, frame, {
    shape: "line",
    fillToken: "background",
    strokeToken: colorToken,
    strokeWidth: width,
    strokeDash: dash,
    role: "decorative",
    intent,
  });
}

function blocks(slide: StudioSlide): StudioBlock[] {
  return slide.sections.flatMap((section) => section.blocks);
}

function visualBlock(document: StudioDocument, slide: StudioSlide): StudioBlock {
  const existing = blocks(slide).find(
    (block) => block.metadata?.visualComposer === true,
  );
  if (existing) return existing;
  const section = slide.sections[0];
  const block: StudioBlock = {
    id: id("visual-block", slide.id),
    name: document.language.startsWith("zh") ? "智能视觉编排" : "Visual composition",
    kind: "group",
    frame: { x: 0, y: 0, width: document.canvas.width, height: document.canvas.height },
    layout: "absolute",
    locked: false,
    visible: true,
    elements: [],
    metadata: { visualComposer: true },
  };
  section.blocks.push(block);
  return block;
}

function layoutRegion(
  document: StudioDocument,
  slide: StudioSlide,
  roles: Array<"body" | "media" | "data">,
): StudioFrame | undefined {
  const layout = document.theme.layouts.find((entry) => entry.id === slide.layoutId);
  const matches = layout?.regions.filter((region) => roles.includes(region.role as "body" | "media" | "data")) ?? [];
  if (!matches.length) return undefined;
  const left = Math.min(...matches.map((region) => region.frame.x));
  const top = Math.min(...matches.map((region) => region.frame.y));
  const right = Math.max(...matches.map((region) => region.frame.x + region.frame.width));
  const bottom = Math.max(...matches.map((region) => region.frame.y + region.frame.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function compositionFrame(document: StudioDocument, slide: StudioSlide): StudioFrame {
  const frame =
    layoutRegion(document, slide, ["body", "media", "data"]) ??
    scaleFrame(document, { x: 0.85, y: 1.55, width: 11.65, height: 4.95 });
  const retained = blocks(slide)
    .flatMap((block) => block.elements)
    .filter(
      (element) =>
        element.visible &&
        element.role !== "decorative" &&
        element.role !== "background" &&
        element.role !== "slide-title" &&
        element.role !== "deck-title" &&
        !CONTENT_BINDING.test(element.binding?.path ?? "") &&
        !["chart", "table", "metric", "timeline"].includes(element.type),
    );
  const occupiedBottom = Math.max(frame.y, ...retained.map((element) => element.frame.y + element.frame.height));
  if (occupiedBottom <= frame.y + frame.height * 0.32) {
    const y = occupiedBottom + Math.min(0.18, frame.height * 0.04);
    return { ...frame, y, height: Math.max(0.8, frame.y + frame.height - y) };
  }
  return frame;
}

function removeGeneratedCopy(slide: StudioSlide): void {
  for (const block of blocks(slide)) {
    block.elements = block.elements.filter(
      (element) => !CONTENT_BINDING.test(element.binding?.path ?? ""),
    );
  }
}

function syncElements(slide: StudioSlide): void {
  slide.elements = blocks(slide)
    .flatMap((block) => block.elements)
    .sort((left, right) => left.zIndex - right.zIndex || left.id.localeCompare(right.id));
}

function inferIntent(slide: DeckSlide, index: number): VisualIntent {
  if (slide.type === "cover") return "cover";
  if (slide.type === "section") return "section";
  if (slide.type === "closing" || slide.type === "end") return "closing";
  if (slide.type === "quote" || slide.quote) return "quote";
  if (slide.chart?.categories.length && slide.chart.series.length) return "data-chart";
  if (slide.columns?.length) return "data-table";
  if (slide.metric || slide.metrics?.length) return "hero-metric";
  const hint = `${slide.visualHint ?? ""} ${slide.title}`;
  if (IMAGE_INTENT.test(hint)) return "image-slot";
  if (PROCESS_INTENT.test(hint)) return "process";
  if (COMPARISON_INTENT.test(hint) || (slide.content?.length === 2 && index % 2 === 0))
    return "comparison";
  if (HIERARCHY_INTENT.test(hint)) return "relationship";
  if ((slide.content?.length ?? 0) >= 2) return index % 3 === 0 ? "process" : "relationship";
  return "none";
}

function decorateCover(
  document: StudioDocument,
  slide: StudioSlide,
  profile: VisualStyleProfile,
): void {
  const target = visualBlock(document, slide);
  if (profile.id === "aurora") {
    target.elements.push(
      shape(document, profile, `${slide.id}:aurora-orb-primary`, { x: 9.1, y: 0.08, width: 4.1, height: 4.1 }, { shape: "ellipse", fillToken: "primary", fillOpacity: 0.14, strokeWidth: 0, intent: "cover" }),
      shape(document, profile, `${slide.id}:aurora-orb-accent`, { x: 10.7, y: 4.8, width: 2.1, height: 2.1 }, { shape: "ellipse", fillToken: "accent", fillOpacity: 0.16, strokeWidth: 0, intent: "cover" }),
      shape(document, profile, `${slide.id}:aurora-rail`, { x: 0.82, y: 1.05, width: 1.05, height: 0.09 }, { shape: "rounded-rectangle", fillToken: "primary", fillOpacity: 1, strokeWidth: 0, intent: "cover" }),
      icon(document, profile, `${slide.id}:aurora-symbol`, profile.icons[0], { x: 10.15, y: 1.05, width: 0.72, height: 0.72 }, "cover", "primary"),
    );
  } else if (profile.id === "midnight") {
    target.elements.push(
      shape(document, profile, `${slide.id}:midnight-beam`, { x: 8.9, y: 0.2, width: 4.1, height: 4.3 }, { shape: "triangle", fillToken: "primary", fillOpacity: 0.13, strokeToken: "primary", strokeWidth: 1.2, rotation: 18, intent: "cover" }),
      line(document, profile, `${slide.id}:midnight-line-a`, { x: 8.2, y: 1.35, width: 4.4, height: 0 }, "cover", "primary", 1.25),
      line(document, profile, `${slide.id}:midnight-line-b`, { x: 9.1, y: 1.75, width: 3.3, height: 0 }, "cover", "accent", 0.75),
      icon(document, profile, `${slide.id}:midnight-symbol`, profile.icons[0], { x: 11.55, y: 0.76, width: 0.62, height: 0.62 }, "cover", "accent"),
    );
  } else if (profile.id === "editorial") {
    target.elements.push(
      shape(document, profile, `${slide.id}:editorial-rule`, { x: 0.45, y: 0.7, width: 0.08, height: 5.95 }, { shape: "rectangle", fillToken: "primary", fillOpacity: 1, strokeWidth: 0, intent: "cover" }),
      line(document, profile, `${slide.id}:editorial-baseline`, { x: 0.8, y: 6.65, width: 11.7, height: 0 }, "cover", "muted", 0.65),
      shape(document, profile, `${slide.id}:editorial-dot`, { x: 11.55, y: 0.82, width: 0.34, height: 0.34 }, { shape: "ellipse", fillToken: "accent", fillOpacity: 1, strokeWidth: 0, intent: "cover" }),
      icon(document, profile, `${slide.id}:editorial-symbol`, profile.icons[0], { x: 11.37, y: 1.28, width: 0.68, height: 0.68 }, "cover", "primary"),
    );
  } else if (profile.id === "blueprint") {
    for (let index = 0; index < 7; index += 1) {
      target.elements.push(
        line(document, profile, `${slide.id}:blueprint-grid-v:${index}`, { x: 0.8 + index * 1.8, y: 0.65, width: 0, height: 6.2 }, "cover", "muted", 0.45, "dot"),
      );
    }
    for (let index = 0; index < 4; index += 1) {
      target.elements.push(
        line(document, profile, `${slide.id}:blueprint-grid-h:${index}`, { x: 0.75, y: 1.05 + index * 1.55, width: 11.8, height: 0 }, "cover", "muted", 0.45, "dot"),
      );
    }
    target.elements.push(
      shape(document, profile, `${slide.id}:blueprint-node`, { x: 10.3, y: 1.05, width: 1.45, height: 1.2 }, { shape: "hexagon", fillToken: "surface", fillOpacity: 0.48, strokeToken: "primary", strokeWidth: 1.4, intent: "cover" }),
      icon(document, profile, `${slide.id}:blueprint-symbol`, profile.icons[0], { x: 10.68, y: 1.28, width: 0.68, height: 0.68 }, "cover", "primary"),
    );
  }
}

function decorateTransition(
  document: StudioDocument,
  slide: StudioSlide,
  profile: VisualStyleProfile,
  intent: "section" | "closing",
  index: number,
): void {
  const target = visualBlock(document, slide);
  const closing = intent === "closing";
  if (profile.id === "aurora") {
    target.elements.push(
      shape(document, profile, `${slide.id}:transition-orb`, closing ? { x: 9.5, y: 4.3, width: 3, height: 3 } : { x: 0.05, y: 4.28, width: 3.1, height: 3.1 }, { shape: "ellipse", fillToken: closing ? "accent" : "primary", fillOpacity: 0.12, strokeWidth: 0, intent }),
      icon(document, profile, `${slide.id}:transition-symbol`, closing ? "✓" : profile.icons[index % profile.icons.length], closing ? { x: 10.75, y: 5.68, width: 0.8, height: 0.8 } : { x: 0.62, y: 5.45, width: 0.75, height: 0.75 }, intent, closing ? "accent" : "primary"),
    );
  } else if (profile.id === "midnight") {
    target.elements.push(
      shape(document, profile, `${slide.id}:transition-wedge`, { x: closing ? 8.55 : 9.2, y: closing ? 4.5 : 0.5, width: closing ? 4.15 : 3.6, height: 2.4 }, { shape: "triangle", fillToken: closing ? "accent" : "primary", fillOpacity: 0.12, strokeWidth: 1, rotation: closing ? 180 : 0, intent }),
      line(document, profile, `${slide.id}:transition-beam`, { x: 0.8, y: closing ? 5.95 : 1.7, width: 11.7, height: 0 }, intent, closing ? "accent" : "primary", 1.35),
    );
  } else if (profile.id === "editorial") {
    target.elements.push(
      shape(document, profile, `${slide.id}:transition-rule`, { x: closing ? 1.3 : 0.65, y: closing ? 5.95 : 1.35, width: closing ? 10.7 : 0.08, height: closing ? 0.06 : 4.7 }, { shape: "rectangle", fillToken: closing ? "accent" : "primary", fillOpacity: 1, strokeWidth: 0, intent }),
      shape(document, profile, `${slide.id}:transition-dot`, closing ? { x: 11.9, y: 5.81, width: 0.3, height: 0.3 } : { x: 0.54, y: 1.2, width: 0.3, height: 0.3 }, { shape: "ellipse", fillToken: closing ? "accent" : "primary", fillOpacity: 1, strokeWidth: 0, intent }),
    );
  } else if (profile.id === "blueprint") {
    target.elements.push(
      shape(document, profile, `${slide.id}:transition-hex`, closing ? { x: 10.45, y: 5.25, width: 1.45, height: 1.2 } : { x: 0.75, y: 1.1, width: 1.45, height: 1.2 }, { shape: "hexagon", fillToken: "surface", fillOpacity: 0.5, strokeToken: closing ? "accent" : "primary", strokeWidth: 1.2, intent }),
      icon(document, profile, `${slide.id}:transition-icon`, closing ? "✓" : profile.icons[0], closing ? { x: 10.85, y: 5.48, width: 0.66, height: 0.66 } : { x: 1.15, y: 1.33, width: 0.66, height: 0.66 }, intent, closing ? "accent" : "primary"),
      line(document, profile, `${slide.id}:transition-datum`, { x: 0.75, y: closing ? 6.55 : 6.4, width: 11.7, height: 0 }, intent, "muted", 0.55, "dash"),
    );
  }
}

function parseTimelinePoint(point: string): { date?: string; label: string } {
  const matched = point.match(/^(.{1,14})[：:]\s*(.+)$/u);
  return matched ? { date: matched[1].trim(), label: matched[2].trim() } : { label: point };
}

function composeProcess(
  document: StudioDocument,
  slide: StudioSlide,
  source: DeckSlide,
  profile: VisualStyleProfile,
): void {
  const items = (source.content ?? source.bullets ?? []).slice(0, 8);
  if (items.length < 2) return;
  removeGeneratedCopy(slide);
  const target = visualBlock(document, slide);
  const frame = compositionFrame(document, slide);
  const timeline: StudioTimelineElement = {
    id: id("visual-timeline", slide.id),
    name: document.language.startsWith("zh") ? "可编辑流程时间线" : "Editable process timeline",
    type: "timeline",
    frame,
    rotation: 0,
    zIndex: 20,
    locked: false,
    visible: true,
    opacity: 1,
    role: "body",
    altText: source.title,
    direction: items.length > 5 ? "vertical" : profile.timelineDirection,
    items: items.map((point, index) => ({
      id: id("visual-step", `${slide.id}:${index}`),
      ...parseTimelinePoint(point),
      status: "future",
    })),
    metadata: metadata(profile, "process"),
  };
  target.elements.push(timeline);
  if (profile.id === "aurora") {
    target.elements.push(
      shape(document, profile, `${slide.id}:process-halo`, { x: 10.85, y: 1.35, width: 1.25, height: 1.25 }, { shape: "ellipse", fillToken: "primary", fillOpacity: 0.1, strokeWidth: 0, intent: "process" }),
    );
  } else if (profile.id === "midnight") {
    target.elements.push(
      line(document, profile, `${slide.id}:process-neon`, { x: 0.76, y: 1.3, width: 0, height: 4.95 }, "process", "accent", 1.2),
    );
  } else if (profile.id === "editorial") {
    target.elements.push(
      line(document, profile, `${slide.id}:process-editorial-rule`, { x: 0.72, y: 1.52, width: 0, height: 4.8 }, "process", "primary", 0.8),
    );
  } else if (profile.id === "blueprint") {
    target.elements.push(
      shape(document, profile, `${slide.id}:process-index`, { x: 11.45, y: 1.4, width: 0.72, height: 0.62 }, { shape: "hexagon", fillToken: "surface", fillOpacity: 0.55, strokeToken: "primary", intent: "process" }),
    );
  }
}

function composeComparison(
  document: StudioDocument,
  slide: StudioSlide,
  source: DeckSlide,
  profile: VisualStyleProfile,
): void {
  const points = (source.content ?? source.bullets ?? []).slice(0, 5);
  if (points.length < 2) return;
  removeGeneratedCopy(slide);
  const target = visualBlock(document, slide);
  const frame = compositionFrame(document, slide);
  const gap = Math.min(frame.width * 0.035, 0.28);
  const columns = points.length > 4 ? 2 : points.length;
  const rows = Math.ceil(points.length / columns);
  const width = (frame.width - gap * (columns - 1)) / columns;
  const height = (frame.height - gap * (rows - 1)) / rows;
  points.forEach((point, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const card: StudioFrame = {
      x: frame.x + column * (width + gap),
      y: frame.y + row * (height + gap),
      width,
      height,
    };
    target.elements.push(
      shape(document, profile, `${slide.id}:comparison-card:${index}`, card, {
        role: "body",
        text: point,
        fillToken: profile.id === "editorial" ? "background" : "surface",
        fillOpacity: profile.id === "editorial" ? 0.05 : profile.cardFillOpacity,
        strokeToken: index === 0 ? "primary" : index === 1 ? "accent" : "muted",
        textStyle: {
          fontSize: points.length > 3 ? 16 : 18,
          bold: points.length === 2,
          align: profile.id === "editorial" ? "left" : "center",
        },
        intent: "comparison",
      }),
      icon(
        document,
        profile,
        `${slide.id}:comparison-icon:${index}`,
        profile.icons[index % profile.icons.length],
        {
          x: card.x + card.width / 2 - 0.27,
          y: card.y - 0.12,
          width: 0.54,
          height: 0.54,
        },
        "comparison",
        index === 1 ? "accent" : "primary",
      ),
    );
  });
  if (points.length === 2) {
    target.elements.push(
      line(document, profile, `${slide.id}:comparison-divider`, { x: frame.x + frame.width / 2, y: frame.y + 0.22, width: 0, height: Math.max(0.2, frame.height - 0.44) }, "comparison", profile.id === "editorial" ? "primary" : "muted", profile.id === "midnight" ? 1.1 : 0.65),
    );
  }
}

function composeRelationship(
  document: StudioDocument,
  slide: StudioSlide,
  source: DeckSlide,
  profile: VisualStyleProfile,
): void {
  const points = (source.content ?? source.bullets ?? []).slice(0, 5);
  if (points.length < 2) return;
  removeGeneratedCopy(slide);
  const target = visualBlock(document, slide);
  const frame = compositionFrame(document, slide);

  if (profile.id === "midnight") {
    const railWidth = Math.min(1.45, frame.width * 0.16);
    target.elements.push(
      shape(document, profile, `${slide.id}:midnight-hub`, { x: frame.x, y: frame.y, width: railWidth, height: frame.height }, { shape: "rectangle", fillToken: "primary", fillOpacity: 0.1, strokeToken: "primary", strokeWidth: 1.2, intent: "relationship" }),
      icon(document, profile, `${slide.id}:midnight-hub-icon`, profile.icons[0], { x: frame.x + railWidth / 2 - 0.35, y: frame.y + frame.height / 2 - 0.35, width: 0.7, height: 0.7 }, "relationship", "accent"),
    );
    const gap = 0.16;
    const itemHeight = (frame.height - gap * (points.length - 1)) / points.length;
    points.forEach((point, index) => {
      const card = {
        x: frame.x + railWidth + 0.3,
        y: frame.y + index * (itemHeight + gap),
        width: frame.width - railWidth - 0.3,
        height: itemHeight,
      };
      target.elements.push(
        shape(document, profile, `${slide.id}:midnight-node:${index}`, card, { role: "body", text: point, fillToken: "surface", fillOpacity: 0.88, strokeToken: index === 0 ? "accent" : "primary", textStyle: { align: "left", fontSize: 17 }, intent: "relationship" }),
        line(document, profile, `${slide.id}:midnight-connector:${index}`, { x: frame.x + railWidth, y: card.y + card.height / 2, width: 0.3, height: 0 }, "relationship", index === 0 ? "accent" : "primary", 1),
      );
    });
    return;
  }

  if (profile.id === "editorial") {
    const gap = 0.12;
    const itemHeight = (frame.height - gap * (points.length - 1)) / points.length;
    const railX = frame.x + 0.32;
    target.elements.push(
      line(document, profile, `${slide.id}:editorial-spine`, { x: railX, y: frame.y + 0.18, width: 0, height: Math.max(0.2, frame.height - 0.36) }, "relationship", "primary", 0.85),
    );
    points.forEach((point, index) => {
      const y = frame.y + index * (itemHeight + gap);
      target.elements.push(
        shape(document, profile, `${slide.id}:editorial-index:${index}`, { x: railX - 0.17, y: y + itemHeight / 2 - 0.17, width: 0.34, height: 0.34 }, { shape: "ellipse", fillToken: index === 0 ? "primary" : "background", fillOpacity: 1, strokeToken: "primary", strokeWidth: 0.8, intent: "relationship" }),
        shape(document, profile, `${slide.id}:editorial-node:${index}`, { x: frame.x + 0.72, y, width: frame.width - 0.72, height: itemHeight }, { shape: "rectangle", role: "body", text: point, fillToken: "background", fillOpacity: 0.04, strokeToken: index === 0 ? "primary" : "muted", strokeWidth: 0.55, textStyle: { align: "left", fontSize: 17 }, intent: "relationship" }),
      );
    });
    return;
  }

  if (profile.id === "blueprint") {
    const gap = Math.min(0.34, frame.width * 0.035);
    const width = (frame.width - gap * (points.length - 1)) / points.length;
    points.forEach((point, index) => {
      const nodeFrame = {
        x: frame.x + index * (width + gap),
        y: frame.y + frame.height * 0.22,
        width,
        height: frame.height * 0.56,
      };
      target.elements.push(
        shape(document, profile, `${slide.id}:blueprint-node:${index}`, nodeFrame, { shape: index % 2 === 0 ? "hexagon" : "rectangle", role: "body", text: point, fillToken: "surface", fillOpacity: 0.58, strokeToken: index === 0 ? "accent" : "primary", strokeDash: "dash", textStyle: { fontSize: points.length > 4 ? 15 : 16 }, intent: "relationship" }),
      );
      if (index < points.length - 1) {
        target.elements.push(
          shape(document, profile, `${slide.id}:blueprint-arrow:${index}`, { x: nodeFrame.x + nodeFrame.width + 0.04, y: nodeFrame.y + nodeFrame.height / 2 - 0.13, width: Math.max(0.16, gap - 0.08), height: 0.26 }, { shape: "arrow", fillToken: "primary", fillOpacity: 0.72, strokeToken: "primary", strokeWidth: 0, intent: "relationship" }),
        );
      }
    });
    return;
  }

  const gap = Math.min(0.24, frame.width * 0.025);
  const columns = Math.min(3, points.length);
  const rows = Math.ceil(points.length / columns);
  const cardWidth = (frame.width - gap * (columns - 1)) / columns;
  const cardHeight = (frame.height - gap * (rows - 1)) / rows;
  const hub = { x: frame.x + frame.width / 2 - 0.42, y: frame.y + frame.height / 2 - 0.42, width: 0.84, height: 0.84 };
  target.elements.push(
    shape(document, profile, `${slide.id}:aurora-hub`, hub, { shape: "ellipse", fillToken: "primary", fillOpacity: 0.12, strokeToken: "primary", strokeWidth: 1, intent: "relationship" }),
    icon(document, profile, `${slide.id}:aurora-hub-icon`, profile.icons[0], { x: hub.x + 0.16, y: hub.y + 0.16, width: 0.52, height: 0.52 }, "relationship", "primary"),
  );
  points.forEach((point, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const card = {
      x: frame.x + column * (cardWidth + gap),
      y: frame.y + row * (cardHeight + gap),
      width: cardWidth,
      height: cardHeight,
    };
    target.elements.push(
      shape(document, profile, `${slide.id}:aurora-node:${index}`, card, { role: "body", text: point, fillToken: "surface", fillOpacity: 0.94, strokeToken: index === 0 ? "primary" : index === 1 ? "secondary" : "accent", strokeWidth: 0.65, textStyle: { fontSize: points.length > 4 ? 16 : 17 }, intent: "relationship" }),
    );
  });
}

function styleNativeData(
  document: StudioDocument,
  slide: StudioSlide,
  source: DeckSlide,
  profile: VisualStyleProfile,
  intent: "data-chart" | "data-table" | "hero-metric",
): void {
  const dataElements = blocks(slide)
    .flatMap((block) => block.elements)
    .filter((element) => ["chart", "table", "metric"].includes(element.type));
  const palette = [
    document.theme.colors.primary,
    document.theme.colors.accent,
    document.theme.colors.secondary,
    document.theme.colors.positive,
    document.theme.colors.muted,
    document.theme.colors.negative,
  ];
  for (const element of dataElements) {
    element.altText ||= source.title;
    element.metadata = {
      ...(element.metadata ?? {}),
      ...metadata(profile, intent, "explicit-data"),
    };
    if (element.type === "chart") {
      element.name = document.language.startsWith("zh") ? "可编辑数据图表" : "Editable data chart";
      element.series = element.series.map((series, index) => ({
        ...series,
        color: palette[index % palette.length],
      }));
    } else if (element.type === "table") {
      element.name = document.language.startsWith("zh") ? "可编辑数据表格" : "Editable data table";
      element.striped = profile.id === "blueprint" || profile.id === "midnight";
    } else {
      element.name = document.language.startsWith("zh") ? "核心指标" : "Hero metric";
      element.tokenBindings = { textColor: "primary", fontFamily: "heading" };
      element.style = {
        ...element.style,
        fill: fill(document.theme.colors.surface, profile.cardFillOpacity),
        stroke: {
          color: document.theme.colors.primary,
          width: profile.strokeWidth,
          dash: profile.strokeDash,
          opacity: 1,
        },
        cornerRadius: profile.radius,
      };
    }
  }

  if (intent === "hero-metric") {
    const metrics = dataElements.filter((element) => element.type === "metric");
    if (metrics.length === 1) {
      const region = layoutRegion(document, slide, ["data", "media", "body"]);
      if (region) {
        metrics[0].frame = {
          x: region.x + region.width * 0.42,
          y: region.y + region.height * 0.16,
          width: region.width * 0.52,
          height: region.height * 0.62,
        };
        metrics[0].valueStyle.fontSize = Math.max(42, metrics[0].valueStyle.fontSize);
      }
    }
  }

  const target = visualBlock(document, slide);
  target.elements.push(
    shape(document, profile, `${slide.id}:data-accent`, { x: 0.76, y: 1.35, width: 0.08, height: 4.9 }, { shape: "rectangle", fillToken: intent === "hero-metric" ? "accent" : "primary", fillOpacity: 1, strokeWidth: 0, intent }),
  );
}

function decorateQuote(
  document: StudioDocument,
  slide: StudioSlide,
  profile: VisualStyleProfile,
): void {
  const quote = blocks(slide)
    .flatMap((block) => block.elements)
    .find((element) => element.type === "quote");
  if (quote?.type === "quote") {
    quote.name = document.language.startsWith("zh") ? "引语" : "Quotation";
    quote.tokenBindings = { textColor: "text", fontFamily: profile.id === "editorial" ? "heading" : "body" };
    quote.style = {
      ...quote.style,
      fill: profile.id === "editorial" ? { type: "none" } : fill(document.theme.colors.surface, profile.cardFillOpacity),
      stroke: {
        color: document.theme.colors[profile.id === "midnight" ? "accent" : "primary"],
        width: profile.strokeWidth,
        dash: profile.strokeDash,
        opacity: 1,
      },
      cornerRadius: profile.radius,
    };
    quote.metadata = { ...(quote.metadata ?? {}), ...metadata(profile, "quote") };
  }
  const target = visualBlock(document, slide);
  target.elements.push(
    shape(document, profile, `${slide.id}:quote-rule`, { x: 1.08, y: 1.72, width: 0.08, height: 3.75 }, { shape: "rectangle", fillToken: profile.id === "midnight" ? "accent" : "primary", fillOpacity: 1, strokeWidth: 0, intent: "quote" }),
    icon(document, profile, `${slide.id}:quote-icon`, "“", { x: 10.85, y: 1.15, width: 0.82, height: 0.82 }, "quote", profile.id === "midnight" ? "accent" : "primary"),
  );
}

function composeSlide(
  document: StudioDocument,
  studioSlide: StudioSlide,
  deckSlide: DeckSlide,
  profile: VisualStyleProfile,
  index: number,
): void {
  const intent = inferIntent(deckSlide, index);
  switch (intent) {
    case "cover":
      decorateCover(document, studioSlide, profile);
      break;
    case "section":
      decorateTransition(document, studioSlide, profile, "section", index);
      break;
    case "closing":
      decorateTransition(document, studioSlide, profile, "closing", index);
      break;
    case "quote":
      decorateQuote(document, studioSlide, profile);
      break;
    case "process":
      composeProcess(document, studioSlide, deckSlide, profile);
      break;
    case "comparison":
      composeComparison(document, studioSlide, deckSlide, profile);
      break;
    case "relationship":
      composeRelationship(document, studioSlide, deckSlide, profile);
      break;
    case "data-chart":
    case "data-table":
    case "hero-metric":
      styleNativeData(document, studioSlide, deckSlide, profile, intent);
      break;
    case "image-slot":
      // Uploaded/generated images are placed by the asset planner. Template
      // chrome remains decorative and never blocks that writable region.
      if (studioSlide.type === "cover") decorateCover(document, studioSlide, profile);
      break;
    case "none":
      break;
  }
  syncElements(studioSlide);
}

interface SourceTableCandidate {
  headers: string[];
  rows: string[][];
  sourceLabel: string;
}

function delimitedRow(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (quoted) {
      if (character === '"' && line[index + 1] === '"') {
        value += '"';
        index += 1;
      } else if (character === '"') quoted = false;
      else value += character;
    } else if (character === '"') quoted = true;
    else if (character === delimiter) {
      cells.push(value.trim().slice(0, 240));
      value = "";
    } else value += character;
  }
  cells.push(value.trim().slice(0, 240));
  return cells;
}

function sourceTableCandidates(sourceContext: string | undefined): SourceTableCandidate[] {
  if (!sourceContext?.trim()) return [];
  const lines = sourceContext.replace(/\r\n?/gu, "\n").split("\n");
  const sections: Array<{ label: string; lines: string[] }> = [];
  let current: { label: string; lines: string[] } | undefined;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    const attachment = line.match(/^\[(?:附件|attachment)[：:]\s*([^；;\]]+)/iu);
    if (attachment) {
      current = /(?:类型|type)\s*=\s*(?:csv|xlsx)/iu.test(line)
        ? { label: attachment[1].trim().slice(0, 180), lines: [] }
        : undefined;
      if (current) sections.push(current);
      continue;
    }
    if (current) current.lines.push(rawLine);
  }

  const candidates: SourceTableCandidate[] = [];
  for (const section of sections) {
    let group: string[] = [];
    const flush = () => {
      if (group.length < 3) {
        group = [];
        return;
      }
      const delimiter = ["\t", ",", ";"]
        .map((value) => ({
          value,
          score: group.slice(0, 12).filter((line) => line.includes(value)).length,
        }))
        .sort((left, right) => right.score - left.score)[0];
      if (!delimiter?.score) {
        group = [];
        return;
      }
      const parsed = group
        .map((line) => delimitedRow(line, delimiter.value))
        .filter((row) => row.length >= 2 && row.length <= 12);
      if (parsed.length < 3) {
        group = [];
        return;
      }
      const frequencies = new Map<number, number>();
      parsed.forEach((row) => frequencies.set(row.length, (frequencies.get(row.length) ?? 0) + 1));
      const width = [...frequencies.entries()].sort((left, right) => right[1] - left[1])[0]?.[0] ?? 0;
      const stable = parsed.filter((row) => row.length === width);
      if (width >= 2 && width <= 6 && stable.length >= 3) {
        const headers = stable[0].map((value, index) => value || `Column ${index + 1}`);
        const rows = stable
          .slice(1, 13)
          .filter((row) => row.some((value) => value.trim()))
          .map((row) => row.map((value) => value.slice(0, 240)));
        if (rows.length >= 2) candidates.push({ headers, rows, sourceLabel: section.label });
      }
      group = [];
    };

    for (const rawLine of section.lines) {
      const line = rawLine.trim();
      if (!line || /^\[[^\]]+\]$/u.test(line)) {
        flush();
        continue;
      }
      group.push(rawLine);
    }
    flush();
  }
  return candidates;
}

function numericCell(value: string): { value: number; suffix?: string } | undefined {
  const trimmed = value.trim();
  if (!trimmed || /\d[-/]\d/u.test(trimmed)) return undefined;
  const percentage = /[%％]$/u.test(trimmed);
  const negative = /^\(.+\)$/u.test(trimmed);
  const normalized = trimmed
    .replace(/^\((.*)\)$/u, "$1")
    .replace(/^[¥￥$€£]\s*/u, "")
    .replace(/[%％,，\s]/gu, "");
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/u.test(normalized)) return undefined;
  const number = Number(normalized) * (negative ? -1 : 1);
  if (!Number.isFinite(number) || Math.abs(number) > 1e15) return undefined;
  return { value: number, ...(percentage ? { suffix: "%" } : {}) };
}

function sourceNote(existing: string | undefined, labels: string[]): string {
  if (/\[sources?\]/iu.test(existing ?? "")) return existing ?? "";
  const source = labels.filter(Boolean).slice(0, 3).join("、");
  return [existing?.trim(), source ? `[Sources] ${source}` : ""].filter(Boolean).join("\n");
}

/**
 * Adds a native chart/table only from a locally extracted CSV/XLSX table.
 * General prose and model output are never parsed into quantitative series.
 */
export function enrichDeckWithSourceBackedVisuals(
  input: DeckSpec,
  sourceContext?: string,
  sourceNames: string[] = [],
): DeckSpec {
  const candidates = sourceTableCandidates(sourceContext);
  if (!candidates.length) return input;
  const deck = structuredClone(input);
  const usedSlides = new Set<number>();

  const targetIndex = (): number => {
    const usable = (slide: DeckSlide, index: number) =>
      !usedSlides.has(index) &&
      slide.type !== "cover" &&
      slide.type !== "section" &&
      slide.type !== "quote" &&
      slide.type !== "closing" &&
      slide.type !== "end" &&
      !slide.chart &&
      !slide.columns?.length &&
      !slide.metric &&
      !slide.metrics?.length;
    const data = deck.slides.findIndex((slide, index) => slide.type === "data" && usable(slide, index));
    return data >= 0 ? data : deck.slides.findIndex(usable);
  };

  let chartAdded = false;
  let tableAdded = false;
  for (const candidate of candidates) {
    const numericColumns = candidate.headers
      .map((name, column) => ({
        name,
        column,
        cells: candidate.rows.map((row) => numericCell(row[column] ?? "")),
      }))
      .filter(
        (entry) =>
          entry.column > 0 &&
          entry.cells.length >= 2 &&
          entry.cells.every(Boolean),
      )
      .slice(0, 6);
    const index = targetIndex();
    if (index < 0) break;
    const slide = deck.slides[index];
    const labels = [candidate.sourceLabel, ...sourceNames];

    if (!chartAdded && numericColumns.length) {
      const suffixes = numericColumns.flatMap((entry) =>
        entry.cells.map((cell) => cell?.suffix).filter(Boolean),
      );
      const commonSuffix =
        suffixes.length === numericColumns.length * candidate.rows.length &&
        new Set(suffixes).size === 1
          ? suffixes[0]
          : undefined;
      slide.chart = {
        type: /(?:date|time|year|month|week|日期|时间|年|月|周)/iu.test(candidate.headers[0])
          ? "line"
          : "column",
        categories: candidate.rows.map((row, rowIndex) => row[0] || `Row ${rowIndex + 1}`),
        series: numericColumns.map((entry) => ({
          name: entry.name,
          values: entry.cells.map((cell) => cell?.value ?? 0),
        })),
        showLegend: numericColumns.length > 1,
        ...(commonSuffix ? { valueSuffix: commonSuffix } : {}),
      };
      slide.visualHint = documentLanguage(deck).startsWith("zh")
        ? "基于用户表格数据的原生可编辑图表"
        : "Native editable chart backed by the supplied table";
      slide.notes = sourceNote(slide.notes, labels);
      chartAdded = true;
      usedSlides.add(index);
      continue;
    }

    if (!tableAdded) {
      slide.columns = candidate.rows.slice(0, 8).map((row) => ({
        title: row[0] || candidate.headers[0],
        body: row
          .slice(1)
          .map((value, column) => `${candidate.headers[column + 1]}：${value}`)
          .join(" · "),
      }));
      slide.visualHint = documentLanguage(deck).startsWith("zh")
        ? "基于用户表格数据的原生可编辑表格"
        : "Native editable table backed by the supplied source";
      slide.notes = sourceNote(slide.notes, labels);
      tableAdded = true;
      usedSlides.add(index);
    }
    if (chartAdded && tableAdded) break;
  }
  return deck;
}

function documentLanguage(deck: DeckSpec): string {
  return deck.language || "zh-CN";
}

/**
 * Turns the provider's semantic visual hints into native, editable Studio
 * objects. It never infers numeric series from prose: charts and data tables
 * are styled only when the DeckSpec already contains explicit source data.
 */
export function composeStudioVisuals(
  input: StudioDocument,
  deck: DeckSpec,
  options: VisualCompositionOptions = {},
): StudioDocument {
  const enabled =
    options.force === true ||
    deck.slides.some((slide) => Boolean(slide.visualHint?.trim()));
  if (!enabled) return input;

  const document = structuredClone(input);
  const profile = profileFor(options.templateStyle);
  document.theme.metadata = {
    ...(document.theme.metadata ?? {}),
    visualComposer: "narrative-layout-matrix-v1",
    visualProfile: profile.id,
    templateSourceKind: options.templateSourceKind ?? "built-in",
  };
  document.generation.skills = [
    ...new Set([
      ...document.generation.skills,
      "direct-presentations",
      "narrative-layout-matrix",
      "native-visual-composer",
    ]),
  ];
  document.slides.forEach((slide, index) => {
    const source = deck.slides[index];
    if (source) composeSlide(document, slide, source, profile, index);
  });
  return document;
}
