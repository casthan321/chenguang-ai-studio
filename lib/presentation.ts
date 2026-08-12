import PptxGenJSImport from "pptxgenjs";
import type PptxGenJSType from "pptxgenjs";
import type { DeckChart, DeckMetric, DeckSlide, DeckSpec, GeneratePptxOptions, Template } from "./types";

const WIDTH = 13.333;
const HEIGHT = 7.5;
const MARGIN_X = 0.76;


type PptxSlide = PptxGenJSType.Slide;
type PptxConstructor = typeof PptxGenJSImport;

// Vite consumes PptxGenJS as a normal ESM default export, while Node + tsx can
// expose the CommonJS bridge as `{ default: PptxGenJS }`. Normalising once here
// keeps the exact same browser API and makes CLI/smoke generation deterministic.
const PptxGenJS = (
  (PptxGenJSImport as unknown as { default?: PptxConstructor }).default ?? PptxGenJSImport
) as PptxConstructor;

function color(input: string | undefined, fallback = "000000"): string {
  const normalized = (input ?? "").replace(/^#/, "").trim().toUpperCase();
  return /^[0-9A-F]{6}$/.test(normalized) ? normalized : fallback;
}

function palette(template: Template) {
  return {
    primary: color(template.palette?.primary ?? template.colors.primary, "5B5CF0"),
    secondary: color(template.palette?.secondary, "23C9B8"),
    accent: color(template.palette?.accent ?? template.colors.accent, "FF8A65"),
    background: color(template.palette?.background ?? template.colors.background, "F7F8FF"),
    surface: color(template.palette?.surface, "FFFFFF"),
    text: color(template.palette?.text ?? template.colors.text, "15182B"),
    muted: color(template.palette?.muted, "6C728B"),
    positive: color(template.palette?.positive, "0E9F6E"),
    negative: color(template.palette?.negative, "D14343"),
  };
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

function compactText(value: string | undefined, maxLength: number): string {
  const result = (value ?? "").trim();
  return result.length <= maxLength ? result : `${result.slice(0, maxLength - 1).trimEnd()}…`;
}

function notesFor(slide: RenderableSlide): string {
  const notes = slide.notes?.trim();
  return notes || "由 SlideCraft 生成。请在演示前补充讲述要点。";
}

type RenderableSlide = Omit<DeckSlide, "type"> & {
  type: DeckSlide["type"] | "section" | "quote";
};

function contentOf(slide: RenderableSlide): string[] {
  return slide.bullets?.length ? slide.bullets : slide.content ?? [];
}

function addNotes(slide: PptxSlide, spec: RenderableSlide): void {
  slide.addNotes(notesFor(spec));
}

function addBase(
  pptx: PptxGenJSType,
  slide: PptxSlide,
  template: Template,
  slideNumber: number,
): void {
  const p = palette(template);
  slide.background = { color: p.background };

  if (template.style === "midnight") {
    slide.addShape(pptx.ShapeType.arc, {
      x: 10.55,
      y: -1.75,
      w: 4.2,
      h: 4.2,
      rotate: 35,
      adjustPoint: 0.17,
      fill: { color: p.secondary, transparency: 82 },
      line: { color: p.secondary, transparency: 100 },
    } as PptxGenJSType.ShapeProps);
    slide.addShape(pptx.ShapeType.line, {
      x: 0,
      y: 7.18,
      w: WIDTH,
      h: 0,
      line: { color: p.primary, transparency: 70, width: 1 },
    });
  } else if (template.style === "editorial") {
    slide.addShape(pptx.ShapeType.line, {
      x: MARGIN_X,
      y: 0.42,
      w: WIDTH - MARGIN_X * 2,
      h: 0,
      line: { color: p.text, transparency: 72, width: 0.8 },
    });
  } else if (template.style === "blueprint") {
    for (let x = 0.32; x < WIDTH; x += 0.48) {
      slide.addShape(pptx.ShapeType.line, {
        x,
        y: 0,
        w: 0,
        h: HEIGHT,
        line: { color: p.primary, transparency: 92, width: 0.35 },
      });
    }
    for (let y = 0.3; y < HEIGHT; y += 0.48) {
      slide.addShape(pptx.ShapeType.line, {
        x: 0,
        y,
        w: WIDTH,
        h: 0,
        line: { color: p.primary, transparency: 92, width: 0.35 },
      });
    }
    slide.addShape(pptx.ShapeType.line, {
      x: 0.38,
      y: 0,
      w: 0,
      h: HEIGHT,
      line: { color: p.accent, transparency: 12, width: 3 },
    });
  } else {
    slide.addShape(pptx.ShapeType.ellipse, {
      x: 10.65,
      y: -1.35,
      w: 4.1,
      h: 4.1,
      fill: { color: p.secondary, transparency: 80 },
      line: { color: p.secondary, transparency: 100 },
    });
    slide.addShape(pptx.ShapeType.ellipse, {
      x: 11.75,
      y: -0.45,
      w: 2.7,
      h: 2.7,
      fill: { color: p.accent, transparency: 82 },
      line: { color: p.accent, transparency: 100 },
    });
  }

  slide.addText(String(slideNumber).padStart(2, "0"), {
    x: 11.94,
    y: 6.94,
    w: 0.62,
    h: 0.22,
    fontFace: template.typography.monoFont ?? template.typography.bodyFont,
    fontSize: 8.5,
    color: p.muted,
    align: "right",
    margin: 0,
    charSpacing: 1.4,
  });
}

function addSectionTitle(slide: PptxSlide, template: Template, title: string, subtitle?: string): void {
  const p = palette(template);
  slide.addText(compactText(title, 80), {
    x: MARGIN_X,
    y: 0.62,
    w: 10.65,
    h: 0.68,
    fontFace: template.typography.headingFont,
    fontSize: 27,
    bold: true,
    color: p.text,
    margin: 0,
    breakLine: false,
    fit: "shrink",
  });
  slide.addShape("line", {
    x: MARGIN_X,
    y: 1.47,
    w: 0.74,
    h: 0,
    line: { color: p.primary, width: 4 },
  });
  if (subtitle) {
    slide.addText(compactText(subtitle, 130), {
      x: 1.72,
      y: 1.31,
      w: 9.7,
      h: 0.31,
      fontFace: template.typography.bodyFont,
      fontSize: 10.5,
      color: p.muted,
      margin: 0,
      fit: "shrink",
    });
  }
}

function renderCover(
  pptx: PptxGenJSType,
  slide: PptxSlide,
  deck: DeckSpec,
  spec: RenderableSlide,
  template: Template,
): void {
  const p = palette(template);
  if (template.style === "midnight") {
    slide.addShape(pptx.ShapeType.rect, {
      x: 8.45,
      y: 0,
      w: 4.883,
      h: HEIGHT,
      fill: { color: p.surface },
      line: { color: p.surface, transparency: 100 },
    });
    slide.addShape(pptx.ShapeType.line, {
      x: 9.22,
      y: 1.2,
      w: 2.78,
      h: 5.08,
      line: { color: p.accent, transparency: 18, width: 1.4, beginArrowType: "none" },
      rotate: 28,
    });
  } else if (template.style === "editorial") {
    slide.addShape(pptx.ShapeType.rect, {
      x: 9.7,
      y: 0,
      w: 3.633,
      h: HEIGHT,
      fill: { color: p.primary },
      line: { color: p.primary, transparency: 100 },
    });
    slide.addText("01", {
      x: 10.25,
      y: 5.62,
      w: 2.1,
      h: 1,
      fontFace: template.typography.headingFont,
      fontSize: 50,
      color: p.background,
      transparency: 40,
      margin: 0,
    });
  } else if (template.style === "blueprint") {
    slide.addShape(pptx.ShapeType.rect, {
      x: 8.95,
      y: 0.82,
      w: 3.38,
      h: 5.74,
      fill: { color: p.primary },
      line: { color: p.primary, width: 1.2 },
    });
    slide.addShape(pptx.ShapeType.line, {
      x: 9.45,
      y: 1.42,
      w: 2.38,
      h: 4.54,
      line: { color: p.accent, transparency: 25, width: 1, dash: "dash" },
    } as PptxGenJSType.ShapeProps);
  } else {
    slide.addShape(pptx.ShapeType.arc, {
      x: 8.55,
      y: -0.52,
      w: 5.8,
      h: 5.8,
      adjustPoint: 0.22,
      rotate: 28,
      fill: { color: p.primary, transparency: 8 },
      line: { color: p.primary, transparency: 100 },
    } as PptxGenJSType.ShapeProps);
  }

  if (spec.eyebrow) {
    slide.addText(compactText(spec.eyebrow.toUpperCase(), 80), {
      x: MARGIN_X,
      y: 1.08,
      w: 7.4,
      h: 0.32,
      fontFace: template.typography.bodyFont,
      fontSize: 11,
      bold: true,
      charSpacing: 2.5,
      color: p.primary,
      margin: 0,
    });
  }
  slide.addText(compactText(spec.title || deck.title, 100), {
    x: MARGIN_X,
    y: 1.62,
    w: template.style === "editorial" ? 8.25 : 7.55,
    h: 2.25,
    fontFace: template.typography.headingFont,
    fontSize: template.style === "editorial" ? 40 : 38,
    bold: template.style !== "editorial",
    color: p.text,
    margin: 0,
    breakLine: false,
    fit: "shrink",
    valign: "middle",
  });
  const subtitle = spec.subtitle ?? deck.subtitle;
  if (subtitle) {
    slide.addText(compactText(subtitle, 180), {
      x: MARGIN_X,
      y: 4.04,
      w: 6.9,
      h: 0.78,
      fontFace: template.typography.bodyFont,
      fontSize: 17,
      color: p.muted,
      margin: 0,
      fit: "shrink",
      breakLine: false,
    });
  }
  const byline = [spec.author ?? deck.author, spec.date].filter(Boolean).join("  ·  ");
  if (byline) {
    slide.addText(byline, {
      x: MARGIN_X,
      y: 6.28,
      w: 7.6,
      h: 0.3,
      fontFace: template.typography.bodyFont,
      fontSize: 10.5,
      color: p.muted,
      margin: 0,
      fit: "shrink",
    });
  }
}

function bulletRuns(items: string[], template: Template): PptxGenJSType.TextProps[] {
  const p = palette(template);
  return items.slice(0, 7).map((item) => ({
    text: compactText(item, 180),
    options: {
      bullet: { indent: 20 },
      breakLine: true,
      color: p.text,
      fontFace: template.typography.bodyFont,
      fontSize: 18,
      paraSpaceAfterPt: 12,
    },
  }));
}

function renderContent(
  pptx: PptxGenJSType,
  slide: PptxSlide,
  spec: RenderableSlide,
  template: Template,
): void {
  const p = palette(template);
  addSectionTitle(slide, template, spec.title, spec.subtitle);

  if (spec.columns?.length) {
    const columns = spec.columns.slice(0, 3);
    const gap = 0.35;
    const columnWidth = (WIDTH - MARGIN_X * 2 - gap * (columns.length - 1)) / columns.length;
    columns.forEach((column, index) => {
      const x = MARGIN_X + index * (columnWidth + gap);
      const top = template.style === "editorial" && index % 2 === 1 ? 2.12 : 1.87;
      slide.addText(`${String(index + 1).padStart(2, "0")}  ${compactText(column.title, 50)}`, {
        x,
        y: top,
        w: columnWidth,
        h: 0.6,
        fontFace: template.typography.headingFont,
        fontSize: 19,
        bold: true,
        color: index === 0 ? p.primary : p.text,
        margin: 0,
        fit: "shrink",
      });
      slide.addShape(pptx.ShapeType.line, {
        x,
        y: top + 0.72,
        w: columnWidth,
        h: 0,
        line: { color: index === 0 ? p.primary : p.muted, transparency: 48, width: 1 },
      });
      const text = column.bullets?.length
        ? bulletRuns(column.bullets, template)
        : compactText(column.body, 420);
      slide.addText(text, {
        x,
        y: top + 0.95,
        w: columnWidth,
        h: 3.7,
        fontFace: template.typography.bodyFont,
        fontSize: 16,
        color: p.text,
        margin: 0,
        breakLine: false,
        valign: "top",
        fit: "shrink",
        lineSpacingMultiple: 1.08,
      });
    });
    return;
  }

  const quoteText = spec.quote ?? (spec.type === "quote" ? spec.content?.[0] : undefined);
  if (quoteText) {
    slide.addText("“", {
      x: MARGIN_X,
      y: 1.63,
      w: 0.8,
      h: 0.8,
      fontFace: template.typography.headingFont,
      fontSize: 54,
      color: p.primary,
      margin: 0,
    });
    slide.addText(compactText(quoteText, 320), {
      x: 1.45,
      y: 1.95,
      w: 9.65,
      h: 2.8,
      fontFace: template.typography.headingFont,
      fontSize: 25,
      italic: template.style !== "blueprint",
      color: p.text,
      margin: 0,
      fit: "shrink",
      valign: "middle",
    });
    const attribution = spec.quoteAttribution ?? (spec.type === "quote" ? spec.content?.[1] : undefined);
    if (attribution) {
      slide.addText(`— ${compactText(attribution, 90)}`, {
        x: 7.7,
        y: 5.05,
        w: 3.4,
        h: 0.32,
        fontFace: template.typography.bodyFont,
        fontSize: 12,
        color: p.muted,
        align: "right",
        margin: 0,
      });
    }
    return;
  }

  const bullets = contentOf(spec).filter(Boolean);
  if (bullets.length) {
    const split = bullets.length > 4 ? Math.ceil(bullets.length / 2) : bullets.length;
    const groups = bullets.length > 4 ? [bullets.slice(0, split), bullets.slice(split)] : [bullets];
    groups.forEach((group, index) => {
      const width = groups.length === 2 ? 5.55 : 10.7;
      slide.addText(bulletRuns(group, template), {
        x: MARGIN_X + index * 6.05,
        y: 2.02,
        w: width,
        h: 4.25,
        margin: 0,
        valign: "top",
        fit: "shrink",
        breakLine: false,
      });
    });
  } else {
    slide.addText(compactText(spec.body ?? contentOf(spec).join("\n\n"), 900), {
      x: MARGIN_X,
      y: 2.02,
      w: 10.7,
      h: 4.15,
      fontFace: template.typography.bodyFont,
      fontSize: 20,
      color: p.text,
      margin: 0,
      valign: "top",
      fit: "shrink",
      lineSpacingMultiple: 1.12,
    });
  }
}

function renderMetrics(
  pptx: PptxGenJSType,
  slide: PptxSlide,
  metrics: DeckMetric[],
  template: Template,
  y = 1.93,
  availableWidth = WIDTH - MARGIN_X * 2,
): number {
  const p = palette(template);
  const items = metrics.slice(0, 4);
  if (!items.length) return y;
  const gap = 0.32;
  const itemWidth = (availableWidth - gap * (items.length - 1)) / items.length;
  items.forEach((metric, index) => {
    const x = MARGIN_X + index * (itemWidth + gap);
    slide.addShape(pptx.ShapeType.line, {
      x,
      y,
      w: itemWidth,
      h: 0,
      line: { color: index === 0 ? p.primary : p.muted, transparency: index === 0 ? 0 : 68, width: 2.2 },
    });
    slide.addText(compactText(String(metric.value), 20), {
      x,
      y: y + 0.3,
      w: itemWidth,
      h: 0.7,
      fontFace: template.typography.headingFont,
      fontSize: 30,
      bold: true,
      color: p.text,
      margin: 0,
      fit: "shrink",
    });
    slide.addText(compactText(metric.label, 60), {
      x,
      y: y + 1.13,
      w: itemWidth,
      h: 0.34,
      fontFace: template.typography.bodyFont,
      fontSize: 11.5,
      color: p.muted,
      margin: 0,
      fit: "shrink",
    });
    if (metric.change) {
      const changeColor = metric.trend === "down" ? p.negative : metric.trend === "up" ? p.positive : p.muted;
      slide.addText(compactText(metric.change, 45), {
        x,
        y: y + 1.54,
        w: itemWidth,
        h: 0.28,
        fontFace: template.typography.bodyFont,
        fontSize: 9.5,
        bold: true,
        color: changeColor,
        margin: 0,
      });
    }
  });
  return y + 2.06;
}

function chartType(pptx: PptxGenJSType, chart: DeckChart): PptxGenJSType.CHART_NAME {
  switch (chart.type) {
    case "line":
      return pptx.ChartType.line;
    case "pie":
      return pptx.ChartType.pie;
    case "doughnut":
      return pptx.ChartType.doughnut;
    case "bar":
      return pptx.ChartType.bar;
    default:
      return pptx.ChartType.bar;
  }
}

function renderChart(
  pptx: PptxGenJSType,
  slide: PptxSlide,
  chart: DeckChart,
  template: Template,
  y: number,
  h: number,
): void {
  const p = palette(template);
  const categoryCount = Math.min(chart.categories.length, 24);
  const categories = chart.categories.slice(0, categoryCount);
  const series = chart.series.slice(0, 6).map((item) => ({
    name: compactText(item.name, 50),
    labels: categories,
    values: item.values.slice(0, categoryCount).map((value) => Number.isFinite(value) ? value : 0),
  }));
  if (!categories.length || !series.length) return;
  const radial = chart.type === "pie" || chart.type === "doughnut";
  const horizontalBar = chart.type === "bar";
  slide.addChart(chartType(pptx, chart), series, {
    x: MARGIN_X,
    y,
    w: 8.25,
    h,
    chartColors: [p.primary, p.accent, p.secondary, p.positive, p.muted, p.negative],
    barDir: horizontalBar ? "bar" : "col",
    showLegend: chart.showLegend ?? (series.length > 1 || radial),
    legendPos: "r",
    legendColor: p.muted,
    legendFontFace: template.typography.bodyFont,
    legendFontSize: 9,
    showTitle: false,
    showValue: radial,
    showPercent: radial,
    showLabel: radial,
    dataLabelColor: p.text,
    dataLabelFormatCode: chart.valueSuffix ? `0${chart.valueSuffix}` : "0",
    dataLabelPosition: radial ? "bestFit" : "outEnd",
    catAxisLabelColor: p.muted,
    catAxisLabelFontFace: template.typography.bodyFont,
    catAxisLabelFontSize: 9,
    catAxisLineColor: p.muted,
    catAxisLineShow: false,
    valAxisLabelColor: p.muted,
    valAxisLabelFontFace: template.typography.bodyFont,
    valAxisLabelFontSize: 9,
    valAxisLineShow: false,
    valGridLine: { color: p.muted, transparency: 84, size: 0.6 },
    chartArea: { fill: { color: p.background, transparency: 100 }, border: { color: p.background, transparency: 100 } },
    plotArea: { fill: { color: p.background, transparency: 100 }, border: { color: p.background, transparency: 100 } },
    showBorder: false,
  } as PptxGenJSType.IChartOpts);
}

function renderData(
  pptx: PptxGenJSType,
  slide: PptxSlide,
  spec: RenderableSlide,
  template: Template,
): void {
  const p = palette(template);
  addSectionTitle(slide, template, spec.title, spec.subtitle);
  const metrics = (spec.metrics?.length ? spec.metrics : spec.metric ? [spec.metric] : [])
    .filter((metric) => metric.label.trim());
  const chartY = metrics.length ? renderMetrics(pptx, slide, metrics, template) + 0.15 : 1.88;
  const chartHeight = Math.max(2.28, 6.55 - chartY);
  if (spec.chart) {
    renderChart(pptx, slide, spec.chart, template, chartY, chartHeight);
  }
  if (spec.insight) {
    slide.addShape(pptx.ShapeType.line, {
      x: 9.55,
      y: chartY + 0.12,
      w: 0,
      h: Math.min(chartHeight - 0.2, 2.7),
      line: { color: p.accent, width: 3 },
    });
    slide.addText(compactText(spec.insight, 280), {
      x: 9.88,
      y: chartY + 0.08,
      w: 2.46,
      h: Math.min(chartHeight, 3.05),
      fontFace: template.typography.headingFont,
      fontSize: 17,
      color: p.text,
      margin: 0,
      fit: "shrink",
      valign: "middle",
    });
  }
}

function renderEnd(
  pptx: PptxGenJSType,
  slide: PptxSlide,
  spec: RenderableSlide,
  template: Template,
): void {
  const p = palette(template);
  const title = spec.title || "让我们把下一步变成行动";
  slide.addShape(pptx.ShapeType.line, {
    x: 1.35,
    y: 1.43,
    w: 1.1,
    h: 0,
    line: { color: p.accent, width: 5 },
  });
  slide.addText(compactText(title, 90), {
    x: 1.35,
    y: 1.82,
    w: 9.65,
    h: 1.55,
    fontFace: template.typography.headingFont,
    fontSize: 38,
    bold: template.style !== "editorial",
    color: p.text,
    margin: 0,
    align: "left",
    valign: "middle",
    fit: "shrink",
  });
  const callToAction = spec.callToAction ?? spec.subtitle ?? spec.content?.[0];
  if (callToAction) {
    slide.addText(compactText(callToAction, 180), {
      x: 1.35,
      y: 3.65,
      w: 8.6,
      h: 0.86,
      fontFace: template.typography.bodyFont,
      fontSize: 17,
      color: p.muted,
      margin: 0,
      fit: "shrink",
    });
  }
  if (spec.contact) {
    slide.addText(compactText(spec.contact, 120), {
      x: 1.35,
      y: 5.86,
      w: 8.6,
      h: 0.34,
      fontFace: template.typography.bodyFont,
      fontSize: 11,
      color: p.primary,
      bold: true,
      margin: 0,
    });
  }
}

function normalizedSlides(deck: DeckSpec): DeckSlide[] {
  if (deck.slides.length) return deck.slides;
  return [
    { id: "slide-01", type: "cover", title: deck.title, subtitle: deck.subtitle, author: deck.author, content: [] },
    { id: "slide-02", type: "end", title: "下一步，从这里开始", content: [] },
  ];
}

function buildPresentation(deck: DeckSpec, template: Template, options: GeneratePptxOptions = {}): PptxGenJSType {
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE";
  pptx.author = options.author ?? deck.author ?? "SlideCraft";
  pptx.company = deck.company ?? "";
  pptx.subject = deck.subject ?? deck.subtitle ?? "";
  pptx.title = deck.title;
  pptx.theme = {
    headFontFace: template.typography.headingFont,
    bodyFontFace: template.typography.bodyFont,
    lang: deck.language ?? "zh-CN",
  } as PptxGenJSType.ThemeProps;
  pptx.defineLayout({ name: "SLIDECRAFT_WIDE", width: WIDTH, height: HEIGHT });
  pptx.layout = "SLIDECRAFT_WIDE";

  normalizedSlides(deck).forEach((spec, index) => {
    const slide = pptx.addSlide();
    addBase(pptx, slide, template, index + 1);
    switch (spec.type) {
      case "cover":
        renderCover(pptx, slide, deck, spec, template);
        break;
      case "content":
      case "section":
      case "quote":
        renderContent(pptx, slide, spec, template);
        break;
      case "data":
      case "metrics":
        renderData(pptx, slide, spec, template);
        break;
      case "end":
      case "closing":
        renderEnd(pptx, slide, spec, template);
        break;
    }
    addNotes(slide, spec);
  });
  return pptx;
}

/** Build the editable deck and return it as a Blob without starting a download. */
export async function exportPptxBlob(
  deck: DeckSpec,
  template: Template,
  options: GeneratePptxOptions = {},
): Promise<Blob> {
  const pptx = buildPresentation(deck, template, options);
  const output = await pptx.write({ outputType: "blob", compression: true });
  if (output instanceof Blob) return output;
  if (output instanceof ArrayBuffer) {
    return new Blob([output], { type: "application/vnd.openxmlformats-officedocument.presentationml.presentation" });
  }
  if (output instanceof Uint8Array) {
    const copy = new Uint8Array(output.byteLength);
    copy.set(output);
    return new Blob([copy], {
      type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    });
  }
  throw new Error("PptxGenJS 返回了无法识别的输出格式。");
}

/**
 * Generate a real, editable PowerPoint and immediately download it in a
 * browser. PptxGenJS also writes to disk when this function is called in Node.
 */
export async function generatePptx(
  deck: DeckSpec,
  template: Template,
  options: GeneratePptxOptions = {},
): Promise<void> {
  if (!deck.title.trim()) throw new Error("演示文稿标题不能为空。");
  const pptx = buildPresentation(deck, template, options);
  const fileName = safeFileName(options.fileName ?? deck.fileName ?? deck.title);
  if (typeof window !== "undefined" && typeof document !== "undefined") {
    const output = await pptx.write({ outputType: "blob", compression: true });
    const blob = output instanceof Blob
      ? output
      : new Blob([output as BlobPart], {
          type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    return;
  }
  await pptx.writeFile({ fileName, compression: true });
}

export { buildPresentation };
