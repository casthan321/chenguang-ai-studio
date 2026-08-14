import PptxGenJSImport from "pptxgenjs";
import type PptxGenJSType from "pptxgenjs";

import type {
  StudioChartElement,
  StudioDocument,
  StudioElement,
  StudioElementStyle,
  StudioFill,
  StudioFrame,
  StudioImageElement,
  StudioMetricElement,
  StudioQuoteElement,
  StudioShapeElement,
  StudioSlide,
  StudioTableCell,
  StudioTableElement,
  StudioTextElement,
  StudioTextStyle,
  StudioTimelineElement,
} from "./studio-types";
import type { GeneratePptxOptions } from "./types";
import { resolveStudioImageLayout } from "./studio-image-layout";
import {
  validatePptxPackage,
  type PptxPackageValidationReport,
} from "./pptx-package-validator";
import { resolveStudioSlideScene } from "./studio-scene";
import { resolveStudioElementTokens } from "./studio-tokens";
import { hydratePremiumMedia } from "./visual-composer";

const PPTX_MIME =
  "application/vnd.openxmlformats-officedocument.presentationml.presentation";

export class StudioPptxPackageValidationError extends Error {
  readonly code = "INVALID_PPTX_PACKAGE";
  readonly report: PptxPackageValidationReport;

  constructor(report: PptxPackageValidationReport) {
    super(`Generated PPTX package failed validation: ${report.errors.join(" ")}`);
    this.name = "StudioPptxPackageValidationError";
    this.report = report;
  }
}

type PptxConstructor = typeof PptxGenJSImport;
type PptxSlide = PptxGenJSType.Slide;

// Vite sees a normal ESM default while Node + tsx can expose a CommonJS
// bridge. Normalising once keeps browser export and CLI tests identical.
const PptxGenJS = ((PptxGenJSImport as unknown as { default?: PptxConstructor })
  .default ?? PptxGenJSImport) as PptxConstructor;

interface RenderContext {
  pptx: PptxGenJSType;
  slide: PptxSlide;
  document: StudioDocument;
  scaleX: number;
  scaleY: number;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(
    minimum,
    Math.min(maximum, Number.isFinite(value) ? value : minimum),
  );
}

function hexColor(input: string | undefined, fallback = "000000"): string {
  const normalized = (input ?? "").replace(/^#/, "").trim().toUpperCase();
  if (/^[0-9A-F]{3}$/.test(normalized)) {
    return normalized
      .split("")
      .map((character) => character + character)
      .join("");
  }
  if (/^[0-9A-F]{6}$/.test(normalized)) return normalized;
  // Studio stores CSS-compatible RRGGBBAA values; PowerPoint fill alpha is
  // represented separately, so retain the RGB channels here.
  if (/^[0-9A-F]{8}$/.test(normalized)) return normalized.slice(0, 6);
  return hexColor(fallback, "000000");
}

function safeFileName(value: string): string {
  const base = value
    .replace(/\.pptx$/i, "")
    // eslint-disable-next-line no-control-regex -- Windows forbids ASCII control characters in file names.
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return `${base || "presentation"}.pptx`;
}

function elementTransparency(elementOpacity: number, paintOpacity = 1): number {
  return Math.round(
    (1 - clamp(elementOpacity, 0, 1) * clamp(paintOpacity, 0, 1)) * 100,
  );
}

function fillColor(fill: StudioFill | undefined, fallback: string): string {
  if (fill?.type === "gradient") {
    return hexColor(fill.gradient?.stops[0]?.color ?? fill.color, fallback);
  }
  return hexColor(fill?.color, fallback);
}

function fillProps(
  fill: StudioFill | undefined,
  elementOpacity: number,
  fallback: string,
): PptxGenJSType.ShapeFillProps {
  if (!fill || fill.type === "none") {
    return { type: "none", color: hexColor(fallback), transparency: 100 };
  }
  const gradientOpacity =
    fill.type === "gradient" ? fill.gradient?.stops[0]?.opacity : undefined;
  return {
    type: "solid",
    color: fillColor(fill, fallback),
    transparency: elementTransparency(
      elementOpacity,
      gradientOpacity ?? fill.opacity ?? 1,
    ),
  };
}

function lineProps(
  style: StudioElementStyle | undefined,
  elementOpacity: number,
  fallback: string,
  arrow = false,
): PptxGenJSType.ShapeLineProps {
  const stroke = style?.stroke;
  if (!stroke || stroke.width <= 0) {
    return {
      type: "none",
      color: hexColor(fallback),
      transparency: 100,
      width: 0,
      ...(arrow ? { endArrowType: "triangle" as const } : {}),
    };
  }
  return {
    type: "solid",
    color: hexColor(stroke.color, fallback),
    transparency: elementTransparency(elementOpacity, stroke.opacity ?? 1),
    width: clamp(stroke.width, 0.1, 100),
    dashType:
      stroke.dash === "dot"
        ? "sysDot"
        : stroke.dash === "dash"
          ? "dash"
          : "solid",
    ...(arrow ? { endArrowType: "triangle" as const } : {}),
  };
}

function shadowProps(
  style: StudioElementStyle | undefined,
): PptxGenJSType.ShadowProps | undefined {
  const shadow = style?.shadow;
  if (!shadow || shadow.opacity <= 0) return undefined;
  const rawAngle = (Math.atan2(shadow.offsetY, shadow.offsetX) * 180) / Math.PI;
  const angle = (rawAngle + 360) % 360;
  return {
    type: "outer",
    color: hexColor(shadow.color, "000000"),
    opacity: clamp(shadow.opacity, 0, 1),
    blur: clamp(shadow.blur * 72, 0, 100),
    offset: clamp(Math.hypot(shadow.offsetX, shadow.offsetY) * 72, 0, 200),
    angle,
  };
}

function scaledFrame(
  frame: StudioFrame,
  context: RenderContext,
): { x: number; y: number; w: number; h: number } {
  return {
    x: frame.x * context.scaleX,
    y: frame.y * context.scaleY,
    w: Math.max(0.001, frame.width * context.scaleX),
    h: Math.max(0.001, frame.height * context.scaleY),
  };
}

function hyperlinkProps(
  element: StudioElement,
  context: RenderContext,
): PptxGenJSType.HyperlinkProps | undefined {
  const hyperlink = element.hyperlink;
  if (!hyperlink) return undefined;
  if (hyperlink.url && /^(?:https?:\/\/|mailto:)/iu.test(hyperlink.url)) {
    return { url: hyperlink.url, tooltip: hyperlink.tooltip };
  }
  if (hyperlink.slideId) {
    const index = context.document.slides.findIndex(
      (slide) => slide.id === hyperlink.slideId,
    );
    if (index >= 0) return { slide: index + 1, tooltip: hyperlink.tooltip };
  }
  return undefined;
}

function textBase(
  style: StudioTextStyle,
  opacity: number,
): Pick<
  PptxGenJSType.TextPropsOptions,
  | "align"
  | "bold"
  | "charSpacing"
  | "color"
  | "fit"
  | "fontFace"
  | "fontSize"
  | "italic"
  | "lineSpacingMultiple"
  | "paraSpaceAfter"
  | "transparency"
  | "underline"
  | "valign"
> {
  return {
    align: style.align ?? "left",
    bold: Boolean(style.bold),
    charSpacing: style.letterSpacing,
    color: hexColor(style.color, "000000"),
    fit:
      style.overflow === "clip" || style.overflow === "ellipsis"
        ? "none"
        : "shrink",
    fontFace: style.fontFamily,
    fontSize: clamp(style.fontSize, 1, 400),
    italic: Boolean(style.italic),
    lineSpacingMultiple: clamp(style.lineHeight ?? 1.16, 0.5, 5),
    paraSpaceAfter: clamp(style.paragraphSpacing ?? 0, 0, 500),
    transparency: elementTransparency(opacity),
    underline: style.underline
      ? { style: "sng", color: hexColor(style.color) }
      : undefined,
    valign: style.verticalAlign ?? "top",
  };
}

function elementTextOptions(
  element: StudioElement,
  style: StudioTextStyle,
  context: RenderContext,
): PptxGenJSType.TextPropsOptions {
  const frame = scaledFrame(element.frame, context);
  return {
    ...frame,
    ...textBase(style, element.opacity),
    objectName: element.id,
    hyperlink: hyperlinkProps(element, context),
    rotate: clamp(element.rotation, -360, 360),
    margin: 0,
    breakLine: false,
    isTextBox: true,
    fill: fillProps(
      element.style?.fill,
      element.opacity,
      context.document.theme.colors.surface,
    ),
    line: lineProps(
      element.style,
      element.opacity,
      context.document.theme.colors.text,
    ),
    shadow: shadowProps(element.style),
  };
}

function textRuns(
  element: StudioTextElement,
): string | PptxGenJSType.TextProps[] {
  if (element.runs?.some((run) => run.text.length > 0)) {
    return element.runs.map((run) => {
      const style = { ...element.textStyle, ...run.style } as StudioTextStyle;
      return {
        text: run.text,
        options: textBase(style, element.opacity),
      };
    });
  }
  if (element.textStyle.list === "none" || !element.text.includes("\n"))
    return element.text;
  const lines = element.text.split(/\r?\n/);
  return lines.map((line, index) => ({
    text: line,
    options: {
      ...textBase(element.textStyle, element.opacity),
      bullet:
        element.textStyle.list === "number"
          ? { type: "number", numberStartAt: index + 1 }
          : { type: "bullet", indent: 18 },
      breakLine: index < lines.length - 1,
    },
  }));
}

function renderText(element: StudioTextElement, context: RenderContext): void {
  context.slide.addText(
    textRuns(element),
    elementTextOptions(element, element.textStyle, context),
  );
}

function shapeName(
  pptx: PptxGenJSType,
  shape: StudioShapeElement["shape"],
): PptxGenJSType.SHAPE_NAME {
  switch (shape) {
    case "rounded-rectangle":
      return pptx.ShapeType.roundRect;
    case "ellipse":
      return pptx.ShapeType.ellipse;
    case "line":
      return pptx.ShapeType.line;
    case "arrow":
      return pptx.ShapeType.rightArrow;
    case "triangle":
      return pptx.ShapeType.triangle;
    case "hexagon":
      return pptx.ShapeType.hexagon;
    case "rectangle":
    default:
      return pptx.ShapeType.rect;
  }
}

function renderShape(
  element: StudioShapeElement,
  context: RenderContext,
): void {
  const frame = scaledFrame(element.frame, context);
  const shape = shapeName(context.pptx, element.shape);
  const isLine = element.shape === "line";
  const options: PptxGenJSType.ShapeProps = {
    ...frame,
    objectName: element.id,
    hyperlink: hyperlinkProps(element, context),
    rotate: clamp(element.rotation, -360, 360),
    fill: isLine
      ? {
          type: "none",
          color: hexColor(context.document.theme.colors.background),
          transparency: 100,
        }
      : fillProps(
          element.style?.fill,
          element.opacity,
          context.document.theme.colors.surface,
        ),
    line: lineProps(
      element.style,
      element.opacity,
      context.document.theme.colors.text,
      false,
    ),
    shadow: shadowProps(element.style),
    rectRadius: element.style?.cornerRadius
      ? clamp(
          element.style.cornerRadius /
            Math.max(
              0.001,
              Math.min(element.frame.width, element.frame.height),
            ),
          0,
          1,
        )
      : undefined,
  };
  if (element.text && element.textStyle && !isLine) {
    context.slide.addText(element.text, {
      ...options,
      ...textBase(element.textStyle, element.opacity),
      shape,
      margin: 0,
      fit:
        element.textStyle.overflow === "clip" ||
        element.textStyle.overflow === "ellipsis"
          ? "none"
          : "shrink",
    });
    return;
  }
  context.slide.addShape(shape, options);
  if (element.text && element.textStyle) {
    context.slide.addText(element.text, {
      ...frame,
      ...textBase(element.textStyle, element.opacity),
      objectName: `${element.id}-label`,
      rotate: clamp(element.rotation, -360, 360),
      margin: 0,
      fill: { type: "none", transparency: 100 },
      line: { type: "none", transparency: 100 },
    });
  }
}

function validInlineImage(source: string | undefined): string | undefined {
  if (!source || source.length > 30_000_000) return undefined;
  const normalized = source.startsWith("data:") ? source.slice(5) : source;
  const match = normalized.match(
    /^(image\/(?:png|jpeg|jpg|gif));base64,([A-Za-z0-9+/=\s]+)$/i,
  );
  if (!match) return undefined;
  const base64 = match[2].replace(/\s/g, "");
  if (!base64 || base64.length % 4 !== 0) return undefined;
  return `${match[1].toLowerCase().replace("image/jpg", "image/jpeg")};base64,${base64}`;
}

function renderImagePlaceholder(
  element: StudioImageElement,
  context: RenderContext,
): void {
  const frame = scaledFrame(element.frame, context);
  context.slide.addShape(context.pptx.ShapeType.rect, {
    ...frame,
    objectName: `${element.id}-placeholder`,
    hyperlink: hyperlinkProps(element, context),
    fill: fillProps(
      element.style?.fill,
      element.opacity,
      context.document.theme.colors.surface,
    ),
    line: {
      ...lineProps(
        element.style,
        element.opacity,
        context.document.theme.colors.muted,
      ),
      type: "solid",
      dashType: "dash",
      color: hexColor(
        element.style?.stroke?.color,
        context.document.theme.colors.muted,
      ),
      transparency: elementTransparency(element.opacity, 0.65),
      width: element.style?.stroke?.width || 1,
    },
  });
  context.slide.addText(element.altText?.trim() || "图片素材待嵌入", {
    ...frame,
    objectName: `${element.id}-placeholder-label`,
    hyperlink: hyperlinkProps(element, context),
    fontFace: context.document.theme.fonts.body,
    fontSize: 12,
    color: hexColor(context.document.theme.colors.muted),
    align: "center",
    valign: "middle",
    margin: 6,
    fit: "shrink",
    transparency: elementTransparency(element.opacity),
    fill: { type: "none", transparency: 100 },
    line: { type: "none", transparency: 100 },
  });
}

function renderImage(
  element: StudioImageElement,
  context: RenderContext,
): void {
  const asset = element.assetId
    ? context.document.assets.find(
        (candidate) => candidate.id === element.assetId,
      )
    : undefined;
  const data =
    validInlineImage(element.source) ?? validInlineImage(asset?.source);
  if (!data) {
    renderImagePlaceholder(element, context);
    return;
  }
  const target = scaledFrame(element.frame, context);
  const imageLayout = resolveStudioImageLayout(element, data, element.frame);
  const frame = {
    x: target.x + target.w * imageLayout.placement.x,
    y: target.y + target.h * imageLayout.placement.y,
    w: target.w * imageLayout.placement.width,
    h: target.h * imageLayout.placement.height,
  };
  const crop = imageLayout.crop;
  const visibleWidth = Math.max(0.02, 1 - crop.left - crop.right);
  const visibleHeight = Math.max(0.02, 1 - crop.top - crop.bottom);
  const hasCrop =
    crop.left > 0.00001 ||
    crop.top > 0.00001 ||
    crop.right > 0.00001 ||
    crop.bottom > 0.00001;
  const virtualWidth = frame.w / visibleWidth;
  const virtualHeight = frame.h / visibleHeight;
  context.slide.addImage({
    x: frame.x,
    y: frame.y,
    w: hasCrop ? virtualWidth : frame.w,
    h: hasCrop ? virtualHeight : frame.h,
    data,
    objectName: element.id,
    hyperlink: hyperlinkProps(element, context),
    altText: element.altText?.trim() || element.name,
    rotate: clamp(element.rotation, -360, 360),
    transparency: elementTransparency(element.opacity),
    sizing: hasCrop
      ? {
          type: "crop",
          x: virtualWidth * crop.left,
          y: virtualHeight * crop.top,
          w: frame.w,
          h: frame.h,
        }
      : undefined,
    shadow: shadowProps(element.style),
  });
}

function renderIcon(
  element: Extract<StudioElement, { type: "icon" }>,
  context: RenderContext,
): void {
  const frame = scaledFrame(element.frame, context);
  const content =
    element.icon.trim() && /[^A-Za-z0-9_-]/u.test(element.icon)
      ? element.icon
      : "✦";
  context.slide.addText(content, {
    ...frame,
    objectName: element.id,
    hyperlink: hyperlinkProps(element, context),
    fontFace: context.document.theme.fonts.fallback[0] || "Segoe UI Symbol",
    fontSize: Math.max(10, Math.min(frame.w, frame.h) * 48),
    color: hexColor(element.color, context.document.theme.colors.primary),
    transparency: elementTransparency(element.opacity),
    bold: true,
    align: "center",
    valign: "middle",
    margin: 0,
    fit: "shrink",
    rotate: clamp(element.rotation, -360, 360),
    fill: fillProps(
      element.style?.fill,
      element.opacity,
      context.document.theme.colors.surface,
    ),
    line: lineProps(
      element.style,
      element.opacity,
      context.document.theme.colors.text,
    ),
    shadow: shadowProps(element.style),
  });
}

function chartName(
  pptx: PptxGenJSType,
  element: StudioChartElement,
): PptxGenJSType.CHART_NAME {
  switch (element.chartType) {
    case "area":
      return pptx.ChartType.area;
    case "line":
      return pptx.ChartType.line;
    case "pie":
      return pptx.ChartType.pie;
    case "doughnut":
      return pptx.ChartType.doughnut;
    case "bar":
    case "column":
    default:
      return pptx.ChartType.bar;
  }
}

function renderChart(
  element: StudioChartElement,
  context: RenderContext,
): void {
  const categories = element.categories;
  if (!categories.length || !element.series.length) return;
  const data = element.series.map((series) => ({
    name: series.name,
    labels: categories,
    values: categories.map((_, index) => {
      const value = series.values[index];
      return Number.isFinite(value) ? value : 0;
    }),
  }));
  const radial =
    element.chartType === "pie" || element.chartType === "doughnut";
  const colors = element.series.map((series, index) =>
    series.color
      ? hexColor(series.color)
      : [
          context.document.theme.colors.primary,
          context.document.theme.colors.accent,
          context.document.theme.colors.secondary,
          context.document.theme.colors.positive,
          context.document.theme.colors.negative,
          context.document.theme.colors.muted,
        ].map((item) => hexColor(item))[index % 6],
  );
  const frame = scaledFrame(element.frame, context);
  const labelSuffix = element.valueSuffix?.replace(/"/g, '""');
  context.slide.addChart(chartName(context.pptx, element), data, {
    ...frame,
    objectName: element.id,
    altText: element.altText?.trim() || element.name,
    barDir: element.chartType === "bar" ? "bar" : "col",
    chartColors: colors,
    // PptxGenJS expects chartColorsOpacity as a percentage (0-100), while
    // Studio stores opacity as a normalized scalar (0-1). Passing `1` here
    // writes `<a:alpha val="1000"/>` (1% opacity), which makes native bars
    // effectively disappear in PowerPoint. Convert to the renderer's unit.
    chartColorsOpacity: clamp(element.opacity, 0, 1) * 100,
    showLegend: element.showLegend,
    showLabel: Boolean(element.showLabels) && radial,
    showValue: Boolean(element.showLabels),
    showPercent: Boolean(element.showLabels) && radial,
    dataLabelPosition: radial ? "bestFit" : "outEnd",
    dataLabelColor: hexColor(context.document.theme.colors.text),
    // A literal suffix must be quoted in an Office number format. Using `0%`
    // tells PowerPoint to multiply the stored value by 100, so 31 becomes
    // 3100%. The Studio model stores display values (31 + "%"), not ratios.
    dataLabelFormatCode: labelSuffix
      ? `#,##0"${labelSuffix}"`
      : "#,##0",
    catAxisLabelColor: hexColor(context.document.theme.colors.muted),
    catAxisLabelFontFace: context.document.theme.fonts.body,
    catAxisLabelFontSize: 14,
    catAxisLineShow: false,
    valAxisLabelColor: hexColor(context.document.theme.colors.muted),
    valAxisLabelFontFace: context.document.theme.fonts.body,
    valAxisLabelFontSize: 13,
    valAxisLineShow: false,
    valGridLine: {
      color: hexColor(context.document.theme.colors.muted),
      transparency: 84,
      size: 0.6,
    } as PptxGenJSType.OptsChartGridLine,
    legendColor: hexColor(context.document.theme.colors.muted),
    legendFontFace: context.document.theme.fonts.body,
    legendFontSize: 9,
    legendPos: "r",
    showTitle: false,
    showBorder: false,
    chartArea: {
      fill: {
        color: hexColor(context.document.theme.colors.background),
        transparency: 100,
      },
      border: {
        color: hexColor(context.document.theme.colors.background),
        transparency: 100,
      },
    },
    plotArea: {
      fill: {
        color: hexColor(context.document.theme.colors.background),
        transparency: 100,
      },
      border: {
        color: hexColor(context.document.theme.colors.background),
        transparency: 100,
      },
    },
  } as PptxGenJSType.IChartOpts);
}

function tableColumnWidths(
  element: StudioTableElement,
  totalWidth: number,
): number[] {
  const declaredTotal = element.columns.reduce(
    (sum, column) => sum + (column.width ?? 0),
    0,
  );
  const unspecified = element.columns.filter(
    (column) => column.width === undefined,
  ).length;
  if (declaredTotal <= 0)
    return element.columns.map(
      () => totalWidth / Math.max(1, element.columns.length),
    );
  if (!unspecified)
    return element.columns.map(
      (column) => ((column.width ?? 0) / declaredTotal) * totalWidth,
    );
  const reserved = Math.min(totalWidth * 0.8, declaredTotal);
  const remaining = Math.max(totalWidth * 0.2, totalWidth - reserved);
  return element.columns.map((column) =>
    column.width === undefined
      ? remaining / unspecified
      : (column.width / declaredTotal) * reserved,
  );
}

function tableCell(
  cell: StudioTableCell | undefined,
  element: StudioTableElement,
  context: RenderContext,
  rowIndex: number,
): PptxGenJSType.TableCell {
  const style = cell?.style;
  const stripedFill =
    element.striped && rowIndex % 2 === 1
      ? context.document.theme.colors.surface
      : context.document.theme.colors.background;
  return {
    text: cell === undefined ? "" : String(cell.value),
    options: {
      fontFace: style?.fontFamily ?? context.document.theme.fonts.body,
      fontSize: style?.fontSize ?? 12,
      color: hexColor(style?.color, context.document.theme.colors.text),
      bold: Boolean(style?.bold),
      italic: Boolean(style?.italic),
      underline: style?.underline
        ? { style: "sng", color: hexColor(style.color) }
        : undefined,
      align: style?.align ?? "left",
      valign: style?.verticalAlign ?? "middle",
      hyperlink: hyperlinkProps(element, context),
      fill: {
        color: hexColor(style?.fill, stripedFill),
        transparency: elementTransparency(
          element.opacity,
          style?.fill ? 1 : element.striped && rowIndex % 2 === 1 ? 0.72 : 1,
        ),
      },
      border: {
        type: "solid",
        color: hexColor(
          element.style?.stroke?.color,
          context.document.theme.colors.muted,
        ),
        pt: element.style?.stroke?.width ?? 0.5,
      },
      margin: 4,
    },
  };
}

function renderTable(
  element: StudioTableElement,
  context: RenderContext,
): void {
  if (!element.columns.length) return;
  const frame = scaledFrame(element.frame, context);
  const rows: PptxGenJSType.TableRow[] = [];
  if (element.headerVisible) {
    rows.push(
      element.columns.map((column) => ({
        text: column.label,
        options: {
          fontFace: context.document.theme.fonts.body,
          fontSize: 12,
          bold: true,
          color: "FFFFFF",
          fill: {
            color: hexColor(context.document.theme.colors.primary),
            transparency: elementTransparency(element.opacity),
          },
          border: {
            type: "solid",
            color: hexColor(
              element.style?.stroke?.color,
              context.document.theme.colors.primary,
            ),
            pt: element.style?.stroke?.width ?? 0.5,
          },
          valign: "middle" as const,
          hyperlink: hyperlinkProps(element, context),
          margin: 4,
        },
      })),
    );
  }
  element.rows.forEach((row, rowIndex) => {
    rows.push(
      element.columns.map((column) =>
        tableCell(row[column.key], element, context, rowIndex),
      ),
    );
  });
  const rowHeight = frame.h / Math.max(1, rows.length);
  context.slide.addTable(rows, {
    ...frame,
    objectName: element.id,
    autoPage: false,
    colW: tableColumnWidths(element, frame.w),
    rowH: rows.map(() => rowHeight),
    margin: 4,
    fontFace: context.document.theme.fonts.body,
    fontSize: 12,
    color: hexColor(context.document.theme.colors.text),
    fill: {
      color: hexColor(context.document.theme.colors.background),
      transparency: 100,
    },
    border: {
      type: "solid",
      color: hexColor(
        element.style?.stroke?.color,
        context.document.theme.colors.muted,
      ),
      pt: element.style?.stroke?.width ?? 0.5,
    },
  });
}

function renderMetric(
  element: StudioMetricElement,
  context: RenderContext,
): void {
  const frame = scaledFrame(element.frame, context);
  if (element.style?.fill || element.style?.stroke || element.style?.shadow) {
    context.slide.addShape(
      element.style.cornerRadius
        ? context.pptx.ShapeType.roundRect
        : context.pptx.ShapeType.rect,
      {
        ...frame,
        objectName: `${element.id}-background`,
        hyperlink: hyperlinkProps(element, context),
        fill: fillProps(
          element.style.fill,
          element.opacity,
          context.document.theme.colors.surface,
        ),
        line: lineProps(
          element.style,
          element.opacity,
          context.document.theme.colors.text,
        ),
        shadow: shadowProps(element.style),
      },
    );
  }
  const changeHeight = element.change ? Math.min(0.32, frame.h * 0.18) : 0;
  const valueHeight = Math.max(0.1, frame.h * 0.5);
  context.slide.addText(element.value, {
    x: frame.x,
    y: frame.y,
    w: frame.w,
    h: valueHeight,
    ...textBase(element.valueStyle, element.opacity),
    objectName: `${element.id}-value`,
    hyperlink: hyperlinkProps(element, context),
    margin: 0,
    fit: "shrink",
  });
  context.slide.addText(element.label, {
    x: frame.x,
    y: frame.y + valueHeight,
    w: frame.w,
    h: Math.max(0.1, frame.h - valueHeight - changeHeight),
    ...textBase(element.labelStyle, element.opacity),
    objectName: `${element.id}-label`,
    hyperlink: hyperlinkProps(element, context),
    margin: 0,
    fit: "shrink",
  });
  if (element.change) {
    const trendColor =
      element.trend === "up"
        ? context.document.theme.colors.positive
        : element.trend === "down"
          ? context.document.theme.colors.negative
          : context.document.theme.colors.muted;
    const marker =
      element.trend === "up" ? "↑ " : element.trend === "down" ? "↓ " : "";
    context.slide.addText(`${marker}${element.change}`, {
      x: frame.x,
      y: frame.y + frame.h - changeHeight,
      w: frame.w,
      h: changeHeight,
      objectName: `${element.id}-change`,
      hyperlink: hyperlinkProps(element, context),
      fontFace: context.document.theme.fonts.body,
      fontSize: 10,
      bold: true,
      color: hexColor(trendColor),
      transparency: elementTransparency(element.opacity),
      margin: 0,
      fit: "shrink",
    });
  }
}

function renderQuote(
  element: StudioQuoteElement,
  context: RenderContext,
): void {
  const frame = scaledFrame(element.frame, context);
  if (element.style?.fill || element.style?.stroke || element.style?.shadow) {
    context.slide.addShape(
      element.style.cornerRadius
        ? context.pptx.ShapeType.roundRect
        : context.pptx.ShapeType.rect,
      {
        ...frame,
        objectName: `${element.id}-background`,
        hyperlink: hyperlinkProps(element, context),
        fill: fillProps(
          element.style.fill,
          element.opacity,
          context.document.theme.colors.surface,
        ),
        line: lineProps(
          element.style,
          element.opacity,
          context.document.theme.colors.text,
        ),
        shadow: shadowProps(element.style),
      },
    );
  }
  const attributionHeight = element.attribution
    ? Math.min(0.45, frame.h * 0.2)
    : 0;
  const quoteInset = Math.min(0.42, frame.w * 0.08);
  context.slide.addText("“", {
    x: frame.x,
    y: frame.y,
    w: quoteInset,
    h: Math.min(frame.h, 0.7),
    objectName: `${element.id}-mark`,
    fontFace: "Georgia",
    fontSize: 44,
    color: hexColor(context.document.theme.colors.primary),
    transparency: elementTransparency(element.opacity, 0.4),
    margin: 0,
  });
  context.slide.addText(element.quote, {
    x: frame.x + quoteInset,
    y: frame.y,
    w: Math.max(0.05, frame.w - quoteInset),
    h: Math.max(0.1, frame.h - attributionHeight),
    ...textBase(element.quoteStyle, element.opacity),
    objectName: `${element.id}-quote`,
    hyperlink: hyperlinkProps(element, context),
    margin: 0,
    fit: "shrink",
  });
  if (element.attribution) {
    const style = element.attributionStyle ?? {
      fontFamily: context.document.theme.fonts.body,
      fontSize: 13,
      color: context.document.theme.colors.muted,
      align: "right" as const,
      verticalAlign: "bottom" as const,
    };
    context.slide.addText(`— ${element.attribution}`, {
      x: frame.x + quoteInset,
      y: frame.y + frame.h - attributionHeight,
      w: Math.max(0.05, frame.w - quoteInset),
      h: attributionHeight,
      ...textBase(style, element.opacity),
      objectName: `${element.id}-attribution`,
      hyperlink: hyperlinkProps(element, context),
      align: style.align ?? "right",
      valign: style.verticalAlign ?? "bottom",
      margin: 0,
      fit: "shrink",
    });
  }
}

function timelineColor(
  status: StudioTimelineElement["items"][number]["status"],
  document: StudioDocument,
): string {
  if (status === "past") return hexColor(document.theme.colors.secondary);
  if (status === "current") return hexColor(document.theme.colors.primary);
  return hexColor(document.theme.colors.muted);
}

function renderHorizontalTimeline(
  element: StudioTimelineElement,
  context: RenderContext,
): void {
  const frame = scaledFrame(element.frame, context);
  const itemCount = Math.max(1, element.items.length);
  const inset = Math.min(0.35, frame.w * 0.05);
  const usableWidth = Math.max(0.1, frame.w - inset * 2);
  const slotWidth = usableWidth / itemCount;
  const baselineY = frame.y + frame.h * 0.32;
  context.slide.addShape(context.pptx.ShapeType.line, {
    x: frame.x + inset + slotWidth / 2,
    y: baselineY,
    w: Math.max(0.1, usableWidth - slotWidth),
    h: 0,
    objectName: `${element.id}-rule`,
    line: {
      color: hexColor(context.document.theme.colors.muted),
      transparency: elementTransparency(element.opacity, 0.42),
      width: 1.8,
    },
  });
  element.items.forEach((item, index) => {
    const centerX = frame.x + inset + slotWidth * (index + 0.5);
    const textX = frame.x + inset + slotWidth * index + Math.min(0.1, slotWidth * 0.05);
    const textWidth = Math.max(0.1, slotWidth - Math.min(0.2, slotWidth * 0.1));
    const markerSize = Math.min(0.22, Math.max(0.14, frame.h * 0.1));
    const itemColor = timelineColor(item.status, context.document);
    const upperY = frame.y;
    const upperH = Math.max(0.1, baselineY - frame.y - markerSize * 0.85);
    const lowerY = baselineY + markerSize * 0.85;
    const lowerH = Math.max(0.1, frame.y + frame.h - lowerY);
    context.slide.addShape(context.pptx.ShapeType.ellipse, {
      x: centerX - markerSize / 2,
      y: baselineY - markerSize / 2,
      w: markerSize,
      h: markerSize,
      objectName: `${element.id}-${item.id}-marker`,
      hyperlink: hyperlinkProps(element, context),
      fill: {
        color: itemColor,
        transparency: elementTransparency(element.opacity),
      },
      line: {
        color: "FFFFFF",
        transparency: elementTransparency(element.opacity),
        width: 1.4,
      },
    });
    context.slide.addText(item.date || item.label, {
      x: textX,
      y: upperY,
      w: textWidth,
      h: upperH,
      objectName: `${element.id}-${item.id}-date`,
      hyperlink: hyperlinkProps(element, context),
      fontFace: context.document.theme.fonts.heading,
      fontSize: 20,
      bold: item.status === "current",
      color: hexColor(context.document.theme.colors.text),
      transparency: elementTransparency(element.opacity),
      align: "center",
      valign: "bottom",
      margin: 0,
      fit: "shrink",
    });
    const detail = [item.date ? item.label : "", item.description ?? ""]
      .filter(Boolean)
      .join("\n");
    if (detail) {
      context.slide.addText(detail, {
        x: textX,
        y: lowerY,
        w: textWidth,
        h: lowerH,
        objectName: `${element.id}-${item.id}-detail`,
        hyperlink: hyperlinkProps(element, context),
        fontFace: context.document.theme.fonts.body,
        fontSize: 20,
        color: hexColor(context.document.theme.colors.text),
        transparency: elementTransparency(element.opacity),
        align: "center",
        valign: "top",
        margin: 0,
        fit: "shrink",
      });
    }
  });
}

function renderVerticalTimeline(
  element: StudioTimelineElement,
  context: RenderContext,
): void {
  const frame = scaledFrame(element.frame, context);
  const itemFontSize = frame.w < 3.6 ? 16 : 18;
  const itemCount = Math.max(1, element.items.length);
  const inset = Math.min(0.28, frame.h * 0.06);
  const ruleX = frame.x + Math.min(0.24, frame.w * 0.1);
  const usableHeight = Math.max(0.1, frame.h - inset * 2);
  context.slide.addShape(context.pptx.ShapeType.line, {
    x: ruleX,
    y: frame.y + inset,
    w: 0,
    h: usableHeight,
    objectName: `${element.id}-rule`,
    line: {
      color: hexColor(context.document.theme.colors.muted),
      transparency: elementTransparency(element.opacity, 0.42),
      width: 1.2,
    },
  });
  element.items.forEach((item, index) => {
    const centerY =
      frame.y +
      inset +
      (itemCount === 1
        ? usableHeight / 2
        : (usableHeight * index) / (itemCount - 1));
    const slotHeight = usableHeight / itemCount;
    const markerSize = Math.min(0.14, Math.max(0.07, frame.w * 0.035));
    const itemColor = timelineColor(item.status, context.document);
    context.slide.addShape(context.pptx.ShapeType.ellipse, {
      x: ruleX - markerSize / 2,
      y: centerY - markerSize / 2,
      w: markerSize,
      h: markerSize,
      objectName: `${element.id}-${item.id}-marker`,
      hyperlink: hyperlinkProps(element, context),
      fill: {
        color: itemColor,
        transparency: elementTransparency(element.opacity),
      },
      line: {
        color: "FFFFFF",
        transparency: elementTransparency(element.opacity),
        width: 1.4,
      },
    });
    const textY = clamp(
      centerY - slotHeight * 0.42,
      frame.y,
      frame.y + frame.h - slotHeight * 0.84,
    );
    const contentX = ruleX + markerSize;
    const contentWidth = Math.max(0.1, frame.x + frame.w - contentX);
    const dateWidth = item.date
      ? Math.min(0.42, Math.max(0.3, contentWidth * 0.13))
      : 0;
    if (item.date) {
      context.slide.addText(item.date, {
        x: contentX,
        y: textY,
        w: dateWidth,
        h: slotHeight * 0.84,
        objectName: `${element.id}-${item.id}-date`,
        hyperlink: hyperlinkProps(element, context),
        fontFace: context.document.theme.fonts.heading,
        fontSize: 14,
        bold: true,
        color: itemColor,
        transparency: elementTransparency(element.opacity),
        valign: "middle",
        margin: 0,
        fit: "shrink",
      });
    }
    const labelX = contentX + (item.date ? dateWidth + 0.08 : 0);
    context.slide.addText(
      [item.label, item.description].filter(Boolean).join("  ·  "),
      {
        x: labelX,
        y: textY,
        w: Math.max(0.1, frame.x + frame.w - labelX),
        h: slotHeight * 0.84,
        objectName: `${element.id}-${item.id}-detail`,
        hyperlink: hyperlinkProps(element, context),
        fontFace: context.document.theme.fonts.body,
        fontSize: itemFontSize,
        bold: item.status === "current",
        color: hexColor(context.document.theme.colors.text),
        transparency: elementTransparency(element.opacity),
        valign: "middle",
        margin: 0,
        fit: "shrink",
      },
    );
  });
}

function renderTimeline(
  element: StudioTimelineElement,
  context: RenderContext,
): void {
  if (!element.items.length) return;
  if (element.direction === "vertical")
    renderVerticalTimeline(element, context);
  else renderHorizontalTimeline(element, context);
}

function renderElement(element: StudioElement, context: RenderContext): void {
  element = resolveStudioElementTokens(element, context.document.theme);
  if (!element.visible) return;
  switch (element.type) {
    case "text":
      renderText(element, context);
      break;
    case "shape":
      renderShape(element, context);
      break;
    case "image":
      renderImage(element, context);
      break;
    case "icon":
      renderIcon(element, context);
      break;
    case "chart":
      renderChart(element, context);
      break;
    case "table":
      renderTable(element, context);
      break;
    case "timeline":
      renderTimeline(element, context);
      break;
    case "metric":
      renderMetric(element, context);
      break;
    case "quote":
      renderQuote(element, context);
      break;
  }
}

function renderSlide(
  pptx: PptxGenJSType,
  outputSlide: PptxSlide,
  document: StudioDocument,
  sourceSlide: StudioSlide,
  options: GeneratePptxOptions,
): void {
  const scene = resolveStudioSlideScene(document, sourceSlide);
  const background = scene.background;
  outputSlide.background = {
    color:
      background?.type === "none"
        ? hexColor(document.theme.colors.background)
        : fillColor(background, document.theme.colors.background),
    transparency:
      background?.type === "none"
        ? 100
        : elementTransparency(
            1,
            background?.opacity ?? background?.gradient?.stops[0]?.opacity ?? 1,
          ),
  };
  outputSlide.hidden = sourceSlide.hidden;
  const context: RenderContext = {
    pptx,
    slide: outputSlide,
    document,
    scaleX: 1,
    scaleY: 1,
  };
  scene.elements.forEach(({ element }) => renderElement(element, context));
  if (options.includeSpeakerNotes !== false) {
    outputSlide.addNotes(sourceSlide.notes.trim() || "暂无演讲备注。");
  }
}

/** Build an editable PowerPoint at the document's declared page size. */
export function buildStudioPresentation(
  document: StudioDocument,
  options: GeneratePptxOptions = {},
): PptxGenJSType {
  if (!document || !Array.isArray(document.slides)) {
    throw new Error("Studio 文档无效，无法导出 PowerPoint。");
  }
  const pptx = new PptxGenJS();
  const outputWidth = clamp(document.canvas.width, 1, 100);
  const outputHeight = clamp(document.canvas.height, 1, 100);
  pptx.defineLayout({
    name: "CHENGUANG_STUDIO_DOCUMENT",
    width: outputWidth,
    height: outputHeight,
  });
  pptx.layout = "CHENGUANG_STUDIO_DOCUMENT";
  pptx.author = options.author ?? document.author ?? "呈光 AI";
  pptx.company = document.company ?? "";
  pptx.subject = document.subject ?? document.subtitle ?? "";
  pptx.title = document.title;
  pptx.theme = {
    headFontFace: document.theme.fonts.heading,
    bodyFontFace: document.theme.fonts.body,
    lang: document.language || "zh-CN",
  } as PptxGenJSType.ThemeProps;
  document.slides.forEach((sourceSlide) => {
    renderSlide(pptx, pptx.addSlide(), document, sourceSlide, options);
  });
  return pptx;
}

/** Return an editable OOXML package without triggering a browser download. */
export async function exportStudioPptxBlob(
  document: StudioDocument,
  options: GeneratePptxOptions = {},
): Promise<Blob> {
  const exportDocument = await hydratePremiumMedia(document);
  const output = await buildStudioPresentation(exportDocument, options).write({
    outputType: "blob",
    compression: true,
  });
  let blob: Blob | undefined;
  if (output instanceof Blob) blob = output;
  else if (output instanceof ArrayBuffer)
    blob = new Blob([output], { type: PPTX_MIME });
  else if (output instanceof Uint8Array) {
    const bytes = new Uint8Array(output.byteLength);
    bytes.set(output);
    blob = new Blob([bytes], { type: PPTX_MIME });
  }
  if (!blob) throw new Error("PptxGenJS 返回了无法识别的输出格式。");
  const report = await validatePptxPackage(blob, {
    allowExternalHyperlinks: true,
    allowSafeChartWorkbooks: true,
    expectations: {
      slideCount: exportDocument.slides.length,
      notesCount:
        options.includeSpeakerNotes === false ? undefined : exportDocument.slides.length,
      hiddenSlideCount: exportDocument.slides.filter((slide) => slide.hidden).length,
      widthInches: exportDocument.canvas.width,
      heightInches: exportDocument.canvas.height,
    },
  });
  if (!report.valid) throw new StudioPptxPackageValidationError(report);
  return blob;
}

/** Download in a browser, or write to disk when invoked in Node. */
export async function generateStudioPptx(
  document: StudioDocument,
  options: GeneratePptxOptions = {},
): Promise<void> {
  if (!document.title.trim()) throw new Error("演示文稿标题不能为空。");
  const exportDocument = await hydratePremiumMedia(document);
  const pptx = buildStudioPresentation(exportDocument, options);
  const fileName = safeFileName(options.fileName ?? exportDocument.title);
  if (
    typeof window !== "undefined" &&
    typeof globalThis.document !== "undefined"
  ) {
    const blob = await exportStudioPptxBlob(exportDocument, options);
    const url = URL.createObjectURL(blob);
    const anchor = globalThis.document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    anchor.style.display = "none";
    globalThis.document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    return;
  }
  await exportStudioPptxBlob(exportDocument, options);
  await pptx.writeFile({ fileName, compression: true });
}
