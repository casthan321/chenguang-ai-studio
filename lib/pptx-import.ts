import { XMLParser } from "fast-xml-parser";
import JSZip from "jszip";
import { openValidatedPptxPackage } from "./pptx-package-validator";
import type {
  HexColor,
  ImportedPptxElementType,
  ImportedPptxLayoutRegion,
  ImportedPptxLayoutSummary,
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
    const shapeName = asString(drawingProperties?.["@_name"])?.trim();
    const regionName = shapeName || `${contract.role} ${index + 1}`;
    regions.push({
      id: `${layoutKey}-region-${index + 1}`,
      name: regionName.slice(0, 160),
      role: contract.role,
      frame: extractFrame(shape, contract.role, pageSize, index),
      accepts: [...contract.accepts],
      required: contract.required,
      placeholderType: placeholder ? placeholderType.slice(0, 40) : undefined,
    });
  });
  return {
    id: `pptx-${layoutKey}`.slice(0, 160),
    name: name.slice(0, 160),
    category: layoutCategory(type),
    regions,
    minElements: regions.filter((region) => region.required).length,
    maxElements: Math.max(regions.length, 1) * 4,
  };
}

async function extractLayoutSummaries(
  entries: JSZip.JSZipObject[],
  pageSize: TemplatePageSize,
): Promise<ImportedPptxLayoutSummary[]> {
  const layoutEntries = entries
    .filter((entry) =>
      /^ppt\/slideLayouts\/slideLayout\d+\.xml$/i.test(entry.name),
    )
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const summaries: ImportedPptxLayoutSummary[] = [];
  for (const [index, entry] of layoutEntries.slice(0, 200).entries()) {
    const summary = extractLayoutSummary(
      await readXml(entry),
      entry.name,
      pageSize,
      index,
    );
    if (summary) summaries.push(summary);
  }
  return summaries;
}

function fallbackColors(colors: Record<string, string>) {
  const primary = colors.accent1 ?? "5B5CF0";
  const accent = colors.accent2 ?? colors.accent3 ?? "23C9B8";
  const background = colors.lt1 ?? colors.lt2 ?? "FFFFFF";
  const text = colors.dk1 ?? colors.dk2 ?? "15182B";
  const secondary = colors.accent3 ?? colors.accent2 ?? primary;
  return { primary, accent, background, text, secondary };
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
  try {
    const opened = await openValidatedPptxPackage(await file.arrayBuffer(), {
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
  const inferredLayouts = await extractLayoutSummaries(entries, pageSize);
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
  const aspectRatio = pageSize.width / pageSize.height;
  if (Math.abs(aspectRatio - 16 / 9) > 0.035) {
    warnings.push({
      code: "NON_WIDESCREEN",
      message: `原文件比例为 ${aspectRatio.toFixed(2)}:1；生成时将适配为 16:9。`,
    });
  }
  if (ignoredExternalLinks) {
    warnings.push({
      code: "EXTERNAL_LINKS_IGNORED",
      message: "原文件中的网页超链接未被复制到模板。",
    });
  }
  if (inferredLayouts.length) {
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
        "未找到可识别的版式结构；媒体、动画、宏与外部关系不会执行或复制。",
    });
  }

  const resolved = fallbackColors(extracted.colors);
  const importedAt = new Date().toISOString();
  const name = baseName(file.name);
  const template: Template = {
    id: `custom-${slug(name)}-${Date.now().toString(36)}`,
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
      inferenceVersion: "1.0",
      layouts: inferredLayouts,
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
      inferredLayouts,
    },
    warnings: warnings.map((warning) => warning.message),
    warningDetails: warnings,
  };
}
