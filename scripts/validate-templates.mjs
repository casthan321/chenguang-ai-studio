#!/usr/bin/env node

import { constants as fsConstants } from "node:fs";
import { access, lstat, open, readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createInflateRaw } from "node:zlib";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPOSITORY_ROOT = path.resolve(SCRIPT_DIR, "..");
const TEMPLATE_ROOT = path.join(REPOSITORY_ROOT, "templates");
const CATALOG_PATH = path.join(REPOSITORY_ROOT, "catalog", "index.json");
const SCHEMA_PATH = path.join(REPOSITORY_ROOT, "schemas", "template.schema.json");
const MANIFEST_SCHEMA_VERSION = "1.0.0";
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 4_096;
const MAX_ZIP_ENTRY_BYTES = 100 * 1024 * 1024;
const MAX_ZIP_EXPANDED_BYTES = 250 * 1024 * 1024;
const MAX_INSPECTED_XML_BYTES = 2 * 1024 * 1024;
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
const TEMPLATE_ID = /^(?!con$|prn$|aux$|nul$|com[1-9]$|lpt[1-9]$)[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const ALLOWED_LICENSES = new Set([
  "0BSD", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "CC0-1.0",
  "CC-BY-4.0", "CC-BY-SA-4.0", "GPL-3.0-only", "LGPL-3.0-only", "MIT",
  "MPL-2.0", "OFL-1.1", "Unlicense"
]);
const BLOCKED_EXTENSIONS = new Set([
  ".7z", ".ade", ".adp", ".apk", ".app", ".appimage", ".appx", ".appxbundle",
  ".bat", ".bin", ".bz2", ".cab", ".cer", ".chm", ".class", ".cmd", ".com",
  ".command", ".cpl", ".crt", ".csh", ".deb", ".desktop", ".dll", ".dmg",
  ".dylib", ".eps", ".exe", ".fish", ".gadget", ".gz", ".hta", ".htm",
  ".html", ".inf", ".ins", ".ipa", ".iso", ".isu", ".jar", ".jnlp", ".js",
  ".jse", ".jsx", ".ksh", ".lnk", ".lua", ".mde", ".msc", ".msi", ".msix",
  ".msixbundle", ".msp", ".mst", ".nsh", ".paf", ".pem", ".php", ".pif",
  ".pkg", ".pl", ".ps", ".ps1", ".ps2", ".psc1", ".py", ".pyc", ".rar",
  ".rb", ".reg", ".rpm", ".run", ".scr", ".sct", ".sh", ".shb", ".shs",
  ".so", ".svgz", ".swf", ".sys", ".tar", ".tgz", ".ts", ".tsx", ".url",
  ".vb", ".vbe", ".vbs", ".vxd", ".wasm", ".ws", ".wsc", ".wsf", ".wsh",
  ".workflow", ".xhtml", ".xz", ".zip",
  ".docm", ".dotm", ".pptm", ".potm", ".ppsm", ".sldm", ".xlsm", ".xltm",
  ".xlam", ".xlsb", ".ppt", ".pot", ".pps", ".doc", ".dot", ".xls", ".xlt"
]);
const ZIP_EXTENSIONS = new Set([".pptx", ".potx", ".ppsx", ".docx", ".xlsx", ".zip"]);
const OUTER_ONLY_BLOCKED_EXTENSIONS = new Set([".xml"]);
const PRESENTATION_TEMPLATE_EXTENSIONS = new Set([".pptx", ".potx"]);
const OOXML_REQUIREMENTS = new Map([
  [".pptx", { mainPart: "ppt/presentation.xml", contentType: "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml" }],
  [".potx", { mainPart: "ppt/presentation.xml", contentType: "application/vnd.openxmlformats-officedocument.presentationml.template.main+xml" }],
  [".ppsx", { mainPart: "ppt/presentation.xml", contentType: "application/vnd.openxmlformats-officedocument.presentationml.slideshow.main+xml" }],
  [".docx", { mainPart: "word/document.xml", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml" }],
  [".xlsx", { mainPart: "xl/workbook.xml", contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml" }]
]);
const errors = [];

function report(location, message) {
  errors.push(`${location}: ${message}`);
}

function repoPath(filePath) {
  return path.relative(REPOSITORY_ROOT, filePath).split(path.sep).join("/");
}

async function readJson(filePath) {
  try {
    return JSON.parse(await readFile(filePath, "utf8"));
  } catch (error) {
    report(repoPath(filePath), `无法读取 JSON：${error.message}`);
    return null;
  }
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasOwn(value, key) {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function jsonEqual(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function resolveSchemaReference(rootSchema, reference) {
  if (!reference.startsWith("#/")) return null;
  return reference
    .slice(2)
    .split("/")
    .map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~"))
    .reduce((current, part) => current?.[part], rootSchema);
}

function valueMatchesType(value, expectedType) {
  if (expectedType === "array") return Array.isArray(value);
  if (expectedType === "object") return isObject(value);
  if (expectedType === "integer") return Number.isInteger(value);
  if (expectedType === "number") return typeof value === "number" && Number.isFinite(value);
  return typeof value === expectedType;
}

function validateWithSchema(value, rule, location, rootSchema) {
  if (rule === true || rule === undefined) return;
  if (rule === false) {
    report(location, "该值不被 schema 允许");
    return;
  }
  if (rule.$ref) {
    const resolved = resolveSchemaReference(rootSchema, rule.$ref);
    if (!resolved) {
      report(location, `schema 引用了无法解析的 ${rule.$ref}`);
      return;
    }
    validateWithSchema(value, resolved, location, rootSchema);
    return;
  }
  if (Array.isArray(rule.allOf)) {
    for (const childRule of rule.allOf) validateWithSchema(value, childRule, location, rootSchema);
  }
  if (hasOwn(rule, "const") && !jsonEqual(value, rule.const)) {
    report(location, `必须为 ${JSON.stringify(rule.const)}`);
  }
  if (rule.enum && !rule.enum.some((entry) => jsonEqual(value, entry))) {
    report(location, `值 ${JSON.stringify(value)} 不在允许列表中`);
  }
  if (rule.type && !valueMatchesType(value, rule.type)) {
    report(location, `应为 ${rule.type}`);
    return;
  }
  if (typeof value === "string") {
    if (rule.minLength !== undefined && value.length < rule.minLength) report(location, `长度不能小于 ${rule.minLength}`);
    if (rule.maxLength !== undefined && value.length > rule.maxLength) report(location, `长度不能大于 ${rule.maxLength}`);
    if (rule.pattern) {
      try {
        if (!new RegExp(rule.pattern, "u").test(value)) report(location, "格式不符合 schema pattern");
      } catch (error) {
        report(location, `schema pattern 无效：${error.message}`);
      }
    }
  }
  if (typeof value === "number") {
    if (rule.minimum !== undefined && value < rule.minimum) report(location, `不能小于 ${rule.minimum}`);
    if (rule.maximum !== undefined && value > rule.maximum) report(location, `不能大于 ${rule.maximum}`);
  }
  if (Array.isArray(value)) {
    if (rule.minItems !== undefined && value.length < rule.minItems) report(location, `至少需要 ${rule.minItems} 项`);
    if (rule.maxItems !== undefined && value.length > rule.maxItems) report(location, `最多允许 ${rule.maxItems} 项`);
    if (rule.uniqueItems) {
      const fingerprints = value.map((item) => JSON.stringify(item));
      if (new Set(fingerprints).size !== fingerprints.length) report(location, "数组项必须唯一");
    }
    if (rule.items) value.forEach((item, index) => validateWithSchema(item, rule.items, `${location}[${index}]`, rootSchema));
  }
  if (isObject(value)) {
    for (const requiredKey of rule.required ?? []) {
      if (!hasOwn(value, requiredKey)) report(location, `缺少必填字段 ${requiredKey}`);
    }
    const properties = rule.properties ?? {};
    for (const [key, child] of Object.entries(value)) {
      if (hasOwn(properties, key)) {
        validateWithSchema(child, properties[key], `${location}.${key}`, rootSchema);
      } else if (rule.additionalProperties === false) {
        report(`${location}.${key}`, "schema 不允许此字段");
      } else if (isObject(rule.additionalProperties)) {
        validateWithSchema(child, rule.additionalProperties, `${location}.${key}`, rootSchema);
      }
    }
  }
}

function validateSchemaContract(schema) {
  if (!isObject(schema)) return;
  const requiredManifestFields = [
    "schemaVersion", "id", "version", "name", "description", "category", "style",
    "colors", "palette", "typography", "source", "author", "tags", "license"
  ];
  if (schema.$schema !== "https://json-schema.org/draft/2020-12/schema") {
    report("schemas/template.schema.json.$schema", "必须使用 JSON Schema draft 2020-12");
  }
  if (schema.properties?.schemaVersion?.const !== MANIFEST_SCHEMA_VERSION) {
    report("schemas/template.schema.json.properties.schemaVersion.const", `必须固定为 ${MANIFEST_SCHEMA_VERSION}`);
  }
  if (schema.$defs?.semver?.pattern !== SEMVER.source) {
    report("schemas/template.schema.json.$defs.semver.pattern", "必须与校验器的严格 SemVer 规则一致");
  }
  if (schema.properties?.version?.$ref !== "#/$defs/semver") {
    report("schemas/template.schema.json.properties.version", "模板 version 必须引用严格 SemVer 规则");
  }
  if (schema.properties?.id?.pattern !== TEMPLATE_ID.source) {
    report("schemas/template.schema.json.properties.id.pattern", "必须与校验器的安全唯一 ID 规则一致");
  }
  const schemaLicenses = schema.$defs?.license?.enum;
  if (!Array.isArray(schemaLicenses)
    || schemaLicenses.length !== ALLOWED_LICENSES.size
    || schemaLicenses.some((license) => !ALLOWED_LICENSES.has(license))) {
    report("schemas/template.schema.json.$defs.license.enum", "必须与校验器内置的公开再分发许可证白名单一致");
  }
  for (const key of requiredManifestFields) {
    if (!schema.required?.includes(key) || !schema.properties?.[key]) {
      report("schemas/template.schema.json", `核心字段 ${key} 必须同时出现在 required 和 properties`);
    }
  }
  if (schema.additionalProperties !== false) {
    report("schemas/template.schema.json.additionalProperties", "顶层 manifest 必须拒绝未知字段；扩展请使用 extensions");
  }
}

function safeRelativePath(candidate, location) {
  if (typeof candidate !== "string" || candidate.length === 0) {
    report(location, "路径必须是非空字符串");
    return false;
  }
  // eslint-disable-next-line no-control-regex -- control characters are forbidden in package paths.
  if (/[\u0000-\u001f\u007f]/u.test(candidate)
    || candidate.includes("\\")
    || candidate.includes(":")
    || path.posix.isAbsolute(candidate)) {
    report(location, "只允许安全的 POSIX 相对路径，不能使用控制字符、冒号、绝对路径、反斜线或 URL");
    return false;
  }
  const segments = candidate.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    report(location, "路径不能包含空段、. 或 ..");
    return false;
  }
  if (segments.some((segment) => /[. ]$/u.test(segment)
    || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/iu.test(segment))) {
    report(location, "路径不能使用 Windows 保留名称，也不能以点或空格结尾");
    return false;
  }
  if (path.posix.normalize(candidate) !== candidate) {
    report(location, "路径必须已经规范化");
    return false;
  }
  return true;
}

function isWithin(parent, child) {
  const relative = path.relative(parent, child);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

async function validateReferencedFile(manifestPath, candidate, location) {
  if (!safeRelativePath(candidate, location)) return;
  const versionRoot = path.dirname(manifestPath);
  const target = path.resolve(versionRoot, ...candidate.split("/"));
  if (!isWithin(versionRoot, target)) {
    report(location, "文件引用逃逸出模板版本目录");
    return;
  }
  try {
    const targetStat = await lstat(target);
    if (targetStat.isSymbolicLink()) report(location, "不能引用符号链接");
    else if (!targetStat.isFile()) report(location, "引用目标必须是文件");
  } catch {
    report(location, `引用的文件不存在：${candidate}`);
  }
}

async function collectManifestPaths(directory) {
  const manifests = [];
  async function visit(current) {
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch (error) {
      report(repoPath(current), `无法读取目录：${error.message}`);
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isSymbolicLink()) {
        report(repoPath(fullPath), "模板目录禁止符号链接");
      } else if (entry.isDirectory()) {
        await visit(fullPath);
      } else if (entry.isFile() && entry.name === "manifest.json") {
        manifests.push(fullPath);
      }
    }
  }
  await visit(directory);
  return manifests.sort();
}

function extensionOf(fileName) {
  return path.posix.extname(fileName.toLowerCase());
}

function hasExecutableMagic(header) {
  if (header.length >= 2 && header[0] === 0x4d && header[1] === 0x5a) return true;
  if (header.length >= 4 && header[0] === 0x7f && header.subarray(1, 4).toString("ascii") === "ELF") return true;
  if (header.length >= 2 && header[0] === 0x23 && header[1] === 0x21) return true;
  if (header.length >= 4) {
    const magic = header.readUInt32BE(0);
    return [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe].includes(magic);
  }
  return false;
}

function listZipEntries(buffer) {
  const minimumEocdSize = 22;
  if (buffer.length < minimumEocdSize) throw new Error("文件太短");
  const firstPossibleEocd = Math.max(0, buffer.length - 65_557);
  let eocd = -1;
  for (let offset = buffer.length - minimumEocdSize; offset >= firstPossibleEocd; offset -= 1) {
    if (buffer.readUInt32LE(offset) !== 0x06054b50) continue;
    const commentLength = buffer.readUInt16LE(offset + 20);
    if (offset + minimumEocdSize + commentLength === buffer.length) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0) throw new Error("找不到有效的 ZIP 中央目录");

  const diskNumber = buffer.readUInt16LE(eocd + 4);
  const centralDisk = buffer.readUInt16LE(eocd + 6);
  const entriesOnDisk = buffer.readUInt16LE(eocd + 8);
  const entryCount = buffer.readUInt16LE(eocd + 10);
  const centralSize = buffer.readUInt32LE(eocd + 12);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  if (diskNumber !== 0 || centralDisk !== 0 || entriesOnDisk !== entryCount) throw new Error("不接受多卷 ZIP");
  if (entryCount === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) throw new Error("暂不接受 ZIP64 文件");
  if (entryCount > MAX_ZIP_ENTRIES) throw new Error(`ZIP 条目不能超过 ${MAX_ZIP_ENTRIES}`);
  if (centralOffset + centralSize > eocd) throw new Error("ZIP 中央目录越界或重叠");

  const entries = [];
  let offset = centralOffset;
  for (let index = 0; index < entryCount; index += 1) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error("ZIP 中央目录损坏");
    const versionMadeBy = buffer.readUInt16LE(offset + 4);
    const flags = buffer.readUInt16LE(offset + 8);
    const compressionMethod = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const externalAttributes = buffer.readUInt32LE(offset + 38);
    const localHeaderOffset = buffer.readUInt32LE(offset + 42);
    if ([compressedSize, uncompressedSize, localHeaderOffset].includes(0xffffffff)) throw new Error("暂不接受 ZIP64 条目");
    const nameEnd = offset + 46 + nameLength;
    const entryEnd = nameEnd + extraLength + commentLength;
    if (entryEnd > centralOffset + centralSize || entryEnd > buffer.length) throw new Error("ZIP 条目元数据越界");
    const name = buffer.subarray(offset + 46, nameEnd).toString("utf8");
    entries.push({
      name,
      flags,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
      hostSystem: versionMadeBy >>> 8,
      unixMode: externalAttributes >>> 16
    });
    offset = entryEnd;
  }
  if (offset !== centralOffset + centralSize) throw new Error("ZIP 中央目录包含未解析数据");
  return entries;
}

function compressedZipEntry(buffer, entry) {
  const offset = entry.localHeaderOffset;
  if (offset + 30 > buffer.length || buffer.readUInt32LE(offset) !== 0x04034b50) throw new Error("本地文件头损坏");
  const nameLength = buffer.readUInt16LE(offset + 26);
  const extraLength = buffer.readUInt16LE(offset + 28);
  const start = offset + 30 + nameLength + extraLength;
  const end = start + entry.compressedSize;
  if (start < 0 || end > buffer.length || end < start) throw new Error("压缩数据越界");
  return buffer.subarray(start, end);
}

function inflateRawWithLimit(compressed, maxOutputBytes) {
  return new Promise((resolve, reject) => {
    const inflater = createInflateRaw();
    const chunks = [];
    let outputBytes = 0;
    let finished = false;
    function fail(error) {
      if (finished) return;
      finished = true;
      inflater.destroy();
      reject(error);
    }
    inflater.on("data", (chunk) => {
      outputBytes += chunk.length;
      if (outputBytes > maxOutputBytes) {
        fail(new Error(`解压内容超过 ${maxOutputBytes} 字节检查上限`));
        return;
      }
      chunks.push(chunk);
    });
    inflater.on("error", fail);
    inflater.on("end", () => {
      if (finished) return;
      finished = true;
      resolve(Buffer.concat(chunks, outputBytes));
    });
    inflater.end(compressed);
  });
}

function inflateRawPrefix(compressed, prefixBytes) {
  return new Promise((resolve, reject) => {
    const inflater = createInflateRaw();
    const chunks = [];
    let outputBytes = 0;
    let finished = false;
    function succeed() {
      if (finished) return;
      finished = true;
      const prefix = Buffer.concat(chunks, outputBytes).subarray(0, prefixBytes);
      resolve(prefix);
      inflater.destroy();
    }
    inflater.on("data", (chunk) => {
      if (finished) return;
      chunks.push(chunk.subarray(0, Math.max(0, prefixBytes - outputBytes)));
      outputBytes += Math.min(chunk.length, Math.max(0, prefixBytes - outputBytes));
      if (outputBytes >= prefixBytes) succeed();
    });
    inflater.on("error", (error) => {
      if (finished) return;
      finished = true;
      reject(error);
    });
    inflater.on("end", succeed);
    inflater.end(compressed);
  });
}

async function readZipEntry(buffer, entry, maxOutputBytes, prefixOnly = false) {
  const compressed = compressedZipEntry(buffer, entry);
  if (entry.compressionMethod === 0) {
    if (!prefixOnly && compressed.length > maxOutputBytes) throw new Error("存储条目超过检查上限");
    return compressed.subarray(0, prefixOnly ? maxOutputBytes : undefined);
  }
  if (entry.compressionMethod !== 8) throw new Error(`不支持压缩算法 ${entry.compressionMethod}`);
  return prefixOnly
    ? inflateRawPrefix(compressed, maxOutputBytes)
    : inflateRawWithLimit(compressed, maxOutputBytes);
}

function unsafeSvgReason(svg) {
  const decoded = svg
    .replace(/&#x([0-9a-f]+);?/giu, (_, value) => String.fromCodePoint(Number.parseInt(value, 16)))
    .replace(/&#([0-9]+);?/gu, (_, value) => String.fromCodePoint(Number.parseInt(value, 10)))
    .replace(/&colon;/giu, ":")
    .replace(/&tab;/giu, "\t")
    .replace(/&newline;/giu, "\n");
  if (/<!DOCTYPE|<!ENTITY/iu.test(decoded)) return "DOCTYPE 或实体声明";
  if (/<script\b|<foreignObject\b|\son[a-z]+\s*=/iu.test(decoded)) return "脚本、事件处理器或 foreignObject";
  if (/(?:href|src)\s*=\s*["']?\s*(?:javascript|data\s*:\s*text\/html)\s*:/iu.test(decoded)) return "活动 URL";
  return null;
}

function unsafeRelationshipReason(xml) {
  if (/<!DOCTYPE|<!ENTITY/iu.test(xml)) return "XML 包含 DOCTYPE 或实体声明";
  const relationship = /<Relationship\b([^>]*)\/?\s*>/giu;
  let match;
  while ((match = relationship.exec(xml)) !== null) {
    const attributes = match[1];
    const type = /\bType\s*=\s*["']([^"']+)["']/iu.exec(attributes)?.[1] ?? "";
    const target = /\bTarget\s*=\s*["']([^"']+)["']/iu.exec(attributes)?.[1] ?? "";
    const targetMode = /\bTargetMode\s*=\s*["']([^"']+)["']/iu.exec(attributes)?.[1] ?? "";
    if (/(?:vbaProject|activeX|oleObject|attachedTemplate|control|customUI|package)$/iu.test(type)) {
      return `危险关系类型 ${type}`;
    }
    if (/^external$/iu.test(targetMode)) {
      const isHttpsHyperlink = /\/hyperlink$/iu.test(type) && /^https:\/\/[^\s]+$/iu.test(target);
      if (!isHttpsHyperlink) return `不安全的外部关系 ${target || "(empty target)"}`;
    }
  }
  return null;
}

async function validateZipEntries(buffer, location) {
  let entries;
  try {
    entries = listZipEntries(buffer);
  } catch (error) {
    report(location, `Office/ZIP 文件无效：${error.message}`);
    return;
  }

  const seenNames = new Set();
  let expandedBytes = 0;
  let inspectedXmlBytes = 0;
  let contentTypesXml = null;
  for (const entry of entries) {
    const entryLocation = `${location}!/${entry.name}`;
    const cleaned = entry.name.endsWith("/") ? entry.name.slice(0, -1) : entry.name;
    if (!cleaned) continue;
    if (!safeRelativePath(cleaned, entryLocation)) continue;
    const lower = cleaned.toLowerCase();
    if (seenNames.has(lower)) report(entryLocation, "压缩包内路径重复（忽略大小写后冲突）");
    seenNames.add(lower);

    if ((entry.flags & 0x1) !== 0) report(entryLocation, "不接受加密的 ZIP 条目");
    if (![0, 8].includes(entry.compressionMethod)) report(entryLocation, `不接受压缩算法 ${entry.compressionMethod}`);
    if (entry.uncompressedSize > MAX_ZIP_ENTRY_BYTES) report(entryLocation, "单个解压条目不能超过 100 MiB");
    expandedBytes += entry.uncompressedSize;
    if (expandedBytes > MAX_ZIP_EXPANDED_BYTES) report(location, "ZIP 解压后总体积不能超过 250 MiB");
    if (entry.compressedSize === 0 && entry.uncompressedSize > 0) report(entryLocation, "压缩尺寸异常");
    if (entry.compressionMethod === 0 && entry.compressedSize !== entry.uncompressedSize) {
      report(entryLocation, "未压缩条目的尺寸声明不一致");
    }
    if (entry.uncompressedSize > 1024 * 1024 && entry.uncompressedSize > entry.compressedSize * 200) {
      report(entryLocation, "压缩比异常，可能是压缩炸弹");
    }
    if ([3, 19].includes(entry.hostSystem)) {
      const fileType = entry.unixMode & 0o170000;
      if (fileType === 0o120000) report(entryLocation, "压缩包内禁止符号链接");
      else if (fileType !== 0 && ![0o040000, 0o100000].includes(fileType)) report(entryLocation, "压缩包内只允许普通文件和目录");
      if ((entry.unixMode & 0o111) !== 0) report(entryLocation, "压缩包内文件不能带可执行权限");
    }

    const extension = extensionOf(lower);
    if (BLOCKED_EXTENSIONS.has(extension)) report(entryLocation, "压缩包内包含禁止的文件类型");
    if (lower.endsWith("vbaproject.bin") || lower.endsWith("vbadata.xml") || lower.includes("/macrosheets/")) {
      report(entryLocation, "Office 文件包含宏项目");
    }
    if (/(?:^|\/)(?:activex|embeddings|customui|customxml|externallinks)(?:\/|$)/iu.test(lower)) {
      report(entryLocation, "Office 文件包含嵌入对象、ActiveX、自定义 UI/XML 或外部链接部件");
    }
    if (entry.name.endsWith("/")) continue;

    const inspectContentTypes = lower === "[content_types].xml";
    const inspectRelationships = lower.endsWith(".rels");
    const inspectSvg = extension === ".svg";
    const inspectAsText = inspectContentTypes || inspectRelationships || inspectSvg;
    try {
      let payload;
      if (inspectAsText) {
        if (entry.uncompressedSize > MAX_INSPECTED_XML_BYTES
          || inspectedXmlBytes + entry.uncompressedSize > MAX_INSPECTED_XML_BYTES * 8) {
          report(entryLocation, "需安全检查的 XML/SVG 内容过大");
          continue;
        }
        payload = await readZipEntry(buffer, entry, MAX_INSPECTED_XML_BYTES);
        inspectedXmlBytes += payload.length;
        if (payload.length !== entry.uncompressedSize) report(entryLocation, "解压尺寸与中央目录声明不一致");
      } else {
        payload = await readZipEntry(buffer, entry, 4, true);
      }
      if (hasExecutableMagic(payload)) report(entryLocation, "压缩包内检测到伪装的可执行内容");
      if (inspectSvg) {
        const reason = unsafeSvgReason(payload.toString("utf8"));
        if (reason) report(entryLocation, `不安全的 SVG：${reason}`);
      }
      if (inspectContentTypes) {
        const xml = payload.toString("utf8");
        contentTypesXml = xml;
        if (/<!DOCTYPE|<!ENTITY|macroEnabled|vbaProject|activeX|oleObject/iu.test(xml)) {
          report(entryLocation, "Office 内容类型声明了宏、ActiveX、OLE 或不安全 XML");
        }
      }
      if (inspectRelationships) {
        const reason = unsafeRelationshipReason(payload.toString("utf8"));
        if (reason) report(entryLocation, reason);
      }
    } catch (error) {
      report(entryLocation, `无法安全检查压缩内容：${error.message}`);
    }
  }

  const requirement = OOXML_REQUIREMENTS.get(extensionOf(location));
  if (requirement) {
    for (const requiredEntry of ["[content_types].xml", "_rels/.rels", requirement.mainPart]) {
      if (!seenNames.has(requiredEntry)) report(location, `不是有效的 OOXML 文件：缺少 ${requiredEntry}`);
    }
    if (contentTypesXml !== null && !contentTypesXml.includes(requirement.contentType)) {
      report(location, `OOXML 主内容类型与 ${extensionOf(location)} 不一致`);
    }
  }
}

async function scanTemplateFiles(directory) {
  async function visit(current) {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      const location = repoPath(fullPath);
      if (entry.isSymbolicLink()) {
        report(location, "模板目录禁止符号链接");
        continue;
      }
      if (entry.isDirectory()) {
        await visit(fullPath);
        continue;
      }
      if (!entry.isFile()) {
        report(location, "模板目录只允许普通文件和目录");
        continue;
      }
      const fileStat = await stat(fullPath);
      if ((fileStat.mode & 0o111) !== 0) report(location, "模板文件不能带可执行权限");
      if (fileStat.size > MAX_FILE_BYTES) report(location, "单个文件不能超过 50 MiB");
      const extension = extensionOf(entry.name);
      if (BLOCKED_EXTENSIONS.has(extension)) report(location, `禁止提交 ${extension} 文件`);
      if (OUTER_ONLY_BLOCKED_EXTENSIONS.has(extension)) report(location, `禁止把独立 ${extension} 文件作为模板资源提交`);

      const handle = await open(fullPath, "r");
      const header = Buffer.alloc(4);
      try {
        await handle.read(header, 0, 4, 0);
      } finally {
        await handle.close();
      }
      if (hasExecutableMagic(header)) report(location, "检测到可执行文件魔数或 shebang");

      if (ZIP_EXTENSIONS.has(extension) && fileStat.size <= MAX_FILE_BYTES) {
        await validateZipEntries(await readFile(fullPath), location);
      }
      if (extension === ".svg" && fileStat.size <= MAX_FILE_BYTES) {
        const svg = await readFile(fullPath, "utf8");
        const reason = unsafeSvgReason(svg);
        if (reason) report(location, `不安全的 SVG：${reason}`);
      }
    }
  }
  await visit(directory);
}

function validateCatalogShape(catalog) {
  if (!isObject(catalog)) {
    report("catalog/index.json", "根节点必须是对象");
    return;
  }
  const allowedCatalogKeys = new Set(["schemaVersion", "templates"]);
  for (const key of Object.keys(catalog)) {
    if (!allowedCatalogKeys.has(key)) report(`catalog/index.json.${key}`, "目录根节点不允许此字段");
  }
  if (catalog.schemaVersion !== MANIFEST_SCHEMA_VERSION) {
    report("catalog/index.json.schemaVersion", `必须为 ${MANIFEST_SCHEMA_VERSION}`);
  }
  if (!Array.isArray(catalog.templates)) {
    report("catalog/index.json.templates", "必须是数组");
    return;
  }
  const allowedEntryKeys = new Set(["id", "name", "description", "latestVersion", "license", "tags", "manifest", "versions"]);
  const allowedVersionKeys = new Set(["version", "manifest"]);
  for (const [index, entry] of catalog.templates.entries()) {
    const location = `catalog/index.json.templates[${index}]`;
    if (!isObject(entry)) {
      report(location, "必须是对象");
      continue;
    }
    for (const key of ["id", "name", "description", "latestVersion", "license", "tags", "manifest", "versions"]) {
      if (!hasOwn(entry, key)) report(location, `缺少字段 ${key}`);
    }
    for (const key of Object.keys(entry)) if (!allowedEntryKeys.has(key)) report(`${location}.${key}`, "目录条目不允许此字段");
    if (typeof entry.id !== "string" || !TEMPLATE_ID.test(entry.id)) report(`${location}.id`, "必须是安全的小写短横线唯一 ID");
    if (typeof entry.name !== "string" || entry.name.length < 1 || entry.name.length > 80) report(`${location}.name`, "必须是 1–80 字符的字符串");
    if (typeof entry.description !== "string" || entry.description.length < 1 || entry.description.length > 500) report(`${location}.description`, "必须是 1–500 字符的字符串");
    if (typeof entry.latestVersion !== "string" || !SEMVER.test(entry.latestVersion)) report(`${location}.latestVersion`, "必须是严格 SemVer");
    if (!ALLOWED_LICENSES.has(entry.license)) report(`${location}.license`, "必须使用内置的公开再分发 SPDX 许可证");
    safeRelativePath(entry.manifest, `${location}.manifest`);
    if (!Array.isArray(entry.tags) || entry.tags.length < 1 || entry.tags.length > 10) {
      report(`${location}.tags`, "必须是包含 1–10 项的数组");
    } else {
      if (entry.tags.some((tag) => typeof tag !== "string" || tag.length < 1 || tag.length > 24)) {
        report(`${location}.tags`, "每个标签必须是 1–24 字符的字符串");
      }
      if (new Set(entry.tags).size !== entry.tags.length) report(`${location}.tags`, "标签必须唯一");
    }
    if (!Array.isArray(entry.versions) || entry.versions.length === 0) {
      report(`${location}.versions`, "必须是非空数组");
      continue;
    }
    for (const [versionIndex, version] of entry.versions.entries()) {
      const versionLocation = `${location}.versions[${versionIndex}]`;
      if (!isObject(version)) {
        report(versionLocation, "必须是对象");
        continue;
      }
      for (const key of ["version", "manifest"]) if (!hasOwn(version, key)) report(versionLocation, `缺少字段 ${key}`);
      for (const key of Object.keys(version)) if (!allowedVersionKeys.has(key)) report(`${versionLocation}.${key}`, "版本条目不允许此字段");
      if (typeof version.version !== "string" || !SEMVER.test(version.version)) report(`${versionLocation}.version`, "必须是严格 SemVer");
      safeRelativePath(version.manifest, `${versionLocation}.manifest`);
    }
  }
}

async function main() {
  for (const requiredPath of [TEMPLATE_ROOT, CATALOG_PATH, SCHEMA_PATH]) {
    try {
      await access(requiredPath, fsConstants.R_OK);
    } catch {
      report(repoPath(requiredPath), "缺少或不可读");
    }
  }
  if (errors.length) throw new Error("missing inputs");

  const [schema, catalog] = await Promise.all([readJson(SCHEMA_PATH), readJson(CATALOG_PATH)]);
  if (!schema || !catalog) throw new Error("invalid JSON inputs");
  validateSchemaContract(schema);
  validateCatalogShape(catalog);

  const manifests = await collectManifestPaths(TEMPLATE_ROOT);
  if (manifests.length === 0) report("templates", "至少需要一个 manifest.json");
  const manifestRecords = new Map();
  const templateIds = new Map();

  for (const manifestPath of manifests) {
    const manifestLocation = repoPath(manifestPath);
    const manifest = await readJson(manifestPath);
    if (!manifest) continue;
    validateWithSchema(manifest, schema, manifestLocation, schema);

    const relativeParts = path.relative(TEMPLATE_ROOT, manifestPath).split(path.sep);
    if (relativeParts.length !== 3 || relativeParts[2] !== "manifest.json") {
      report(manifestLocation, "必须位于 templates/<id>/<version>/manifest.json");
      continue;
    }
    const [folderId, folderVersion] = relativeParts;
    if (!TEMPLATE_ID.test(folderId)) report(manifestLocation, `模板目录 ID ${folderId} 不符合安全唯一 ID 规则`);
    if (!SEMVER.test(folderVersion)) report(manifestLocation, `版本目录 ${folderVersion} 必须是严格 SemVer`);
    if (manifest.schemaVersion !== MANIFEST_SCHEMA_VERSION) {
      report(`${manifestLocation}.schemaVersion`, `必须为 ${MANIFEST_SCHEMA_VERSION}`);
    }
    if (typeof manifest.id !== "string" || !TEMPLATE_ID.test(manifest.id)) {
      report(`${manifestLocation}.id`, "必须是安全的小写短横线唯一 ID");
    }
    if (manifest.id !== folderId) report(`${manifestLocation}.id`, `必须与目录 ${folderId} 一致`);
    if (manifest.version !== folderVersion) report(`${manifestLocation}.version`, `必须与目录 ${folderVersion} 一致`);
    if (typeof manifest.version !== "string" || !SEMVER.test(manifest.version)) report(`${manifestLocation}.version`, "必须是严格 SemVer");
    if (!ALLOWED_LICENSES.has(manifest.license)) report(`${manifestLocation}.license`, "必须是内置白名单允许的公开再分发 SPDX 标识");
    if (manifest.source?.kind !== "github") report(`${manifestLocation}.source.kind`, "公开目录模板的来源必须是 github");
    if (typeof manifest.source?.repository !== "string"
      || !/^(?:\.|https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\.git)?)$/u.test(manifest.source.repository)) {
      report(`${manifestLocation}.source.repository`, "必须是当前仓库标记 . 或 GitHub HTTPS 仓库地址");
    }
    if (manifest.source?.fileName !== undefined) {
      safeRelativePath(manifest.source.fileName, `${manifestLocation}.source.fileName`);
    }

    const recordKey = `${manifest.id}@${manifest.version}`;
    if (manifestRecords.has(recordKey)) report(manifestLocation, `模板版本 ${recordKey} 重复`);
    else manifestRecords.set(recordKey, { manifest, manifestPath, manifestLocation });
    if (!templateIds.has(manifest.id)) templateIds.set(manifest.id, []);
    templateIds.get(manifest.id).push(manifest.version);

    for (const key of ["background", "text", "primary", "accent"]) {
      const compactValue = manifest.colors?.[key];
      const fullValue = manifest.palette?.[key];
      const compact = typeof compactValue === "string" ? compactValue.replace(/^#/, "").toUpperCase() : null;
      const full = typeof fullValue === "string" ? fullValue.replace(/^#/, "").toUpperCase() : null;
      if (compact && full && compact !== full) report(`${manifestLocation}.colors.${key}`, `必须与 palette.${key} 一致`);
    }
    if (Array.isArray(manifest.layouts)) {
      const ids = manifest.layouts.map((layout) => layout?.id);
      if (new Set(ids).size !== ids.length) report(`${manifestLocation}.layouts`, "layout id 必须唯一");
      const declaredTypes = new Set(Array.isArray(manifest.capabilities?.slideTypes) ? manifest.capabilities.slideTypes : []);
      for (const [index, layout] of manifest.layouts.entries()) {
        if (layout?.type && declaredTypes.size && !declaredTypes.has(layout.type)) {
          report(`${manifestLocation}.layouts[${index}].type`, "必须出现在 capabilities.slideTypes 中");
        }
      }
    }

    const fileGroups = isObject(manifest.files) ? manifest.files : {};
    if (fileGroups.template !== undefined) {
      if (typeof fileGroups.template !== "string" || !PRESENTATION_TEMPLATE_EXTENSIONS.has(extensionOf(fileGroups.template))) {
        report(`${manifestLocation}.files.template`, "模板源文件只允许 .pptx 或 .potx");
      }
      await validateReferencedFile(manifestPath, fileGroups.template, `${manifestLocation}.files.template`);
    }
    for (const group of ["previews", "assets", "fonts"]) {
      const files = Array.isArray(fileGroups[group]) ? fileGroups[group] : [];
      for (const [index, file] of files.entries()) {
        await validateReferencedFile(manifestPath, file, `${manifestLocation}.files.${group}[${index}]`);
      }
    }
  }

  const catalogIds = new Set();
  const catalogManifestPaths = new Set();
  const catalogEntries = Array.isArray(catalog.templates) ? catalog.templates : [];
  for (const [index, entry] of catalogEntries.entries()) {
    const location = `catalog/index.json.templates[${index}]`;
    if (!isObject(entry)) continue;
    if (catalogIds.has(entry.id)) report(`${location}.id`, `目录 ID ${entry.id} 重复`);
    catalogIds.add(entry.id);
    if (!templateIds.has(entry.id)) report(`${location}.id`, "没有对应的模板 manifest");
    if (!ALLOWED_LICENSES.has(entry.license)) report(`${location}.license`, "必须是内置白名单允许的 SPDX 标识");

    const seenVersions = new Set();
    const catalogVersions = Array.isArray(entry.versions) ? entry.versions : [];
    for (const [versionIndex, versionEntry] of catalogVersions.entries()) {
      if (!isObject(versionEntry)) continue;
      const versionLocation = `${location}.versions[${versionIndex}]`;
      if (seenVersions.has(versionEntry.version)) report(`${versionLocation}.version`, "同一目录条目中版本重复");
      seenVersions.add(versionEntry.version);
      if (typeof versionEntry.manifest !== "string" || !safeRelativePath(versionEntry.manifest, `${versionLocation}.manifest`)) continue;
      catalogManifestPaths.add(versionEntry.manifest);
      const target = path.resolve(REPOSITORY_ROOT, ...versionEntry.manifest.split("/"));
      if (!isWithin(REPOSITORY_ROOT, target)) {
        report(`${versionLocation}.manifest`, "路径逃逸出仓库");
        continue;
      }
      const record = manifestRecords.get(`${entry.id}@${versionEntry.version}`);
      if (!record) {
        report(versionLocation, "没有对应的 manifest id/version");
      } else if (path.resolve(record.manifestPath) !== target) {
        report(`${versionLocation}.manifest`, `应指向 ${record.manifestLocation}`);
      }
    }
    if (!seenVersions.has(entry.latestVersion)) report(`${location}.latestVersion`, "必须出现在 versions 中");
    const latest = catalogVersions.find((version) => version?.version === entry.latestVersion);
    if (latest && entry.manifest !== latest.manifest) report(`${location}.manifest`, "必须指向 latestVersion 对应的 manifest");
    const latestRecord = manifestRecords.get(`${entry.id}@${entry.latestVersion}`);
    if (latestRecord) {
      for (const key of ["name", "description", "license"]) {
        if (entry[key] !== latestRecord.manifest[key]) report(`${location}.${key}`, `必须与最新 manifest 的 ${key} 一致`);
      }
      if (!jsonEqual(entry.tags, latestRecord.manifest.tags)) report(`${location}.tags`, "必须与最新 manifest 的 tags 一致");
    }
  }

  for (const { manifestLocation } of manifestRecords.values()) {
    if (!catalogManifestPaths.has(manifestLocation)) report(manifestLocation, "未登记到 catalog/index.json");
  }

  await scanTemplateFiles(TEMPLATE_ROOT);

  if (errors.length) {
    console.error(`模板校验失败，共 ${errors.length} 项：`);
    for (const [index, error] of errors.entries()) console.error(`${index + 1}. ${error}`);
    process.exitCode = 1;
    return;
  }
  console.log(`模板校验通过：${templateIds.size} 个唯一 ID，${manifestRecords.size} 个版本，全部已进入公开目录。`);
}

main().catch((error) => {
  if (errors.length) {
    console.error(`模板校验失败，共 ${errors.length} 项：`);
    for (const [index, message] of errors.entries()) console.error(`${index + 1}. ${message}`);
  } else {
    console.error(`模板校验器异常：${error.stack ?? error.message}`);
  }
  process.exitCode = 1;
});
