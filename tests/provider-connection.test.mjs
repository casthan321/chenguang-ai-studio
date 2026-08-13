import assert from "node:assert/strict";
import test from "node:test";

import { POST } from "../app/api/providers/test/route.ts";

test("local provider connection test is deterministic and token free", async () => {
  const response = await POST(
    new Request("http://localhost/api/providers/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider: "local", model: "local-deterministic" }),
    }),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    provider: "local",
    models: ["local-deterministic"],
    modelAvailable: true,
    latencyMs: 0,
  });
});

test("remote connection test never follows redirects and reports model availability", async () => {
  const originalFetch = globalThis.fetch;
  let requestInit;
  globalThis.fetch = async (_url, init) => {
    requestInit = init;
    return Response.json({
      object: "list",
      data: [
        { id: "deepseek-v4-flash", object: "model" },
        { id: "deepseek-v4-pro", object: "model" },
      ],
    });
  };
  try {
    const response = await POST(
      new Request("http://localhost/api/providers/test", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-ai-api-key": "test-only",
        },
        body: JSON.stringify({
          provider: "deepseek",
          baseUrl: "https://93.184.216.34/v1",
          model: "deepseek-v4-flash",
        }),
      }),
    );
    const payload = await response.json();
    assert.equal(response.status, 200);
    assert.equal(requestInit.redirect, "manual");
    assert.equal(payload.modelAvailable, true);
    assert.deepEqual(payload.models, ["deepseek-v4-flash", "deepseek-v4-pro"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("remote connection test rejects missing credentials before network access", async () => {
  const response = await POST(
    new Request("http://localhost/api/providers/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider: "deepseek" }),
    }),
  );
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /API Key/);
});
