#!/usr/bin/env node

import { constants as fsConstants } from "node:fs";
import { access, lstat, open, readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPOSITORY_ROOT = path.resolve(SCRIPT_DIR, "..");
const TEMPLATE_ROOT = path.join(REPOSITORY_ROOT, "templates");
const CATALOG_PATH = path.join(REPOSITORY_ROOT, "catalog", "index.json");
const SCHEMA_PATH = path.join(REPOSITORY_ROOT, "schemas", "template.schema.json");
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
const BLOCKED_EXTENSIONS = new Set([
  ".ade", ".adp", ".apk", ".app", ".appx", ".bat", ".bin", ".cab", ".chm",
  ".cmd", ".com", ".command", ".cpl", ".dll", ".dmg", ".exe", ".gadget",
  ".hta", ".inf", ".ins", ".ipa", ".isu", ".jar", ".jnlp", ".js", ".jse",
  ".ksh", ".lnk", ".mde", ".msc", ".msi", ".msp", ".mst", ".nsh", ".paf",
  ".pif", ".pkg", ".ps1", ".ps2", ".psc1", ".reg", ".rpm", ".run", ".scr",
  ".sct", ".sh", ".shb", ".shs", ".sys", ".vb", ".vbe", ".vbs", ".vxd",
  ".ws", ".wsc", ".wsf", ".wsh", ".workflow",
  ".docm", ".dotm", ".pptm", ".potm", ".ppsm", ".sldm", ".xlsm", ".xltm",
  ".xlam", ".xlsb", ".ppt", ".pot", ".pps", ".doc", ".dot", ".xls", ".xlt"
]);
const ZIP_EXTENSIONS = new Set([".pptx", ".potx", ".ppsx", ".docx", ".xlsx", ".zip"]);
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
  if (candidate.includes("\0") || candidate.includes("\\") || path.posix.isAbsolute(candidate) || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(candidate)) {
    report(location, "只允许 POSIX 相对路径，不能使用绝对路径、反斜线或 URL");
    return false;
  }
  const segments = candidate.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    report(location, "路径不能包含空段、. 或 ..");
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
  const firstPossibleEocd = Math.max(0, buffer.length - 65_557);
  let eocd = -1;
  for (let offset = buffer.length - minimumEocdSize; offset >= firstPossibleEocd; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0) throw new Error("找不到 ZIP 中央目录");
  const entryCount = buffer.readUInt16LE(eocd + 10);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  if (entryCount === 0xffff || centralOffset === 0xffffffff) throw new Error("暂不接受 ZIP64 文件");
  const names = [];
  let offset = centralOffset;
  for (let index = 0; index < entryCount; index += 1) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error("ZIP 中央目录损坏");
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const end = offset + 46 + nameLength;
    if (end > buffer.length) throw new Error("ZIP 文件名越界");
    names.push(buffer.subarray(offset + 46, end).toString("utf8"));
    offset = end + extraLength + commentLength;
  }
  return names;
}

function validateZipEntries(buffer, location) {
  let entries;
  try {
    entries = listZipEntries(buffer);
  } catch (error) {
    report(location, `Office/ZIP 文件无效：${error.message}`);
    return;
  }
  for (const entryName of entries) {
    const cleaned = entryName.endsWith("/") ? entryName.slice(0, -1) : entryName;
    if (!cleaned) continue;
    if (!safeRelativePath(cleaned, `${location}!/${entryName}`)) continue;
    const lower = cleaned.toLowerCase();
    if (BLOCKED_EXTENSIONS.has(extensionOf(lower))) report(`${location}!/${entryName}`, "压缩包内包含禁止的文件类型");
    if (lower.endsWith("vbaproject.bin") || lower.endsWith("vbadata.xml") || lower.includes("/macrosheets/")) {
      report(`${location}!/${entryName}`, "Office 文件包含宏项目");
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

      const handle = await open(fullPath, "r");
      const header = Buffer.alloc(4);
      await handle.read(header, 0, 4, 0);
      await handle.close();
      if (hasExecutableMagic(header)) report(location, "检测到可执行文件魔数或 shebang");

      if (ZIP_EXTENSIONS.has(extension) && fileStat.size <= MAX_FILE_BYTES) {
        validateZipEntries(await readFile(fullPath), location);
      }
      if (extension === ".svg" && fileStat.size <= MAX_FILE_BYTES) {
        const svg = await readFile(fullPath, "utf8");
        if (/<script\b|<foreignObject\b|\son[a-z]+\s*=|(?:href|src)\s*=\s*["']?\s*javascript:/iu.test(svg)) {
          report(location, "SVG 包含脚本、事件处理器、foreignObject 或 javascript URL");
        }
      }
    }
  }
  await visit(directory);
}

function validateCatalogShape(catalog) {
  if (!isObject(catalog)) return;
  if (catalog.schemaVersion !== "1.0.0") report("catalog/index.json.schemaVersion", "必须为 1.0.0");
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
    if (!SEMVER.test(entry.latestVersion ?? "")) report(`${location}.latestVersion`, "必须是严格 SemVer");
    safeRelativePath(entry.manifest, `${location}.manifest`);
    if (!Array.isArray(entry.tags) || entry.tags.length === 0) report(`${location}.tags`, "必须是非空数组");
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
      if (!SEMVER.test(version.version ?? "")) report(`${versionLocation}.version`, "必须是严格 SemVer");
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

  const licenseValues = new Set(schema.$defs?.license?.enum ?? []);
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
    if (manifest.id !== folderId) report(`${manifestLocation}.id`, `必须与目录 ${folderId} 一致`);
    if (manifest.version !== folderVersion) report(`${manifestLocation}.version`, `必须与目录 ${folderVersion} 一致`);
    if (!SEMVER.test(manifest.version ?? "")) report(`${manifestLocation}.version`, "必须是严格 SemVer");
    if (!licenseValues.has(manifest.license)) report(`${manifestLocation}.license`, "必须是 schema 允许的公开再分发 SPDX 标识");

    const recordKey = `${manifest.id}@${manifest.version}`;
    if (manifestRecords.has(recordKey)) report(manifestLocation, `模板版本 ${recordKey} 重复`);
    else manifestRecords.set(recordKey, { manifest, manifestPath, manifestLocation });
    if (!templateIds.has(manifest.id)) templateIds.set(manifest.id, []);
    templateIds.get(manifest.id).push(manifest.version);

    for (const key of ["background", "text", "primary", "accent"]) {
      const compact = manifest.colors?.[key]?.replace(/^#/, "").toUpperCase();
      const full = manifest.palette?.[key]?.replace(/^#/, "").toUpperCase();
      if (compact && full && compact !== full) report(`${manifestLocation}.colors.${key}`, `必须与 palette.${key} 一致`);
    }
    if (Array.isArray(manifest.layouts)) {
      const ids = manifest.layouts.map((layout) => layout?.id);
      if (new Set(ids).size !== ids.length) report(`${manifestLocation}.layouts`, "layout id 必须唯一");
      const declaredTypes = new Set(manifest.capabilities?.slideTypes ?? []);
      for (const [index, layout] of manifest.layouts.entries()) {
        if (layout?.type && declaredTypes.size && !declaredTypes.has(layout.type)) {
          report(`${manifestLocation}.layouts[${index}].type`, "必须出现在 capabilities.slideTypes 中");
        }
      }
    }

    const fileGroups = manifest.files ?? {};
    if (fileGroups.template !== undefined) {
      await validateReferencedFile(manifestPath, fileGroups.template, `${manifestLocation}.files.template`);
    }
    for (const group of ["previews", "assets", "fonts"]) {
      for (const [index, file] of (fileGroups[group] ?? []).entries()) {
        await validateReferencedFile(manifestPath, file, `${manifestLocation}.files.${group}[${index}]`);
      }
    }
  }

  const catalogIds = new Set();
  const catalogManifestPaths = new Set();
  for (const [index, entry] of (catalog.templates ?? []).entries()) {
    const location = `catalog/index.json.templates[${index}]`;
    if (!isObject(entry)) continue;
    if (catalogIds.has(entry.id)) report(`${location}.id`, `目录 ID ${entry.id} 重复`);
    catalogIds.add(entry.id);
    if (!templateIds.has(entry.id)) report(`${location}.id`, "没有对应的模板 manifest");
    if (!licenseValues.has(entry.license)) report(`${location}.license`, "必须是 schema 允许的 SPDX 标识");

    const seenVersions = new Set();
    for (const [versionIndex, versionEntry] of (entry.versions ?? []).entries()) {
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
    const latest = (entry.versions ?? []).find((version) => version?.version === entry.latestVersion);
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
