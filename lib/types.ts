/**
 * Serializable presentation model shared by the editor, AI adapters and the
 * browser-side PPTX renderer.  The model intentionally contains no PptxGenJS
 * types so it can also be used by a Worker or stored as JSON.
 */

import type { StudioBrandAssets, StudioTheme } from "./studio-types";

export type HexColor = string;

export type TemplateStyle =
  | "aurora"
  | "midnight"
  | "editorial"
  | "blueprint"
  | "custom";

export interface TemplatePalette {
  /** Main brand colour (six-character RGB, with or without a leading #). */
  primary: HexColor;
  secondary: HexColor;
  accent: HexColor;
  background: HexColor;
  surface: HexColor;
  text: HexColor;
  muted: HexColor;
  /** Optional semantic colours used by metric slides. */
  positive?: HexColor;
  negative?: HexColor;
}

export interface TemplateTypography {
  headingFont: string;
  bodyFont: string;
  monoFont?: string;
}

export interface TemplatePageSize {
  /** Width and height are expressed in inches. */
  width: number;
  height: number;
  unit: "inches";
}

export interface TemplateSource {
  kind: "built-in" | "uploaded" | "github" | "personal";
  fileName?: string;
  repository?: string;
  importedAt?: string;
  originalSlideCount?: number;
}

export type ImportedPptxElementType =
  | "text"
  | "shape"
  | "image"
  | "icon"
  | "chart"
  | "table"
  | "timeline"
  | "metric"
  | "quote";

export interface ImportedPptxLayoutRegion {
  id: string;
  name: string;
  role: "title" | "body" | "media" | "data" | "footer" | "custom";
  /** Geometry is normalized to inches on the imported page size. */
  frame: { x: number; y: number; width: number; height: number };
  accepts: ImportedPptxElementType[];
  /** PPTX inference always writes a boolean; native Studio layouts may omit it. */
  required?: boolean;
  /** Original OOXML placeholder type, retained only as inert metadata. */
  placeholderType?: string;
  /** Whether the geometry came directly from OOXML or a semantic fallback. */
  geometrySource?: "observed" | "inferred";
}

export interface ImportedPptxPreviewPrimitive {
  id: string;
  source: "master" | "layout";
  kind: "shape" | "text" | "placeholder" | "media" | "data";
  name: string;
  frame: { x: number; y: number; width: number; height: number };
  fill?: HexColor;
  stroke?: HexColor;
  text?: string;
  placeholderType?: string;
  presetGeometry?: string;
  /** True when unsupported rendering was reduced to a bounded structural box. */
  structuralOnly?: boolean;
  unsupportedReason?: string;
}

export interface ImportedPptxMasterSummary {
  id: string;
  name: string;
  sourceEntry: string;
  background?: HexColor;
  layoutIds: string[];
  previewPrimitives: ImportedPptxPreviewPrimitive[];
}

export interface ImportedPptxLayoutSummary {
  id: string;
  name: string;
  category: string;
  sourceEntry?: string;
  masterId?: string;
  regions: ImportedPptxLayoutRegion[];
  previewPrimitives?: ImportedPptxPreviewPrimitive[];
  minElements?: number;
  maxElements?: number;
}

export interface ImportedPptxExtractionEvidence {
  level: "observed" | "inferred" | "unsupported";
  category:
    | "package"
    | "page"
    | "theme"
    | "font"
    | "master"
    | "layout"
    | "placeholder"
    | "visual"
    | "behavior";
  summary: string;
  detail?: string;
}

/**
 * Optional lossless Studio payload. `layouts` is intentionally also available
 * without a full Studio theme so a safely inferred PPTX can become editable
 * without pretending that its native masters, media or animations were copied.
 */
export interface TemplateStudioDesignSystem {
  source?: "native" | "pptx-inferred";
  inferenceVersion?: string;
  theme?: StudioTheme;
  brand?: StudioBrandAssets;
  layouts?: ImportedPptxLayoutSummary[];
  /** Inert OOXML-derived inventory used by the extraction workbench. */
  importedMasters?: ImportedPptxMasterSummary[];
  extractionEvidence?: ImportedPptxExtractionEvidence[];
}

export interface Template {
  id: string;
  name: string;
  description: string;
  category: string;
  style: TemplateStyle;
  /** Compact alias consumed by template pickers and public repository JSON. */
  colors: {
    background: HexColor;
    text: HexColor;
    primary: HexColor;
    accent: HexColor;
  };
  palette: TemplatePalette;
  typography: TemplateTypography;
  /**
   * Imported size is retained and used as the editable canvas for documents
   * created from this template.
   */
  pageSize?: TemplatePageSize;
  source: TemplateSource;
  author: string;
  tags: string[];
  preview?: {
    background: HexColor;
    foreground: HexColor;
    accent: HexColor;
  };
  studioDesignSystem?: TemplateStudioDesignSystem;
}

export interface DeckMetric {
  label: string;
  value: string;
  /** e.g. "+18%" or "vs. Q2" */
  change?: string;
  trend?: "up" | "down" | "neutral";
}

export interface DeckChartSeries {
  name: string;
  values: number[];
}

export interface DeckChart {
  type?: "bar" | "column" | "line" | "pie" | "doughnut";
  categories: string[];
  series: DeckChartSeries[];
  valueSuffix?: string;
  showLegend?: boolean;
}

export interface DeckColumn {
  title: string;
  body?: string;
  bullets?: string[];
}

export interface DeckSlide {
  id: string;
  type:
    | "cover"
    | "section"
    | "content"
    | "data"
    | "quote"
    | "closing"
    | "metrics"
    | "end";
  title: string;
  subtitle?: string;
  /** Main list used by the editor and the AI response schema. */
  content?: string[];
  /** Speaker notes remain editable in PowerPoint. */
  notes?: string;
  visualHint?: string;
  /** Single hero metric used by compact AI responses. */
  metric?: DeckMetric;
  /** Optional rich metric collection. */
  metrics?: DeckMetric[];
  chart?: DeckChart;
  insight?: string;
  body?: string;
  bullets?: string[];
  columns?: DeckColumn[];
  quote?: string;
  quoteAttribution?: string;
  eyebrow?: string;
  author?: string;
  date?: string;
  callToAction?: string;
  contact?: string;
}

export type CoverSlide = DeckSlide & { type: "cover" };
export type ContentSlide = DeckSlide & {
  type: "section" | "content" | "quote";
};
export type DataSlide = DeckSlide & { type: "data" | "metrics" };
export type EndSlide = DeckSlide & { type: "end" | "closing" };

export interface DeckSpec {
  title: string;
  subtitle?: string;
  author?: string;
  company?: string;
  subject?: string;
  /** Preferred output name. The renderer sanitises it and adds .pptx. */
  fileName?: string;
  language?: string;
  slides: DeckSlide[];
}

export type PptxImportWarningCode =
  | "NO_THEME"
  | "MISSING_COLORS"
  | "MISSING_FONTS"
  | "NON_WIDESCREEN"
  | "EXTERNAL_LINKS_IGNORED"
  | "LAYOUTS_STRUCTURALLY_INFERRED"
  | "MEDIA_ANIMATIONS_IGNORED"
  | "LAYOUTS_NOT_COPIED";

export interface PptxImportWarning {
  code: PptxImportWarningCode;
  message: string;
}

export interface ImportedPptxMetadata {
  fileName: string;
  slideCount: number;
  pageSize: TemplatePageSize;
  aspectRatio: number;
  themeName?: string;
  themeColors: Record<string, HexColor>;
  headingFont?: string;
  bodyFont?: string;
  masters: ImportedPptxMasterSummary[];
  inferredLayouts: ImportedPptxLayoutSummary[];
  extractionEvidence: ImportedPptxExtractionEvidence[];
}

export interface ImportedTemplateResult {
  template: Template;
  metadata: ImportedPptxMetadata;
  /** Human-readable warnings for direct display in the UI. */
  warnings: string[];
  /** Machine-readable equivalents for analytics or advanced UI. */
  warningDetails: PptxImportWarning[];
}

export interface GeneratePptxOptions {
  fileName?: string;
  /** Override the default document creator metadata. */
  author?: string;
  /** Include speaker notes in the exported package. Defaults to true. */
  includeSpeakerNotes?: boolean;
}
