import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => readFile(path.join(root, relative), "utf8");

test("desktop shell starts an embedded loopback vinext server", async () => {
  const source = await read("electron/main.cjs");
  assert.match(source, /startProdServer/u);
  assert.match(source, /host:\s*LOOPBACK_HOST/u);
  assert.match(source, /port:\s*0/u);
  assert.doesNotMatch(source, /casterh35\.chatgpt\.site/u);
});

test("renderer process keeps Electron privilege boundaries enabled", async () => {
  const source = await read("electron/main.cjs");
  assert.match(source, /contextIsolation:\s*true/u);
  assert.match(source, /sandbox:\s*true/u);
  assert.match(source, /nodeIntegration:\s*false/u);
  assert.match(source, /will-attach-webview/u);
  assert.match(source, /setPermissionRequestHandler/u);
  assert.match(source, /setWindowOpenHandler/u);
  assert.doesNotMatch(source, /certificate-error/u);
});

test("preload exposes no filesystem, process, or command execution API", async () => {
  const source = await read("electron/preload.cjs");
  assert.match(source, /contextBridge/u);
  assert.match(source, /desktop:get-info/u);
  assert.match(await read("electron/main.cjs"), /Untrusted desktop IPC sender/u);
  assert.doesNotMatch(source, /node:fs|child_process|shell\.openPath/u);
});

test("desktop packaging includes local build and no environment files", async () => {
  const manifest = JSON.parse(await read("package.json"));
  const resources = manifest.build.extraResources;
  assert.ok(resources.some((entry) => entry.from === "dist" && entry.to === "dist"));
  assert.ok(resources.some((entry) => entry.from === "node_modules/vinext"));
  assert.deepEqual(
    resources
      .filter((entry) => entry.to.startsWith("node_modules/"))
      .map((entry) => entry.to)
      .sort(),
    ["node_modules/react", "node_modules/react-dom", "node_modules/scheduler"],
  );
  assert.equal(manifest.build.win.executableName, "ChenguangAIStudio");
  assert.ok(manifest.build.files.includes("!node_modules/**/*"));
  assert.deepEqual(
    manifest.build.win.target.map((entry) => entry.target),
    ["nsis", "portable"],
  );
  assert.ok(!JSON.stringify(manifest.build).includes(".env"));
});
