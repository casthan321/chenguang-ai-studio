import dns from "node:dns";
import { isIP } from "node:net";

export type OutboundUrlErrorCode =
  | "INVALID_URL"
  | "INVALID_PROTOCOL"
  | "URL_CREDENTIALS"
  | "LOCAL_HOSTNAME"
  | "NON_PUBLIC_ADDRESS"
  | "DNS_FAILED";

export class OutboundUrlError extends Error {
  constructor(
    readonly code: OutboundUrlErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "OutboundUrlError";
  }
}

export type HostnameResolver = (hostname: string) => Promise<readonly string[]>;

export interface OutboundUrlOptions {
  /** Only Codex Bridge should opt in, and only loopback addresses are exempted. */
  allowLoopback?: boolean;
  resolver?: HostnameResolver;
  signal?: AbortSignal;
  dnsTimeoutMs?: number;
  /**
   * Official provider hosts are fixed by application code. Hosted runtimes may
   * expose a resolver view that is different from the fetch network; callers
   * may skip the redundant DNS lookup only after an exact hostname match.
   */
  trustedHostname?: string;
}

const BLOCKED_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".home",
  ".lan",
  ".test",
  ".invalid",
  ".example",
  ".onion",
];

const BLOCKED_HOSTS = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
]);

function canonicalHostname(hostname: string): string {
  return hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
}

function ipv4ToNumber(address: string): number | undefined {
  const parts = address.split(".");
  if (parts.length !== 4) return undefined;
  const octets = parts.map(Number);
  if (octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return undefined;
  }
  return (
    ((octets[0] << 24) >>> 0) +
    (octets[1] << 16) +
    (octets[2] << 8) +
    octets[3]
  ) >>> 0;
}

function parseIpv6(address: string): number[] | undefined {
  let normalized = canonicalHostname(address);
  const zoneIndex = normalized.indexOf("%");
  if (zoneIndex >= 0) normalized = normalized.slice(0, zoneIndex);

  if (normalized.includes(".")) {
    const lastColon = normalized.lastIndexOf(":");
    const ipv4 = ipv4ToNumber(normalized.slice(lastColon + 1));
    if (lastColon < 0 || ipv4 === undefined) return undefined;
    normalized = `${normalized.slice(0, lastColon)}:${(ipv4 >>> 16).toString(16)}:${(
      ipv4 & 0xffff
    ).toString(16)}`;
  }

  const halves = normalized.split("::");
  if (halves.length > 2) return undefined;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - left.length - right.length;
  if ((halves.length === 1 && missing !== 0) || missing < 0) return undefined;
  const groups = [...left, ...Array(missing).fill("0"), ...right];
  if (groups.length !== 8 || groups.some((part) => !/^[0-9a-f]{1,4}$/i.test(part))) {
    return undefined;
  }

  return groups.map((part) => Number.parseInt(part, 16));
}

function inIpv4Cidr(address: number, network: number, prefix: number): boolean {
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (address & mask) >>> 0 === (network & mask) >>> 0;
}

function inIpv6Cidr(address: readonly number[], network: readonly number[], prefix: number): boolean {
  const fullGroups = Math.floor(prefix / 16);
  for (let index = 0; index < fullGroups; index += 1) {
    if (address[index] !== network[index]) return false;
  }
  const remainingBits = prefix % 16;
  if (remainingBits === 0) return true;
  const mask = (0xffff << (16 - remainingBits)) & 0xffff;
  return (address[fullGroups] & mask) === (network[fullGroups] & mask);
}

function blockedIpv4Number(address: number): boolean {
  return (
    inIpv4Cidr(address, 0x00000000, 8) ||
    inIpv4Cidr(address, 0x0a000000, 8) ||
    inIpv4Cidr(address, 0x64400000, 10) ||
    inIpv4Cidr(address, 0x7f000000, 8) ||
    inIpv4Cidr(address, 0xa9fe0000, 16) ||
    inIpv4Cidr(address, 0xac100000, 12) ||
    inIpv4Cidr(address, 0xc0000000, 24) ||
    inIpv4Cidr(address, 0xc0000200, 24) ||
    inIpv4Cidr(address, 0xc0a80000, 16) ||
    inIpv4Cidr(address, 0xc6120000, 15) ||
    inIpv4Cidr(address, 0xc6336400, 24) ||
    inIpv4Cidr(address, 0xcb007100, 24) ||
    inIpv4Cidr(address, 0xe0000000, 4) ||
    inIpv4Cidr(address, 0xf0000000, 4)
  );
}

function ipv6Network(address: string): readonly number[] {
  const value = parseIpv6(address);
  if (value === undefined) throw new Error(`Invalid built-in IPv6 network: ${address}`);
  return value;
}

const BLOCKED_IPV6_NETWORKS: ReadonlyArray<readonly [readonly number[], number]> = [
  [ipv6Network("::"), 128],
  [ipv6Network("::1"), 128],
  [ipv6Network("::"), 96],
  [ipv6Network("64:ff9b::"), 96],
  [ipv6Network("64:ff9b:1::"), 48],
  [ipv6Network("100::"), 64],
  [ipv6Network("2001::"), 32],
  [ipv6Network("2001:2::"), 48],
  [ipv6Network("2001:10::"), 28],
  [ipv6Network("2001:20::"), 28],
  [ipv6Network("2001:db8::"), 32],
  [ipv6Network("2002::"), 16],
  [ipv6Network("3fff::"), 20],
  [ipv6Network("5f00::"), 16],
  [ipv6Network("fc00::"), 7],
  [ipv6Network("fe80::"), 10],
  [ipv6Network("fec0::"), 10],
  [ipv6Network("ff00::"), 8],
];

function mappedIpv4(address: readonly number[]): number | undefined {
  if (
    address.length !== 8 ||
    address[0] !== 0 ||
    address[1] !== 0 ||
    address[2] !== 0 ||
    address[3] !== 0 ||
    address[4] !== 0 ||
    address[5] !== 0xffff
  ) {
    return undefined;
  }
  return ((address[6] << 16) + address[7]) >>> 0;
}

export function isLoopbackIpAddress(address: string): boolean {
  const normalized = canonicalHostname(address);
  if (isIP(normalized) === 4) {
    const value = ipv4ToNumber(normalized);
    return value !== undefined && inIpv4Cidr(value, 0x7f000000, 8);
  }
  if (isIP(normalized) === 6) {
    const value = parseIpv6(normalized);
    if (value === undefined) return false;
    if (value.slice(0, 7).every((group) => group === 0) && value[7] === 1) return true;
    const mapped = mappedIpv4(value);
    return mapped !== undefined && inIpv4Cidr(mapped, 0x7f000000, 8);
  }
  return false;
}

/** Returns true for non-global IPs that must never be used by remote providers. */
export function isBlockedIpAddress(address: string): boolean {
  const normalized = canonicalHostname(address);
  const family = isIP(normalized);
  if (family === 4) {
    const value = ipv4ToNumber(normalized);
    return value === undefined || blockedIpv4Number(value);
  }
  if (family === 6) {
    const value = parseIpv6(normalized);
    if (value === undefined) return true;
    const mapped = mappedIpv4(value);
    if (mapped !== undefined) return blockedIpv4Number(mapped);
    return BLOCKED_IPV6_NETWORKS.some(([network, prefix]) =>
      inIpv6Cidr(value, network, prefix),
    );
  }
  return true;
}

export function isBlockedHostname(hostname: string): boolean {
  const normalized = canonicalHostname(hostname);
  if (!normalized || BLOCKED_HOSTS.has(normalized)) return true;
  if (!normalized.includes(".")) return true;
  return BLOCKED_HOST_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

function isAllowedLoopback(hostname: string): boolean {
  const normalized = canonicalHostname(hostname);
  return normalized === "localhost" || isLoopbackIpAddress(normalized);
}

export function parseOutboundBaseUrl(raw: string, options: OutboundUrlOptions = {}): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new OutboundUrlError("INVALID_URL", "The provider URL is invalid.");
  }

  if (url.username || url.password || url.search || url.hash) {
    throw new OutboundUrlError(
      "URL_CREDENTIALS",
      "The provider URL cannot contain credentials, a query, or a fragment.",
    );
  }

  const hostname = canonicalHostname(url.hostname);
  const allowedLoopback = options.allowLoopback === true && isAllowedLoopback(hostname);
  if (url.protocol !== "https:" && !(allowedLoopback && url.protocol === "http:")) {
    throw new OutboundUrlError("INVALID_PROTOCOL", "The provider URL must use HTTPS.");
  }

  const family = isIP(hostname);
  if (family > 0 && isBlockedIpAddress(hostname) && !allowedLoopback) {
    throw new OutboundUrlError(
      "NON_PUBLIC_ADDRESS",
      "The provider URL resolves to a non-public address.",
    );
  }
  if (family === 0 && isBlockedHostname(hostname) && !allowedLoopback) {
    throw new OutboundUrlError("LOCAL_HOSTNAME", "The provider hostname is local or reserved.");
  }

  return url;
}

export const resolveHostname: HostnameResolver = async (hostname) => {
  const [ipv4, ipv6] = await Promise.all([
    dns.promises.resolve4(hostname).catch(() => [] as string[]),
    dns.promises.resolve6(hostname).catch(() => [] as string[]),
  ]);
  return [...ipv4, ...ipv6];
};

function withResolutionDeadline<T>(
  promise: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      signal?.removeEventListener("abort", onAbort);
      callback();
    };
    const onAbort = () =>
      finish(() => reject(new OutboundUrlError("DNS_FAILED", "DNS validation was cancelled.")));
    const timeout = setTimeout(
      () => finish(() => reject(new OutboundUrlError("DNS_FAILED", "DNS validation timed out."))),
      timeoutMs,
    );
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
    promise.then(
      (value) => finish(() => resolve(value)),
      () => finish(() => reject(new OutboundUrlError("DNS_FAILED", "DNS validation failed."))),
    );
  });
}

/**
 * Resolves hostnames before fetch and rejects the entire answer set if any A or
 * AAAA record is non-public. Fetch callers must also disable redirects.
 */
export async function assertSafeOutboundUrl(
  url: URL,
  options: OutboundUrlOptions = {},
): Promise<void> {
  const hostname = canonicalHostname(url.hostname);
  if (options.allowLoopback === true && isAllowedLoopback(hostname)) return;
  if (
    options.trustedHostname &&
    hostname === canonicalHostname(options.trustedHostname) &&
    url.protocol === "https:"
  )
    return;
  if (isIP(hostname) > 0) {
    if (isBlockedIpAddress(hostname)) {
      throw new OutboundUrlError(
        "NON_PUBLIC_ADDRESS",
        "The provider URL resolves to a non-public address.",
      );
    }
    return;
  }

  const addresses = await withResolutionDeadline(
    (options.resolver ?? resolveHostname)(hostname),
    options.dnsTimeoutMs ?? 5_000,
    options.signal,
  );
  if (addresses.length === 0) {
    throw new OutboundUrlError("DNS_FAILED", "The provider hostname could not be resolved.");
  }
  if (addresses.some(isBlockedIpAddress)) {
    throw new OutboundUrlError(
      "NON_PUBLIC_ADDRESS",
      "The provider hostname resolves to a non-public address.",
    );
  }
}
