import { z } from "zod";

import {
  assertSafeOutboundUrl,
  OutboundUrlError,
  parseOutboundBaseUrl,
} from "@/lib/provider-security";
import {
  DEEPSEEK_DEFAULT_MODEL,
  officialProviderHostname,
  providerDiagnosticFromText,
  sanitizeProviderDiagnostic,
  usesOfficialProviderHost,
} from "@/lib/provider-diagnostics";

const MAX_REQUEST_BYTES = 12 * 1024;
const MAX_RESPONSE_BYTES = 512 * 1024;
const TEST_TIMEOUT_MS = 12_000;

const requestSchema = z
  .object({
    provider: z.enum(["local", "deepseek", "openai", "compatible", "codex-bridge"]),
    baseUrl: z.string().trim().max(2_048).optional(),
    model: z.string().trim().max(160).optional(),
    probe: z.boolean().default(false),
  })
  .strict();

class ProviderTestError extends Error {
  readonly code: string;
  readonly details?: Record<string, string | number | boolean>;

  constructor(
    message: string,
    readonly status: number,
    options: {
      code?: string;
      details?: Record<string, string | number | boolean>;
    } = {},
  ) {
    super(message);
    this.name = "ProviderTestError";
    this.code = options.code ?? "PROVIDER_TEST_FAILED";
    this.details = options.details;
  }
}

function defaultBaseUrl(provider: z.infer<typeof requestSchema>["provider"]): string {
  switch (provider) {
    case "deepseek":
      return "https://api.deepseek.com";
    case "openai":
      return "https://api.openai.com/v1";
    case "codex-bridge":
      return "http://127.0.0.1:8765/v1";
    case "compatible":
      throw new ProviderTestError("兼容服务需要填写 Base URL。", 400);
    case "local":
      return "";
  }
}

function modelsEndpoint(base: URL): string {
  const url = new URL(base);
  const path = url.pathname.replace(/\/+$/, "");
  if (!path.endsWith("/models")) url.pathname = `${path}/models`.replace(/\/{2,}/g, "/");
  return url.toString();
}

function endpointUrl(base: URL, endpoint: "responses" | "chat/completions"): string {
  const url = new URL(base);
  const suffix = `/${endpoint}`;
  const path = url.pathname.replace(/\/+$/, "");
  if (!path.endsWith(suffix)) url.pathname = `${path}${suffix}`.replace(/\/{2,}/g, "/");
  return url.toString();
}

function providerModel(
  provider: z.infer<typeof requestSchema>["provider"],
  requested?: string,
): string {
  if (requested?.trim()) return requested.trim();
  if (provider === "deepseek") return DEEPSEEK_DEFAULT_MODEL;
  if (provider === "openai") return "gpt-5.6-terra";
  if (provider === "codex-bridge") return "codex-bridge";
  return "gpt-5.6-terra";
}

function normalizeBaseUrl(
  base: URL,
  provider: z.infer<typeof requestSchema>["provider"],
): URL {
  const url = new URL(base);
  const rootPath = url.pathname === "/" || url.pathname === "";
  if (
    rootPath &&
    ((provider === "openai" && url.hostname.toLowerCase() === "api.openai.com") ||
      provider === "codex-bridge")
  ) {
    url.pathname = "/v1";
  }
  return url;
}

async function readProbeResponse(
  response: Response,
  provider: z.infer<typeof requestSchema>["provider"],
  model: string,
): Promise<void> {
  const text = await response.text();
  if (!response.ok) {
    const diagnostic = providerDiagnosticFromText(text);
    const details = {
      provider,
      model,
      upstreamStatus: response.status,
      ...(diagnostic.providerCode ? { providerCode: diagnostic.providerCode } : {}),
      ...(diagnostic.providerMessage
        ? { providerMessage: diagnostic.providerMessage }
        : {}),
    };
    if (response.status === 401 || response.status === 403) {
      throw new ProviderTestError("生成探针认证失败，请检查 API Key。", 502, {
        code: "PROVIDER_AUTH_FAILED",
        details,
      });
    }
    if (response.status === 402) {
      throw new ProviderTestError("生成探针失败：账户余额不足。", 502, {
        code: "PROVIDER_BALANCE_INSUFFICIENT",
        details,
      });
    }
    if (response.status === 429) {
      throw new ProviderTestError("生成探针触发限流，请稍后再试。", 503, {
        code: "PROVIDER_RATE_LIMITED",
        details,
      });
    }
    throw new ProviderTestError(`生成探针失败（HTTP ${response.status}）。`, 502, {
      code:
        response.status === 400 || response.status === 404 || response.status === 422
          ? "PROVIDER_REQUEST_REJECTED"
          : "PROVIDER_HTTP_ERROR",
      details,
    });
  }
  if (text.length > MAX_RESPONSE_BYTES) {
    throw new ProviderTestError("生成探针响应过大。", 502, {
      code: "PROVIDER_RESPONSE_TOO_LARGE",
    });
  }
  let payload: unknown;
  try {
    payload = JSON.parse(text) as unknown;
  } catch {
    throw new ProviderTestError("生成探针响应不是有效 JSON。", 502, {
      code: "PROVIDER_RESPONSE_NOT_JSON",
    });
  }
  if (!payload || typeof payload !== "object") {
    throw new ProviderTestError("生成探针响应结构无效。", 502, {
      code: "PROVIDER_INVALID_RESPONSE",
    });
  }
  if (provider === "openai") {
    if (!("output" in payload) && !("output_text" in payload)) {
      throw new ProviderTestError("生成探针响应中缺少输出。", 502, {
        code: "PROVIDER_INVALID_RESPONSE",
      });
    }
    return;
  }
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || !choices.length) {
    throw new ProviderTestError("生成探针响应中缺少输出。", 502, {
      code: "PROVIDER_INVALID_RESPONSE",
    });
  }
  const first = choices[0];
  const message =
    first && typeof first === "object"
      ? (first as { message?: unknown }).message
      : undefined;
  const content =
    message && typeof message === "object"
      ? (message as { content?: unknown }).content
      : undefined;
  if (typeof content !== "string" || !content.trim()) {
    throw new ProviderTestError("生成探针响应中缺少文本输出。", 502, {
      code: "PROVIDER_EMPTY_CONTENT",
    });
  }
  try {
    const candidate = JSON.parse(content) as unknown;
    if (
      !candidate ||
      typeof candidate !== "object" ||
      (candidate as { ok?: unknown }).ok !== true
    ) {
      throw new Error("probe result did not acknowledge ok=true");
    }
  } catch {
    throw new ProviderTestError("生成探针未返回预期的结构化 JSON。", 502, {
      code: "PROVIDER_INVALID_PROBE_OUTPUT",
    });
  }
}

async function runGenerationProbe(
  request: Request,
  base: URL,
  provider: Exclude<z.infer<typeof requestSchema>["provider"], "local">,
  key: string | undefined,
  model: string,
): Promise<{ ok: true; model: string; latencyMs: number }> {
  const started = Date.now();
  const controller = new AbortController();
  const abort = () => controller.abort();
  request.signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => controller.abort(), TEST_TIMEOUT_MS);
  try {
    const openAi = provider === "openai";
    const response = await fetch(
      endpointUrl(base, openAi ? "responses" : "chat/completions"),
      {
        method: "POST",
        headers: {
          ...(key ? { authorization: `Bearer ${key}` } : {}),
          "content-type": "application/json",
        },
        body: JSON.stringify(
          openAi
            ? {
                model,
                store: false,
                input: "Return the JSON object {\"ok\":true} only.",
                text: {
                  format: {
                    type: "json_schema",
                    name: "connection_probe",
                    strict: true,
                    schema: {
                      type: "object",
                      additionalProperties: false,
                      properties: { ok: { type: "boolean", const: true } },
                      required: ["ok"],
                    },
                  },
                },
                max_output_tokens: 16,
              }
            : {
                model,
                ...(provider === "deepseek"
                  ? { thinking: { type: "disabled" as const } }
                  : {}),
                messages: [
                  {
                    role: "system",
                    content: "Return JSON only. The only valid output is {\"ok\":true}.",
                  },
                  { role: "user", content: "Run a minimal connection probe." },
                ],
                response_format: { type: "json_object" },
                max_tokens: 16,
                stream: false,
              },
        ),
        redirect: "manual",
        signal: controller.signal,
      },
    );
    if (response.status >= 300 && response.status < 400) {
      throw new ProviderTestError("服务不允许重定向，请填写最终 HTTPS API 地址。", 502, {
        code: "PROVIDER_REDIRECT_REJECTED",
      });
    }
    await readProbeResponse(response, provider, model);
    return { ok: true, model, latencyMs: Math.max(0, Date.now() - started) };
  } catch (error) {
    if (controller.signal.aborted && !request.signal.aborted) {
      throw new ProviderTestError("低成本生成探针超时。", 504, {
        code: "PROVIDER_TIMEOUT",
        details: { provider, model, timeoutMs: TEST_TIMEOUT_MS },
      });
    }
    if (error instanceof ProviderTestError) throw error;
    throw new ProviderTestError("低成本生成探针无法连接服务。", 502, {
      code: "PROVIDER_NETWORK_ERROR",
      details: {
        provider,
        model,
        reason:
          sanitizeProviderDiagnostic(
            error instanceof Error ? `${error.name}: ${error.message}` : "network error",
            180,
          ) ?? "network error",
      },
    });
  } finally {
    clearTimeout(timer);
    request.signal.removeEventListener("abort", abort);
  }
}

function apiKey(request: Request): string | undefined {
  const bearer = request.headers
    .get("authorization")
    ?.trim()
    .match(/^Bearer\s+(.+)$/i)?.[1]
    ?.trim();
  const value = request.headers.get("x-ai-api-key")?.trim() || bearer;
  if (value && value.length > 1_024) throw new ProviderTestError("API Key 长度无效。", 400);
  return value || undefined;
}

async function readModels(
  response: Response,
  provider: Exclude<z.infer<typeof requestSchema>["provider"], "local">,
  model: string,
): Promise<string[]> {
  const declared = Number(response.headers.get("content-length") || "0");
  if (declared > MAX_RESPONSE_BYTES)
    throw new ProviderTestError("模型列表响应过大。", 502);
  const text = await response.text();
  if (text.length > MAX_RESPONSE_BYTES)
    throw new ProviderTestError("模型列表响应过大。", 502);
  if (!response.ok) {
    const diagnostic = providerDiagnosticFromText(text);
    const details = {
      provider,
      model,
      upstreamStatus: response.status,
      ...(diagnostic.providerCode ? { providerCode: diagnostic.providerCode } : {}),
      ...(diagnostic.providerType ? { providerType: diagnostic.providerType } : {}),
      ...(diagnostic.providerMessage
        ? { providerMessage: diagnostic.providerMessage }
        : {}),
    };
    if (response.status === 401 || response.status === 403) {
      throw new ProviderTestError("模型列表认证失败，请检查 API Key。", 502, {
        code: "PROVIDER_AUTH_FAILED",
        details,
      });
    }
    if (response.status === 402) {
      throw new ProviderTestError("模型列表读取失败：账户余额不足。", 502, {
        code: "PROVIDER_BALANCE_INSUFFICIENT",
        details,
      });
    }
    if (response.status === 429) {
      throw new ProviderTestError("模型列表请求触发限流，请稍后再试。", 503, {
        code: "PROVIDER_RATE_LIMITED",
        details,
      });
    }
    throw new ProviderTestError(`模型列表读取失败（HTTP ${response.status}）。`, 502, {
      code:
        response.status === 400 || response.status === 404 || response.status === 422
          ? "PROVIDER_REQUEST_REJECTED"
          : "PROVIDER_HTTP_ERROR",
      details,
    });
  }
  let payload: unknown;
  try {
    payload = JSON.parse(text) as unknown;
  } catch {
    throw new ProviderTestError("服务返回的模型列表不是有效 JSON。", 502);
  }
  if (!payload || typeof payload !== "object") return [];
  const data = (payload as { data?: unknown }).data;
  if (!Array.isArray(data)) return [];
  return [
    ...new Set(
      data.flatMap((item) =>
        item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string"
          ? [(item as { id: string }).id.trim()]
          : [],
      ),
    ),
  ]
    .filter(Boolean)
    .slice(0, 200);
}

export async function POST(request: Request) {
  try {
    const declared = Number(request.headers.get("content-length") || "0");
    if (declared > MAX_REQUEST_BYTES)
      throw new ProviderTestError("请求体过大。", 413);
    const raw = await request.text();
    if (raw.length > MAX_REQUEST_BYTES)
      throw new ProviderTestError("请求体过大。", 413);
    let value: unknown;
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      throw new ProviderTestError("请求体必须是有效 JSON。", 400);
    }
    const parsed = requestSchema.safeParse(value);
    if (!parsed.success)
      throw new ProviderTestError("连接测试参数无效。", 400);
    const input = parsed.data;
    if (input.provider === "local") {
      return Response.json({
        ok: true,
        provider: "local",
        models: ["local-deterministic"],
        modelAvailable: true,
        latencyMs: 0,
        ...(input.probe
          ? {
              generationProbe: {
                performed: true,
                ok: true,
                model: "local-deterministic",
                latencyMs: 0,
              },
            }
          : {}),
      });
    }
    const key = apiKey(request);
    if (!key && input.provider !== "codex-bridge")
      throw new ProviderTestError("请先填写 API Key。", 400);
    let base: URL;
    try {
      base = normalizeBaseUrl(
        parseOutboundBaseUrl(input.baseUrl || defaultBaseUrl(input.provider), {
          allowLoopback: input.provider === "codex-bridge",
        }),
        input.provider,
      );
      await assertSafeOutboundUrl(base, {
        allowLoopback: input.provider === "codex-bridge",
        trustedHostname:
          input.provider === "deepseek" &&
          base.hostname.toLowerCase() === "api.deepseek.com"
            ? "api.deepseek.com"
            : input.provider === "openai" &&
                base.hostname.toLowerCase() === "api.openai.com"
              ? "api.openai.com"
              : undefined,
        signal: request.signal,
      });
      if (
        (input.provider === "deepseek" || input.provider === "openai") &&
        !usesOfficialProviderHost(input.provider, base)
      ) {
        throw new ProviderTestError(
          `${input.provider === "deepseek" ? "DeepSeek" : "OpenAI"} 只能测试官方 API 主机；自定义服务地址请切换为“兼容接口”。`,
          400,
          {
            code: "PROVIDER_HOST_MISMATCH",
            details: {
              provider: input.provider,
              expectedHost: officialProviderHostname(input.provider),
              actualHost: base.hostname.toLowerCase(),
            },
          },
        );
      }
    } catch (error) {
      if (error instanceof OutboundUrlError)
        throw new ProviderTestError("服务地址未通过公网安全校验。", 400);
      throw error;
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    request.signal.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(() => controller.abort(), TEST_TIMEOUT_MS);
    const started = Date.now();
    try {
      const response = await fetch(modelsEndpoint(base), {
        method: "GET",
        headers: key ? { authorization: `Bearer ${key}` } : {},
        redirect: "manual",
        signal: controller.signal,
      });
      if (response.status >= 300 && response.status < 400)
        throw new ProviderTestError("服务不允许重定向，请填写最终 HTTPS API 地址。", 502);
      const requestedModel = input.model?.trim();
      const model = providerModel(input.provider, requestedModel);
      const models = await readModels(response, input.provider, model);
      const generationProbe = input.probe
        ? await runGenerationProbe(
            request,
            base,
            input.provider,
            key,
            model,
          )
        : undefined;
      return Response.json({
        ok: true,
        provider: input.provider,
        providerHost: base.hostname.toLowerCase(),
        models,
        modelAvailable: !requestedModel || models.length === 0 || models.includes(requestedModel),
        latencyMs: Math.max(0, Date.now() - started),
        ...(generationProbe
          ? {
              generationProbe: {
                performed: true,
                ...generationProbe,
              },
            }
          : {}),
      });
    } catch (error) {
      if (controller.signal.aborted && !request.signal.aborted)
        throw new ProviderTestError("连接测试超时，请检查服务地址或网络。", 504);
      throw error;
    } finally {
      clearTimeout(timer);
      request.signal.removeEventListener("abort", abort);
    }
  } catch (error) {
    if (error instanceof ProviderTestError)
      return Response.json(
        {
          ok: false,
          error: error.message,
          code: error.code,
          ...(error.details ? { details: error.details } : {}),
        },
        { status: error.status },
      );
    const diagnostic = sanitizeProviderDiagnostic(
      error instanceof Error
        ? `${error.name}: ${error.message}${
            error.cause instanceof Error ? ` (${error.cause.message})` : ""
          }`
        : "未知网络错误",
      240,
    );
    return Response.json(
      {
        ok: false,
        error: `连接测试失败：${diagnostic ?? "未知网络错误"}`,
        code: "PROVIDER_TEST_FAILED",
      },
      { status: 500 },
    );
  }
}
