import { readFile } from "node:fs/promises";
import path from "node:path";

const candidate = process.argv[2];
if (!candidate) throw new Error("请提供 manifest.json 路径。");

const resolved = path.resolve(candidate);
const manifest = JSON.parse(await readFile(resolved, "utf8"));
const HEX = /^#?[0-9A-Fa-f]{6}$/;
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const required = ["schemaVersion", "id", "version", "name", "description", "category", "style", "colors", "palette", "typography", "source", "author", "tags", "license"];

for (const field of required) {
  if (manifest[field] === undefined || manifest[field] === null) throw new Error(`缺少字段 ${field}。`);
}
if (manifest.schemaVersion !== "1.0.0") throw new Error("schemaVersion 必须是 1.0.0。");
if (!/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(manifest.id)) throw new Error("id 不合法。");
if (!SEMVER.test(manifest.version)) throw new Error("version 不是 SemVer。");
if (manifest.source?.kind !== "github" || manifest.source?.repository !== ".") throw new Error("下载包 source 必须是当前 GitHub 仓库。");
for (const key of ["background", "text", "primary", "accent"]) {
  if (!HEX.test(manifest.colors?.[key] ?? "")) throw new Error(`colors.${key} 不合法。`);
}
if (!Array.isArray(manifest.tags) || !manifest.tags.length) throw new Error("tags 不能为空。");
console.log(`模板文件校验通过：${manifest.id}@${manifest.version}`);
