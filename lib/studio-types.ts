import type { DeckSpec, Template } from "./types";

/**
 * JSON-only document model used by the professional editor, AI operation
 * protocol and future artifact adapters. Coordinates are inches on a 16:9
 * canvas unless the document declares another unit.
 */
export type StudioId = string;
export type StudioColor = string;
export type JsonPrimitive = string | number | boolean | null;
export type JsonValue =
  | JsonPrimitive
  | JsonValue[]
  | { [key: string]: JsonValue };

export interface StudioFrame {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface StudioFill {
  type: "none" | "solid" | "gradient";
  color?: StudioColor;
  opacity?: number;
  gradient?: {
    angle: number;
    stops: Array<{ offset: number; color: StudioColor; opacity?: number }>;
  };
}

export interface StudioStroke {
  color: StudioColor;
  width: number;
  opacity?: number;
  dash?: "solid" | "dash" | "dot";
}

export interface StudioShadow {
  color: StudioColor;
  opacity: number;
  blur: number;
  offsetX: number;
  offsetY: number;
}

export interface StudioElementStyle {
  fill?: StudioFill;
  stroke?: StudioStroke;
  shadow?: StudioShadow;
  cornerRadius?: number;
  blendMode?: "normal" | "multiply" | "screen" | "overlay";
}

export interface StudioTextStyle {
  fontFamily: string;
  fontSize: number;
  color: StudioColor;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  letterSpacing?: number;
  lineHeight?: number;
  paragraphSpacing?: number;
  align?: "left" | "center" | "right" | "justify";
  verticalAlign?: "top" | "middle" | "bottom";
  list?: "none" | "bullet" | "number";
  columns?: number;
  maxLines?: number;
  overflow?: "clip" | "shrink" | "ellipsis";
}

export interface StudioTextRun {
  text: string;
  style?: Partial<StudioTextStyle>;
}

export interface StudioBinding {
  /** Stable semantic path, e.g. `slide.title` or `slide.content.2`. */
  path: string;
  source?: "legacy" | "ai" | "user" | "data";
}

/** A safe external link or an internal jump to another slide in this deck. */
export interface StudioHyperlink {
  url?: string;
  slideId?: StudioId;
  tooltip?: string;
}

/** Optional semantic design-token binding. Literal values stay as safe fallbacks. */
export interface StudioTokenBindings {
  textColor?: string;
  fontFamily?: "heading" | "body" | "mono";
  fillColor?: string;
  strokeColor?: string;
  iconColor?: string;
}

/** Motion is intentionally a Web-preview contract until a native PPTX
 * adapter can prove that it preserves the corresponding OOXML timeline. */
export type StudioMotionDirection = "left" | "right" | "up" | "down";

export interface StudioElementEntrance {
  type: "none" | "appear" | "fade" | "float-in";
  durationMs: number;
  delayMs: number;
  direction?: StudioMotionDirection;
}

export interface StudioSlideTransition {
  type: "none" | "fade" | "push" | "wipe";
  durationMs: number;
  direction?: StudioMotionDirection;
}

export interface StudioPlaybackSettings {
  autoAdvance: boolean;
  autoAdvanceSeconds: number;
  loop: boolean;
  showSpeakerNotes: boolean;
}

export interface StudioElementBase {
  id: StudioId;
  name: string;
  type:
    | "text"
    | "shape"
    | "image"
    | "icon"
    | "chart"
    | "table"
    | "timeline"
    | "metric"
    | "quote";
  frame: StudioFrame;
  rotation: number;
  zIndex: number;
  locked: boolean;
  visible: boolean;
  opacity: number;
  role?:
    | "deck-title"
    | "slide-title"
    | "subtitle"
    | "body"
    | "caption"
    | "data"
    | "background"
    | "decorative";
  altText?: string;
  binding?: StudioBinding;
  hyperlink?: StudioHyperlink;
  tokenBindings?: StudioTokenBindings;
  style?: StudioElementStyle;
  /** Editable Studio entrance used by the Web player. PPTX export is static. */
  entrance?: StudioElementEntrance;
  metadata?: Record<string, JsonValue>;
}

export interface StudioTextElement extends StudioElementBase {
  type: "text";
  text: string;
  runs?: StudioTextRun[];
  textStyle: StudioTextStyle;
}

export interface StudioShapeElement extends StudioElementBase {
  type: "shape";
  shape:
    | "rectangle"
    | "rounded-rectangle"
    | "ellipse"
    | "line"
    | "arrow"
    | "triangle"
    | "hexagon";
  text?: string;
  textStyle?: StudioTextStyle;
}

export interface StudioImageElement extends StudioElementBase {
  type: "image";
  source?: string;
  assetId?: StudioId;
  fit: "cover" | "contain" | "fill";
  crop?: { left: number; top: number; right: number; bottom: number };
  focalPoint?: { x: number; y: number };
}

export interface StudioIconElement extends StudioElementBase {
  type: "icon";
  icon: string;
  color?: StudioColor;
  svg?: string;
}

export interface StudioChartSeries {
  name: string;
  values: number[];
  color?: StudioColor;
}

export interface StudioChartElement extends StudioElementBase {
  type: "chart";
  chartType: "bar" | "column" | "line" | "area" | "pie" | "doughnut";
  categories: string[];
  series: StudioChartSeries[];
  showLegend: boolean;
  showLabels?: boolean;
  valueSuffix?: string;
}

export interface StudioTableCell {
  value: string | number;
  style?: Partial<StudioTextStyle> & { fill?: StudioColor };
}

export interface StudioTableElement extends StudioElementBase {
  type: "table";
  columns: Array<{ key: string; label: string; width?: number }>;
  rows: Array<Record<string, StudioTableCell>>;
  headerVisible: boolean;
  striped?: boolean;
}

export interface StudioTimelineItem {
  id: StudioId;
  label: string;
  date?: string;
  description?: string;
  status?: "past" | "current" | "future";
}

export interface StudioTimelineElement extends StudioElementBase {
  type: "timeline";
  direction: "horizontal" | "vertical";
  items: StudioTimelineItem[];
}

export interface StudioMetricElement extends StudioElementBase {
  type: "metric";
  value: string;
  label: string;
  change?: string;
  trend?: "up" | "down" | "neutral";
  valueStyle: StudioTextStyle;
  labelStyle: StudioTextStyle;
}

export interface StudioQuoteElement extends StudioElementBase {
  type: "quote";
  quote: string;
  attribution?: string;
  quoteStyle: StudioTextStyle;
  attributionStyle?: StudioTextStyle;
}

export type StudioElement =
  | StudioTextElement
  | StudioShapeElement
  | StudioImageElement
  | StudioIconElement
  | StudioChartElement
  | StudioTableElement
  | StudioTimelineElement
  | StudioMetricElement
  | StudioQuoteElement;

export interface StudioBlock {
  id: StudioId;
  name: string;
  kind: "header" | "content" | "media" | "data" | "footer" | "group" | "custom";
  frame: StudioFrame;
  layout: "absolute" | "horizontal" | "vertical" | "grid";
  locked: boolean;
  visible: boolean;
  elements: StudioElement[];
  componentId?: StudioId;
  metadata?: Record<string, JsonValue>;
}

export interface StudioSection {
  id: StudioId;
  name: string;
  role: "hero" | "content" | "evidence" | "transition" | "closing" | "custom";
  blocks: StudioBlock[];
  locked: boolean;
  visible: boolean;
}

export interface StudioSlide {
  id: StudioId;
  name: string;
  type:
    | "cover"
    | "section"
    | "content"
    | "data"
    | "quote"
    | "closing"
    | "custom";
  layoutId: StudioId;
  masterId?: StudioId;
  storySectionId?: StudioId;
  background?: StudioFill;
  hidden: boolean;
  notes: string;
  /** Editable Studio transition used by the Web player. PPTX export is static. */
  transition?: StudioSlideTransition;
  sections: StudioSection[];
  /**
   * Normalized flat projection of every block element, ordered by z-index.
   * The core keeps this in sync so canvas renderers do not need to traverse
   * the semantic section/block hierarchy.
   */
  elements: StudioElement[];
  /** Original rich slide fields make DeckSpec round-trips lossless. */
  legacy?: JsonValue;
}

export interface StudioThemeFonts {
  heading: string;
  body: string;
  mono: string;
  fallback: string[];
}

export interface StudioThemeColors {
  background: StudioColor;
  surface: StudioColor;
  text: StudioColor;
  muted: StudioColor;
  primary: StudioColor;
  secondary: StudioColor;
  accent: StudioColor;
  positive: StudioColor;
  negative: StudioColor;
  [token: string]: StudioColor;
}

export interface StudioMaster {
  id: StudioId;
  name: string;
  background?: StudioFill;
  elements: StudioElement[];
  /** Optional per-master OOXML theme tokens retained by template extraction. */
  theme?: {
    colors: Record<string, StudioColor>;
    headingFont?: string;
    bodyFont?: string;
  };
}

export interface StudioLayoutRegion {
  id: StudioId;
  name: string;
  role: "title" | "body" | "media" | "data" | "footer" | "custom";
  frame: StudioFrame;
  accepts: StudioElement["type"][];
  required?: boolean;
  textStyle?: Partial<StudioTextStyle>;
  unsupportedReason?: string;
}

export interface StudioLayout {
  id: StudioId;
  name: string;
  category: string;
  masterId?: StudioId;
  /** Layout background overrides the linked master background when present. */
  background?: StudioFill;
  /** False implements OOXML `showMasterSp=0`; master background still inherits. */
  showMasterShapes?: boolean;
  /** Locked visual furniture inherited from the layout, separate from slots. */
  elements?: StudioElement[];
  regions: StudioLayoutRegion[];
  minElements?: number;
  maxElements?: number;
}

export interface StudioComponentSlot {
  id: StudioId;
  name: string;
  accepts: StudioElement["type"][];
  required?: boolean;
}

export interface StudioComponent {
  id: StudioId;
  name: string;
  category: string;
  description?: string;
  tags: string[];
  elements: StudioElement[];
  slots: StudioComponentSlot[];
}

export interface StudioTheme {
  id: StudioId;
  name: string;
  colors: StudioThemeColors;
  fonts: StudioThemeFonts;
  spacing: { base: number; scale: number[] };
  masters: StudioMaster[];
  layouts: StudioLayout[];
  components: StudioComponent[];
  metadata?: Record<string, JsonValue>;
}

export interface StudioAsset {
  id: StudioId;
  kind: "image" | "logo" | "icon" | "font" | "data";
  name: string;
  source: string;
  mediaType?: string;
  width?: number;
  height?: number;
  checksum?: string;
  license?: string;
  attribution?: string;
  tags: string[];
}

export interface StudioBrandAssets {
  name?: string;
  logos: StudioId[];
  preferredColors: StudioColor[];
  forbiddenColors: StudioColor[];
  headingFont?: string;
  bodyFont?: string;
  voice?: string;
  rules: string[];
}

export interface StudioGenerationSettings {
  audience: string;
  purpose:
    | "educate"
    | "persuade"
    | "sell"
    | "recommend"
    | "facilitate"
    | "inform";
  desiredOutcome: string;
  centralTakeaway: string;
  language: string;
  tone: string;
  slideCount: number;
  contentDensity: "low" | "balanced" | "high";
  visualStyle: string;
  includeSpeakerNotes: boolean;
  imageStrategy: "placeholder" | "provided" | "ai";
  sourcePolicy: "provided-only" | "verified-web" | "model-knowledge";
  citationStyle: "speaker-notes" | "footnote" | "none";
  qaThreshold: number;
  accessibility: {
    minBodyFontSize: number;
    minContrastRatio: number;
    requireAltText: boolean;
  };
  provider?: string;
  model?: string;
  providerHost?: string;
  skills: string[];
  customInstructions?: string;
}

export interface StudioStorySection {
  id: StudioId;
  name: string;
  objective?: string;
  slideIds: StudioId[];
}

export interface StudioDocument {
  schemaVersion: "1.0";
  id: StudioId;
  title: string;
  subtitle?: string;
  author?: string;
  company?: string;
  subject?: string;
  language: string;
  createdAt: string;
  updatedAt: string;
  canvas: { width: number; height: number; unit: "inches" };
  theme: StudioTheme;
  storySections: StudioStorySection[];
  slides: StudioSlide[];
  assets: StudioAsset[];
  brand: StudioBrandAssets;
  generation: StudioGenerationSettings;
  playback: StudioPlaybackSettings;
  legacy?: {
    deck: DeckSpec;
    template?: Template;
  };
}

export type StudioTargetKind =
  | "document"
  | "theme"
  | "slide"
  | "section"
  | "block"
  | "element";

export interface StudioTarget {
  kind: StudioTargetKind;
  id?: StudioId;
}

export interface StudioOperationBase {
  id: StudioId;
  actor?: "user" | "ai" | "system";
  label?: string;
  createdAt?: string;
}

export type StudioOperation =
  | (StudioOperationBase & {
      type: "update";
      target: StudioTarget;
      path: string[];
      value: JsonValue;
    })
  | (StudioOperationBase & {
      type: "insert";
      parent: StudioTarget;
      index?: number;
      value: JsonValue;
    })
  | (StudioOperationBase & {
      type: "remove";
      target: StudioTarget;
    })
  | (StudioOperationBase & {
      type: "duplicate";
      target: StudioTarget;
      newId?: StudioId;
      index?: number;
    })
  | (StudioOperationBase & {
      type: "move";
      target: StudioTarget;
      parent: StudioTarget;
      index: number;
    })
  | (StudioOperationBase & {
      type: "reorder";
      target: StudioTarget;
      index: number;
    })
  | (StudioOperationBase & {
      type: "align";
      slideId: StudioId;
      elementIds: StudioId[];
      alignment: "left" | "center-x" | "right" | "top" | "center-y" | "bottom";
    })
  | (StudioOperationBase & {
      type: "distribute";
      slideId: StudioId;
      elementIds: StudioId[];
      axis: "horizontal" | "vertical";
      gap?: number;
    })
  | (StudioOperationBase & {
      type: "restore-document";
      snapshot: StudioDocument;
    });

export interface StudioOperationResult {
  document: StudioDocument;
  inverseOperations: StudioOperation[];
  snapshot: StudioDocument;
  appliedOperationIds: StudioId[];
}

export type StudioQaSeverity = "error" | "warning" | "info";

export interface StudioQaIssue {
  id: StudioId;
  code:
    | "OUT_OF_BOUNDS"
    | "OVERLAP_RISK"
    | "FONT_TOO_SMALL"
    | "TEXT_FRAME_TOO_SHORT"
    | "TEXT_TOO_DENSE"
    | "DATA_VISUAL_MISSING"
    | "PRODUCTION_COPY_LEAK"
    | "REPEATED_COMPOSITION"
    | "LOW_CONTRAST"
    | "MISSING_TITLE"
    | "EMPTY_ELEMENT"
    | "MISSING_ALT_TEXT"
    | "EXTERNAL_IMAGE_NOT_EMBEDDED"
    | "SAFE_AREA"
    | "CHART_DATA_MISMATCH"
    | "TABLE_TOO_DENSE"
    | "MISSING_SOURCE"
    | "BRAND_CONSTRAINT"
    | "MISSING_NOTES"
    | "INVISIBLE_LINE"
    | "ROTATED_BOUNDS_RISK"
    | "GRADIENT_EXPORT_APPROXIMATION"
    | "CHART_PREVIEW_LIMITATION"
    | "TABLE_PREVIEW_LIMITATION"
    | "ROTATION_EXPORT_LIMITATION"
    | "CHART_EXPORT_LIMITATION"
    | "TABLE_EXPORT_LIMITATION"
    | "INVALID_HYPERLINK"
    | "HYPERLINK_EXPORT_LIMITATION"
    | "MOTION_EXPORT_LIMITATION";
  severity: StudioQaSeverity;
  message: string;
  slideId: StudioId;
  elementId?: StudioId;
  details?: Record<string, JsonValue>;
}

export interface StudioQaReport {
  score: number;
  passed: boolean;
  issues: StudioQaIssue[];
  summary: { errors: number; warnings: number; info: number };
}
