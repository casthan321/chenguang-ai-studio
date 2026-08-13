import { XMLBuilder, XMLParser } from "fast-xml-parser";
import type JSZip from "jszip";

import {
  createStableId,
  createStudioDocument,
  normalizeStudioDocument,
} from "./studio-core";
import { inlineImageDimensions } from "./studio-image-layout";
import { importPptxTemplate } from "./pptx-import";
import {
  openValidatedPptxPackage,
  type PptxPackageValidationReport,
} from "./pptx-package-validator";
import type {
  JsonValue,
  StudioChartElement,
  StudioElement,
  StudioElementStyle,
  StudioFill,
  StudioFrame,
  StudioHyperlink,
  StudioImageElement,
  StudioSlide,
  StudioTableElement,
  StudioTextElement,
  StudioTextRun,
  StudioTextStyle,
} from "./studio-types";
import type {
  StudioElementEntrance,
  StudioMotionDirection,
  StudioSlideTransition,
} from "./studio-types";
import type {
  DeckSlide,
  DeckSpec,
  ImportedTemplateResult,
} from "./types";

const EMU_PER_INCH = 914_400;
const MAX_INLINE_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_OPAQUE_SNAPSHOT = 12_000;

type XmlNode = Record<string, unknown>;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true,
  parseAttributeValue: false,
  trimValues: false,
  processEntities: false,
});
const compactXmlBuilder = new XMLBuilder({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  suppressEmptyNode: true,
  format: false,
});

export type PptxEditableObjectType = "text" | "shape" | "image" | "chart" | "table";

export interface PptxOpaqueObjectRecord {
  slideId: string;
  slidePart: string;
  sourceId?: string;
  name?: string;
  kind:
    | "group"
    | "connector"
    | "diagram"
    | "media"
    | "ole"
    | "animation"
    | "transition"
    | "unsupported-shape"
    | "unsupported-image"
    | "unsupported-graphic"
    | "unknown";
  reason: string;
  relationshipIds: string[];
  /** Inert, capped XML/JSON snapshot for inspection; the full source package is returned separately. */
  snapshot?: string;
}

export interface PptxImportWarningDetail {
  code:
    | "MASTER_VISUALS_NOT_EDITABLE"
    | "LAYOUT_STYLE_APPROXIMATED"
    | "LAYER_ORDER_APPROXIMATED"
    | "UNSUPPORTED_OBJECT_RETAINED_IN_SOURCE"
    | "ANIMATION_NOT_EDITABLE"
    | "TRANSITION_NOT_EDITABLE"
    | "ANIMATION_MAPPED_FOR_WEB"
    | "TRANSITION_MAPPED_FOR_WEB"
    | "HYPERLINK_SCOPE_APPROXIMATED"
    | "FONT_FALLBACK_POSSIBLE"
    | "IMAGE_TOO_LARGE"
    | "UNSUPPORTED_MEDIA"
    | "CHART_STYLE_APPROXIMATED"
    | "TABLE_STYLE_APPROXIMATED";
  message: string;
  slideId?: string;
  objectId?: string;
}

export interface PptxDocumentFidelityReport {
  level: "editable-with-boundaries" | "structure-only";
  sourceFileName: string;
  sourceSlideCount: number;
  importedSlideCount: number;
  editableObjectCount: number;
  editableObjects: Record<PptxEditableObjectType, number>;
  hiddenSlideCount: number;
  notesSlideCount: number;
  hyperlinkCount: number;
  opaqueObjectCount: number;
  opaqueObjects: PptxOpaqueObjectRecord[];
  warnings: PptxImportWarningDetail[];
  preserved: string[];
  approximated: string[];
  unsupported: string[];
  packageValidation: PptxPackageValidationReport;
}

export interface ImportedPptxDocumentResult {
  document: ReturnType<typeof normalizeStudioDocument>;
  template: ImportedTemplateResult["template"];
  templateResult: ImportedTemplateResult;
  fidelity: PptxDocumentFidelityReport;
  /** Original validated bytes, retained for future source-package patch export. */
  sourcePackage: {
    fileName: string;
    mediaType: "application/vnd.openxmlformats-officedocument.presentationml.presentation";
    bytes: Uint8Array;
  };
}

interface Relationship {
  id: string;
  type: string;
  target: string;
  targetMode: string;
  ownerPart: string;
  resolvedTarget?: string;
}

interface SlideSource {
  part: string;
  relationshipId: string;
  slideId: string;
  xml: XmlNode;
  rawXml: string;
  relationships: Map<string, Relationship>;
  layoutPart?: string;
}

interface ImportState {
  zip: JSZip;
  templateResult: ImportedTemplateResult;
  sourceFileName: string;
  pageSize: { width: number; height: number };
  slideIdByPart: Map<string, string>;
  assets: ReturnType<typeof normalizeStudioDocument>["assets"];
  assetIdByPart: Map<string, string>;
  editableObjects: Record<PptxEditableObjectType, number>;
  opaqueObjects: PptxOpaqueObjectRecord[];
  warnings: PptxImportWarningDetail[];
  hyperlinkCount: number;
  baseDocument: ReturnType<typeof normalizeStudioDocument>;
}

function isRecord(value: unknown): value is XmlNode {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function record(value: unknown): XmlNode | undefined {
  const firstValue = Array.isArray(value) ? value[0] : value;
  return isRecord(firstValue) ? firstValue : undefined;
}

function array<T = unknown>(value: unknown): T[] {
  if (value === undefined || value === null) return [];
  return (Array.isArray(value) ? value : [value]) as T[];
}

function string(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return undefined;
}

function number(value: unknown): number | undefined {
  const parsed = Number(string(value));
  return Number.isFinite(parsed) ? parsed : undefined;
}

function attr(node: XmlNode | undefined, name: string): string | undefined {
  return string(node?.[`@_${name}`]);
}

function allNodes(value: unknown, key: string): XmlNode[] {
  const output: XmlNode[] = [];
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (!isRecord(node)) return;
    for (const [childKey, child] of Object.entries(node)) {
      if (childKey === key) {
        for (const candidate of array(child)) {
          if (isRecord(candidate)) output.push(candidate);
        }
      }
      visit(child);
    }
  };
  visit(value);
  return output;
}

function allTextValues(value: unknown): string[] {
  const output: string[] = [];
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (!isRecord(node)) return;
    for (const [key, child] of Object.entries(node)) {
      if (key === "t") {
        for (const candidate of array(child)) {
          const value = string(candidate);
          if (value !== undefined) output.push(value);
          else visit(candidate);
        }
      } else {
        visit(child);
      }
    }
  };
  visit(value);
  return output;
}

function ownerPartFromRelationshipsPath(path: string): string {
  if (path === "_rels/.rels") return "";
  const match = path.match(/^(.*)\/_rels\/([^/]+)\.rels$/i);
  return match ? `${match[1]}/${match[2]}` : "";
}

function relationshipPathForPart(part: string): string {
  const separator = part.lastIndexOf("/");
  const directory = separator >= 0 ? part.slice(0, separator) : "";
  const fileName = separator >= 0 ? part.slice(separator + 1) : part;
  return `${directory ? `${directory}/` : ""}_rels/${fileName}.rels`;
}

function resolveInternalTarget(ownerPart: string, target: string): string | undefined {
  const cleanTarget = target.replace(/\\/g, "/").split(/[?#]/, 1)[0];
  const source = cleanTarget.startsWith("/")
    ? cleanTarget.slice(1)
    : `${ownerPart.includes("/") ? ownerPart.slice(0, ownerPart.lastIndexOf("/") + 1) : ""}${cleanTarget}`;
  const segments: string[] = [];
  for (const segment of source.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (!segments.length) return undefined;
      segments.pop();
    } else {
      segments.push(segment);
    }
  }
  return segments.join("/");
}

async function readXml(zip: JSZip, part: string): Promise<{ raw: string; xml: XmlNode }> {
  const entry = zip.file(part);
  if (!entry) throw new Error(`PPTX is missing ${part}.`);
  const raw = await entry.async("string");
  if (/<!DOCTYPE|<!ENTITY/i.test(raw)) {
    throw new Error(`Unsafe XML entity declaration in ${part}.`);
  }
  const parsed = parser.parse(raw) as unknown;
  if (!isRecord(parsed)) throw new Error(`Cannot parse ${part}.`);
  return { raw, xml: parsed };
}

async function relationshipsForPart(
  zip: JSZip,
  ownerPart: string,
): Promise<Map<string, Relationship>> {
  const path = relationshipPathForPart(ownerPart);
  if (!zip.file(path)) return new Map();
  const { xml } = await readXml(zip, path);
  const actualOwner = ownerPartFromRelationshipsPath(path);
  const relationships = allNodes(xml, "Relationship").map((node): Relationship => {
    const target = attr(node, "Target")?.trim() ?? "";
    const targetMode = attr(node, "TargetMode")?.trim().toLowerCase() ?? "";
    return {
      id: attr(node, "Id")?.trim() ?? "",
      type: attr(node, "Type")?.trim() ?? "",
      target,
      targetMode,
      ownerPart: actualOwner,
      resolvedTarget:
        targetMode === "external"
          ? undefined
          : resolveInternalTarget(actualOwner, target),
    };
  });
  return new Map(relationships.map((relationship) => [relationship.id, relationship]));
}

function frameFromNode(
  node: XmlNode,
  fallback: StudioFrame,
): StudioFrame {
  const shapeProperties = record(node.spPr);
  const transform =
    record(shapeProperties?.xfrm) ?? record(node.xfrm) ?? record(node.grpSpPr)?.xfrm as XmlNode | undefined;
  const xfrm = record(transform);
  const offset = record(xfrm?.off);
  const extent = record(xfrm?.ext);
  const x = number(attr(offset, "x"));
  const y = number(attr(offset, "y"));
  const width = number(attr(extent, "cx"));
  const height = number(attr(extent, "cy"));
  if (
    x === undefined ||
    y === undefined ||
    width === undefined ||
    height === undefined ||
    width <= 0 ||
    height <= 0
  ) {
    return { ...fallback };
  }
  return {
    x: x / EMU_PER_INCH,
    y: y / EMU_PER_INCH,
    width: width / EMU_PER_INCH,
    height: height / EMU_PER_INCH,
  };
}

function rotationFromNode(node: XmlNode): number {
  const shapeProperties = record(node.spPr);
  const transform = record(shapeProperties?.xfrm) ?? record(node.xfrm);
  return (number(attr(transform, "rot")) ?? 0) / 60_000;
}

function nonVisualShape(node: XmlNode): XmlNode | undefined {
  return (
    record(node.nvSpPr) ??
    record(node.nvPicPr) ??
    record(node.nvGraphicFramePr) ??
    record(node.nvCxnSpPr) ??
    record(node.nvGrpSpPr)
  );
}

function sourceIdentity(node: XmlNode): { id?: string; name?: string; description?: string } {
  const properties = record(nonVisualShape(node)?.cNvPr);
  return {
    id: attr(properties, "id"),
    name: attr(properties, "name"),
    description: attr(properties, "descr") ?? attr(properties, "title"),
  };
}

function placeholderType(node: XmlNode): string | undefined {
  const nonVisual = nonVisualShape(node);
  return attr(record(record(nonVisual?.nvPr)?.ph), "type");
}

function placeholderRole(node: XmlNode): StudioElement["role"] {
  const type = placeholderType(node);
  if (type === "title" || type === "ctrTitle") return "slide-title";
  if (type === "subTitle") return "subtitle";
  if (["dt", "ftr", "sldNum"].includes(type ?? "")) return "caption";
  return "body";
}

function layoutFallbackFrame(
  role: StudioElement["role"],
  layoutId: string,
  baseDocument: ReturnType<typeof normalizeStudioDocument>,
  pageSize: { width: number; height: number },
  ordinal: number,
): StudioFrame {
  const layout = baseDocument.theme.layouts.find((candidate) => candidate.id === layoutId);
  const desiredRole =
    role === "slide-title" || role === "deck-title"
      ? "title"
      : role === "caption"
        ? "footer"
        : "body";
  const candidates = layout?.regions.filter((region) => region.role === desiredRole) ?? [];
  const region = candidates[Math.min(ordinal, Math.max(0, candidates.length - 1))];
  if (region) {
    return {
      x: (region.frame.x / 13.333) * pageSize.width,
      y: (region.frame.y / 7.5) * pageSize.height,
      width: (region.frame.width / 13.333) * pageSize.width,
      height: (region.frame.height / 7.5) * pageSize.height,
    };
  }
  const margin = Math.min(0.7, pageSize.width * 0.055);
  if (role === "slide-title" || role === "deck-title") {
    return {
      x: margin,
      y: margin,
      width: pageSize.width - margin * 2,
      height: Math.min(1.1, pageSize.height * 0.18),
    };
  }
  return {
    x: margin,
    y: Math.min(1.6, pageSize.height * 0.24),
    width: pageSize.width - margin * 2,
    height: Math.max(0.5, pageSize.height - Math.min(1.6, pageSize.height * 0.24) - margin),
  };
}

function opacityFromColorNode(node: XmlNode | undefined): number {
  const alpha = record(node?.alpha);
  const value = number(attr(alpha, "val"));
  return value === undefined ? 1 : Math.max(0, Math.min(1, value / 100_000));
}

function resolveColor(
  value: unknown,
  state: ImportState,
  fallback: string,
): { color: string; opacity: number } {
  const container = record(value);
  if (!container) return { color: fallback, opacity: 1 };
  const srgb = record(container.srgbClr);
  const system = record(container.sysClr);
  const scheme = record(container.schemeClr);
  const preset = record(container.prstClr);
  const srgbValue = attr(srgb, "val")?.toUpperCase();
  const systemValue = attr(system, "lastClr")?.toUpperCase();
  const schemeKey = attr(scheme, "val");
  const schemeValue = schemeKey
    ? state.templateResult.metadata.themeColors[schemeKey]
    : undefined;
  const presetValue = attr(preset, "val");
  const named: Record<string, string> = {
    black: "000000",
    white: "FFFFFF",
    red: "FF0000",
    blue: "0000FF",
    green: "008000",
    gray: "808080",
    grey: "808080",
  };
  const color = [srgbValue, systemValue, schemeValue, named[presetValue ?? ""]]
    .find((candidate) => candidate && /^[0-9A-F]{6}$/i.test(candidate)) ?? fallback;
  return {
    color,
    opacity: opacityFromColorNode(srgb ?? system ?? scheme ?? preset),
  };
}

function fillFromProperties(
  properties: XmlNode | undefined,
  state: ImportState,
  fallback: string,
): StudioFill | undefined {
  if (!properties) return undefined;
  if (properties.noFill !== undefined) return { type: "none" };
  if (properties.solidFill !== undefined) {
    const resolved = resolveColor(properties.solidFill, state, fallback);
    return { type: "solid", color: resolved.color, opacity: resolved.opacity };
  }
  const gradient = record(properties.gradFill);
  if (gradient) {
    const stops = allNodes(record(gradient.gsLst), "gs")
      .slice(0, 16)
      .map((stop) => {
        const resolved = resolveColor(stop, state, fallback);
        return {
          offset: Math.max(0, Math.min(1, (number(attr(stop, "pos")) ?? 0) / 100_000)),
          color: resolved.color,
          opacity: resolved.opacity,
        };
      });
    return {
      type: "gradient",
      color: stops[0]?.color ?? fallback,
      opacity: stops[0]?.opacity ?? 1,
      gradient: {
        angle: (number(attr(record(gradient.lin), "ang")) ?? 0) / 60_000,
        stops,
      },
    };
  }
  return undefined;
}

function styleFromShape(node: XmlNode, state: ImportState): StudioElementStyle | undefined {
  const properties = record(node.spPr);
  if (!properties) return undefined;
  const fill = fillFromProperties(properties, state, state.templateResult.template.colors.background);
  const line = record(properties.ln);
  const lineFill = fillFromProperties(line, state, state.templateResult.template.colors.text);
  const width = (number(attr(line, "w")) ?? 0) / 12_700;
  const dash = attr(record(line?.prstDash), "val");
  const stroke =
    line && line.noFill === undefined
      ? {
          color: lineFill?.color ?? state.templateResult.template.colors.text,
          width: width > 0 ? width : 1,
          opacity: lineFill?.opacity ?? 1,
          dash: dash === "dash" || dash === "sysDash" ? ("dash" as const) : dash?.toLowerCase().includes("dot") ? ("dot" as const) : ("solid" as const),
        }
      : undefined;
  if (!fill && !stroke) return undefined;
  return { fill, stroke };
}

function paragraphsFromShape(node: XmlNode): XmlNode[] {
  return array<XmlNode>(record(node.txBody)?.p).filter(isRecord);
}

function runText(node: XmlNode): string {
  const value = node.t;
  return string(Array.isArray(value) ? value[0] : value) ?? "";
}

function textRunsAndStyle(
  node: XmlNode,
  state: ImportState,
  role: StudioElement["role"],
): { text: string; runs: StudioTextRun[]; style: StudioTextStyle } {
  const paragraphs = paragraphsFromShape(node);
  const runs: StudioTextRun[] = [];
  let firstRunProperties: XmlNode | undefined;
  for (const [paragraphIndex, paragraph] of paragraphs.entries()) {
    const paragraphDefaults =
      record(record(paragraph.pPr)?.defRPr) ?? record(paragraph.endParaRPr);
    const paragraphRuns = [
      ...array<XmlNode>(paragraph.r).filter(isRecord),
      ...array<XmlNode>(paragraph.fld).filter(isRecord),
    ];
    if (!paragraphRuns.length && paragraph.endParaRPr) {
      paragraphRuns.push({ rPr: paragraph.endParaRPr, t: "" });
    }
    for (const run of paragraphRuns) {
      const properties = record(run.rPr) ?? paragraphDefaults;
      firstRunProperties ??= properties;
      const resolved = resolveColor(properties?.solidFill, state, state.templateResult.template.colors.text);
      const fontSize = (number(attr(properties, "sz")) ?? 1_800) / 100;
      const font = attr(record(properties?.latin), "typeface") || attr(record(properties?.ea), "typeface");
      const text = runText(run);
      if (text) {
        runs.push({
          text,
          style: {
            fontFamily:
              font ||
              (role === "slide-title" || role === "deck-title"
                ? state.templateResult.template.typography.headingFont
                : state.templateResult.template.typography.bodyFont),
            fontSize,
            color: resolved.color,
            bold: ["1", "true", "on"].includes(attr(properties, "b") ?? ""),
            italic: ["1", "true", "on"].includes(attr(properties, "i") ?? ""),
            underline: ![undefined, "none"].includes(attr(properties, "u")),
          },
        });
      }
    }
    if (paragraphIndex < paragraphs.length - 1) runs.push({ text: "\n" });
  }
  const firstParagraphProperties = record(paragraphs[0]?.pPr);
  firstRunProperties ??=
    record(firstParagraphProperties?.defRPr) ??
    record(paragraphs[0]?.endParaRPr);
  const firstResolved = resolveColor(
    firstRunProperties?.solidFill,
    state,
    state.templateResult.template.colors.text,
  );
  const firstFont =
    attr(record(firstRunProperties?.latin), "typeface") ||
    attr(record(firstRunProperties?.ea), "typeface");
  const size = (number(attr(firstRunProperties, "sz")) ?? (role === "slide-title" ? 3_600 : 1_800)) / 100;
  const alignValue = attr(firstParagraphProperties, "algn");
  const style: StudioTextStyle = {
    fontFamily:
      firstFont ||
      (role === "slide-title" || role === "deck-title"
        ? state.templateResult.template.typography.headingFont
        : state.templateResult.template.typography.bodyFont),
    fontSize: size,
    color: firstResolved.color,
    bold: ["1", "true", "on"].includes(attr(firstRunProperties, "b") ?? ""),
    italic: ["1", "true", "on"].includes(attr(firstRunProperties, "i") ?? ""),
    underline: ![undefined, "none"].includes(attr(firstRunProperties, "u")),
    align:
      alignValue === "ctr"
        ? "center"
        : alignValue === "r"
          ? "right"
          : alignValue === "just"
            ? "justify"
            : "left",
    verticalAlign: "top",
    lineHeight: 1.16,
    paragraphSpacing: 0,
    list:
      firstParagraphProperties?.buAutoNum !== undefined
        ? "number"
        : firstParagraphProperties?.buChar !== undefined
          ? "bullet"
          : "none",
    columns: 1,
    overflow: "shrink",
  };
  return { text: runs.map((run) => run.text).join(""), runs, style };
}

function shapeKind(node: XmlNode): StudioElement["type"] extends never ? never : "rectangle" | "rounded-rectangle" | "ellipse" | "line" | "arrow" | "triangle" | "hexagon" | undefined {
  const preset = attr(record(record(node.spPr)?.prstGeom), "prst");
  const mapping: Record<string, Exclude<ReturnType<typeof shapeKind>, undefined>> = {
    rect: "rectangle",
    roundRect: "rounded-rectangle",
    ellipse: "ellipse",
    line: "line",
    rightArrow: "arrow",
    triangle: "triangle",
    hexagon: "hexagon",
  };
  return preset ? mapping[preset] : undefined;
}

function objectHyperlink(
  node: XmlNode,
  relationships: Map<string, Relationship>,
  slideIdByPart: Map<string, string>,
): { hyperlink?: StudioHyperlink; relationshipIds: string[] } {
  const links = [...allNodes(node, "hlinkClick"), ...allNodes(node, "hlinkHover")];
  const relationshipIds = links
    .map((link) => attr(link, "id"))
    .filter((id): id is string => Boolean(id));
  for (const link of links) {
    const id = attr(link, "id");
    const relationship = id ? relationships.get(id) : undefined;
    if (!relationship) continue;
    const tooltip = attr(link, "tooltip");
    if (
      relationship.targetMode === "external" &&
      /^(?:https?:\/\/|mailto:)/i.test(relationship.target)
    ) {
      return { hyperlink: { url: relationship.target, tooltip }, relationshipIds };
    }
    const slideId = relationship.resolvedTarget
      ? slideIdByPart.get(relationship.resolvedTarget)
      : undefined;
    if (slideId) return { hyperlink: { slideId, tooltip }, relationshipIds };
  }
  return { relationshipIds };
}

function objectMetadata(
  slide: SlideSource,
  node: XmlNode,
  relationshipIds: string[],
): Record<string, JsonValue> {
  const source = sourceIdentity(node);
  return {
    pptxSource: {
      slidePart: slide.part,
      objectId: source.id ?? null,
      objectName: source.name ?? null,
      relationshipIds,
    },
  };
}

function opaqueSnapshot(node: XmlNode): string | undefined {
  try {
    const xml = compactXmlBuilder.build(node);
    return String(xml).slice(0, MAX_OPAQUE_SNAPSHOT);
  } catch {
    try {
      return JSON.stringify(node).slice(0, MAX_OPAQUE_SNAPSHOT);
    } catch {
      return undefined;
    }
  }
}

function recordOpaque(
  state: ImportState,
  slide: SlideSource,
  node: XmlNode,
  kind: PptxOpaqueObjectRecord["kind"],
  reason: string,
): void {
  const source = sourceIdentity(node);
  const relationshipIds = [
    ...allNodes(node, "blip"),
    ...allNodes(node, "chart"),
    ...allNodes(node, "hlinkClick"),
  ]
    .map((candidate) => attr(candidate, "embed") ?? attr(candidate, "link") ?? attr(candidate, "id"))
    .filter((value): value is string => Boolean(value));
  state.opaqueObjects.push({
    slideId: slide.slideId,
    slidePart: slide.part,
    sourceId: source.id,
    name: source.name,
    kind,
    reason,
    relationshipIds: [...new Set(relationshipIds)],
    snapshot: opaqueSnapshot(node),
  });
  state.warnings.push({
    code: "UNSUPPORTED_OBJECT_RETAINED_IN_SOURCE",
    message: `${source.name || kind} remains in the validated source package but is not yet editable.`,
    slideId: slide.slideId,
    objectId: source.id,
  });
}

function importShape(
  state: ImportState,
  slide: SlideSource,
  node: XmlNode,
  layoutId: string,
  ordinal: number,
): StudioElement | undefined {
  const identity = sourceIdentity(node);
  const role = placeholderRole(node);
  const fallback = layoutFallbackFrame(role, layoutId, state.baseDocument, state.pageSize, ordinal);
  const frame = frameFromNode(node, fallback);
  const { text, runs, style: textStyle } = textRunsAndStyle(node, state, role);
  const shape = shapeKind(node);
  const style = styleFromShape(node, state);
  const { hyperlink, relationshipIds } = objectHyperlink(
    node,
    slide.relationships,
    state.slideIdByPart,
  );
  if (hyperlink) {
    state.hyperlinkCount += 1;
    const wholeShapeLinks = allNodes(record(nonVisualShape(node)?.cNvPr), "hlinkClick")
      .map((link) => attr(link, "id"))
      .filter(Boolean);
    if (!wholeShapeLinks.length && relationshipIds.length) {
      state.warnings.push({
        code: "HYPERLINK_SCOPE_APPROXIMATED",
        message: `${identity.name || "Text object"} contains a run-level hyperlink; Studio currently applies the first link to the whole object.`,
        slideId: slide.slideId,
        objectId: identity.id,
      });
    }
  }
  const id = createStableId("element", `${slide.part}:${identity.id || ordinal}`);
  const common = {
    id,
    name: identity.name || (text.trim().slice(0, 80) || `Object ${ordinal + 1}`),
    frame,
    rotation: rotationFromNode(node),
    zIndex: number(identity.id) ?? ordinal,
    locked: false,
    visible: !["1", "true", "on"].includes(
      attr(record(nonVisualShape(node)?.cNvPr), "hidden") ?? "",
    ),
    opacity: 1,
    role,
    altText: identity.description,
    hyperlink,
    style,
    metadata: objectMetadata(slide, node, relationshipIds),
  };

  const properties = record(node.spPr);
  const textBox = ["1", "true", "on"].includes(attr(record(record(node.nvSpPr)?.cNvSpPr), "txBox") ?? "");
  const presetGeometry = attr(record(properties?.prstGeom), "prst");
  const hasUnsupportedGeometry =
    !shape && Boolean(presetGeometry || properties?.custGeom !== undefined);
  if (hasUnsupportedGeometry) {
    recordOpaque(
      state,
      slide,
      node,
      "unsupported-shape",
      `PowerPoint preset geometry ${presetGeometry || "custom"} is not supported. Its text is imported separately when present.`,
    );
  }
  const visuallyTextOnly =
    textBox ||
    (!shape && !hasUnsupportedGeometry) ||
    (properties?.noFill !== undefined && record(properties?.ln)?.noFill !== undefined);
  if (text.trim() && visuallyTextOnly) {
    state.editableObjects.text += 1;
    return {
      ...common,
      type: "text",
      text,
      runs: runs.length > 1 ? runs : undefined,
      textStyle,
    } satisfies StudioTextElement;
  }
  if (shape) {
    state.editableObjects.shape += 1;
    return {
      ...common,
      type: "shape",
      shape,
      text: text || undefined,
      textStyle: text ? textStyle : undefined,
    };
  }
  if (text.trim()) {
    state.editableObjects.text += 1;
    return {
      ...common,
      type: "text",
      text,
      runs: runs.length > 1 ? runs : undefined,
      textStyle,
    } satisfies StudioTextElement;
  }
  if (hasUnsupportedGeometry) return undefined;
  recordOpaque(
    state,
    slide,
    node,
    "unsupported-shape",
    `PowerPoint preset geometry ${attr(record(properties?.prstGeom), "prst") || "custom"} is not supported.`,
  );
  return undefined;
}

function base64(bytes: Uint8Array): string {
  let output = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    output += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return globalThis.btoa(output);
}

function mediaType(bytes: Uint8Array): "image/png" | "image/jpeg" | "image/gif" | undefined {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  )
    return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return "image/jpeg";
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46
  )
    return "image/gif";
  return undefined;
}

async function importPicture(
  state: ImportState,
  slide: SlideSource,
  node: XmlNode,
  ordinal: number,
): Promise<StudioImageElement | undefined> {
  const identity = sourceIdentity(node);
  const blip = record(record(node.blipFill)?.blip);
  const relationshipId = attr(blip, "embed");
  const relationship = relationshipId
    ? slide.relationships.get(relationshipId)
    : undefined;
  const mediaPart = relationship?.resolvedTarget;
  if (!mediaPart || !/^ppt\/media\/[^/]+$/i.test(mediaPart)) {
    recordOpaque(
      state,
      slide,
      node,
      "unsupported-image",
      "Picture does not resolve to an internal PowerPoint media part.",
    );
    return undefined;
  }
  const entry = state.zip.file(mediaPart);
  if (!entry) {
    recordOpaque(state, slide, node, "unsupported-image", `Missing media part ${mediaPart}.`);
    return undefined;
  }
  const bytes = await entry.async("uint8array");
  if (bytes.byteLength > MAX_INLINE_IMAGE_BYTES) {
    state.warnings.push({
      code: "IMAGE_TOO_LARGE",
      message: `${identity.name || mediaPart} exceeds the Studio 8 MiB inline-image limit.`,
      slideId: slide.slideId,
      objectId: identity.id,
    });
    recordOpaque(
      state,
      slide,
      node,
      "unsupported-image",
      "Image exceeds the editable inline-image limit.",
    );
    return undefined;
  }
  const mime = mediaType(bytes);
  if (!mime) {
    state.warnings.push({
      code: "UNSUPPORTED_MEDIA",
      message: `${identity.name || mediaPart} is not a supported PNG, JPEG, or GIF image.`,
      slideId: slide.slideId,
      objectId: identity.id,
    });
    recordOpaque(
      state,
      slide,
      node,
      "unsupported-image",
      "Only PNG, JPEG, and GIF media are editable in this import path.",
    );
    return undefined;
  }
  let assetId = state.assetIdByPart.get(mediaPart);
  let source: string;
  if (assetId) {
    source = state.assets.find((asset) => asset.id === assetId)?.source ?? "";
  } else {
    source = `data:${mime};base64,${base64(bytes)}`;
    assetId = createStableId("asset", mediaPart);
    const dimensions = inlineImageDimensions(source);
    state.assets.push({
      id: assetId,
      kind: "image",
      name: mediaPart.replace(/^.*\//, ""),
      source,
      mediaType: mime,
      width: dimensions?.width,
      height: dimensions?.height,
      tags: ["pptx-import"],
    });
    state.assetIdByPart.set(mediaPart, assetId);
  }
  const sourceRectangle = record(record(node.blipFill)?.srcRect);
  const crop = {
    left: Math.max(0, Math.min(1, (number(attr(sourceRectangle, "l")) ?? 0) / 100_000)),
    top: Math.max(0, Math.min(1, (number(attr(sourceRectangle, "t")) ?? 0) / 100_000)),
    right: Math.max(0, Math.min(1, (number(attr(sourceRectangle, "r")) ?? 0) / 100_000)),
    bottom: Math.max(0, Math.min(1, (number(attr(sourceRectangle, "b")) ?? 0) / 100_000)),
  };
  const { hyperlink, relationshipIds } = objectHyperlink(
    node,
    slide.relationships,
    state.slideIdByPart,
  );
  if (hyperlink) state.hyperlinkCount += 1;
  state.editableObjects.image += 1;
  return {
    id: createStableId("element", `${slide.part}:${identity.id || `pic-${ordinal}`}`),
    name: identity.name || `Picture ${ordinal + 1}`,
    type: "image",
    frame: frameFromNode(node, {
      x: 1,
      y: 1.4,
      width: state.pageSize.width * 0.45,
      height: state.pageSize.height * 0.55,
    }),
    rotation: rotationFromNode(node),
    zIndex: number(identity.id) ?? ordinal,
    locked: false,
    visible: true,
    opacity: 1,
    role: "body",
    altText: identity.description || identity.name || "Imported PowerPoint image",
    hyperlink,
    assetId,
    fit: sourceRectangle ? "cover" : "fill",
    crop,
    focalPoint: { x: 0.5, y: 0.5 },
    metadata: objectMetadata(slide, node, [relationshipId, ...relationshipIds].filter(Boolean) as string[]),
  };
}

function cacheValues(node: XmlNode | undefined): string[] {
  if (!node) return [];
  const cache =
    record(node.strRef)?.strCache ??
    record(node.numRef)?.numCache ??
    record(node.multiLvlStrRef)?.multiLvlStrCache ??
    record(node.strLit) ??
    record(node.numLit);
  return allNodes(cache, "pt")
    .map((point) => ({ index: number(attr(point, "idx")) ?? 0, value: string(point.v) ?? "" }))
    .sort((left, right) => left.index - right.index)
    .map((point) => point.value);
}

function chartSeriesName(series: XmlNode, index: number): string {
  const tx = record(series.tx);
  return cacheValues(tx)[0] || string(tx?.v) || `Series ${index + 1}`;
}

async function importChart(
  state: ImportState,
  slide: SlideSource,
  frameNode: XmlNode,
  chartPart: string,
  ordinal: number,
): Promise<StudioChartElement | undefined> {
  const identity = sourceIdentity(frameNode);
  const entry = state.zip.file(chartPart);
  if (!entry) return undefined;
  const { xml } = await readXml(state.zip, chartPart);
  const chart = record(xml.chartSpace)?.chart;
  const plotArea = record(record(chart)?.plotArea);
  const candidates: Array<{
    key: string;
    type: StudioChartElement["chartType"];
  }> = [
    { key: "barChart", type: "column" },
    { key: "lineChart", type: "line" },
    { key: "areaChart", type: "area" },
    { key: "pieChart", type: "pie" },
    { key: "doughnutChart", type: "doughnut" },
  ];
  const selected = candidates.find((candidate) => plotArea?.[candidate.key] !== undefined);
  if (!selected) {
    recordOpaque(
      state,
      slide,
      frameNode,
      "unsupported-graphic",
      "Chart type is not supported by the Studio chart model.",
    );
    return undefined;
  }
  const chartNode = record(plotArea?.[selected.key]);
  const sourceSeries = array<XmlNode>(chartNode?.ser).filter(isRecord);
  const categories = cacheValues(record(sourceSeries[0]?.cat));
  const series = sourceSeries.map((item, index) => ({
    name: chartSeriesName(item, index),
    values: cacheValues(record(item.val) ?? record(item.yVal)).map((value) => {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : 0;
    }),
  }));
  if (!categories.length || !series.length) {
    recordOpaque(
      state,
      slide,
      frameNode,
      "unsupported-graphic",
      "Chart cache is empty or cannot be represented safely.",
    );
    return undefined;
  }
  const barDirection = attr(record(chartNode?.barDir), "val");
  const { hyperlink, relationshipIds } = objectHyperlink(
    frameNode,
    slide.relationships,
    state.slideIdByPart,
  );
  if (hyperlink) state.hyperlinkCount += 1;
  state.editableObjects.chart += 1;
  state.warnings.push({
    code: "CHART_STYLE_APPROXIMATED",
    message: `${identity.name || "Chart"} data is editable; advanced chart formatting is approximated.`,
    slideId: slide.slideId,
    objectId: identity.id,
  });
  return {
    id: createStableId("element", `${slide.part}:${identity.id || `chart-${ordinal}`}`),
    name: identity.name || `Chart ${ordinal + 1}`,
    type: "chart",
    frame: frameFromNode(frameNode, {
      x: 1,
      y: 1.4,
      width: state.pageSize.width * 0.65,
      height: state.pageSize.height * 0.55,
    }),
    rotation: rotationFromNode(frameNode),
    zIndex: number(identity.id) ?? ordinal,
    locked: false,
    visible: true,
    opacity: 1,
    role: "data",
    altText: identity.description || identity.name || "Imported PowerPoint chart",
    hyperlink,
    chartType:
      selected.key === "barChart" && barDirection === "bar" ? "bar" : selected.type,
    categories,
    series,
    showLegend: record(chart)?.legend !== undefined,
    showLabels: allNodes(chartNode, "dLbls").length > 0,
    metadata: {
      ...objectMetadata(slide, frameNode, relationshipIds),
      pptxChartPart: chartPart,
    },
  };
}

function importTable(
  state: ImportState,
  slide: SlideSource,
  frameNode: XmlNode,
  table: XmlNode,
  ordinal: number,
): StudioTableElement | undefined {
  const identity = sourceIdentity(frameNode);
  const sourceRows = array<XmlNode>(table.tr).filter(isRecord);
  const rows = sourceRows.map((row) =>
    array<XmlNode>(row.tc)
      .filter(isRecord)
      .map((cell) => allTextValues(cell).join("")),
  );
  const columnCount = Math.max(0, ...rows.map((row) => row.length));
  if (!columnCount || !rows.length) return undefined;
  const widths = array<XmlNode>(record(table.tblGrid)?.gridCol)
    .filter(isRecord)
    .map((column) => (number(attr(column, "w")) ?? 0) / EMU_PER_INCH);
  const tableProperties = record(table.tblPr);
  const firstRow = attr(tableProperties, "firstRow")?.toLowerCase();
  // Most producers (including PptxGenJS) style a header row without writing
  // `firstRow`; only an explicit false value suppresses the editable header.
  const headerVisible =
    firstRow === undefined || ["1", "true", "on"].includes(firstRow);
  const striped = ["1", "true", "on"].includes(
    attr(tableProperties, "bandRow")?.toLowerCase() ?? "",
  );
  const header = headerVisible ? rows[0] : undefined;
  const columns = Array.from({ length: columnCount }, (_, index) => ({
    key: `column-${index + 1}`,
    label: header?.[index] || `Column ${index + 1}`,
    width: widths[index] || undefined,
  }));
  const bodyRows = rows.slice(headerVisible ? 1 : 0).map((row) =>
    Object.fromEntries(
      columns.map((column, index) => [column.key, { value: row[index] ?? "" }]),
    ),
  );
  const { hyperlink, relationshipIds } = objectHyperlink(
    frameNode,
    slide.relationships,
    state.slideIdByPart,
  );
  if (hyperlink) state.hyperlinkCount += 1;
  state.editableObjects.table += 1;
  state.warnings.push({
    code: "TABLE_STYLE_APPROXIMATED",
    message: `${identity.name || "Table"} cells are editable; merges and advanced border styles are approximated.`,
    slideId: slide.slideId,
    objectId: identity.id,
  });
  return {
    id: createStableId("element", `${slide.part}:${identity.id || `table-${ordinal}`}`),
    name: identity.name || `Table ${ordinal + 1}`,
    type: "table",
    frame: frameFromNode(frameNode, {
      x: 1,
      y: 1.4,
      width: state.pageSize.width * 0.7,
      height: state.pageSize.height * 0.5,
    }),
    rotation: rotationFromNode(frameNode),
    zIndex: number(identity.id) ?? ordinal,
    locked: false,
    visible: true,
    opacity: 1,
    role: "data",
    altText: identity.description,
    hyperlink,
    columns,
    rows: bodyRows,
    headerVisible,
    striped,
    metadata: objectMetadata(slide, frameNode, relationshipIds),
  };
}

async function importGraphicFrame(
  state: ImportState,
  slide: SlideSource,
  node: XmlNode,
  ordinal: number,
): Promise<StudioElement | undefined> {
  const graphicData = record(record(node.graphic)?.graphicData);
  const chartReference = record(graphicData?.chart);
  const chartRelationshipId = attr(chartReference, "id");
  if (chartRelationshipId) {
    const chartPart = slide.relationships.get(chartRelationshipId)?.resolvedTarget;
    if (chartPart && /^ppt\/charts\/chart\d+\.xml$/i.test(chartPart)) {
      return importChart(state, slide, node, chartPart, ordinal);
    }
  }
  const table = record(graphicData?.tbl);
  if (table) return importTable(state, slide, node, table, ordinal);
  recordOpaque(
    state,
    slide,
    node,
    graphicData?.relIds ? "diagram" : "unsupported-graphic",
    "Graphic frame is not a basic editable chart or table.",
  );
  return undefined;
}

function slideRoot(source: SlideSource): XmlNode {
  return record(source.xml.sld) ?? {};
}

function slideTree(source: SlideSource): XmlNode {
  return record(record(slideRoot(source).cSld)?.spTree) ?? {};
}

function slideHidden(source: SlideSource): boolean {
  return ["0", "false", "off"].includes(attr(slideRoot(source), "show")?.toLowerCase() ?? "");
}

async function notesForSlide(source: SlideSource, zip: JSZip): Promise<string> {
  const notesRelationship = [...source.relationships.values()].find((relationship) =>
    relationship.type.toLowerCase().endsWith("/notesslide"),
  );
  const part = notesRelationship?.resolvedTarget;
  if (!part || !zip.file(part)) return "";
  const { xml } = await readXml(zip, part);
  const shapes = allNodes(record(record(xml.notes)?.cSld), "sp");
  const body: string[] = [];
  const fallback: string[] = [];
  for (const shape of shapes) {
    const text = paragraphsFromShape(shape)
      .map((paragraph) => allTextValues(paragraph).join(""))
      .join("\n")
      .trim();
    if (!text) continue;
    const type = placeholderType(shape);
    if (type === "body") body.push(text);
    else if (!["sldNum", "hdr", "ftr", "dt"].includes(type ?? "")) fallback.push(text);
  }
  return (body.length ? body : fallback).join("\n\n");
}

function slideBackground(source: SlideSource, state: ImportState): StudioFill | undefined {
  const backgroundProperties = record(record(record(slideRoot(source).cSld)?.bg)?.bgPr);
  return fillFromProperties(
    backgroundProperties,
    state,
    state.templateResult.template.colors.background,
  );
}

function importedSlideType(category: string | undefined, index: number): StudioSlide["type"] {
  if (category === "cover") return "cover";
  if (category === "section") return "section";
  if (category === "data") return "data";
  if (category === "blank" || category === "custom") return "custom";
  return index === 0 ? "cover" : "content";
}

function chooseSlideName(elements: StudioElement[], index: number): string {
  const title = elements.find(
    (element): element is StudioTextElement =>
      element.type === "text" && element.role === "slide-title" && Boolean(element.text.trim()),
  );
  if (title) return title.text.trim().slice(0, 160);
  const best = elements
    .filter((element): element is StudioTextElement => element.type === "text" && Boolean(element.text.trim()))
    .sort((left, right) => right.textStyle.fontSize - left.textStyle.fontSize)[0];
  if (best) {
    best.role = index === 0 ? "deck-title" : "slide-title";
    return best.text.trim().slice(0, 160);
  }
  return `Slide ${index + 1}`;
}

function motionDirection(value: string | undefined): StudioMotionDirection {
  if (value === "l" || value === "left") return "left";
  if (value === "u" || value === "up") return "up";
  if (value === "d" || value === "down") return "down";
  return "right";
}

function transitionDuration(node: XmlNode): number {
  const explicit = number(attr(node, "dur"));
  if (explicit !== undefined)
    return Math.max(0, Math.min(10_000, explicit));
  const speed = attr(node, "spd")?.toLowerCase();
  return speed === "fast" ? 350 : speed === "slow" ? 1_000 : 550;
}

function mappedSlideTransition(value: unknown): StudioSlideTransition | undefined {
  const node = record(value);
  if (!node) return undefined;
  const type: StudioSlideTransition["type"] | undefined =
    node.fade !== undefined
      ? "fade"
      : node.push !== undefined
        ? "push"
        : node.wipe !== undefined
          ? "wipe"
          : undefined;
  if (!type) return undefined;
  const effect = record(node[type]);
  return {
    type,
    durationMs: transitionDuration(node),
    direction: motionDirection(attr(effect, "dir")),
  };
}

function elementPptxSourceId(element: StudioElement): string | undefined {
  const source = element.metadata?.pptxSource;
  if (!source || typeof source !== "object" || Array.isArray(source))
    return undefined;
  const objectId = source.objectId;
  return typeof objectId === "string" ? objectId : undefined;
}

function timingEntrance(node: XmlNode): StudioElementEntrance {
  const filter = (attr(node, "filter") ?? attr(node, "presetClass") ?? "")
    .toLowerCase();
  const type: StudioElementEntrance["type"] = /fly|float|ascend|descend/u.test(
    filter,
  )
    ? "float-in"
    : /fade/u.test(filter)
      ? "fade"
      : "appear";
  const conditions = allNodes(node, "cond");
  const delay = conditions
    .map((condition) => number(attr(condition, "delay")))
    .find((value) => value !== undefined);
  const duration = allNodes(node, "cTn")
    .map((timeline) => number(attr(timeline, "dur")))
    .find((value) => value !== undefined);
  const directionValue = attr(node, "dir") ?? attr(node, "from");
  const inferredDirection = /left/u.test(filter)
    ? "left"
    : /right/u.test(filter)
      ? "right"
      : /(?:top|up)/u.test(filter)
        ? "up"
        : /(?:bottom|down)/u.test(filter)
          ? "down"
          : undefined;
  return {
    type,
    delayMs: Math.max(0, Math.min(60_000, delay ?? 0)),
    durationMs: Math.max(0, Math.min(10_000, duration ?? 500)),
    direction: inferredDirection ?? motionDirection(directionValue),
  };
}

function mapSupportedEntrances(
  timing: unknown,
  elements: StudioElement[],
): number {
  const bySourceId = new Map(
    elements
      .map((element) => [elementPptxSourceId(element), element] as const)
      .filter(
        (entry): entry is readonly [string, StudioElement] => Boolean(entry[0]),
      ),
  );
  let mapped = 0;
  const candidates = [
    ...allNodes(timing, "animEffect"),
    ...allNodes(timing, "set"),
  ];
  for (const candidate of candidates) {
    const transition = attr(candidate, "transition")?.toLowerCase();
    if (transition && transition !== "in") continue;
    const targetIds = allNodes(candidate, "spTgt")
      .map((target) => attr(target, "spid"))
      .filter((id): id is string => Boolean(id));
    for (const targetId of targetIds) {
      const element = bySourceId.get(targetId);
      if (!element || element.entrance?.type !== undefined) continue;
      element.entrance = timingEntrance(candidate);
      mapped += 1;
    }
  }
  return mapped;
}

function markUnsupportedSlideFeatures(
  state: ImportState,
  slide: SlideSource,
  elements: StudioElement[],
): StudioSlideTransition | undefined {
  const root = slideRoot(slide);
  if (root.timing !== undefined) {
    const mappedCount = mapSupportedEntrances(root.timing, elements);
    state.opaqueObjects.push({
      slideId: slide.slideId,
      slidePart: slide.part,
      kind: "animation",
      reason:
        "The native animation timeline remains in the validated source package; supported entrances are mapped only to Studio Web preview.",
      relationshipIds: [],
      snapshot: opaqueSnapshot(record(root.timing) ?? {}),
    });
    state.warnings.push({
      code: mappedCount ? "ANIMATION_MAPPED_FOR_WEB" : "ANIMATION_NOT_EDITABLE",
      message: mappedCount
        ? `${mappedCount} supported entrance effect(s) were mapped to Studio Web preview; the native PowerPoint timeline remains source-package-only.`
        : "Slide animation timing was detected but could not be mapped safely; it remains only in the returned source package.",
      slideId: slide.slideId,
    });
  }
  let mappedTransition: StudioSlideTransition | undefined;
  if (root.transition !== undefined) {
    mappedTransition = mappedSlideTransition(root.transition);
    state.opaqueObjects.push({
      slideId: slide.slideId,
      slidePart: slide.part,
      kind: "transition",
      reason:
        "The native transition remains in the validated source package; supported types are mapped only to Studio Web preview.",
      relationshipIds: [],
      snapshot: opaqueSnapshot(record(root.transition) ?? {}),
    });
    state.warnings.push({
      code: mappedTransition
        ? "TRANSITION_MAPPED_FOR_WEB"
        : "TRANSITION_NOT_EDITABLE",
      message: mappedTransition
        ? `${mappedTransition.type} was mapped to Studio Web preview; editable PPTX re-export remains static.`
        : "The slide transition was detected but could not be mapped safely; it remains only in the returned source package.",
      slideId: slide.slideId,
    });
  }
  return mappedTransition;
}

async function loadSlideSources(
  zip: JSZip,
  presentationXml: XmlNode,
  presentationRawXml: string,
): Promise<SlideSource[]> {
  const presentationRelationships = await relationshipsForPart(zip, "ppt/presentation.xml");
  // Keep namespace-qualified relationship IDs distinct from the numeric `id`
  // attribute even when a producer writes the attributes in a different order.
  const orderedRelationshipIds = [...presentationRawXml.matchAll(
    /<(?:[\w.-]+:)?sldId\b([^>]*)\/?\s*>/gi,
  )]
    .map((match) =>
      match[1].match(/\s(?:[A-Za-z_][\w.-]*):id\s*=\s*(["'])(.*?)\1/i)?.[2],
    )
    .filter((id): id is string => Boolean(id));
  if (!orderedRelationshipIds.length) {
    orderedRelationshipIds.push(
      ...allNodes(presentationXml, "sldId")
        .map((node) => attr(node, "id"))
        .filter(
          (id): id is string => typeof id === "string" && !/^\d+$/.test(id),
        ),
    );
  }
  const fallbackParts = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));
  const entries = orderedRelationshipIds
    .map((relationshipId) => ({
      relationshipId,
      part: presentationRelationships.get(relationshipId)?.resolvedTarget,
    }))
    .filter((entry): entry is { relationshipId: string; part: string } =>
      Boolean(entry.part && /^ppt\/slides\/slide\d+\.xml$/i.test(entry.part)),
    );
  if (!entries.length) {
    entries.push(...fallbackParts.map((part, index) => ({ relationshipId: `fallback-${index + 1}`, part })));
  }
  const slideIdByPart = new Map(
    entries.map((entry) => [entry.part, createStableId("slide", entry.part)]),
  );
  return Promise.all(
    entries.map(async (entry) => {
      const parsed = await readXml(zip, entry.part);
      const relationships = await relationshipsForPart(zip, entry.part);
      const layoutPart = [...relationships.values()].find((relationship) =>
        relationship.type.toLowerCase().endsWith("/slidelayout"),
      )?.resolvedTarget;
      return {
        part: entry.part,
        relationshipId: entry.relationshipId,
        slideId: slideIdByPart.get(entry.part)!,
        xml: parsed.xml,
        rawXml: parsed.raw,
        relationships,
        layoutPart,
      };
    }),
  );
}

function pageSizeFromPresentation(presentationXml: XmlNode): { width: number; height: number } {
  const size = record(record(presentationXml.presentation)?.sldSz);
  const width = number(attr(size, "cx"));
  const height = number(attr(size, "cy"));
  if (!width || !height) throw new Error("PPTX slide size is missing or invalid.");
  return { width: width / EMU_PER_INCH, height: height / EMU_PER_INCH };
}

function layoutPartOrder(zip: JSZip): string[] {
  return Object.keys(zip.files)
    .filter((name) => /^ppt\/slideLayouts\/slideLayout\d+\.xml$/i.test(name))
    .sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));
}

function fidelityReport(
  state: ImportState,
  packageValidation: PptxPackageValidationReport,
  importedSlideCount: number,
): PptxDocumentFidelityReport {
  const editableObjectCount = Object.values(state.editableObjects).reduce(
    (sum, value) => sum + value,
    0,
  );
  return {
    level: editableObjectCount ? "editable-with-boundaries" : "structure-only",
    sourceFileName: state.sourceFileName,
    sourceSlideCount: packageValidation.slideCount,
    importedSlideCount,
    editableObjectCount,
    editableObjects: { ...state.editableObjects },
    hiddenSlideCount: packageValidation.hiddenSlideCount,
    notesSlideCount: packageValidation.notesCount,
    hyperlinkCount: state.hyperlinkCount,
    opaqueObjectCount: state.opaqueObjects.length,
    opaqueObjects: state.opaqueObjects,
    warnings: state.warnings,
    preserved: [
      "presentation slide order",
      "original page size",
      "hidden-slide state",
      "editable text and basic rich-text runs",
      "basic shapes and rotation",
      "embedded PNG/JPEG/GIF media and crop",
      "native chart data caches",
      "native table cell text",
      "speaker notes",
      "safe HTTP(S)/mailto and internal-slide hyperlink metadata",
      "slide-layout relationship",
    ],
    approximated: [
      "master and layout visual styling",
      "advanced shape geometry and effects",
      "font substitution and inherited text styles",
      "chart and table formatting",
      "object layer order when source IDs do not reflect XML order",
      "supported transitions and simple entrances as Studio Web-preview motion",
    ],
    unsupported: [
      "native group editing",
      "connectors and freeform geometry",
      "SmartArt and diagrams",
      "audio and video",
      "native PowerPoint animation timelines and unsupported transition kinds",
      "comments and collaboration metadata",
      "SVG/EMF/WMF editing",
      "OLE, ActiveX, macros, and custom XML (rejected)",
    ],
    packageValidation,
  };
}

/**
 * Open a normal PPTX as an editable Studio document. The returned source bytes
 * remain the fidelity anchor for unsupported/opaque OOXML objects.
 */
export async function importPptxDocument(
  file: File,
): Promise<ImportedPptxDocumentResult> {
  if (!file || !/\.pptx$/i.test(file.name) || file.size <= 0) {
    throw new Error("Choose a non-empty .pptx file.");
  }
  const sourceBytes = new Uint8Array(await file.arrayBuffer());
  const opened = await openValidatedPptxPackage(sourceBytes, {
    allowExternalHyperlinks: true,
    allowSafeChartWorkbooks: true,
  });
  const templateResult = await importPptxTemplate(file);
  const presentation = await readXml(opened.zip, "ppt/presentation.xml");
  const pageSize = pageSizeFromPresentation(presentation.xml);
  const sources = await loadSlideSources(opened.zip, presentation.xml, presentation.raw);
  if (!sources.length) throw new Error("PPTX contains no importable slides.");

  const placeholderDeck: DeckSpec = {
    title: file.name.replace(/\.pptx$/i, "") || "Imported presentation",
    language: "zh-CN",
    slides: sources.map(
      (source, index): DeckSlide => ({
        id: source.slideId,
        type: index === 0 ? "cover" : "content",
        title: `Slide ${index + 1}`,
        content: [],
        notes: "",
      }),
    ),
  };
  const baseDocument = createStudioDocument(placeholderDeck, templateResult.template);
  const layoutParts = layoutPartOrder(opened.zip);
  const layoutIdByPart = new Map(
    layoutParts.map((part, index) => [
      part,
      baseDocument.theme.layouts[index]?.id ?? baseDocument.theme.layouts[0]?.id,
    ]),
  );
  const defaultLayoutId = baseDocument.theme.layouts[0]?.id;
  if (!defaultLayoutId) throw new Error("Imported PPTX produced no editable Studio layout.");

  const state: ImportState = {
    zip: opened.zip,
    templateResult,
    sourceFileName: file.name,
    pageSize,
    slideIdByPart: new Map(sources.map((source) => [source.part, source.slideId])),
    assets: [],
    assetIdByPart: new Map(),
    editableObjects: { text: 0, shape: 0, image: 0, chart: 0, table: 0 },
    opaqueObjects: [],
    warnings: [
      {
        code: "MASTER_VISUALS_NOT_EDITABLE",
        message:
          "Native master visuals remain in the validated source package; this first import path exposes inferred layouts for editing.",
      },
      {
        code: "LAYOUT_STYLE_APPROXIMATED",
        message:
          "Slide-to-layout relationships are retained, while inherited placeholder styling is approximated by the Studio theme.",
      },
      {
        code: "LAYER_ORDER_APPROXIMATED",
        message:
          "Object layer order is reconstructed from PowerPoint shape IDs in this first import path.",
      },
      {
        code: "FONT_FALLBACK_POSSIBLE",
        message: "Fonts unavailable on this device or the export recipient may be substituted.",
      },
    ],
    hyperlinkCount: 0,
    baseDocument,
  };

  const importedSlides: StudioSlide[] = [];
  for (const [slideIndex, source] of sources.entries()) {
    const layoutId =
      (source.layoutPart ? layoutIdByPart.get(source.layoutPart) : undefined) ??
      defaultLayoutId;
    const tree = slideTree(source);
    const imported: StudioElement[] = [];
    let ordinal = 0;
    for (const shape of array<XmlNode>(tree.sp).filter(isRecord)) {
      const element = importShape(state, source, shape, layoutId, ordinal);
      if (element) imported.push(element);
      ordinal += 1;
    }
    for (const picture of array<XmlNode>(tree.pic).filter(isRecord)) {
      const element = await importPicture(state, source, picture, ordinal);
      if (element) imported.push(element);
      ordinal += 1;
    }
    for (const graphicFrame of array<XmlNode>(tree.graphicFrame).filter(isRecord)) {
      const element = await importGraphicFrame(state, source, graphicFrame, ordinal);
      if (element) imported.push(element);
      ordinal += 1;
    }
    for (const group of array<XmlNode>(tree.grpSp).filter(isRecord)) {
      recordOpaque(
        state,
        source,
        group,
        "group",
        "Native PowerPoint groups require child-coordinate transforms and are retained as opaque source objects.",
      );
      ordinal += 1;
    }
    for (const connector of array<XmlNode>(tree.cxnSp).filter(isRecord)) {
      recordOpaque(
        state,
        source,
        connector,
        "connector",
        "Connector endpoints are retained in the source package but are not yet editable.",
      );
      ordinal += 1;
    }
    const transition = markUnsupportedSlideFeatures(state, source, imported);
    imported.sort((left, right) => left.zIndex - right.zIndex);
    const layout = baseDocument.theme.layouts.find((candidate) => candidate.id === layoutId);
    const slideName = chooseSlideName(imported, slideIndex);
    const sectionId = createStableId("section", `${source.part}:content`);
    const blockId = createStableId("block", `${source.part}:objects`);
    importedSlides.push({
      id: source.slideId,
      name: slideName,
      type: importedSlideType(layout?.category, slideIndex),
      layoutId,
      masterId: layout?.masterId,
      background: slideBackground(source, state),
      hidden: slideHidden(source),
      notes: await notesForSlide(source, opened.zip),
      transition,
      sections: [
        {
          id: sectionId,
          name: "Imported slide objects",
          role: "content",
          locked: false,
          visible: true,
          blocks: [
            {
              id: blockId,
              name: "PowerPoint objects",
              kind: "content",
              frame: { x: 0, y: 0, width: pageSize.width, height: pageSize.height },
              layout: "absolute",
              locked: false,
              visible: true,
              elements: imported,
              metadata: {
                pptxSourcePart: source.part,
                pptxLayoutPart: source.layoutPart ?? null,
              },
            },
          ],
        },
      ],
      elements: imported,
      legacy: {
        pptxImport: {
          sourcePart: source.part,
          presentationRelationshipId: source.relationshipId,
          layoutPart: source.layoutPart ?? null,
          opaqueObjectIndexes: state.opaqueObjects
            .map((item, index) => (item.slideId === source.slideId ? index : -1))
            .filter((index) => index >= 0),
        },
      },
    });
  }

  const report = fidelityReport(state, opened.report, importedSlides.length);
  const layoutScaleX = pageSize.width / baseDocument.canvas.width;
  const layoutScaleY = pageSize.height / baseDocument.canvas.height;
  const importedThemeLayouts = baseDocument.theme.layouts.map((layout) => ({
    ...layout,
    regions: layout.regions.map((region) => ({
      ...region,
      frame: {
        x: region.frame.x * layoutScaleX,
        y: region.frame.y * layoutScaleY,
        width: region.frame.width * layoutScaleX,
        height: region.frame.height * layoutScaleY,
      },
    })),
  }));
  const document = normalizeStudioDocument({
    ...baseDocument,
    title: chooseSlideName(importedSlides[0]?.elements ?? [], 0) || placeholderDeck.title,
    canvas: { ...pageSize, unit: "inches" },
    theme: {
      ...baseDocument.theme,
      layouts: importedThemeLayouts,
      metadata: {
        ...baseDocument.theme.metadata,
        pptxImport: {
          sourceFileName: file.name,
          fidelityLevel: report.level,
          opaqueObjectCount: report.opaqueObjectCount,
          warningCount: report.warnings.length,
        },
      },
    },
    slides: importedSlides,
    assets: state.assets,
    storySections: [
      {
        id: createStableId("story", `${file.name}:imported`),
        name: "Imported presentation",
        objective: "Edit the imported PowerPoint while respecting fidelity boundaries.",
        slideIds: importedSlides.map((slide) => slide.id),
      },
    ],
    generation: {
      ...baseDocument.generation,
      slideCount: importedSlides.length,
      imageStrategy: state.assets.length ? "provided" : "placeholder",
      includeSpeakerNotes: importedSlides.some((slide) => slide.notes.trim()),
      sourcePolicy: "provided-only",
      visualStyle: "pptx-imported",
      skills: [...new Set([...baseDocument.generation.skills, "pptx-document-import"])],
    },
  });
  return {
    document,
    template: templateResult.template,
    templateResult,
    fidelity: report,
    sourcePackage: {
      fileName: file.name,
      mediaType:
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      bytes: opened.bytes,
    },
  };
}
