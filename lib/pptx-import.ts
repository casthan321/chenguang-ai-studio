import { XMLParser } from "fast-xml-parser";
import JSZip from "jszip";
import { openValidatedPptxPackage } from "./pptx-package-validator";
import type {
  HexColor,
  ImportedPptxElementType,
  ImportedPptxExtractionEvidence,
  ImportedPptxLayoutRegion,
  ImportedPptxLayoutSummary,
  ImportedPptxMasterSummary,
  ImportedPptxPreviewPrimitive,
  ImportedPptxThemeSummary,
  ImportedTemplateResult,
  PptxImportWarning,
  Template,
  TemplatePageSize,
} from "./types";

const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MAX_ENTRY_BYTES = 20 * 1024 * 1024;
const MAX_TOTAL_INFLATED_BYTES = 160 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 5_000;
const EMUS_PER_INCH = 914_400;
const MAX_EMBEDDED_TEMPLATE_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_TEMPLATE_IMAGE_BYTES = 8 * 1024 * 1024;

type XmlNode = Record<string, unknown>;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true,
  parseAttributeValue: false,
  trimValues: true,
  processEntities: false,
});

function isRecord(value: unknown): value is XmlNode {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown): XmlNode | undefined {
  return isRecord(value) ? value : undefined;
}

function asString(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return undefined;
}

function ooxmlBoolean(value: unknown, fallback = true): boolean {
  const normalized = asString(value)?.trim().toLowerCase();
  if (normalized === undefined) return fallback;
  return !["0", "false", "off", "no"].includes(normalized);
}

function first(value: unknown): unknown {
  return Array.isArray(value) ? value[0] : value;
}

function hex(value: unknown): HexColor | undefined {
  const normalized = asString(value)?.replace(/^#/, "").toUpperCase();
  return normalized && /^[0-9A-F]{6}$/.test(normalized)
    ? normalized
    : undefined;
}

function slug(value: string): string {
  return (
    value
      .normalize("NFKD")
      .replace(/[^a-zA-Z0-9\u4E00-\u9FFF]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase()
      .slice(0, 60) || "imported"
  );
}

function baseName(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, "").trim() || "导入模板";
}

function validateInput(file: File): void {
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (extension === "pptm" || extension === "potm" || extension === "ppsm") {
    throw new Error("不支持含宏的 PowerPoint 文件，请先另存为 .pptx。");
  }
  if (extension !== "pptx") {
    throw new Error("请选择 .pptx 文件；出于安全考虑不接受其他格式。");
  }
  if (file.size <= 0) throw new Error("文件为空或无法读取。");
  if (file.size > MAX_FILE_BYTES) {
    throw new Error(
      `文件过大，当前上限为 ${MAX_FILE_BYTES / 1024 / 1024} MB。`,
    );
  }
}

function isUnsafePath(entry: JSZip.JSZipObject): boolean {
  const name = entry.unsafeOriginalName ?? entry.name;
  return (
    name.startsWith("/") ||
    name.startsWith("\\") ||
    /^[a-zA-Z]:[\\/]/.test(name) ||
    name.split(/[\\/]/).includes("..") ||
    entry.name.includes("\\")
  );
}

function containsForbiddenPart(entries: JSZip.JSZipObject[]): boolean {
  const forbidden = [
    /(^|\/)vbaProject\.bin$/i,
    /(^|\/)activeX(\/|$)/i,
    /(^|\/)oleObject/i,
    /(^|\/)customXml(\/|$)/i,
  ];
  return entries.some((entry) =>
    forbidden.some((pattern) => pattern.test(entry.name)),
  );
}

async function assertSafeContentTypes(zip: JSZip): Promise<void> {
  const entry = zip.file("[Content_Types].xml");
  if (!entry) throw new Error("PPTX 缺少内容类型清单，已拒绝导入。");
  const text = await entry.async("string");
  if (/<!DOCTYPE|<!ENTITY/i.test(text))
    throw new Error("PPTX 包含不安全的 XML 实体声明。");
  if (
    /macroEnabled|vbaProject|activeX|oleObject/i.test(text) ||
    /application\/vnd\.ms-(?:powerpoint|office)\.[^"']*(?:macro|activeX|oleObject)/i.test(
      text,
    )
  ) {
    throw new Error("PPTX 声明了宏、ActiveX 或嵌入对象，已拒绝导入。");
  }
  if (!/presentationml\.presentation\.main\+xml/i.test(text)) {
    throw new Error("文件不是标准的 .pptx 演示文稿。");
  }
}

function allNodes(value: unknown, key: string): XmlNode[] {
  const results: XmlNode[] = [];
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (!isRecord(node)) return;
    for (const [nodeKey, child] of Object.entries(node)) {
      if (nodeKey === key) {
        const items = Array.isArray(child) ? child : [child];
        items.forEach((item) => {
          if (isRecord(item)) results.push(item);
        });
      }
      visit(child);
    }
  };
  visit(value);
  return results;
}

function relationTargetMode(rel: XmlNode): string {
  return asString(rel["@_TargetMode"])?.toLowerCase() ?? "";
}

function relationTarget(rel: XmlNode): string {
  return asString(rel["@_Target"])?.trim() ?? "";
}

function relationshipIsExternal(rel: XmlNode): boolean {
  const target = relationTarget(rel);
  return (
    relationTargetMode(rel) === "external" ||
    /^(?:https?|ftp|file|mailto|data|javascript|ms-powerpoint):/i.test(
      target,
    ) ||
    /^\/\//.test(target) ||
    /^[a-zA-Z]:[\\/]/.test(target)
  );
}

async function readXml(
  entry: JSZip.JSZipObject,
  maxBytes = MAX_ENTRY_BYTES,
): Promise<unknown> {
  let loadedBytes = 0;
  const text = await entry.async("string", (metadata) => {
    // JSZip does not expose the inflated byte count in its public typings. A
    // rough proportional guard still prevents a single huge XML part from
    // finishing unnoticed; the explicit string-size check below is decisive.
    loadedBytes = Math.max(
      loadedBytes,
      Math.round((metadata.percent * maxBytes) / 100),
    );
    if (loadedBytes > maxBytes) throw new Error("PPTX 内部 XML 超出安全上限。");
  });
  if (new TextEncoder().encode(text).byteLength > maxBytes)
    throw new Error("PPTX 内部 XML 超出安全上限。");
  if (/<!DOCTYPE|<!ENTITY/i.test(text))
    throw new Error("PPTX 包含不安全的 XML 实体声明。");
  return parser.parse(text) as unknown;
}

async function assertSafeRelationships(
  entries: JSZip.JSZipObject[],
): Promise<boolean> {
  let ignoredExternalLinks = false;
  for (const entry of entries) {
    if (!entry.name.endsWith(".rels")) continue;
    const xml = await readXml(entry, 2 * 1024 * 1024);
    const relationships = allNodes(xml, "Relationship");
    for (const relationship of relationships) {
      if (!relationshipIsExternal(relationship)) continue;
      const type = asString(relationship["@_Type"])?.toLowerCase() ?? "";
      const target = relationTarget(relationship);
      const benignHyperlink =
        type.endsWith("/hyperlink") && /^(?:https?|mailto):/i.test(target);
      if (benignHyperlink) {
        ignoredExternalLinks = true;
        continue;
      }
      throw new Error(
        "PPTX 含危险的外部关系（文件、远程媒体或外部对象），已拒绝导入。",
      );
    }
  }
  return ignoredExternalLinks;
}

function extractColor(node: unknown): string | undefined {
  const record = asRecord(first(node));
  if (!record) return undefined;
  const srgb = asRecord(first(record.srgbClr));
  const system = asRecord(first(record.sysClr));
  return hex(srgb?.["@_val"]) ?? hex(system?.["@_lastClr"]);
}

function extractTheme(themeXml: unknown): {
  name?: string;
  colors: Record<string, string>;
  headingFont?: string;
  bodyFont?: string;
} {
  const theme = asRecord(first(asRecord(themeXml)?.theme));
  const elements = asRecord(first(theme?.themeElements));
  const scheme = asRecord(first(elements?.clrScheme));
  const colors: Record<string, string> = {};
  if (scheme) {
    for (const key of [
      "dk1",
      "lt1",
      "dk2",
      "lt2",
      "accent1",
      "accent2",
      "accent3",
      "accent4",
      "accent5",
      "accent6",
      "hlink",
      "folHlink",
    ]) {
      const resolved = extractColor(scheme[key]);
      if (resolved) colors[key] = resolved;
    }
  }
  const fontScheme = asRecord(first(elements?.fontScheme));
  const major = asRecord(first(fontScheme?.majorFont));
  const minor = asRecord(first(fontScheme?.minorFont));
  const majorLatin = asRecord(first(major?.latin));
  const minorLatin = asRecord(first(minor?.latin));
  const majorEastAsian = asRecord(first(major?.ea));
  const minorEastAsian = asRecord(first(minor?.ea));
  const firstSupplementalTypeface = (node: XmlNode | undefined): string | undefined =>
    allNodes(node, "font")
      .map((font) => asString(font["@_typeface"])?.trim())
      .find(Boolean);
  return {
    name: asString(theme?.["@_name"]),
    colors,
    headingFont:
      asString(majorLatin?.["@_typeface"])?.trim() ||
      asString(majorEastAsian?.["@_typeface"])?.trim() ||
      firstSupplementalTypeface(major),
    bodyFont:
      asString(minorLatin?.["@_typeface"])?.trim() ||
      asString(minorEastAsian?.["@_typeface"])?.trim() ||
      firstSupplementalTypeface(minor),
  };
}

function extractPageSize(presentationXml: unknown): TemplatePageSize {
  const presentation = asRecord(first(asRecord(presentationXml)?.presentation));
  const size = asRecord(first(presentation?.sldSz));
  const cx = Number(asString(size?.["@_cx"]));
  const cy = Number(asString(size?.["@_cy"]));
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || cx <= 0 || cy <= 0) {
    throw new Error("无法读取演示文稿的页面尺寸。");
  }
  return {
    width: Number((cx / EMUS_PER_INCH).toFixed(3)),
    height: Number((cy / EMUS_PER_INCH).toFixed(3)),
    unit: "inches",
  };
}

const ALL_ELEMENT_TYPES: ImportedPptxElementType[] = [
  "text",
  "shape",
  "image",
  "icon",
  "chart",
  "table",
  "timeline",
  "metric",
  "quote",
];

function placeholderContract(
  type: string,
): Pick<ImportedPptxLayoutRegion, "role" | "accepts" | "required"> {
  switch (type) {
    case "title":
    case "ctrTitle":
      return { role: "title", accepts: ["text"], required: true };
    case "subTitle":
    case "body":
    case "obj":
      return {
        role: "body",
        accepts: [
          "text",
          "shape",
          "image",
          "chart",
          "table",
          "timeline",
          "metric",
          "quote",
        ],
        required: false,
      };
    case "pic":
    case "media":
      return {
        role: "media",
        accepts: ["image", "icon", "shape"],
        required: false,
      };
    case "chart":
    case "tbl":
      return {
        role: "data",
        accepts: ["chart", "table", "metric"],
        required: false,
      };
    case "dt":
    case "ftr":
    case "sldNum":
      return {
        role: "footer",
        accepts: ["text", "icon"],
        required: false,
      };
    default:
      return {
        role: "custom",
        accepts: ALL_ELEMENT_TYPES,
        required: false,
      };
  }
}

function fallbackRegionFrame(
  role: ImportedPptxLayoutRegion["role"],
  pageSize: TemplatePageSize,
  index: number,
): ImportedPptxLayoutRegion["frame"] {
  const margin = Math.min(0.7, pageSize.width * 0.055);
  if (role === "title") {
    return {
      x: margin,
      y: margin,
      width: pageSize.width - 2 * margin,
      height: Math.min(1.2, pageSize.height * 0.18),
    };
  }
  if (role === "footer") {
    return {
      x: margin,
      y: Math.max(0, pageSize.height - 0.55),
      width: pageSize.width - 2 * margin,
      height: 0.3,
    };
  }
  const top = Math.min(1.7, pageSize.height * 0.24);
  const available = Math.max(0.8, pageSize.height - top - margin);
  const width = pageSize.width - 2 * margin;
  if (role === "media" || role === "data") {
    const column = index % 2;
    return {
      x: margin + column * width * 0.52,
      y: top,
      width: width * 0.48,
      height: available,
    };
  }
  return { x: margin, y: top, width, height: available };
}

function extractFrame(
  shape: XmlNode,
  role: ImportedPptxLayoutRegion["role"],
  pageSize: TemplatePageSize,
  index: number,
): ImportedPptxLayoutRegion["frame"] {
  const shapeProperties = asRecord(first(shape.spPr));
  const transform =
    asRecord(first(shapeProperties?.xfrm)) ?? asRecord(first(shape.xfrm));
  const offset = asRecord(first(transform?.off));
  const extent = asRecord(first(transform?.ext));
  const x = Number(asString(offset?.["@_x"]));
  const y = Number(asString(offset?.["@_y"]));
  const width = Number(asString(extent?.["@_cx"]));
  const height = Number(asString(extent?.["@_cy"]));
  if (
    ![x, y, width, height].every(Number.isFinite) ||
    width <= 0 ||
    height <= 0
  ) {
    return fallbackRegionFrame(role, pageSize, index);
  }
  const normalizedX = Math.max(
    0,
    Math.min(pageSize.width - 0.05, x / EMUS_PER_INCH),
  );
  const normalizedY = Math.max(
    0,
    Math.min(pageSize.height - 0.05, y / EMUS_PER_INCH),
  );
  return {
    x: Number(normalizedX.toFixed(3)),
    y: Number(normalizedY.toFixed(3)),
    width: Number(
      Math.max(
        0.05,
        Math.min(pageSize.width - normalizedX, width / EMUS_PER_INCH),
      ).toFixed(3),
    ),
    height: Number(
      Math.max(
        0.05,
        Math.min(pageSize.height - normalizedY, height / EMUS_PER_INCH),
      ).toFixed(3),
    ),
  };
}

function extractFrameWithEvidence(
  shape: XmlNode,
  role: ImportedPptxLayoutRegion["role"],
  pageSize: TemplatePageSize,
  index: number,
): {
  frame: ImportedPptxLayoutRegion["frame"];
  source: "observed" | "inferred";
} {
  const shapeProperties = asRecord(first(shape.spPr));
  const transform =
    asRecord(first(shapeProperties?.xfrm)) ?? asRecord(first(shape.xfrm));
  const offset = asRecord(first(transform?.off));
  const extent = asRecord(first(transform?.ext));
  const values = [
    Number(asString(offset?.["@_x"])),
    Number(asString(offset?.["@_y"])),
    Number(asString(extent?.["@_cx"])),
    Number(asString(extent?.["@_cy"])),
  ];
  const observed =
    values.every(Number.isFinite) && values[2] > 0 && values[3] > 0;
  return {
    frame: extractFrame(shape, role, pageSize, index),
    source: observed ? "observed" : "inferred",
  };
}

function observedFrame(
  shape: XmlNode,
  pageSize: TemplatePageSize,
): ImportedPptxLayoutRegion["frame"] | undefined {
  const shapeProperties = asRecord(first(shape.spPr));
  const transform =
    asRecord(first(shapeProperties?.xfrm)) ?? asRecord(first(shape.xfrm));
  const offset = asRecord(first(transform?.off));
  const extent = asRecord(first(transform?.ext));
  const values = [
    Number(asString(offset?.["@_x"])),
    Number(asString(offset?.["@_y"])),
    Number(asString(extent?.["@_cx"])),
    Number(asString(extent?.["@_cy"])),
  ];
  if (!values.every(Number.isFinite) || values[2] <= 0 || values[3] <= 0)
    return undefined;
  return extractFrame(shape, "custom", pageSize, 0);
}

function colorMapFromNode(node: XmlNode | undefined): Record<string, string> {
  const map =
    asRecord(first(node?.clrMap)) ??
    asRecord(first(node?.overrideClrMapping)) ??
    (node && Object.keys(node).some((key) => key.startsWith("@_")) ? node : undefined);
  if (!map) return {};
  return Object.fromEntries(
    Object.entries(map)
      .filter(([key, value]) => key.startsWith("@_") && asString(value))
      .map(([key, value]) => [key.slice(2), asString(value)!]),
  );
}

function mappedSchemeKey(
  key: string | undefined,
  colorMap: Record<string, string>,
): string | undefined {
  if (!key) return undefined;
  return colorMap[key] || key;
}

function ooxmlPercent(node: XmlNode | undefined): number | undefined {
  const value = Number(asString(node?.["@_val"]));
  return Number.isFinite(value) ? Math.max(0, Math.min(100_000, value)) / 100_000 : undefined;
}

function colorOpacity(value: unknown): number | undefined {
  const record = asRecord(first(value));
  if (!record) return undefined;
  const color =
    asRecord(first(record.srgbClr)) ??
    asRecord(first(record.sysClr)) ??
    asRecord(first(record.schemeClr));
  return ooxmlPercent(asRecord(first(color?.alpha)));
}

function shapeRotation(shapeProperties: XmlNode | undefined): number | undefined {
  const transform = asRecord(first(shapeProperties?.xfrm));
  const raw = Number(asString(transform?.["@_rot"]));
  if (!Number.isFinite(raw)) return undefined;
  let degrees = raw / 60_000;
  degrees = ((degrees % 360) + 360) % 360;
  if (degrees > 180) degrees -= 360;
  return Number(degrees.toFixed(4));
}

function strokeWidth(line: XmlNode | undefined): number | undefined {
  const raw = Number(asString(line?.["@_w"]));
  return Number.isFinite(raw) && raw > 0
    ? Number(Math.max(0.1, Math.min(100, raw / 12_700)).toFixed(3))
    : undefined;
}

function strokeDash(line: XmlNode | undefined): "solid" | "dash" | "dot" | undefined {
  const preset = asString(
    asRecord(first(line?.prstDash))?.["@_val"],
  )?.toLowerCase();
  if (!preset || preset === "solid") return preset ? "solid" : undefined;
  if (preset.includes("dot")) return "dot";
  if (preset.includes("dash")) return "dash";
  return undefined;
}

function transformHexColor(base: HexColor, colorNode: XmlNode | undefined): HexColor {
  if (!colorNode) return base;
  let channels = [
    Number.parseInt(base.slice(0, 2), 16),
    Number.parseInt(base.slice(2, 4), 16),
    Number.parseInt(base.slice(4, 6), 16),
  ];
  const shade = ooxmlPercent(asRecord(first(colorNode.shade)));
  if (shade !== undefined) channels = channels.map((channel) => channel * shade);
  const tint = ooxmlPercent(asRecord(first(colorNode.tint)));
  if (tint !== undefined)
    channels = channels.map((channel) => channel + (255 - channel) * (1 - tint));
  const lumMod = ooxmlPercent(asRecord(first(colorNode.lumMod)));
  if (lumMod !== undefined) channels = channels.map((channel) => channel * lumMod);
  const lumOff = ooxmlPercent(asRecord(first(colorNode.lumOff)));
  if (lumOff !== undefined) channels = channels.map((channel) => channel + 255 * lumOff);
  return channels
    .map((channel) => Math.round(Math.max(0, Math.min(255, channel))).toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

function schemeAwareColor(
  value: unknown,
  themeColors: Record<string, string>,
  colorMap: Record<string, string> = {},
): HexColor | undefined {
  const record = asRecord(first(value));
  if (!record) return undefined;
  const srgb = asRecord(first(record.srgbClr));
  const system = asRecord(first(record.sysClr));
  const direct = hex(srgb?.["@_val"]) ?? hex(system?.["@_lastClr"]);
  if (direct) return transformHexColor(direct, srgb ?? system);
  const scheme = asRecord(first(record.schemeClr));
  const key = mappedSchemeKey(asString(scheme?.["@_val"]), colorMap);
  const base = key ? themeColors[key] : undefined;
  return base ? transformHexColor(base, scheme) : undefined;
}

function directShapeNodes(
  commonSlideData: XmlNode | undefined,
): Array<{ node: XmlNode; kind: "shape" | "media" | "data" | "group" }> {
  const tree = asRecord(first(commonSlideData?.spTree));
  if (!tree) return [];
  const values = <T extends string>(key: T, kind: "shape" | "media" | "data" | "group") => {
    const raw = tree[key];
    const nodes = Array.isArray(raw) ? raw : raw ? [raw] : [];
    return nodes.filter(isRecord).map((node) => ({ node, kind }));
  };
  return [
    ...values("sp", "shape"),
    ...values("pic", "media"),
    ...values("graphicFrame", "data"),
    ...values("grpSp", "group"),
  ];
}

function nonVisualProperties(node: XmlNode): {
  properties?: XmlNode;
  application?: XmlNode;
  placeholder?: XmlNode;
} {
  const nonVisual =
    asRecord(first(node.nvSpPr)) ??
    asRecord(first(node.nvGraphicFramePr)) ??
    asRecord(first(node.nvPicPr)) ??
    asRecord(first(node.nvGrpSpPr));
  const application = asRecord(first(nonVisual?.nvPr));
  return {
    properties: asRecord(first(nonVisual?.cNvPr)),
    application,
    placeholder: asRecord(first(application?.ph)),
  };
}

function placeholderIdentity(node: XmlNode): {
  type: string;
  index: number;
  hasPlaceholder: boolean;
} {
  const placeholder = nonVisualProperties(node).placeholder;
  const parsedIndex = Number(asString(placeholder?.["@_idx"]));
  return {
    type: asString(placeholder?.["@_type"])?.trim() || "obj",
    index: Number.isFinite(parsedIndex) && parsedIndex >= 0 ? parsedIndex : 0,
    hasPlaceholder: Boolean(placeholder),
  };
}

function shapeText(shape: XmlNode): string | undefined {
  const values: string[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!isRecord(value)) return;
    for (const [key, child] of Object.entries(value)) {
      if (key === "t") {
        const candidates = Array.isArray(child) ? child : [child];
        for (const candidate of candidates) {
          const text = isRecord(candidate)
            ? asString(candidate["#text"])
            : asString(candidate);
          if (text?.trim()) values.push(text.trim());
        }
      } else visit(child);
    }
  };
  visit(shape);
  const text = values.join(" ").replace(/\s+/g, " ").trim();
  return text ? text.slice(0, 160) : undefined;
}

interface EmbeddedMediaBudget {
  remainingBytes: number;
  cache: Map<string, { dataUrl?: string; mimeType?: string; reason?: string }>;
}

function imageMimeType(partName: string): string | undefined {
  const extension = partName.split(".").pop()?.toLowerCase();
  if (extension === "png") return "image/png";
  if (extension === "jpg" || extension === "jpeg") return "image/jpeg";
  if (extension === "gif") return "image/gif";
  return undefined;
}

function matchesImageMagic(bytes: Uint8Array, mimeType: string): boolean {
  if (mimeType === "image/png") {
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    return signature.every((value, index) => bytes[index] === value);
  }
  if (mimeType === "image/jpeg")
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mimeType === "image/gif") {
    const header = String.fromCharCode(...bytes.slice(0, 6));
    return header === "GIF87a" || header === "GIF89a";
  }
  return false;
}

async function relationshipMap(
  entries: JSZip.JSZipObject[],
  partName: string,
): Promise<Map<string, { type: string; target?: string }>> {
  const entry = entries.find(
    (candidate) => candidate.name === relationshipEntryName(partName),
  );
  if (!entry) return new Map();
  const relationships = allNodes(await readXml(entry), "Relationship");
  return new Map(
    relationships.flatMap((relationship) => {
      const id = asString(relationship["@_Id"])?.trim();
      const type = asString(relationship["@_Type"])?.trim() || "";
      if (!id || relationshipIsExternal(relationship)) return [];
      return [[id, { type, target: resolvePartTarget(partName, relationTarget(relationship)) }]];
    }),
  );
}

async function embeddedImageForNode(
  entries: JSZip.JSZipObject[],
  partName: string,
  node: XmlNode,
  budget: EmbeddedMediaBudget,
): Promise<{ dataUrl?: string; mimeType?: string; reason?: string }> {
  const blipFill = asRecord(first(node.blipFill));
  const blip = asRecord(first(blipFill?.blip));
  const relationshipId =
    asString(blip?.["@_embed"])?.trim() || asString(blip?.["@_link"])?.trim();
  if (!relationshipId) return { reason: "图片对象没有可读取的内嵌媒体关系。" };
  const relationships = await relationshipMap(entries, partName);
  const relationship = relationships.get(relationshipId);
  if (!relationship?.target || !relationship.type.toLowerCase().endsWith("/image"))
    return { reason: "图片对象未关联到安全的内嵌图片。" };
  const cached = budget.cache.get(relationship.target);
  if (cached) return cached;
  const mimeType = imageMimeType(relationship.target);
  if (!mimeType) {
    const unsupported = {
      reason: `暂不支持的模板图片格式：.${relationship.target.split(".").pop()?.toLowerCase() || "unknown"}`,
    };
    budget.cache.set(relationship.target, unsupported);
    return unsupported;
  }
  const mediaEntry = entries.find((candidate) => candidate.name === relationship.target);
  if (!mediaEntry) return { reason: "图片关系指向的包内媒体不存在。" };
  const bytes = await mediaEntry.async("uint8array");
  if (!matchesImageMagic(bytes, mimeType)) {
    const mismatched = { reason: "内嵌图片的实际文件签名与声明格式不一致，只保留结构边界。" };
    budget.cache.set(relationship.target, mismatched);
    return mismatched;
  }
  if (
    bytes.byteLength > MAX_EMBEDDED_TEMPLATE_IMAGE_BYTES ||
    bytes.byteLength > budget.remainingBytes
  ) {
    const oversized = { reason: "内嵌图片超过模板保留预算，只记录结构边界。" };
    budget.cache.set(relationship.target, oversized);
    return oversized;
  }
  budget.remainingBytes -= bytes.byteLength;
  const base64 = await mediaEntry.async("base64");
  const resolved = { dataUrl: `data:${mimeType};base64,${base64}`, mimeType };
  budget.cache.set(relationship.target, resolved);
  return resolved;
}

function firstTextStyle(
  node: XmlNode,
  themeColors: Record<string, string>,
  colorMap: Record<string, string>,
  fallbackFont: string | undefined,
): Pick<
  ImportedPptxPreviewPrimitive,
  | "fontFamily"
  | "fontSize"
  | "fontColor"
  | "bold"
  | "italic"
  | "alignment"
  | "verticalAlign"
  | "unsupportedReason"
> {
  const runProperties = allNodes(node, "rPr")[0] ?? allNodes(node, "defRPr")[0];
  const latin = asRecord(first(runProperties?.latin));
  const eastAsian = asRecord(first(runProperties?.ea));
  const rawFont =
    asString(latin?.["@_typeface"])?.trim() ||
    asString(eastAsian?.["@_typeface"])?.trim();
  const fontFamily = rawFont?.startsWith("+") ? fallbackFont : rawFont || fallbackFont;
  const rawSize = Number(asString(runProperties?.["@_sz"]));
  const paragraph =
    allNodes(node, "pPr")[0] ?? allNodes(node, "lvl1pPr")[0];
  const alignmentValue = asString(paragraph?.["@_algn"]);
  const alignment =
    alignmentValue === "ctr"
      ? "center"
      : alignmentValue === "r"
        ? "right"
        : alignmentValue === "just"
          ? "justify"
          : alignmentValue === "l"
            ? "left"
            : undefined;
  const bodyProperties = allNodes(node, "bodyPr")[0];
  const anchor = asString(bodyProperties?.["@_anchor"]);
  const verticalAlign =
    anchor === "ctr"
      ? "middle"
      : anchor === "b"
        ? "bottom"
        : anchor === "t"
          ? "top"
          : undefined;
  const textDirection = asString(bodyProperties?.["@_vert"]);
  const unsupportedReason =
    textDirection && textDirection !== "horz"
      ? `暂不支持的 PowerPoint 文字方向：${textDirection}`
      : undefined;
  const boldValue = asString(runProperties?.["@_b"]);
  const italicValue = asString(runProperties?.["@_i"]);
  return {
    fontFamily,
    fontSize: Number.isFinite(rawSize) && rawSize > 0 ? rawSize / 100 : undefined,
    fontColor: schemeAwareColor(runProperties?.solidFill, themeColors, colorMap),
    bold:
      boldValue === undefined
        ? undefined
        : boldValue === "1" || boldValue === "true",
    italic:
      italicValue === undefined
        ? undefined
        : italicValue === "1" || italicValue === "true",
    alignment,
    verticalAlign,
    unsupportedReason,
  };
}

function placeholderTextStyle(
  node: XmlNode | undefined,
  themeColors: Record<string, string>,
  colorMap: Record<string, string>,
  fallbackFont: string | undefined,
): {
  style?: ImportedPptxLayoutRegion["textStyle"];
  unsupportedReason?: string;
} {
  if (!node) return {};
  const extracted = firstTextStyle(node, themeColors, colorMap, fallbackFont);
  const style = {
    fontFamily: extracted.fontFamily,
    fontSize: extracted.fontSize,
    color: extracted.fontColor,
    bold: extracted.bold,
    italic: extracted.italic,
    align: extracted.alignment,
    verticalAlign: extracted.verticalAlign,
  };
  const defined = Object.fromEntries(
    Object.entries(style).filter(([, value]) => value !== undefined),
  ) as NonNullable<ImportedPptxLayoutRegion["textStyle"]>;
  return {
    style: Object.keys(defined).length ? defined : undefined,
    unsupportedReason: extracted.unsupportedReason,
  };
}

async function structuralPreviewPrimitives(
  commonSlideData: XmlNode | undefined,
  source: ImportedPptxPreviewPrimitive["source"],
  pageSize: TemplatePageSize,
  themeColors: Record<string, string>,
  options: {
    colorMap?: Record<string, string>;
    entries?: JSZip.JSZipObject[];
    partName?: string;
    mediaBudget?: EmbeddedMediaBudget;
    fallbackFont?: string;
  } = {},
): Promise<ImportedPptxPreviewPrimitive[]> {
  const colorMap = options.colorMap ?? {};
  const nodes = directShapeNodes(commonSlideData).slice(0, 120);
  return Promise.all(nodes.map(async ({ node, kind }, index) => {
    const { properties, placeholder } = nonVisualProperties(node);
    const identity = placeholderIdentity(node);
    const contract = placeholderContract(identity.type);
    const geometry = extractFrameWithEvidence(node, contract.role, pageSize, index);
    const shapeProperties = asRecord(first(node.spPr)) ?? asRecord(first(node.grpSpPr));
    const presetGeometry = asString(
      asRecord(first(shapeProperties?.prstGeom))?.["@_prst"],
    )?.trim();
    const supportedPreset =
      !presetGeometry ||
      ["rect", "roundRect", "ellipse", "line", "triangle", "rtTriangle", "hexagon", "rightArrow", "leftArrow", "upArrow", "downArrow"].includes(presetGeometry);
    const fill = schemeAwareColor(shapeProperties?.solidFill, themeColors, colorMap);
    const fillOpacity = colorOpacity(shapeProperties?.solidFill);
    const line = asRecord(first(shapeProperties?.ln));
    const stroke = schemeAwareColor(line?.solidFill, themeColors, colorMap);
    const resolvedStrokeWidth = strokeWidth(line);
    const resolvedStrokeOpacity = colorOpacity(line?.solidFill);
    const resolvedStrokeDash = strokeDash(line);
    const rawStrokeDash = asString(
      asRecord(first(line?.prstDash))?.["@_val"],
    )?.trim();
    const strokeUnsupportedReason =
      rawStrokeDash && !resolvedStrokeDash
        ? `Unsupported PowerPoint line dash: ${rawStrokeDash}`
        : undefined;
    const rotation = shapeRotation(shapeProperties);
    const text = shapeText(node);
    const textEvidence = firstTextStyle(
      node,
      themeColors,
      colorMap,
      options.fallbackFont,
    );
    const image =
      kind === "media" && options.entries && options.partName && options.mediaBudget
        ? await embeddedImageForNode(
            options.entries,
            options.partName,
            node,
            options.mediaBudget,
          )
        : undefined;
    const visualUnsupportedReason =
      kind === "group"
        ? "组合对象只保留外框；不会用错误的子对象坐标冒充原始布局。"
        : !supportedPreset
          ? `不支持的 PowerPoint 预设几何：${presetGeometry}`
          : kind === "data"
            ? "图表、表格或 SmartArt 只保留结构边界。"
            : image?.reason;
    const unsupportedReason = [
      visualUnsupportedReason,
      strokeUnsupportedReason,
      textEvidence.unsupportedReason,
    ]
      .filter(Boolean)
      .join("；") || undefined;
    return {
      id: `${source}-primitive-${index + 1}`,
      source,
      kind: placeholder ? "placeholder" : text ? "text" : kind === "group" ? "shape" : kind,
      name:
        asString(properties?.["@_name"])?.trim().slice(0, 160) ||
        `${source === "master" ? "母版" : "版式"}对象 ${index + 1}`,
      frame: geometry.frame,
      fill,
      fillOpacity,
      stroke,
      strokeWidth: resolvedStrokeWidth,
      strokeOpacity: resolvedStrokeOpacity,
      strokeDash: resolvedStrokeDash,
      rotation,
      text,
      placeholderType: placeholder ? identity.type.slice(0, 40) : undefined,
      presetGeometry: presetGeometry?.slice(0, 80),
      imageDataUrl: image?.dataUrl,
      imageMimeType: image?.mimeType,
      geometrySource: geometry.source,
      ...textEvidence,
      structuralOnly:
        geometry.source === "inferred" ||
        kind === "group" ||
        kind === "data" ||
        (kind === "media" && !image?.dataUrl) ||
        !supportedPreset ||
        Boolean(strokeUnsupportedReason) ||
        Boolean(textEvidence.unsupportedReason),
      unsupportedReason,
    };
  }));
}

async function backgroundPreviewPrimitive(
  commonSlideData: XmlNode | undefined,
  source: ImportedPptxPreviewPrimitive["source"],
  pageSize: TemplatePageSize,
  entries: JSZip.JSZipObject[],
  partName: string,
  budget: EmbeddedMediaBudget,
): Promise<ImportedPptxPreviewPrimitive | undefined> {
  const background = asRecord(first(commonSlideData?.bg));
  const properties = asRecord(first(background?.bgPr));
  if (!properties) return undefined;
  const hasBlip = Boolean(asRecord(first(properties.blipFill)));
  const hasGradient = Boolean(asRecord(first(properties.gradFill)));
  if (!hasBlip && !hasGradient) return undefined;
  const image = hasBlip
    ? await embeddedImageForNode(entries, partName, properties, budget)
    : undefined;
  return {
    id: `${source}-background-media`,
    source,
    kind: hasBlip ? "media" : "shape",
    name: source === "master" ? "母版背景图片" : "版式背景图片",
    frame: { x: 0, y: 0, width: pageSize.width, height: pageSize.height },
    imageDataUrl: image?.dataUrl,
    imageMimeType: image?.mimeType,
    geometrySource: "observed",
    structuralOnly: hasGradient || !image?.dataUrl,
    unsupportedReason: hasGradient
      ? "渐变背景会保留主题背景色，但当前不声称像素级复刻渐变。"
      : image?.reason,
  };
}

function relationshipEntryName(partName: string): string {
  const separator = partName.lastIndexOf("/");
  const directory = separator >= 0 ? partName.slice(0, separator) : "";
  const fileName = separator >= 0 ? partName.slice(separator + 1) : partName;
  return `${directory}/_rels/${fileName}.rels`.replace(/^\//, "");
}

function resolvePartTarget(partName: string, target: string): string | undefined {
  if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("//"))
    return undefined;
  const base = partName.split("/").slice(0, -1);
  for (const segment of target.replace(/\\/g, "/").split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (!base.length) return undefined;
      base.pop();
      continue;
    }
    base.push(segment);
  }
  const resolved = base.join("/");
  return resolved.startsWith("ppt/") ? resolved : undefined;
}

async function relatedPart(
  entries: JSZip.JSZipObject[],
  partName: string,
  relationshipType: string,
): Promise<string | undefined> {
  const relationshipEntry = entries.find(
    (entry) => entry.name === relationshipEntryName(partName),
  );
  if (!relationshipEntry) return undefined;
  const relationships = allNodes(await readXml(relationshipEntry), "Relationship");
  const relation = relationships.find((candidate) =>
    (asString(candidate["@_Type"]) || "").endsWith(`/${relationshipType}`),
  );
  return relation
    ? resolvePartTarget(partName, relationTarget(relation))
    : undefined;
}

async function orderedPresentationSlideEntries(
  entries: JSZip.JSZipObject[],
): Promise<JSZip.JSZipObject[]> {
  const fallback = entries
    .filter((entry) => /^ppt\/slides\/slide\d+\.xml$/i.test(entry.name))
    .sort((left, right) =>
      left.name.localeCompare(right.name, undefined, { numeric: true }),
    );
  const presentation = entries.find(
    (entry) => entry.name === "ppt/presentation.xml",
  );
  const relationships = entries.find(
    (entry) => entry.name === "ppt/_rels/presentation.xml.rels",
  );
  if (!presentation || !relationships) return fallback;

  const raw = await presentation.async("string");
  if (/<!DOCTYPE|<!ENTITY/i.test(raw))
    throw new Error("PPTX 包含不安全的 XML 实体声明。");
  const relationshipIds = [
    ...raw.matchAll(/<(?:[\w.-]+:)?sldId\b([^>]*)\/?\s*>/gi),
  ]
    .map((match) =>
      match[1].match(/\s(?:[A-Za-z_][\w.-]*):id\s*=\s*(["'])(.*?)\1/i)?.[2],
    )
    .filter((id): id is string => Boolean(id));
  if (!relationshipIds.length) return fallback;

  const relationById = new Map(
    allNodes(await readXml(relationships, 2 * 1024 * 1024), "Relationship")
      .filter(
        (relationship) =>
          !relationshipIsExternal(relationship) &&
          (asString(relationship["@_Type"])?.toLowerCase() ?? "").endsWith(
            "/slide",
          ),
      )
      .flatMap((relationship) => {
        const id = asString(relationship["@_Id"])?.trim();
        const target = resolvePartTarget(
          presentation.name,
          relationTarget(relationship),
        );
        return id && target ? [[id, target] as const] : [];
      }),
  );
  const entryByName = new Map(entries.map((entry) => [entry.name, entry]));
  const seen = new Set<string>();
  const ordered = relationshipIds.flatMap((id) => {
    const target = relationById.get(id);
    const entry = target ? entryByName.get(target) : undefined;
    if (!entry || seen.has(entry.name)) return [];
    seen.add(entry.name);
    return [entry];
  });
  return ordered.length ? ordered : fallback;
}

function commonSlideBackground(
  commonSlideData: XmlNode | undefined,
  themeColors: Record<string, string>,
  colorMap: Record<string, string> = {},
): HexColor | undefined {
  const background = asRecord(first(commonSlideData?.bg));
  const properties = asRecord(first(background?.bgPr));
  const direct = schemeAwareColor(properties?.solidFill, themeColors, colorMap);
  if (direct) return direct;
  const reference = asRecord(first(background?.bgRef));
  return schemeAwareColor(reference, themeColors, colorMap);
}

function layoutCategory(
  type: string,
  name: string,
  placeholderTypes: string[] = [],
): string {
  const normalizedName = name.toLowerCase();
  if (/(closing|ending|thank|thanks|end\b|结尾|结束|谢谢|致谢)/i.test(normalizedName))
    return "closing";
  if (/(cover|title slide|封面|首页)/i.test(normalizedName) || type === "title")
    return "cover";
  if (
    placeholderTypes.some((value) => value === "chart" || value === "tbl") ||
    /(chart|table|data|dashboard|图表|数据|仪表盘)/i.test(normalizedName)
  )
    return "data";
  if (
    [
      "obj",
      "twoObj",
      "twoTxTwoObj",
      "txAndObj",
      "objAndTx",
      "twoColTx",
    ].includes(type)
  )
    return "content";
  if (
    placeholderTypes.some((value) => value === "pic" || value === "media") ||
    /(picture|photo|media|image|图片|照片|媒体)/i.test(normalizedName)
  )
    return "media";
  if (["titleOnly", "secHead"].includes(type)) return "section";
  if (type === "blank") return "blank";
  return placeholderTypes.length ? "content" : "custom";
}

interface ParsedMasterContext {
  summary: ImportedPptxMasterSummary;
  commonSlideData?: XmlNode;
  theme: ReturnType<typeof extractTheme>;
  colorMap: Record<string, string>;
  textStyles: Record<
    "title" | "body" | "footer" | "custom",
    ReturnType<typeof placeholderTextStyle>
  >;
}

function masterPlaceholderTextStyles(
  master: XmlNode | undefined,
  theme: ReturnType<typeof extractTheme>,
  colorMap: Record<string, string>,
): ParsedMasterContext["textStyles"] {
  const textStyles = asRecord(first(master?.txStyles));
  const title = placeholderTextStyle(
    asRecord(first(textStyles?.titleStyle)),
    theme.colors,
    colorMap,
    theme.headingFont,
  );
  const body = placeholderTextStyle(
    asRecord(first(textStyles?.bodyStyle)),
    theme.colors,
    colorMap,
    theme.bodyFont,
  );
  const other = placeholderTextStyle(
    asRecord(first(textStyles?.otherStyle)),
    theme.colors,
    colorMap,
    theme.bodyFont,
  );
  return { title, body, footer: other, custom: other };
}

function placeholderNodeMatch(
  commonSlideData: XmlNode | undefined,
  type: string,
  index: number,
): XmlNode | undefined {
  const placeholders = directShapeNodes(commonSlideData)
    .map(({ node }) => node)
    .filter((node) => placeholderIdentity(node).hasPlaceholder);
  return (
    placeholders.find((node) => {
      const identity = placeholderIdentity(node);
      return identity.index === index && identity.type === type;
    }) ??
    placeholders.find((node) => placeholderIdentity(node).index === index) ??
    placeholders.find((node) => placeholderIdentity(node).type === type)
  );
}

async function extractLayoutSummary(
  layoutXml: unknown,
  entryName: string,
  pageSize: TemplatePageSize,
  ordinal: number,
  entries: JSZip.JSZipObject[],
  mediaBudget: EmbeddedMediaBudget,
  master?: ParsedMasterContext,
): Promise<ImportedPptxLayoutSummary | undefined> {
  const layout = asRecord(first(asRecord(layoutXml)?.sldLayout));
  if (!layout) return undefined;
  const commonSlideData = asRecord(first(layout.cSld));
  const type = asString(layout["@_type"])?.trim() || "custom";
  const name =
    asString(commonSlideData?.["@_name"])?.trim() ||
    asString(layout["@_matchingName"])?.trim() ||
    `Imported layout ${ordinal + 1}`;
  const themeColors = master?.theme.colors ?? {};
  const override = asRecord(first(layout.clrMapOvr));
  const overrideMap = colorMapFromNode(override);
  const colorMap = Object.keys(overrideMap).length
    ? { ...(master?.colorMap ?? {}), ...overrideMap }
    : master?.colorMap ?? {};
  const layoutKey = `${entryName
    .replace(/^.*\//, "")
    .replace(/\.xml$/i, "")}-${slug(name)}`;
  const shapes = directShapeNodes(commonSlideData)
    .map(({ node }) => node)
    .filter((node) => placeholderIdentity(node).hasPlaceholder);
  const regions: ImportedPptxLayoutRegion[] = [];
  shapes.slice(0, 100).forEach((shape, index) => {
    const { properties: drawingProperties } = nonVisualProperties(shape);
    const identity = placeholderIdentity(shape);
    const placeholderType = identity.type;
    const contract = placeholderContract(placeholderType);
    const localFrame = observedFrame(shape, pageSize);
    const inheritedShape = localFrame
      ? undefined
      : placeholderNodeMatch(
          master?.commonSlideData,
          placeholderType,
          identity.index,
        );
    const inheritedFrame = inheritedShape
      ? observedFrame(inheritedShape, pageSize)
      : undefined;
    const fallbackFont =
      contract.role === "title"
        ? master?.theme.headingFont
        : master?.theme.bodyFont;
    const masterTypographyRole =
      contract.role === "title" ||
      contract.role === "body" ||
      contract.role === "footer"
        ? contract.role
        : "custom";
    const masterTypography = master?.textStyles[masterTypographyRole] ?? {};
    const inheritedTypography = placeholderTextStyle(
      inheritedShape,
      themeColors,
      colorMap,
      fallbackFont,
    );
    const localTypography = placeholderTextStyle(
      shape,
      themeColors,
      colorMap,
      undefined,
    );
    const mergedTextStyle = {
      ...(masterTypography.style ?? {}),
      ...(inheritedTypography.style ?? {}),
      ...(localTypography.style ?? {}),
    };
    const typographyUnsupported = [
      masterTypography.unsupportedReason,
      inheritedTypography.unsupportedReason,
      localTypography.unsupportedReason,
    ]
      .filter(Boolean)
      .join("；") || undefined;
    const geometry = localFrame
      ? { frame: localFrame, source: "observed" as const }
      : inheritedFrame
        ? { frame: inheritedFrame, source: "inherited" as const }
        : {
            frame: fallbackRegionFrame(contract.role, pageSize, index),
            source: "inferred" as const,
          };
    const shapeName = asString(drawingProperties?.["@_name"])?.trim();
    const regionName = shapeName || `${contract.role} ${index + 1}`;
    regions.push({
      id: `${layoutKey}-region-${index + 1}`,
      name: regionName.slice(0, 160),
      role: contract.role,
      frame: geometry.frame,
      accepts: [...contract.accepts],
      required: contract.required,
      placeholderType: placeholderType.slice(0, 40),
      placeholderIndex: identity.index,
      geometrySource: geometry.source,
      textStyle: Object.keys(mergedTextStyle).length
        ? mergedTextStyle
        : undefined,
      unsupportedReason: typographyUnsupported,
      derivationSource:
        geometry.source === "inherited"
          ? "master-placeholder"
          : geometry.source === "observed"
            ? "layout-placeholder"
            : "semantic-fallback",
    });
  });
  const explicitBackground = commonSlideBackground(commonSlideData, themeColors, colorMap);
  const previewPrimitives = await structuralPreviewPrimitives(
    commonSlideData,
    "layout",
    pageSize,
    themeColors,
    {
      colorMap,
      entries,
      partName: entryName,
      mediaBudget,
      fallbackFont: master?.theme.bodyFont,
    },
  );
  const backgroundPrimitive = await backgroundPreviewPrimitive(
    commonSlideData,
    "layout",
    pageSize,
    entries,
    entryName,
    mediaBudget,
  );
  if (backgroundPrimitive) previewPrimitives.unshift(backgroundPrimitive);
  const remainingRegions = [...regions];
  for (const primitive of previewPrimitives) {
    if (primitive.kind !== "placeholder") continue;
    const matchIndex = remainingRegions.findIndex(
      (region) => region.placeholderType === primitive.placeholderType,
    );
    if (matchIndex < 0) continue;
    const [region] = remainingRegions.splice(matchIndex, 1);
    primitive.frame = region.frame;
    primitive.geometrySource = region.geometrySource;
    primitive.structuralOnly =
      primitive.structuralOnly || region.geometrySource === "inferred";
  }
  const placeholderTypes = regions.map((region) => region.placeholderType || "");
  return {
    id: `pptx-${layoutKey}`.slice(0, 160),
    name: name.slice(0, 160),
    category: layoutCategory(type, name, placeholderTypes),
    sourceEntry: entryName,
    sourceType: type,
    masterId: master?.summary.id,
    showMasterShapes: ooxmlBoolean(layout["@_showMasterSp"], true),
    background: explicitBackground ?? master?.summary.background,
    backgroundSource: explicitBackground
      ? "observed"
      : master?.summary.background
        ? "inherited"
        : "unsupported",
    regions,
    previewPrimitives,
    usageCount: 0,
    sourceSlideNumbers: [],
    derivationSource: "ooxml-layout",
    minElements: regions.filter((region) => region.required).length,
    maxElements: Math.max(regions.length, 1) * 3,
  };
}

interface ParsedSlideContext {
  number: number;
  partName: string;
  layoutPart?: string;
  commonSlideData?: XmlNode;
  showMasterShapes: boolean;
  regions: ImportedPptxLayoutRegion[];
  decorationPrimitives: ImportedPptxPreviewPrimitive[];
}

function slideDerivedRegions(
  commonSlideData: XmlNode | undefined,
  pageSize: TemplatePageSize,
  slideNumber: number,
  options: {
    themeColors: Record<string, string>;
    colorMap: Record<string, string>;
    headingFont?: string;
    bodyFont?: string;
  },
): ImportedPptxLayoutRegion[] {
  const candidates = directShapeNodes(commonSlideData).flatMap(
    ({ node, kind }, index): ImportedPptxLayoutRegion[] => {
      const identity = placeholderIdentity(node);
      if (["dt", "ftr", "sldNum"].includes(identity.type)) return [];
      const frame = observedFrame(node, pageSize);
      if (!frame) return [];
      const text = shapeText(node);
      let role: ImportedPptxLayoutRegion["role"];
      let accepts: ImportedPptxElementType[];
      if (kind === "media") {
        role = "media";
        accepts = ["image", "icon", "shape"];
      } else if (kind === "data") {
        role = "data";
        accepts = ["chart", "table", "metric"];
      } else if (text) {
        const nearTop = frame.y < pageSize.height * 0.24;
        role = identity.type === "title" || identity.type === "ctrTitle" || nearTop
          ? "title"
          : "body";
        accepts = role === "title" ? ["text"] : ["text", "shape", "quote", "metric"];
      } else return [];
      const typography = placeholderTextStyle(
        node,
        options.themeColors,
        options.colorMap,
        role === "title" ? options.headingFont : options.bodyFont,
      );
      return [{
        id: `slide-${slideNumber}-derived-${role}-${index + 1}`,
        name:
          role === "title"
            ? "页面标题区"
            : role === "body"
              ? "正文内容区"
              : role === "media"
                ? "图片媒体区"
                : "数据证据区",
        role,
        frame,
        accepts,
        required: role === "title",
        placeholderType: identity.hasPlaceholder ? identity.type : undefined,
        placeholderIndex: identity.hasPlaceholder ? identity.index : undefined,
        geometrySource: "observed",
        derivationSource: "slide-derived",
        textStyle: typography.style,
        unsupportedReason: typography.unsupportedReason,
      }];
    },
  );
  return candidates.slice(0, 24);
}

function rounded(value: number, precision = 20): number {
  return Math.round(value * precision) / precision;
}

function regionSignature(region: ImportedPptxLayoutRegion): string {
  return [
    region.role,
    rounded(region.frame.x),
    rounded(region.frame.y),
    rounded(region.frame.width),
    rounded(region.frame.height),
  ].join(":");
}

function aggregateSlideRegions(
  slides: ParsedSlideContext[],
  key: string,
): ImportedPptxLayoutRegion[] {
  const groups = new Map<string, ImportedPptxLayoutRegion[]>();
  for (const region of slides.flatMap((slide) => slide.regions)) {
    const signature = regionSignature(region);
    groups.set(signature, [...(groups.get(signature) ?? []), region]);
  }
  return [...groups.entries()]
    .sort((left, right) =>
      right[1].length - left[1].length ||
      (left[1][0].role === "title" ? -1 : right[1][0].role === "title" ? 1 : 0),
    )
    .slice(0, 12)
    .map(([signature, matches], index) => ({
      ...matches[0],
      id: `${key}-slide-region-${index + 1}-${slug(signature)}`.slice(0, 160),
      name: `${matches[0].name}${matches.length > 1 ? ` · ${matches.length} 页重复` : ""}`,
      required: matches[0].role === "title" && matches.length >= Math.max(1, Math.ceil(slides.length / 2)),
    }));
}

function primitiveSignature(primitive: ImportedPptxPreviewPrimitive): string {
  const mediaTail = primitive.imageDataUrl
    ? primitive.imageDataUrl.slice(-96)
    : "";
  return [
    primitive.kind,
    rounded(primitive.frame.x),
    rounded(primitive.frame.y),
    rounded(primitive.frame.width),
    rounded(primitive.frame.height),
    primitive.fill || "",
    primitive.stroke || "",
    primitive.presetGeometry || "",
    mediaTail,
  ].join(":");
}

function slideLayoutSignature(slide: ParsedSlideContext): string {
  const roleCounts = new Map<string, number>();
  for (const region of slide.regions)
    roleCounts.set(region.role, (roleCounts.get(region.role) ?? 0) + 1);
  return [
    `showMasterShapes:${slide.showMasterShapes}`,
    ...[...roleCounts.entries()].sort().map(([role, count]) => `${role}:${count}`),
    ...slide.regions.map(regionSignature).sort(),
  ].join("|") || "blank";
}

function clusterSlideContexts(slides: ParsedSlideContext[]): ParsedSlideContext[][] {
  const groups = new Map<string, ParsedSlideContext[]>();
  for (const slide of slides) {
    const signature = slideLayoutSignature(slide);
    groups.set(signature, [...(groups.get(signature) ?? []), slide]);
  }
  return [...groups.values()];
}

function slideDerivedCategory(
  regions: ImportedPptxLayoutRegion[],
  order: number,
  groupCount: number,
): string {
  if (regions.some((region) => region.role === "data")) return "data";
  const title = regions.find((region) => region.role === "title");
  const substantive = regions.filter(
    (region) => !["title", "footer"].includes(region.role),
  );
  if (order === 0 && title) return "cover";
  if (order === groupCount - 1 && title && substantive.length <= 1)
    return "closing";
  if (substantive.length || title) return "content";
  return "custom";
}

function repeatedSlideDecorations(
  slides: ParsedSlideContext[],
  layoutId: string,
): ImportedPptxPreviewPrimitive[] {
  if (slides.length < 2) return [];
  const groups = new Map<string, ImportedPptxPreviewPrimitive[]>();
  for (const primitive of slides.flatMap((slide) => slide.decorationPrimitives)) {
    const signature = primitiveSignature(primitive);
    groups.set(signature, [...(groups.get(signature) ?? []), primitive]);
  }
  const threshold = Math.max(2, Math.ceil(slides.length * 0.6));
  return [...groups.values()]
    .filter((matches) => matches.length >= threshold)
    .slice(0, 40)
    .map((matches, index) => ({
      ...matches[0],
      id: `${layoutId}-repeated-decoration-${index + 1}`,
      source: "layout",
      text: undefined,
      name: `重复版式装饰 ${index + 1}`,
    }));
}

function frameOverlap(
  left: ImportedPptxLayoutRegion["frame"],
  right: ImportedPptxLayoutRegion["frame"],
): number {
  const width = Math.max(0, Math.min(left.x + left.width, right.x + right.width) - Math.max(left.x, right.x));
  const height = Math.max(0, Math.min(left.y + left.height, right.y + right.height) - Math.max(left.y, right.y));
  const intersection = width * height;
  const minimumArea = Math.min(left.width * left.height, right.width * right.height);
  return minimumArea > 0 ? intersection / minimumArea : 0;
}

async function extractTemplateStructure(
  entries: JSZip.JSZipObject[],
  pageSize: TemplatePageSize,
  defaultTheme: ReturnType<typeof extractTheme>,
): Promise<{
  masters: ImportedPptxMasterSummary[];
  layouts: ImportedPptxLayoutSummary[];
  themes: ImportedPptxThemeSummary[];
  primaryTheme: ReturnType<typeof extractTheme>;
  slideDerivedRegionCount: number;
  slideCount: number;
}> {
  const mediaBudget: EmbeddedMediaBudget = {
    remainingBytes: MAX_TOTAL_TEMPLATE_IMAGE_BYTES,
    cache: new Map(),
  };
  const masterEntries = entries
    .filter((entry) => /^ppt\/slideMasters\/slideMaster\d+\.xml$/i.test(entry.name))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const masterPathToId = new Map<string, string>();
  const masterContexts: ParsedMasterContext[] = [];
  const themesByPath = new Map<string, ImportedPptxThemeSummary>();
  for (const [index, entry] of masterEntries.slice(0, 100).entries()) {
    const xml = await readXml(entry);
    const master = asRecord(first(asRecord(xml)?.sldMaster));
    const commonSlideData = asRecord(first(master?.cSld));
    const themePath = await relatedPart(entries, entry.name, "theme");
    const themeEntry = themePath
      ? entries.find((candidate) => candidate.name === themePath)
      : undefined;
    const theme = themeEntry ? extractTheme(await readXml(themeEntry)) : defaultTheme;
    if (themePath && !themesByPath.has(themePath)) {
      themesByPath.set(themePath, {
        sourceEntry: themePath,
        name: theme.name,
        colors: theme.colors,
        headingFont: theme.headingFont,
        bodyFont: theme.bodyFont,
      });
    }
    const colorMap = colorMapFromNode(master);
    const id = `pptx-master-${slug(entry.name.replace(/^.*\//, "").replace(/\.xml$/i, ""))}`;
    masterPathToId.set(entry.name, id);
    const background = commonSlideBackground(commonSlideData, theme.colors, colorMap);
    const previewPrimitives = await structuralPreviewPrimitives(
      commonSlideData,
      "master",
      pageSize,
      theme.colors,
      {
        colorMap,
        entries,
        partName: entry.name,
        mediaBudget,
        fallbackFont: theme.bodyFont,
      },
    );
    const backgroundPrimitive = await backgroundPreviewPrimitive(
      commonSlideData,
      "master",
      pageSize,
      entries,
      entry.name,
      mediaBudget,
    );
    if (backgroundPrimitive) previewPrimitives.unshift(backgroundPrimitive);
    const summary: ImportedPptxMasterSummary = {
      id,
      name:
        asString(commonSlideData?.["@_name"])?.trim().slice(0, 160) ||
        `母版 ${index + 1}`,
      sourceEntry: entry.name,
      background,
      backgroundSource: background ? "observed" : "unsupported",
      themeSourceEntry: themePath,
      themeName: theme.name,
      themeColors: theme.colors,
      colorMap,
      headingFont: theme.headingFont,
      bodyFont: theme.bodyFont,
      themeTokenPrefix: `pptxMaster${index + 1}`,
      layoutIds: [],
      previewPrimitives,
    };
    masterContexts.push({
      summary,
      commonSlideData,
      theme,
      colorMap,
      textStyles: masterPlaceholderTextStyles(master, theme, colorMap),
    });
  }
  const layoutEntries = entries
    .filter((entry) =>
      /^ppt\/slideLayouts\/slideLayout\d+\.xml$/i.test(entry.name),
    )
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const summaries: ImportedPptxLayoutSummary[] = [];
  const layoutByPath = new Map<string, ImportedPptxLayoutSummary>();
  for (const [index, entry] of layoutEntries.slice(0, 200).entries()) {
    const masterPath = await relatedPart(entries, entry.name, "slideMaster");
    const masterId = masterPath ? masterPathToId.get(masterPath) : undefined;
    const master = masterId
      ? masterContexts.find((candidate) => candidate.summary.id === masterId)
      : undefined;
    const summary = await extractLayoutSummary(
      await readXml(entry),
      entry.name,
      pageSize,
      index,
      entries,
      mediaBudget,
      master,
    );
    if (summary) {
      summaries.push(summary);
      layoutByPath.set(entry.name, summary);
      if (masterId) {
        master?.summary.layoutIds.push(summary.id);
      }
    }
  }
  const slideEntries = await orderedPresentationSlideEntries(entries);
  const parsedSlides: ParsedSlideContext[] = [];
  for (const [index, entry] of slideEntries.entries()) {
    const slideXml = await readXml(entry);
    const slide = asRecord(first(asRecord(slideXml)?.sld));
    const commonSlideData = asRecord(first(slide?.cSld));
    const layoutPart = await relatedPart(entries, entry.name, "slideLayout");
    const layout = layoutPart ? layoutByPath.get(layoutPart) : undefined;
    const master = layout?.masterId
      ? masterContexts.find((candidate) => candidate.summary.id === layout.masterId)
      : undefined;
    const slidePrimitives = await structuralPreviewPrimitives(
      commonSlideData,
      "layout",
      pageSize,
      master?.theme.colors ?? defaultTheme.colors,
      {
        colorMap: master?.colorMap,
        entries,
        partName: entry.name,
        mediaBudget,
        fallbackFont: master?.theme.bodyFont ?? defaultTheme.bodyFont,
      },
    );
    parsedSlides.push({
      number: index + 1,
      partName: entry.name,
      layoutPart,
      commonSlideData,
      showMasterShapes: ooxmlBoolean(slide?.["@_showMasterSp"], true),
      regions: slideDerivedRegions(commonSlideData, pageSize, index + 1, {
        themeColors: master?.theme.colors ?? defaultTheme.colors,
        colorMap: master?.colorMap ?? {},
        headingFont: master?.theme.headingFont ?? defaultTheme.headingFont,
        bodyFont: master?.theme.bodyFont ?? defaultTheme.bodyFont,
      }),
      decorationPrimitives: slidePrimitives.filter(
        (primitive) =>
          !primitive.text &&
          !primitive.placeholderType &&
          primitive.kind !== "data" &&
          !primitive.structuralOnly &&
          Boolean(primitive.fill || primitive.stroke || primitive.imageDataUrl),
      ),
    });
  }
  let slideDerivedRegionCount = 0;
  const extraDerivedLayouts: ImportedPptxLayoutSummary[] = [];
  for (const layout of summaries) {
    const relatedSlides = parsedSlides.filter(
      (slide) => slide.layoutPart === layout.sourceEntry,
    );
    layout.usageCount = relatedSlides.length;
    layout.sourceSlideNumbers = relatedSlides.map((slide) => slide.number);
    if (
      relatedSlides.length > 0 &&
      relatedSlides.every((slide) => !slide.showMasterShapes)
    )
      layout.showMasterShapes = false;
    const derived = aggregateSlideRegions(relatedSlides, layout.id);
    const usableNativeRegions = layout.regions.filter(
      (region) => !["footer"].includes(region.role),
    );
    const genericLinkedLayout =
      relatedSlides.length > 1 &&
      (layout.sourceType === "blank" || usableNativeRegions.length < 2);
    const clustered = genericLinkedLayout
      ? clusterSlideContexts(relatedSlides.filter((slide) => slide.regions.length > 0))
      : [];
    if (genericLinkedLayout && clustered.length > 1) {
      clustered.forEach((slides, groupIndex) => {
        const id = `${layout.id}-page-pattern-${groupIndex + 1}`;
        const regions = aggregateSlideRegions(slides, id);
        slideDerivedRegionCount += regions.length;
        extraDerivedLayouts.push({
          id,
          name: `${layout.name} · 页面模式 ${groupIndex + 1}`,
          category: slideDerivedCategory(regions, groupIndex, clustered.length),
          sourceEntry: `observed:${slides.map((slide) => slide.partName).join(",")}`,
          sourceType: layout.sourceType,
          masterId: layout.masterId,
          background: layout.background,
          backgroundSource: layout.backgroundSource,
          showMasterShapes: slides.every((slide) => slide.showMasterShapes),
          regions,
          previewPrimitives: [
            ...(layout.previewPrimitives ?? []).filter(
              (primitive) => primitive.kind !== "placeholder",
            ),
            ...repeatedSlideDecorations(slides, id),
          ],
          usageCount: slides.length,
          sourceSlideNumbers: slides.map((slide) => slide.number),
          derivationSource: "slide-derived",
          minElements: regions.filter((region) => region.required).length,
          maxElements: Math.max(regions.length, 1) * 3,
        });
      });
      layout.usageCount = 0;
      layout.sourceSlideNumbers = [];
    } else if (usableNativeRegions.length < 2 && derived.length) {
      const additions = derived.filter(
        (candidate) =>
          !layout.regions.some(
            (region) =>
              region.role === candidate.role &&
              frameOverlap(region.frame, candidate.frame) >= 0.72,
          ),
      );
      layout.regions.push(...additions);
      slideDerivedRegionCount += additions.length;
      layout.minElements = layout.regions.filter((region) => region.required).length;
      layout.maxElements = Math.max(layout.regions.length, 1) * 3;
    }
    const repeated = repeatedSlideDecorations(relatedSlides, layout.id);
    if (repeated.length)
      layout.previewPrimitives = [...(layout.previewPrimitives ?? []), ...repeated];
  }
  summaries.push(...extraDerivedLayouts);
  const unlinkedSlides = parsedSlides.filter(
    (slide) =>
      (!slide.layoutPart || !layoutByPath.has(slide.layoutPart)) &&
      slide.regions.length > 0,
  );
  const unlinkedGroups = clusterSlideContexts(unlinkedSlides);
  for (const [groupIndex, slides] of unlinkedGroups.entries()) {
    const id = `pptx-slide-derived-${groupIndex + 1}`;
    const regions = aggregateSlideRegions(slides, id);
    slideDerivedRegionCount += regions.length;
    summaries.push({
      id,
      name: `页面派生版式 ${groupIndex + 1}`,
      category: slideDerivedCategory(regions, groupIndex, unlinkedGroups.length),
      sourceEntry: `observed:${slides.map((slide) => slide.partName).join(",")}`,
      showMasterShapes: slides.every((slide) => slide.showMasterShapes),
      regions,
      previewPrimitives: repeatedSlideDecorations(slides, id),
      usageCount: slides.length,
      sourceSlideNumbers: slides.map((slide) => slide.number),
      derivationSource: "slide-derived",
      minElements: regions.filter((region) => region.required).length,
      maxElements: Math.max(regions.length, 1) * 3,
    });
  }
  summaries.sort(
    (left, right) =>
      (right.usageCount ?? 0) - (left.usageCount ?? 0) ||
      (left.sourceEntry || "").localeCompare(right.sourceEntry || "", undefined, { numeric: true }),
  );
  const primaryTheme =
    masterContexts.find((master) => master.summary.layoutIds.some((layoutId) =>
      summaries.find((layout) => layout.id === layoutId && (layout.usageCount ?? 0) > 0),
    ))?.theme ?? masterContexts[0]?.theme ?? defaultTheme;
  return {
    masters: masterContexts.map((master) => master.summary),
    layouts: summaries,
    themes: [...themesByPath.values()],
    primaryTheme,
    slideDerivedRegionCount,
    slideCount: parsedSlides.length,
  };
}

function extractionEvidence(options: {
  slideCount: number;
  pageSize: TemplatePageSize;
  themeName?: string;
  colors: Record<string, string>;
  headingFont?: string;
  bodyFont?: string;
  masters: ImportedPptxMasterSummary[];
  layouts: ImportedPptxLayoutSummary[];
  observedLayoutCount: number;
  themeCount?: number;
  slideDerivedRegionCount?: number;
}): ImportedPptxExtractionEvidence[] {
  const placeholderCount = options.layouts.reduce(
    (total, layout) => total + layout.regions.filter((region) => region.placeholderType).length,
    0,
  );
  const inferredGeometryCount = options.layouts.reduce(
    (total, layout) =>
      total + layout.regions.filter((region) => region.geometrySource === "inferred").length,
    0,
  );
  const inheritedGeometryCount = options.layouts.reduce(
    (total, layout) =>
      total + layout.regions.filter((region) => region.geometrySource === "inherited").length,
    0,
  );
  const unsupportedPrimitiveCount = [
    ...options.masters.flatMap((master) => master.previewPrimitives),
    ...options.layouts.flatMap((layout) => layout.previewPrimitives ?? []),
  ].filter((primitive) => primitive.unsupportedReason).length;
  const unsupportedRegionCount = options.layouts.reduce(
    (total, layout) =>
      total + layout.regions.filter((region) => region.unsupportedReason).length,
    0,
  );
  const evidence: ImportedPptxExtractionEvidence[] = [
    {
      level: "observed",
      category: "package",
      summary: `从 PPTX 包中读取到 ${options.slideCount} 张幻灯片。`,
    },
    {
      level: "observed",
      category: "page",
      summary: `页面尺寸为 ${options.pageSize.width.toFixed(2)} × ${options.pageSize.height.toFixed(2)} 英寸。`,
    },
    {
      level: options.themeName ? "observed" : "inferred",
      category: "theme",
      summary: options.themeName
        ? `沿母版关系读取到 ${options.themeCount || 1} 套 Office 主题；当前主主题“${options.themeName}”包含 ${Object.keys(options.colors).length} 个主题色。`
        : "未读取到命名 Office 主题；模板色使用安全回退。",
    },
    {
      level: options.headingFont && options.bodyFont ? "observed" : "inferred",
      category: "font",
      summary:
        options.headingFont && options.bodyFont
          ? `主题字体：标题 ${options.headingFont}，正文 ${options.bodyFont}。`
          : "缺失的主题字体会回退到 Aptos 系列；不代表设备已安装源字体。",
    },
    {
      level: "observed",
      category: "master",
      summary: `读取到 ${options.masters.length} 个母版与实际母版—版式关系。`,
      detail: "缩略图来自 OOXML 中的母版背景、对象几何和直接颜色。",
    },
    {
      level: "observed",
      category: "layout",
      summary: `读取到 ${options.observedLayoutCount} 个原生/页面派生版式和 ${placeholderCount} 个真实占位区。装饰对象与可填内容区严格分离。`,
    },
    {
      level: "inferred",
      category: "placeholder",
      summary: "标题、正文、媒体、数据和页脚等语义角色由 PowerPoint 占位符类型推断。",
    },
    {
      level: "unsupported",
      category: "visual",
      summary: "复杂母版艺术、图片填充、SmartArt、视频和特殊效果只显示结构边界，不会伪装成像素级预览。",
    },
    {
      level: "unsupported",
      category: "behavior",
      summary: "动画、切换、宏、ActiveX、OLE 与外部媒体不会执行或写入个人模板。",
    },
  ];
  if (!options.observedLayoutCount) {
    evidence.splice(evidence.length - 2, 0, {
      level: "inferred",
      category: "layout",
      summary: "源文件未暴露可复用版式；已建立封面、内容、数据和结尾四类安全版式供试套用。",
    });
  }
  if (inferredGeometryCount) {
    evidence.splice(evidence.length - 2, 0, {
      level: "inferred",
      category: "layout",
      summary: `${inferredGeometryCount} 个无显式几何的占位区使用语义安全框作为预览。`,
    });
  }
  if (inheritedGeometryCount) {
    evidence.splice(evidence.length - 2, 0, {
      level: "observed",
      category: "placeholder",
      summary: `${inheritedGeometryCount} 个版式占位区按 type + idx 从关联母版继承了真实几何。`,
    });
  }
  if (options.slideDerivedRegionCount) {
    evidence.splice(evidence.length - 2, 0, {
      level: "inferred",
      category: "layout",
      summary: `母版/版式槽位不足时，从实际页面对象的类型和几何补充了 ${options.slideDerivedRegionCount} 个安全区域；未复制任何普通页面正文。`,
    });
  }
  if (unsupportedPrimitiveCount) {
    evidence.push({
      level: "unsupported",
      category: "visual",
      summary: `${unsupportedPrimitiveCount} 个不支持的预设几何仅保留边界预览，不会降级复制为普通矩形。`,
    });
  }
  if (unsupportedRegionCount) {
    evidence.push({
      level: "unsupported",
      category: "placeholder",
      summary: `${unsupportedRegionCount} 个占位区包含当前不能忠实导出的文字方向等属性；已保留可安全样式并明确标记剩余边界。`,
    });
  }
  return evidence;
}

function fallbackColors(colors: Record<string, string>) {
  const primary = colors.accent1 ?? "5B5CF0";
  const accent = colors.accent2 ?? colors.accent3 ?? "23C9B8";
  const background = colors.lt1 ?? colors.lt2 ?? "FFFFFF";
  const text = colors.dk1 ?? colors.dk2 ?? "15182B";
  const secondary = colors.accent3 ?? colors.accent2 ?? primary;
  return { primary, accent, background, text, secondary };
}

function fallbackTemplateLayouts(
  pageSize: TemplatePageSize,
): ImportedPptxLayoutSummary[] {
  const margin = Math.min(0.75, pageSize.width * 0.06);
  const titleHeight = Math.min(1.05, pageSize.height * 0.16);
  const contentTop = margin + titleHeight + Math.min(0.4, pageSize.height * 0.05);
  const contentHeight = Math.max(0.8, pageSize.height - contentTop - margin);
  const create = (
    category: "cover" | "content" | "data" | "closing",
    name: string,
    regions: ImportedPptxLayoutRegion[],
  ): ImportedPptxLayoutSummary => ({
    id: `pptx-inferred-${category}`,
    name,
    category,
    sourceEntry: "inferred:safe-fallback",
    usageCount: 0,
    sourceSlideNumbers: [],
    derivationSource: "semantic-fallback",
    regions,
    previewPrimitives: regions.map((region) => ({
      id: `preview-${region.id}`,
      source: "layout",
      kind: "placeholder",
      name: region.name,
      frame: region.frame,
      placeholderType: region.placeholderType || region.role,
      structuralOnly: true,
    })),
    minElements: regions.filter((region) => region.required).length,
    maxElements: Math.max(8, regions.length * 4),
  });
  const region = (
    category: string,
    role: ImportedPptxLayoutRegion["role"],
    name: string,
    frame: ImportedPptxLayoutRegion["frame"],
    accepts: ImportedPptxElementType[],
    required = false,
  ): ImportedPptxLayoutRegion => ({
    id: `pptx-inferred-${category}-${role}`,
    name,
    role,
    frame,
    accepts,
    required,
    placeholderType: role,
    geometrySource: "inferred",
    derivationSource: "semantic-fallback",
  });
  return [
    create("cover", "推断 · 封面", [
      region(
        "cover",
        "title",
        "封面标题",
        {
          x: margin,
          y: pageSize.height * 0.23,
          width: pageSize.width - margin * 2,
          height: pageSize.height * 0.24,
        },
        ["text"],
        true,
      ),
      region(
        "cover",
        "body",
        "封面副标题",
        {
          x: margin,
          y: pageSize.height * 0.52,
          width: pageSize.width * 0.68,
          height: pageSize.height * 0.14,
        },
        ["text"],
      ),
    ]),
    create("content", "推断 · 标题与内容", [
      region(
        "content",
        "title",
        "页面标题",
        { x: margin, y: margin, width: pageSize.width - margin * 2, height: titleHeight },
        ["text"],
        true,
      ),
      region(
        "content",
        "body",
        "正文",
        { x: margin, y: contentTop, width: pageSize.width - margin * 2, height: contentHeight },
        ["text", "shape", "image", "icon", "timeline", "quote"],
      ),
    ]),
    create("data", "推断 · 数据证据", [
      region(
        "data",
        "title",
        "数据标题",
        { x: margin, y: margin, width: pageSize.width - margin * 2, height: titleHeight },
        ["text"],
        true,
      ),
      region(
        "data",
        "body",
        "数据说明",
        { x: margin, y: contentTop, width: pageSize.width * 0.28, height: contentHeight },
        ["text", "metric"],
      ),
      region(
        "data",
        "data",
        "证据区域",
        {
          x: pageSize.width * 0.35,
          y: contentTop,
          width: pageSize.width - pageSize.width * 0.35 - margin,
          height: contentHeight,
        },
        ["chart", "table", "metric"],
      ),
    ]),
    create("closing", "推断 · 结尾", [
      region(
        "closing",
        "title",
        "结尾标题",
        {
          x: margin,
          y: pageSize.height * 0.27,
          width: pageSize.width - margin * 2,
          height: pageSize.height * 0.2,
        },
        ["text"],
        true,
      ),
      region(
        "closing",
        "body",
        "行动说明",
        {
          x: margin,
          y: pageSize.height * 0.52,
          width: pageSize.width - margin * 2,
          height: pageSize.height * 0.18,
        },
        ["text"],
      ),
    ]),
  ];
}

function packageFingerprint(bytes: Uint8Array): string {
  let firstHash = 0x811c9dc5;
  let secondHash = 0x9e3779b9;
  for (let index = 0; index < bytes.length; index += 1) {
    const value = bytes[index];
    firstHash ^= value;
    firstHash = Math.imul(firstHash, 0x01000193) >>> 0;
    secondHash ^= value + (index & 0xff);
    secondHash = Math.imul(secondHash, 0x85ebca6b) >>> 0;
  }
  return `${firstHash.toString(36)}${secondHash.toString(36)}`.padStart(13, "0");
}

async function inflateBudgetCheck(entries: JSZip.JSZipObject[]): Promise<void> {
  let total = 0;
  for (const entry of entries) {
    if (entry.dir) continue;
    // Reading as uint8array is intentional: it gives an exact inflated size,
    // catches malformed archives early, and stays entirely inside the browser.
    const data = await entry.async("uint8array");
    if (
      data.byteLength > MAX_ENTRY_BYTES &&
      /\.(?:xml|rels)$/i.test(entry.name)
    ) {
      throw new Error("PPTX 内部单个 XML 文件过大，可能是异常压缩包。");
    }
    total += data.byteLength;
    if (total > MAX_TOTAL_INFLATED_BYTES) {
      throw new Error("PPTX 解压后体积超过安全上限，可能存在压缩炸弹风险。");
    }
  }
}

/**
 * Extract a reusable colour/font template from a normal .pptx. It never
 * executes macros, follows links, fetches media, or copies active content.
 */
export async function importPptxTemplate(
  file: File,
): Promise<ImportedTemplateResult> {
  validateInput(file);
  let zip: JSZip;
  let packageHyperlinks = 0;
  const packageBytes = new Uint8Array(await file.arrayBuffer());
  try {
    const opened = await openValidatedPptxPackage(packageBytes, {
      maxInputBytes: MAX_FILE_BYTES,
      maxEntryBytes: 64 * 1024 * 1024,
      maxXmlBytes: MAX_ENTRY_BYTES,
      maxTotalUncompressedBytes: MAX_TOTAL_INFLATED_BYTES,
      maxEntries: MAX_ZIP_ENTRIES,
      allowExternalHyperlinks: true,
      allowSafeChartWorkbooks: true,
    });
    zip = opened.zip;
    packageHyperlinks = opened.report.externalHyperlinks.length;
  } catch (error) {
    const reason = error instanceof Error ? error.message : "";
    if (/unsafe external relationship/i.test(reason)) {
      throw new Error(
        "PPTX 含危险的外部关系（文件、远程媒体或外部对象），已拒绝导入。",
      );
    }
    throw new Error(
      error instanceof Error
        ? `无法安全打开此 PPTX：${error.message}`
        : "无法打开此 PPTX：文件可能损坏、加密或不是有效的 PowerPoint 包。",
    );
  }

  const entries = Object.values(zip.files);
  if (entries.length > MAX_ZIP_ENTRIES)
    throw new Error("PPTX 内部文件数量异常，已拒绝导入。");
  if (entries.some(isUnsafePath))
    throw new Error("PPTX 包含不安全的路径，已拒绝导入。");
  if (containsForbiddenPart(entries)) {
    throw new Error("PPTX 包含宏、ActiveX、嵌入对象或自定义 XML，已拒绝导入。");
  }
  await assertSafeContentTypes(zip);
  await inflateBudgetCheck(entries);
  const ignoredExternalLinks =
    packageHyperlinks > 0 || (await assertSafeRelationships(entries));

  const presentationEntry = zip.file("ppt/presentation.xml");
  if (!presentationEntry)
    throw new Error("文件缺少 ppt/presentation.xml，不是有效的 PPTX。");
  const presentationXml = await readXml(presentationEntry);
  const pageSize = extractPageSize(presentationXml);
  let slideCount = entries.filter((entry) =>
    /^ppt\/slides\/slide\d+\.xml$/i.test(entry.name),
  ).length;
  if (!slideCount) throw new Error("演示文稿中没有可读取的幻灯片。");

  const warnings: PptxImportWarning[] = [];
  const themeEntry = entries
    .filter((entry) => /^ppt\/theme\/theme\d+\.xml$/i.test(entry.name))
    .sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true }),
    )[0];
  let extracted = { colors: {} as Record<string, string> } as ReturnType<
    typeof extractTheme
  >;
  if (themeEntry) {
    extracted = extractTheme(await readXml(themeEntry));
  } else {
    warnings.push({
      code: "NO_THEME",
      message: "未找到 Office 主题，已使用安全默认配色。",
    });
  }
  const structure = await extractTemplateStructure(
    entries,
    pageSize,
    extracted,
  );
  slideCount = structure.slideCount || slideCount;
  extracted = structure.primaryTheme;
  if (Object.keys(extracted.colors).length < 4) {
    warnings.push({
      code: "MISSING_COLORS",
      message: "关联母版主题的颜色信息不完整，缺失颜色已自动补齐。",
    });
  }
  if (!extracted.headingFont || !extracted.bodyFont) {
    warnings.push({
      code: "MISSING_FONTS",
      message: "关联母版主题的字体信息不完整，缺失字体已回退到 Aptos。",
    });
  }
  const inferredLayouts = structure.layouts.length
    ? structure.layouts
    : fallbackTemplateLayouts(pageSize);
  const requiredTrialCategories = ["cover", "content", "data", "closing"] as const;
  const missingTrialCategories = requiredTrialCategories.filter(
    (category) => !inferredLayouts.some((layout) => layout.category === category),
  );
  if (structure.layouts.length && missingTrialCategories.length) {
    const fallbacksByCategory = new Map(
      fallbackTemplateLayouts(pageSize).map((layout) => [layout.category, layout]),
    );
    inferredLayouts.push(
      ...missingTrialCategories.flatMap((category) => {
        const fallback = fallbacksByCategory.get(category);
        return fallback ? [fallback] : [];
      }),
    );
  }
  const evidence = extractionEvidence({
    slideCount,
    pageSize,
    themeName: extracted.name,
    colors: extracted.colors,
    headingFont: extracted.headingFont,
    bodyFont: extracted.bodyFont,
    masters: structure.masters,
    layouts: inferredLayouts,
    observedLayoutCount: structure.layouts.length,
    themeCount: structure.themes.length,
    slideDerivedRegionCount: structure.slideDerivedRegionCount,
  });
  if (missingTrialCategories.length) {
    evidence.push({
      level: "inferred",
      category: "layout",
      summary: `原稿没有覆盖 ${missingTrialCategories.join(" / ")} 代表类型；只为缺失类型加入明确标记的安全回退版式，不冒充原稿结构。`,
    });
  }
  if (structure.slideDerivedRegionCount) {
    warnings.push({
      code: "LAYOUTS_STRUCTURALLY_INFERRED",
      message: `检测到母版/版式槽位不足，已从实际页面的对象类型与几何补充 ${structure.slideDerivedRegionCount} 个区域；正文内容未进入模板。`,
    });
  }
  const aspectRatio = pageSize.width / pageSize.height;
  if (Math.abs(aspectRatio - 16 / 9) > 0.035) {
    warnings.push({
      code: "NON_WIDESCREEN",
      message: `原文件比例为 ${aspectRatio.toFixed(2)}:1；已作为模板画布比例保留，应用前请核对目标播放设备。`,
    });
  }
  if (ignoredExternalLinks) {
    warnings.push({
      code: "EXTERNAL_LINKS_IGNORED",
      message: "原文件中的网页超链接未被复制到模板。",
    });
  }
  if (structure.layouts.length) {
    warnings.push({
      code: "LAYOUTS_STRUCTURALLY_INFERRED",
      message: `已读取 ${inferredLayouts.length} 套真实使用/页面派生版式；只把占位符和页面类型区域作为可编辑槽位，装饰对象不会再变成错误内容框。`,
    });
    warnings.push({
      code: "MEDIA_ANIMATIONS_IGNORED",
      message:
        "安全的内嵌 PNG/JPEG/GIF 与简单装饰会保留；动画、宏、外部关系、复杂效果及不支持的媒体不会执行或伪装复制。",
    });
  } else {
    warnings.push({
      code: "LAYOUTS_NOT_COPIED",
      message:
        "未找到可识别的原生版式结构；已建立四类安全推断版式，媒体、动画、宏与外部关系不会执行或复制。",
    });
  }

  const resolved = fallbackColors(extracted.colors);
  const importedAt = new Date().toISOString();
  const name = baseName(file.name);
  const template: Template = {
    id: `custom-${slug(name)}-${packageFingerprint(packageBytes)}`,
    name,
    description: `从 ${file.name} 安全提取的自定义视觉主题`,
    category: "自定义",
    style: "custom",
    colors: {
      background: resolved.background,
      text: resolved.text,
      primary: resolved.primary,
      accent: resolved.accent,
    },
    palette: {
      primary: resolved.primary,
      secondary: resolved.secondary,
      accent: resolved.accent,
      background: resolved.background,
      surface: extracted.colors.lt2 ?? resolved.background,
      text: resolved.text,
      muted: extracted.colors.dk2 ?? "667085",
      positive: extracted.colors.accent3 ?? "0E9F6E",
      negative: extracted.colors.accent6 ?? "D14343",
    },
    typography: {
      headingFont: extracted.headingFont || "Aptos Display",
      bodyFont: extracted.bodyFont || "Aptos",
    },
    pageSize,
    source: {
      kind: "uploaded",
      fileName: file.name,
      importedAt,
      originalSlideCount: slideCount,
    },
    author: "用户导入",
    tags: ["自定义", "PPTX 导入", `${slideCount} 页`],
    preview: {
      background: resolved.background,
      foreground: resolved.text,
      accent: resolved.primary,
    },
    studioDesignSystem: {
      source: "pptx-inferred",
      inferenceVersion: "3.0",
      layouts: inferredLayouts,
      importedMasters: structure.masters,
      extractionEvidence: evidence,
    },
  };

  return {
    template,
    metadata: {
      fileName: file.name,
      slideCount,
      pageSize,
      aspectRatio,
      themeName: extracted.name,
      themeColors: extracted.colors,
      headingFont: extracted.headingFont,
      bodyFont: extracted.bodyFont,
      themes: structure.themes,
      masters: structure.masters,
      inferredLayouts,
      extractionEvidence: evidence,
    },
    warnings: warnings.map((warning) => warning.message),
    warningDetails: warnings,
  };
}
