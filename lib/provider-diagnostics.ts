export const DEEPSEEK_DEFAULT_MODEL = "deepseek-v4-flash";
export const DEEPSEEK_RECOMMENDED_MODELS = [
  DEEPSEEK_DEFAULT_MODEL,
  "deepseek-v4-pro",
] as const;

export type BrandedProvider = "deepseek" | "openai";

const OFFICIAL_PROVIDER_HOSTS: Record<BrandedProvider, string> = {
  deepseek: "api.deepseek.com",
  openai: "api.openai.com",
};

export function officialProviderHostname(provider: BrandedProvider): string {
  return OFFICIAL_PROVIDER_HOSTS[provider];
}

/** Branded provenance is valid only for the provider's official API host. */
export function usesOfficialProviderHost(
  provider: BrandedProvider,
  url: URL,
): boolean {
  return url.hostname.toLowerCase() === OFFICIAL_PROVIDER_HOSTS[provider];
}

export interface ProviderDiagnostic {
  providerCode?: string;
  providerType?: string;
  providerMessage?: string;
}

/** Keep upstream diagnostics useful without reflecting credentials or huge bodies. */
export function sanitizeProviderDiagnostic(
  value: unknown,
  maxLength = 360,
): string | undefined {
  if (typeof value !== "string") return undefined;
  let safe = [...value]
    .map((character) => {
      const code = character.codePointAt(0) ?? 0;
      return code < 32 || code === 127 ? " " : character;
    })
    .join("")
    .replace(/\s+/gu, " ")
    .trim();
  safe = safe
    .replace(/\bBearer\s+[^\s,;]+/giu, "[已隐藏]")
    .replace(/\bsk-[A-Za-z0-9_-]{6,}\b/gu, "[已隐藏]")
    .replace(
      /(api[_\s-]?key\s*[=:]\s*)[^\s,;"'}]+/giu,
      "$1[已隐藏]",
    );
  return safe ? safe.slice(0, maxLength) : undefined;
}

function safeIdentifier(value: unknown): string | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const normalized = String(value).trim();
  return /^[A-Za-z0-9._:-]{1,96}$/u.test(normalized)
    ? normalized
    : undefined;
}

/** Parse the OpenAI-compatible error envelope without ever exposing its raw body. */
export function providerDiagnosticFromText(text: string): ProviderDiagnostic {
  if (!text.trim()) return {};
  try {
    const payload = JSON.parse(text) as unknown;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return { providerMessage: sanitizeProviderDiagnostic(text) };
    }
    const root = payload as Record<string, unknown>;
    const error =
      root.error && typeof root.error === "object" && !Array.isArray(root.error)
        ? (root.error as Record<string, unknown>)
        : root;
    const message =
      sanitizeProviderDiagnostic(error.message) ??
      (typeof root.error === "string"
        ? sanitizeProviderDiagnostic(root.error)
        : undefined);
    return {
      ...(safeIdentifier(error.code) ? { providerCode: safeIdentifier(error.code) } : {}),
      ...(safeIdentifier(error.type) ? { providerType: safeIdentifier(error.type) } : {}),
      ...(message ? { providerMessage: message } : {}),
    };
  } catch {
    return { providerMessage: sanitizeProviderDiagnostic(text) };
  }
}
