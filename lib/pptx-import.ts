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
  return {
    name: asString(theme?.["@_name"]),
    colors,
    headingFont: asString(majorLatin?.["@_typeface"]) || undefined,
    bodyFont: asString(minorLatin?.["@_typeface"]) || undefined,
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

function schemeAwareColor(
  value: unknown,
  themeColors: Record<string, string>,
): HexColor | undefined {
  const record = asRecord(first(value));
  if (!record) return undefined;
  const direct = extractColor(record);
  if (direct) return direct;
  const scheme = asRecord(first(record.schemeClr));
  const key = asString(scheme?.["@_val"]);
  return key ? themeColors[key] : undefined;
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

function structuralPreviewPrimitives(
  commonSlideData: XmlNode | undefined,
  source: ImportedPptxPreviewPrimitive["source"],
  pageSize: TemplatePageSize,
  themeColors: Record<string, string>,
): ImportedPptxPreviewPrimitive[] {
  const nodes: Array<{ node: XmlNode; kind: "shape" | "media" | "data" }> = [
    ...allNodes(commonSlideData, "sp").map((node) => ({ node, kind: "shape" as const })),
    ...allNodes(commonSlideData, "pic").map((node) => ({ node, kind: "media" as const })),
    ...allNodes(commonSlideData, "graphicFrame").map((node) => ({ node, kind: "data" as const })),
  ];
  return nodes.slice(0, 120).map(({ node, kind }, index) => {
    const nonVisual =
      asRecord(first(node.nvSpPr)) ??
      asRecord(first(node.nvGraphicFramePr)) ??
      asRecord(first(node.nvPicPr));
    const properties = asRecord(first(nonVisual?.cNvPr));
    const application = asRecord(first(nonVisual?.nvPr));
    const placeholder = asRecord(first(application?.ph));
    const placeholderType = asString(placeholder?.["@_type"])?.trim();
    const contract = placeholderContract(placeholderType || "custom");
    const geometry = extractFrameWithEvidence(node, contract.role, pageSize, index);
    const shapeProperties = asRecord(first(node.spPr));
    const presetGeometry = asString(
      asRecord(first(shapeProperties?.prstGeom))?.["@_prst"],
    )?.trim();
    const supportedPreset =
      !presetGeometry ||
      [
        "rect",
        "roundRect",
        "ellipse",
        "line",
        "triangle",
        "rtTriangle",
        "hexagon",
        "rightArrow",
        "leftArrow",
        "upArrow",
        "downArrow",
      ].includes(presetGeometry);
    const fill = schemeAwareColor(shapeProperties?.solidFill, themeColors);
    const line = asRecord(first(shapeProperties?.ln));
    const stroke = schemeAwareColor(line?.solidFill, themeColors);
    const text = shapeText(node);
    return {
      id: `${source}-primitive-${index + 1}`,
      source,
      kind: placeholder ? "placeholder" : text ? "text" : kind,
      name:
        asString(properties?.["@_name"])?.trim().slice(0, 160) ||
        `${source === "master" ? "母版" : "版式"}对象 ${index + 1}`,
      frame: geometry.frame,
      fill,
      stroke,
      text,
      placeholderType: placeholderType?.slice(0, 40),
      presetGeometry: presetGeometry?.slice(0, 80),
      structuralOnly:
        geometry.source === "inferred" ||
        kind === "media" ||
        kind === "data" ||
        !supportedPreset,
      unsupportedReason: !supportedPreset
        ? `不支持的 PowerPoint 预设几何：${presetGeometry}`
        : undefined,
    };
  });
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

function commonSlideBackground(
  commonSlideData: XmlNode | undefined,
  themeColors: Record<string, string>,
): HexColor | undefined {
  const background = asRecord(first(commonSlideData?.bg));
  const properties = asRecord(first(background?.bgPr));
  const direct = schemeAwareColor(properties?.solidFill, themeColors);
  if (direct) return direct;
  const reference = asRecord(first(background?.bgRef));
  return schemeAwareColor(reference, themeColors);
}

function layoutCategory(type: string): string {
  if (["title", "tx"].includes(type)) return "cover";
  if (["titleOnly", "secHead"].includes(type)) return "section";
  if (["chart", "tbl"].includes(type)) return "data";
  if (["pic", "clipArt"].includes(type)) return "media";
  if (type === "blank") return "blank";
  if (
    [
      "obj",
      "twoObj",
      "twoTxTwoObj",
      "txAndObj",
      "objAndTx",
      "twoColTx",
    ].includes(type)
  ) {
    return "content";
  }
  return "custom";
}

function extractLayoutSummary(
  layoutXml: unknown,
  entryName: string,
  pageSize: TemplatePageSize,
  ordinal: number,
  themeColors: Record<string, string>,
  masterId?: string,
): ImportedPptxLayoutSummary | undefined {
  const layout = asRecord(first(asRecord(layoutXml)?.sldLayout));
  if (!layout) return undefined;
  const commonSlideData = asRecord(first(layout.cSld));
  const type = asString(layout["@_type"])?.trim() || "custom";
  const name =
    asString(commonSlideData?.["@_name"])?.trim() ||
    asString(layout["@_matchingName"])?.trim() ||
    `Imported layout ${ordinal + 1}`;
  const layoutKey = `${entryName
    .replace(/^.*\//, "")
    .replace(/\.xml$/i, "")}-${slug(name)}`;
  const shapes = [
    ...allNodes(commonSlideData, "sp"),
    ...allNodes(commonSlideData, "graphicFrame"),
    ...allNodes(commonSlideData, "pic"),
  ];
  const regions: ImportedPptxLayoutRegion[] = [];
  shapes.slice(0, 100).forEach((shape, index) => {
    const nonVisual =
      asRecord(first(shape.nvSpPr)) ??
      asRecord(first(shape.nvGraphicFramePr)) ??
      asRecord(first(shape.nvPicPr));
    const applicationProperties = asRecord(first(nonVisual?.nvPr));
    const placeholder = asRecord(first(applicationProperties?.ph));
    const drawingProperties = asRecord(first(nonVisual?.cNvPr));
    const placeholderType =
      asString(placeholder?.["@_type"])?.trim() || "custom";
    const contract = placeholderContract(placeholderType);
    const geometry = extractFrameWithEvidence(
      shape,
      contract.role,
      pageSize,
      index,
    );
    const shapeName = asString(drawingProperties?.["@_name"])?.trim();
    const regionName = shapeName || `${contract.role} ${index + 1}`;
    regions.push({
      id: `${layoutKey}-region-${index + 1}`,
      name: regionName.slice(0, 160),
      role: contract.role,
      frame: geometry.frame,
      accepts: [...contract.accepts],
      required: contract.required,
      placeholderType: placeholder ? placeholderType.slice(0, 40) : undefined,
      geometrySource: geometry.source,
    });
  });
  return {
    id: `pptx-${layoutKey}`.slice(0, 160),
    name: name.slice(0, 160),
    category: layoutCategory(type),
    sourceEntry: entryName,
    masterId,
    regions,
    previewPrimitives: structuralPreviewPrimitives(
      commonSlideData,
      "layout",
      pageSize,
      themeColors,
    ),
    minElements: regions.filter((region) => region.required).length,
    maxElements: Math.max(regions.length, 1) * 4,
  };
}

async function extractTemplateStructure(
  entries: JSZip.JSZipObject[],
  pageSize: TemplatePageSize,
  themeColors: Record<string, string>,
): Promise<{
  masters: ImportedPptxMasterSummary[];
  layouts: ImportedPptxLayoutSummary[];
}> {
  const masterEntries = entries
    .filter((entry) => /^ppt\/slideMasters\/slideMaster\d+\.xml$/i.test(entry.name))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const masterPathToId = new Map<string, string>();
  const masters: ImportedPptxMasterSummary[] = [];
  for (const [index, entry] of masterEntries.slice(0, 100).entries()) {
    const xml = await readXml(entry);
    const master = asRecord(first(asRecord(xml)?.sldMaster));
    const commonSlideData = asRecord(first(master?.cSld));
    const id = `pptx-master-${slug(entry.name.replace(/^.*\//, "").replace(/\.xml$/i, ""))}`;
    masterPathToId.set(entry.name, id);
    masters.push({
      id,
      name:
        asString(commonSlideData?.["@_name"])?.trim().slice(0, 160) ||
        `母版 ${index + 1}`,
      sourceEntry: entry.name,
      background: commonSlideBackground(commonSlideData, themeColors),
      layoutIds: [],
      previewPrimitives: structuralPreviewPrimitives(
        commonSlideData,
        "master",
        pageSize,
        themeColors,
      ),
    });
  }
  const layoutEntries = entries
    .filter((entry) =>
      /^ppt\/slideLayouts\/slideLayout\d+\.xml$/i.test(entry.name),
    )
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const summaries: ImportedPptxLayoutSummary[] = [];
  for (const [index, entry] of layoutEntries.slice(0, 200).entries()) {
    const masterPath = await relatedPart(entries, entry.name, "slideMaster");
    const masterId = masterPath ? masterPathToId.get(masterPath) : undefined;
    const summary = extractLayoutSummary(
      await readXml(entry),
      entry.name,
      pageSize,
      index,
      themeColors,
      masterId,
    );
    if (summary) {
      summaries.push(summary);
      if (masterId) {
        const master = masters.find((candidate) => candidate.id === masterId);
        master?.layoutIds.push(summary.id);
      }
    }
  }
  return { masters, layouts: summaries };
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
  const unsupportedPrimitiveCount = [
    ...options.masters.flatMap((master) => master.previewPrimitives),
    ...options.layouts.flatMap((layout) => layout.previewPrimitives ?? []),
  ].filter((primitive) => primitive.unsupportedReason).length;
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
        ? `读取到 Office 主题“${options.themeName}”及 ${Object.keys(options.colors).length} 个主题色。`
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
      summary: `读取到 ${options.observedLayoutCount} 个原生版式和 ${placeholderCount} 个可用结构占位区。`,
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
  if (unsupportedPrimitiveCount) {
    evidence.push({
      level: "unsupported",
      category: "visual",
      summary: `${unsupportedPrimitiveCount} 个不支持的预设几何仅保留边界预览，不会降级复制为普通矩形。`,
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
  const slideCount = entries.filter((entry) =>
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
  if (Object.keys(extracted.colors).length < 4) {
    warnings.push({
      code: "MISSING_COLORS",
      message: "主题色信息不完整，缺失颜色已自动补齐。",
    });
  }
  if (!extracted.headingFont || !extracted.bodyFont) {
    warnings.push({
      code: "MISSING_FONTS",
      message: "字体信息不完整，缺失字体已回退到 Aptos。",
    });
  }
  const structure = await extractTemplateStructure(
    entries,
    pageSize,
    extracted.colors,
  );
  const inferredLayouts = structure.layouts.length
    ? structure.layouts
    : fallbackTemplateLayouts(pageSize);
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
  });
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
      message: `已从 ${inferredLayouts.length} 套原始版式中安全推断占位区域与几何结构，可继续在 Studio 中编辑。`,
    });
    warnings.push({
      code: "MEDIA_ANIMATIONS_IGNORED",
      message:
        "媒体、动画、宏、外部关系与原生母版行为不会执行或复制；版式结构为安全推断结果。",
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
      inferenceVersion: "2.0",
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
      masters: structure.masters,
      inferredLayouts,
      extractionEvidence: evidence,
    },
    warnings: warnings.map((warning) => warning.message),
    warningDetails: warnings,
  };
}
