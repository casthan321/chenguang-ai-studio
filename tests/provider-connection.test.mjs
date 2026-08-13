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
          baseUrl: "https://api.deepseek.com/v1",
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

test("a branded provider cannot claim a custom compatible host", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    throw new Error("must not be called");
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
        }),
      }),
    );
    const payload = await response.json();
    assert.equal(response.status, 400);
    assert.equal(payload.code, "PROVIDER_HOST_MISMATCH");
    assert.equal(payload.details.expectedHost, "api.deepseek.com");
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("DeepSeek generation probe makes one bounded JSON completion after the model check", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).endsWith("/models")) {
      return Response.json({
        object: "list",
        data: [{ id: "deepseek-v4-flash", object: "model" }],
      });
    }
    return Response.json({
      choices: [
        {
          finish_reason: "stop",
          message: { role: "assistant", content: '{"ok":true}' },
        },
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
          baseUrl: "https://api.deepseek.com/v1",
          model: "deepseek-v4-flash",
          probe: true,
        }),
      }),
    );
    const payload = await response.json();
    assert.equal(response.status, 200);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, "https://api.deepseek.com/v1/models");
    assert.equal(calls[1].url, "https://api.deepseek.com/v1/chat/completions");
    const probeBody = JSON.parse(String(calls[1].init?.body || "{}"));
    assert.equal(probeBody.model, "deepseek-v4-flash");
    assert.deepEqual(probeBody.thinking, { type: "disabled" });
    assert.deepEqual(probeBody.response_format, { type: "json_object" });
    assert.equal(probeBody.max_tokens, 16);
    assert.deepEqual(payload.generationProbe, {
      performed: true,
      ok: true,
      model: "deepseek-v4-flash",
      latencyMs: payload.generationProbe.latencyMs,
    });
    assert.equal(typeof payload.generationProbe.latencyMs, "number");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("generation probe failure is non-2xx, diagnostic, and never leaks the key", async () => {
  const originalFetch = globalThis.fetch;
  const secret = "sk-redact-a";
  let calls = 0;
  globalThis.fetch = async (url) => {
    calls += 1;
    if (String(url).endsWith("/models")) {
      return Response.json({ data: [{ id: "deepseek-v4-flash" }] });
    }
    return new Response(
      JSON.stringify({
        error: {
          code: "invalid_request_error",
          type: "authentication_error",
          message: `Authentication failed for Bearer ${secret}`,
        },
      }),
      { status: 401, headers: { "content-type": "application/json" } },
    );
  };
  try {
    const response = await POST(
      new Request("http://localhost/api/providers/test", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-ai-api-key": secret,
        },
        body: JSON.stringify({
          provider: "deepseek",
          baseUrl: "https://api.deepseek.com/v1",
          probe: true,
        }),
      }),
    );
    const text = await response.text();
    const payload = JSON.parse(text);
    assert.equal(response.ok, false);
    assert.equal(response.status, 502);
    assert.equal(payload.ok, false);
    assert.equal(payload.code, "PROVIDER_AUTH_FAILED");
    assert.equal(payload.details.provider, "deepseek");
    assert.equal(payload.details.model, "deepseek-v4-flash");
    assert.doesNotMatch(text, new RegExp(secret));
    assert.match(payload.details.providerMessage, /已隐藏/);
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("model-list failures are classified and sanitized before a probe is attempted", async () => {
  const originalFetch = globalThis.fetch;
  const secret = "sk-redact-b";
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return new Response(
      JSON.stringify({
        error: {
          code: "insufficient_balance",
          message: `API key ${secret} has insufficient balance`,
        },
      }),
      { status: 402, headers: { "content-type": "application/json" } },
    );
  };
  try {
    const response = await POST(
      new Request("http://localhost/api/providers/test", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-ai-api-key": secret,
        },
        body: JSON.stringify({
          provider: "deepseek",
          baseUrl: "https://api.deepseek.com/v1",
          probe: true,
        }),
      }),
    );
    const text = await response.text();
    const payload = JSON.parse(text);
    assert.equal(response.status, 502);
    assert.equal(payload.code, "PROVIDER_BALANCE_INSUFFICIENT");
    assert.equal(payload.details.upstreamStatus, 402);
    assert.doesNotMatch(text, new RegExp(secret));
    assert.match(payload.details.providerMessage, /已隐藏/);
    assert.equal(calls, 1, "a failed model check must not spend tokens on a probe");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
