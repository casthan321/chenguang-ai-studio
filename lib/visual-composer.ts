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
  StudioImageElement,
  StudioShapeElement,
  StudioSlide,
  StudioTextStyle,
  StudioTimelineElement,
} from "./studio-types";
import {
  gridColumns,
  planCommercialLayout,
  type CommercialLayoutPlan,
  type CommercialSilhouette,
} from "./commercial-layout-system";

const BASE_WIDTH = 13.333;
const BASE_HEIGHT = 7.5;
const CONTENT_BINDING = /^slide\.(?:content|bullets)(?:\.|$)/u;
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
  | "timeline"
  | "roadmap"
  | "comparison"
  | "diagnostic"
  | "relationship"
  | "statement"
  | "narrative-split"
  | "case-study"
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

const PREMIUM_MEDIA_BY_PROFILE: Readonly<Record<Exclude<ProfileId, "custom">, string>> = {
  aurora: "/premium-media/aurora-cover-v1.png",
  midnight: "/premium-media/midnight-cover-v1.png",
  editorial: "/premium-media/editorial-cover-v1.png",
  blueprint: "/premium-media/blueprint-cover-v1.png",
};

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
  const explicitTextColor = options.textStyle?.color;
  const textColorToken = explicitTextColor
    ? Object.entries(document.theme.colors).find(
        ([, color]) => color.toUpperCase() === explicitTextColor.toUpperCase(),
      )?.[0]
    : "text";
  const explicitFont = options.textStyle?.fontFamily;
  const fontToken = explicitFont
    ? explicitFont === document.theme.fonts.heading
      ? "heading"
      : explicitFont === document.theme.fonts.mono
        ? "mono"
        : explicitFont === document.theme.fonts.body
          ? "body"
          : undefined
    : "body";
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
        ? {
            ...(textColorToken ? { textColor: textColorToken } : {}),
            ...(fontToken ? { fontFamily: fontToken } : {}),
          }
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

function premiumBackdrop(
  document: StudioDocument,
  profile: VisualStyleProfile,
  seed: string,
  intent: "cover" | "section",
  opacity = 1,
): StudioImageElement | undefined {
  if (profile.id === "custom") return undefined;
  const source = PREMIUM_MEDIA_BY_PROFILE[profile.id];
  return {
    id: id("visual-image", seed),
    name: document.language.startsWith("zh") ? "内置氛围主视觉" : "Built-in atmosphere visual",
    type: "image",
    source,
    fit: "cover",
    focalPoint: { x: 0.5, y: 0.5 },
    frame: { x: 0, y: 0, width: document.canvas.width, height: document.canvas.height },
    rotation: 0,
    zIndex: -100,
    locked: true,
    visible: true,
    opacity,
    role: "background",
    altText: "Decorative template atmosphere background",
    tokenBindings: { fillColor: "background" },
    metadata: {
      ...metadata(profile, intent),
      premiumBundledMedia: true,
      premiumMediaPath: source,
      decorative: true,
    },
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
    for (const element of block.elements) {
      if (!CONTENT_BINDING.test(element.binding?.path ?? "")) continue;
      // Keep stable source objects for editor selection, AI scopes, undo and
      // component APIs. The commercial composition is the visible projection;
      // these hidden proxies remain the authoritative DeckSpec bindings.
      element.visible = true;
      element.opacity = 0;
      element.metadata = {
        ...(element.metadata ?? {}),
        commercialSourceProxy: true,
      };
    }
  }
}

function removeTransitionOverflow(slide: StudioSlide): void {
  for (const block of blocks(slide)) {
    block.elements = block.elements.filter((element) => {
      if (element.role === "slide-title" || element.role === "deck-title") return true;
      if (element.binding?.path === "slide.subtitle") return true;
      if (element.role === "decorative" || element.role === "background") return true;
      return !/^slide\.(?:body|content|bullets|metric|metrics|chart|columns)(?:\.|$)/u.test(element.binding?.path ?? "");
    });
  }
}

function syncElements(slide: StudioSlide): void {
  slide.elements = blocks(slide)
    .flatMap((block) => block.elements)
    .sort((left, right) => left.zIndex - right.zIndex || left.id.localeCompare(right.id));
}

function decorateCover(
  document: StudioDocument,
  slide: StudioSlide,
  profile: VisualStyleProfile,
): void {
  const target = visualBlock(document, slide);
  const backdrop = premiumBackdrop(document, profile, `${slide.id}:premium-cover`, "cover");
  if (backdrop) target.elements.push(backdrop);
  if (profile.id === "blueprint") {
    // The bundled blueprint artwork is deliberately dark.  Keep a restrained
    // editable veil behind the copy so white type remains presentation-safe
    // even when PowerPoint applies a different image colour profile.
    target.elements.push(
      shape(document, profile, `${slide.id}:cover-contrast-veil`, {
        x: 0,
        y: 0,
        width: 7.35,
        height: BASE_HEIGHT,
      }, {
        shape: "rectangle",
        zIndex: -90,
        fillToken: "primary",
        fillOpacity: 0.28,
        strokeWidth: 0,
        intent: "cover",
      }),
    );
  }
  const rightAligned = profile.id === "editorial";
  const motifShape: NativeShape =
    profile.id === "aurora"
      ? "ellipse"
      : profile.id === "midnight"
        ? "triangle"
        : profile.id === "editorial"
          ? "rounded-rectangle"
          : "hexagon";
  target.elements.push(
    shape(document, profile, `${slide.id}:cover-kicker-rule`, {
      x: rightAligned ? 7.18 : 0.82,
      y: 1.06,
      width: 0.92,
      height: 0.07,
    }, {
      shape: "rectangle",
      fillToken: profile.id === "midnight" || profile.id === "blueprint" ? "accent" : "primary",
      fillOpacity: 1,
      strokeWidth: 0,
      intent: "cover",
    }),
    icon(
      document,
      profile,
      `${slide.id}:cover-symbol`,
      profile.icons[0],
      { x: rightAligned ? 11.72 : 0.82, y: 6.48, width: 0.42, height: 0.42 },
      "cover",
      profile.id === "midnight" || profile.id === "blueprint" ? "accent" : "primary",
    ),
    shape(document, profile, `${slide.id}:cover-profile-mark`, {
      x: rightAligned ? 11.18 : 1.38,
      y: 6.48,
      width: motifShape === "rounded-rectangle" ? 0.72 : 0.34,
      height: motifShape === "rounded-rectangle" ? 0.12 : 0.34,
    }, {
      shape: motifShape,
      fillToken: profile.id === "midnight" || profile.id === "blueprint" ? "accent" : "primary",
      fillOpacity: 0.72,
      strokeToken: profile.id === "midnight" || profile.id === "blueprint" ? "accent" : "primary",
      strokeWidth: 0,
      intent: "cover",
    }),
  );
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
  if (!closing) {
    const backdrop = premiumBackdrop(
      document,
      profile,
      `${slide.id}:premium-section`,
      "section",
      profile.id === "blueprint" ? 0.88 : profile.id === "midnight" ? 0.72 : 0.42,
    );
    if (backdrop) target.elements.push(backdrop);
    const rightAligned = profile.id === "editorial";
    target.elements.push(
      ...(profile.id === "blueprint"
        ? [
            shape(document, profile, `${slide.id}:section-contrast-veil`, {
              x: 0,
              y: 0,
              width: 7.2,
              height: BASE_HEIGHT,
            }, {
              shape: "rectangle",
              zIndex: -90,
              fillToken: "primary",
              fillOpacity: 0.24,
              strokeWidth: 0,
              intent,
            }),
          ]
        : []),
      shape(document, profile, `${slide.id}:section-index`, {
        x: rightAligned ? 11.25 : 0.78,
        y: 0.76,
        width: 1.1,
        height: 0.7,
      }, {
        shape: "rectangle",
        fillOpacity: 0,
        strokeWidth: 0,
        text: String(index + 1).padStart(2, "0"),
        textStyle: {
          fontFamily: document.theme.fonts.heading,
          fontSize: 26,
          bold: true,
          color: document.theme.colors[profile.id === "blueprint" ? "accent" : "primary"],
          align: rightAligned ? "right" : "left",
        },
        intent,
      }),
      shape(document, profile, `${slide.id}:section-rule`, {
        x: rightAligned ? 7.18 : 0.82,
        y: 5.92,
        width: 1.2,
        height: 0.06,
      }, {
        shape: "rectangle",
        fillToken: profile.id === "midnight" || profile.id === "blueprint" ? "accent" : "primary",
        fillOpacity: 1,
        strokeWidth: 0,
        intent,
      }),
    );
    return;
  }
  target.elements.push(
    shape(document, profile, `${slide.id}:closing-focus-field`, {
      x: 8.75,
      y: 0.78,
      width: 3.8,
      height: 5.95,
    }, {
      shape: "rectangle",
      fillToken: profile.id === "midnight" ? "accent" : "primary",
      fillOpacity: profile.id === "midnight" ? 0.12 : 0.075,
      strokeWidth: 0,
      intent,
    }),
    shape(document, profile, `${slide.id}:closing-direction`, {
      x: 9.45,
      y: 4.82,
      width: 2.25,
      height: 1.1,
    }, {
      shape: "rectangle",
      fillOpacity: 0,
      strokeWidth: 0,
      text: "→",
      textStyle: {
        fontFamily: document.theme.fonts.heading,
        fontSize: 62,
        bold: true,
        color: document.theme.colors[profile.id === "midnight" ? "accent" : "primary"],
        align: "center",
        verticalAlign: "middle",
      },
      intent,
    }),
    line(document, profile, `${slide.id}:closing-baseline`, {
      x: 0.8,
      y: 6.42,
      width: 11.65,
      height: 0,
    }, intent, profile.id === "midnight" ? "accent" : "primary", 1.25),
  );
}

function parseTimelinePoint(point: string): { date?: string; label: string } {
  const matched = point.match(/^(.{1,14})[：:]\s*(.+)$/u);
  return matched ? { date: matched[1].trim(), label: matched[2].trim() } : { label: point };
}

function applyCommercialTitle(
  document: StudioDocument,
  slide: StudioSlide,
  profile: VisualStyleProfile,
  plan: CommercialLayoutPlan,
): void {
  const title = blocks(slide)
    .flatMap((block) => block.elements)
    .find((element) => element.role === "slide-title" || element.role === "deck-title");
  if (!title || title.type !== "text") return;
  if (
    profile.id === "blueprint" &&
    (title.role === "deck-title" || plan.kind === "section")
  ) {
    title.tokenBindings = {
      ...(title.tokenBindings ?? {}),
      textColor: "surface",
      fontFamily: "heading",
    };
    // A transparent fill communicates the verified local backdrop colour to
    // the QA contrast check while the visible veil/image remains untouched.
    title.style = {
      ...(title.style ?? {}),
      fill: { type: "solid", color: document.theme.colors.primary, opacity: 0 },
    };
  }
  title.textStyle.fontSize = Math.max(plan.budget.titleFontSize, title.textStyle.fontSize);
  title.textStyle.maxLines = title.role === "deck-title" ? 2 : 2;
  title.textStyle.overflow = "shrink";
  title.frame = { ...plan.grid.title };
  if (title.role === "deck-title") {
    const compactTitleLength = title.text.replace(/\s+/gu, "").length;
    const longTitle = document.language.startsWith("zh")
      ? compactTitleLength > 16
      : compactTitleLength > 48;
    if (
      longTitle &&
      document.language.startsWith("zh") &&
      !title.text.includes("\n") &&
      /：/u.test(title.text)
    ) {
      // A semantic punctuation break keeps fixed CJK compounds intact instead
      // of letting PowerPoint split them by glyph.  When the tail contains a
      // short “可…” outcome phrase, keep that phrase together as line three.
      const colon = title.text.indexOf("：");
      const prefix = title.text.slice(0, colon + 1).trim();
      const tail = title.text.slice(colon + 1).trim();
      const outcomeBreak = tail.search(/可(?=.{3,7}$)/u);
      title.text =
        outcomeBreak >= 5 && outcomeBreak <= 9
          ? `${prefix}\n${tail.slice(0, outcomeBreak)}\n${tail.slice(outcomeBreak)}`
          : `${prefix}\n${tail}`;
    }
    const rightAligned = profile.id === "editorial";
    title.frame = {
      x: document.canvas.width * (rightAligned ? 0.54 : 0.06),
      y: document.canvas.height * 0.16,
      width: document.canvas.width * (
        rightAligned ? 0.43 : longTitle ? 0.56 : 0.5
      ),
      height: document.canvas.height * (longTitle ? 0.42 : 0.34),
    };
    title.textStyle.fontSize = longTitle ? 50 : profile.id === "editorial" ? 56 : 54;
    title.textStyle.align = rightAligned ? "right" : "left";
    title.textStyle.lineHeight = 1.04;
    title.textStyle.maxLines = longTitle ? 3 : 2;
    const subtitle = blocks(slide)
      .flatMap((block) => block.elements)
      .find((element) => element.binding?.path === "slide.subtitle");
    if (subtitle?.type === "text") {
      if (profile.id === "blueprint") {
        subtitle.tokenBindings = {
          ...(subtitle.tokenBindings ?? {}),
          textColor: "surface",
          fontFamily: "body",
        };
        subtitle.style = {
          ...(subtitle.style ?? {}),
          fill: { type: "solid", color: document.theme.colors.primary, opacity: 0 },
        };
      }
      subtitle.frame = {
        x: document.canvas.width * (rightAligned ? 0.57 : 0.06),
        y: document.canvas.height * (longTitle ? 0.64 : 0.59),
        width: document.canvas.width * (rightAligned ? 0.37 : 0.43),
        height: document.canvas.height * 0.11,
      };
      subtitle.textStyle.fontSize = Math.max(20, subtitle.textStyle.fontSize);
      subtitle.textStyle.maxLines = 2;
      subtitle.textStyle.align = rightAligned ? "right" : "left";
    }
  } else if (plan.kind === "section") {
    const rightAligned = profile.id === "editorial";
    title.frame = {
      x: document.canvas.width * (rightAligned ? 0.51 : 0.06),
      y: document.canvas.height * (rightAligned ? 0.21 : 0.25),
      width: document.canvas.width * (rightAligned ? 0.43 : 0.44),
      height: document.canvas.height * (rightAligned ? 0.29 : 0.22),
    };
    title.textStyle.fontSize = rightAligned ? 41 : 44;
    title.textStyle.align = rightAligned ? "right" : "left";
    title.textStyle.verticalAlign = "bottom";
    title.textStyle.lineHeight = 1.04;
  } else if (plan.kind === "closing") {
    title.frame = {
      x: document.canvas.width * 0.06,
      y: document.canvas.height * 0.1,
      width: document.canvas.width * 0.72,
      height: document.canvas.height * 0.18,
    };
    title.textStyle.fontSize = 46;
    title.textStyle.align = "left";
    title.textStyle.verticalAlign = "middle";
    title.textStyle.lineHeight = 1.04;
  } else if (profile.id === "editorial") {
    title.frame.width = document.canvas.width * 0.66;
  } else if (profile.id === "midnight") {
    title.frame.x += document.canvas.width * 0.012;
    title.frame.width -= document.canvas.width * 0.06;
  } else if (profile.id === "blueprint") {
    title.frame.x += document.canvas.width * 0.018;
    title.frame.width -= document.canvas.width * 0.036;
  }
  const compactTitleLength = title.text.replace(/\s+/gu, "").length;
  if (
    (plan.kind === "diagnostic" || plan.kind === "roadmap") &&
    document.language.startsWith("zh") &&
    compactTitleLength > 20
  ) {
    const safeTitleShift = document.canvas.height * 0.02;
    title.frame.y += safeTitleShift;
    plan.grid.title.y += safeTitleShift;
    plan.grid.content.y += safeTitleShift;
    plan.grid.content.height = Math.max(
      document.canvas.height * 0.46,
      plan.grid.content.height - safeTitleShift,
    );
  }
  if (
    plan.kind === "quote" &&
    document.language.startsWith("zh") &&
    compactTitleLength > 22
  ) {
    title.textStyle.fontSize = Math.min(35, title.textStyle.fontSize);
    title.frame.x = document.canvas.width * 0.06;
    title.frame.width = document.canvas.width * 0.88;
  }
  // PptxGenJS maps `shrink` to shape auto-fit. PowerPoint may then enlarge a
  // title box upward, defeating the safe-area grid. Commercial title frames
  // are already length-budgeted, so keep their geometry fixed at export.
  title.textStyle.overflow = "clip";
  title.metadata = {
    ...(title.metadata ?? {}),
    commercialLayout: plan.kind,
    commercialSilhouette: plan.silhouette,
  };
}

function reserveCommercialTitleSpace(
  document: StudioDocument,
  source: DeckSlide,
  plan: CommercialLayoutPlan,
): void {
  if (["cover", "section", "closing"].includes(plan.kind)) return;
  const compactLength = source.title.replace(/\s+/gu, "").length;
  const likelyTwoLines = document.language.startsWith("zh")
    ? compactLength > 20
    : compactLength > 52;
  if (!likelyTwoLines) return;
  plan.grid.title.height = document.canvas.height * 0.19;
  const bottom = plan.grid.title.y + plan.grid.title.height;
  const contentBottom = plan.grid.content.y + plan.grid.content.height;
  plan.grid.content.y = bottom + document.canvas.height * 0.035;
  plan.grid.content.height = Math.max(
    document.canvas.height * 0.48,
    contentBottom - plan.grid.content.y,
  );
}

function applyTransitionSubtitle(
  document: StudioDocument,
  slide: StudioSlide,
  profile: VisualStyleProfile,
  plan: CommercialLayoutPlan,
): void {
  const subtitle = blocks(slide)
    .flatMap((block) => block.elements)
    .find((element) => element.binding?.path === "slide.subtitle");
  if (!subtitle || subtitle.type !== "text") return;
  if (profile.id === "blueprint" && plan.kind === "section") {
    subtitle.tokenBindings = {
      ...(subtitle.tokenBindings ?? {}),
      textColor: "surface",
      fontFamily: "body",
    };
    subtitle.style = {
      ...(subtitle.style ?? {}),
      fill: { type: "solid", color: document.theme.colors.primary, opacity: 0 },
    };
  }
  const closing = plan.kind === "closing";
  const rightAligned = plan.kind === "section" && profile.id === "editorial";
  subtitle.frame = {
    x: document.canvas.width * (rightAligned ? 0.53 : 0.06),
    y: document.canvas.height * (closing ? 0.3 : 0.51),
    width: document.canvas.width * (rightAligned ? 0.41 : closing ? 0.54 : 0.42),
    height: document.canvas.height * (closing ? 0.075 : 0.12),
  };
  subtitle.textStyle.fontSize = Math.max(20, subtitle.textStyle.fontSize);
  subtitle.textStyle.maxLines = 2;
  subtitle.textStyle.verticalAlign = "middle";
  subtitle.textStyle.align = rightAligned ? "right" : "left";
}

function applyClosingCallToAction(
  document: StudioDocument,
  slide: StudioSlide,
  plan: CommercialLayoutPlan,
): void {
  const callToAction = blocks(slide)
    .flatMap((block) => block.elements)
    .find((element) => element.binding?.path === "slide.callToAction");
  if (!callToAction || callToAction.type !== "text") return;
  callToAction.frame = {
    x: plan.grid.safeX,
    y: document.canvas.height * 0.7,
    width: document.canvas.width * 0.6,
    height: document.canvas.height * 0.11,
  };
  callToAction.textStyle.fontSize = Math.max(28, callToAction.textStyle.fontSize);
  callToAction.textStyle.bold = true;
  callToAction.textStyle.align = "left";
  callToAction.textStyle.verticalAlign = "middle";
  callToAction.textStyle.maxLines = 2;
}

function splitLead(value: string): { lead?: string; detail: string } {
  const matched = value.match(/^(.{1,28})[：:]\s*(.+)$/u);
  return matched
    ? { lead: matched[1].trim(), detail: matched[2].trim() }
    : { detail: value.trim() };
}

function addPlanMetadata(target: StudioBlock, plan: CommercialLayoutPlan): void {
  target.metadata = {
    ...(target.metadata ?? {}),
    commercialLayout: plan.kind,
    commercialSilhouette: plan.silhouette,
    loadShedding: plan.loadShedding,
    omittedPointCount: plan.omittedPoints.length,
    omittedPoints: plan.omittedPoints,
  };
}

function composeStatement(
  document: StudioDocument,
  slide: StudioSlide,
  source: DeckSlide,
  profile: VisualStyleProfile,
  plan: CommercialLayoutPlan,
): void {
  const statement = plan.visiblePoints[0] || source.body || source.subtitle;
  if (!statement) return;
  removeGeneratedCopy(slide);
  const target = visualBlock(document, slide);
  addPlanMetadata(target, plan);
  const left = gridColumns(plan.grid, plan.silhouette === "right-heavy" ? 4 : 0, 8);
  const textFrame = {
    x: left.x,
    y: left.y + left.height * 0.13,
    width: left.width,
    height: left.height * 0.62,
  };
  target.elements.push(
    shape(document, profile, `${slide.id}:statement-copy`, textFrame, {
      shape: "rectangle",
      role: "body",
      fillOpacity: 0,
      strokeWidth: 0,
      text: statement,
      textStyle: {
        fontFamily: document.theme.fonts.heading,
        fontSize: plan.budget.bodyFontSize,
        bold: true,
        align: profile.id === "editorial" ? "left" : plan.silhouette === "centered" ? "center" : "left",
        verticalAlign: "middle",
        lineHeight: 1.08,
        maxLines: 4,
      },
      intent: "statement",
    }),
    shape(document, profile, `${slide.id}:statement-rule`, {
      x: textFrame.x,
      y: textFrame.y - 0.18,
      width: profile.id === "editorial" ? Math.min(1.2, textFrame.width * 0.16) : 0.12,
      height: profile.id === "editorial" ? 0.05 : textFrame.height,
    }, {
      shape: "rectangle",
      fillToken: profile.id === "midnight" ? "accent" : "primary",
      fillOpacity: 1,
      strokeWidth: 0,
      intent: "statement",
    }),
  );
}

function composeNarrativeSplit(
  document: StudioDocument,
  slide: StudioSlide,
  source: DeckSlide,
  profile: VisualStyleProfile,
  plan: CommercialLayoutPlan,
): void {
  if (plan.visiblePoints.length < 2) {
    composeStatement(document, slide, source, profile, plan);
    return;
  }
  removeGeneratedCopy(slide);
  const target = visualBlock(document, slide);
  addPlanMetadata(target, plan);
  const leadOnRight = plan.silhouette === "right-heavy";
  const leadFrame = gridColumns(plan.grid, leadOnRight ? 7 : 0, 5);
  const supportFrame = gridColumns(plan.grid, leadOnRight ? 0 : 6, 6);
  const lead = splitLead(plan.visiblePoints[0]);
  target.elements.push(
    shape(document, profile, `${slide.id}:narrative-lead`, {
      ...leadFrame,
      y: leadFrame.y + leadFrame.height * 0.08,
      height: leadFrame.height * 0.72,
    }, {
      shape: "rectangle",
      role: "body",
      fillOpacity: 0,
      strokeWidth: 0,
      text: lead.lead ? `${lead.lead}\n${lead.detail}` : lead.detail,
      textStyle: {
        fontFamily: lead.lead ? document.theme.fonts.heading : document.theme.fonts.body,
        fontSize: 24,
        bold: true,
        align: "left",
        verticalAlign: "middle",
        lineHeight: 1.12,
        maxLines: 6,
      },
      intent: "narrative-split",
    }),
    line(document, profile, `${slide.id}:narrative-divider`, {
      x: leadOnRight ? leadFrame.x - plan.grid.gutter * 1.5 : supportFrame.x - plan.grid.gutter * 1.5,
      y: plan.grid.content.y + plan.grid.content.height * 0.06,
      width: 0,
      height: plan.grid.content.height * 0.78,
    }, "narrative-split", profile.id === "midnight" ? "accent" : "muted", profile.id === "blueprint" ? 1 : 0.65),
  );
  const support = plan.visiblePoints.slice(1);
  const rowHeight = supportFrame.height / Math.max(1, support.length);
  support.forEach((point, index) => {
    const parsed = splitLead(point);
    target.elements.push(
      shape(document, profile, `${slide.id}:narrative-support:${index}`, {
        x: supportFrame.x + 0.58,
        y: supportFrame.y + index * rowHeight,
        width: supportFrame.width - 0.58,
        height: rowHeight - 0.06,
      }, {
        shape: "rectangle",
        role: "body",
        fillOpacity: 0,
        strokeWidth: 0,
        text: parsed.lead ? `${parsed.lead}\n${parsed.detail}` : parsed.detail,
        textStyle: {
          fontSize: parsed.lead ? 18 : plan.budget.bodyFontSize,
          bold: Boolean(parsed.lead),
          align: "left",
          verticalAlign: "middle",
          lineHeight: 1.12,
          maxLines: 4,
        },
        intent: "narrative-split",
      }),
      shape(document, profile, `${slide.id}:narrative-index:${index}`, {
        x: supportFrame.x,
        y: supportFrame.y + index * rowHeight + rowHeight * 0.29,
        width: 0.38,
        height: 0.38,
      }, {
        shape: profile.id === "blueprint" ? "hexagon" : "ellipse",
        fillToken: "background",
        fillOpacity: 1,
        strokeToken: "primary",
        strokeWidth: 0.8,
        text: String(index + 1).padStart(2, "0"),
        textStyle: { fontSize: 16, bold: true, color: document.theme.colors.text },
        intent: "narrative-split",
      }),
    );
  });
}

function composeCaseStudy(
  document: StudioDocument,
  slide: StudioSlide,
  source: DeckSlide,
  profile: VisualStyleProfile,
  plan: CommercialLayoutPlan,
): void {
  const points = plan.visiblePoints;
  if (!points.length) return;
  removeGeneratedCopy(slide);
  const target = visualBlock(document, slide);
  addPlanMetadata(target, plan);
  const hint = `${source.visualHint ?? ""} ${source.title}`;
  if (/(?:pillar|支柱)/iu.test(hint)) {
    const frame = plan.grid.content;
    const gap = plan.grid.gutter * 1.8;
    const width = (frame.width - gap * (points.length - 1)) / points.length;
    const colorTokens = ["primary", "secondary", "accent"];
    target.elements.push(
      line(document, profile, `${slide.id}:pillar-baseline`, {
        x: frame.x,
        y: frame.y + frame.height * 0.84,
        width: frame.width,
        height: 0,
      }, "case-study", "muted", 0.7),
    );
    points.forEach((point, index) => {
      const parsed = splitLead(point);
      const colorToken = colorTokens[index % colorTokens.length];
      const x = frame.x + index * (width + gap);
      const top = frame.y + frame.height * (0.08 + index * 0.035);
      target.elements.push(
        shape(document, profile, `${slide.id}:pillar-index:${index}`, {
          x,
          y: top,
          width,
          height: 0.72,
        }, {
          shape: "rectangle",
          fillOpacity: 0,
          strokeWidth: 0,
          text: String(index + 1).padStart(2, "0"),
          textStyle: {
            fontFamily: document.theme.fonts.heading,
            fontSize: 34,
            bold: true,
            color: document.theme.colors.primary,
            align: "left",
          },
          intent: "case-study",
        }),
        shape(document, profile, `${slide.id}:pillar-cap:${index}`, {
          x,
          y: top + 0.82,
          width,
          height: 0.07,
        }, {
          shape: "rectangle",
          fillToken: colorToken,
          fillOpacity: 1,
          strokeWidth: 0,
          intent: "case-study",
        }),
        shape(document, profile, `${slide.id}:pillar-copy:${index}`, {
          x,
          y: top + 1.08,
          width,
          height: frame.height * 0.48,
        }, {
          shape: "rectangle",
          role: "body",
          fillOpacity: 0,
          strokeWidth: 0,
          text: parsed.lead ? `${parsed.lead}\n${parsed.detail}` : point,
          textStyle: {
            fontFamily: parsed.lead ? document.theme.fonts.heading : document.theme.fonts.body,
            fontSize: 19,
            bold: Boolean(parsed.lead),
            align: "left",
            verticalAlign: "top",
            lineHeight: 1.12,
            maxLines: 6,
          },
          intent: "case-study",
        }),
      );
    });
    return;
  }
  if (/(?:pyramid|concentric|hierarchy|金字塔|同心|层级)/iu.test(hint)) {
    const frame = plan.grid.content;
    const widths = [0.54, 0.72, 0.9];
    const colorTokens = ["primary", "secondary", "accent"];
    points.slice(0, 3).forEach((point, index) => {
      const width = frame.width * widths[index];
      const colorToken = colorTokens[index];
      target.elements.push(
        shape(document, profile, `${slide.id}:tier:${index}`, {
          x: frame.x + (frame.width - width) / 2,
          y: frame.y + frame.height * (0.05 + index * 0.285),
          width,
          height: frame.height * 0.235,
        }, {
          shape: "rectangle",
          role: "body",
          fillToken: colorToken,
          fillOpacity: index === 0 ? (profile.id === "midnight" ? 0.72 : 0.92) : (profile.id === "midnight" ? 0.2 : 0.1),
          strokeWidth: 0,
          text: point,
          textStyle: {
            fontFamily: index === 0 ? document.theme.fonts.heading : document.theme.fonts.body,
            fontSize: index === 0 ? 22 : 19,
            bold: index === 0,
            color: index === 0 ? "FFFFFF" : document.theme.colors.text,
            align: "center",
            verticalAlign: "middle",
            maxLines: 4,
          },
          intent: "case-study",
        }),
      );
    });
    return;
  }
  const context = gridColumns(plan.grid, 0, 4);
  const evidence = gridColumns(plan.grid, 5, 7);
  target.elements.push(
    shape(document, profile, `${slide.id}:case-context`, context, {
      shape: "rectangle",
      role: "body",
      fillOpacity: profile.id === "midnight" ? 0.14 : 0,
      strokeWidth: profile.id === "blueprint" ? 1 : 0,
      strokeDash: profile.id === "blueprint" ? "dash" : "solid",
      text: points[0],
      textStyle: { fontSize: 24, bold: true, align: "left", verticalAlign: "middle", maxLines: 7 },
      intent: "case-study",
    }),
    shape(document, profile, `${slide.id}:case-accent`, {
      x: evidence.x,
      y: evidence.y + evidence.height * 0.06,
      width: 0.08,
      height: evidence.height * 0.8,
    }, { shape: "rectangle", fillToken: "accent", fillOpacity: 1, strokeWidth: 0, intent: "case-study" }),
    shape(document, profile, `${slide.id}:case-evidence`, {
      x: evidence.x + 0.42,
      y: evidence.y,
      width: evidence.width - 0.42,
      height: evidence.height,
    }, {
      shape: "rectangle",
      role: "body",
      fillOpacity: 0,
      strokeWidth: 0,
      text: points.slice(1).join("\n\n") || source.insight || points[0],
      textStyle: { fontSize: 18, align: "left", verticalAlign: "middle", lineHeight: 1.18, maxLines: 12 },
      intent: "case-study",
    }),
  );
}

function composeRoadmap(
  document: StudioDocument,
  slide: StudioSlide,
  source: DeckSlide,
  profile: VisualStyleProfile,
  plan: CommercialLayoutPlan,
): void {
  const items = plan.visiblePoints;
  if (items.length < 2) return;
  removeGeneratedCopy(slide);
  for (const block of blocks(slide)) {
    for (const element of block.elements) {
      if (element.binding?.path === "slide.insight") {
        element.visible = false;
        element.metadata = {
          ...(element.metadata ?? {}),
          commercialSourceProxy: true,
        };
      }
    }
  }
  const target = visualBlock(document, slide);
  addPlanMetadata(target, plan);
  const frame = plan.grid.content;
  const nativeTimeline: StudioTimelineElement = {
    id: id("visual-roadmap", slide.id),
    name: document.language.startsWith("zh") ? "可编辑商业路线图" : "Editable commercial roadmap",
    type: "timeline",
    frame: {
      x: frame.x,
      y: frame.y + frame.height * 0.24,
      width: frame.width,
      height: frame.height * 0.68,
    },
    rotation: 0,
    zIndex: 20,
    locked: false,
    visible: true,
    opacity: 1,
    role: "body",
    altText: source.title,
    tokenBindings: { textColor: "text", fontFamily: "body" },
    direction: "horizontal",
    items: items.map((point, index) => {
      const parsed = parseTimelinePoint(point);
      return { id: id("visual-milestone", `${slide.id}:${index}`), date: parsed.date ?? String(index + 1).padStart(2, "0"), label: parsed.label, status: index === 0 ? "current" : "future" };
    }),
    metadata: { ...metadata(profile, "roadmap"), commercialTypography: true },
  };
  target.elements.push(nativeTimeline);
  target.elements.push(
    shape(document, profile, `${slide.id}:roadmap-band`, {
      x: frame.x,
      y: frame.y + frame.height * 0.44,
      width: frame.width,
      height: frame.height * 0.12,
    }, {
      shape: "arrow",
      fillToken: "primary",
      fillOpacity: profile.id === "midnight" ? 0.14 : 0.06,
      strokeWidth: 0,
      intent: "roadmap",
    }),
    shape(document, profile, `${slide.id}:roadmap-lead`, {
      x: frame.x,
      y: frame.y + frame.height * 0.02,
      width: frame.width * 0.72,
      height: frame.height * 0.2,
    }, {
      shape: "rectangle",
      role: "body",
      fillOpacity: 0,
      strokeWidth: 0,
      text: source.insight || source.subtitle || (document.language.startsWith("zh") ? "按阶段推进，逐步降低不确定性" : "Advance in stages and reduce uncertainty"),
      textStyle: {
        fontFamily: document.theme.fonts.heading,
        fontSize: 24,
        bold: true,
        align: "left",
        verticalAlign: "middle",
        maxLines: 3,
      },
      intent: "roadmap",
    }),
  );
}

function composeTransitionStatement(
  document: StudioDocument,
  slide: StudioSlide,
  source: DeckSlide,
  profile: VisualStyleProfile,
  plan: CommercialLayoutPlan,
): void {
  if (source.subtitle || (plan.kind === "closing" && source.callToAction) || !plan.visiblePoints[0]) return;
  const target = visualBlock(document, slide);
  addPlanMetadata(target, plan);
  target.elements.push(
    shape(document, profile, `${slide.id}:transition-statement`, {
      x: plan.grid.safeX,
      y: document.canvas.height * 0.53,
      width: document.canvas.width * 0.6,
      height: document.canvas.height * 0.12,
    }, {
      shape: "rectangle",
      role: "body",
      fillOpacity: 0,
      strokeWidth: 0,
      text: plan.visiblePoints[0],
      textStyle: { fontSize: 22, align: "left", verticalAlign: "middle", maxLines: 2 },
      intent: plan.kind === "closing" ? "closing" : "section",
    }),
  );
}

function composeClosingActions(
  document: StudioDocument,
  slide: StudioSlide,
  source: DeckSlide,
  profile: VisualStyleProfile,
  plan: CommercialLayoutPlan,
): void {
  let items = plan.visiblePoints.slice(0, 3);
  let derivedFromSubtitle = false;
  if (!items.length && source.subtitle) {
    const phrases = source.subtitle
      .split(/[、；;]|与/gu)
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 3);
    if (phrases.length >= 2) {
      items = phrases;
      derivedFromSubtitle = true;
    }
  }
  if (!items.length) return;
  if (derivedFromSubtitle) {
    for (const block of blocks(slide)) {
      for (const element of block.elements) {
        if (element.binding?.path === "slide.subtitle") element.visible = false;
      }
    }
  }
  const target = visualBlock(document, slide);
  addPlanMetadata(target, plan);
  const x = plan.grid.safeX;
  const y = document.canvas.height * 0.41;
  const totalWidth = document.canvas.width * 0.6;
  const gap = document.canvas.width * 0.015;
  const width = (totalWidth - gap * (items.length - 1)) / items.length;
  items.forEach((item, index) => {
    const colorToken = index === 0 ? "primary" : index === items.length - 1 ? "accent" : "secondary";
    const itemX = x + index * (width + gap);
    target.elements.push(
      shape(document, profile, `${slide.id}:closing-action-index:${index}`, {
        x: itemX,
        y,
        width,
        height: 0.5,
      }, {
        shape: "rectangle",
        fillOpacity: 0,
        strokeWidth: 0,
        text: String(index + 1).padStart(2, "0"),
        textStyle: {
          fontFamily: document.theme.fonts.heading,
          fontSize: 20,
          bold: true,
          color: document.theme.colors.primary,
          align: "left",
        },
        intent: "closing",
      }),
      shape(document, profile, `${slide.id}:closing-action-copy:${index}`, {
        x: itemX,
        y: y + 0.62,
        width,
        height: 1.05,
      }, {
        shape: "rectangle",
        role: "body",
        fillOpacity: 0,
        strokeWidth: 0,
        text: item,
        textStyle: {
          fontSize: 18,
          bold: index === 0,
          align: "left",
          verticalAlign: "top",
          lineHeight: 1.1,
          maxLines: 4,
        },
        intent: "closing",
      }),
      shape(document, profile, `${slide.id}:closing-action-rule:${index}`, {
        x: itemX,
        y: y + 0.48,
        width,
        height: 0.06,
      }, {
        shape: "rectangle",
        fillToken: colorToken,
        fillOpacity: 1,
        strokeWidth: 0,
        intent: "closing",
      }),
    );
  });
}

function composeProcess(
  document: StudioDocument,
  slide: StudioSlide,
  source: DeckSlide,
  profile: VisualStyleProfile,
  plan: CommercialLayoutPlan,
): void {
  const items = plan.visiblePoints;
  if (items.length < 2) return;
  removeGeneratedCopy(slide);
  const target = visualBlock(document, slide);
  addPlanMetadata(target, plan);
  const frame = plan.grid.content;
  const vertical = plan.kind === "timeline" || plan.silhouette === "vertical-flow";
  if (plan.kind === "process") {
    const count = Math.min(4, items.length);
    const gap = plan.grid.gutter * 1.2;
    const width = (frame.width - gap * (count - 1)) / count;
    const colorTokens = ["primary", "secondary", "accent", "positive"];
    // Directional connectors are created before the stations so the reading
    // order remains clear and connectors never cross a label.
    for (let index = 0; index < count - 1; index += 1) {
      target.elements.push(
        shape(document, profile, `${slide.id}:process-connector:${index}`, {
          x: frame.x + (index + 1) * width + index * gap + gap * 0.2,
          y: frame.y + frame.height * 0.48,
          width: gap * 0.6,
          height: 0.24,
        }, {
          shape: "arrow",
          fillToken: "muted",
          fillOpacity: 0.6,
          strokeWidth: 0,
          intent: "process",
        }),
      );
    }
    items.slice(0, count).forEach((point, index) => {
      const parsed = splitLead(point);
      const colorToken = colorTokens[index % colorTokens.length];
      const x = frame.x + index * (width + gap);
      const y = frame.y + frame.height * (index % 2 ? 0.16 : 0.06);
      const height = frame.height * 0.72;
      target.elements.push(
        shape(document, profile, `${slide.id}:process-field:${index}`, {
          x,
          y,
          width,
          height,
        }, {
          shape: "rectangle",
          role: "decorative",
          fillToken: colorToken,
          fillOpacity: profile.id === "midnight" ? 0.18 : 0.09,
          strokeWidth: 0,
          intent: "process",
        }),
        shape(document, profile, `${slide.id}:process-index:${index}`, {
          x: x + 0.18,
          y: y + 0.16,
          width: width - 0.36,
          height: 0.7,
        }, {
          shape: "rectangle",
          fillOpacity: 0,
          strokeWidth: 0,
          text: String(index + 1).padStart(2, "0"),
          textStyle: {
            fontFamily: document.theme.fonts.heading,
            fontSize: 32,
            bold: true,
            color: document.theme.colors.primary,
            align: "left",
          },
          intent: "process",
        }),
        shape(document, profile, `${slide.id}:process-copy:${index}`, {
          x: x + 0.18,
          y: y + 1.04,
          width: width - 0.36,
          height: height - 1.22,
        }, {
          shape: "rectangle",
          role: "body",
          fillOpacity: 0,
          strokeWidth: 0,
          text: parsed.lead ? `${parsed.lead}\n${parsed.detail}` : parsed.detail,
          textStyle: {
            fontFamily: parsed.lead ? document.theme.fonts.heading : document.theme.fonts.body,
            fontSize: 19,
            bold: Boolean(parsed.lead),
            align: "left",
            verticalAlign: "top",
            lineHeight: 1.1,
            maxLines: 6,
          },
          intent: "process",
        }),
        shape(document, profile, `${slide.id}:process-cap:${index}`, {
          x,
          y,
          width,
          height: 0.07,
        }, {
          shape: "rectangle",
          fillToken: colorToken,
          fillOpacity: 1,
          strokeWidth: 0,
          intent: "process",
        }),
      );
    });
    return;
  }
  const nativeTimeline: StudioTimelineElement = {
    id: id("visual-timeline", slide.id),
    name: document.language.startsWith("zh") ? "可编辑商业流程" : "Editable commercial process",
    type: "timeline",
    frame: vertical ? { ...gridColumns(plan.grid, 7, 5), y: frame.y + frame.height * 0.05, height: frame.height * 0.86 } : { x: frame.x, y: frame.y + frame.height * 0.08, width: frame.width, height: frame.height * 0.82 },
    rotation: 0,
    zIndex: 20,
    locked: false,
    visible: true,
    opacity: 1,
    role: "body",
    altText: source.title,
    tokenBindings: { textColor: "text", fontFamily: "body" },
    direction: vertical ? "vertical" : "horizontal",
    items: items.map((point, index) => {
      const parsed = parseTimelinePoint(point);
      return { id: id("visual-step", `${slide.id}:${index}`), date: parsed.date ?? String(index + 1).padStart(2, "0"), label: parsed.label, status: index === 0 ? "current" : "future" };
    }),
    metadata: { ...metadata(profile, "process"), commercialTypography: true },
  };
  target.elements.push(nativeTimeline);
  if (vertical) {
    const lead = gridColumns(plan.grid, 0, 5);
    target.elements.push(
      shape(document, profile, `${slide.id}:timeline-lead`, {
        x: lead.x,
        y: lead.y + lead.height * 0.14,
        width: lead.width,
        height: lead.height * 0.55,
      }, {
        shape: "rectangle",
        role: "body",
        fillOpacity: 0,
        strokeWidth: 0,
        text: source.insight || source.subtitle || source.title,
        textStyle: { fontFamily: document.theme.fonts.heading, fontSize: 26, bold: true, align: "left", verticalAlign: "middle", maxLines: 6 },
        intent: "timeline",
      }),
    );
  }
}

function composeDiagnostic(
  document: StudioDocument,
  slide: StudioSlide,
  source: DeckSlide,
  profile: VisualStyleProfile,
  plan: CommercialLayoutPlan,
): void {
  const points = plan.visiblePoints;
  if (!points.length) return;
  if (points.length === 1) {
    composeStatement(document, slide, source, profile, plan);
    return;
  }
  removeGeneratedCopy(slide);
  const target = visualBlock(document, slide);
  addPlanMetadata(target, plan);
  const lead = gridColumns(plan.grid, 0, 5);
  const support = gridColumns(plan.grid, 6, 6);
  const leadTop = lead.y + lead.height * 0.04;
  const leadHeight = lead.height * 0.82;
  target.elements.push(
    shape(document, profile, `${slide.id}:diagnostic-field`, {
      x: lead.x,
      y: leadTop,
      width: lead.width,
      height: leadHeight,
    }, {
      shape: "rectangle",
      role: "decorative",
      fillToken: "primary",
      fillOpacity: profile.id === "midnight" ? 0.76 : 0.92,
      strokeWidth: 0,
      intent: "diagnostic",
    }),
    shape(document, profile, `${slide.id}:diagnostic-lead`, {
      x: lead.x + 0.28,
      y: leadTop + 0.26,
      width: lead.width - 0.56,
      height: leadHeight - 0.52,
    }, {
      shape: "rectangle",
      role: "body",
      fillToken: "primary",
      fillOpacity: 0,
      strokeWidth: 0,
      text: points[0],
      textStyle: {
        fontFamily: document.theme.fonts.heading,
        fontSize: 22,
        bold: true,
        color: "FFFFFF",
        align: "left",
        verticalAlign: "middle",
        lineHeight: 1.08,
        maxLines: 7,
      },
      intent: "diagnostic",
    }),
  );
  const remaining = points.slice(1);
  const rowHeight = support.height * 0.84 / Math.max(1, remaining.length);
  remaining.forEach((point, index) => {
    const y = support.y + support.height * 0.03 + index * rowHeight;
    target.elements.push(
      shape(document, profile, `${slide.id}:diagnostic-index:${index}`, {
        x: support.x,
        y,
        width: 0.72,
        height: rowHeight - 0.06,
      }, {
        shape: "rectangle",
        fillOpacity: 0,
        strokeWidth: 0,
        text: String(index + 2).padStart(2, "0"),
        textStyle: {
          fontFamily: document.theme.fonts.heading,
          fontSize: 22,
          bold: true,
          color: document.theme.colors.primary,
          align: "left",
          verticalAlign: "middle",
        },
        intent: "diagnostic",
      }),
      shape(document, profile, `${slide.id}:diagnostic-copy:${index}`, {
        x: support.x + 0.8,
        y,
        width: support.width - 0.8,
        height: rowHeight - 0.06,
      }, {
        shape: "rectangle",
        role: "body",
        fillOpacity: 0,
        strokeWidth: 0,
        text: point,
        textStyle: {
          fontSize: 19,
          align: "left",
          verticalAlign: "middle",
          lineHeight: 1.12,
          maxLines: 4,
        },
        intent: "diagnostic",
      }),
      line(document, profile, `${slide.id}:diagnostic-rule:${index}`, {
        x: support.x,
        y: y + rowHeight - 0.08,
        width: support.width,
        height: 0,
      }, "diagnostic", index === remaining.length - 1 ? "accent" : "muted", index === remaining.length - 1 ? 1.2 : 0.55),
    );
  });
}

function composeComparison(
  document: StudioDocument,
  slide: StudioSlide,
  source: DeckSlide,
  profile: VisualStyleProfile,
  plan: CommercialLayoutPlan,
): void {
  const points = plan.visiblePoints;
  if (points.length < 2) return;
  removeGeneratedCopy(slide);
  const target = visualBlock(document, slide);
  addPlanMetadata(target, plan);
  const matrix = /(?:matrix|quadrant|risk|矩阵|象限|风险)/iu.test(`${source.visualHint ?? ""} ${source.title}`);
  if (matrix) {
    const frame = {
      x: plan.grid.content.x + plan.grid.content.width * 0.12,
      y: plan.grid.content.y + plan.grid.content.height * 0.04,
      width: plan.grid.content.width * 0.76,
      height: plan.grid.content.height * 0.82,
    };
    const labels = points.slice(0, 4);
    for (let index = 0; index < 4; index += 1) {
      const column = index % 2;
      const row = Math.floor(index / 2);
      target.elements.push(
        shape(document, profile, `${slide.id}:matrix-zone:${index}`, {
          x: frame.x + column * frame.width / 2,
          y: frame.y + row * frame.height / 2,
          width: frame.width / 2,
          height: frame.height / 2,
        }, {
          shape: "rectangle",
          role: "body",
          fillToken: "background",
          fillOpacity: 1,
          strokeToken: index === 3 ? "accent" : index === 1 ? "primary" : "muted",
          strokeWidth: index >= 1 ? 1.1 : 0.6,
          text: labels[index] ?? "",
          textStyle: { fontSize: 18, bold: index === 3, align: "center", verticalAlign: "middle", maxLines: 5 },
          intent: "comparison",
        }),
      );
    }
    target.elements.push(
      shape(document, profile, `${slide.id}:matrix-impact`, { x: frame.x - 0.62, y: frame.y + frame.height * 0.3, width: 0.48, height: frame.height * 0.4 }, { shape: "rectangle", fillOpacity: 0, strokeWidth: 0, rotation: -90, text: document.language.startsWith("zh") ? "影响" : "Impact", textStyle: { fontSize: 16, bold: true }, intent: "comparison" }),
      shape(document, profile, `${slide.id}:matrix-likelihood`, { x: frame.x + frame.width * 0.35, y: frame.y + frame.height + 0.06, width: frame.width * 0.3, height: 0.4 }, { shape: "rectangle", fillOpacity: 0, strokeWidth: 0, text: document.language.startsWith("zh") ? "发生概率" : "Likelihood", textStyle: { fontSize: 16, bold: true }, intent: "comparison" }),
    );
    return;
  }
  const left = gridColumns(plan.grid, 0, 6);
  const right = gridColumns(plan.grid, 6, 6);
  [left, right].forEach((frame, index) => {
    const parsed = splitLead(points[index]);
    const colorToken = index === 0 ? "primary" : "accent";
    target.elements.push(
      shape(document, profile, `${slide.id}:comparison-index:${index}`, {
        x: frame.x,
        y: frame.y + frame.height * 0.04,
        width: 0.72,
        height: 0.58,
      }, {
        shape: "rectangle",
        fillOpacity: 0,
        strokeWidth: 0,
        text: String.fromCharCode(65 + index),
        textStyle: {
          fontFamily: document.theme.fonts.heading,
          fontSize: 28,
          bold: true,
          color: document.theme.colors[colorToken],
          align: "left",
        },
        intent: "comparison",
      }),
      shape(document, profile, `${slide.id}:comparison-copy:${index}`, {
        x: frame.x,
        y: frame.y + frame.height * 0.21,
        width: frame.width - plan.grid.gutter * 1.4,
        height: frame.height * 0.62,
      }, {
        shape: "rectangle",
        role: "body",
        fillOpacity: 0,
        strokeWidth: 0,
        text: parsed.lead ? `${parsed.lead}\n${parsed.detail}` : parsed.detail,
        textStyle: {
          fontSize: parsed.lead ? 24 : plan.budget.bodyFontSize,
          bold: Boolean(parsed.lead),
          align: "left",
          verticalAlign: "top",
          lineHeight: 1.16,
          maxLines: 8,
        },
        intent: "comparison",
      }),
      line(document, profile, `${slide.id}:comparison-baseline:${index}`, {
        x: frame.x,
        y: frame.y + frame.height * 0.9,
        width: frame.width - plan.grid.gutter * 1.4,
        height: 0,
      }, "comparison", colorToken, index === 0 ? 1.2 : 2),
    );
  });
  target.elements.push(
    line(document, profile, `${slide.id}:comparison-divider`, {
      x: plan.grid.content.x + plan.grid.content.width / 2,
      y: plan.grid.content.y + plan.grid.content.height * 0.06,
      width: 0,
      height: plan.grid.content.height * 0.76,
    }, "comparison", "muted", profile.id === "midnight" ? 1 : 0.55),
  );
}

/** Legacy native-node composition retained for explicit editor operations. */
export function composeRelationship(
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
  plan: CommercialLayoutPlan,
): void {
  if (intent === "data-chart") removeGeneratedCopy(slide);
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
      element.frame = gridColumns(plan.grid, 4, 8);
      element.frame.y += plan.grid.content.height * 0.02;
      element.frame.height *= 0.88;
    } else if (element.type === "table") {
      element.name = document.language.startsWith("zh") ? "可编辑数据表格" : "Editable data table";
      element.striped = profile.id === "blueprint" || profile.id === "midnight";
      element.frame = { ...plan.grid.content };
      element.frame.y += plan.grid.content.height * 0.04;
      element.frame.height *= 0.86;
    } else {
      element.name = document.language.startsWith("zh") ? "核心指标" : "Hero metric";
      element.tokenBindings = { textColor: "primary", fontFamily: "heading" };
      element.style = {
        ...element.style,
        fill: { type: "none" },
        stroke: {
          color: document.theme.colors.primary,
          width: 0,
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
      metrics[0].frame = {
        x: plan.grid.content.x + plan.grid.content.width * 0.34,
        y: plan.grid.content.y + plan.grid.content.height * 0.08,
        width: plan.grid.content.width * 0.62,
        height: plan.grid.content.height * 0.67,
      };
      metrics[0].valueStyle.fontSize = Math.max(54, metrics[0].valueStyle.fontSize);
      metrics[0].labelStyle.fontSize = Math.max(18, metrics[0].labelStyle.fontSize);
    } else if (metrics.length > 1) {
      const gap = plan.grid.gutter * 1.5;
      const width = (plan.grid.content.width - gap * (metrics.length - 1)) / metrics.length;
      metrics.forEach((metric, index) => {
        metric.frame = {
          x: plan.grid.content.x + index * (width + gap),
          y: plan.grid.content.y + plan.grid.content.height * 0.17,
          width,
          height: plan.grid.content.height * 0.54,
        };
        metric.valueStyle.fontSize = Math.max(40, metric.valueStyle.fontSize);
      });
    }
  }

  const target = visualBlock(document, slide);
  addPlanMetadata(target, plan);
  if (intent === "data-chart" && plan.visiblePoints.length) {
    const narrative = gridColumns(plan.grid, 0, 4);
    target.elements.push(
      shape(document, profile, `${slide.id}:chart-narrative`, {
        x: narrative.x + 0.16,
        y: narrative.y + narrative.height * 0.12,
        width: narrative.width - 0.3,
        height: narrative.height * 0.58,
      }, {
        shape: "rectangle",
        role: "body",
        fillOpacity: 0,
        strokeWidth: 0,
        text: plan.visiblePoints.slice(0, 3).join("\n\n"),
        textStyle: {
          fontSize: 18,
          align: "left",
          verticalAlign: "middle",
          lineHeight: 1.14,
          maxLines: 9,
        },
        intent: "data-chart",
      }),
    );
  }
  target.elements.push(
    shape(document, profile, `${slide.id}:data-accent`, {
      x: plan.grid.content.x,
      y: plan.grid.content.y - 0.12,
      width: intent === "hero-metric" ? plan.grid.content.width * 0.18 : 0.08,
      height: intent === "hero-metric" ? 0.06 : plan.grid.content.height * 0.86,
    }, { shape: "rectangle", fillToken: intent === "hero-metric" ? "accent" : "primary", fillOpacity: 1, strokeWidth: 0, intent }),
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
    quote.frame = {
      x: document.canvas.width * 0.12,
      y: document.canvas.height * 0.29,
      width: document.canvas.width * 0.76,
      height: document.canvas.height * 0.42,
    };
    quote.quoteStyle.fontSize = Math.max(30, quote.quoteStyle.fontSize);
    quote.quoteStyle.lineHeight = 1.12;
    quote.attributionStyle = quote.attributionStyle
      ? { ...quote.attributionStyle, fontSize: Math.max(16, quote.attributionStyle.fontSize) }
      : undefined;
    quote.tokenBindings = { textColor: "text", fontFamily: profile.id === "editorial" ? "heading" : "body" };
    quote.style = {
      ...quote.style,
      fill: { type: "none" },
      stroke: {
        color: document.theme.colors.primary,
        width: 0,
        dash: "solid",
        opacity: 0,
      },
      cornerRadius: 0,
      shadow: undefined,
    };
    quote.metadata = { ...(quote.metadata ?? {}), ...metadata(profile, "quote") };
  }
  const target = visualBlock(document, slide);
  target.elements.push(
    shape(document, profile, `${slide.id}:quote-rule`, { x: 1.02, y: 2.08, width: 0.08, height: 3.25 }, { shape: "rectangle", fillToken: profile.id === "midnight" ? "accent" : "primary", fillOpacity: 1, strokeWidth: 0, intent: "quote" }),
    icon(document, profile, `${slide.id}:quote-icon`, "“", { x: 10.92, y: 1.28, width: 0.82, height: 0.82 }, "quote", profile.id === "midnight" ? "accent" : "primary"),
  );
}

function composeSlide(
  document: StudioDocument,
  studioSlide: StudioSlide,
  deckSlide: DeckSlide,
  profile: VisualStyleProfile,
  index: number,
  recentSilhouettes: readonly CommercialSilhouette[],
): CommercialSilhouette {
  const plan = planCommercialLayout(
    deckSlide,
    index,
    document.canvas,
    profile.id,
    recentSilhouettes,
  );
  reserveCommercialTitleSpace(document, deckSlide, plan);
  // A provider may describe a qualitative diagnostic as `type: data` while
  // correctly supplying no numeric series.  Represent that as an editable
  // semantic composition and do not pretend it contains a chart.
  if (
    studioSlide.type === "data" &&
    !deckSlide.chart &&
    !deckSlide.metric &&
    !deckSlide.metrics?.length &&
    !deckSlide.columns?.length
  ) {
    studioSlide.type = "content";
  }
  applyCommercialTitle(document, studioSlide, profile, plan);
  switch (plan.kind) {
    case "cover":
      decorateCover(document, studioSlide, profile);
      break;
    case "section":
      removeTransitionOverflow(studioSlide);
      applyTransitionSubtitle(document, studioSlide, profile, plan);
      decorateTransition(document, studioSlide, profile, "section", index);
      composeTransitionStatement(document, studioSlide, deckSlide, profile, plan);
      break;
    case "closing":
      removeTransitionOverflow(studioSlide);
      applyTransitionSubtitle(document, studioSlide, profile, plan);
      applyClosingCallToAction(document, studioSlide, plan);
      decorateTransition(document, studioSlide, profile, "closing", index);
      composeTransitionStatement(document, studioSlide, deckSlide, profile, plan);
      composeClosingActions(document, studioSlide, deckSlide, profile, plan);
      break;
    case "quote":
      decorateQuote(document, studioSlide, profile);
      break;
    case "process":
    case "timeline":
      composeProcess(document, studioSlide, deckSlide, profile, plan);
      break;
    case "roadmap":
      composeRoadmap(document, studioSlide, deckSlide, profile, plan);
      break;
    case "diagnostic":
      composeDiagnostic(document, studioSlide, deckSlide, profile, plan);
      break;
    case "comparison":
      composeComparison(document, studioSlide, deckSlide, profile, plan);
      break;
    case "statement":
      composeStatement(document, studioSlide, deckSlide, profile, plan);
      break;
    case "narrative-split":
    case "image-narrative":
      composeNarrativeSplit(document, studioSlide, deckSlide, profile, plan);
      break;
    case "case-study":
      composeCaseStudy(document, studioSlide, deckSlide, profile, plan);
      break;
    case "data-chart":
    case "data-table":
    case "hero-metric":
      styleNativeData(document, studioSlide, deckSlide, profile, plan.kind, plan);
      break;
  }
  syncElements(studioSlide);
  return plan.silhouette;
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

export interface PremiumMediaHydrationOptions {
  fetcher?: typeof fetch;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof globalThis.btoa !== "function") {
    throw new Error("当前运行环境不支持内置视觉素材编码。");
  }
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return globalThis.btoa(binary);
}

/**
 * Embeds the trusted, same-origin atmosphere images before QA/export.  The
 * persisted source path remains inspectable in metadata, while the image
 * object itself becomes a self-contained data URL that PowerPoint can package.
 */
export async function hydratePremiumMedia(
  input: StudioDocument,
  options: PremiumMediaHydrationOptions = {},
): Promise<StudioDocument> {
  const paths = new Set<string>();
  for (const slide of input.slides) {
    for (const element of slide.elements) {
      if (
        element.type === "image" &&
        element.metadata?.premiumBundledMedia === true &&
        element.source?.startsWith("/")
      ) paths.add(element.source);
    }
  }
  if (!paths.size) return input;
  const fetcher = options.fetcher ?? globalThis.fetch;
  if (typeof fetcher !== "function") {
    return removeUnhydratedPremiumMedia(
      input,
      "内置氛围图未能加载，已自动切换为纯色可编辑版式。",
    );
  }
  const hydrated = new Map<string, string>();
  try {
    await Promise.all(
      [...paths].map(async (path) => {
        const response = await fetcher(path);
        if (!response.ok) {
          throw new Error(`内置视觉素材加载失败（${response.status}）：${path}`);
        }
        const declared = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
        const mediaType = declared && /^image\/(?:png|jpeg|gif)$/u.test(declared)
          ? declared
          : path.toLowerCase().endsWith(".jpg") || path.toLowerCase().endsWith(".jpeg")
            ? "image/jpeg"
            : "image/png";
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (!bytes.length || bytes.length > 15_000_000) {
          throw new Error(`内置视觉素材大小异常：${path}`);
        }
        hydrated.set(path, `data:${mediaType};base64,${bytesToBase64(bytes)}`);
      }),
    );
  } catch {
    return removeUnhydratedPremiumMedia(
      input,
      "内置氛围图未能加载，已自动切换为纯色可编辑版式。",
    );
  }
  const document = structuredClone(input);
  const updateElement = (element: StudioBlock["elements"][number]) => {
    if (
      element.type !== "image" ||
      element.metadata?.premiumBundledMedia !== true ||
      !element.source
    ) return element;
    const source = hydrated.get(element.source);
    return source
      ? {
          ...element,
          source,
          metadata: { ...element.metadata, premiumMediaHydrated: true },
        }
      : element;
  };
  document.slides = document.slides.map((slide) => ({
    ...slide,
    sections: slide.sections.map((section) => ({
      ...section,
      blocks: section.blocks.map((block) => ({
        ...block,
        elements: block.elements.map(updateElement),
      })),
    })),
    elements: slide.elements.map(updateElement),
  }));
  document.theme.metadata = {
    ...(document.theme.metadata ?? {}),
    premiumMediaHydration: "embedded",
  };
  return document;
}

function removeUnhydratedPremiumMedia(
  input: StudioDocument,
  warning: string,
): StudioDocument {
  const document = structuredClone(input);
  const keep = (element: StudioBlock["elements"][number]) =>
    !(
      element.type === "image" &&
      element.metadata?.premiumBundledMedia === true &&
      !element.source?.startsWith("data:image/")
    );
  document.slides = document.slides.map((slide) => ({
    ...slide,
    sections: slide.sections.map((section) => ({
      ...section,
      blocks: section.blocks.map((block) => ({
        ...block,
        elements: block.elements.filter(keep),
      })),
    })),
    elements: slide.elements.filter(keep),
  }));
  document.theme.metadata = {
    ...(document.theme.metadata ?? {}),
    premiumMediaHydration: "removed",
    premiumMediaWarning: warning,
  };
  return document;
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
  const profile = profileFor(options.templateStyle);
  // Imported and user-authored/custom templates own their region geometry and
  // editing contract. Commercial auto-composition is opt-in there; built-in
  // visual systems receive it automatically.
  const enabled =
    options.force === true ||
    (profile.id !== "custom" && options.templateSourceKind === "built-in") ||
    (profile.id !== "custom" && deck.slides.some((slide) => Boolean(slide.visualHint?.trim())));
  if (!enabled) return input;

  const document = structuredClone(input);
  document.theme.metadata = {
    ...(document.theme.metadata ?? {}),
    visualComposer: "commercial-layout-system-v3",
    visualProfile: profile.id,
    templateSourceKind: options.templateSourceKind ?? "built-in",
  };
  document.generation.skills = [
    ...new Set([
      ...document.generation.skills,
      "direct-presentations",
      "narrative-layout-matrix",
      "native-visual-composer",
      "commercial-layout-system-v3",
    ]),
  ];
  const recentSilhouettes: CommercialSilhouette[] = [];
  document.slides.forEach((slide, index) => {
    const source = deck.slides[index];
    if (source) {
      const silhouette = composeSlide(document, slide, source, profile, index, recentSilhouettes);
      recentSilhouettes.push(silhouette);
      if (recentSilhouettes.length > 2) recentSilhouettes.shift();
    }
  });
  return document;
}
