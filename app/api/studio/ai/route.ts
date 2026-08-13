import { ZodError } from "zod";
import {
  compileDirectorPrompt,
  createLocalStudioProposal,
  normalizeStudioProposal,
  openAiReasoningForRequest,
  StudioProposalNormalizationError,
  studioProposalTargetIds,
  studioAiRequestSchema,
  studioProposalJsonSchema,
  type StudioAiRequest,
  type StudioProposal,
  type StudioProvider,
} from "@/lib/ai-director";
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
  type ProviderDiagnostic,
} from "@/lib/provider-diagnostics";

const MAX_REQUEST_BYTES = 128 * 1024;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 45_000;

type StudioErrorDetails = Record<string, string | number | boolean>;

class StudioRouteError extends Error {
  readonly code: string;
  readonly details?: StudioErrorDetails;
  readonly retryable: boolean;

  constructor(
    message: string,
    readonly status: number,
    options: {
      code?: string;
      details?: StudioErrorDetails;
      retryable?: boolean;
    } = {},
  ) {
    super(message);
    this.name = "StudioRouteError";
    this.code = options.code ?? "STUDIO_AI_FAILED";
    this.details = options.details;
    this.retryable = options.retryable ?? false;
  }
}

type ProviderSettings = StudioAiRequest["providerConfig"];

interface StudioProviderContext {
  provider: Exclude<StudioProvider, "local">;
  model: string;
}

function requestError(error: ZodError): string {
  const issue = error.issues[0];
  const path = issue?.path.length ? issue.path.join(".") : "request";
  return `请求参数不正确：${path} ${issue?.message ?? "格式无效"}`;
}

function headerValue(request: Request, name: string): string | undefined {
  return request.headers.get(name)?.trim() || undefined;
}

function readApiKey(request: Request, bodyKey?: string): string | undefined {
  const bearer = request.headers
    .get("authorization")
    ?.trim()
    .match(/^Bearer\s+(.+)$/i)?.[1]
    ?.trim();
  const apiKey =
    headerValue(request, "x-ai-api-key") ??
    headerValue(request, "x-provider-api-key") ??
    headerValue(request, "x-api-key") ??
    bearer ??
    bodyKey?.trim();
  if (apiKey && apiKey.length > 1_024) {
    throw new StudioRouteError("API 密钥长度不正确。", 400);
  }
  return apiKey || undefined;
}

function defaultBaseUrl(provider: StudioProvider): string {
  switch (provider) {
    case "deepseek":
      return "https://api.deepseek.com";
    case "openai":
      return "https://api.openai.com/v1";
    case "codex-bridge":
      return "http://127.0.0.1:8765/v1";
    case "compatible":
      throw new StudioRouteError("兼容服务需要提供 baseUrl。", 400);
    case "local":
      throw new StudioRouteError("本地模式不需要服务地址。", 400);
  }
}

function validatedBaseUrl(raw: string, provider: StudioProvider): URL {
  try {
    const url = parseOutboundBaseUrl(raw, { allowLoopback: provider === "codex-bridge" });
    const rootPath = url.pathname === "/" || url.pathname === "";
    if (
      rootPath &&
      ((provider === "openai" && url.hostname.toLowerCase() === "api.openai.com") ||
        provider === "codex-bridge")
    ) {
      url.pathname = "/v1";
    }
    return url;
  } catch (error) {
    if (!(error instanceof OutboundUrlError)) throw error;
    throw new StudioRouteError(
      provider === "codex-bridge"
        ? "Codex Bridge 仅允许 HTTPS 公网地址或 HTTP localhost。"
        : "AI 服务地址必须是安全的 HTTPS 公网地址，且不能包含凭据、查询或片段。",
      400,
    );
  }
}

function endpointUrl(baseUrl: URL, endpoint: "responses" | "chat/completions"): string {
  const url = new URL(baseUrl);
  const suffix = `/${endpoint}`;
  const path = url.pathname.replace(/\/+$/, "");
  if (!path.endsWith(suffix)) url.pathname = `${path}${suffix}`.replace(/\/{2,}/g, "/");
  return url.toString();
}

function upstreamStudioError(
  upstreamStatus: number,
  context: StudioProviderContext,
  diagnostic: ProviderDiagnostic,
): StudioRouteError {
  const providerName = context.provider === "deepseek" ? "DeepSeek" : "AI 服务";
  const details: StudioErrorDetails = {
    provider: context.provider,
    model: context.model,
    upstreamStatus,
    ...(diagnostic.providerCode ? { providerCode: diagnostic.providerCode } : {}),
    ...(diagnostic.providerType ? { providerType: diagnostic.providerType } : {}),
    ...(diagnostic.providerMessage
      ? { providerMessage: diagnostic.providerMessage }
      : {}),
  };
  if (upstreamStatus === 401 || upstreamStatus === 403) {
    return new StudioRouteError(`${providerName} 拒绝了 API 密钥，请重新检查密钥。`, 502, {
      code: "PROVIDER_AUTH_FAILED",
      details,
    });
  }
  if (upstreamStatus === 402) {
    return new StudioRouteError(`${providerName} 账户余额不足，请充值后重试。`, 502, {
      code: "PROVIDER_BALANCE_INSUFFICIENT",
      details,
    });
  }
  if (upstreamStatus === 429) {
    return new StudioRouteError(`${providerName} 当前请求过多，请稍后重试。`, 503, {
      code: "PROVIDER_RATE_LIMITED",
      details,
    });
  }
  if (upstreamStatus === 400 || upstreamStatus === 404 || upstreamStatus === 422) {
    return new StudioRouteError(`${providerName} 拒绝了编辑参数，请检查模型名称。`, 502, {
      code: "PROVIDER_REQUEST_REJECTED",
      details,
    });
  }
  return new StudioRouteError(`${providerName} 调用失败（HTTP ${upstreamStatus}）。`, 502, {
    code: upstreamStatus >= 500 ? "PROVIDER_UNAVAILABLE" : "PROVIDER_HTTP_ERROR",
    details,
  });
}

async function fetchWithDeadline(
  request: Request,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  context: StudioProviderContext,
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const abort = () => controller.abort();
  request.signal.addEventListener("abort", abort, { once: true });
  try {
    const response = await fetch(url, {
      ...init,
      redirect: "manual",
      signal: controller.signal,
    });
    if (response.status >= 300 && response.status < 400)
      throw new StudioRouteError("AI 服务不允许重定向，请使用最终 HTTPS API 地址。", 502, {
        code: "PROVIDER_REDIRECT_REJECTED",
        details: {
          provider: context.provider,
          model: context.model,
          upstreamStatus: response.status,
        },
      });
    return response;
  } catch (error) {
    if (timedOut) {
      throw new StudioRouteError(`AI 服务在 ${Math.ceil(timeoutMs / 1_000)} 秒内未响应。`, 504, {
        code: "PROVIDER_TIMEOUT",
        details: {
          provider: context.provider,
          model: context.model,
          timeoutMs,
        },
      });
    }
    if (request.signal.aborted)
      throw new StudioRouteError("请求已取消。", 499, { code: "REQUEST_CANCELLED" });
    if (error instanceof StudioRouteError) throw error;
    throw new StudioRouteError("无法连接 AI 服务，请检查网络或服务地址。", 502, {
      code: "PROVIDER_NETWORK_ERROR",
      details: {
        provider: context.provider,
        model: context.model,
        reason:
          sanitizeProviderDiagnostic(
            error instanceof Error ? `${error.name}: ${error.message}` : "network error",
            180,
          ) ?? "network error",
      },
    });
  } finally {
    clearTimeout(timeout);
    request.signal.removeEventListener("abort", abort);
  }
}

async function readProviderJson(
  response: Response,
  context: StudioProviderContext,
): Promise<unknown> {
  const declaredLength = Number(response.headers.get("content-length") ?? "0");
  if (declaredLength > MAX_RESPONSE_BYTES) {
    throw new StudioRouteError("AI 返回内容过大，无法安全处理。", 502);
  }
  const text = await response.text();
  if (text.length > MAX_RESPONSE_BYTES) {
    throw new StudioRouteError("AI 返回内容过大，无法安全处理。", 502);
  }
  if (!response.ok) {
    throw upstreamStudioError(
      response.status,
      context,
      providerDiagnosticFromText(text),
    );
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new StudioRouteError("AI 服务返回的响应不是有效 JSON。", 502, {
      code: "PROVIDER_RESPONSE_NOT_JSON",
      details: { provider: context.provider, model: context.model },
      retryable: context.provider === "deepseek",
    });
  }
}

function stripJsonFence(text: string): string {
  const match = text.trim().match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match?.[1]?.trim() ?? text.trim();
}

function parseJsonText(text: string): unknown {
  if (!text.trim())
    throw new StudioRouteError("AI 没有返回可用提案。", 502, {
      code: "PROVIDER_EMPTY_CONTENT",
      retryable: true,
    });
  const stripped = stripJsonFence(text);
  try {
    return JSON.parse(stripped) as unknown;
  } catch {
    const start = stripped.indexOf("{");
    const end = stripped.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(stripped.slice(start, end + 1)) as unknown;
      } catch {
        // Fall through to an explicit retryable output error.
      }
    }
    throw new StudioRouteError("AI 返回的提案不是有效 JSON。", 502, {
      code: "PROVIDER_INVALID_JSON",
      retryable: true,
    });
  }
}

function proposalCandidate(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  if ("proposal" in value) return (value as { proposal: unknown }).proposal;
  for (const alias of ["studioProposal", "studio_proposal", "result", "data"] as const) {
    if (alias in value) {
      const candidate = (value as Record<string, unknown>)[alias];
      if (
        candidate &&
        typeof candidate === "object" &&
        ["operations", "edits", "actions", "changes", "proposal"].some(
          (key) => key in candidate,
        )
      )
        return proposalCandidate(candidate);
    }
  }
  return value;
}

function responseProposal(payload: unknown): unknown {
  if (!payload || typeof payload !== "object") {
    throw new StudioRouteError("AI 服务响应结构无效。", 502);
  }
  const direct = (payload as { output_text?: unknown }).output_text;
  if (typeof direct === "string") return proposalCandidate(parseJsonText(direct));

  const output = (payload as { output?: unknown }).output;
  if (!Array.isArray(output)) return proposalCandidate(payload);
  const text = output
    .flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const content = (item as { content?: unknown }).content;
      if (!Array.isArray(content)) return [];
      return content.flatMap((part) =>
        part &&
        typeof part === "object" &&
        (part as { type?: unknown }).type === "output_text" &&
        typeof (part as { text?: unknown }).text === "string"
          ? [(part as { text: string }).text]
          : [],
      );
    })
    .join("");
  return proposalCandidate(parseJsonText(text));
}

function chatProposal(payload: unknown, context: StudioProviderContext): unknown {
  if (!payload || typeof payload !== "object") {
    throw new StudioRouteError("AI 服务响应结构无效。", 502, {
      code: "PROVIDER_INVALID_RESPONSE",
      details: { provider: context.provider, model: context.model },
      retryable: context.provider === "deepseek",
    });
  }
  if ("proposal" in payload || "operations" in payload) return proposalCandidate(payload);
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || !choices[0] || typeof choices[0] !== "object") {
    throw new StudioRouteError("AI 服务响应中缺少提案内容。", 502, {
      code: "PROVIDER_MISSING_CHOICE",
      details: { provider: context.provider, model: context.model },
      retryable: context.provider === "deepseek",
    });
  }
  const finishReason = (choices[0] as { finish_reason?: unknown }).finish_reason;
  if (finishReason === "length") {
    throw new StudioRouteError("AI 输出达到长度限制，编辑提案未完整生成。", 502, {
      code: "PROVIDER_OUTPUT_TRUNCATED",
      details: { provider: context.provider, model: context.model },
      retryable: context.provider === "deepseek",
    });
  }
  if (finishReason === "content_filter") {
    throw new StudioRouteError("AI 服务因内容安全策略停止了本次编辑。", 502, {
      code: "PROVIDER_CONTENT_FILTERED",
      details: { provider: context.provider, model: context.model },
    });
  }
  const message = (choices[0] as { message?: unknown }).message;
  const content =
    message && typeof message === "object"
      ? (message as { content?: unknown }).content
      : undefined;
  if (typeof content === "string") return proposalCandidate(parseJsonText(content));
  if (Array.isArray(content)) {
    const text = content
      .map((part) =>
        part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string"
          ? (part as { text: string }).text
          : "",
      )
      .join("");
    return proposalCandidate(parseJsonText(text));
  }
  throw new StudioRouteError("AI 服务响应中缺少文本提案。", 502, {
    code: "PROVIDER_EMPTY_CONTENT",
    details: { provider: context.provider, model: context.model },
    retryable: context.provider === "deepseek",
  });
}

function validateProposal(value: unknown, input: StudioAiRequest): StudioProposal {
  let proposal: StudioProposal;
  try {
    proposal = normalizeStudioProposal(value, {
      expectedScope: input.scope,
      expectedIntent: input.intent,
      allowedTargetIds: studioProposalTargetIds(input),
    });
  } catch (error) {
    const reason =
      sanitizeProviderDiagnostic(
        error instanceof Error ? error.message : "schema mismatch",
        180,
      ) ?? "schema mismatch";
    if (error instanceof StudioProposalNormalizationError) {
      if (error.code === "EMPTY") {
        throw new StudioRouteError(
          "AI 没有返回任何可执行修改。请缩小到单页或单个元素，并明确说明要改成什么后重新发送。",
          502,
          {
            code: "PROVIDER_PROPOSAL_EMPTY",
            details: { reason },
            retryable: true,
          },
        );
      }
      if (error.code === "TARGET") {
        throw new StudioRouteError(
          "AI 尝试修改当前选择之外的内容，本次已安全阻止。请重新选中目标后再发送。",
          502,
          {
            code: "PROVIDER_TARGET_MISMATCH",
            details: { reason },
            retryable: true,
          },
        );
      }
      if (error.code === "SCOPE" || error.code === "INTENT") {
        throw new StudioRouteError(
          "AI 提案改变了请求的编辑范围或任务类型，本次已安全阻止。请保持当前选择并重新发送。",
          502,
          {
            code: "PROVIDER_SCOPE_MISMATCH",
            details: { reason },
            retryable: true,
          },
        );
      }
    }
    throw new StudioRouteError(
      "AI 提案仍缺少可执行字段。请把指令写成“将当前内容改为……”，或缩小到单页/单个元素后重新发送。",
      502,
      {
        code: "PROVIDER_SCHEMA_MISMATCH",
        details: { reason },
        retryable: true,
      },
    );
  }
  return proposal;
}

async function providerProposal(
  request: Request,
  input: StudioAiRequest,
  provider: Exclude<StudioProvider, "local">,
  apiKey: string,
  settings: ProviderSettings,
  baseUrl: URL,
  onAttempt?: (attempt: number) => void,
): Promise<StudioProposal> {
  const prompt = compileDirectorPrompt(input);
  const timeoutMs = settings.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (provider === "openai") {
    onAttempt?.(1);
    const context: StudioProviderContext = {
      provider,
      model: settings.model ?? "gpt-5.6-terra",
    };
    const reasoning = openAiReasoningForRequest(settings);
    const response = await fetchWithDeadline(
      request,
      endpointUrl(baseUrl, "responses"),
      {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({
          model: context.model,
          store: false,
          input: [
            { role: "system", content: prompt.system },
            { role: "user", content: `${prompt.task}\n${prompt.context}` },
          ],
          text: {
            format: {
              type: "json_schema",
              name: "studio_operation_proposal",
              strict: true,
              schema: studioProposalJsonSchema,
            },
          },
          ...(reasoning ? { reasoning } : {}),
          max_output_tokens: 10_000,
        }),
      },
      timeoutMs,
      context,
    );
    return validateProposal(
      responseProposal(await readProviderJson(response, context)),
      input,
    );
  }

  const defaultModel =
    provider === "deepseek"
      ? DEEPSEEK_DEFAULT_MODEL
      : provider === "codex-bridge"
        ? "codex-bridge"
        : "gpt-5.6-terra";
  const context: StudioProviderContext = {
    provider,
    model: settings.model ?? defaultModel,
  };
  // A malformed paid response is surfaced as retryable; only the user may
  // authorize another provider call.
  onAttempt?.(1);
  try {
    const response = await fetchWithDeadline(
      request,
      endpointUrl(baseUrl, "chat/completions"),
      {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({
          model: context.model,
          ...(provider === "deepseek"
            ? { thinking: { type: "disabled" as const } }
            : {}),
          messages: [
            { role: "system", content: prompt.system },
            { role: "user", content: `${prompt.task}\n${prompt.context}` },
          ],
          response_format: { type: "json_object" },
          max_tokens: 10_000,
          stream: false,
        }),
      },
      timeoutMs,
      context,
    );
    return validateProposal(
      chatProposal(await readProviderJson(response, context), context),
      input,
    );
  } catch (error) {
    if (error instanceof StudioRouteError) {
      throw new StudioRouteError(error.message, error.status, {
        code: error.code,
        retryable: error.retryable,
        details: {
          provider: context.provider,
          model: context.model,
          attempts: 1,
          ...(error.details ?? {}),
        },
      });
    }
    throw error;
  }
}

function response(
  proposal: StudioProposal,
  provider: StudioProvider,
  model: string,
  attempts = 1,
  providerHost?: string,
): Response {
  return Response.json(
    { proposal, provider },
    {
      headers: {
        "cache-control": "no-store",
        "x-studio-provider": provider,
        "x-studio-model": model,
        "x-studio-provenance": provider === "local" ? "deterministic-local" : "remote-ai",
        ...(providerHost ? { "x-studio-provider-host": providerHost } : {}),
        "x-studio-provider-attempts": String(attempts),
      },
    },
  );
}

export async function POST(request: Request) {
  try {
    const declaredLength = Number(request.headers.get("content-length") ?? "0");
    if (declaredLength > MAX_REQUEST_BYTES) {
      throw new StudioRouteError("请求体过大。", 413);
    }
    const raw = await request.text();
    if (raw.length > MAX_REQUEST_BYTES) throw new StudioRouteError("请求体过大。", 413);

    let body: unknown;
    try {
      body = JSON.parse(raw) as unknown;
    } catch {
      throw new StudioRouteError("请求体必须是有效 JSON。", 400);
    }
    const parsed = studioAiRequestSchema.safeParse(body);
    if (!parsed.success) throw new StudioRouteError(requestError(parsed.error), 400);
    const input = parsed.data;
    if (input.provider === "local")
      return response(
        createLocalStudioProposal(input),
        "local",
        "local-deterministic",
      );

    const settings: ProviderSettings = {
      ...input.providerConfig,
      baseUrl: headerValue(request, "x-ai-base-url") ?? input.providerConfig.baseUrl,
      model: headerValue(request, "x-ai-model") ?? input.providerConfig.model,
    };
    const apiKey = readApiKey(request, settings.apiKey);
    if (!apiKey) {
      throw new StudioRouteError(
        "所选 AI 提供商缺少 API Key，请在设置中填写后重试。",
        400,
        {
          code: "PROVIDER_API_KEY_MISSING",
          details: {
            provider: input.provider,
            model:
              settings.model ??
              (input.provider === "deepseek"
                ? DEEPSEEK_DEFAULT_MODEL
                : input.provider === "openai"
                  ? "gpt-5.6-terra"
                  : input.provider === "codex-bridge"
                    ? "codex-bridge"
                    : "unspecified"),
          },
        },
      );
    }

    const baseUrl = validatedBaseUrl(
      settings.baseUrl ?? defaultBaseUrl(input.provider),
      input.provider,
    );
    if (
      (input.provider === "deepseek" || input.provider === "openai") &&
      !usesOfficialProviderHost(input.provider, baseUrl)
    ) {
      throw new StudioRouteError(
        `${input.provider === "deepseek" ? "DeepSeek" : "OpenAI"} 只能使用官方 API 主机；自定义服务地址请切换为“兼容接口”。`,
        400,
        {
          code: "PROVIDER_HOST_MISMATCH",
          details: {
            provider: input.provider,
            expectedHost: officialProviderHostname(input.provider),
            actualHost: baseUrl.hostname.toLowerCase(),
          },
        },
      );
    }
    try {
      await assertSafeOutboundUrl(baseUrl, {
        allowLoopback: input.provider === "codex-bridge",
        trustedHostname:
          input.provider === "deepseek" &&
          baseUrl.hostname.toLowerCase() === "api.deepseek.com"
            ? "api.deepseek.com"
            : input.provider === "openai" &&
                baseUrl.hostname.toLowerCase() === "api.openai.com"
              ? "api.openai.com"
              : undefined,
        signal: request.signal,
      });
    } catch (error) {
      if (error instanceof OutboundUrlError) {
        throw new StudioRouteError("AI 服务地址未通过公网安全校验。", 400);
      }
      throw error;
    }

    const resolvedModel =
      settings.model ??
      (input.provider === "deepseek"
        ? DEEPSEEK_DEFAULT_MODEL
        : input.provider === "openai"
          ? "gpt-5.6-terra"
          : input.provider === "codex-bridge"
            ? "codex-bridge"
            : "gpt-5.6-terra");
    let attempts = 0;
    const proposal = await providerProposal(
      request,
      input,
      input.provider,
      apiKey,
      settings,
      baseUrl,
      (attempt) => {
        attempts = attempt;
      },
    );
    return response(
      proposal,
      input.provider,
      resolvedModel,
      attempts || 1,
      baseUrl.hostname.toLowerCase(),
    );
  } catch (error) {
    if (error instanceof StudioRouteError) {
      return Response.json(
        {
          error: error.message,
          code: error.code,
          retryable: error.retryable,
          ...(error.details ? { details: error.details } : {}),
        },
        { status: error.status },
      );
    }
    return Response.json({ error: "生成 AI 编辑提案时发生错误，请稍后重试。" }, { status: 500 });
  }
}
