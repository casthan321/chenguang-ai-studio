import type {
  DeckMetric,
  DeckSlide,
  DeckSpec,
  ImportedPptxPreviewPrimitive,
  Template,
} from "./types";
import type {
  JsonValue,
  StudioBlock,
  StudioDocument,
  StudioElement,
  StudioElementBase,
  StudioFill,
  StudioFrame,
  StudioGenerationSettings,
  StudioHyperlink,
  StudioLayout,
  StudioOperation,
  StudioOperationResult,
  StudioQaIssue,
  StudioQaReport,
  StudioSection,
  StudioSlide,
  StudioTableCell,
  StudioTarget,
  StudioTextElement,
  StudioTextStyle,
  StudioTheme,
  StudioThemeColors,
} from "./studio-types";
import { resolveStudioSlideScene } from "./studio-scene";
import { resolveStudioElementTokens } from "./studio-tokens";
import {
  normalizeStudioElementEntrance,
  normalizeStudioPlaybackSettings,
  normalizeStudioSlideTransition,
} from "./studio-motion";
import { composeStudioVisuals } from "./visual-composer";

export const STUDIO_CANVAS = Object.freeze({
  width: 13.333,
  height: 7.5,
  unit: "inches" as const,
});
const SAFE_KEY = /^[A-Za-z0-9_.:-]{1,160}$/;
const DANGEROUS_KEYS = new Set(["__proto__", "prototype", "constructor"]);
const MAX_INLINE_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_INLINE_IMAGE_BASE64_LENGTH =
  Math.ceil(MAX_INLINE_IMAGE_BYTES / 3) * 4;
const MAX_INLINE_IMAGE_DATA_URL_LENGTH =
  "data:image/jpeg;base64,".length + MAX_INLINE_IMAGE_BASE64_LENGTH;
const ELEMENT_TYPES = new Set([
  "text",
  "shape",
  "image",
  "icon",
  "chart",
  "table",
  "timeline",
  "metric",
  "quote",
]);

export class StudioModelError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "StudioModelError";
    this.code = code;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function safeString(value: unknown, fallback = "", max = 20_000): string {
  return typeof value === "string" ? value.slice(0, max) : fallback;
}

function safeHyperlinkUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const candidate = value.trim().slice(0, 2_048);
  if (/^mailto:[^\s@]+@[^\s@]+$/iu.test(candidate)) return candidate;
  if (!/^https?:\/\//iu.test(candidate)) return undefined;
  try {
    const parsed = new URL(candidate);
    if (!/^https?:$/u.test(parsed.protocol) || parsed.username || parsed.password)
      return undefined;
    return candidate;
  } catch {
    return undefined;
  }
}

function normalizeHyperlink(value: unknown): StudioHyperlink | undefined {
  if (!isRecord(value)) return undefined;
  const url = safeHyperlinkUrl(value.url);
  const rawSlideId = safeString(value.slideId, "", 160);
  const slideId = SAFE_KEY.test(rawSlideId) ? rawSlideId : undefined;
  if (!url && !slideId) return undefined;
  const tooltip = safeString(value.tooltip, "", 500).trim() || undefined;
  return { url, slideId, tooltip };
}

/**
 * Keeps supported uploaded images byte-for-byte intact. Data URLs are larger
 * than their binary payload, so their cap accounts for Base64's 4/3 expansion
 * instead of silently slicing a valid image into an unusable string.
 */
function normalizeImageSource(value: unknown, fallback = ""): string {
  if (typeof value !== "string") return fallback;
  if (!value.toLowerCase().startsWith("data:image/")) {
    return safeString(value, fallback, 200_000);
  }
  if (value.length > MAX_INLINE_IMAGE_DATA_URL_LENGTH) {
    throw new StudioModelError(
      "IMAGE_SOURCE_TOO_LARGE",
      "Inline PNG, JPEG, and GIF images must not exceed 8 MiB.",
    );
  }

  const separatorIndex = value.slice(0, 64).indexOf(",");
  const header = separatorIndex >= 0 ? value.slice(0, separatorIndex) : "";
  const payload = separatorIndex >= 0 ? value.slice(separatorIndex + 1) : "";
  if (
    !/^data:image\/(?:png|jpeg|gif);base64$/iu.test(header) ||
    payload.length === 0 ||
    payload.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]*={0,2}$/u.test(payload)
  ) {
    throw new StudioModelError(
      "INVALID_IMAGE_SOURCE",
      "Inline images must be valid Base64 PNG, JPEG, or GIF data URLs.",
    );
  }

  const padding = payload.endsWith("==")
    ? 2
    : payload.endsWith("=")
      ? 1
      : 0;
  const decodedBytes = (payload.length / 4) * 3 - padding;
  if (decodedBytes > MAX_INLINE_IMAGE_BYTES) {
    throw new StudioModelError(
      "IMAGE_SOURCE_TOO_LARGE",
      "Inline PNG, JPEG, and GIF images must not exceed 8 MiB.",
    );
  }
  return value;
}

function safeNumber(
  value: unknown,
  fallback: number,
  min = -10_000,
  max = 10_000,
): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;
}

function safeBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function safeColor(value: unknown, fallback: string): string {
  const raw = safeString(value).replace(/^#/, "").toUpperCase();
  if (
    /^[0-9A-F]{3}$/.test(raw) ||
    /^[0-9A-F]{6}$/.test(raw) ||
    /^[0-9A-F]{8}$/.test(raw)
  ) {
    return raw;
  }
  return fallback.replace(/^#/, "").toUpperCase();
}

/** Recursively copies JSON while dropping prototype-polluting keys and non-JSON values. */
export function sanitizeJsonValue(
  value: unknown,
  depth = 0,
  seen = new WeakSet<object>(),
): JsonValue {
  if (depth > 32) return null;
  if (value === null || typeof value === "string" || typeof value === "boolean")
    return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (Array.isArray(value))
    return value
      .slice(0, 10_000)
      .map((item) => sanitizeJsonValue(item, depth + 1, seen));
  if (!isRecord(value)) return null;
  if (seen.has(value)) return null;
  seen.add(value);
  const output: Record<string, JsonValue> = {};
  for (const [key, item] of Object.entries(value).slice(0, 10_000)) {
    if (DANGEROUS_KEYS.has(key)) continue;
    if (
      item === undefined ||
      typeof item === "function" ||
      typeof item === "symbol" ||
      typeof item === "bigint"
    )
      continue;
    output[key] = sanitizeJsonValue(item, depth + 1, seen);
  }
  seen.delete(value);
  return output;
}

function safeClone<T>(value: T): T {
  return sanitizeJsonValue(value) as T;
}

function slug(value: string): string {
  const normalized = value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return normalized || "item";
}

function fnv1a(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36).padStart(7, "0");
}

/** Deterministic, URL-safe identifier suitable for persistence and AI operations. */
export function createStableId(prefix: string, seed: string): string {
  const safePrefix = slug(prefix).slice(0, 24);
  return `${safePrefix}-${slug(seed)}-${fnv1a(`${prefix}:${seed}`)}`.slice(
    0,
    96,
  );
}

class IdAllocator {
  private readonly used = new Set<string>();

  allocate(prefix: string, requested: unknown, seed: string): string {
    const candidateRaw = safeString(requested).trim();
    const base =
      candidateRaw && SAFE_KEY.test(candidateRaw)
        ? candidateRaw
        : createStableId(prefix, seed);
    let candidate = base;
    let suffix = 2;
    while (this.used.has(candidate)) {
      candidate = `${base}-${suffix}`;
      suffix += 1;
    }
    this.used.add(candidate);
    return candidate;
  }
}

function normalizeFrame(value: unknown, fallback: StudioFrame): StudioFrame {
  const raw = isRecord(value) ? value : {};
  return {
    x: safeNumber(raw.x, fallback.x),
    y: safeNumber(raw.y, fallback.y),
    width: safeNumber(raw.width, fallback.width, 0.01),
    height: safeNumber(raw.height, fallback.height, 0.01),
  };
}

function solidFill(color: string): StudioFill {
  return { type: "solid", color: safeColor(color, "FFFFFF"), opacity: 1 };
}

function normalizeFill(
  value: unknown,
  fallback?: StudioFill,
): StudioFill | undefined {
  if (!isRecord(value)) return fallback ? safeClone(fallback) : undefined;
  const type =
    value.type === "none" || value.type === "gradient" ? value.type : "solid";
  const output: StudioFill = {
    type,
    color:
      type === "none"
        ? undefined
        : safeColor(value.color, fallback?.color || "FFFFFF"),
    opacity: safeNumber(value.opacity, fallback?.opacity ?? 1, 0, 1),
  };
  if (type === "gradient" && isRecord(value.gradient)) {
    output.gradient = {
      angle: safeNumber(value.gradient.angle, 0, -360, 360),
      stops: Array.isArray(value.gradient.stops)
        ? value.gradient.stops.slice(0, 16).map((rawStop, index) => {
            const stop = isRecord(rawStop) ? rawStop : {};
            return {
              offset: safeNumber(stop.offset, index, 0, 1),
              color: safeColor(stop.color, "FFFFFF"),
              opacity: safeNumber(stop.opacity, 1, 0, 1),
            };
          })
        : [],
    };
  }
  return output;
}

function defaultTextStyle(
  theme: StudioTheme,
  role: StudioElementBase["role"] = "body",
): StudioTextStyle {
  const size =
    role === "deck-title"
      ? 54
      : role === "slide-title"
        ? 36
        : role === "subtitle"
          ? 22
          : role === "caption"
            ? 14
            : 18;
  return {
    fontFamily:
      role === "deck-title" || role === "slide-title"
        ? theme.fonts.heading
        : theme.fonts.body,
    fontSize: size,
    color: theme.colors.text,
    bold: role === "deck-title" || role === "slide-title",
    align: "left",
    verticalAlign: "top",
    lineHeight: 1.16,
    paragraphSpacing: 0,
    list: "none",
    columns: 1,
    overflow: "shrink",
  };
}

function normalizeTextStyle(
  value: unknown,
  fallback: StudioTextStyle,
): StudioTextStyle {
  const raw = isRecord(value) ? value : {};
  const align =
    raw.align === "center" || raw.align === "right" || raw.align === "justify"
      ? raw.align
      : "left";
  const verticalAlign =
    raw.verticalAlign === "middle" || raw.verticalAlign === "bottom"
      ? raw.verticalAlign
      : "top";
  const list =
    raw.list === "bullet" || raw.list === "number" ? raw.list : "none";
  const overflow =
    raw.overflow === "clip" || raw.overflow === "ellipsis"
      ? raw.overflow
      : "shrink";
  return {
    fontFamily: safeString(raw.fontFamily, fallback.fontFamily, 160),
    fontSize: safeNumber(raw.fontSize, fallback.fontSize, 1, 400),
    color: safeColor(raw.color, fallback.color),
    bold: safeBoolean(raw.bold, Boolean(fallback.bold)),
    italic: safeBoolean(raw.italic, Boolean(fallback.italic)),
    underline: safeBoolean(raw.underline, Boolean(fallback.underline)),
    letterSpacing: safeNumber(
      raw.letterSpacing,
      fallback.letterSpacing || 0,
      -20,
      100,
    ),
    lineHeight: safeNumber(raw.lineHeight, fallback.lineHeight || 1.16, 0.5, 5),
    paragraphSpacing: safeNumber(
      raw.paragraphSpacing,
      fallback.paragraphSpacing || 0,
      0,
      500,
    ),
    align,
    verticalAlign,
    list,
    columns: Math.round(safeNumber(raw.columns, fallback.columns || 1, 1, 8)),
    maxLines:
      raw.maxLines === undefined
        ? fallback.maxLines
        : Math.round(safeNumber(raw.maxLines, 1, 1, 200)),
    overflow,
  };
}

function normalizePartialTextStyle(
  value: unknown,
  fallback: StudioTextStyle,
): Partial<StudioTextStyle> | undefined {
  if (!isRecord(value)) return undefined;
  const normalized = normalizeTextStyle(value, fallback);
  const keys: Array<keyof StudioTextStyle> = [
    "fontFamily",
    "fontSize",
    "color",
    "bold",
    "italic",
    "underline",
    "letterSpacing",
    "lineHeight",
    "paragraphSpacing",
    "align",
    "verticalAlign",
    "list",
    "columns",
    "maxLines",
    "overflow",
  ];
  const output: Partial<StudioTextStyle> = {};
  for (const key of keys) {
    if (value[key] !== undefined)
      (output as Record<string, unknown>)[key] = normalized[key];
  }
  return Object.keys(output).length ? output : undefined;
}

function normalizePartialTableCellStyle(
  value: unknown,
  theme: StudioTheme,
): StudioTableCell["style"] | undefined {
  if (!isRecord(value)) return undefined;
  const style: NonNullable<StudioTableCell["style"]> = {};
  if (value.fontFamily !== undefined)
    style.fontFamily = safeString(value.fontFamily, theme.fonts.body, 160);
  if (value.fontSize !== undefined)
    style.fontSize = safeNumber(value.fontSize, 12, 1, 400);
  if (value.color !== undefined)
    style.color = safeColor(value.color, theme.colors.text);
  if (value.bold !== undefined) style.bold = safeBoolean(value.bold, false);
  if (value.italic !== undefined)
    style.italic = safeBoolean(value.italic, false);
  if (value.underline !== undefined)
    style.underline = safeBoolean(value.underline, false);
  if (value.letterSpacing !== undefined)
    style.letterSpacing = safeNumber(value.letterSpacing, 0, -20, 100);
  if (value.lineHeight !== undefined)
    style.lineHeight = safeNumber(value.lineHeight, 1.16, 0.5, 5);
  if (value.paragraphSpacing !== undefined)
    style.paragraphSpacing = safeNumber(value.paragraphSpacing, 0, 0, 500);
  if (
    value.align === "left" ||
    value.align === "center" ||
    value.align === "right" ||
    value.align === "justify"
  )
    style.align = value.align;
  if (
    value.verticalAlign === "top" ||
    value.verticalAlign === "middle" ||
    value.verticalAlign === "bottom"
  )
    style.verticalAlign = value.verticalAlign;
  if (
    value.list === "none" ||
    value.list === "bullet" ||
    value.list === "number"
  )
    style.list = value.list;
  if (value.columns !== undefined)
    style.columns = Math.round(safeNumber(value.columns, 1, 1, 8));
  if (value.maxLines !== undefined)
    style.maxLines = Math.round(safeNumber(value.maxLines, 1, 1, 200));
  if (
    value.overflow === "clip" ||
    value.overflow === "shrink" ||
    value.overflow === "ellipsis"
  )
    style.overflow = value.overflow;
  if (value.fill !== undefined)
    style.fill = safeColor(value.fill, theme.colors.background);
  return Object.keys(style).length ? style : undefined;
}

function normalizeBase(
  raw: Record<string, unknown>,
  type: StudioElement["type"],
  theme: StudioTheme,
  ids: IdAllocator,
  seed: string,
): StudioElementBase {
  const role = [
    "deck-title",
    "slide-title",
    "subtitle",
    "body",
    "caption",
    "data",
    "background",
    "decorative",
  ].includes(String(raw.role))
    ? (raw.role as StudioElementBase["role"])
    : undefined;
  const binding =
    isRecord(raw.binding) && safeString(raw.binding.path)
      ? {
          path: safeString(raw.binding.path, "", 300),
          source: ["legacy", "ai", "user", "data"].includes(
            String(raw.binding.source),
          )
            ? (raw.binding.source as "legacy" | "ai" | "user" | "data")
            : undefined,
        }
      : undefined;
  const tokenBindingsRaw = isRecord(raw.tokenBindings) ? raw.tokenBindings : {};
  const tokenBindings = Object.keys(tokenBindingsRaw).length
    ? {
        textColor:
          tokenBindingsRaw.textColor === undefined
            ? undefined
            : safeString(tokenBindingsRaw.textColor, "", 160),
        fontFamily: ["heading", "body", "mono"].includes(
          String(tokenBindingsRaw.fontFamily),
        )
          ? (tokenBindingsRaw.fontFamily as "heading" | "body" | "mono")
          : undefined,
        fillColor:
          tokenBindingsRaw.fillColor === undefined
            ? undefined
            : safeString(tokenBindingsRaw.fillColor, "", 160),
        strokeColor:
          tokenBindingsRaw.strokeColor === undefined
            ? undefined
            : safeString(tokenBindingsRaw.strokeColor, "", 160),
        iconColor:
          tokenBindingsRaw.iconColor === undefined
            ? undefined
            : safeString(tokenBindingsRaw.iconColor, "", 160),
      }
    : undefined;
  const styleRaw = isRecord(raw.style) ? raw.style : {};
  const style = {
    fill: normalizeFill(styleRaw.fill),
    stroke: isRecord(styleRaw.stroke)
      ? {
          color: safeColor(styleRaw.stroke.color, theme.colors.text),
          width: safeNumber(styleRaw.stroke.width, 1, 0, 100),
          opacity: safeNumber(styleRaw.stroke.opacity, 1, 0, 1),
          dash: (styleRaw.stroke.dash === "dash" ||
          styleRaw.stroke.dash === "dot"
            ? styleRaw.stroke.dash
            : "solid") as "solid" | "dash" | "dot",
        }
      : undefined,
    shadow: isRecord(styleRaw.shadow)
      ? {
          color: safeColor(styleRaw.shadow.color, "000000"),
          opacity: safeNumber(styleRaw.shadow.opacity, 0.16, 0, 1),
          blur: safeNumber(styleRaw.shadow.blur, 8, 0, 100),
          offsetX: safeNumber(styleRaw.shadow.offsetX, 0),
          offsetY: safeNumber(styleRaw.shadow.offsetY, 2),
        }
      : undefined,
    cornerRadius:
      styleRaw.cornerRadius === undefined
        ? undefined
        : safeNumber(styleRaw.cornerRadius, 0, 0, 100),
    blendMode: ["multiply", "screen", "overlay"].includes(
      String(styleRaw.blendMode),
    )
      ? (styleRaw.blendMode as "multiply" | "screen" | "overlay")
      : ("normal" as const),
  };
  return {
    id: ids.allocate("element", raw.id, seed),
    name: safeString(raw.name, `${type} element`, 160),
    type,
    frame: normalizeFrame(raw.frame, { x: 0.8, y: 1.4, width: 5, height: 1 }),
    rotation: safeNumber(raw.rotation, 0, -360, 360),
    // Fractional values let one unlocked object cross a locked sibling without
    // rewriting every z-index in the block.
    zIndex: safeNumber(raw.zIndex, 0, -100_000, 100_000),
    locked: safeBoolean(raw.locked, false),
    visible: safeBoolean(raw.visible, true),
    opacity: safeNumber(raw.opacity, 1, 0, 1),
    role,
    altText:
      raw.altText === undefined
        ? undefined
        : safeString(raw.altText, "", 1_000),
    binding,
    hyperlink: normalizeHyperlink(raw.hyperlink),
    tokenBindings,
    style,
    entrance: normalizeStudioElementEntrance(raw.entrance),
    metadata: isRecord(raw.metadata)
      ? (sanitizeJsonValue(raw.metadata) as Record<string, JsonValue>)
      : undefined,
  };
}

function normalizeElement(
  value: unknown,
  theme: StudioTheme,
  ids: IdAllocator,
  seed: string,
): StudioElement {
  const raw = isRecord(value) ? value : {};
  const type = ELEMENT_TYPES.has(String(raw.type))
    ? (raw.type as StudioElement["type"])
    : "text";
  const base = normalizeBase(raw, type, theme, ids, seed);
  switch (type) {
    case "shape":
      return {
        ...base,
        type,
        shape: [
          "rounded-rectangle",
          "ellipse",
          "line",
          "arrow",
          "triangle",
          "hexagon",
        ].includes(String(raw.shape))
          ? (raw.shape as
              | "rounded-rectangle"
              | "ellipse"
              | "line"
              | "arrow"
              | "triangle"
              | "hexagon")
          : "rectangle",
        text: raw.text === undefined ? undefined : safeString(raw.text),
        textStyle:
          raw.textStyle === undefined
            ? undefined
            : normalizeTextStyle(
                raw.textStyle,
                defaultTextStyle(theme, base.role),
              ),
      };
    case "image":
      return {
        ...base,
        type,
        source:
          raw.source === undefined
            ? undefined
            : normalizeImageSource(raw.source),
        assetId:
          raw.assetId === undefined
            ? undefined
            : safeString(raw.assetId, "", 160),
        fit: raw.fit === "contain" || raw.fit === "fill" ? raw.fit : "cover",
        crop: isRecord(raw.crop)
          ? {
              left: safeNumber(raw.crop.left, 0, 0, 1),
              top: safeNumber(raw.crop.top, 0, 0, 1),
              right: safeNumber(raw.crop.right, 0, 0, 1),
              bottom: safeNumber(raw.crop.bottom, 0, 0, 1),
            }
          : undefined,
        focalPoint: isRecord(raw.focalPoint)
          ? {
              x: safeNumber(raw.focalPoint.x, 0.5, 0, 1),
              y: safeNumber(raw.focalPoint.y, 0.5, 0, 1),
            }
          : undefined,
      };
    case "icon":
      return {
        ...base,
        type,
        icon: safeString(raw.icon, "sparkles", 160),
        color:
          raw.color === undefined
            ? undefined
            : safeColor(raw.color, theme.colors.primary),
        svg:
          raw.svg === undefined ? undefined : safeString(raw.svg, "", 100_000),
      };
    case "chart":
      return {
        ...base,
        type,
        chartType: ["bar", "line", "area", "pie", "doughnut"].includes(
          String(raw.chartType),
        )
          ? (raw.chartType as "bar" | "line" | "area" | "pie" | "doughnut")
          : "column",
        categories: Array.isArray(raw.categories)
          ? raw.categories
              .slice(0, 200)
              .map((item) => safeString(item, "", 500))
          : [],
        series: Array.isArray(raw.series)
          ? raw.series.slice(0, 50).map((item, index) => {
              const series = isRecord(item) ? item : {};
              return {
                name: safeString(series.name, `Series ${index + 1}`, 160),
                values: Array.isArray(series.values)
                  ? series.values
                      .slice(0, 200)
                      .map((number) => safeNumber(number, 0, -1e12, 1e12))
                  : [],
                color:
                  series.color === undefined
                    ? undefined
                    : safeColor(series.color, theme.colors.primary),
              };
            })
          : [],
        showLegend: safeBoolean(raw.showLegend, true),
        showLabels: safeBoolean(raw.showLabels, false),
        valueSuffix:
          raw.valueSuffix === undefined
            ? undefined
            : safeString(raw.valueSuffix, "", 20),
      };
    case "table":
      return {
        ...base,
        type,
        columns: Array.isArray(raw.columns)
          ? raw.columns.slice(0, 50).map((item, index) => {
              const column = isRecord(item) ? item : {};
              return {
                key: slug(safeString(column.key, `column-${index + 1}`, 160)),
                label: safeString(column.label, `Column ${index + 1}`, 160),
                width:
                  column.width === undefined
                    ? undefined
                    : safeNumber(column.width, 1, 0.01, 100),
              };
            })
          : [],
        rows: Array.isArray(raw.rows)
          ? raw.rows.slice(0, 1_000).map((item) => {
              const row: Record<string, StudioTableCell> = {};
              if (!isRecord(item)) return row;
              for (const [key, cellValue] of Object.entries(item)) {
                if (DANGEROUS_KEYS.has(key)) continue;
                const cell = isRecord(cellValue)
                  ? cellValue
                  : { value: cellValue };
                row[key] = {
                  value:
                    typeof cell.value === "number" &&
                    Number.isFinite(cell.value)
                      ? cell.value
                      : safeString(cell.value, "", 2_000),
                  style: normalizePartialTableCellStyle(cell.style, theme),
                };
              }
              return row;
            })
          : [],
        headerVisible: safeBoolean(raw.headerVisible, true),
        striped: safeBoolean(raw.striped, false),
      };
    case "timeline":
      return {
        ...base,
        type,
        direction: raw.direction === "vertical" ? "vertical" : "horizontal",
        items: Array.isArray(raw.items)
          ? raw.items.slice(0, 100).map((item, index) => {
              const timelineItem = isRecord(item) ? item : {};
              return {
                id: ids.allocate(
                  "timeline-item",
                  timelineItem.id,
                  `${seed}:timeline:${index}`,
                ),
                label: safeString(timelineItem.label, `Step ${index + 1}`, 500),
                date:
                  timelineItem.date === undefined
                    ? undefined
                    : safeString(timelineItem.date, "", 160),
                description:
                  timelineItem.description === undefined
                    ? undefined
                    : safeString(timelineItem.description, "", 2_000),
                status:
                  timelineItem.status === "past" ||
                  timelineItem.status === "current"
                    ? timelineItem.status
                    : "future",
              };
            })
          : [],
      };
    case "metric":
      return {
        ...base,
        type,
        value: safeString(raw.value, "", 160),
        label: safeString(raw.label, "", 500),
        change:
          raw.change === undefined
            ? undefined
            : safeString(raw.change, "", 160),
        trend:
          raw.trend === "up" || raw.trend === "down" ? raw.trend : "neutral",
        valueStyle: normalizeTextStyle(raw.valueStyle, {
          ...defaultTextStyle(theme, "data"),
          fontSize: 38,
          bold: true,
        }),
        labelStyle: normalizeTextStyle(raw.labelStyle, {
          ...defaultTextStyle(theme, "body"),
          fontSize: 16,
        }),
      };
    case "quote":
      return {
        ...base,
        type,
        quote: safeString(raw.quote, "", 5_000),
        attribution:
          raw.attribution === undefined
            ? undefined
            : safeString(raw.attribution, "", 500),
        quoteStyle: normalizeTextStyle(raw.quoteStyle, {
          ...defaultTextStyle(theme, "body"),
          fontSize: 30,
        }),
        attributionStyle:
          raw.attributionStyle === undefined
            ? undefined
            : normalizeTextStyle(
                raw.attributionStyle,
                defaultTextStyle(theme, "caption"),
              ),
      };
    case "text":
    default:
      return {
        ...base,
        type: "text",
        text: safeString(raw.text, "", 20_000),
        runs: Array.isArray(raw.runs)
          ? raw.runs.slice(0, 1_000).map((run) => {
              const item = isRecord(run) ? run : {};
              return {
                text: safeString(item.text, "", 5_000),
                style: isRecord(item.style)
                  ? (sanitizeJsonValue(item.style) as Partial<StudioTextStyle>)
                  : undefined,
              };
            })
          : undefined,
        textStyle: normalizeTextStyle(
          raw.textStyle,
          defaultTextStyle(theme, base.role),
        ),
      };
  }
}

function templateColors(template: Template): StudioThemeColors {
  return {
    background: safeColor(template.palette.background, "F7F8FC"),
    surface: safeColor(template.palette.surface, "FFFFFF"),
    text: safeColor(template.palette.text, "111827"),
    muted: safeColor(template.palette.muted, "667085"),
    primary: safeColor(template.palette.primary, "5B5CF0"),
    secondary: safeColor(template.palette.secondary, "23C9B8"),
    accent: safeColor(template.palette.accent, "FF8A65"),
    positive: safeColor(template.palette.positive, "0E9F6E"),
    negative: safeColor(template.palette.negative, "D14343"),
  };
}

function defaultLayouts(themeId: string): StudioLayout[] {
  const definitions: Array<[string, string, StudioLayout["regions"]]> = [
    [
      "cover",
      "Cover",
      [
        {
          id: `${themeId}-cover-title`,
          name: "Title",
          role: "title",
          frame: { x: 0.8, y: 1.45, width: 11.7, height: 1.8 },
          accepts: ["text"],
          required: true,
        },
        {
          id: `${themeId}-cover-subtitle`,
          name: "Subtitle",
          role: "body",
          frame: { x: 0.85, y: 3.45, width: 8.6, height: 1 },
          accepts: ["text"],
        },
        {
          id: `${themeId}-cover-footer`,
          name: "Cover footer",
          role: "footer",
          frame: { x: 0.85, y: 6.35, width: 11.65, height: 0.45 },
          accepts: ["text"],
        },
      ],
    ],
    [
      "section",
      "Section",
      [
        {
          id: `${themeId}-section-title`,
          name: "Section title",
          role: "title",
          frame: { x: 0.8, y: 2.25, width: 11.7, height: 1.2 },
          accepts: ["text"],
          required: true,
        },
        {
          id: `${themeId}-section-body`,
          name: "Section context",
          role: "body",
          frame: { x: 0.85, y: 3.7, width: 10.6, height: 1.5 },
          accepts: ["text"],
        },
      ],
    ],
    [
      "content",
      "Title and content",
      [
        {
          id: `${themeId}-content-title`,
          name: "Title",
          role: "title",
          frame: { x: 0.75, y: 0.45, width: 11.8, height: 0.75 },
          accepts: ["text"],
          required: true,
        },
        {
          id: `${themeId}-content-body`,
          name: "Body",
          role: "body",
          frame: { x: 0.85, y: 1.55, width: 11.4, height: 5.2 },
          accepts: [
            "text",
            "image",
            "icon",
            "timeline",
            "chart",
            "table",
            "metric",
            "quote",
          ],
        },
      ],
    ],
    [
      "data",
      "Data story",
      [
        {
          id: `${themeId}-data-title`,
          name: "Title",
          role: "title",
          frame: { x: 0.75, y: 0.45, width: 11.8, height: 0.75 },
          accepts: ["text"],
          required: true,
        },
        {
          id: `${themeId}-data-body`,
          name: "Narrative context",
          role: "body",
          frame: { x: 0.85, y: 1.55, width: 3.15, height: 4.85 },
          accepts: ["text", "icon", "timeline"],
        },
        {
          id: `${themeId}-data-main`,
          name: "Evidence",
          role: "data",
          frame: { x: 4.3, y: 1.55, width: 8.2, height: 4.85 },
          accepts: ["chart", "table", "metric"],
        },
        {
          id: `${themeId}-data-footer`,
          name: "Evidence takeaway",
          role: "footer",
          frame: { x: 0.85, y: 6.58, width: 11.65, height: 0.42 },
          accepts: ["text"],
        },
      ],
    ],
    [
      "quote",
      "Quote",
      [
        {
          id: `${themeId}-quote-title`,
          name: "Title",
          role: "title",
          frame: { x: 0.75, y: 0.45, width: 11.8, height: 0.75 },
          accepts: ["text"],
        },
        {
          id: `${themeId}-quote-main`,
          name: "Quote",
          role: "body",
          frame: { x: 1.45, y: 1.7, width: 10.4, height: 3.8 },
          accepts: ["quote"],
          required: true,
        },
      ],
    ],
    [
      "closing",
      "Closing",
      [
        {
          id: `${themeId}-closing-title`,
          name: "Closing title",
          role: "title",
          frame: { x: 0.8, y: 2, width: 11.7, height: 1.2 },
          accepts: ["text"],
          required: true,
        },
        {
          id: `${themeId}-closing-body`,
          name: "Next actions",
          role: "body",
          frame: { x: 1.45, y: 3.45, width: 10.45, height: 2.05 },
          accepts: ["text"],
        },
        {
          id: `${themeId}-closing-footer`,
          name: "Contact",
          role: "footer",
          frame: { x: 2.5, y: 6.15, width: 8.3, height: 0.5 },
          accepts: ["text"],
        },
      ],
    ],
  ];
  return definitions.map(([kind, name, regions]) => ({
    id: `${themeId}-layout-${kind}`,
    name,
    category: kind,
    masterId: `${themeId}-master-default`,
    regions,
    minElements: 1,
    maxElements: 24,
  }));
}

function importedPrimitiveElement(
  theme: StudioTheme,
  primitive: ImportedPptxPreviewPrimitive,
  frame: StudioFrame,
  elementId: string,
  templateSource: "master" | "layout",
  zIndex: number,
): StudioElement | undefined {
  if (
    primitive.structuralOnly ||
    primitive.kind === "placeholder" ||
    primitive.kind === "data"
  )
    return undefined;
  const metadata = {
    pptxTemplateSource: templateSource,
    pptxStructuralPrimitiveId: primitive.id,
    ...(primitive.id.endsWith("background-media")
      ? { pptxTemplateBackground: true }
      : {}),
    ...(primitive.imageMimeType
      ? { pptxTemplateImageMimeType: primitive.imageMimeType }
      : {}),
  };
  if (primitive.kind === "media" && primitive.imageDataUrl) {
    return {
      ...baseElement(
        elementId,
        primitive.name,
        "image",
        frame,
        "decorative",
        undefined,
        zIndex,
      ),
      type: "image",
      rotation: primitive.rotation ?? 0,
      source: primitive.imageDataUrl,
      fit: "contain",
      locked: true,
      altText: primitive.name,
      metadata,
    };
  }
  const textStyle = primitive.text
    ? {
        ...defaultTextStyle(theme, "caption"),
        fontFamily: primitive.fontFamily || theme.fonts.body,
        fontSize: primitive.fontSize || 12,
        color: primitive.fontColor || primitive.stroke || theme.colors.muted,
        bold: primitive.bold,
        italic: primitive.italic,
        align: primitive.alignment,
        verticalAlign: primitive.verticalAlign,
        overflow: "shrink" as const,
      }
    : undefined;
  if (primitive.text && !primitive.fill && !primitive.stroke) {
    return {
      ...textElement(
        theme,
        elementId,
        primitive.name,
        primitive.text,
        frame,
        "decorative",
        undefined,
        textStyle,
        zIndex,
      ),
      locked: true,
      rotation: primitive.rotation ?? 0,
      metadata,
    };
  }
  return {
    ...baseElement(
      elementId,
      primitive.name,
      "shape",
      frame,
      "decorative",
      undefined,
      zIndex,
    ),
    type: "shape",
    rotation: primitive.rotation ?? 0,
    shape:
      primitive.presetGeometry === "roundRect"
        ? "rounded-rectangle"
        : primitive.presetGeometry === "ellipse"
          ? "ellipse"
          : primitive.presetGeometry === "line"
            ? "line"
            : primitive.presetGeometry === "triangle" ||
                primitive.presetGeometry === "rtTriangle"
              ? "triangle"
              : primitive.presetGeometry === "hexagon"
                ? "hexagon"
                : primitive.presetGeometry?.endsWith("Arrow")
                  ? "arrow"
                  : "rectangle",
    locked: true,
    text: primitive.text,
    textStyle,
    style: {
      fill: primitive.fill
        ? { ...solidFill(primitive.fill), opacity: primitive.fillOpacity }
        : { type: "none" },
      stroke: primitive.stroke
        ? {
            color: primitive.stroke,
            width: primitive.strokeWidth ?? 1,
            opacity: primitive.strokeOpacity,
            dash: primitive.strokeDash,
          }
        : undefined,
    },
    metadata,
  };
}

function themeFromTemplate(
  template: Template,
  canvas: { width: number; height: number } = STUDIO_CANVAS,
): StudioTheme {
  if (template.studioDesignSystem?.theme) {
    return safeClone(template.studioDesignSystem.theme);
  }
  const id = createStableId("theme", template.id);
  const colors = templateColors(template);
  const theme: StudioTheme = {
    id,
    name: template.name,
    colors,
    fonts: {
      heading: safeString(
        template.typography.headingFont,
        "Aptos Display",
        160,
      ),
      body: safeString(template.typography.bodyFont, "Aptos", 160),
      mono: safeString(template.typography.monoFont, "Courier New", 160),
      fallback: ["Arial", "Microsoft YaHei", "sans-serif"],
    },
    spacing: { base: 0.125, scale: [0.125, 0.25, 0.5, 0.75, 1, 1.5, 2] },
    masters: [
      {
        id: `${id}-master-default`,
        name: "Default",
        background: solidFill(colors.background),
        elements: [],
      },
    ],
    layouts: defaultLayouts(id),
    components: [
      {
        id: `${id}-component-metric`,
        name: "Metric",
        category: "data",
        description: "Editable metric with value and label",
        tags: ["metric", "data"],
        elements: [],
        slots: [
          {
            id: `${id}-metric-slot`,
            name: "Metric",
            accepts: ["metric"],
            required: true,
          },
        ],
      },
      {
        id: `${id}-component-quote`,
        name: "Quote",
        category: "story",
        description: "Editorial quotation",
        tags: ["quote", "story"],
        elements: [],
        slots: [
          {
            id: `${id}-quote-slot`,
            name: "Quote",
            accepts: ["quote"],
            required: true,
          },
        ],
      },
    ],
  };
  const profile = template.studioDesignSystem?.styleProfile;
  if (profile) {
    const margin = safeNumber(profile.geometry.safeMargin, 0.65, 0.2, 2);
    const gutter = safeNumber(profile.geometry.gutter, 0.35, 0.08, 1.5);
    const radius = safeNumber(profile.geometry.cornerRadius, 0.08, 0, 0.8);
    const railWidth = Math.max(0.08, Math.min(0.3, gutter * 0.45));
    const accentRail: StudioElement = {
      ...baseElement(
        `${id}-style-accent-rail`,
        "风格强调线",
        "shape",
        {
          x: margin,
          y: Math.max(0.25, margin * 0.7),
          width: Math.max(1.4, Math.min(canvas.width * 0.18, 2.6)),
          height: railWidth,
        },
        "decorative",
        undefined,
        1,
      ),
      type: "shape",
      shape: radius > 0.04 ? "rounded-rectangle" : "rectangle",
      locked: true,
      style: {
        fill: solidFill(profile.palette.accent),
        cornerRadius: radius,
      },
      tokenBindings: { fillColor: "accent" },
      metadata: {
        generatedFromStyleProfile: true,
        styleProfileProvenance: profile.provenance,
      },
    };
    theme.masters[0].elements.push(accentRail);
    theme.metadata = {
      ...(theme.metadata ?? {}),
      styleProfileVersion: profile.schemaVersion,
      styleProfileProvenance: profile.provenance,
      safeMargin: margin,
      gutter,
      cornerRadius: radius,
      chartColors: profile.chartColors,
      imageTreatment: profile.imageTreatment,
      iconStyle: profile.iconStyle,
      designRules: profile.rules,
    };
    theme.layouts = theme.layouts.map((layout) => ({
      ...layout,
      regions: layout.regions.map((region) => ({
        ...region,
        textStyle:
          region.role === "title"
            ? {
                ...region.textStyle,
                fontFamily: profile.typography.headingFont,
                fontSize:
                  layout.category === "cover"
                    ? profile.typography.titleSize
                    : profile.typography.headingSize,
                lineHeight: profile.typography.lineHeight,
              }
            : {
                ...region.textStyle,
                fontFamily: profile.typography.bodyFont,
                fontSize: profile.typography.bodySize,
                lineHeight: profile.typography.lineHeight,
              },
      })),
    }));
  }
  if (
    Math.abs(canvas.width - STUDIO_CANVAS.width) > 0.001 ||
    Math.abs(canvas.height - STUDIO_CANVAS.height) > 0.001
  ) {
    const scaleX = canvas.width / STUDIO_CANVAS.width;
    const scaleY = canvas.height / STUDIO_CANVAS.height;
    theme.layouts = theme.layouts.map((layout) => ({
      ...layout,
      regions: layout.regions.map((region) => ({
        ...region,
        frame: {
          x: region.frame.x * scaleX,
          y: region.frame.y * scaleY,
          width: region.frame.width * scaleX,
          height: region.frame.height * scaleY,
        },
      })),
    }));
  }
  const inferredLayouts = template.studioDesignSystem?.layouts;
  if (inferredLayouts?.length) {
    const sourceWidth = template.pageSize?.width || STUDIO_CANVAS.width;
    const sourceHeight = template.pageSize?.height || STUDIO_CANVAS.height;
    const scaleX = canvas.width / sourceWidth;
    const scaleY = canvas.height / sourceHeight;
    const importedMasterIds = new Map<string, string>();
    const importedMasters = template.studioDesignSystem?.importedMasters ?? [];
    if (importedMasters.length) {
      theme.masters = importedMasters.map((master, masterIndex) => {
        const masterId = createStableId(
          "master",
          `${id}:${master.id}:${masterIndex}`,
        );
        importedMasterIds.set(master.id, masterId);
        const elements = master.previewPrimitives.flatMap(
          (primitive, primitiveIndex): StudioElement[] => {
            const frame = {
              x: primitive.frame.x * scaleX,
              y: primitive.frame.y * scaleY,
              width: primitive.frame.width * scaleX,
              height: primitive.frame.height * scaleY,
            };
            const elementId = createStableId(
              "master-element",
              `${masterId}:${primitive.id}:${primitiveIndex}`,
            );
            const element = importedPrimitiveElement(
              theme,
              primitive,
              frame,
              elementId,
              "master",
              -2_000 + primitiveIndex,
            );
            return element ? [element] : [];
          },
        );
        return {
          id: masterId,
          name: safeString(master.name, `Imported master ${masterIndex + 1}`, 160),
          background: solidFill(master.background || colors.background),
          elements,
          theme: {
            colors: safeClone(master.themeColors ?? {}),
            headingFont: master.headingFont,
            bodyFont: master.bodyFont,
          },
        };
      });
    }
    theme.layouts = inferredLayouts.map((layout, layoutIndex) => {
      const layoutId = createStableId("layout", `${id}:${layout.id}:${layoutIndex}`);
      const elements = (layout.previewPrimitives ?? []).flatMap(
        (primitive, primitiveIndex): StudioElement[] => {
          const frame = {
            x: primitive.frame.x * scaleX,
            y: primitive.frame.y * scaleY,
            width: primitive.frame.width * scaleX,
            height: primitive.frame.height * scaleY,
          };
          const element = importedPrimitiveElement(
            theme,
            primitive,
            frame,
            createStableId(
              "layout-element",
              `${layoutId}:${primitive.id}:${primitiveIndex}`,
            ),
            "layout",
            -1_000 + primitiveIndex,
          );
          return element ? [element] : [];
        },
      );
      return {
        id: layoutId,
        name: safeString(layout.name, `Imported layout ${layoutIndex + 1}`, 160),
        category: safeString(layout.category, "imported", 160),
        masterId:
          (layout.masterId
            ? importedMasterIds.get(layout.masterId)
            : undefined) ?? theme.masters[0]?.id,
        background:
          layout.background && layout.backgroundSource === "observed"
          ? solidFill(layout.background)
          : undefined,
        showMasterShapes: layout.showMasterShapes ?? true,
        elements,
        regions: layout.regions.map((region, regionIndex) => ({
          id: createStableId(
            "region",
            `${id}:${layout.id}:${region.id}:${regionIndex}`,
          ),
          name: safeString(region.name, `Region ${regionIndex + 1}`, 160),
          role: region.role,
          frame: {
            x: region.frame.x * scaleX,
            y: region.frame.y * scaleY,
            width: region.frame.width * scaleX,
            height: region.frame.height * scaleY,
          },
          accepts: [...region.accepts],
          required: region.required,
          textStyle: region.textStyle
            ? safeClone(region.textStyle)
            : undefined,
          unsupportedReason: region.unsupportedReason,
        })),
        minElements: layout.minElements,
        maxElements: layout.maxElements,
      };
    });
  }
  return theme;
}

function normalizeTheme(value: unknown, ids: IdAllocator): StudioTheme {
  const raw = isRecord(value) ? value : {};
  const colorsRaw = isRecord(raw.colors) ? raw.colors : {};
  const colors: StudioThemeColors = {
    background: safeColor(colorsRaw.background, "F7F8FC"),
    surface: safeColor(colorsRaw.surface, "FFFFFF"),
    text: safeColor(colorsRaw.text, "111827"),
    muted: safeColor(colorsRaw.muted, "667085"),
    primary: safeColor(colorsRaw.primary, "5B5CF0"),
    secondary: safeColor(colorsRaw.secondary, "23C9B8"),
    accent: safeColor(colorsRaw.accent, "FF8A65"),
    positive: safeColor(colorsRaw.positive, "0E9F6E"),
    negative: safeColor(colorsRaw.negative, "D14343"),
  };
  for (const [key, color] of Object.entries(colorsRaw)) {
    if (!DANGEROUS_KEYS.has(key) && SAFE_KEY.test(key))
      colors[key] = safeColor(color, colors.text);
  }
  const fontsRaw = isRecord(raw.fonts) ? raw.fonts : {};
  const theme: StudioTheme = {
    id: ids.allocate("theme", raw.id, safeString(raw.name, "theme")),
    name: safeString(raw.name, "Presentation theme", 160),
    colors,
    fonts: {
      heading: safeString(fontsRaw.heading, "Aptos Display", 160),
      body: safeString(fontsRaw.body, "Aptos", 160),
      mono: safeString(fontsRaw.mono, "Courier New", 160),
      fallback: Array.isArray(fontsRaw.fallback)
        ? fontsRaw.fallback
            .slice(0, 12)
            .map((item) => safeString(item, "Arial", 160))
        : ["Arial"],
    },
    spacing: {
      base: isRecord(raw.spacing)
        ? safeNumber(raw.spacing.base, 0.125, 0.01, 10)
        : 0.125,
      scale:
        isRecord(raw.spacing) && Array.isArray(raw.spacing.scale)
          ? raw.spacing.scale
              .slice(0, 24)
              .map((item) => safeNumber(item, 0.25, 0.01, 100))
          : [0.125, 0.25, 0.5, 1, 1.5, 2],
    },
    masters: [],
    layouts: [],
    components: [],
    metadata: isRecord(raw.metadata)
      ? (sanitizeJsonValue(raw.metadata) as Record<string, JsonValue>)
      : undefined,
  };
  theme.masters = Array.isArray(raw.masters)
    ? raw.masters.slice(0, 100).map((item, index) => {
        const master = isRecord(item) ? item : {};
        return {
          id: ids.allocate("master", master.id, `${theme.id}:master:${index}`),
          name: safeString(master.name, `Master ${index + 1}`, 160),
          background: normalizeFill(
            master.background,
            solidFill(colors.background),
          ),
          elements: Array.isArray(master.elements)
            ? master.elements
                .slice(0, 500)
                .map((element, elementIndex) =>
                  normalizeElement(
                    element,
                    theme,
                    ids,
                    `${theme.id}:master:${index}:${elementIndex}`,
                  ),
                )
            : [],
          theme: isRecord(master.theme)
            ? {
                colors: isRecord(master.theme.colors)
                  ? Object.fromEntries(
                      Object.entries(master.theme.colors)
                        .filter(([, color]) => typeof color === "string")
                        .slice(0, 64)
                        .map(([key, color]) => [
                          safeString(key, "token", 80),
                          safeColor(color, colors.text),
                        ]),
                    )
                  : {},
                headingFont:
                  master.theme.headingFont === undefined
                    ? undefined
                    : safeString(master.theme.headingFont, theme.fonts.heading, 160),
                bodyFont:
                  master.theme.bodyFont === undefined
                    ? undefined
                    : safeString(master.theme.bodyFont, theme.fonts.body, 160),
              }
            : undefined,
        };
      })
    : [];
  if (!theme.masters.length)
    theme.masters.push({
      id: ids.allocate("master", undefined, `${theme.id}:default`),
      name: "Default",
      background: solidFill(colors.background),
      elements: [],
    });
  theme.layouts = Array.isArray(raw.layouts)
    ? raw.layouts.slice(0, 200).map((item, index) => {
        const layout = isRecord(item) ? item : {};
        return {
          id: ids.allocate("layout", layout.id, `${theme.id}:layout:${index}`),
          name: safeString(layout.name, `Layout ${index + 1}`, 160),
          category: safeString(layout.category, "custom", 80),
          masterId:
            layout.masterId === undefined
              ? theme.masters[0]?.id
              : safeString(layout.masterId, theme.masters[0]?.id, 160),
          background:
            layout.background === undefined
              ? undefined
              : normalizeFill(layout.background, solidFill(colors.background)),
          showMasterShapes: safeBoolean(layout.showMasterShapes, true),
          elements: Array.isArray(layout.elements)
            ? layout.elements
                .slice(0, 500)
                .map((element, elementIndex) =>
                  normalizeElement(
                    element,
                    theme,
                    ids,
                    `${theme.id}:layout:${index}:element:${elementIndex}`,
                  ),
                )
            : [],
          regions: Array.isArray(layout.regions)
            ? layout.regions.slice(0, 100).map((regionValue, regionIndex) => {
                const region = isRecord(regionValue) ? regionValue : {};
                return {
                  id: ids.allocate(
                    "region",
                    region.id,
                    `${theme.id}:layout:${index}:region:${regionIndex}`,
                  ),
                  name: safeString(
                    region.name,
                    `Region ${regionIndex + 1}`,
                    160,
                  ),
                  role: ["title", "body", "media", "data", "footer"].includes(
                    String(region.role),
                  )
                    ? (region.role as
                        | "title"
                        | "body"
                        | "media"
                        | "data"
                        | "footer")
                    : ("custom" as const),
                  frame: normalizeFrame(region.frame, {
                    x: 0.8,
                    y: 1.4,
                    width: 11.7,
                    height: 5.2,
                  }),
                  accepts: Array.isArray(region.accepts)
                    ? region.accepts.filter(
                        (type): type is StudioElement["type"] =>
                          ELEMENT_TYPES.has(String(type)),
                      )
                    : [],
                  required: safeBoolean(region.required, false),
                  textStyle: normalizePartialTextStyle(
                    region.textStyle,
                    defaultTextStyle(
                      theme,
                      region.role === "title" ? "slide-title" : "body",
                    ),
                  ),
                  unsupportedReason:
                    region.unsupportedReason === undefined
                      ? undefined
                      : safeString(region.unsupportedReason, "", 1_000),
                };
              })
            : [],
          minElements:
            layout.minElements === undefined
              ? undefined
              : Math.round(safeNumber(layout.minElements, 0, 0, 1_000)),
          maxElements:
            layout.maxElements === undefined
              ? undefined
              : Math.round(safeNumber(layout.maxElements, 24, 0, 1_000)),
        };
      })
    : [];
  if (!theme.layouts.length)
    theme.layouts = defaultLayouts(theme.id).map((layout, index) => ({
      ...layout,
      id: ids.allocate("layout", layout.id, `${theme.id}:fallback:${index}`),
    }));
  theme.components = Array.isArray(raw.components)
    ? raw.components.slice(0, 500).map((item, index) => {
        const component = isRecord(item) ? item : {};
        return {
          id: ids.allocate(
            "component",
            component.id,
            `${theme.id}:component:${index}`,
          ),
          name: safeString(component.name, `Component ${index + 1}`, 160),
          category: safeString(component.category, "custom", 80),
          description:
            component.description === undefined
              ? undefined
              : safeString(component.description, "", 1_000),
          tags: Array.isArray(component.tags)
            ? component.tags.slice(0, 50).map((tag) => safeString(tag, "", 80))
            : [],
          elements: Array.isArray(component.elements)
            ? component.elements
                .slice(0, 500)
                .map((element, elementIndex) =>
                  normalizeElement(
                    element,
                    theme,
                    ids,
                    `${theme.id}:component:${index}:${elementIndex}`,
                  ),
                )
            : [],
          slots: Array.isArray(component.slots)
            ? component.slots.slice(0, 100).map((slotValue, slotIndex) => {
                const slot = isRecord(slotValue) ? slotValue : {};
                return {
                  id: ids.allocate(
                    "slot",
                    slot.id,
                    `${theme.id}:component:${index}:slot:${slotIndex}`,
                  ),
                  name: safeString(slot.name, `Slot ${slotIndex + 1}`, 160),
                  accepts: Array.isArray(slot.accepts)
                    ? slot.accepts.filter(
                        (type): type is StudioElement["type"] =>
                          ELEMENT_TYPES.has(String(type)),
                      )
                    : [],
                  required: safeBoolean(slot.required, false),
                };
              })
            : [],
        };
      })
    : [];
  return theme;
}

function baseElement(
  id: string,
  name: string,
  type: StudioElement["type"],
  frame: StudioFrame,
  role: StudioElementBase["role"],
  binding?: string,
  zIndex = 1,
): StudioElementBase {
  return {
    id,
    name,
    type,
    frame,
    rotation: 0,
    zIndex,
    locked: false,
    visible: true,
    opacity: 1,
    role,
    binding: binding ? { path: binding, source: "legacy" } : undefined,
  };
}

function textElement(
  theme: StudioTheme,
  id: string,
  name: string,
  text: string,
  frame: StudioFrame,
  role: StudioElementBase["role"],
  binding?: string,
  overrides: Partial<StudioTextStyle> = {},
  zIndex = 1,
): StudioTextElement {
  return {
    ...baseElement(id, name, "text", frame, role, binding, zIndex),
    type: "text",
    text,
    textStyle: { ...defaultTextStyle(theme, role), ...overrides },
  };
}

function slideType(type: DeckSlide["type"]): StudioSlide["type"] {
  if (type === "metrics") return "data";
  if (type === "end") return "closing";
  return type;
}

function layoutForSlide(
  theme: StudioTheme,
  type: StudioSlide["type"],
  requestedId?: string,
): StudioLayout {
  const category = type === "custom" ? "content" : type;
  return (
    (requestedId
      ? theme.layouts.find((layout) => layout.id === requestedId)
      : undefined) ||
    theme.layouts.find((layout) => layout.category === category) ||
    theme.layouts[0] || {
      id: `${theme.id}-layout-content`,
      name: "Fallback content",
      category: "content",
      masterId: theme.masters[0]?.id,
      regions: defaultLayouts(theme.id).find(
        (layout) => layout.category === "content",
      )!.regions,
      minElements: 1,
      maxElements: 24,
    }
  );
}

function layoutIdFor(
  theme: StudioTheme,
  type: StudioSlide["type"],
  requestedId?: string,
): string {
  return layoutForSlide(theme, type, requestedId).id;
}

type LayoutPlacement = "title" | "body" | "media" | "data" | "footer";

interface PendingLayoutElement {
  element: StudioElement;
  placement: LayoutPlacement;
}

function fallbackRegion(
  placement: LayoutPlacement,
  kind: StudioSlide["type"],
): StudioLayout["regions"][number] {
  const frame: StudioFrame =
    placement === "title"
      ? kind === "cover"
        ? { x: 0.8, y: 1.45, width: 11.7, height: 1.8 }
        : kind === "section"
          ? { x: 0.8, y: 2.25, width: 11.7, height: 1.2 }
          : kind === "closing"
            ? { x: 0.8, y: 2, width: 11.7, height: 1.2 }
            : { x: 0.75, y: 0.45, width: 11.8, height: 0.75 }
      : placement === "data"
        ? { x: 4.3, y: 1.55, width: 8.2, height: 4.85 }
        : placement === "footer"
          ? { x: 0.85, y: 6.42, width: 11.65, height: 0.48 }
          : placement === "media"
            ? { x: 7.1, y: 1.55, width: 5.4, height: 4.85 }
            : kind === "cover"
              ? { x: 0.85, y: 3.45, width: 8.6, height: 2.2 }
              : kind === "section"
                ? { x: 0.85, y: 3.7, width: 10.6, height: 2.15 }
                : kind === "closing"
                  ? { x: 1.45, y: 3.45, width: 10.45, height: 2.05 }
                  : { x: 0.85, y: 1.55, width: 11.4, height: 5.2 };
  return {
    id: `fallback-${placement}`,
    name: `Fallback ${placement}`,
    role: placement,
    frame,
    accepts: [...ELEMENT_TYPES] as StudioElement["type"][],
  };
}

function regionForElement(
  layout: StudioLayout,
  pending: PendingLayoutElement,
  kind: StudioSlide["type"],
): StudioLayout["regions"][number] {
  const compatible = layout.regions.filter(
    (region) =>
      region.accepts.includes(pending.element.type) &&
      (pending.placement === "title" || region.role !== "title"),
  );
  const roleFallbacks: Record<LayoutPlacement, LayoutPlacement[]> = {
    title: ["title"],
    body: ["body", "media", "footer"],
    media: ["media", "body"],
    data: ["data", "body", "media"],
    footer: ["footer", "body"],
  };
  for (const role of roleFallbacks[pending.placement]) {
    const match = compatible.find((region) => region.role === role);
    if (match) return match;
  }
  return (
    compatible.find((region) => region.role === "custom") ||
    fallbackRegion(pending.placement, kind)
  );
}

function applyRegionTextStyle(
  element: StudioElement,
  region: StudioLayout["regions"][number],
): void {
  if (!region.textStyle) return;
  if (element.type === "text")
    element.textStyle = { ...element.textStyle, ...region.textStyle };
  else if (element.type === "shape" && element.textStyle)
    element.textStyle = { ...element.textStyle, ...region.textStyle };
  else if (element.type === "quote") {
    element.quoteStyle = { ...element.quoteStyle, ...region.textStyle };
    if (element.attributionStyle)
      element.attributionStyle = {
        ...element.attributionStyle,
        ...(region.textStyle.fontFamily
          ? { fontFamily: region.textStyle.fontFamily }
          : {}),
        ...(region.textStyle.color ? { color: region.textStyle.color } : {}),
      };
  }
}

function setElementFrame(element: StudioElement, frame: StudioFrame): void {
  element.frame = {
    x: Number(frame.x.toFixed(4)),
    y: Number(frame.y.toFixed(4)),
    width: Number(Math.max(0.08, frame.width).toFixed(4)),
    height: Number(Math.max(0.08, frame.height).toFixed(4)),
  };
}

function layoutGrid(
  elements: StudioElement[],
  frame: StudioFrame,
  maximumColumns = 3,
): void {
  if (!elements.length) return;
  const columns = Math.min(maximumColumns, elements.length);
  const rows = Math.ceil(elements.length / columns);
  const gap = 0.14;
  const width = (frame.width - gap * (columns - 1)) / columns;
  const height = (frame.height - gap * (rows - 1)) / rows;
  elements.forEach((element, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    setElementFrame(element, {
      x: frame.x + column * (width + gap),
      y: frame.y + row * (height + gap),
      width,
      height,
    });
  });
}

function layoutVertical(elements: StudioElement[], frame: StudioFrame): void {
  if (!elements.length) return;
  if (elements.length === 1) {
    setElementFrame(elements[0], frame);
    return;
  }
  const gap = Math.min(0.16, frame.height / Math.max(20, elements.length * 5));
  const availableHeight = Math.max(
    0.08 * elements.length,
    frame.height - gap * (elements.length - 1),
  );
  const height = availableHeight / elements.length;
  elements.forEach((element, index) =>
    setElementFrame(element, {
      x: frame.x,
      y: frame.y + index * (height + gap),
      width: frame.width,
      height,
    }),
  );
}

function layoutDataRegion(elements: StudioElement[], frame: StudioFrame): void {
  const metrics = elements.filter((element) => element.type === "metric");
  const visuals = elements.filter((element) => element.type !== "metric");
  if (!metrics.length) {
    layoutVertical(visuals, frame);
    return;
  }
  if (!visuals.length) {
    layoutGrid(metrics, frame);
    return;
  }
  const metricRows = Math.ceil(metrics.length / Math.min(3, metrics.length));
  const metricHeight = Math.min(
    frame.height * 0.44,
    Math.max(1.2, metricRows * 1.18 + (metricRows - 1) * 0.14),
  );
  const gap = 0.18;
  layoutGrid(metrics, { ...frame, height: metricHeight });
  layoutVertical(visuals, {
    x: frame.x,
    y: frame.y + metricHeight + gap,
    width: frame.width,
    height: Math.max(0.3, frame.height - metricHeight - gap),
  });
}

function applyLayoutRegions(
  pending: PendingLayoutElement[],
  layout: StudioLayout,
  kind: StudioSlide["type"],
): PendingLayoutElement[] {
  const groups = new Map<
    string,
    { region: StudioLayout["regions"][number]; entries: PendingLayoutElement[] }
  >();
  for (const entry of pending) {
    const region = regionForElement(layout, entry, kind);
    applyRegionTextStyle(entry.element, region);
    const group = groups.get(region.id) || { region, entries: [] };
    group.entries.push(entry);
    groups.set(region.id, group);
  }
  for (const { region, entries } of groups.values()) {
    const elements = entries.map((entry) => entry.element);
    if (region.role === "data") {
      layoutDataRegion(elements, region.frame);
    } else if (region.role === "footer" && elements.length > 1) {
      layoutGrid(elements, region.frame, elements.length);
    } else {
      layoutVertical(elements, region.frame);
    }
  }
  return pending;
}

function boundedLayoutElementCount(layout: StudioLayout): number {
  return Math.max(6, Math.min(40, Math.round(layout.maxElements ?? 24)));
}

function createElementsFromDeckSlide(
  slide: DeckSlide,
  theme: StudioTheme,
  slideIndex: number,
  layout: StudioLayout,
): { header: StudioElement[]; body: StudioElement[] } {
  const seed = `${slide.id || slideIndex}:${slide.title}`;
  const kind = slideType(slide.type);
  const linkedMaster = layout.masterId
    ? theme.masters.find((master) => master.id === layout.masterId)
    : undefined;
  const masterHeadingFont = linkedMaster?.theme?.headingFont || theme.fonts.heading;
  const masterBodyFont = linkedMaster?.theme?.bodyFont || theme.fonts.body;
  const masterColors = linkedMaster?.theme?.colors ?? {};
  const masterTextColor = masterColors.dk1 || theme.colors.text;
  const masterMutedColor = masterColors.dk2 || theme.colors.muted;
  const headingOverride = {
    fontFamily: masterHeadingFont,
    color: masterTextColor,
  };
  const bodyOverride = {
    fontFamily: masterBodyFont,
    color: masterTextColor,
  };
  const pending: PendingLayoutElement[] = [];
  const add = (element: StudioElement, placement: LayoutPlacement) =>
    pending.push({ element, placement });
  if (kind === "cover") {
    add(
      textElement(
        theme,
        createStableId("element", `${seed}:title`),
        "Deck title",
        slide.title,
        { x: 0, y: 0, width: 1, height: 1 },
        "deck-title",
        "slide.title",
        { ...headingOverride, fontSize: 54, maxLines: 2 },
        2,
      ),
      "title",
    );
    if (slide.subtitle) {
      add(
        textElement(
          theme,
          createStableId("element", `${seed}:subtitle`),
          "Subtitle",
          slide.subtitle,
          { x: 0, y: 0, width: 1, height: 1 },
          "subtitle",
          "slide.subtitle",
          { ...bodyOverride, fontSize: 22 },
          2,
        ),
        "body",
      );
    }
    if (slide.author) {
      add(
        textElement(
          theme,
          createStableId("element", `${seed}:author`),
          "Author",
          slide.author,
          { x: 0, y: 0, width: 1, height: 1 },
          "caption",
          "slide.author",
          { ...bodyOverride, fontSize: 14 },
          2,
        ),
        "footer",
      );
    }
    if (slide.date) {
      add(
        textElement(
          theme,
          createStableId("element", `${seed}:date`),
          "Date",
          slide.date,
          { x: 0, y: 0, width: 1, height: 1 },
          "caption",
          "slide.date",
          { ...bodyOverride, align: "right", fontSize: 14 },
          2,
        ),
        "footer",
      );
    }
  } else if (kind === "section") {
    add(
      textElement(
        theme,
        createStableId("element", `${seed}:title`),
        "Section title",
        slide.title,
        { x: 0, y: 0, width: 1, height: 1 },
        "slide-title",
        "slide.title",
        { ...headingOverride, fontSize: 42, verticalAlign: "middle" },
        2,
      ),
      "title",
    );
    if (slide.subtitle)
      add(
        textElement(
          theme,
          createStableId("element", `${seed}:subtitle`),
          "Section subtitle",
          slide.subtitle,
          { x: 0, y: 0, width: 1, height: 1 },
          "subtitle",
          "slide.subtitle",
          bodyOverride,
          2,
        ),
        "body",
      );
  } else if (kind === "quote") {
    if (slide.title)
      add(
        textElement(
          theme,
          createStableId("element", `${seed}:title`),
          "Slide title",
          slide.title,
          { x: 0, y: 0, width: 1, height: 1 },
          "slide-title",
          "slide.title",
          { ...headingOverride, fontSize: 36, maxLines: 1 },
          2,
        ),
        "title",
      );
    add(
      {
        ...baseElement(
          createStableId("element", `${seed}:quote`),
          "Quote",
          "quote",
          { x: 0, y: 0, width: 1, height: 1 },
          "body",
          "slide.quote",
          2,
        ),
        type: "quote",
        quote:
          slide.quote ||
          slide.body ||
          slide.content?.join("\n") ||
          slide.subtitle ||
          "",
        attribution: slide.quoteAttribution,
        quoteStyle: {
          ...defaultTextStyle(theme, "body"),
          fontFamily: masterBodyFont,
          color: masterTextColor,
          fontSize: 30,
          italic: true,
          verticalAlign: "middle",
        },
        attributionStyle: {
          ...defaultTextStyle(theme, "caption"),
          fontFamily: masterBodyFont,
          color: masterMutedColor,
          fontSize: 18,
          align: "right",
        },
      },
      "body",
    );
  } else {
    add(
      textElement(
        theme,
        createStableId("element", `${seed}:title`),
        "Slide title",
        slide.title,
        { x: 0, y: 0, width: 1, height: 1 },
        "slide-title",
        "slide.title",
        {
          ...headingOverride,
          fontSize: kind === "closing" ? 42 : 36,
          maxLines: kind === "closing" ? 2 : 1,
          verticalAlign: kind === "closing" ? "middle" : "top",
        },
        2,
      ),
      "title",
    );
    if (slide.subtitle)
      add(
        textElement(
          theme,
          createStableId("element", `${seed}:subtitle`),
          "Subtitle",
          slide.subtitle,
          { x: 0, y: 0, width: 1, height: 1 },
          "subtitle",
          "slide.subtitle",
          { ...bodyOverride, fontSize: 20 },
          2,
        ),
        "body",
      );
  }

  if (slide.body && kind !== "quote") {
    add(
      textElement(
        theme,
        createStableId("element", `${seed}:body`),
        "Body",
        slide.body,
        { x: 0, y: 0, width: 1, height: 1 },
        "body",
        "slide.body",
        { ...bodyOverride, fontSize: 18 },
        2,
      ),
      "body",
    );
  }

  const metrics: DeckMetric[] =
    slide.metrics || (slide.metric ? [slide.metric] : []);
  const usesMetricCollection = Array.isArray(slide.metrics);

  if (slide.chart) {
    add(
      {
        ...baseElement(
          createStableId("element", `${seed}:chart`),
          "Chart",
          "chart",
          { x: 0, y: 0, width: 1, height: 1 },
          "data",
          "slide.chart",
          2,
        ),
        type: "chart",
        chartType: slide.chart.type || "column",
        categories: [...slide.chart.categories],
        series: slide.chart.series.map((series) => ({
          name: series.name,
          values: [...series.values],
        })),
        showLegend: slide.chart.showLegend ?? true,
        showLabels: false,
        valueSuffix: slide.chart.valueSuffix,
      },
      "data",
    );
  }

  if (slide.columns?.length) {
    const keys = ["title", "body", "bullets"];
    add(
      {
        ...baseElement(
          createStableId("element", `${seed}:columns`),
          "Comparison",
          "table",
          { x: 0, y: 0, width: 1, height: 1 },
          "data",
          "slide.columns",
          2,
        ),
        type: "table",
        columns: keys.map((key) => ({
          key,
          label:
            key === "title" ? "Title" : key === "body" ? "Body" : "Bullets",
        })),
        rows: slide.columns.map((column) => ({
          title: { value: column.title },
          body: { value: column.body || "" },
          bullets: { value: column.bullets?.join("\n") || "" },
        })),
        headerVisible: false,
        striped: false,
      },
      "data",
    );
  }

  if (slide.insight)
    add(
      textElement(
        theme,
        createStableId("element", `${seed}:insight`),
        "Insight",
        slide.insight,
        { x: 0, y: 0, width: 1, height: 1 },
        "caption",
        "slide.insight",
        {
          ...bodyOverride,
          color: masterColors.accent1 || theme.colors.primary,
          fontSize: 16,
          bold: true,
        },
        4,
      ),
      "footer",
    );
  if (slide.callToAction)
    add(
      textElement(
        theme,
        createStableId("element", `${seed}:cta`),
        "Call to action",
        slide.callToAction,
        { x: 0, y: 0, width: 1, height: 1 },
        "subtitle",
        "slide.callToAction",
        { align: "center", bold: true },
        3,
      ),
      "body",
    );
  if (slide.contact)
    add(
      textElement(
        theme,
        createStableId("element", `${seed}:contact`),
        "Contact",
        slide.contact,
        { x: 0, y: 0, width: 1, height: 1 },
        "caption",
        "slide.contact",
        { ...bodyOverride, align: "center" },
        3,
      ),
      "footer",
    );

  const content = kind === "quote" ? [] : slide.content || slide.bullets || [];
  const contentBinding = slide.content ? "slide.content" : "slide.bullets";
  const limit = boundedLayoutElementCount(layout);
  const flexibleKinds = Number(content.length > 0) + Number(metrics.length > 0);
  let available = Math.max(
    flexibleKinds,
    limit - pending.length,
  );
  let contentSlots = content.length ? 1 : 0;
  let metricSlots = metrics.length ? 1 : 0;
  available -= contentSlots + metricSlots;
  const desiredContentSlots = Math.min(content.length, 8);
  const desiredMetricSlots = Math.min(metrics.length, 6);
  while (
    available > 0 &&
    (contentSlots < desiredContentSlots || metricSlots < desiredMetricSlots)
  ) {
    const contentNeed = desiredContentSlots - contentSlots;
    const metricNeed = desiredMetricSlots - metricSlots;
    if (contentNeed >= metricNeed && contentNeed > 0) contentSlots += 1;
    else if (metricNeed > 0) metricSlots += 1;
    available -= 1;
  }

  for (let index = 0; index < contentSlots; index += 1) {
    const isOverflow = index === contentSlots - 1 && content.length > contentSlots;
    const text = isOverflow ? content.slice(index).join("\n") : content[index];
    add(
      textElement(
        theme,
        createStableId("element", `${seed}:content:${index}`),
        isOverflow ? `Content ${index + 1}-${content.length}` : `Content ${index + 1}`,
        text,
        { x: 0, y: 0, width: 1, height: 1 },
        "body",
        isOverflow
          ? `${contentBinding}.${index}...${content.length - 1}`
          : `${contentBinding}.${index}`,
        {
          ...bodyOverride,
          fontSize: 18,
          list: "bullet",
          verticalAlign: "middle",
          maxLines: 6,
        },
        2,
      ),
      "body",
    );
  }

  const addMetric = (metric: DeckMetric, index: number) =>
    add(
      {
        ...baseElement(
          createStableId("element", `${seed}:metric:${index}`),
          `Metric ${index + 1}`,
          "metric",
          { x: 0, y: 0, width: 1, height: 1 },
          "data",
          usesMetricCollection ? `slide.metrics.${index}` : "slide.metric",
          3,
        ),
        type: "metric",
        value: metric.value,
        label: metric.label,
        change: metric.change,
        trend: metric.trend || "neutral",
        valueStyle: {
          ...defaultTextStyle(theme, "data"),
          fontFamily: masterHeadingFont,
          fontSize: 38,
          bold: true,
          color: masterColors.accent1 || theme.colors.primary,
        },
        labelStyle: {
          ...defaultTextStyle(theme, "body"),
          fontFamily: masterBodyFont,
          fontSize: 18,
          color: masterMutedColor,
        },
        style: { fill: solidFill(theme.colors.surface), cornerRadius: 0.16 },
      },
      "data",
    );
  if (metrics.length <= metricSlots) {
    metrics.forEach(addMetric);
  } else if (metricSlots > 0) {
    metrics.slice(0, Math.max(0, metricSlots - 1)).forEach(addMetric);
    const overflow = metrics.slice(Math.max(0, metricSlots - 1));
    add(
      {
        ...baseElement(
          createStableId("element", `${seed}:metrics:overflow`),
          "Additional metrics",
          "table",
          { x: 0, y: 0, width: 1, height: 1 },
          "data",
          "slide.metrics",
          3,
        ),
        type: "table",
        columns: [
          { key: "value", label: "Value" },
          { key: "label", label: "Metric" },
          { key: "change", label: "Change" },
        ],
        rows: overflow.map((metric) => ({
          value: { value: metric.value },
          label: { value: metric.label },
          change: { value: metric.change || "" },
        })),
        headerVisible: true,
        striped: true,
      },
      "data",
    );
  }

  const laidOut = applyLayoutRegions(pending, layout, kind);
  return {
    header: laidOut
      .filter((entry) => entry.placement === "title")
      .map((entry) => entry.element),
    body: laidOut
      .filter((entry) => entry.placement !== "title")
      .map((entry) => entry.element),
  };
}

function boundsForElements(
  elements: StudioElement[],
  fallback: StudioFrame,
): StudioFrame {
  if (!elements.length) return fallback;
  const x = Math.min(...elements.map((element) => element.frame.x));
  const y = Math.min(...elements.map((element) => element.frame.y));
  const right = Math.max(
    ...elements.map((element) => element.frame.x + element.frame.width),
  );
  const bottom = Math.max(
    ...elements.map((element) => element.frame.y + element.frame.height),
  );
  return { x, y, width: right - x, height: bottom - y };
}

function createStudioSlide(
  slide: DeckSlide,
  theme: StudioTheme,
  index: number,
): StudioSlide {
  const id =
    slide.id && SAFE_KEY.test(slide.id)
      ? slide.id
      : createStableId("slide", `${index}:${slide.title}`);
  const requestedLayoutId = safeString(
    (slide as DeckSlide & { layoutId?: string }).layoutId,
    "",
    160,
  );
  const layout = layoutForSlide(
    theme,
    slideType(slide.type),
    requestedLayoutId || undefined,
  );
  const elements = createElementsFromDeckSlide(slide, theme, index, layout);
  const headerBlock: StudioBlock = {
    id: createStableId("block", `${id}:header`),
    name: "Header",
    kind: "header",
    frame: boundsForElements(elements.header, {
      x: 0,
      y: 0,
      width: STUDIO_CANVAS.width,
      height: slideType(slide.type) === "cover" ? 3.2 : 1.35,
    }),
    layout: "absolute",
    locked: false,
    visible: true,
    elements: elements.header,
  };
  const bodyBlock: StudioBlock = {
    id: createStableId("block", `${id}:body`),
    name: "Content",
    kind: slide.chart || slide.metrics || slide.metric ? "data" : "content",
    frame: boundsForElements(elements.body, {
      x: 0,
      y: 1.25,
      width: STUDIO_CANVAS.width,
      height: 6.25,
    }),
    layout: "absolute",
    locked: false,
    visible: true,
    elements: elements.body,
  };
  const sections: StudioSection[] = [
    {
      id: createStableId("section", `${id}:main`),
      name: slide.title || `Slide ${index + 1}`,
      role:
        slideType(slide.type) === "cover"
          ? "hero"
          : slideType(slide.type) === "section"
            ? "transition"
            : slideType(slide.type) === "closing"
              ? "closing"
              : slide.chart || slide.metrics
                ? "evidence"
                : "content",
      blocks: [headerBlock, bodyBlock].filter((block) => block.elements.length),
      locked: false,
      visible: true,
    },
  ];
  const flattened = sections
    .flatMap((section) => section.blocks.flatMap((block) => block.elements))
    .sort((a, b) => a.zIndex - b.zIndex);
  return {
    id,
    name: slide.title || `Slide ${index + 1}`,
    type: slideType(slide.type),
    layoutId: layout.id,
    masterId: layout.masterId || theme.masters[0]?.id,
    // Undefined means inherit layout -> master. An explicit slide background
    // is introduced only by a later slide-scoped edit/import.
    background: undefined,
    hidden: false,
    notes: slide.notes || "",
    sections,
    elements: flattened,
    legacy: sanitizeJsonValue(slide),
  };
}

function defaultGeneration(deck: DeckSpec): StudioGenerationSettings {
  return {
    audience: "General audience",
    purpose: "inform",
    desiredOutcome: "Understand and act on the presentation's central message",
    centralTakeaway: deck.subtitle || deck.title,
    language: deck.language || "zh-CN",
    tone: "clear, concise, credible",
    slideCount: deck.slides.length,
    contentDensity: "balanced",
    visualStyle: "template-led",
    includeSpeakerNotes: true,
    imageStrategy: "placeholder",
    sourcePolicy: "provided-only",
    citationStyle: "speaker-notes",
    qaThreshold: 85,
    accessibility: {
      minBodyFontSize: 16,
      minContrastRatio: 4.5,
      requireAltText: true,
    },
    skills: [
      "narrative",
      "layout",
      "copy-fit",
      "visual-consistency",
      "quality-assurance",
    ],
  };
}

function buildStorySections(
  slides: StudioSlide[],
): StudioDocument["storySections"] {
  const result: StudioDocument["storySections"] = [];
  let current = {
    id: createStableId("story", "opening"),
    name: "Opening",
    slideIds: [] as string[],
  };
  for (const slide of slides) {
    if (slide.type === "section" && current.slideIds.length) {
      result.push(current);
      current = {
        id: createStableId("story", slide.id),
        name: slide.name,
        slideIds: [],
      };
    }
    current.slideIds.push(slide.id);
    slide.storySectionId = current.id;
  }
  if (current.slideIds.length) result.push(current);
  return result;
}

function composedSlideElements(slide: StudioSlide): StudioElement[] {
  return slide.sections.flatMap((section) =>
    section.blocks.flatMap((block) => block.elements),
  );
}

function syncComposedSlideElements(slide: StudioSlide): void {
  slide.elements = composedSlideElements(slide).sort(
    (left, right) => left.zIndex - right.zIndex || left.id.localeCompare(right.id),
  );
}

function isCjk(character: string): boolean {
  return /[\u2E80-\u9FFF\uAC00-\uD7AF\u3040-\u30FF]/u.test(character);
}

function estimatedTextLines(
  text: string,
  style: StudioTextStyle,
  width: number,
): number {
  const usableWidth = Math.max(0.25, width - 0.18);
  const fontInches = Math.max(1, style.fontSize) / 72;
  const capacity = usableWidth / fontInches;
  let lines = 0;
  for (const paragraph of text.replace(/\r\n?/gu, "\n").split("\n")) {
    if (!paragraph) {
      lines += 1;
      continue;
    }
    let units = 0;
    for (const character of paragraph) {
      if (/\s/u.test(character)) units += 0.3;
      else if (isCjk(character)) units += 1;
      else if (/[A-Z0-9]/u.test(character)) units += 0.62;
      else if (/[a-z]/u.test(character)) units += 0.52;
      else units += 0.42;
    }
    lines += Math.max(1, Math.ceil(units / Math.max(1, capacity)));
  }
  return Math.max(1, lines);
}

function requiredTextHeight(element: StudioTextElement): number {
  const lines = estimatedTextLines(
    element.text,
    element.textStyle,
    element.frame.width,
  );
  const lineHeight =
    (element.textStyle.fontSize * (element.textStyle.lineHeight || 1.16)) / 72;
  return lines * lineHeight + 0.08;
}

/**
 * Last-mile geometry guard after the commercial composer has replaced the
 * generic layout. PowerPoint performs its own CJK line breaking; reserving
 * the measured line count here prevents titles and retained subtitle/CTA
 * objects from colliding after export.
 */
function fitComposedText(document: StudioDocument): StudioDocument {
  if (
    !["commercial-layout-system-v2", "commercial-layout-system-v3"].includes(
      String(document.theme.metadata?.visualComposer ?? ""),
    )
  ) return document;
  const bottomLimit = document.canvas.height * 0.93;
  for (const slide of document.slides) {
    const elements = composedSlideElements(slide);
    const title = elements.find(
      (element): element is StudioTextElement =>
        element.type === "text" &&
        (element.role === "deck-title" || element.role === "slide-title"),
    );
    // Imported/custom template geometry is a contract. The commercial
    // composer explicitly marks only the slides whose native layout it has
    // replaced; keep every other layout frame byte-for-byte unchanged.
    if (!title?.metadata?.commercialLayout) continue;
    if (title) {
      title.textStyle.maxLines = Math.max(
        title.textStyle.maxLines ?? 1,
        estimatedTextLines(title.text, title.textStyle, title.frame.width),
      );
      title.frame.height = Math.min(
        bottomLimit - title.frame.y,
        Math.max(title.frame.height, requiredTextHeight(title)),
      );
    }

    const titleBottom = title
      ? title.frame.y + title.frame.height + 0.14
      : 0;
    if (title) {
      for (const element of elements) {
        if (
          element.id === title.id ||
          element.metadata?.commercialSourceProxy === true ||
          element.role === "decorative" ||
          element.role === "background" ||
          element.role === "caption" ||
          element.binding?.path === "slide.subtitle" ||
          element.binding?.path === "slide.callToAction" ||
          element.frame.y >= titleBottom ||
          element.frame.y + element.frame.height <= title.frame.y
        )
          continue;
        const oldBottom = element.frame.y + element.frame.height;
        element.frame.y = titleBottom;
        element.frame.height = Math.max(
          0.45,
          Math.min(oldBottom, bottomLimit) - titleBottom,
        );
      }
    }

    const retained = elements.filter(
      (element): element is StudioTextElement =>
        element.type === "text" &&
        (element.binding?.path === "slide.subtitle" ||
          element.binding?.path === "slide.callToAction"),
    );
    let cursor = titleBottom;
    for (const element of retained.sort((left, right) => left.frame.y - right.frame.y)) {
      if (element.frame.y < cursor) element.frame.y = cursor;
      element.frame.height = Math.max(element.frame.height, requiredTextHeight(element));
      if (element.frame.y + element.frame.height > bottomLimit) {
        element.frame.y = Math.max(cursor, bottomLimit - element.frame.height);
      }
      cursor = element.frame.y + element.frame.height + 0.12;
    }

    const metrics = elements.filter((element) => element.type === "metric");
    if (metrics.length) {
      const metricTop = Math.min(...metrics.map((element) => element.frame.y));
      const metricBottom = Math.max(
        ...metrics.map((element) => element.frame.y + element.frame.height),
      );
      for (const element of elements) {
        if (
          element.type !== "text" ||
          element.role === "slide-title" ||
          element.role === "deck-title" ||
          element.role === "caption" ||
          !/^slide\.(?:content|body|bullets)(?:\.|$)/u.test(
            element.binding?.path ?? "",
          )
        )
          continue;
        const overlapsMetrics =
          element.frame.y < metricBottom &&
          element.frame.y + element.frame.height > metricTop;
        // Metric slides already express the evidence through native editable
        // metric objects and a dedicated insight/footer. Generic content in
        // the same region is redundant and causes PowerPoint overlap.
        if (overlapsMetrics) element.visible = false;
      }
    }
    syncComposedSlideElements(slide);
  }
  return document;
}

/** Upgrade the legacy generated deck and selected template into the Studio model. */
export function createStudioDocument(
  deck: DeckSpec,
  template: Template,
): StudioDocument {
  if (!deck || !Array.isArray(deck.slides) || !deck.slides.length) {
    throw new StudioModelError(
      "INVALID_DECK",
      "DeckSpec must contain at least one slide.",
    );
  }
  if (!template || !template.palette || !template.typography) {
    throw new StudioModelError(
      "INVALID_TEMPLATE",
      "A valid template is required.",
    );
  }
  const canvas = template.pageSize
    ? {
        width: template.pageSize.width,
        height: template.pageSize.height,
        unit: "inches" as const,
      }
    : STUDIO_CANVAS;
  const theme = themeFromTemplate(template, canvas);
  const slides = deck.slides
    .slice(0, 500)
    .map((slide, index) => createStudioSlide(safeClone(slide), theme, index));
  const now = new Date().toISOString();
  // A new creation is a new persisted project even when its brief and slide
  // IDs match an earlier run. Child object IDs stay deterministic so AI diffs
  // and template bindings remain stable within the document.
  const documentNonce =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID()
      : `${now}:${Math.random().toString(36).slice(2)}`;
  const normalized = normalizeStudioDocument({
    schemaVersion: "1.0",
    id: createStableId("deck", `${deck.title}:${documentNonce}`),
    title: deck.title,
    subtitle: deck.subtitle,
    author: deck.author,
    company: deck.company,
    subject: deck.subject,
    language: deck.language || "zh-CN",
    createdAt: now,
    updatedAt: now,
    canvas,
    theme,
    storySections: buildStorySections(slides),
    slides,
    assets: [],
    brand: template.studioDesignSystem?.brand
      ? safeClone(template.studioDesignSystem.brand)
      : {
          name: deck.company,
          logos: [],
          preferredColors: [theme.colors.primary, theme.colors.accent],
          forbiddenColors: [],
          headingFont: theme.fonts.heading,
          bodyFont: theme.fonts.body,
          rules: [],
        },
    generation: defaultGeneration(deck),
    legacy: { deck: safeClone(deck), template: safeClone(template) },
  });
  return normalizeStudioDocument(
    fitComposedText(composeStudioVisuals(normalized, deck, {
      templateStyle: template.style,
      templateSourceKind: template.source.kind,
    })),
  );
}

function normalizeBlock(
  value: unknown,
  theme: StudioTheme,
  ids: IdAllocator,
  seed: string,
): StudioBlock {
  const raw = isRecord(value) ? value : {};
  const kind = [
    "header",
    "content",
    "media",
    "data",
    "footer",
    "group",
  ].includes(String(raw.kind))
    ? (raw.kind as StudioBlock["kind"])
    : "custom";
  return {
    id: ids.allocate("block", raw.id, seed),
    name: safeString(raw.name, "Block", 160),
    kind,
    frame: normalizeFrame(raw.frame, {
      x: 0,
      y: 0,
      width: STUDIO_CANVAS.width,
      height: STUDIO_CANVAS.height,
    }),
    layout:
      raw.layout === "horizontal" ||
      raw.layout === "vertical" ||
      raw.layout === "grid"
        ? raw.layout
        : "absolute",
    locked: safeBoolean(raw.locked, false),
    visible: safeBoolean(raw.visible, true),
    elements: Array.isArray(raw.elements)
      ? raw.elements
          .slice(0, 2_000)
          .map((element, index) =>
            normalizeElement(element, theme, ids, `${seed}:element:${index}`),
          )
      : [],
    componentId:
      raw.componentId === undefined
        ? undefined
        : safeString(raw.componentId, "", 160),
    metadata: isRecord(raw.metadata)
      ? (sanitizeJsonValue(raw.metadata) as Record<string, JsonValue>)
      : undefined,
  };
}

function normalizeSection(
  value: unknown,
  theme: StudioTheme,
  ids: IdAllocator,
  seed: string,
): StudioSection {
  const raw = isRecord(value) ? value : {};
  const role = [
    "hero",
    "content",
    "evidence",
    "transition",
    "closing",
  ].includes(String(raw.role))
    ? (raw.role as StudioSection["role"])
    : "custom";
  return {
    id: ids.allocate("section", raw.id, seed),
    name: safeString(raw.name, "Section", 160),
    role,
    blocks: Array.isArray(raw.blocks)
      ? raw.blocks
          .slice(0, 500)
          .map((block, index) =>
            normalizeBlock(block, theme, ids, `${seed}:block:${index}`),
          )
      : [],
    locked: safeBoolean(raw.locked, false),
    visible: safeBoolean(raw.visible, true),
  };
}

function normalizeSlide(
  value: unknown,
  theme: StudioTheme,
  ids: IdAllocator,
  index: number,
): { slide: StudioSlide; originalId: string } {
  const raw = isRecord(value) ? value : {};
  const originalId = safeString(raw.id, `slide-${index + 1}`, 160);
  const id = ids.allocate(
    "slide",
    raw.id,
    `${index}:${safeString(raw.name, "slide")}`,
  );
  const type = ["cover", "section", "data", "quote", "closing"].includes(
    String(raw.type),
  )
    ? (raw.type as StudioSlide["type"])
    : raw.type === "custom"
      ? "custom"
      : "content";
  let sections: StudioSection[];
  if (Array.isArray(raw.sections) && raw.sections.length) {
    sections = raw.sections
      .slice(0, 200)
      .map((section, sectionIndex) =>
        normalizeSection(section, theme, ids, `${id}:section:${sectionIndex}`),
      );
  } else {
    const elements = Array.isArray(raw.elements)
      ? raw.elements
          .slice(0, 2_000)
          .map((element, elementIndex) =>
            normalizeElement(
              element,
              theme,
              ids,
              `${id}:element:${elementIndex}`,
            ),
          )
      : [];
    sections = [
      {
        id: ids.allocate("section", undefined, `${id}:section:default`),
        name: "Content",
        role:
          type === "cover"
            ? "hero"
            : type === "section"
              ? "transition"
              : type === "closing"
                ? "closing"
                : "content",
        blocks: [
          {
            id: ids.allocate("block", undefined, `${id}:block:default`),
            name: "Content",
            kind: "content",
            frame: {
              x: 0,
              y: 0,
              width: STUDIO_CANVAS.width,
              height: STUDIO_CANVAS.height,
            },
            layout: "absolute",
            locked: false,
            visible: true,
            elements,
          },
        ],
        locked: false,
        visible: true,
      },
    ];
  }
  const elements = sections
    .flatMap((section) => section.blocks.flatMap((block) => block.elements))
    .sort(
      (left, right) =>
        left.zIndex - right.zIndex || left.id.localeCompare(right.id),
    );
  const background =
    raw.background === undefined
      ? undefined
      : normalizeFill(raw.background, solidFill(theme.colors.background));
  return {
    originalId,
    slide: {
      id,
      name: safeString(raw.name, `Slide ${index + 1}`, 240),
      type,
      layoutId: safeString(raw.layoutId, layoutIdFor(theme, type), 160),
      masterId:
        raw.masterId === undefined
          ? theme.masters[0]?.id
          : safeString(raw.masterId, theme.masters[0]?.id, 160),
      storySectionId:
        raw.storySectionId === undefined
          ? undefined
          : safeString(raw.storySectionId, "", 160),
      background,
      hidden: safeBoolean(raw.hidden, false),
      notes: safeString(raw.notes, "", 20_000),
      transition: normalizeStudioSlideTransition(raw.transition),
      sections,
      elements,
      legacy:
        raw.legacy === undefined ? undefined : sanitizeJsonValue(raw.legacy),
    },
  };
}

/**
 * Validates and canonicalizes untrusted or persisted Studio JSON. This function
 * intentionally reconstructs known fields instead of merging input objects.
 */
export function normalizeStudioDocument(value: unknown): StudioDocument {
  if (!isRecord(value))
    throw new StudioModelError(
      "INVALID_DOCUMENT",
      "Studio document must be an object.",
    );
  const ids = new IdAllocator();
  const title = safeString(value.title, "Untitled presentation", 240);
  const documentId = ids.allocate("deck", value.id, title);
  const theme = normalizeTheme(value.theme, ids);
  const slideResults = Array.isArray(value.slides)
    ? value.slides
        .slice(0, 500)
        .map((slide, index) => normalizeSlide(slide, theme, ids, index))
    : [];
  if (!slideResults.length) {
    slideResults.push(
      normalizeSlide(
        {
          name: "Untitled slide",
          type: "content",
          layoutId: layoutIdFor(theme, "content"),
          notes: "",
          sections: [],
        },
        theme,
        ids,
        0,
      ),
    );
  }
  const slides = slideResults.map((result) => result.slide);
  const slideIdMap = new Map(
    slideResults.map((result) => [result.originalId, result.slide.id]),
  );
  const rawStorySections = Array.isArray(value.storySections)
    ? value.storySections
    : [];
  const storyCandidates = rawStorySections.slice(0, 200).map((item, index) => {
    const section = isRecord(item) ? item : {};
    const originalId = safeString(section.id);
    return {
      originalId,
      section: {
        id: ids.allocate("story", section.id, `${documentId}:story:${index}`),
        name: safeString(section.name, `Part ${index + 1}`, 160),
        objective:
          section.objective === undefined
            ? undefined
            : safeString(section.objective, "", 2_000),
        slideIds: Array.isArray(section.slideIds)
          ? section.slideIds
              .map(
                (slideId) =>
                  slideIdMap.get(safeString(slideId)) || safeString(slideId),
              )
              .filter((slideId) => slides.some((slide) => slide.id === slideId))
          : [],
      },
    };
  });
  const storyIdMap = new Map<string, string>();
  for (const candidate of storyCandidates) {
    if (candidate.originalId && !storyIdMap.has(candidate.originalId)) {
      storyIdMap.set(candidate.originalId, candidate.section.id);
    }
    storyIdMap.set(candidate.section.id, candidate.section.id);
  }
  const storyOwnerBySlide = new Map<string, string>();
  for (const candidate of storyCandidates) {
    for (const slideId of candidate.section.slideIds) {
      if (!storyOwnerBySlide.has(slideId)) {
        storyOwnerBySlide.set(slideId, candidate.section.id);
      }
    }
  }
  // Newly inserted slides may not appear in a story section's slideIds yet;
  // their explicit storySectionId is the intended destination.
  for (const slide of slides) {
    if (storyOwnerBySlide.has(slide.id)) continue;
    const requestedStoryId = slide.storySectionId
      ? storyIdMap.get(slide.storySectionId)
      : undefined;
    if (requestedStoryId) storyOwnerBySlide.set(slide.id, requestedStoryId);
  }
  const storySections = storyCandidates
    .map((candidate) => ({
      ...candidate.section,
      slideIds: slides
        .filter(
          (slide) => storyOwnerBySlide.get(slide.id) === candidate.section.id,
        )
        .map((slide) => slide.id),
    }))
    .filter((section) => section.slideIds.length);
  const uncoveredSlides = slides.filter(
    (slide) => !storyOwnerBySlide.has(slide.id),
  );
  if (uncoveredSlides.length) {
    const additional = {
      id: ids.allocate("story", undefined, `${documentId}:story:remaining`),
      name: storySections.length ? "Additional slides" : "Presentation",
      objective: undefined,
      slideIds: uncoveredSlides.map((slide) => slide.id),
    };
    storySections.push(additional);
    for (const slide of uncoveredSlides) {
      storyOwnerBySlide.set(slide.id, additional.id);
    }
  }
  for (const slide of slides) {
    slide.storySectionId = storyOwnerBySlide.get(slide.id);
  }

  const brandRaw = isRecord(value.brand) ? value.brand : {};
  const generationRaw = isRecord(value.generation) ? value.generation : {};
  const accessibilityRaw = isRecord(generationRaw.accessibility)
    ? generationRaw.accessibility
    : {};
  const now = new Date().toISOString();
  const legacyRaw = isRecord(value.legacy) ? value.legacy : undefined;
  const document: StudioDocument = {
    schemaVersion: "1.0",
    id: documentId,
    title,
    subtitle:
      value.subtitle === undefined
        ? undefined
        : safeString(value.subtitle, "", 500),
    author:
      value.author === undefined
        ? undefined
        : safeString(value.author, "", 300),
    company:
      value.company === undefined
        ? undefined
        : safeString(value.company, "", 300),
    subject:
      value.subject === undefined
        ? undefined
        : safeString(value.subject, "", 500),
    language: safeString(value.language, "zh-CN", 40),
    createdAt: safeString(value.createdAt, now, 80),
    updatedAt: safeString(value.updatedAt, now, 80),
    canvas: {
      width: isRecord(value.canvas)
        ? safeNumber(value.canvas.width, STUDIO_CANVAS.width, 1, 100)
        : STUDIO_CANVAS.width,
      height: isRecord(value.canvas)
        ? safeNumber(value.canvas.height, STUDIO_CANVAS.height, 1, 100)
        : STUDIO_CANVAS.height,
      unit: "inches",
    },
    theme,
    storySections,
    slides,
    assets: Array.isArray(value.assets)
      ? value.assets.slice(0, 10_000).map((item, index) => {
          const asset = isRecord(item) ? item : {};
          const kind = ["logo", "icon", "font", "data"].includes(
            String(asset.kind),
          )
            ? (asset.kind as "logo" | "icon" | "font" | "data")
            : "image";
          return {
            id: ids.allocate("asset", asset.id, `${documentId}:asset:${index}`),
            kind,
            name: safeString(asset.name, `Asset ${index + 1}`, 240),
            source: normalizeImageSource(asset.source),
            mediaType:
              asset.mediaType === undefined
                ? undefined
                : safeString(asset.mediaType, "", 160),
            width:
              asset.width === undefined
                ? undefined
                : safeNumber(asset.width, 0, 0, 100_000),
            height:
              asset.height === undefined
                ? undefined
                : safeNumber(asset.height, 0, 0, 100_000),
            checksum:
              asset.checksum === undefined
                ? undefined
                : safeString(asset.checksum, "", 500),
            license:
              asset.license === undefined
                ? undefined
                : safeString(asset.license, "", 500),
            attribution:
              asset.attribution === undefined
                ? undefined
                : safeString(asset.attribution, "", 2_000),
            tags: Array.isArray(asset.tags)
              ? asset.tags.slice(0, 100).map((tag) => safeString(tag, "", 80))
              : [],
          };
        })
      : [],
    brand: {
      name:
        brandRaw.name === undefined
          ? undefined
          : safeString(brandRaw.name, "", 240),
      logos: Array.isArray(brandRaw.logos)
        ? brandRaw.logos.slice(0, 100).map((id) => safeString(id, "", 160))
        : [],
      preferredColors: Array.isArray(brandRaw.preferredColors)
        ? brandRaw.preferredColors
            .slice(0, 50)
            .map((color) => safeColor(color, theme.colors.primary))
        : [theme.colors.primary],
      forbiddenColors: Array.isArray(brandRaw.forbiddenColors)
        ? brandRaw.forbiddenColors
            .slice(0, 50)
            .map((color) => safeColor(color, theme.colors.negative))
        : [],
      headingFont:
        brandRaw.headingFont === undefined
          ? undefined
          : safeString(brandRaw.headingFont, "", 160),
      bodyFont:
        brandRaw.bodyFont === undefined
          ? undefined
          : safeString(brandRaw.bodyFont, "", 160),
      voice:
        brandRaw.voice === undefined
          ? undefined
          : safeString(brandRaw.voice, "", 2_000),
      rules: Array.isArray(brandRaw.rules)
        ? brandRaw.rules
            .slice(0, 200)
            .map((rule) => safeString(rule, "", 1_000))
        : [],
    },
    generation: {
      audience: safeString(generationRaw.audience, "General audience", 300),
      purpose: [
        "educate",
        "persuade",
        "sell",
        "recommend",
        "facilitate",
      ].includes(String(generationRaw.purpose))
        ? (generationRaw.purpose as StudioGenerationSettings["purpose"])
        : "inform",
      desiredOutcome: safeString(
        generationRaw.desiredOutcome,
        "Understand the presentation",
        2_000,
      ),
      centralTakeaway: safeString(generationRaw.centralTakeaway, title, 2_000),
      language: safeString(
        generationRaw.language,
        safeString(value.language, "zh-CN"),
        40,
      ),
      tone: safeString(generationRaw.tone, "clear and concise", 500),
      slideCount: Math.round(
        safeNumber(generationRaw.slideCount, slides.length, 1, 500),
      ),
      contentDensity:
        generationRaw.contentDensity === "low" ||
        generationRaw.contentDensity === "high"
          ? generationRaw.contentDensity
          : "balanced",
      visualStyle: safeString(generationRaw.visualStyle, "template-led", 500),
      includeSpeakerNotes: safeBoolean(generationRaw.includeSpeakerNotes, true),
      imageStrategy:
        generationRaw.imageStrategy === "provided" ||
        generationRaw.imageStrategy === "ai"
          ? generationRaw.imageStrategy
          : "placeholder",
      sourcePolicy:
        generationRaw.sourcePolicy === "verified-web" ||
        generationRaw.sourcePolicy === "model-knowledge"
          ? generationRaw.sourcePolicy
          : "provided-only",
      citationStyle:
        generationRaw.citationStyle === "footnote" ||
        generationRaw.citationStyle === "none"
          ? generationRaw.citationStyle
          : "speaker-notes",
      qaThreshold: Math.round(
        safeNumber(generationRaw.qaThreshold, 85, 60, 100),
      ),
      accessibility: {
        minBodyFontSize: safeNumber(
          accessibilityRaw.minBodyFontSize,
          16,
          8,
          72,
        ),
        minContrastRatio: safeNumber(
          accessibilityRaw.minContrastRatio,
          4.5,
          1,
          21,
        ),
        requireAltText: safeBoolean(accessibilityRaw.requireAltText, true),
      },
      provider:
        generationRaw.provider === undefined
          ? undefined
          : safeString(generationRaw.provider, "", 160),
      model:
        generationRaw.model === undefined
          ? undefined
          : safeString(generationRaw.model, "", 160),
      providerHost:
        generationRaw.providerHost === undefined
          ? undefined
          : safeString(generationRaw.providerHost, "", 253),
      skills: Array.isArray(generationRaw.skills)
        ? generationRaw.skills
            .slice(0, 200)
            .map((skill) => safeString(skill, "", 160))
        : [],
      customInstructions:
        generationRaw.customInstructions === undefined
          ? undefined
          : safeString(generationRaw.customInstructions, "", 20_000),
    },
    playback: normalizeStudioPlaybackSettings(value.playback),
    legacy:
      legacyRaw && isRecord(legacyRaw.deck)
        ? {
            deck: sanitizeJsonValue(legacyRaw.deck) as unknown as DeckSpec,
            template: isRecord(legacyRaw.template)
              ? (sanitizeJsonValue(legacyRaw.template) as unknown as Template)
              : undefined,
          }
        : undefined,
  };
  return document;
}

/** Fast canvas projection. The returned objects still belong to the document. */
export function getSlideElements(slide: StudioSlide): StudioElement[] {
  return slide.elements;
}

function legacySlideType(type: StudioSlide["type"]): DeckSlide["type"] {
  if (type === "custom") return "content";
  return type;
}

function cellValue(value: unknown): string {
  if (
    isRecord(value) &&
    (typeof value.value === "string" || typeof value.value === "number")
  )
    return String(value.value);
  return "";
}

function applyElementBinding(target: DeckSlide, element: StudioElement): void {
  const path = element.binding?.path;
  if (!path || !path.startsWith("slide.")) return;
  const scalarText =
    element.type === "text"
      ? element.text
      : element.type === "quote"
        ? element.quote
        : element.type === "metric"
          ? element.value
          : "";
  if (path === "slide.title") target.title = scalarText;
  else if (path === "slide.subtitle") target.subtitle = scalarText;
  else if (path === "slide.body") target.body = scalarText;
  else if (path === "slide.insight") target.insight = scalarText;
  else if (path === "slide.author") target.author = scalarText;
  else if (path === "slide.date") target.date = scalarText;
  else if (path === "slide.callToAction") target.callToAction = scalarText;
  else if (path === "slide.contact") target.contact = scalarText;
  else if (path === "slide.quote" && element.type === "quote") {
    target.quote = element.quote;
    target.quoteAttribution = element.attribution;
  } else if (path === "slide.metric" && element.type === "metric") {
    target.metric = {
      value: element.value,
      label: element.label,
      change: element.change,
      trend: element.trend,
    };
  } else if (path === "slide.chart" && element.type === "chart") {
    target.chart = {
      type: element.chartType === "area" ? "line" : element.chartType,
      categories: [...element.categories],
      series: element.series.map((series) => ({
        name: series.name,
        values: [...series.values],
      })),
      valueSuffix: element.valueSuffix,
      showLegend: element.showLegend,
    };
  } else if (path === "slide.columns" && element.type === "table") {
    target.columns = element.rows.map((row) => ({
      title: cellValue(row.title),
      body: cellValue(row.body) || undefined,
      bullets: cellValue(row.bullets)
        .split("\n")
        .map((item) => item.trim())
        .filter(Boolean),
    }));
  }
}

/**
 * Projects a Studio document back into the legacy DeckSpec consumed by the
 * existing PPTX renderer. Unknown legacy fields are retained from snapshots.
 */
export function studioDocumentToDeckSpec(document: StudioDocument): DeckSpec {
  const normalized = normalizeStudioDocument(document);
  const original = normalized.legacy?.deck
    ? safeClone(normalized.legacy.deck)
    : undefined;
  const slides: DeckSlide[] = normalized.slides.map((slide, index) => {
    const legacy = isRecord(slide.legacy)
      ? (sanitizeJsonValue(slide.legacy) as unknown as DeckSlide)
      : undefined;
    const target: DeckSlide = legacy || {
      id: slide.id,
      type: legacySlideType(slide.type),
      title: slide.name || `Slide ${index + 1}`,
    };
    target.id = target.id || slide.id;
    target.type = target.type || legacySlideType(slide.type);
    target.notes = slide.notes || undefined;

    const contentElements = slide.elements
      .filter((element) =>
        /^slide\.content\.\d+$/.test(element.binding?.path || ""),
      )
      .sort(
        (left, right) =>
          Number(left.binding?.path.split(".").at(-1)) -
          Number(right.binding?.path.split(".").at(-1)),
      );
    const bulletElements = slide.elements
      .filter((element) =>
        /^slide\.bullets\.\d+$/.test(element.binding?.path || ""),
      )
      .sort(
        (left, right) =>
          Number(left.binding?.path.split(".").at(-1)) -
          Number(right.binding?.path.split(".").at(-1)),
      );
    const metricElements = slide.elements
      .filter(
        (element): element is Extract<StudioElement, { type: "metric" }> =>
          element.type === "metric" &&
          /^slide\.metrics\.\d+$/.test(element.binding?.path || ""),
      )
      .sort(
        (left, right) =>
          Number(left.binding?.path.split(".").at(-1)) -
          Number(right.binding?.path.split(".").at(-1)),
      );

    if (contentElements.length || target.content) {
      target.content = contentElements
        .map((element) => (element.type === "text" ? element.text : ""))
        .filter((text) => text.length > 0);
    }
    if (bulletElements.length || target.bullets) {
      target.bullets = bulletElements
        .map((element) => (element.type === "text" ? element.text : ""))
        .filter((text) => text.length > 0);
    }
    if (metricElements.length || target.metrics) {
      target.metrics = metricElements.map((element) => ({
        value: element.value,
        label: element.label,
        change: element.change,
        trend: element.trend,
      }));
    }
    for (const element of slide.elements) applyElementBinding(target, element);
    if (!target.title) target.title = slide.name || `Slide ${index + 1}`;
    return target;
  });
  return {
    ...(original || {}),
    title: normalized.title,
    subtitle: normalized.subtitle,
    author: normalized.author,
    company: normalized.company,
    subject: normalized.subject,
    language: normalized.language,
    slides,
  };
}

interface TargetLocation {
  value: unknown;
  collection?: unknown[];
  index?: number;
  ancestors: Array<{ kind: StudioTarget["kind"]; value: unknown }>;
}

function locateTarget(
  document: StudioDocument,
  target: StudioTarget,
): TargetLocation {
  if (target.kind === "document") return { value: document, ancestors: [] };
  if (target.kind === "theme") return { value: document.theme, ancestors: [] };
  if (!target.id)
    throw new StudioModelError(
      "MISSING_TARGET_ID",
      `Target kind ${target.kind} requires an id.`,
    );
  if (target.kind === "slide") {
    const index = document.slides.findIndex((slide) => slide.id === target.id);
    if (index >= 0)
      return {
        value: document.slides[index],
        collection: document.slides,
        index,
        ancestors: [],
      };
  }
  for (const slide of document.slides) {
    if (target.kind === "section") {
      const index = slide.sections.findIndex(
        (section) => section.id === target.id,
      );
      if (index >= 0)
        return {
          value: slide.sections[index],
          collection: slide.sections,
          index,
          ancestors: [{ kind: "slide", value: slide }],
        };
    }
    for (const section of slide.sections) {
      if (target.kind === "block") {
        const index = section.blocks.findIndex(
          (block) => block.id === target.id,
        );
        if (index >= 0)
          return {
            value: section.blocks[index],
            collection: section.blocks,
            index,
            ancestors: [
              { kind: "slide", value: slide },
              { kind: "section", value: section },
            ],
          };
      }
      for (const block of section.blocks) {
        if (target.kind === "element") {
          const index = block.elements.findIndex(
            (element) => element.id === target.id,
          );
          if (index >= 0)
            return {
              value: block.elements[index],
              collection: block.elements,
              index,
              ancestors: [
                { kind: "slide", value: slide },
                { kind: "section", value: section },
                { kind: "block", value: block },
              ],
            };
        }
      }
    }
  }
  throw new StudioModelError(
    "TARGET_NOT_FOUND",
    `${target.kind} target ${target.id} does not exist.`,
  );
}

function nodeIsLocked(value: unknown): boolean {
  return isRecord(value) && value.locked === true;
}

function assertTargetMutable(
  document: StudioDocument,
  target: StudioTarget,
  options: { allowSelfUnlock?: boolean } = {},
): TargetLocation {
  const location = locateTarget(document, target);
  const lockedAncestor = location.ancestors.find((ancestor) =>
    nodeIsLocked(ancestor.value),
  );
  if (lockedAncestor) {
    throw new StudioModelError(
      "LOCKED_TARGET",
      `${target.kind} target ${target.id ?? document.id} is protected by a locked ${lockedAncestor.kind}.`,
    );
  }
  if (nodeIsLocked(location.value) && !options.allowSelfUnlock) {
    throw new StudioModelError(
      "LOCKED_TARGET",
      `${target.kind} target ${target.id ?? document.id} is locked.`,
    );
  }
  return location;
}

function assertPath(path: string[]): void {
  if (!Array.isArray(path) || !path.length || path.length > 16) {
    throw new StudioModelError(
      "INVALID_PATH",
      "Update path must contain between 1 and 16 segments.",
    );
  }
  for (const segment of path) {
    if (!SAFE_KEY.test(segment) || DANGEROUS_KEYS.has(segment)) {
      throw new StudioModelError(
        "UNSAFE_PATH",
        `Unsafe update path segment: ${segment}`,
      );
    }
  }
  if (
    [
      "id",
      "type",
      "schemaVersion",
      "slides",
      "sections",
      "blocks",
      "elements",
    ].includes(path[0])
  ) {
    throw new StudioModelError(
      "STRUCTURAL_UPDATE",
      `Use a structural operation instead of updating ${path[0]}.`,
    );
  }
}

function setPath(target: unknown, path: string[], value: JsonValue): void {
  if (!isRecord(target))
    throw new StudioModelError(
      "INVALID_TARGET",
      "Update target must be an object.",
    );
  assertPath(path);
  let cursor: Record<string, unknown> = target;
  for (let index = 0; index < path.length - 1; index += 1) {
    const segment = path[index];
    const existing = cursor[segment];
    if (!isRecord(existing)) cursor[segment] = {};
    cursor = cursor[segment] as Record<string, unknown>;
  }
  cursor[path[path.length - 1]] = sanitizeJsonValue(value);
}

function clampIndex(index: unknown, length: number): number {
  return Math.max(
    0,
    Math.min(length, Math.round(safeNumber(index, length, 0, length))),
  );
}

function childCollection(
  document: StudioDocument,
  parent: StudioTarget,
): { collection: unknown[]; accepts: StudioTarget["kind"] } {
  const location = locateTarget(document, parent);
  if (parent.kind === "document")
    return { collection: document.slides, accepts: "slide" };
  if (parent.kind === "slide")
    return {
      collection: (location.value as StudioSlide).sections,
      accepts: "section",
    };
  if (parent.kind === "section")
    return {
      collection: (location.value as StudioSection).blocks,
      accepts: "block",
    };
  if (parent.kind === "block")
    return {
      collection: (location.value as StudioBlock).elements,
      accepts: "element",
    };
  throw new StudioModelError(
    "INVALID_PARENT",
    `${parent.kind} cannot contain inserted Studio nodes.`,
  );
}

function assertInsertedNode(
  value: JsonValue,
  expected: StudioTarget["kind"],
): void {
  if (!isRecord(value))
    throw new StudioModelError(
      "INVALID_INSERT",
      `Inserted ${expected} must be an object.`,
    );
  const valid =
    expected === "element"
      ? ELEMENT_TYPES.has(String(value.type)) && isRecord(value.frame)
      : expected === "block"
        ? Array.isArray(value.elements)
        : expected === "section"
          ? Array.isArray(value.blocks)
          : expected === "slide"
            ? Array.isArray(value.sections) || Array.isArray(value.elements)
            : false;
  if (!valid)
    throw new StudioModelError(
      "TYPE_MISMATCH",
      `Inserted value is not a valid ${expected}.`,
    );
}

function remapIds(
  value: JsonValue,
  seed: string,
  rootId?: string,
  isRoot = true,
): JsonValue {
  if (Array.isArray(value))
    return value.map((item, index) =>
      remapIds(item, `${seed}:${index}`, undefined, false),
    );
  if (!isRecord(value)) return value;
  const output: Record<string, JsonValue> = {};
  for (const [key, item] of Object.entries(value)) {
    if (key === "id" && typeof item === "string") {
      output.id =
        isRoot && rootId ? rootId : createStableId("copy", `${seed}:${item}`);
    } else {
      output[key] = remapIds(
        item as JsonValue,
        `${seed}:${key}`,
        undefined,
        false,
      );
    }
  }
  return output;
}

function assertOperation(operation: StudioOperation): void {
  if (
    !operation ||
    !SAFE_KEY.test(operation.id) ||
    DANGEROUS_KEYS.has(operation.id)
  ) {
    throw new StudioModelError(
      "INVALID_OPERATION",
      "Every operation requires a safe, stable id.",
    );
  }
}

function findSlide(document: StudioDocument, slideId: string): StudioSlide {
  const slide = document.slides.find((candidate) => candidate.id === slideId);
  if (!slide)
    throw new StudioModelError(
      "SLIDE_NOT_FOUND",
      `Slide ${slideId} does not exist.`,
    );
  return slide;
}

function selectedElements(
  document: StudioDocument,
  slideId: string,
  elementIds: string[],
): StudioElement[] {
  const wanted = new Set(elementIds);
  return resolveStudioSlideScene(document, findSlide(document, slideId))
    .elements.filter(
      (entry) =>
        entry.source === "slide" &&
        !entry.effectiveLocked &&
        wanted.has(entry.element.id),
    )
    .map((entry) => entry.element);
}

function arrangedFrames(
  frame: StudioFrame,
  count: number,
  mode: "horizontal" | "vertical" | "grid",
): StudioFrame[] {
  if (count <= 0) return [];
  const padding = Math.max(
    0,
    Math.min(0.18, frame.width * 0.04, frame.height * 0.04),
  );
  const gap = Math.max(
    0.04,
    Math.min(0.16, frame.width * 0.02, frame.height * 0.03),
  );
  const inner = {
    x: frame.x + padding,
    y: frame.y + padding,
    width: Math.max(0.05, frame.width - padding * 2),
    height: Math.max(0.05, frame.height - padding * 2),
  };
  const columns =
    mode === "horizontal"
      ? count
      : mode === "vertical"
        ? 1
        : Math.max(1, Math.ceil(Math.sqrt(count)));
  const rows = Math.max(1, Math.ceil(count / columns));
  const cellWidth = Math.max(
    0.05,
    (inner.width - gap * Math.max(0, columns - 1)) / columns,
  );
  const cellHeight = Math.max(
    0.05,
    (inner.height - gap * Math.max(0, rows - 1)) / rows,
  );
  return Array.from({ length: count }, (_, index) => ({
    x: inner.x + (index % columns) * (cellWidth + gap),
    y: inner.y + Math.floor(index / columns) * (cellHeight + gap),
    width: cellWidth,
    height: cellHeight,
  }));
}

function arrangeBlockElements(block: StudioBlock): void {
  if (block.layout === "absolute") return;
  const elements = block.elements
    .filter((element) => !element.locked)
    .sort(
      (left, right) =>
        left.zIndex - right.zIndex || left.id.localeCompare(right.id),
    );
  const frames = arrangedFrames(block.frame, elements.length, block.layout);
  elements.forEach((element, index) => {
    element.frame = frames[index];
  });
}

function transformBlockElements(
  block: StudioBlock,
  previousFrame: StudioFrame,
): void {
  const nextFrame = normalizeFrame(block.frame, previousFrame);
  block.frame = nextFrame;
  if (block.layout !== "absolute") {
    arrangeBlockElements(block);
    return;
  }
  const scaleX = nextFrame.width / Math.max(0.01, previousFrame.width);
  const scaleY = nextFrame.height / Math.max(0.01, previousFrame.height);
  for (const element of block.elements) {
    if (element.locked) continue;
    element.frame = {
      x: nextFrame.x + (element.frame.x - previousFrame.x) * scaleX,
      y: nextFrame.y + (element.frame.y - previousFrame.y) * scaleY,
      width: Math.max(0.01, element.frame.width * scaleX),
      height: Math.max(0.01, element.frame.height * scaleY),
    };
  }
}

function elementLayoutRoles(
  element: StudioElement,
): StudioLayout["regions"][number]["role"][] {
  if (element.role === "deck-title" || element.role === "slide-title")
    return ["title", "body", "custom"];
  if (element.role === "caption") return ["footer", "body", "custom"];
  if (element.type === "image" || element.type === "icon")
    return ["media", "body", "custom"];
  if (["chart", "table", "metric"].includes(element.type))
    return ["data", "body", "custom"];
  return ["body", "custom", "media", "data"];
}

function boundsOfElements(elements: readonly StudioElement[]): StudioFrame | undefined {
  if (!elements.length) return undefined;
  const left = Math.min(...elements.map((element) => element.frame.x));
  const top = Math.min(...elements.map((element) => element.frame.y));
  const right = Math.max(
    ...elements.map((element) => element.frame.x + element.frame.width),
  );
  const bottom = Math.max(
    ...elements.map((element) => element.frame.y + element.frame.height),
  );
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function applySlideLayout(
  document: StudioDocument,
  slide: StudioSlide,
  layoutId: string,
): void {
  const layout = document.theme.layouts.find((item) => item.id === layoutId);
  if (!layout)
    throw new StudioModelError(
      "LAYOUT_NOT_FOUND",
      `Layout ${layoutId} does not exist in the active theme.`,
    );
  slide.layoutId = layout.id;
  if (layout.masterId) slide.masterId = layout.masterId;

  const assignments = new Map<
    string,
    { region: StudioLayout["regions"][number]; elements: StudioElement[] }
  >();
  for (const region of layout.regions) {
    assignments.set(region.id, { region, elements: [] });
  }
  for (const section of slide.sections) {
    if (section.locked) continue;
    for (const block of section.blocks) {
      if (block.locked) continue;
      for (const element of block.elements) {
        if (element.locked || element.role === "background") continue;
        const roles = elementLayoutRoles(element);
        const candidates = layout.regions.filter(
          (region) =>
            region.accepts.includes(element.type) && roles.includes(region.role),
        );
        const fallback = layout.regions.filter((region) =>
          region.accepts.includes(element.type),
        );
        const selected = (candidates.length ? candidates : fallback).sort(
          (left, right) => {
            const leftRole = roles.indexOf(left.role);
            const rightRole = roles.indexOf(right.role);
            return (
              (leftRole < 0 ? 99 : leftRole) -
                (rightRole < 0 ? 99 : rightRole) ||
              (assignments.get(left.id)?.elements.length ?? 0) -
                (assignments.get(right.id)?.elements.length ?? 0)
            );
          },
        )[0];
        if (selected) assignments.get(selected.id)?.elements.push(element);
      }
    }
  }
  for (const { region, elements } of assignments.values()) {
    const mode =
      region.role === "data" || region.role === "media"
        ? "grid"
        : "vertical";
    const frames = arrangedFrames(region.frame, elements.length, mode);
    elements.forEach((element, index) => {
      element.frame = frames[index];
    });
  }

  // Applying a user-registered layout happens after commercial composition.
  // Preserve the layout's semantic regions, but do not let a shallow title
  // region reintroduce PowerPoint clipping. Tight headline leading is a
  // conventional treatment and lets a two-line commercial title fit before
  // the next region without lowering the 35pt accessibility floor.
  const commercialTitle = composedSlideElements(slide).find(
    (element): element is StudioTextElement =>
      element.type === "text" &&
      element.role === "slide-title" &&
      Boolean(element.metadata?.commercialLayout),
  );
  if (commercialTitle) {
    const currentLines = estimatedTextLines(
      commercialTitle.text,
      commercialTitle.textStyle,
      commercialTitle.frame.width,
    );
    const currentRequiredHeight =
      (currentLines *
        commercialTitle.textStyle.fontSize *
        (commercialTitle.textStyle.lineHeight || 1.16)) /
      72;
    if (commercialTitle.frame.height + 0.001 < currentRequiredHeight) {
      commercialTitle.textStyle.fontSize = Math.max(
        35,
        Math.min(commercialTitle.textStyle.fontSize, 35),
      );
      commercialTitle.textStyle.lineHeight = Math.min(
        commercialTitle.textStyle.lineHeight || 1.16,
        0.98,
      );
      const fittedLines = estimatedTextLines(
        commercialTitle.text,
        commercialTitle.textStyle,
        commercialTitle.frame.width,
      );
      commercialTitle.textStyle.maxLines = Math.max(
        commercialTitle.textStyle.maxLines ?? 1,
        fittedLines,
      );
      commercialTitle.frame.height = Math.max(
        commercialTitle.frame.height,
        (fittedLines *
          commercialTitle.textStyle.fontSize *
          commercialTitle.textStyle.lineHeight) /
          72 +
          0.01,
      );
    }
  }
  for (const section of slide.sections) {
    if (section.locked) continue;
    for (const block of section.blocks) {
      if (block.locked) continue;
      const bounds = boundsOfElements(block.elements);
      if (bounds) block.frame = bounds;
    }
  }
}

function harmonizeShapeKind(
  element: StudioElement,
  previousShape: unknown,
  theme: StudioTheme,
): void {
  if (element.type !== "shape") return;
  element.style ??= {};
  if (element.shape === "line") {
    element.style.fill = { type: "none", opacity: 0 };
    if (!element.style.stroke || element.style.stroke.width <= 0) {
      element.style.stroke = {
        color: theme.colors.text,
        width: 1.5,
        opacity: 1,
        dash: "solid",
      };
    }
    return;
  }
  if (
    previousShape === "line" &&
    (!element.style.fill || element.style.fill.type === "none")
  ) {
    element.style.fill = {
      type: "solid",
      color: theme.colors.primary,
      opacity: 1,
    };
  }
}

function applyAlignment(
  document: StudioDocument,
  operation: Extract<StudioOperation, { type: "align" }>,
): void {
  const elements = selectedElements(
    document,
    operation.slideId,
    operation.elementIds,
  );
  if (elements.length < 2) return;
  const left = Math.min(...elements.map((element) => element.frame.x));
  const top = Math.min(...elements.map((element) => element.frame.y));
  const right = Math.max(
    ...elements.map((element) => element.frame.x + element.frame.width),
  );
  const bottom = Math.max(
    ...elements.map((element) => element.frame.y + element.frame.height),
  );
  for (const element of elements) {
    if (operation.alignment === "left") element.frame.x = left;
    else if (operation.alignment === "center-x")
      element.frame.x = (left + right - element.frame.width) / 2;
    else if (operation.alignment === "right")
      element.frame.x = right - element.frame.width;
    else if (operation.alignment === "top") element.frame.y = top;
    else if (operation.alignment === "center-y")
      element.frame.y = (top + bottom - element.frame.height) / 2;
    else element.frame.y = bottom - element.frame.height;
  }
}

function applyDistribution(
  document: StudioDocument,
  operation: Extract<StudioOperation, { type: "distribute" }>,
): void {
  const elements = selectedElements(
    document,
    operation.slideId,
    operation.elementIds,
  ).sort((left, right) =>
    operation.axis === "horizontal"
      ? left.frame.x - right.frame.x
      : left.frame.y - right.frame.y,
  );
  if (elements.length < 3) return;
  if (operation.axis === "horizontal") {
    const first = elements[0];
    const last = elements[elements.length - 1];
    const gap =
      operation.gap === undefined
        ? (last.frame.x +
            last.frame.width -
            first.frame.x -
            elements.reduce((sum, element) => sum + element.frame.width, 0)) /
          (elements.length - 1)
        : safeNumber(operation.gap, 0, -100, 100);
    let cursor = first.frame.x + first.frame.width + gap;
    for (let index = 1; index < elements.length - 1; index += 1) {
      elements[index].frame.x = cursor;
      cursor += elements[index].frame.width + gap;
    }
  } else {
    const first = elements[0];
    const last = elements[elements.length - 1];
    const gap =
      operation.gap === undefined
        ? (last.frame.y +
            last.frame.height -
            first.frame.y -
            elements.reduce((sum, element) => sum + element.frame.height, 0)) /
          (elements.length - 1)
        : safeNumber(operation.gap, 0, -100, 100);
    let cursor = first.frame.y + first.frame.height + gap;
    for (let index = 1; index < elements.length - 1; index += 1) {
      elements[index].frame.y = cursor;
      cursor += elements[index].frame.height + gap;
    }
  }
}

function performOperation(
  document: StudioDocument,
  operation: StudioOperation,
  batch?: { explicitRunsTargets: ReadonlySet<string> },
): StudioDocument {
  assertOperation(operation);
  if (operation.type === "restore-document")
    return normalizeStudioDocument(operation.snapshot);
  if (operation.type === "update") {
    assertPath(operation.path);
    const unlocksSelf =
      operation.path.length === 1 &&
      operation.path[0] === "locked" &&
      operation.value === false;
    const location = assertTargetMutable(document, operation.target, {
      allowSelfUnlock: unlocksSelf,
    });
    const target = location.value;
    const previousBlockFrame =
      operation.target.kind === "block" &&
      isRecord(target) &&
      isRecord(target.frame)
        ? normalizeFrame(target.frame, {
            x: 0,
            y: 0,
            width: document.canvas.width,
            height: document.canvas.height,
          })
        : undefined;
    const previousShape =
      operation.target.kind === "element" &&
      isRecord(target) &&
      target.type === "shape"
        ? target.shape
        : undefined;
    if (
      operation.target.kind === "slide" &&
      operation.path.length === 1 &&
      operation.path[0] === "layoutId" &&
      typeof operation.value === "string"
    ) {
      applySlideLayout(document, target as StudioSlide, operation.value);
    } else {
      setPath(target, operation.path, operation.value);
    }
    if (
      operation.target.kind === "block" &&
      previousBlockFrame &&
      isRecord(target)
    ) {
      const block = target as unknown as StudioBlock;
      if (operation.path[0] === "frame") {
        transformBlockElements(block, previousBlockFrame);
      } else if (operation.path.length === 1 && operation.path[0] === "layout") {
        block.layout = ["horizontal", "vertical", "grid"].includes(
          String(block.layout),
        )
          ? block.layout
          : "absolute";
        arrangeBlockElements(block);
      }
    }
    if (
      operation.target.kind === "element" &&
      operation.path.length === 1 &&
      operation.path[0] === "shape" &&
      isRecord(target)
    ) {
      harmonizeShapeKind(
        target as unknown as StudioElement,
        previousShape,
        document.theme,
      );
    }
    if (
      operation.target.kind === "element" &&
      operation.target.id &&
      operation.path.length === 1 &&
      operation.path[0] === "text" &&
      !batch?.explicitRunsTargets.has(operation.target.id) &&
      isRecord(target) &&
      target.type === "text"
    ) {
      delete target.runs;
    }
  } else if (operation.type === "insert") {
    assertTargetMutable(document, operation.parent);
    const { collection, accepts } = childCollection(document, operation.parent);
    const value = sanitizeJsonValue(operation.value);
    assertInsertedNode(value, accepts);
    collection.splice(clampIndex(operation.index, collection.length), 0, value);
  } else if (operation.type === "remove") {
    const location = assertTargetMutable(document, operation.target);
    if (!location.collection || location.index === undefined)
      throw new StudioModelError(
        "INVALID_REMOVE",
        "This target cannot be removed.",
      );
    if (operation.target.kind === "slide" && document.slides.length === 1)
      throw new StudioModelError(
        "LAST_SLIDE",
        "A presentation must keep at least one slide.",
      );
    if (
      operation.target.kind === "section" &&
      location.collection.length === 1
    )
      throw new StudioModelError(
        "LAST_SECTION",
        "A slide must keep at least one editable section.",
      );
    if (
      operation.target.kind === "block" &&
      location.collection.length === 1
    )
      throw new StudioModelError(
        "LAST_BLOCK",
        "A section must keep at least one editable block.",
      );
    location.collection.splice(location.index, 1);
  } else if (operation.type === "duplicate") {
    const location = assertTargetMutable(document, operation.target);
    if (!location.collection || location.index === undefined)
      throw new StudioModelError(
        "INVALID_DUPLICATE",
        "This target cannot be duplicated.",
      );
    const copy = remapIds(
      sanitizeJsonValue(location.value),
      operation.id,
      operation.newId,
    );
    location.collection.splice(
      clampIndex(
        operation.index ?? location.index + 1,
        location.collection.length,
      ),
      0,
      copy,
    );
  } else if (operation.type === "move") {
    const source = assertTargetMutable(document, operation.target);
    if (!source.collection || source.index === undefined)
      throw new StudioModelError(
        "INVALID_MOVE",
        "This target cannot be moved.",
      );
    if (
      (operation.target.kind === "section" ||
        operation.target.kind === "block") &&
      source.collection.length === 1
    )
      throw new StudioModelError(
        operation.target.kind === "section" ? "LAST_SECTION" : "LAST_BLOCK",
        operation.target.kind === "section"
          ? "A slide must keep at least one editable section."
          : "A section must keep at least one editable block.",
      );
    assertTargetMutable(document, operation.parent);
    const destination = childCollection(document, operation.parent);
    if (destination.accepts !== operation.target.kind)
      throw new StudioModelError(
        "TYPE_MISMATCH",
        `${operation.parent.kind} cannot contain ${operation.target.kind}.`,
      );
    const value = source.collection[source.index];
    source.collection.splice(source.index, 1);
    destination.collection.splice(
      clampIndex(operation.index, destination.collection.length),
      0,
      value,
    );
  } else if (operation.type === "reorder") {
    const location = assertTargetMutable(document, operation.target);
    if (!location.collection || location.index === undefined)
      throw new StudioModelError(
        "INVALID_REORDER",
        "This target cannot be reordered.",
      );
    const [value] = location.collection.splice(location.index, 1);
    location.collection.splice(
      clampIndex(operation.index, location.collection.length),
      0,
      value,
    );
  } else if (operation.type === "align") {
    applyAlignment(document, operation);
  } else if (operation.type === "distribute") {
    applyDistribution(document, operation);
  }
  return normalizeStudioDocument(document);
}

/**
 * Atomically applies serializable operations to an immutable input. The
 * returned restore operation is a complete inverse suitable for undo/redo.
 */
export function applyStudioOperations(
  document: StudioDocument,
  operations: readonly StudioOperation[],
): StudioOperationResult {
  if (!Array.isArray(operations))
    throw new StudioModelError(
      "INVALID_OPERATIONS",
      "Operations must be an array.",
    );
  const snapshot = normalizeStudioDocument(document);
  let next = normalizeStudioDocument(snapshot);
  const appliedOperationIds: string[] = [];
  const boundedOperations = operations.slice(0, 5_000);
  const explicitRunsTargets = new Set(
    boundedOperations
      .filter(
        (
          operation,
        ): operation is Extract<StudioOperation, { type: "update" }> =>
          operation.type === "update" &&
          operation.target.kind === "element" &&
          Boolean(operation.target.id) &&
          operation.path[0] === "runs",
      )
      .map((operation) => operation.target.id as string),
  );
  try {
    for (const operation of boundedOperations) {
      next = performOperation(next, safeClone(operation), {
        explicitRunsTargets,
      });
      appliedOperationIds.push(operation.id);
    }
  } catch (error) {
    if (error instanceof StudioModelError) throw error;
    throw new StudioModelError(
      "OPERATION_FAILED",
      error instanceof Error ? error.message : "Studio operation failed.",
    );
  }
  next.updatedAt = new Date().toISOString();
  return {
    document: next,
    inverseOperations: [
      {
        id: createStableId("undo", appliedOperationIds.join(":") || "noop"),
        type: "restore-document",
        actor: "system",
        label: "Undo operation batch",
        snapshot,
      },
    ],
    snapshot,
    appliedOperationIds,
  };
}

function parseRgb(
  color: string | undefined,
): [number, number, number] | undefined {
  if (!color) return undefined;
  let value = color.replace(/^#/, "").trim();
  if (/^[0-9A-Fa-f]{3}$/.test(value))
    value = value
      .split("")
      .map((character) => character + character)
      .join("");
  if (!/^[0-9A-Fa-f]{6}$/.test(value)) return undefined;
  return [
    Number.parseInt(value.slice(0, 2), 16),
    Number.parseInt(value.slice(2, 4), 16),
    Number.parseInt(value.slice(4, 6), 16),
  ];
}

function luminance(color: string | undefined): number | undefined {
  const rgb = parseRgb(color);
  if (!rgb) return undefined;
  const values = rgb.map((channel) => {
    const normalized = channel / 255;
    return normalized <= 0.03928
      ? normalized / 12.92
      : ((normalized + 0.055) / 1.055) ** 2.4;
  });
  return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722;
}

export function contrastRatio(
  foreground: string,
  background: string,
): number | undefined {
  const foregroundLuminance = luminance(foreground);
  const backgroundLuminance = luminance(background);
  if (foregroundLuminance === undefined || backgroundLuminance === undefined)
    return undefined;
  const lighter = Math.max(foregroundLuminance, backgroundLuminance);
  const darker = Math.min(foregroundLuminance, backgroundLuminance);
  return (lighter + 0.05) / (darker + 0.05);
}

function issue(
  code: StudioQaIssue["code"],
  severity: StudioQaIssue["severity"],
  message: string,
  slideId: string,
  elementId?: string,
  details?: Record<string, JsonValue>,
): StudioQaIssue {
  return {
    id: createStableId(
      "qa",
      `${slideId}:${elementId || "slide"}:${code}:${message}`,
    ),
    code,
    severity,
    message,
    slideId,
    elementId,
    details,
  };
}

function elementTextSamples(
  element: StudioElement,
): Array<{ text: string; style: StudioTextStyle; label: string }> {
  if (element.type === "text")
    return [{ text: element.text, style: element.textStyle, label: "text" }];
  if (element.type === "shape" && element.text && element.textStyle)
    return [
      { text: element.text, style: element.textStyle, label: "shape text" },
    ];
  if (element.type === "quote") {
    return [
      { text: element.quote, style: element.quoteStyle, label: "quote" },
      ...(element.attribution && element.attributionStyle
        ? [
            {
              text: element.attribution,
              style: element.attributionStyle,
              label: "attribution",
            },
          ]
        : []),
    ];
  }
  if (element.type === "metric") {
    return [
      { text: element.value, style: element.valueStyle, label: "metric value" },
      { text: element.label, style: element.labelStyle, label: "metric label" },
    ];
  }
  return [];
}

function emptyElement(element: StudioElement): boolean {
  if (element.type === "text")
    return (
      !element.text.trim() && !element.runs?.some((run) => run.text.trim())
    );
  if (element.type === "shape") return false;
  if (element.type === "image") return !element.source && !element.assetId;
  if (element.type === "icon") return !element.icon && !element.svg;
  if (element.type === "chart")
    return (
      !element.categories.length ||
      !element.series.length ||
      element.series.every((series) => !series.values.length)
    );
  if (element.type === "table")
    return !element.columns.length || !element.rows.length;
  if (element.type === "timeline") return !element.items.length;
  if (element.type === "metric")
    return !element.value.trim() && !element.label.trim();
  return !element.quote.trim();
}

function elementEvidenceText(element: StudioElement): string {
  const samples = elementTextSamples(element).map((sample) => sample.text);
  if (element.type === "chart") {
    samples.push(
      ...element.categories,
      ...element.series.flatMap((series) => [
        series.name,
        ...series.values.map(String),
      ]),
    );
  } else if (element.type === "table") {
    samples.push(
      ...element.columns.map((column) => column.label),
      ...element.rows.flatMap((row) =>
        Object.values(row).map((cell) => String(cell.value)),
      ),
    );
  } else if (element.type === "timeline") {
    samples.push(
      ...element.items.flatMap((item) => [
        item.label,
        item.date || "",
        item.description || "",
      ]),
    );
  }
  return samples.join(" ");
}

function canonicalQaColor(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().replace(/^#/, "").toUpperCase();
  if (/^[0-9A-F]{3}$/.test(normalized)) {
    return normalized
      .split("")
      .map((character) => character.repeat(2))
      .join("");
  }
  if (/^[0-9A-F]{6}(?:[0-9A-F]{2})?$/.test(normalized)) {
    return normalized.slice(0, 6);
  }
  return undefined;
}

function elementColors(element: StudioElement): string[] {
  const colors: Array<string | undefined> = [
    element.style?.fill?.color,
    ...(element.style?.fill?.gradient?.stops.map((stop) => stop.color) ?? []),
    element.style?.stroke?.color,
    element.style?.shadow?.color,
  ];
  for (const sample of elementTextSamples(element))
    colors.push(sample.style.color);
  if (element.type === "icon") colors.push(element.color);
  if (element.type === "chart") {
    colors.push(...element.series.map((series) => series.color));
  }
  if (element.type === "table") {
    for (const row of element.rows) {
      for (const cell of Object.values(row)) {
        colors.push(cell.style?.color, cell.style?.fill);
      }
    }
  }
  return colors
    .map(canonicalQaColor)
    .filter((color): color is string => Boolean(color));
}

function intersectionRatio(
  left: StudioElement,
  right: StudioElement,
  leftFrame: StudioFrame = left.frame,
  rightFrame: StudioFrame = right.frame,
): number {
  const x = Math.max(
    0,
    Math.min(
      leftFrame.x + leftFrame.width,
      rightFrame.x + rightFrame.width,
    ) - Math.max(leftFrame.x, rightFrame.x),
  );
  const y = Math.max(
    0,
    Math.min(
      leftFrame.y + leftFrame.height,
      rightFrame.y + rightFrame.height,
    ) - Math.max(leftFrame.y, rightFrame.y),
  );
  const intersection = x * y;
  if (!intersection) return 0;
  const smallerArea = Math.min(
    leftFrame.width * leftFrame.height,
    rightFrame.width * rightFrame.height,
  );
  return smallerArea > 0 ? intersection / smallerArea : 0;
}

function effectiveBackground(
  background: StudioFill | undefined,
  element: StudioElement,
  theme: StudioTheme,
): string {
  const ownFill =
    element.style?.fill?.type === "solid"
      ? element.style.fill.color
      : undefined;
  const sceneFill = background?.type === "solid" ? background.color : undefined;
  return ownFill || sceneFill || theme.colors.background;
}

function textCapacity(element: StudioElement, style: StudioTextStyle): number {
  const averageGlyphWidth = Math.max(1, style.fontSize * 0.58);
  const lineHeightPoints = Math.max(
    1,
    style.fontSize * (style.lineHeight || 1.16),
  );
  const columns = Math.max(1, style.columns || 1);
  const charactersPerLine = Math.max(
    1,
    Math.floor((element.frame.width * 72) / columns / averageGlyphWidth),
  );
  const lines = Math.max(
    1,
    Math.floor((element.frame.height * 72) / lineHeightPoints),
  );
  return charactersPerLine * lines * columns;
}

function glyphWidthEm(character: string): number {
  if (/\s/u.test(character)) return 0.32;
  if (/[⺀-鿿가-힯豈-﫿！-｠]/u.test(character))
    return 0.95;
  if (/\p{Extended_Pictographic}/u.test(character)) return 1;
  if (/[A-Z]/u.test(character)) return 0.62;
  if (/[a-z0-9]/u.test(character)) return 0.52;
  return 0.42;
}

/** Estimate PowerPoint wrapping at the declared size. CJK glyphs are close to
 * full-em while Latin prose averages roughly half-em. Export currently uses
 * zero text-box margins, so the whole frame width is available. */
function estimatedRenderedLineCount(
  text: string,
  element: StudioElement,
  style: StudioTextStyle,
): number {
  const columns = Math.max(1, Math.round(style.columns || 1));
  const availableWidthPoints = Math.max(
    1,
    (element.frame.width * 72) / columns,
  );
  const capacityEm = Math.max(0.5, availableWidthPoints / style.fontSize);
  const letterSpacingEm = Math.max(0, style.letterSpacing ?? 0) /
    Math.max(1, style.fontSize);
  const weightMultiplier = style.bold ? 1.04 : 1;
  let wrappedLines = 0;
  for (const explicitLine of text.replace(/\r\n?/gu, "\n").split("\n")) {
    let widthEm = 0;
    for (const character of explicitLine) {
      widthEm += (glyphWidthEm(character) + letterSpacingEm) * weightMultiplier;
    }
    wrappedLines += Math.max(1, Math.ceil(widthEm / capacityEm));
  }
  return Math.max(1, Math.ceil(wrappedLines / columns));
}

function estimatedCommercialTextFrame(
  element: StudioElement,
  commercialQualityGate: boolean,
): StudioFrame {
  if (
    !commercialQualityGate ||
    (element.role !== "deck-title" && element.role !== "slide-title")
  ) {
    return element.frame;
  }
  let requiredHeight = element.frame.height;
  let verticalAlign: StudioTextStyle["verticalAlign"] = "top";
  for (const sample of elementTextSamples(element)) {
    if (!sample.text.trim()) continue;
    const lines = estimatedRenderedLineCount(sample.text, element, sample.style);
    const height =
      (lines * sample.style.fontSize * (sample.style.lineHeight || 1.16)) / 72;
    if (height > requiredHeight) {
      requiredHeight = height;
      verticalAlign = sample.style.verticalAlign ?? "top";
    }
  }
  const overflow = Math.max(0, requiredHeight - element.frame.height);
  if (!overflow) return element.frame;
  return {
    ...element.frame,
    y:
      verticalAlign === "bottom"
        ? element.frame.y - overflow
        : verticalAlign === "middle"
          ? element.frame.y - overflow / 2
          : element.frame.y,
    height: requiredHeight,
  };
}

function rotatedBounds(element: StudioElement): StudioFrame {
  const radians = (element.rotation * Math.PI) / 180;
  const cosine = Math.abs(Math.cos(radians));
  const sine = Math.abs(Math.sin(radians));
  const width = element.frame.width * cosine + element.frame.height * sine;
  const height = element.frame.width * sine + element.frame.height * cosine;
  const centerX = element.frame.x + element.frame.width / 2;
  const centerY = element.frame.y + element.frame.height / 2;
  return {
    x: centerX - width / 2,
    y: centerY - height / 2,
    width,
    height,
  };
}

function tableUsesDetailedStyling(
  element: Extract<StudioElement, { type: "table" }>,
): boolean {
  return (
    element.columns.some((column) => column.width !== undefined) ||
    element.rows.some((row) =>
      Object.values(row).some(
        (cell) => cell.style && Object.keys(cell.style).length > 0,
      ),
    )
  );
}

function tableUsesUnsupportedCellExportStyling(
  element: Extract<StudioElement, { type: "table" }>,
): boolean {
  return element.rows.some((row) =>
    Object.values(row).some((cell) => {
      const style = cell.style;
      return Boolean(
        style &&
          (style.letterSpacing !== undefined ||
            style.lineHeight !== undefined ||
            style.paragraphSpacing !== undefined ||
            style.list !== undefined ||
            style.columns !== undefined ||
            style.maxLines !== undefined ||
            style.overflow !== undefined),
      );
    }),
  );
}

function nativeObjectStyleIsNotExported(element: StudioElement): boolean {
  if (element.type !== "chart" && element.type !== "table") return false;
  const style = element.style;
  return Boolean(
    (style?.fill && style.fill.type !== "none") ||
      (style?.stroke && style.stroke.width > 0 && element.type === "chart") ||
      style?.shadow ||
      style?.cornerRadius ||
      (style?.blendMode && style.blendMode !== "normal"),
  );
}

const COMMERCIAL_TEMPLATE_STYLES = new Set([
  "aurora",
  "midnight",
  "editorial",
  "blueprint",
]);

/**
 * Strict commercial gates are deliberately opt-in. Imported, repository and
 * personal templates may contain faithful source geometry that does not use
 * our built-in grid, so they retain the generic compatibility checks below.
 */
function usesCommercialQualityGate(document: StudioDocument): boolean {
  const template = document.legacy?.template;
  if (
    template?.source.kind === "built-in" &&
    COMMERCIAL_TEMPLATE_STYLES.has(template.style)
  ) {
    return true;
  }
  return (
    document.theme.metadata?.visualComposer ===
      "commercial-layout-system-v2" &&
    document.theme.metadata?.templateSourceKind === "built-in" &&
    COMMERCIAL_TEMPLATE_STYLES.has(
      String(document.theme.metadata?.visualProfile ?? ""),
    )
  );
}

function isCommercialSafeAreaElement(element: StudioElement): boolean {
  if (element.role === "background" || element.role === "decorative")
    return false;
  return (
    [
      "deck-title",
      "slide-title",
      "subtitle",
      "body",
      "caption",
      "data",
    ].includes(element.role ?? "") ||
    ["chart", "table", "timeline", "metric", "quote"].includes(element.type)
  );
}

const PRODUCTION_COPY_PATTERNS: Array<{
  label: string;
  pattern: RegExp;
}> = [
  {
    label: "generic slide-purpose instruction",
    pattern: /(?:本页|此页)(?:用于|应当|需要)(?:说明|展示|呈现|介绍|讲解)/iu,
  },
  {
    label: "generic application boilerplate",
    pattern: /将这一视角直接应用于/iu,
  },
  {
    label: "generic narrative boilerplate",
    pattern: /并围绕.{1,48}(?:展开|进行说明)/iu,
  },
  {
    label: "internal generation field",
    pattern: /(?:视觉提示|布局意图|素材简报|证据状态|页面意图)\s*[：:]/iu,
  },
  {
    label: "internal generation field",
    pattern: /(?:visual\s+hint|layout\s+intent|asset\s+brief|evidence\s+status|slide\s+purpose)\s*[:：]/iu,
  },
  {
    label: "placeholder instruction",
    pattern: /(?:placeholder(?:\s+copy)?|insert\s+(?:copy|text|image|data)).{0,24}(?:here|later)/iu,
  },
];

function productionCopyLeak(text: string): string | undefined {
  return PRODUCTION_COPY_PATTERNS.find((entry) => entry.pattern.test(text))
    ?.label;
}

function elementCommercialSilhouette(
  elements: readonly StudioElement[],
): string | undefined {
  const candidates = [
    ...elements.filter(
      (element) =>
        element.role === "deck-title" || element.role === "slide-title",
    ),
    ...elements,
  ];
  for (const element of candidates) {
    const value = element.metadata?.commercialSilhouette;
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

/** Run deterministic pre-export layout, accessibility and copy-fit checks. */
export function runStudioQa(document: StudioDocument): StudioQaReport {
  const normalized = normalizeStudioDocument(document);
  const issues: StudioQaIssue[] = [];
  const commercialQualityGate = usesCommercialQualityGate(normalized);
  let previousCommercialSilhouette: string | undefined;
  let commercialSilhouetteRun = 0;
  const forbiddenColors = new Set(
    normalized.brand.forbiddenColors
      .map(canonicalQaColor)
      .filter((color): color is string => Boolean(color)),
  );
  for (const slide of normalized.slides) {
    if (slide.hidden) continue;
    const scene = resolveStudioSlideScene(normalized, slide);
    const elements = scene.elements.map((entry) =>
      resolveStudioElementTokens(entry.element, normalized.theme),
    );
    const sceneBackground =
      scene.background?.type === "solid"
        ? canonicalQaColor(scene.background.color)
        : undefined;
    const webEntranceCount = elements.filter(
      (element) => element.entrance?.type && element.entrance.type !== "none",
    ).length;
    if (
      (slide.transition?.type && slide.transition.type !== "none") ||
      webEntranceCount
    ) {
      issues.push(
        issue(
          "MOTION_EXPORT_LIMITATION",
          "info",
          `This slide uses Studio Web motion (${slide.transition?.type ?? "none"} transition, ${webEntranceCount} entrances); the current editable PowerPoint export is intentionally static.`,
          slide.id,
          undefined,
          {
            transition: slide.transition?.type ?? "none",
            entranceCount: webEntranceCount,
            previewTarget: "studio-web-player",
            pptxExport: "static",
          },
        ),
      );
    }
    if (scene.background?.type === "gradient") {
      issues.push(
        issue(
          "GRADIENT_EXPORT_APPROXIMATION",
          "warning",
          "PowerPoint export approximates this slide gradient with its first color stop.",
          slide.id,
        ),
      );
    }
    if (sceneBackground && forbiddenColors.has(sceneBackground)) {
      issues.push(
        issue(
          "BRAND_CONSTRAINT",
          "error",
          "Slide background uses a brand-forbidden color.",
          slide.id,
          undefined,
          { colors: [sceneBackground] },
        ),
      );
    }
    if (normalized.generation.includeSpeakerNotes && !slide.notes.trim()) {
      issues.push(
        issue(
          "MISSING_NOTES",
          "warning",
          "Speaker notes are required by the generation settings.",
          slide.id,
        ),
      );
    }
    const evidenceText = elements
      .filter(
        (element) =>
          element.role !== "background" && element.role !== "decorative",
      )
      .map(elementEvidenceText)
      .join(" ");
    if (
      normalized.generation.sourcePolicy === "provided-only" &&
      /(?:[$¥€£]\s*\d+(?:[.,]\d+)?|\d+(?:[.,]\d+)?\s*(?:%|％|x|pp|倍|万|亿|元|年|月|日))/iu.test(
        evidenceText,
      ) &&
      !/\[sources?\]/iu.test(slide.notes)
    ) {
      issues.push(
        issue(
          "MISSING_SOURCE",
          "warning",
          "Numeric evidence may need a [Sources] block in speaker notes.",
          slide.id,
        ),
      );
    }
    const title = elements.find(
      (element) =>
        (element.role === "deck-title" || element.role === "slide-title") &&
        elementTextSamples(element).some((sample) => sample.text.trim()),
    );
    if (!title)
      issues.push(
        issue(
          "MISSING_TITLE",
          "error",
          "Slide is missing a visible title.",
          slide.id,
        ),
      );

    if (commercialQualityGate) {
      const hasNativeDataVisual = elements.some(
        (element) =>
          element.visible && ["chart", "table", "metric"].includes(element.type),
      );
      if (slide.type === "data" && !hasNativeDataVisual) {
        issues.push(
          issue(
            "DATA_VISUAL_MISSING",
            "error",
            "Commercial data slides must contain an editable chart, table or metric; retype a qualitative slide instead of presenting prose as data.",
            slide.id,
          ),
        );
      }

      const silhouette = elementCommercialSilhouette(elements);
      if (silhouette) {
        commercialSilhouetteRun =
          silhouette === previousCommercialSilhouette
            ? commercialSilhouetteRun + 1
            : 1;
        if (commercialSilhouetteRun >= 3) {
          issues.push(
            issue(
              "REPEATED_COMPOSITION",
              "warning",
              `Three or more consecutive slides use the ${silhouette} composition; vary the visual rhythm.`,
              slide.id,
              undefined,
              { silhouette, consecutiveSlides: commercialSilhouetteRun },
            ),
          );
        }
        previousCommercialSilhouette = silhouette;
      } else {
        previousCommercialSilhouette = undefined;
        commercialSilhouetteRun = 0;
      }
    }

    for (const element of elements) {
      const { x, y, width, height } = element.frame;
      if (
        x < 0 ||
        y < 0 ||
        width <= 0 ||
        height <= 0 ||
        x + width > normalized.canvas.width + 0.001 ||
        y + height > normalized.canvas.height + 0.001
      ) {
        issues.push(
          issue(
            "OUT_OF_BOUNDS",
            "error",
            `${element.name} extends outside the slide canvas.`,
            slide.id,
            element.id,
            { x, y, width, height },
          ),
        );
      }
      if (
        Math.abs(element.rotation % 180) > 0.001 &&
        element.role !== "background" &&
        element.role !== "decorative"
      ) {
        const rotated = rotatedBounds(element);
        const outside =
          rotated.x < 0 ||
          rotated.y < 0 ||
          rotated.x + rotated.width > normalized.canvas.width + 0.001 ||
          rotated.y + rotated.height > normalized.canvas.height + 0.001;
        const crossesSafeArea =
          rotated.x < 0.35 ||
          rotated.y < 0.35 ||
          rotated.x + rotated.width > normalized.canvas.width - 0.35 ||
          rotated.y + rotated.height > normalized.canvas.height - 0.35;
        if (outside || crossesSafeArea) {
          issues.push(
            issue(
              "ROTATED_BOUNDS_RISK",
              outside ? "error" : "warning",
              outside
                ? `${element.name} rotates outside the slide canvas.`
                : `${element.name} crosses the safe area after rotation.`,
              slide.id,
              element.id,
              { ...rotated, rotation: element.rotation },
            ),
          );
        }
      }
      if (
        Math.abs(element.rotation % 360) > 0.001 &&
        ["chart", "table", "timeline", "metric", "quote"].includes(
          element.type,
        )
      ) {
        issues.push(
          issue(
            "ROTATION_EXPORT_LIMITATION",
            "warning",
            `${element.name} rotates in the editor, but its composite/native PowerPoint export cannot preserve that rotation.`,
            slide.id,
            element.id,
            { type: element.type, rotation: element.rotation },
          ),
        );
      }
      if (
        element.type === "shape" &&
        element.shape === "line" &&
        (!element.style?.stroke ||
          element.style.stroke.width <= 0 ||
          (element.style.stroke.opacity ?? 1) <= 0 ||
          element.opacity <= 0)
      ) {
        issues.push(
          issue(
            "INVISIBLE_LINE",
            "error",
            `${element.name} has no visible stroke and will not appear in PowerPoint.`,
            slide.id,
            element.id,
          ),
        );
      }
      if (element.style?.fill?.type === "gradient") {
        issues.push(
          issue(
            "GRADIENT_EXPORT_APPROXIMATION",
            "warning",
            `${element.name} uses a gradient that PowerPoint export approximates with its first color stop.`,
            slide.id,
            element.id,
          ),
        );
      }
      if (nativeObjectStyleIsNotExported(element)) {
        issues.push(
          issue(
            element.type === "chart"
              ? "CHART_EXPORT_LIMITATION"
              : "TABLE_EXPORT_LIMITATION",
            "warning",
            `${element.name} uses container styling that the editable native ${element.type} export cannot preserve.`,
            slide.id,
            element.id,
          ),
        );
      }
      if (element.hyperlink) {
        const internalTargetExists = element.hyperlink.slideId
          ? normalized.slides.some(
              (candidate) => candidate.id === element.hyperlink?.slideId,
            )
          : true;
        if (
          !internalTargetExists ||
          (Boolean(element.hyperlink.url) && Boolean(element.hyperlink.slideId))
        ) {
          issues.push(
            issue(
              "INVALID_HYPERLINK",
              "error",
              !internalTargetExists
                ? `${element.name} links to a slide that no longer exists.`
                : `${element.name} must use either an external URL or an internal slide target, not both.`,
              slide.id,
              element.id,
            ),
          );
        } else if (element.type === "chart") {
          issues.push(
            issue(
              "HYPERLINK_EXPORT_LIMITATION",
              "warning",
              `${element.name} is a native chart; whole-chart hyperlinks are not emitted by the current editable PPTX adapter.`,
              slide.id,
              element.id,
            ),
          );
        }
      }
      const commercialSafeArea =
        commercialQualityGate && isCommercialSafeAreaElement(element);
      const safeMarginX = commercialSafeArea
        ? Math.max(0.35, normalized.canvas.width * 0.05)
        : 0.35;
      const safeMarginY = commercialSafeArea
        ? Math.max(0.35, normalized.canvas.height * 0.05)
        : 0.35;
      if (
        element.role !== "background" &&
        element.role !== "decorative" &&
        (x < safeMarginX ||
          y < safeMarginY ||
          x + width > normalized.canvas.width - safeMarginX ||
          y + height > normalized.canvas.height - safeMarginY)
      ) {
        issues.push(
          issue(
            "SAFE_AREA",
            commercialSafeArea ? "error" : "warning",
            commercialSafeArea
              ? `${element.name} crosses the commercial 5% safe area.`
              : `${element.name} crosses the 0.35-inch safe area.`,
            slide.id,
            element.id,
            {
              marginX: safeMarginX,
              marginY: safeMarginY,
              x,
              y,
              width,
              height,
            },
          ),
        );
      }
      if (
        element.type === "chart" &&
        element.series.some(
          (series) => series.values.length !== element.categories.length,
        )
      ) {
        issues.push(
          issue(
            "CHART_DATA_MISMATCH",
            "error",
            `${element.name} has series lengths that do not match its categories.`,
            slide.id,
            element.id,
            {
              categoryCount: element.categories.length,
              seriesLengths: element.series.map(
                (series) => series.values.length,
              ),
            },
          ),
        );
      }
      if (
        element.type === "chart" &&
        (element.series.length > 1 || element.categories.length > 30)
      ) {
        const multipleSeries = element.series.length > 1;
        issues.push(
          issue(
            "CHART_PREVIEW_LIMITATION",
            "warning",
            multipleSeries
              ? `${element.name} has multiple series; the lightweight editor preview shows only the first, while editable PPTX export keeps every series.`
              : `${element.name} exceeds the editor's reliable preview density; inspect the native chart after export.`,
            slide.id,
            element.id,
            {
              seriesCount: element.series.length,
              categoryCount: element.categories.length,
            },
          ),
        );
      }
      if (element.type === "table") {
        const columnCount = element.columns.length;
        const rowCount = element.rows.length + (element.headerVisible ? 1 : 0);
        const cellWidth = columnCount ? width / columnCount : width;
        const cellHeight = rowCount ? height / rowCount : height;
        if (
          columnCount > 8 ||
          rowCount > 18 ||
          columnCount * rowCount > 80 ||
          cellWidth < 0.65 ||
          cellHeight < 0.24
        ) {
          issues.push(
            issue(
              "TABLE_TOO_DENSE",
              "warning",
              `${element.name} is too dense for reliable slide reading.`,
              slide.id,
              element.id,
              { columnCount, rowCount, cellWidth, cellHeight },
            ),
          );
        }
        if (tableUsesDetailedStyling(element)) {
          issues.push(
            issue(
              "TABLE_PREVIEW_LIMITATION",
              "info",
              `${element.name} uses column widths or cell styles that the editor preview simplifies; editable PPTX export preserves column widths and supported cell formatting.`,
              slide.id,
              element.id,
            ),
          );
        }
        if (tableUsesUnsupportedCellExportStyling(element)) {
          issues.push(
            issue(
              "TABLE_EXPORT_LIMITATION",
              "warning",
              `${element.name} uses advanced paragraph or overflow properties that native PowerPoint table cells cannot preserve through the current adapter.`,
              slide.id,
              element.id,
            ),
          );
        }
      }
      const forbiddenMatches = [...new Set(elementColors(element))].filter(
        (candidate) => forbiddenColors.has(candidate),
      );
      if (forbiddenMatches.length) {
        issues.push(
          issue(
            "BRAND_CONSTRAINT",
            "error",
            `${element.name} uses a brand-forbidden color.`,
            slide.id,
            element.id,
            { colors: forbiddenMatches },
          ),
        );
      }
      if (emptyElement(element))
        issues.push(
          issue(
            "EMPTY_ELEMENT",
            "warning",
            `${element.name} has no usable content.`,
            slide.id,
            element.id,
          ),
        );
      if (
        normalized.generation.accessibility.requireAltText &&
        ["image", "icon", "chart"].includes(element.type) &&
        !element.altText?.trim()
      ) {
        issues.push(
          issue(
            "MISSING_ALT_TEXT",
            "info",
            `${element.name} needs alternative text for accessibility.`,
            slide.id,
            element.id,
          ),
        );
      }
      if (element.type === "image") {
        const linkedAsset = element.assetId
          ? normalized.assets.find((asset) => asset.id === element.assetId)
          : undefined;
        const source = element.source || linkedAsset?.source || "";
        if (source && !/^data:image\/(?:png|jpeg|gif);base64,/iu.test(source)) {
          issues.push(
            issue(
              "EXTERNAL_IMAGE_NOT_EMBEDDED",
              "error",
              `${element.name} uses an external image URL that cannot be embedded in the editable PPTX. Upload the image before export.`,
              slide.id,
              element.id,
            ),
          );
        }
      }
      if (
        commercialQualityGate &&
        element.role !== "background" &&
        element.role !== "decorative" &&
        ["text", "shape", "quote", "metric"].includes(element.type)
      ) {
        const leakedField = productionCopyLeak(elementEvidenceText(element));
        if (leakedField) {
          issues.push(
            issue(
              "PRODUCTION_COPY_LEAK",
              "error",
              `${element.name} exposes ${leakedField} instead of audience-facing copy.`,
              slide.id,
              element.id,
              { leakedField },
            ),
          );
        }
      }
      if (
        commercialQualityGate &&
        element.type === "timeline" &&
        element.items.length &&
        element.metadata?.commercialTypography !== true
      ) {
        issues.push(
          issue(
            "FONT_TOO_SMALL",
            "error",
            `${element.name} uses the compact native timeline renderer (9–11pt); commercial body copy must be at least 18pt.`,
            slide.id,
            element.id,
            {
              fontSize: element.direction === "vertical" ? 10 : 9,
              minimum: 18,
              renderer: "native-timeline",
            },
          ),
        );
      }
      for (const sample of elementTextSamples(element)) {
        if (!sample.text.trim()) continue;
        const explicitLineCount = Math.max(
          1,
          sample.text.replace(/\r\n?/gu, "\n").split("\n").length,
        );
        const estimatedLineCount = commercialQualityGate
          ? estimatedRenderedLineCount(sample.text, element, sample.style)
          : explicitLineCount;
        const requiredLineCount = Math.max(
          explicitLineCount,
          estimatedLineCount,
        );
        const oneLineHeight =
          (sample.style.fontSize * (sample.style.lineHeight || 1.16)) / 72;
        const requiredLineHeight = oneLineHeight * requiredLineCount;
        if (element.frame.height + 0.001 < requiredLineHeight) {
          issues.push(
            issue(
              "TEXT_FRAME_TOO_SHORT",
              commercialQualityGate ? "error" : "warning",
              requiredLineCount === 1
                ? `${element.name} is shorter than one rendered text line.`
                : `${element.name} is too short for approximately ${requiredLineCount} rendered text lines.`,
              slide.id,
              element.id,
              {
                frameHeight: element.frame.height,
                requiredLineHeight,
                explicitLineCount,
                estimatedLineCount,
                fontSize: sample.style.fontSize,
              },
            ),
          );
        }
        const commercialBodyText =
          commercialQualityGate &&
          (element.role === "body" || element.role === "data");
        const minimum =
          element.role === "deck-title"
            ? 50
            : element.role === "slide-title"
              ? 35
              : element.role === "caption"
                ? commercialQualityGate
                  ? 14
                  : 12
                : commercialBodyText
                  ? Math.max(
                      18,
                      normalized.generation.accessibility.minBodyFontSize,
                    )
                  : normalized.generation.accessibility.minBodyFontSize;
        if (sample.style.fontSize < minimum) {
          issues.push(
            issue(
              "FONT_TOO_SMALL",
              element.role === "deck-title" ||
                element.role === "slide-title" ||
                commercialBodyText ||
                (commercialQualityGate && element.role === "caption")
                ? "error"
                : "warning",
              `${element.name} uses ${sample.style.fontSize}pt ${sample.label}; minimum is ${minimum}pt.`,
              slide.id,
              element.id,
              { fontSize: sample.style.fontSize, minimum },
            ),
          );
        }
        const capacity = textCapacity(element, sample.style);
        const exceedsMaxLines =
          sample.style.maxLines !== undefined &&
          estimatedLineCount > sample.style.maxLines;
        if (
          sample.text.trim().length > capacity * 1.15 ||
          exceedsMaxLines
        ) {
          issues.push(
            issue(
              "TEXT_TOO_DENSE",
              exceedsMaxLines && commercialQualityGate ? "error" : "warning",
              exceedsMaxLines
                ? `${element.name} needs approximately ${estimatedLineCount} lines but permits only ${sample.style.maxLines}.`
                : `${element.name} may clip or wrap unexpectedly.`,
              slide.id,
              element.id,
              {
                characters: sample.text.trim().length,
                estimatedCapacity: capacity,
                estimatedLineCount,
                maxLines: sample.style.maxLines ?? null,
              },
            ),
          );
        }
        const ratio = contrastRatio(
          sample.style.color,
          effectiveBackground(scene.background, element, normalized.theme),
        );
        const largeText =
          sample.style.fontSize >= 24 ||
          (sample.style.fontSize >= 18 && sample.style.bold);
        const requiredRatio = largeText
          ? 3
          : normalized.generation.accessibility.minContrastRatio;
        if (ratio !== undefined && ratio < requiredRatio) {
          issues.push(
            issue(
              "LOW_CONTRAST",
              ratio < 2 ? "error" : "warning",
              `${element.name} has insufficient text contrast (${ratio.toFixed(2)}:1).`,
              slide.id,
              element.id,
              { ratio, requiredRatio },
            ),
          );
        }
      }
    }

    const overlapCandidates = elements
      .filter(
        (element) =>
          element.role !== "background" &&
          element.role !== "decorative" &&
          element.opacity > 0.05,
      )
      .slice(0, 500);
    for (
      let leftIndex = 0;
      leftIndex < overlapCandidates.length;
      leftIndex += 1
    ) {
      for (
        let rightIndex = leftIndex + 1;
        rightIndex < overlapCandidates.length;
        rightIndex += 1
      ) {
        const left = overlapCandidates[leftIndex];
        const right = overlapCandidates[rightIndex];
        const leftEstimatedFrame = estimatedCommercialTextFrame(
          left,
          commercialQualityGate,
        );
        const rightEstimatedFrame = estimatedCommercialTextFrame(
          right,
          commercialQualityGate,
        );
        const ratio = intersectionRatio(
          left,
          right,
          leftEstimatedFrame,
          rightEstimatedFrame,
        );
        if (ratio >= 0.18) {
          const estimatedTextOverflow =
            leftEstimatedFrame.height > left.frame.height + 0.001 ||
            rightEstimatedFrame.height > right.frame.height + 0.001;
          issues.push(
            issue(
              "OVERLAP_RISK",
              estimatedTextOverflow ? "error" : "warning",
              estimatedTextOverflow
                ? `${left.name} or ${right.name} wraps beyond its frame and overlaps the next semantic object.`
                : `${left.name} overlaps ${right.name}; inspect the composition.`,
              slide.id,
              left.id,
              {
                otherElementId: right.id,
                overlapRatio: ratio,
                estimatedTextOverflow,
              },
            ),
          );
        }
      }
    }
  }
  const summary = {
    errors: issues.filter((item) => item.severity === "error").length,
    warnings: issues.filter((item) => item.severity === "warning").length,
    info: issues.filter((item) => item.severity === "info").length,
  };
  const score = Math.max(
    0,
    Math.round(100 - summary.errors * 12 - summary.warnings * 4 - summary.info),
  );
  return {
    score,
    passed: summary.errors === 0 && score >= normalized.generation.qaThreshold,
    issues,
    summary,
  };
}
