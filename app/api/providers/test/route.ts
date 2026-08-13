import { z } from "zod";

import {
  assertSafeOutboundUrl,
  OutboundUrlError,
  parseOutboundBaseUrl,
} from "@/lib/provider-security";

const MAX_REQUEST_BYTES = 12 * 1024;
const MAX_RESPONSE_BYTES = 512 * 1024;
const TEST_TIMEOUT_MS = 12_000;

const requestSchema = z
  .object({
    provider: z.enum(["local", "deepseek", "openai", "compatible", "codex-bridge"]),
    baseUrl: z.string().trim().max(2_048).optional(),
    model: z.string().trim().max(160).optional(),
  })
  .strict();

class ProviderTestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ProviderTestError";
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

async function readModels(response: Response): Promise<string[]> {
  const declared = Number(response.headers.get("content-length") || "0");
  if (declared > MAX_RESPONSE_BYTES)
    throw new ProviderTestError("模型列表响应过大。", 502);
  const text = await response.text();
  if (text.length > MAX_RESPONSE_BYTES)
    throw new ProviderTestError("模型列表响应过大。", 502);
  if (!response.ok) {
    throw new ProviderTestError(
      `连接失败（HTTP ${response.status}）。请检查密钥、服务地址或账户额度。`,
      502,
    );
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
      });
    }
    const key = apiKey(request);
    if (!key && input.provider !== "codex-bridge")
      throw new ProviderTestError("请先填写 API Key。", 400);
    let base: URL;
    try {
      base = parseOutboundBaseUrl(
        input.baseUrl || defaultBaseUrl(input.provider),
        { allowLoopback: input.provider === "codex-bridge" },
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
      const models = await readModels(response);
      const requestedModel = input.model?.trim();
      return Response.json({
        ok: true,
        provider: input.provider,
        models,
        modelAvailable: !requestedModel || models.length === 0 || models.includes(requestedModel),
        latencyMs: Math.max(0, Date.now() - started),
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
      return Response.json({ ok: false, error: error.message }, { status: error.status });
    const diagnostic =
      error instanceof Error
        ? `${error.name}: ${error.message}${
            error.cause instanceof Error ? ` (${error.cause.message})` : ""
          }`
        : "未知网络错误";
    return Response.json(
      { ok: false, error: `连接测试失败：${diagnostic}` },
      { status: 500 },
    );
  }
}
