import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cp, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform !== "win32") {
  process.stdout.write("Packaged desktop smoke is Windows-only; skipped.\n");
  process.exit(0);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const unpackedDir = path.join(root, "release", "win-unpacked");
const executable = (await readdir(unpackedDir)).find((name) => name.endsWith(".exe"));
assert.ok(executable, "No unpacked desktop executable found. Run pnpm run desktop:pack first.");

const smokeRoot = await mkdtemp(path.join(os.tmpdir(), "chenguang-desktop-smoke-"));

function isolatedEnvironment() {
  const environment = { ...process.env, ELECTRON_ENABLE_LOGGING: "1" };
  delete environment.NODE_PATH;
  delete environment.NODE_OPTIONS;
  delete environment.INIT_CWD;
  delete environment.PNPM_HOME;
  return environment;
}

async function waitForSmokeMarker(markerPath, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      return JSON.parse(await readFile(markerPath, "utf8"));
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Desktop smoke marker was not written within ${timeoutMs}ms.`);
}

async function launchAndAssert(label, executablePath, cwd) {
  const markerPath = path.join(
    smokeRoot,
    `chenguang-desktop-smoke-result-${label}.json`,
  );
  const child = spawn(executablePath, ["--desktop-smoke"], {
    cwd,
    env: {
      ...isolatedEnvironment(),
      CHENGUANG_DESKTOP_SMOKE_RESULT: markerPath,
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    output += chunk.toString();
  });

  const exitPromise = new Promise((resolve) => child.once("exit", resolve));
  const result = await waitForSmokeMarker(markerPath, 60_000).catch((error) => {
    child.kill();
    throw new Error(`${label}: ${error.message}\n${output}`);
  });
  const exitCode = await Promise.race([
    exitPromise,
    new Promise((resolve) => setTimeout(() => resolve(null), 10_000)),
  ]);
  if (exitCode === null) child.kill();

  assert.equal(result.ok, true, `${label} startup failed: ${result.error ?? "unknown error"}`);
  assert.equal(result.hasRoot, true, `${label} page was not initialized.`);
  assert.equal(result.readyState, "complete", `${label} page did not finish loading.`);
  if (exitCode !== null) {
    assert.equal(exitCode, 0, `${label} exited with ${exitCode}.\n${output}`);
  }
  process.stdout.write(`[${label}] ${JSON.stringify(result)}\n`);
}

try {
  const isolatedUnpackedDir = path.join(smokeRoot, "unpacked");
  await cp(unpackedDir, isolatedUnpackedDir, { recursive: true });
  await launchAndAssert(
    "unpacked-isolated",
    path.join(isolatedUnpackedDir, executable),
    smokeRoot,
  );

  const portable = (await readdir(path.join(root, "release"))).find((name) =>
    /Portable.+\.exe$/iu.test(name),
  );
  if (portable) {
    await launchAndAssert(
      "portable-isolated",
      path.join(root, "release", portable),
      smokeRoot,
    );
  } else {
    process.stdout.write("[portable-isolated] Portable executable not built; skipped.\n");
  }
} finally {
  await rm(smokeRoot, { recursive: true, force: true });
}
