import { XMLParser } from "fast-xml-parser";
import JSZip from "jszip";

const PPTX_MIME =
  "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const ZIP_LOCAL_FILE = 0x04034b50;
const ZIP_CENTRAL_FILE = 0x02014b50;
const ZIP_END = 0x06054b50;
const ZIP64_SENTINEL = 0xffffffff;
const DEFAULT_MAX_INPUT_BYTES = 50 * 1024 * 1024;
const DEFAULT_MAX_ENTRY_BYTES = 64 * 1024 * 1024;
const DEFAULT_MAX_XML_BYTES = 20 * 1024 * 1024;
const DEFAULT_MAX_TOTAL_BYTES = 160 * 1024 * 1024;
const DEFAULT_MAX_ENTRIES = 5_000;
const MAX_RELATIONSHIP_XML_BYTES = 2 * 1024 * 1024;

type XmlNode = Record<string, unknown>;

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true,
  parseAttributeValue: false,
  trimValues: true,
  processEntities: false,
});

export interface PptxZipLimits {
  maxInputBytes?: number;
  maxEntryBytes?: number;
  maxXmlBytes?: number;
  maxTotalUncompressedBytes?: number;
  maxEntries?: number;
  maxCompressionRatio?: number;
}

export interface PptxZipEntryPreflight {
  name: string;
  compressedSize: number;
  uncompressedSize: number;
  compressionMethod: number;
  flags: number;
  crc32: number;
  localHeaderOffset: number;
}

export interface PptxZipPreflight {
  inputBytes: number;
  entryCount: number;
  totalCompressedBytes: number;
  totalUncompressedBytes: number;
  entries: PptxZipEntryPreflight[];
}

export interface PptxExternalHyperlink {
  ownerPart: string;
  relationshipId: string;
  target: string;
  type: string;
}

export interface PptxPackageExpectations {
  slideCount?: number;
  notesCount?: number;
  widthInches?: number;
  heightInches?: number;
  hiddenSlideCount?: number;
}

export interface PptxPackageValidationOptions extends PptxZipLimits {
  allowExternalHyperlinks?: boolean;
  allowSafeChartWorkbooks?: boolean;
  expectations?: PptxPackageExpectations;
}

export interface PptxPackageValidationReport {
  valid: boolean;
  errors: string[];
  warnings: string[];
  preflight: PptxZipPreflight;
  slideCount: number;
  notesCount: number;
  hiddenSlideCount: number;
  chartCount: number;
  chartWorkbookCount: number;
  mediaCount: number;
  widthInches?: number;
  heightInches?: number;
  externalHyperlinks: PptxExternalHyperlink[];
  safeChartWorkbookPaths: string[];
}

export interface OpenValidatedPptxPackage {
  bytes: Uint8Array;
  zip: JSZip;
  report: PptxPackageValidationReport;
}

export class PptxPackageValidationError extends Error {
  readonly code = "INVALID_PPTX_PACKAGE";
  readonly report: PptxPackageValidationReport;

  constructor(report: PptxPackageValidationReport) {
    super(`Unsafe or invalid PPTX package: ${report.errors.join(" ")}`);
    this.name = "PptxPackageValidationError";
    this.report = report;
  }
}

function emptyPreflight(inputBytes: number): PptxZipPreflight {
  return {
    inputBytes,
    entryCount: 0,
    totalCompressedBytes: 0,
    totalUncompressedBytes: 0,
    entries: [],
  };
}

function invalidPackageReport(
  preflight: PptxZipPreflight,
  error: unknown,
): PptxPackageValidationReport {
  return {
    valid: false,
    errors: [error instanceof Error ? error.message : "PPTX validation failed."],
    warnings: [],
    preflight,
    slideCount: 0,
    notesCount: 0,
    hiddenSlideCount: 0,
    chartCount: 0,
    chartWorkbookCount: 0,
    mediaCount: 0,
    externalHyperlinks: [],
    safeChartWorkbookPaths: [],
  };
}

interface ParsedRelationship {
  id: string;
  type: string;
  target: string;
  targetMode: string;
  ownerPart: string;
  resolvedTarget?: string;
}

function isRecord(value: unknown): value is XmlNode {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return undefined;
}

function allNodes(value: unknown, key: string): XmlNode[] {
  const result: XmlNode[] = [];
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (!isRecord(node)) return;
    for (const [childKey, child] of Object.entries(node)) {
      if (childKey === key) {
        for (const item of Array.isArray(child) ? child : [child]) {
          if (isRecord(item)) result.push(item);
        }
      }
      visit(child);
    }
  };
  visit(value);
  return result;
}

function bytesView(input: Uint8Array): DataView {
  return new DataView(input.buffer, input.byteOffset, input.byteLength);
}

function decodeZipName(bytes: Uint8Array, utf8: boolean): string {
  // Modern Office packages use UTF-8 for non-ASCII names. CP437-only names are
  // uncommon in OOXML; decoding them as Latin-1 is safer than silently
  // normalising path separators or traversal characters.
  return new TextDecoder(utf8 ? "utf-8" : "latin1", { fatal: false }).decode(
    bytes,
  );
}

function unsafeArchivePath(name: string): boolean {
  const normalized = name.replace(/\\/g, "/");
  return (
    !normalized ||
    normalized.startsWith("/") ||
    /^[a-zA-Z]:\//.test(normalized) ||
    normalized.split("/").includes("..") ||
    name.includes("\\") ||
    normalized.includes("\u0000")
  );
}

function findEndOfCentralDirectory(bytes: Uint8Array): number {
  if (bytes.byteLength < 22) throw new Error("ZIP package is truncated.");
  const view = bytesView(bytes);
  const earliest = Math.max(0, bytes.byteLength - 65_557);
  for (let offset = bytes.byteLength - 22; offset >= earliest; offset -= 1) {
    if (view.getUint32(offset, true) === ZIP_END) return offset;
  }
  throw new Error("ZIP end-of-central-directory record is missing.");
}

/**
 * Read only the ZIP central directory before JSZip inflates any entry. This is
 * the resource-exhaustion boundary for every PPTX import and export check.
 */
export function preflightPptxZip(
  bytes: Uint8Array,
  limits: PptxZipLimits = {},
): PptxZipPreflight {
  const maxInputBytes = limits.maxInputBytes ?? DEFAULT_MAX_INPUT_BYTES;
  const maxEntryBytes = limits.maxEntryBytes ?? DEFAULT_MAX_ENTRY_BYTES;
  const maxXmlBytes = limits.maxXmlBytes ?? DEFAULT_MAX_XML_BYTES;
  const maxTotalBytes =
    limits.maxTotalUncompressedBytes ?? DEFAULT_MAX_TOTAL_BYTES;
  const maxEntries = limits.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const maxCompressionRatio = limits.maxCompressionRatio ?? 250;
  if (!bytes.byteLength) throw new Error("PPTX package is empty.");
  if (bytes.byteLength > maxInputBytes) {
    throw new Error(
      `PPTX package exceeds the ${Math.round(maxInputBytes / 1024 / 1024)} MiB input limit.`,
    );
  }

  const view = bytesView(bytes);
  const endOffset = findEndOfCentralDirectory(bytes);
  const diskNumber = view.getUint16(endOffset + 4, true);
  const centralDisk = view.getUint16(endOffset + 6, true);
  const entriesOnDisk = view.getUint16(endOffset + 8, true);
  const entryCount = view.getUint16(endOffset + 10, true);
  const centralSize = view.getUint32(endOffset + 12, true);
  const centralOffset = view.getUint32(endOffset + 16, true);
  if (diskNumber !== 0 || centralDisk !== 0 || entriesOnDisk !== entryCount) {
    throw new Error("Multi-disk ZIP packages are not supported.");
  }
  if (
    entryCount === 0xffff ||
    centralSize === ZIP64_SENTINEL ||
    centralOffset === ZIP64_SENTINEL
  ) {
    throw new Error("ZIP64 PPTX packages are outside the supported safety envelope.");
  }
  if (!entryCount || entryCount > maxEntries) {
    throw new Error(`PPTX contains an unsafe number of ZIP entries (${entryCount}).`);
  }
  if (centralOffset + centralSize > endOffset) {
    throw new Error("ZIP central directory points outside the package.");
  }

  const entries: PptxZipEntryPreflight[] = [];
  const canonicalNames = new Set<string>();
  let cursor = centralOffset;
  let totalCompressedBytes = 0;
  let totalUncompressedBytes = 0;
  for (let index = 0; index < entryCount; index += 1) {
    if (cursor + 46 > endOffset || view.getUint32(cursor, true) !== ZIP_CENTRAL_FILE) {
      throw new Error("ZIP central directory is malformed.");
    }
    const flags = view.getUint16(cursor + 8, true);
    const compressionMethod = view.getUint16(cursor + 10, true);
    const crc32 = view.getUint32(cursor + 16, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);
    const next = cursor + 46 + nameLength + extraLength + commentLength;
    if (
      compressedSize === ZIP64_SENTINEL ||
      uncompressedSize === ZIP64_SENTINEL ||
      localHeaderOffset === ZIP64_SENTINEL
    ) {
      throw new Error("ZIP64 entries are outside the supported safety envelope.");
    }
    if (next > endOffset || cursor + 46 + nameLength > bytes.byteLength) {
      throw new Error("ZIP central-directory entry is truncated.");
    }
    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLength);
    const name = decodeZipName(nameBytes, Boolean(flags & 0x0800));
    if (unsafeArchivePath(name)) {
      throw new Error(`PPTX contains an unsafe archive path: ${name || "(empty)"}.`);
    }
    const canonicalName = name.toLocaleLowerCase("en-US");
    if (canonicalNames.has(canonicalName)) {
      throw new Error(`PPTX contains a duplicate archive path: ${name}.`);
    }
    canonicalNames.add(canonicalName);
    if (flags & 0x0001) throw new Error(`Encrypted ZIP entry is not supported: ${name}.`);
    if (![0, 8].includes(compressionMethod)) {
      throw new Error(`Unsupported ZIP compression method ${compressionMethod}: ${name}.`);
    }
    if (localHeaderOffset + 30 > centralOffset) {
      throw new Error(`ZIP entry points outside the local-file area: ${name}.`);
    }
    if (view.getUint32(localHeaderOffset, true) !== ZIP_LOCAL_FILE) {
      throw new Error(`ZIP local header is missing for ${name}.`);
    }
    const localNameLength = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLength = view.getUint16(localHeaderOffset + 28, true);
    const dataOffset = localHeaderOffset + 30 + localNameLength + localExtraLength;
    if (dataOffset > centralOffset || dataOffset + compressedSize > centralOffset) {
      throw new Error(`ZIP entry data points outside the local-file area: ${name}.`);
    }
    const localName = decodeZipName(
      bytes.subarray(localHeaderOffset + 30, localHeaderOffset + 30 + localNameLength),
      Boolean(flags & 0x0800),
    );
    if (localName !== name) {
      throw new Error(`ZIP local and central names differ for ${name}.`);
    }
    const isDirectory = name.endsWith("/");
    if (!isDirectory && uncompressedSize > maxEntryBytes) {
      throw new Error(`PPTX entry is too large after decompression: ${name}.`);
    }
    if (/\.(?:xml|rels)$/i.test(name) && uncompressedSize > maxXmlBytes) {
      throw new Error(`PPTX XML entry exceeds the safety limit: ${name}.`);
    }
    if (
      !isDirectory &&
      compressedSize > 0 &&
      uncompressedSize > 1024 * 1024 &&
      uncompressedSize / compressedSize > maxCompressionRatio
    ) {
      throw new Error(`PPTX entry has a suspicious compression ratio: ${name}.`);
    }
    totalCompressedBytes += compressedSize;
    totalUncompressedBytes += uncompressedSize;
    if (totalUncompressedBytes > maxTotalBytes) {
      throw new Error("PPTX total uncompressed size exceeds the safety limit.");
    }
    entries.push({
      name,
      compressedSize,
      uncompressedSize,
      compressionMethod,
      flags,
      crc32,
      localHeaderOffset,
    });
    cursor = next;
  }
  if (cursor !== centralOffset + centralSize) {
    throw new Error("ZIP central-directory size does not match its entries.");
  }
  return {
    inputBytes: bytes.byteLength,
    entryCount,
    totalCompressedBytes,
    totalUncompressedBytes,
    entries,
  };
}

async function toBytes(
  input: Blob | ArrayBuffer | Uint8Array,
): Promise<Uint8Array> {
  if (input instanceof Uint8Array) {
    const copy = new Uint8Array(input.byteLength);
    copy.set(input);
    return copy;
  }
  if (input instanceof ArrayBuffer) return new Uint8Array(input.slice(0));
  return new Uint8Array(await input.arrayBuffer());
}

async function safeXml(
  zip: JSZip,
  path: string,
  maximumBytes = DEFAULT_MAX_XML_BYTES,
): Promise<string> {
  const entry = zip.file(path);
  if (!entry) throw new Error(`Required OOXML part is missing: ${path}.`);
  const text = await entry.async("string");
  if (new TextEncoder().encode(text).byteLength > maximumBytes) {
    throw new Error(`OOXML part exceeds the safety limit: ${path}.`);
  }
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) {
    throw new Error(`Unsafe XML entity declaration in ${path}.`);
  }
  return text;
}

function ownerPartFromRelationshipsPath(path: string): string {
  if (path === "_rels/.rels") return "";
  const match = path.match(/^(.*)\/_rels\/([^/]+)\.rels$/i);
  if (!match) return "";
  return `${match[1]}/${match[2]}`;
}

function resolveInternalTarget(ownerPart: string, target: string): string | undefined {
  const decoded = target.replace(/\\/g, "/").split(/[?#]/, 1)[0];
  const source = decoded.startsWith("/")
    ? decoded.slice(1)
    : `${ownerPart.includes("/") ? ownerPart.slice(0, ownerPart.lastIndexOf("/") + 1) : ""}${decoded}`;
  const segments: string[] = [];
  for (const part of source.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!segments.length) return undefined;
      segments.pop();
    } else {
      segments.push(part);
    }
  }
  return segments.join("/");
}

function parseRelationships(text: string, path: string): ParsedRelationship[] {
  const parsed = xmlParser.parse(text) as unknown;
  const ownerPart = ownerPartFromRelationshipsPath(path);
  return allNodes(parsed, "Relationship").map((relationship) => {
    const target = asString(relationship["@_Target"])?.trim() ?? "";
    const targetMode =
      asString(relationship["@_TargetMode"])?.trim().toLowerCase() ?? "";
    return {
      id: asString(relationship["@_Id"])?.trim() ?? "",
      type: asString(relationship["@_Type"])?.trim() ?? "",
      target,
      targetMode,
      ownerPart,
      resolvedTarget:
        targetMode === "external"
          ? undefined
          : resolveInternalTarget(ownerPart, target),
    };
  });
}

function relationshipIsExternal(relationship: ParsedRelationship): boolean {
  return (
    relationship.targetMode === "external" ||
    /^(?:https?|ftp|file|mailto|data|javascript|ms-powerpoint):/i.test(
      relationship.target,
    ) ||
    /^\/\//.test(relationship.target) ||
    /^[a-zA-Z]:[\\/]/.test(relationship.target)
  );
}

function isSafeHyperlink(relationship: ParsedRelationship): boolean {
  const hasControlCharacter = [...relationship.target].some((character) => {
    const codePoint = character.charCodeAt(0);
    return codePoint <= 0x1f || codePoint === 0x7f;
  });
  if (!relationship.type.toLowerCase().endsWith("/hyperlink")) return false;
  if (
    !/^(?:https?|mailto):/i.test(relationship.target) ||
    relationship.target.length > 4_096 ||
    hasControlCharacter
  ) {
    return false;
  }
  try {
    const parsed = new URL(relationship.target);
    return parsed.protocol === "mailto:" ||
      ((parsed.protocol === "http:" || parsed.protocol === "https:") &&
        Boolean(parsed.hostname));
  } catch {
    return false;
  }
}

function relationshipIsChartWorkbook(relationship: ParsedRelationship): boolean {
  return (
    /^ppt\/charts\/chart\d+\.xml$/i.test(relationship.ownerPart) &&
    relationship.type.toLowerCase().endsWith("/package") &&
    Boolean(
      relationship.resolvedTarget &&
        /^ppt\/embeddings\/[^/]+\.xlsx$/i.test(relationship.resolvedTarget),
    )
  );
}

async function validateChartWorkbook(
  zip: JSZip,
  path: string,
): Promise<string[]> {
  const errors: string[] = [];
  const entry = zip.file(path);
  if (!entry) return [`Chart workbook relationship points to missing part: ${path}.`];
  try {
    const bytes = await entry.async("uint8array");
    preflightPptxZip(bytes, {
      maxInputBytes: 24 * 1024 * 1024,
      maxEntryBytes: 24 * 1024 * 1024,
      maxXmlBytes: 8 * 1024 * 1024,
      maxTotalUncompressedBytes: 64 * 1024 * 1024,
      maxEntries: 2_000,
    });
    const workbook = await JSZip.loadAsync(bytes, { checkCRC32: true });
    const names = Object.keys(workbook.files);
    if (!workbook.file("[Content_Types].xml") || !workbook.file("xl/workbook.xml")) {
      errors.push(`Chart workbook is not a valid inert XLSX package: ${path}.`);
    }
    const workbookContentTypes = workbook.file("[Content_Types].xml")
      ? await safeXml(workbook, "[Content_Types].xml", 2 * 1024 * 1024)
      : "";
    if (
      !/spreadsheetml\.sheet\.main\+xml/i.test(workbookContentTypes) ||
      /macroEnabled|vbaProject|activeX|oleObject/i.test(workbookContentTypes)
    ) {
      errors.push(`Chart workbook declares unsupported active content: ${path}.`);
    }
    if (
      names.some((name) =>
        /(?:^|\/)(?:vbaProject\.bin|activeX|oleObjects?|embeddings|macroSheets?|dialogSheets?|externalLinks?|queryTables?|customXml)(?:\/|$)|(?:^|\/)connections\.xml$/i.test(
          name,
        ),
      )
    ) {
      errors.push(`Chart workbook contains active or embedded content: ${path}.`);
    }
    for (const relPath of names.filter((name) => name.endsWith(".rels"))) {
      const relText = await safeXml(workbook, relPath, 1024 * 1024);
      for (const rel of parseRelationships(relText, relPath)) {
        if (relationshipIsExternal(rel)) {
          errors.push(`Chart workbook contains an external relationship: ${path}.`);
          break;
        }
        if (
          /\/(?:package|oleObject|activeX|attachedTemplate|externalLink)$/i.test(
            rel.type,
          )
        ) {
          errors.push(`Chart workbook contains an embedded or active relationship: ${path}.`);
          break;
        }
      }
    }
  } catch (error) {
    errors.push(
      error instanceof Error
        ? `Chart workbook ${path} is unsafe: ${error.message}`
        : `Chart workbook ${path} is unsafe.`,
    );
  }
  return errors;
}

function parsePageSize(text: string): { widthInches?: number; heightInches?: number } {
  const match = text.match(
    /<(?:\w+:)?sldSz\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/i,
  );
  if (!match) return {};
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0)
    return {};
  return { widthInches: width / 914_400, heightInches: height / 914_400 };
}

function countHiddenSlides(zip: JSZip, slidePaths: string[]): Promise<number> {
  return Promise.all(
    slidePaths.map(async (path) => {
      const text = await safeXml(zip, path);
      const root = text.match(/<(?:\w+:)?sld\b([^>]*)>/i)?.[1] ?? "";
      return /\bshow="(?:0|false|off)"/i.test(root) ? 1 : 0;
    }),
  ).then((values) => values.reduce<number>((sum, value) => sum + value, 0));
}

function expectationMismatch(
  actual: number | undefined,
  expected: number | undefined,
  label: string,
  tolerance = 0,
): string | undefined {
  if (expected === undefined || actual === undefined) return undefined;
  return Math.abs(actual - expected) <= tolerance
    ? undefined
    : `${label} mismatch: expected ${expected}, found ${actual}.`;
}

async function inspectPptxPackage(
  bytes: Uint8Array,
  preflight: PptxZipPreflight,
  options: PptxPackageValidationOptions,
): Promise<OpenValidatedPptxPackage> {
  const zip = await JSZip.loadAsync(bytes, {
    checkCRC32: true,
    createFolders: false,
  });
  const names = Object.keys(zip.files);
  const errors: string[] = [];
  const warnings: string[] = [];
  const externalHyperlinks: PptxExternalHyperlink[] = [];
  const relationships: ParsedRelationship[] = [];

  const contentTypesEntry = zip.file("[Content_Types].xml");
  const presentationEntry = zip.file("ppt/presentation.xml");
  if (!contentTypesEntry) errors.push("PPTX is missing [Content_Types].xml.");
  if (!presentationEntry) errors.push("PPTX is missing ppt/presentation.xml.");
  const contentTypes = contentTypesEntry
    ? await safeXml(zip, "[Content_Types].xml")
    : "";
  if (/macroEnabled|vbaProject|activeX|oleObject/i.test(contentTypes)) {
    errors.push("PPTX declares macros, ActiveX, or OLE content.");
  }
  if (!/presentationml\.presentation\.main\+xml/i.test(contentTypes)) {
    errors.push("Package is not a standard PowerPoint presentation.");
  }
  const forbiddenPaths = names.filter((name) =>
    /(?:^|\/)(?:vbaProject\.bin|activeX|oleObjects?)(?:\/|$)/i.test(name),
  );
  if (forbiddenPaths.length) {
    errors.push(`PPTX contains active or OLE parts: ${forbiddenPaths.join(", ")}.`);
  }
  // Custom XML is not executable, but this first editable-import boundary does
  // not yet preserve its semantic bindings. Reject it instead of silently
  // corrupting a data-bound presentation.
  const customXmlPaths = names.filter((name) => /(?:^|\/)customXml(?:\/|$)/i.test(name));
  if (customXmlPaths.length) {
    errors.push("PPTX contains custom XML bindings that cannot yet be preserved safely.");
  }

  for (const relPath of names.filter((name) => name.endsWith(".rels"))) {
    try {
      const text = await safeXml(zip, relPath, MAX_RELATIONSHIP_XML_BYTES);
      relationships.push(...parseRelationships(text, relPath));
    } catch (error) {
      errors.push(error instanceof Error ? error.message : `Cannot parse ${relPath}.`);
    }
  }

  const safeChartWorkbookPaths = new Set<string>();
  const relationshipKeys = new Set<string>();
  for (const relationship of relationships) {
    if (!relationship.id || !relationship.type || !relationship.target) {
      errors.push(
        `Malformed relationship in ${relationship.ownerPart || "package"}: Id, Type, and Target are required.`,
      );
    }
    const relationshipKey = `${relationship.ownerPart}\u0000${relationship.id}`;
    if (relationshipKeys.has(relationshipKey)) {
      errors.push(
        `Duplicate relationship Id ${relationship.id || "(empty)"} in ${relationship.ownerPart || "package"}.`,
      );
    }
    relationshipKeys.add(relationshipKey);
    if (
      relationship.type.toLowerCase().endsWith("/package") &&
      !relationshipIsChartWorkbook(relationship)
    ) {
      errors.push(
        `Unsupported embedded-package relationship from ${relationship.ownerPart || "package"}: ${relationship.target}.`,
      );
    }
    if (/\/(?:oleObject|activeX|attachedTemplate)$/i.test(relationship.type)) {
      errors.push(
        `Unsupported active relationship from ${relationship.ownerPart || "package"}: ${relationship.type}.`,
      );
    }
    if (relationshipIsExternal(relationship)) {
      if (isSafeHyperlink(relationship) && options.allowExternalHyperlinks !== false) {
        externalHyperlinks.push({
          ownerPart: relationship.ownerPart,
          relationshipId: relationship.id,
          target: relationship.target,
          type: relationship.type,
        });
      } else {
        errors.push(
          `Unsafe external relationship from ${relationship.ownerPart || "package"}: ${relationship.target}.`,
        );
      }
      continue;
    }
    if (!relationship.resolvedTarget) {
      errors.push(
        `Relationship target escapes the package from ${relationship.ownerPart || "package"}: ${relationship.target}.`,
      );
      continue;
    }
    if (!zip.file(relationship.resolvedTarget)) {
      errors.push(
        `Relationship target is missing: ${relationship.ownerPart || "package"} -> ${relationship.resolvedTarget}.`,
      );
    }
    if (relationshipIsChartWorkbook(relationship)) {
      safeChartWorkbookPaths.add(relationship.resolvedTarget);
    }
  }

  const embeddingPaths = names.filter(
    (name) => /^ppt\/embeddings\/[^/]+$/i.test(name) && !zip.files[name]?.dir,
  );
  for (const path of embeddingPaths) {
    if (
      options.allowSafeChartWorkbooks === false ||
      !safeChartWorkbookPaths.has(path) ||
      !/\.xlsx$/i.test(path)
    ) {
      errors.push(`Unsupported or unreferenced embedded package: ${path}.`);
      continue;
    }
    errors.push(...(await validateChartWorkbook(zip, path)));
  }
  for (const path of safeChartWorkbookPaths) {
    if (!embeddingPaths.includes(path)) {
      errors.push(`Chart workbook relationship does not resolve to an embedding: ${path}.`);
    }
  }

  const slidePaths = names
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));
  const notePaths = names.filter((name) =>
    /^ppt\/notesSlides\/notesSlide\d+\.xml$/i.test(name),
  );
  const chartPaths = names.filter((name) => /^ppt\/charts\/chart\d+\.xml$/i.test(name));
  const mediaPaths = names.filter(
    (name) => /^ppt\/media\/[^/]+$/i.test(name) && !zip.files[name]?.dir,
  );
  const hiddenSlideCount = await countHiddenSlides(zip, slidePaths);
  const presentationXml = presentationEntry
    ? await safeXml(zip, "ppt/presentation.xml")
    : "";
  const pageSize = parsePageSize(presentationXml);
  const expectations = options.expectations;
  const mismatches = [
    expectationMismatch(slidePaths.length, expectations?.slideCount, "Slide count"),
    expectationMismatch(notePaths.length, expectations?.notesCount, "Notes count"),
    expectationMismatch(
      hiddenSlideCount,
      expectations?.hiddenSlideCount,
      "Hidden-slide count",
    ),
    expectationMismatch(
      pageSize.widthInches,
      expectations?.widthInches,
      "Slide width",
      0.002,
    ),
    expectationMismatch(
      pageSize.heightInches,
      expectations?.heightInches,
      "Slide height",
      0.002,
    ),
  ].filter((value): value is string => Boolean(value));
  errors.push(...mismatches);
  if (externalHyperlinks.length) {
    warnings.push(
      `${externalHyperlinks.length} inert web/mail hyperlink relationship(s) were retained.`,
    );
  }
  const report: PptxPackageValidationReport = {
    valid: errors.length === 0,
    errors,
    warnings,
    preflight,
    slideCount: slidePaths.length,
    notesCount: notePaths.length,
    hiddenSlideCount,
    chartCount: chartPaths.length,
    chartWorkbookCount: embeddingPaths.filter((path) => safeChartWorkbookPaths.has(path))
      .length,
    mediaCount: mediaPaths.length,
    widthInches: pageSize.widthInches,
    heightInches: pageSize.heightInches,
    externalHyperlinks,
    safeChartWorkbookPaths: [...safeChartWorkbookPaths].sort(),
  };
  if (!report.valid) {
    throw new PptxPackageValidationError(report);
  }
  return { bytes, zip, report };
}

/** Validate the actual OOXML package, not merely the pre-export Studio model. */
export async function openValidatedPptxPackage(
  input: Blob | ArrayBuffer | Uint8Array,
  options: PptxPackageValidationOptions = {},
): Promise<OpenValidatedPptxPackage> {
  const bytes = await toBytes(input);
  let preflight = emptyPreflight(bytes.byteLength);
  try {
    preflight = preflightPptxZip(bytes, options);
    return await inspectPptxPackage(bytes, preflight, options);
  } catch (error) {
    if (error instanceof PptxPackageValidationError) throw error;
    throw new PptxPackageValidationError(invalidPackageReport(preflight, error));
  }
}

export async function validatePptxPackage(
  input: Blob | ArrayBuffer | Uint8Array,
  options: PptxPackageValidationOptions = {},
): Promise<PptxPackageValidationReport> {
  try {
    return (await openValidatedPptxPackage(input, options)).report;
  } catch (error) {
    if (error instanceof PptxPackageValidationError) return error.report;
    const bytes = await toBytes(input);
    let preflight: PptxZipPreflight;
    try {
      preflight = preflightPptxZip(bytes, options);
    } catch {
      preflight = emptyPreflight(bytes.byteLength);
    }
    return invalidPackageReport(preflight, error);
  }
}

export function pptxBlob(bytes: Uint8Array): Blob {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy], { type: PPTX_MIME });
}
