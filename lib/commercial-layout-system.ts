import type { DeckSlide, TemplateStyle } from "./types";
import type { StudioFrame } from "./studio-types";

/**
 * Deterministic presentation-layout policy shared by local and AI-generated
 * decks.  It expresses editorial constraints, not pixels: every value scales
 * with the active canvas and every result remains a native editable object.
 */
export type CommercialLayoutKind =
  | "cover"
  | "section"
  | "statement"
  | "narrative-split"
  | "image-narrative"
  | "diagnostic"
  | "comparison"
  | "process"
  | "timeline"
  | "roadmap"
  | "data-chart"
  | "data-table"
  | "hero-metric"
  | "case-study"
  | "quote"
  | "closing";

export type CommercialSilhouette =
  | "hero"
  | "transition"
  | "left-heavy"
  | "right-heavy"
  | "centered"
  | "horizontal-flow"
  | "vertical-flow"
  | "data-focus"
  | "full-width";

export interface CommercialGrid {
  columns: 12;
  safeX: number;
  safeY: number;
  gutter: number;
  title: StudioFrame;
  content: StudioFrame;
  footer: StudioFrame;
}

export interface ContentBudget {
  maxPoints: number;
  maxCharsPerPoint: number;
  bodyFontSize: number;
  supportingFontSize: number;
  titleFontSize: number;
}

export interface CommercialLayoutPlan {
  kind: CommercialLayoutKind;
  silhouette: CommercialSilhouette;
  grid: CommercialGrid;
  budget: ContentBudget;
  visiblePoints: string[];
  omittedPoints: string[];
  /** Explains deterministic load shedding to QA and later AI revision. */
  loadShedding: "none" | "trimmed-copy" | "omitted-points";
  style: TemplateStyle;
}

const IMAGE_RE = /(?:image|photo|picture|illustration|screenshot|visual|图片|照片|配图|插画|截图|主视觉)/iu;
const COMPARE_RE = /(?:compare|comparison|versus|\bvs\.?\b|trade[- ]?off|alternative|对比|比较|差异|方案|优缺点|取舍)/iu;
const PROCESS_RE = /(?:process|workflow|steps?|loop|流程|步骤|闭环|链路)/iu;
const TIMELINE_RE = /(?:timeline|chronolog|history|时间线|历程|沿革|阶段)/iu;
const ROADMAP_RE = /(?:roadmap|milestone|rollout|plan|路线图|里程碑|落地计划|推进计划|实施路径)/iu;
const CASE_RE = /(?:case study|customer story|example|案例|客户故事|实践|复盘)/iu;
const STATEMENT_RE = /(?:statement|key message|thesis|claim|big idea|核心判断|关键结论|一句话|主张)/iu;
const QUADRANT_RE = /(?:four[- ]?quadrant|2\s*[×x]\s*2|quadrant|四象限|二维象限)/iu;
const DIAGNOSTIC_RE = /(?:diagnostic|root cause|constraint|risk|诊断|根因|约束|阻力|风险|矩阵)/iu;
const PILLAR_RE = /(?:pillar|pyramid|concentric|hierarchy|支柱|金字塔|同心|层级)/iu;

function scaleFrame(width: number, height: number, frame: StudioFrame): StudioFrame {
  return {
    x: Number((frame.x * width).toFixed(4)),
    y: Number((frame.y * height).toFixed(4)),
    width: Number((frame.width * width).toFixed(4)),
    height: Number((frame.height * height).toFixed(4)),
  };
}

/** 12-column grid with at least a 5% safe area on all non-bleed slides. */
export function commercialGrid(width: number, height: number): CommercialGrid {
  const safeX = width * 0.06;
  const safeY = height * 0.06;
  const gutter = width * 0.018;
  return {
    columns: 12,
    safeX,
    safeY,
    gutter,
    title: scaleFrame(width, height, { x: 0.06, y: 0.06, width: 0.88, height: 0.13 }),
    content: scaleFrame(width, height, { x: 0.06, y: 0.225, width: 0.88, height: 0.665 }),
    footer: scaleFrame(width, height, { x: 0.06, y: 0.915, width: 0.88, height: 0.035 }),
  };
}

export function gridColumns(grid: CommercialGrid, start: number, span: number): StudioFrame {
  const usable = grid.content.width;
  const col = (usable - grid.gutter * 11) / 12;
  return {
    x: grid.content.x + start * (col + grid.gutter),
    y: grid.content.y,
    width: col * span + grid.gutter * Math.max(0, span - 1),
    height: grid.content.height,
  };
}

function layoutKind(slide: DeckSlide): CommercialLayoutKind {
  if (slide.type === "cover") return "cover";
  if (slide.type === "section") return "section";
  if (slide.type === "closing" || slide.type === "end") return "closing";
  if (slide.type === "quote" || slide.quote) return "quote";
  if (slide.chart?.categories.length && slide.chart.series.length) return "data-chart";
  if (slide.metric || slide.metrics?.length) return "hero-metric";
  const hint = `${slide.visualHint ?? ""} ${slide.title} ${slide.subtitle ?? ""}`;
  if (ROADMAP_RE.test(hint)) return "roadmap";
  if (TIMELINE_RE.test(hint)) return "timeline";
  if (PROCESS_RE.test(hint)) return "process";
  // A generic request for a “matrix” or “risk view” does not provide the two
  // axes or a defensible item-to-quadrant mapping.  Treat it as a qualitative
  // diagnostic instead of drawing an authoritative-looking but empty 2×2.
  if (QUADRANT_RE.test(hint) && (slide.content ?? slide.bullets ?? []).length >= 4) return "comparison";
  if (DIAGNOSTIC_RE.test(hint)) return "diagnostic";
  if (PILLAR_RE.test(hint)) return "case-study";
  if (COMPARE_RE.test(hint)) return "comparison";
  if (CASE_RE.test(hint)) return "case-study";
  if (IMAGE_RE.test(hint)) return "image-narrative";
  if (slide.columns?.length) return "data-table";
  const points = slide.content ?? slide.bullets ?? [];
  if (STATEMENT_RE.test(hint) || points.length <= 1) return "statement";
  return "narrative-split";
}

function silhouetteFor(kind: CommercialLayoutKind, index: number): CommercialSilhouette {
  if (kind === "cover") return "hero";
  if (kind === "section" || kind === "closing") return "transition";
  if (kind === "statement" || kind === "quote" || kind === "hero-metric") return "centered";
  if (kind === "process" || kind === "timeline" || kind === "roadmap") return "horizontal-flow";
  if (kind === "data-chart" || kind === "data-table") return "data-focus";
  if (kind === "comparison" || kind === "diagnostic") return "full-width";
  return index % 2 === 0 ? "left-heavy" : "right-heavy";
}

function alternativeSilhouette(current: CommercialSilhouette, index: number): CommercialSilhouette {
  if (current === "left-heavy") return "right-heavy";
  if (current === "right-heavy") return "left-heavy";
  if (current === "centered") return index % 2 ? "left-heavy" : "right-heavy";
  if (current === "horizontal-flow") return "vertical-flow";
  return current;
}

function budgetFor(kind: CommercialLayoutKind): ContentBudget {
  switch (kind) {
    case "cover":
      return { maxPoints: 0, maxCharsPerPoint: 0, bodyFontSize: 24, supportingFontSize: 18, titleFontSize: 54 };
    case "section":
    case "closing":
      return { maxPoints: 3, maxCharsPerPoint: 52, bodyFontSize: 22, supportingFontSize: 18, titleFontSize: 42 };
    case "statement":
    case "quote":
      return { maxPoints: 1, maxCharsPerPoint: 110, bodyFontSize: 30, supportingFontSize: 18, titleFontSize: 38 };
    case "comparison":
      return { maxPoints: 2, maxCharsPerPoint: 110, bodyFontSize: 22, supportingFontSize: 17, titleFontSize: 36 };
    case "diagnostic":
      return { maxPoints: 4, maxCharsPerPoint: 76, bodyFontSize: 20, supportingFontSize: 17, titleFontSize: 36 };
    case "process":
    case "timeline":
      return { maxPoints: 5, maxCharsPerPoint: 58, bodyFontSize: 18, supportingFontSize: 16, titleFontSize: 36 };
    case "roadmap":
      return { maxPoints: 4, maxCharsPerPoint: 62, bodyFontSize: 18, supportingFontSize: 16, titleFontSize: 36 };
    case "data-table":
      return { maxPoints: 4, maxCharsPerPoint: 70, bodyFontSize: 17, supportingFontSize: 16, titleFontSize: 36 };
    default:
      return { maxPoints: 4, maxCharsPerPoint: 82, bodyFontSize: 18, supportingFontSize: 16, titleFontSize: 36 };
  }
}

function trimPoint(value: string, max: number): string {
  const compact = value.replace(/\s+/gu, " ").trim();
  if (compact.length <= max) return compact;
  const shortened = compact.slice(0, Math.max(1, max - 1));
  const boundary = Math.max(shortened.lastIndexOf(" "), shortened.lastIndexOf("，"), shortened.lastIndexOf(","));
  return `${(boundary > max * 0.55 ? shortened.slice(0, boundary) : shortened).replace(/[，,。.;；:\s]+$/u, "")}…`;
}

export function planCommercialLayout(
  slide: DeckSlide,
  index: number,
  canvas: { width: number; height: number },
  style: TemplateStyle,
  recentSilhouettes: readonly CommercialSilhouette[] = [],
): CommercialLayoutPlan {
  const kind = layoutKind(slide);
  let silhouette = silhouetteFor(kind, index);
  const latest = recentSilhouettes.at(-1);
  const prior = recentSilhouettes.at(-2);
  if (latest === silhouette && prior === silhouette && !["cover", "section", "closing", "data-chart", "data-table"].includes(kind)) {
    silhouette = alternativeSilhouette(silhouette, index);
  }
  const budget = budgetFor(kind);
  const source = slide.content ?? slide.bullets ?? [];
  const selected = source.slice(0, budget.maxPoints);
  const visiblePoints = selected.map((point) => trimPoint(point, budget.maxCharsPerPoint));
  const omittedPoints = source.slice(budget.maxPoints);
  const trimmed = selected.some((point, pointIndex) => point.trim() !== visiblePoints[pointIndex]);
  return {
    kind,
    silhouette,
    grid: commercialGrid(canvas.width, canvas.height),
    budget,
    visiblePoints,
    omittedPoints,
    loadShedding: omittedPoints.length ? "omitted-points" : trimmed ? "trimmed-copy" : "none",
    style,
  };
}

/**
 * Optional pre-generation pagination helper. It never invents copy: dense
 * content is split into bounded chunks for callers that can add slides.
 */
export function paginateCommercialContent(points: readonly string[], maxPoints = 5): string[][] {
  const safeMax = Math.max(1, Math.min(6, Math.round(maxPoints)));
  const pages: string[][] = [];
  for (let index = 0; index < points.length; index += safeMax) {
    pages.push(points.slice(index, index + safeMax));
  }
  return pages;
}
