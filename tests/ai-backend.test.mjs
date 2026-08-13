import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const nodeMajor = Number.parseInt(process.versions.node.split(".")[0], 10);

async function importTypeScriptModule(relativePath) {
  const url = new URL(relativePath, import.meta.url);
  const source = await readFile(url, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(output).toString("base64")}`);
}

test("provider address policy blocks SSRF targets and preserves Codex Bridge loopback", {
  skip: nodeMajor < 18 ? "requires the project's Node >=22 runtime" : false,
}, async () => {
  const security = await importTypeScriptModule("../lib/provider-security.ts");
  const blocked = [
    "https://localhost/v1",
    "https://127.0.0.1/v1",
    "https://127.42.9.8/v1",
    "https://10.0.0.1/v1",
    "https://172.16.4.2/v1",
    "https://192.168.1.1/v1",
    "https://169.254.169.254/latest/meta-data",
    "https://[::1]/v1",
    "https://[fc00::1]/v1",
    "https://[fe80::1]/v1",
    "https://[::192.168.1.1]/v1",
    "https://[::ffff:127.0.0.1]/v1",
    "https://metadata.google.internal/v1",
  ];

  for (const target of blocked) {
    assert.throws(() => security.parseOutboundBaseUrl(target), security.OutboundUrlError);
  }
  assert.equal(
    security.parseOutboundBaseUrl("https://api.example.net/v1").hostname,
    "api.example.net",
  );
  assert.equal(
    security.parseOutboundBaseUrl("http://localhost:8788/v1", {
      allowLoopback: true,
    }).hostname,
    "localhost",
  );
  assert.throws(
    () => security.parseOutboundBaseUrl("http://192.168.1.5/v1", { allowLoopback: true }),
    security.OutboundUrlError,
  );

  await assert.rejects(
    security.assertSafeOutboundUrl(new URL("https://model.example.net/v1"), {
      resolver: async () => ["93.184.216.34", "10.0.0.9"],
    }),
    security.OutboundUrlError,
  );
  await security.assertSafeOutboundUrl(new URL("https://model.example.net/v1"), {
    resolver: async () => ["93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946"],
  });
  await security.assertSafeOutboundUrl(new URL("https://api.deepseek.com/v1"), {
    trustedHostname: "api.deepseek.com",
    resolver: async () => ["10.0.0.9"],
  });
  await assert.rejects(
    security.assertSafeOutboundUrl(new URL("https://deepseek.attacker.example/v1"), {
      trustedHostname: "api.deepseek.com",
      resolver: async () => ["10.0.0.9"],
    }),
    security.OutboundUrlError,
  );
});

test("artifact registry validates requests, generated artifacts, and exports", {
  skip: nodeMajor < 18 ? "requires the project's Node >=22 runtime" : false,
}, async () => {
  const { ArtifactRegistry, ArtifactRegistryError } = await importTypeScriptModule(
    "../lib/artifacts.ts",
  );
  const stringValidator = {
    parse(value) {
      if (typeof value !== "string" || !value) throw new TypeError("string required");
      return value;
    },
  };
  const registry = new ArtifactRegistry().register({
    kind: "presentation",
    request: stringValidator,
    artifact: stringValidator,
    generate: (input) => input.toUpperCase(),
    export: () => ({
      fileName: "deck.pptx",
      mediaType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      bytes: new Uint8Array([1, 2, 3]),
    }),
  });

  assert.deepEqual(registry.kinds(), ["presentation"]);
  assert.equal(await registry.generate("presentation", "brief"), "BRIEF");
  assert.equal((await registry.export("presentation", "BRIEF")).fileName, "deck.pptx");
  assert.throws(() => registry.register({
    kind: "presentation",
    request: stringValidator,
    artifact: stringValidator,
    generate: (value) => value,
    export: () => ({ fileName: "x.pptx", mediaType: "application/octet-stream", bytes: new Uint8Array() }),
  }), ArtifactRegistryError);
});

test("AI route defaults DeepSeek to the UI model and rejects manual redirects", async () => {
  const route = await readFile(new URL("../app/api/generate/route.ts", import.meta.url), "utf8");
  assert.match(route, /DEEPSEEK_DEFAULT_MODEL/);
  assert.match(route, /thinking:\s*\{\s*type:\s*"disabled"/);
  assert.match(route, /PROVIDER_API_KEY_MISSING/);
  assert.match(route, /PROVIDER_BALANCE_INSUFFICIENT/);
  assert.match(route, /PROVIDER_HOST_MISMATCH/);
  assert.match(route, /x-deck-provider-host/);
  assert.match(route, /redirect:\s*"manual"/);
  assert.match(route, /response\.status >= 300 && response\.status < 400/);
  assert.match(route, /assertSafeOutboundUrl/);
});
