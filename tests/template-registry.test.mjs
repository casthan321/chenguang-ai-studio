import assert from "node:assert/strict";
import { access, copyFile, mkdir, readFile, rm } from "node:fs/promises";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";

const execFileAsync = promisify(execFile);

test("public template registry ships schema, catalog and validator", async () => {
  await Promise.all([
    access(new URL("../catalog/index.json", import.meta.url)),
    access(new URL("../schemas/template.schema.json", import.meta.url)),
    access(new URL("../scripts/validate-templates.mjs", import.meta.url)),
    access(new URL("../.github/workflows/validate-templates.yml", import.meta.url)),
  ]);
  assert.ok(true);
});

test("app exposes protocol-compatible template downloads and a real GitHub importer", async () => {
  const manifestHelper = await readFile(new URL("../lib/template-manifest.ts", import.meta.url), "utf8");
  const importer = await readFile(new URL("../app/api/templates/github/route.ts", import.meta.url), "utf8");
  assert.match(manifestHelper, /schemaVersion:\s*"1\.0\.0"/);
  assert.match(manifestHelper, /repository:\s*"\."/);
  assert.match(importer, /api\.github\.com\/repos/);
  assert.match(importer, /catalog\/index\.json/);
  assert.match(importer, /hostname\.toLowerCase\(\) !== "github\.com"/);
});

test("a downloaded built-in template passes the public repository validator", async () => {
  const root = new URL("../", import.meta.url);
  const generated = new URL("../.tmp-template-manifest.json", import.meta.url);
  const targetDirectory = new URL("../templates/aurora-flow/1.0.0/", import.meta.url);
  const target = new URL("manifest.json", targetDirectory);
  try {
    const tsxCli = fileURLToPath(new URL("../node_modules/tsx/dist/cli.mjs", import.meta.url));
    await execFileAsync(process.execPath, [tsxCli, "scripts/check-template-download.ts"], { cwd: root });
    await mkdir(targetDirectory, { recursive: true });
    await copyFile(generated, target);
    const { stdout } = await execFileAsync("node", ["scripts/validate-template-file.mjs", "templates/aurora-flow/1.0.0/manifest.json"], { cwd: root });
    assert.match(stdout, /模板文件校验通过/);
  } finally {
    await rm(new URL("../templates/aurora-flow/", import.meta.url), { recursive: true, force: true });
    await rm(generated, { force: true });
  }
});
