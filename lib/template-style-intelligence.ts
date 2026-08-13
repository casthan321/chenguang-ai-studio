import { z } from "zod";

import type {
  ImportedPptxPreviewPrimitive,
  ImportedTemplateResult,
  Template,
  TemplatePalette,
  TemplateStyleEvidenceBundle,
  TemplateStyleEvidenceItem,
  TemplateStyleProfile,
} from "./types";
import type {
  StudioDocument,
  StudioElement,
  StudioImageElement,
  StudioTextElement,
} from "./studio-types";

const HEX = /^[#]?[0-9a-f]{6}$/i;
const DEFAULT_PAGE = { width: 13.333, height: 7.5, unit: "inches" as const };
const DEFAULT_SPACING = [0.125, 0.25, 0.5, 0.75, 1, 1.5, 2];

function cleanHex(value: unknown, fallback = "5B5CF0"): string {
  const normalized = typeof value === "string" ? value.replace(/^#/, "").toUpperCase() : "";
  return HEX.test(normalized) ? normalized : fallback;
}

function cleanText(value: unknown, fallback: string, max = 160): string {
  const text = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  return (text || fallback).slice(0, max);
}

function finite(value: unknown, fallback: number, min: number, max: number): number {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

function median(values: number[], fallback: number): number {
  const clean = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!clean.length) return fallback;
  const middle = Math.floor(clean.length / 2);
  return clean.length % 2 ? clean[middle] : (clean[middle - 1] + clean[middle]) / 2;
}

function round(value: number, precision = 3): number {
  const scale = 10 ** precision;
  return Math.round(value * scale) / scale;
}

function allElements(document?: StudioDocument): StudioElement[] {
  return document?.slides.flatMap((slide) => slide.elements) ?? [];
}

function previewPrimitives(imported: ImportedTemplateResult): ImportedPptxPreviewPrimitive[] {
  return [
    ...imported.metadata.masters.flatMap((master) => master.previewPrimitives),
    ...imported.metadata.inferredLayouts.flatMap((layout) => layout.previewPrimitives ?? []),
  ];
}

function styleEvidenceItem(
  id: string,
  category: TemplateStyleEvidenceItem["category"],
  summary: string,
  values: TemplateStyleEvidenceItem["values"],
  sourceRefs: string[],
  provenance: TemplateStyleEvidenceItem["provenance"] = "observed",
): TemplateStyleEvidenceItem {
  return { id, category, summary, values, sourceRefs: sourceRefs.slice(0, 24), provenance };
}

/**
 * Builds a bounded style-only description of an imported presentation.
 * Slide text, notes, binary media, data URLs and arbitrary package XML never
 * enter this object, so it is safe to send to a configured AI provider.
 */
export function buildTemplateStyleEvidence(
  imported: ImportedTemplateResult,
  document?: StudioDocument,
): TemplateStyleEvidenceBundle {
  const primitives = previewPrimitives(imported);
  const elements = allElements(document);
  const textElements = elements.filter((item): item is StudioTextElement => item.type === "text");
  const imageElements = elements.filter((item): item is StudioImageElement => item.type === "image");
  const chartElements = elements.filter((item) => item.type === "chart");
  const themeColors = Object.values(imported.metadata.themeColors).map((value) => cleanHex(value));
  const primitiveColors = primitives.flatMap((item) => [item.fill, item.stroke, item.fontColor])
    .filter((value): value is string => typeof value === "string" && HEX.test(value));
  const elementColors = elements.flatMap((item) => {
    const colors = [item.style?.fill?.color, item.style?.stroke?.color, item.style?.shadow?.color];
    if (item.type === "text") colors.push(item.textStyle.color);
    if (item.type === "icon") colors.push(item.color);
    if (item.type === "chart") colors.push(...item.series.map((series) => series.color));
    return colors.filter((value): value is string => typeof value === "string" && HEX.test(value));
  });
  const observedColors = unique([...themeColors, ...primitiveColors, ...elementColors].map((value) => cleanHex(value))).slice(0, 24);
  const observedFonts = unique([
    imported.metadata.headingFont,
    imported.metadata.bodyFont,
    ...primitives.map((item) => item.fontFamily),
    ...imported.metadata.inferredLayouts.flatMap((layout) =>
      layout.regions.map((region) => region.textStyle?.fontFamily),
    ),
    ...textElements.map((item) => item.textStyle.fontFamily),
  ].filter((value): value is string => Boolean(value?.trim())).map((value) => cleanText(value, "Aptos", 120))).slice(0, 12);
  const observedFontSizes = unique([
    ...primitives.map((item) => item.fontSize),
    ...imported.metadata.inferredLayouts.flatMap((layout) =>
      layout.regions.map((region) => region.textStyle?.fontSize),
    ),
    ...textElements.map((item) => item.textStyle.fontSize),
  ].filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0)
    .map((value) => round(value, 1))).sort((a, b) => b - a).slice(0, 16);
  const observedCornerRadii = unique(elements.flatMap((item) => {
    const radius = item.style?.cornerRadius;
    if (typeof radius === "number" && radius >= 0) return [round(radius)];
    return item.type === "shape" && item.shape === "rounded-rectangle" ? [0.12] : [];
  })).slice(0, 12);
  const observedStrokeWidths = unique([
    ...primitives.map((item) => item.strokeWidth),
    ...elements.map((item) => item.style?.stroke?.width),
  ].filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0)
    .map((value) => round(value))).slice(0, 12);

  const page = imported.metadata.pageSize || DEFAULT_PAGE;
  const margins: number[] = [];
  const gaps: number[] = [];
  for (const layout of imported.metadata.inferredLayouts) {
    const frames = layout.regions.map((region) => region.frame).filter((frame) =>
      [frame.x, frame.y, frame.width, frame.height].every(Number.isFinite),
    );
    for (const frame of frames) {
      margins.push(frame.x, frame.y, page.width - frame.x - frame.width, page.height - frame.y - frame.height);
    }
    const byX = [...frames].sort((a, b) => a.x - b.x);
    for (let index = 1; index < byX.length; index += 1) {
      const gap = byX[index].x - (byX[index - 1].x + byX[index - 1].width);
      if (gap > 0.02) gaps.push(gap);
    }
  }
  const positiveMargins = margins.filter((value) => value > 0.02 && value < Math.min(page.width, page.height) / 2);
  const reusable = primitives.filter((item) => item.kind !== "placeholder");
  const reusableMedia = reusable.filter((item) => item.kind === "media");
  const backgroundColors = unique([
    ...imported.metadata.masters.map((master) => master.background),
    ...imported.metadata.inferredLayouts.map((layout) => layout.background),
  ].filter((value): value is string => Boolean(value)).map((value) => cleanHex(value)));
  const shadowElements = elements.filter((item) => Boolean(item.style?.shadow));
  const lineStyles = unique([
    ...primitives.map((item) => item.strokeDash),
    ...elements.map((item) => item.style?.stroke?.dash),
  ].filter((value): value is "solid" | "dash" | "dot" => Boolean(value)));
  const imageFits = imageElements.map((item) => item.fit);
  const items: TemplateStyleEvidenceItem[] = [
    styleEvidenceItem(
      "style-color-system",
      "color",
      `观察到 ${observedColors.length} 个可复用颜色令牌`,
      { count: observedColors.length, primary: observedColors[0] ?? imported.template.palette.primary },
      ["theme", "master", "layout", "supported-elements"],
    ),
    styleEvidenceItem(
      "style-type-system",
      "typography",
      `观察到 ${observedFonts.length} 种字体与 ${observedFontSizes.length} 个字号层级`,
      {
        headingFont: imported.metadata.headingFont || imported.template.typography.headingFont,
        bodyFont: imported.metadata.bodyFont || imported.template.typography.bodyFont,
        sizeCount: observedFontSizes.length,
      },
      ["theme-fonts", "placeholder-text-style", "supported-text-elements"],
    ),
    styleEvidenceItem(
      "style-spacing-system",
      "spacing",
      "根据版式占位区的真实几何推断安全边距与沟槽",
      { safeMargin: round(median(positiveMargins, 0.6)), gutter: round(median(gaps, 0.35)) },
      ["layout-regions"],
      "inferred",
    ),
    styleEvidenceItem(
      "style-shape-system",
      "shape",
      observedCornerRadii.length ? "观察到圆角形状规则" : "未观察到稳定圆角，使用保守直角规则",
      { radius: round(median(observedCornerRadii, 0)), sampleCount: observedCornerRadii.length },
      ["supported-shapes"],
      observedCornerRadii.length ? "observed" : "inferred",
    ),
    styleEvidenceItem(
      "style-line-system",
      "line",
      observedStrokeWidths.length ? "观察到线条粗细与线型" : "未观察到稳定线条规则",
      {
        width: round(median(observedStrokeWidths, 1)),
        dash: lineStyles[0] ?? "solid",
        sampleCount: observedStrokeWidths.length,
      },
      ["master-primitives", "layout-primitives", "supported-elements"],
      observedStrokeWidths.length ? "observed" : "inferred",
    ),
    styleEvidenceItem(
      "style-background-system",
      "background",
      `观察到 ${backgroundColors.length} 个母版或版式背景`,
      { count: backgroundColors.length, primary: backgroundColors[0] ?? imported.template.palette.background },
      ["master-backgrounds", "layout-backgrounds"],
    ),
    styleEvidenceItem(
      "style-reusable-assets",
      "asset",
      `保留 ${reusable.length} 个母版/版式装饰，其中 ${reusableMedia.length} 个为安全内嵌媒体`,
      { decorations: reusable.length, media: reusableMedia.length },
      ["master-primitives", "layout-primitives"],
    ),
    styleEvidenceItem(
      "style-chart-system",
      "chart",
      chartElements.length ? `观察到 ${chartElements.length} 个可编辑图表` : "未观察到可编辑图表，使用主题色序列",
      { count: chartElements.length },
      ["supported-chart-elements"],
      chartElements.length ? "observed" : "inferred",
    ),
    styleEvidenceItem(
      "style-image-system",
      "image",
      imageElements.length ? `观察到 ${imageElements.length} 个可编辑图片对象` : "未观察到可编辑图片处理规则",
      {
        count: imageElements.length,
        coverCount: imageFits.filter((fit) => fit === "cover").length,
        containCount: imageFits.filter((fit) => fit === "contain").length,
      },
      ["supported-image-elements"],
      imageElements.length ? "observed" : "inferred",
    ),
    styleEvidenceItem(
      "style-shadow-system",
      "shadow",
      shadowElements.length ? `观察到 ${shadowElements.length} 个阴影对象` : "未观察到稳定阴影规则",
      { count: shadowElements.length },
      ["supported-elements"],
      shadowElements.length ? "observed" : "inferred",
    ),
  ];

  return {
    schemaVersion: "1.0",
    source: "pptx",
    pageSize: { ...page },
    counts: {
      slides: imported.metadata.slideCount,
      masters: imported.metadata.masters.length,
      layouts: imported.metadata.inferredLayouts.length,
      reusableDecorations: reusable.length,
      reusableMedia: reusableMedia.length,
      charts: chartElements.length,
      images: imageElements.length,
    },
    observedColors,
    observedFonts,
    observedFontSizes,
    observedCornerRadii,
    observedStrokeWidths,
    items,
    limitations: [
      "AI 不会接收原始 PPTX、页面正文、备注、媒体二进制或 data URL。",
      "未渲染或不支持的艺术效果不会被声称为已识别。",
      "图标与 Logo 仅复用已在母版/版式中安全保留的对象，不依据名称猜测品牌身份。",
      "动画、宏、OLE、ActiveX 与外部媒体不属于风格提取范围。",
    ],
  };
}

function fontScale(evidence: TemplateStyleEvidenceBundle) {
  const sizes = evidence.observedFontSizes;
  return {
    titleSize: finite(sizes[0], 34, 22, 64),
    headingSize: finite(sizes.find((size) => size < (sizes[0] ?? 100)), 24, 18, 48),
    bodySize: finite([...sizes].reverse().find((size) => size >= 14), 18, 14, 32),
    captionSize: finite([...sizes].reverse()[0], 11, 9, 20),
  };
}

function reusableAssetRefs(imported: ImportedTemplateResult) {
  return previewPrimitives(imported)
    .filter((item) => item.kind !== "placeholder")
    .slice(0, 80)
    .map((item) => ({
      id: item.id,
      kind: item.kind === "media" ? "media" as const : item.kind === "text" ? "logo" as const : "decoration" as const,
      provenance: "observed" as const,
    }));
}

/** Immediate, deterministic result used before and independently of AI. */
export function createLocalExtractedStyleProfile(
  imported: ImportedTemplateResult,
  evidence = buildTemplateStyleEvidence(imported),
): TemplateStyleProfile {
  const palette = structuredClone(imported.template.palette);
  const spacingItem = evidence.items.find((item) => item.id === "style-spacing-system");
  const lineItem = evidence.items.find((item) => item.id === "style-line-system");
  const scale = fontScale(evidence);
  const radius = finite(median(evidence.observedCornerRadii, 0.08), 0.08, 0, 0.8);
  const fits = evidence.items.find((item) => item.id === "style-image-system")?.values;
  const useCover = Number(fits?.coverCount ?? 0) >= Number(fits?.containCount ?? 0);
  const backgrounds = unique(imported.metadata.masters.map((master) => master.background)
    .filter((value): value is string => Boolean(value)).map((value) => cleanHex(value)));
  const chartColors = unique([
    palette.primary,
    palette.secondary,
    palette.accent,
    palette.positive ?? "0E9F6E",
    palette.negative ?? "D14343",
  ].map((value) => cleanHex(value))).slice(0, 8);
  const observedCount = evidence.items.filter((item) => item.provenance === "observed").length;
  const confidence = finite(0.58 + observedCount * 0.045, 0.72, 0.55, 0.95);
  return {
    schemaVersion: "1.0",
    origin: "pptx-extraction",
    name: `${imported.template.name} 风格系统`.slice(0, 80),
    summary: `已将 ${evidence.counts.slides} 页源稿归纳为可复用的色彩、字体、间距、形状、图片、图表和品牌装饰规则。`,
    moodKeywords: ["源稿风格", backgrounds.length > 1 ? "多背景" : "统一背景", radius > 0.1 ? "圆润" : "克制"],
    provenance: "inferred",
    confidence,
    palette,
    typography: {
      ...structuredClone(imported.template.typography),
      ...scale,
      lineHeight: 1.18,
    },
    geometry: {
      safeMargin: finite(spacingItem?.values.safeMargin, 0.6, 0.2, 2),
      gutter: finite(spacingItem?.values.gutter, 0.35, 0.08, 1.5),
      columnCount: imported.metadata.aspectRatio > 1.55 ? 12 : 8,
      spacingScale: [...DEFAULT_SPACING],
      cornerRadius: radius,
    },
    line: {
      color: cleanHex(imported.template.palette.muted, palette.text),
      width: finite(lineItem?.values.width, 1, 0, 8),
      dash: ["solid", "dash", "dot"].includes(String(lineItem?.values.dash))
        ? lineItem?.values.dash as "solid" | "dash" | "dot"
        : "solid",
    },
    shadow: {
      enabled: Number(evidence.items.find((item) => item.id === "style-shadow-system")?.values.count ?? 0) > 0,
      color: "000000",
      opacity: 0.14,
      blur: 8,
      offsetX: 0,
      offsetY: 2,
    },
    background: {
      treatment: backgrounds.length > 1 ? "alternating" : "solid",
      primary: backgrounds[0] ?? cleanHex(palette.background),
      ...(backgrounds[1] ? { secondary: backgrounds[1] } : {}),
    },
    chartColors,
    imageTreatment: {
      fit: useCover ? "cover" : "contain",
      cornerRadius: radius,
      overlayColor: cleanHex(palette.primary),
      overlayOpacity: 0,
      focalPoint: "center",
    },
    iconStyle: {
      treatment: "outline",
      color: cleanHex(palette.primary),
      strokeWidth: finite(lineItem?.values.width, 1.5, 0.5, 4),
    },
    reusableAssetRefs: reusableAssetRefs(imported),
    rules: [
      "只复用母版与版式中已安全保留的 Logo、图标和装饰对象。",
      "新内容使用提取后的语义色与字体层级，不复制源稿正文。",
      "图片优先遵循源稿常用裁切方式，关键主体保持在安全区内。",
      "图表使用模板色序列，并同时保留标签以避免只靠颜色传达含义。",
    ],
    evidence: structuredClone(evidence.items),
    assistance: { mode: "local" },
  };
}

const aiStyleDraftSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  summary: z.string().trim().min(1).max(500).optional(),
  moodKeywords: z.array(z.string().trim().min(1).max(40)).max(8).optional(),
  palette: z.object({
    primary: z.string().optional(), secondary: z.string().optional(), accent: z.string().optional(),
    background: z.string().optional(), surface: z.string().optional(), text: z.string().optional(), muted: z.string().optional(),
    positive: z.string().optional(), negative: z.string().optional(),
  }).strict().optional(),
  typography: z.object({
    headingFont: z.string().trim().max(120).optional(), bodyFont: z.string().trim().max(120).optional(), monoFont: z.string().trim().max(120).optional(),
    titleSize: z.number().optional(), headingSize: z.number().optional(), bodySize: z.number().optional(), captionSize: z.number().optional(), lineHeight: z.number().optional(),
  }).strict().optional(),
  geometry: z.object({ safeMargin: z.number().optional(), gutter: z.number().optional(), columnCount: z.number().optional(), cornerRadius: z.number().optional() }).strict().optional(),
  line: z.object({ color: z.string().optional(), width: z.number().optional(), dash: z.enum(["solid", "dash", "dot"]).optional() }).strict().optional(),
  shadow: z.object({ enabled: z.boolean().optional(), color: z.string().optional(), opacity: z.number().optional(), blur: z.number().optional(), offsetX: z.number().optional(), offsetY: z.number().optional() }).strict().optional(),
  background: z.object({ treatment: z.enum(["solid", "alternating", "gradient", "image-led"]).optional(), primary: z.string().optional(), secondary: z.string().optional() }).strict().optional(),
  chartColors: z.array(z.string()).max(8).optional(),
  imageTreatment: z.object({ fit: z.enum(["cover", "contain"]).optional(), cornerRadius: z.number().optional(), overlayColor: z.string().optional(), overlayOpacity: z.number().optional(), focalPoint: z.enum(["center", "face-aware", "subject-aware"]).optional() }).strict().optional(),
  iconStyle: z.object({ treatment: z.enum(["outline", "filled", "duotone", "mixed"]).optional(), color: z.string().optional(), strokeWidth: z.number().optional() }).strict().optional(),
  rules: z.array(z.string().trim().min(1).max(240)).max(12).optional(),
}).strict();

export type AiTemplateStyleDraft = z.infer<typeof aiStyleDraftSchema>;

export function normalizeAiTemplateStyleDraft(value: unknown): AiTemplateStyleDraft {
  const candidate = value && typeof value === "object" && !Array.isArray(value) && "draft" in value
    ? (value as { draft?: unknown }).draft
    : value;
  return aiStyleDraftSchema.parse(candidate);
}

function allowedExtractedColor(value: unknown, evidence: TemplateStyleEvidenceBundle, fallback: string): string {
  const color = cleanHex(value, fallback);
  return evidence.observedColors.includes(color) ? color : cleanHex(fallback);
}

function allowedExtractedFont(value: unknown, evidence: TemplateStyleEvidenceBundle, fallback: string): string {
  const font = cleanText(value, fallback, 120);
  return evidence.observedFonts.includes(font) ? font : fallback;
}

/**
 * Applies AI as a bounded design interpretation. For PPTX extraction, new
 * colors/fonts cannot be invented: the AI may only map already observed tokens
 * to semantic roles. Provenance remains `ai-suggested` until the user saves.
 */
export function mergeAiTemplateStyleDraft(
  base: TemplateStyleProfile,
  draftValue: unknown,
  evidence: TemplateStyleEvidenceBundle,
  provider: string,
  model?: string,
): TemplateStyleProfile {
  const draft = normalizeAiTemplateStyleDraft(draftValue);
  const extracted = evidence.source === "pptx";
  const color = (value: unknown, fallback: string) => extracted
    ? allowedExtractedColor(value, evidence, fallback)
    : cleanHex(value, fallback);
  const font = (value: unknown, fallback: string) => extracted
    ? allowedExtractedFont(value, evidence, fallback)
    : cleanText(value, fallback, 120);
  const palette: TemplatePalette = {
    primary: color(draft.palette?.primary, base.palette.primary),
    secondary: color(draft.palette?.secondary, base.palette.secondary),
    accent: color(draft.palette?.accent, base.palette.accent),
    background: color(draft.palette?.background, base.palette.background),
    surface: color(draft.palette?.surface, base.palette.surface),
    text: color(draft.palette?.text, base.palette.text),
    muted: color(draft.palette?.muted, base.palette.muted),
    positive: color(draft.palette?.positive, base.palette.positive ?? "0E9F6E"),
    negative: color(draft.palette?.negative, base.palette.negative ?? "D14343"),
  };
  return {
    ...structuredClone(base),
    name: cleanText(draft.name, base.name, 80),
    summary: cleanText(draft.summary, base.summary, 500),
    moodKeywords: unique((draft.moodKeywords ?? base.moodKeywords).map((item) => cleanText(item, "专业", 40))).slice(0, 8),
    provenance: "ai-suggested",
    confidence: finite(base.confidence + 0.03, base.confidence, 0, 0.97),
    palette,
    typography: {
      headingFont: font(draft.typography?.headingFont, base.typography.headingFont),
      bodyFont: font(draft.typography?.bodyFont, base.typography.bodyFont),
      monoFont: font(draft.typography?.monoFont, base.typography.monoFont ?? "Courier New"),
      titleSize: finite(draft.typography?.titleSize, base.typography.titleSize, 22, 64),
      headingSize: finite(draft.typography?.headingSize, base.typography.headingSize, 18, 48),
      bodySize: finite(draft.typography?.bodySize, base.typography.bodySize, 14, 32),
      captionSize: finite(draft.typography?.captionSize, base.typography.captionSize, 9, 20),
      lineHeight: finite(draft.typography?.lineHeight, base.typography.lineHeight, 0.9, 2),
    },
    geometry: {
      ...base.geometry,
      safeMargin: finite(draft.geometry?.safeMargin, base.geometry.safeMargin, 0.2, 2),
      gutter: finite(draft.geometry?.gutter, base.geometry.gutter, 0.08, 1.5),
      columnCount: Math.round(finite(draft.geometry?.columnCount, base.geometry.columnCount, 4, 16)),
      cornerRadius: finite(draft.geometry?.cornerRadius, base.geometry.cornerRadius, 0, 0.8),
    },
    line: {
      color: color(draft.line?.color, base.line.color),
      width: finite(draft.line?.width, base.line.width, 0, 8),
      dash: draft.line?.dash ?? base.line.dash,
    },
    shadow: {
      enabled: draft.shadow?.enabled ?? base.shadow.enabled,
      color: color(draft.shadow?.color, base.shadow.color),
      opacity: finite(draft.shadow?.opacity, base.shadow.opacity, 0, 0.5),
      blur: finite(draft.shadow?.blur, base.shadow.blur, 0, 40),
      offsetX: finite(draft.shadow?.offsetX, base.shadow.offsetX, -10, 10),
      offsetY: finite(draft.shadow?.offsetY, base.shadow.offsetY, -10, 10),
    },
    background: {
      treatment: draft.background?.treatment ?? base.background.treatment,
      primary: color(draft.background?.primary, base.background.primary),
      ...(draft.background?.secondary || base.background.secondary
        ? { secondary: color(draft.background?.secondary, base.background.secondary ?? base.background.primary) }
        : {}),
    },
    chartColors: unique((draft.chartColors ?? base.chartColors).map((item, index) => color(item, base.chartColors[index] ?? base.palette.primary))).slice(0, 8),
    imageTreatment: {
      fit: draft.imageTreatment?.fit ?? base.imageTreatment.fit,
      cornerRadius: finite(draft.imageTreatment?.cornerRadius, base.imageTreatment.cornerRadius, 0, 0.8),
      overlayColor: color(draft.imageTreatment?.overlayColor, base.imageTreatment.overlayColor ?? base.palette.primary),
      overlayOpacity: finite(draft.imageTreatment?.overlayOpacity, base.imageTreatment.overlayOpacity, 0, 0.8),
      focalPoint: draft.imageTreatment?.focalPoint ?? base.imageTreatment.focalPoint,
    },
    iconStyle: {
      treatment: draft.iconStyle?.treatment ?? base.iconStyle.treatment,
      color: color(draft.iconStyle?.color, base.iconStyle.color),
      strokeWidth: finite(draft.iconStyle?.strokeWidth, base.iconStyle.strokeWidth, 0.5, 4),
    },
    rules: unique((draft.rules ?? base.rules).map((rule) => cleanText(rule, "保持模板一致性", 240))).slice(0, 12),
    assistance: { mode: "ai", provider: cleanText(provider, "AI", 40), ...(model ? { model: cleanText(model, "", 120) } : {}) },
  };
}

const DESCRIPTION_PALETTES: Array<{ test: RegExp; mood: string[]; palette: TemplatePalette; fonts: [string, string] }> = [
  {
    test: /科技|ai|人工智能|未来|赛博|深色|路演/i,
    mood: ["科技", "沉浸", "高对比"],
    palette: { primary: "60A5FA", secondary: "A78BFA", accent: "22D3EE", background: "080B16", surface: "13192B", text: "F8FAFC", muted: "9AA7BE", positive: "34D399", negative: "FB7185" },
    fonts: ["Aptos Display", "Aptos"],
  },
  {
    test: /杂志|编辑|人文|文化|艺术|研究|纸张|复古/i,
    mood: ["编辑感", "留白", "人文"],
    palette: { primary: "A63D2F", secondary: "263238", accent: "D5A021", background: "F5F0E7", surface: "FFFDF8", text: "27231F", muted: "756E66", positive: "4F7C64", negative: "A63D2F" },
    fonts: ["Georgia", "Aptos"],
  },
  {
    test: /自然|环保|医疗|健康|有机|绿色/i,
    mood: ["自然", "可信", "柔和"],
    palette: { primary: "2F7D65", secondary: "85A98F", accent: "E0A458", background: "F4F7F2", surface: "FFFFFF", text: "1F3029", muted: "66786F", positive: "2F7D65", negative: "B65454" },
    fonts: ["Aptos Display", "Aptos"],
  },
  {
    test: /.*/,
    mood: ["专业", "清晰", "现代"],
    palette: { primary: "315FDE", secondary: "6A7FDB", accent: "FF8A65", background: "F7F8FC", surface: "FFFFFF", text: "171A2B", muted: "697086", positive: "0E9F6E", negative: "D14343" },
    fonts: ["Aptos Display", "Aptos"],
  },
];

export function createDescriptionStyleProfile(description: string, baseTemplate?: Template): TemplateStyleProfile {
  const prompt = cleanText(description, "现代专业演示模板", 1_000);
  const preset = DESCRIPTION_PALETTES.find((item) => item.test.test(prompt)) ?? DESCRIPTION_PALETTES.at(-1)!;
  const palette = structuredClone(preset.palette);
  const heading = baseTemplate?.typography.headingFont || preset.fonts[0];
  const body = baseTemplate?.typography.bodyFont || preset.fonts[1];
  const nameSeed = prompt.replace(/[，。！？,.!?].*$/, "").slice(0, 28);
  return {
    schemaVersion: "1.0",
    origin: "description",
    name: `${nameSeed || "我的"}风格模板`,
    summary: `根据“${prompt.slice(0, 100)}”生成的完整视觉系统，可继续编辑颜色、字体、间距、图片和图表规则。`,
    moodKeywords: [...preset.mood],
    provenance: "inferred",
    confidence: 0.7,
    palette,
    typography: { headingFont: heading, bodyFont: body, monoFont: "Courier New", titleSize: 36, headingSize: 26, bodySize: 18, captionSize: 11, lineHeight: 1.18 },
    geometry: { safeMargin: 0.65, gutter: 0.35, columnCount: 12, spacingScale: [...DEFAULT_SPACING], cornerRadius: /圆润|亲和|儿童/i.test(prompt) ? 0.18 : 0.08 },
    line: { color: palette.muted, width: 1, dash: "solid" },
    shadow: { enabled: !/极简|扁平/i.test(prompt), color: "000000", opacity: 0.12, blur: 8, offsetX: 0, offsetY: 2 },
    background: { treatment: /渐变|流光/i.test(prompt) ? "gradient" : "solid", primary: palette.background, secondary: palette.surface },
    chartColors: [palette.primary, palette.secondary, palette.accent, palette.positive!, palette.negative!],
    imageTreatment: { fit: "cover", cornerRadius: /圆润|亲和/i.test(prompt) ? 0.18 : 0.08, overlayColor: palette.primary, overlayOpacity: 0, focalPoint: "subject-aware" },
    iconStyle: { treatment: /厚重|力量|醒目/i.test(prompt) ? "filled" : "outline", color: palette.primary, strokeWidth: 1.5 },
    reusableAssetRefs: [],
    rules: ["每页只保留一个视觉焦点。", "图片、图标与图表使用同一色彩语义。", "正文不小于 14 磅，并保持安全边距。", "所有新增元素保持可编辑。"],
    evidence: [],
    assistance: { mode: "local" },
  };
}

export function descriptionEvidence(description: string): TemplateStyleEvidenceBundle {
  const prompt = cleanText(description, "现代专业演示模板", 1_000);
  return {
    schemaVersion: "1.0",
    source: "description",
    pageSize: { ...DEFAULT_PAGE },
    counts: { slides: 0, masters: 0, layouts: 0, reusableDecorations: 0, reusableMedia: 0, charts: 0, images: 0 },
    observedColors: [], observedFonts: [], observedFontSizes: [], observedCornerRadii: [], observedStrokeWidths: [],
    items: [styleEvidenceItem("user-style-description", "background", "用户提供了模板风格描述", { descriptionLength: prompt.length }, ["user-description"], "inferred")],
    limitations: ["文字描述没有可观察的 PPTX 视觉对象；所有设计选择均为可编辑推断。", "不会声称复制任何未上传的品牌、Logo、图标或专有字体。"],
  };
}

/** Rebuilds the exact allow-listed payload used by the server-side AI route. */
export function sanitizeTemplateStyleEvidence(
  evidence: TemplateStyleEvidenceBundle,
): TemplateStyleEvidenceBundle {
  const scalar = (value: unknown): string | number | boolean | undefined => {
    if (typeof value === "boolean") return value;
    if (typeof value === "number" && Number.isFinite(value)) return finite(value, 0, -100_000, 100_000);
    if (typeof value === "string") return cleanText(value, "", 160);
    return undefined;
  };
  return {
    schemaVersion: "1.0",
    source: evidence.source === "description" ? "description" : "pptx",
    pageSize: {
      width: finite(evidence.pageSize.width, DEFAULT_PAGE.width, 1, 100),
      height: finite(evidence.pageSize.height, DEFAULT_PAGE.height, 1, 100),
      unit: "inches",
    },
    counts: {
      slides: Math.round(finite(evidence.counts.slides, 0, 0, 500)),
      masters: Math.round(finite(evidence.counts.masters, 0, 0, 100)),
      layouts: Math.round(finite(evidence.counts.layouts, 0, 0, 500)),
      reusableDecorations: Math.round(finite(evidence.counts.reusableDecorations, 0, 0, 2_000)),
      reusableMedia: Math.round(finite(evidence.counts.reusableMedia, 0, 0, 500)),
      charts: Math.round(finite(evidence.counts.charts, 0, 0, 500)),
      images: Math.round(finite(evidence.counts.images, 0, 0, 1_000)),
    },
    observedColors: unique(evidence.observedColors.map((value) => cleanHex(value))).slice(0, 24),
    observedFonts: unique(evidence.observedFonts.map((value) => cleanText(value, "Aptos", 120))).slice(0, 12),
    observedFontSizes: unique(evidence.observedFontSizes.map((value) => finite(value, 18, 1, 200))).slice(0, 16),
    observedCornerRadii: unique(evidence.observedCornerRadii.map((value) => finite(value, 0, 0, 10))).slice(0, 12),
    observedStrokeWidths: unique(evidence.observedStrokeWidths.map((value) => finite(value, 1, 0, 20))).slice(0, 12),
    items: evidence.items.slice(0, 40).map((item, index) => ({
      id: cleanText(item.id, `evidence-${index + 1}`, 80),
      provenance: item.provenance === "observed" ? "observed" : "inferred",
      category: item.category,
      summary: cleanText(item.summary, "风格证据", 240),
      values: Object.fromEntries(Object.entries(item.values).slice(0, 20).flatMap(([key, value]) => {
        const safe = scalar(value);
        return safe === undefined ? [] : [[cleanText(key, "value", 60), safe]];
      })),
      sourceRefs: item.sourceRefs.map((value) => cleanText(value, "source", 80)).slice(0, 24),
    })),
    limitations: evidence.limitations.map((value) => cleanText(value, "未验证视觉不会被声称为已识别。", 300)).slice(0, 8),
  };
}

export function applyStyleProfileToTemplate(
  template: Template,
  profile: TemplateStyleProfile,
  options: { id?: string; name?: string; userConfirmed?: boolean } = {},
): Template {
  const confirmed = options.userConfirmed === true;
  const normalizedProfile: TemplateStyleProfile = {
    ...structuredClone(profile),
    name: cleanText(options.name, profile.name, 80),
    provenance: confirmed ? "user" : profile.provenance,
  };
  const id = cleanText(options.id, template.id, 80).toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || `personal-style-${Date.now()}`;
  const existingTheme = template.studioDesignSystem?.theme;
  const styledTheme = existingTheme ? {
    ...structuredClone(existingTheme),
    name: normalizedProfile.name,
    colors: {
      ...existingTheme.colors,
      ...structuredClone(normalizedProfile.palette),
      positive: normalizedProfile.palette.positive ?? existingTheme.colors.positive,
      negative: normalizedProfile.palette.negative ?? existingTheme.colors.negative,
    },
    fonts: {
      ...existingTheme.fonts,
      heading: normalizedProfile.typography.headingFont,
      body: normalizedProfile.typography.bodyFont,
      mono: normalizedProfile.typography.monoFont ?? existingTheme.fonts.mono,
    },
    spacing: {
      base: normalizedProfile.geometry.spacingScale[0] ?? 0.125,
      scale: [...normalizedProfile.geometry.spacingScale],
    },
    metadata: {
      ...(existingTheme.metadata ?? {}),
      styleProfileVersion: normalizedProfile.schemaVersion,
      styleProfileProvenance: normalizedProfile.provenance,
      userConfirmed: confirmed,
    },
  } : undefined;
  return {
    ...structuredClone(template),
    id,
    name: normalizedProfile.name,
    description: normalizedProfile.summary,
    category: "个人模板",
    style: "custom",
    colors: {
      background: normalizedProfile.palette.background,
      text: normalizedProfile.palette.text,
      primary: normalizedProfile.palette.primary,
      accent: normalizedProfile.palette.accent,
    },
    palette: structuredClone(normalizedProfile.palette),
    typography: {
      headingFont: normalizedProfile.typography.headingFont,
      bodyFont: normalizedProfile.typography.bodyFont,
      monoFont: normalizedProfile.typography.monoFont,
    },
    source: { kind: "personal", importedAt: new Date().toISOString(), ...(template.source.fileName ? { fileName: template.source.fileName } : {}) },
    author: "呈光用户",
    tags: unique(["个人", "AI 风格", ...normalizedProfile.moodKeywords, ...template.tags]).slice(0, 12),
    preview: { background: normalizedProfile.palette.background, foreground: normalizedProfile.palette.text, accent: normalizedProfile.palette.primary },
    studioDesignSystem: {
      ...structuredClone(template.studioDesignSystem),
      ...(styledTheme ? { theme: styledTheme } : {}),
      styleProfile: normalizedProfile,
    },
  };
}

export function templateStyleAiJsonSchema() {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      name: { type: "string", maxLength: 80 },
      summary: { type: "string", maxLength: 500 },
      moodKeywords: { type: "array", maxItems: 8, items: { type: "string", maxLength: 40 } },
      palette: { type: "object", additionalProperties: false, properties: Object.fromEntries(["primary", "secondary", "accent", "background", "surface", "text", "muted", "positive", "negative"].map((key) => [key, { type: "string" }])) },
      typography: { type: "object", additionalProperties: false, properties: { headingFont: { type: "string" }, bodyFont: { type: "string" }, monoFont: { type: "string" }, titleSize: { type: "number" }, headingSize: { type: "number" }, bodySize: { type: "number" }, captionSize: { type: "number" }, lineHeight: { type: "number" } } },
      geometry: { type: "object", additionalProperties: false, properties: { safeMargin: { type: "number" }, gutter: { type: "number" }, columnCount: { type: "number" }, cornerRadius: { type: "number" } } },
      line: { type: "object", additionalProperties: false, properties: { color: { type: "string" }, width: { type: "number" }, dash: { type: "string", enum: ["solid", "dash", "dot"] } } },
      shadow: { type: "object", additionalProperties: false, properties: { enabled: { type: "boolean" }, color: { type: "string" }, opacity: { type: "number" }, blur: { type: "number" }, offsetX: { type: "number" }, offsetY: { type: "number" } } },
      background: { type: "object", additionalProperties: false, properties: { treatment: { type: "string", enum: ["solid", "alternating", "gradient", "image-led"] }, primary: { type: "string" }, secondary: { type: "string" } } },
      chartColors: { type: "array", maxItems: 8, items: { type: "string" } },
      imageTreatment: { type: "object", additionalProperties: false, properties: { fit: { type: "string", enum: ["cover", "contain"] }, cornerRadius: { type: "number" }, overlayColor: { type: "string" }, overlayOpacity: { type: "number" }, focalPoint: { type: "string", enum: ["center", "face-aware", "subject-aware"] } } },
      iconStyle: { type: "object", additionalProperties: false, properties: { treatment: { type: "string", enum: ["outline", "filled", "duotone", "mixed"] }, color: { type: "string" }, strokeWidth: { type: "number" } } },
      rules: { type: "array", maxItems: 12, items: { type: "string", maxLength: 240 } },
    },
  } as const;
}
