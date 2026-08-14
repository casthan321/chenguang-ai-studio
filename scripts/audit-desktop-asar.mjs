import assert from "node:assert/strict";
import { readdir, readFile, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const archive = path.resolve(
  root,
  process.argv[2] ?? "release/win-unpacked/resources/app.asar",
);
const resourcesDir = path.dirname(archive);

// Resolve @electron/asar through electron-builder so this release gate uses the
// exact archive implementation already pinned by the packager.
const rootRequire = createRequire(import.meta.url);
const electronBuilderRequire = createRequire(rootRequire.resolve("electron-builder"));
const appBuilderRequire = createRequire(electronBuilderRequire.resolve("app-builder-lib"));
const asar = appBuilderRequire("@electron/asar");

const entries = await asar.listPackage(archive);
const forbiddenEntry = /(?:^|[\\/])(?:node_modules|\.codex|outputs|\.codex-remote-attachments)(?:[\\/]|$)|(?:^|[\\/])\.env(?:\.|$)|image-size|remote-attachments|\.(?:pem|key)$/iu;
const forbiddenEntries = entries.filter((entry) => forbiddenEntry.test(entry));

const textExtension = /\.(?:cjs|mjs|js|json|md|txt|ya?ml)$/iu;
const forbiddenContent = /(?:[A-Za-z]:\\(?:Users|Codex)\\)|(?:^|[^A-Za-z0-9_-])sk-[A-Za-z0-9_-]{16,}|\.codex-remote-attachments|remote-attachments/imu;
const contentMatches = [];

for (const entry of entries) {
  if (!textExtension.test(entry)) continue;
  const normalized = entry.replace(/^[\\/]/u, "");
  const info = await asar.statFile(archive, normalized);
  if (!info || info.files) continue;
  const content = asar.extractFile(archive, normalized).toString("utf8");
  if (forbiddenContent.test(content)) contentMatches.push(entry);
}

assert.equal(
  forbiddenEntries.length,
  0,
  `Forbidden paths found in app.asar:\n${forbiddenEntries.join("\n")}`,
);
assert.equal(
  contentMatches.length,
  0,
  `Sensitive or machine-local content found in app.asar:\n${contentMatches.join("\n")}`,
);
assert.ok(entries.includes("\\electron\\main.cjs"), "Desktop main process is missing from app.asar.");
assert.ok(entries.includes("\\package.json"), "Desktop package manifest is missing from app.asar.");

async function listFiles(directory, prefix = "") {
  const results = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const relative = path.posix.join(prefix, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await listFiles(path.join(directory, entry.name), relative)));
    } else {
      results.push(relative);
    }
  }
  return results;
}

const resourceFiles = await listFiles(resourcesDir);
const forbiddenResourcePath = /(?:^|\/)(?:\.env(?:\.|$)|\.codex(?:\/|$)|outputs(?:\/|$)|\.codex-remote-attachments(?:\/|$)|remote-attachments(?:\/|$))/iu;
const forbiddenResourcePaths = resourceFiles.filter((entry) => forbiddenResourcePath.test(entry));
assert.equal(
  forbiddenResourcePaths.length,
  0,
  `Forbidden paths found in packaged resources:\n${forbiddenResourcePaths.join("\n")}`,
);

const packagedNodeModules = new Set();
for (const entry of resourceFiles) {
  const match = entry.match(/^(?:(.*?)\/)?node_modules\/((?:@[^/]+\/)?[^/]+)/u);
  if (match) {
    const prefix = match[1] ? `${match[1]}/` : "";
    packagedNodeModules.add(`${prefix}node_modules/${match[2]}`);
  }
}
const allowedRuntimeDependencies = new Set([
  "node_modules/react",
  "node_modules/react-dom",
  "node_modules/scheduler",
]);
const unexpectedRuntimeDependencies = [...packagedNodeModules].filter(
  (entry) => !allowedRuntimeDependencies.has(entry),
);
assert.deepEqual(
  unexpectedRuntimeDependencies,
  [],
  `Unexpected runtime dependencies found in packaged resources:\n${unexpectedRuntimeDependencies.join("\n")}`,
);
assert.deepEqual(
  [...packagedNodeModules].sort(),
  [...allowedRuntimeDependencies].sort(),
  "The packaged runtime dependency set is incomplete.",
);

const packagedReactManifest = JSON.parse(
  await readFile(path.join(resourcesDir, "node_modules", "react", "package.json"), "utf8"),
);
assert.equal(packagedReactManifest.name, "react");

process.stdout.write(
  `${JSON.stringify({
    archiveBytes: (await stat(archive)).size,
    entries: entries.length,
    forbiddenContentMatches: contentMatches.length,
    forbiddenPathMatches: forbiddenEntries.length,
    nodeModuleEntries: entries.filter((entry) => /[\\/]node_modules[\\/]/u.test(entry)).length,
    packagedRuntimeDependencies: [...packagedNodeModules].sort(),
    reactVersion: packagedReactManifest.version,
    resourceForbiddenPathMatches: forbiddenResourcePaths.length,
  })}\n`,
);
