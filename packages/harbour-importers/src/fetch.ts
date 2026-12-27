import { AsyncLocalStorage } from "node:async_hooks";

export type ImporterFetcher = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

const fetchStorage = new AsyncLocalStorage<ImporterFetcher>();

const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 30_000;

export const HARBOUR_USER_AGENT =
  "Mozilla/5.0 (compatible; SiliconHarbour/1.0; +https://siliconharbour.dev)";

export class PublicFetchError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "PublicFetchError";
    this.status = status;
  }
}

function isBlockedIpv4(a: number, b: number): boolean {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function parseIpv4Octets(
  host: string,
): [number, number, number, number] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  const c = Number(m[3]);
  const d = Number(m[4]);
  if (a > 255 || b > 255 || c > 255 || d > 255) return null;
  return [a, b, c, d];
}

function parseIpv6Side(part: string): number[] | null {
  if (!part) return [];
  const tokens = part.split(":");
  const out: number[] = [];
  for (const tok of tokens) {
    if (!/^[0-9a-f]{1,4}$/i.test(tok)) return null;
    out.push(Number.parseInt(tok, 16));
  }
  return out;
}

function hasControlChars(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function parseIpv6Groups(raw: string): number[] | null {
  const zoneIdx = raw.indexOf("%");
  const addr = zoneIdx >= 0 ? raw.slice(0, zoneIdx) : raw;
  if (!addr) return null;

  let working = addr;
  let trailingIpv4Groups: [number, number] | null = null;
  const lastColon = working.lastIndexOf(":");
  if (lastColon !== -1 && working.slice(lastColon + 1).includes(".")) {
    const octets = parseIpv4Octets(working.slice(lastColon + 1));
    if (!octets) return null;
    trailingIpv4Groups = [
      (octets[0] << 8) | octets[1],
      (octets[2] << 8) | octets[3],
    ];
    working = working.slice(0, lastColon);
    if (working === ":") working = "::";
  }

  const targetCount = trailingIpv4Groups ? 6 : 8;
  const doubleColonParts = working.split("::");
  if (doubleColonParts.length > 2) return null;

  let groups: number[];
  if (doubleColonParts.length === 2) {
    const left = parseIpv6Side(doubleColonParts[0]!);
    const right = parseIpv6Side(doubleColonParts[1]!);
    if (!left || !right) return null;
    const missing = targetCount - (left.length + right.length);
    if (missing < 1) return null;
    groups = [...left, ...Array.from({ length: missing }, () => 0), ...right];
  } else {
    const single = parseIpv6Side(doubleColonParts[0]!);
    if (!single || single.length !== targetCount) return null;
    groups = single;
  }

  if (trailingIpv4Groups) {
    groups.push(trailingIpv4Groups[0], trailingIpv4Groups[1]);
  }
  return groups.length === 8 ? groups : null;
}

function isBlockedHost(hostname: string): boolean {
  if (!hostname || /[/?#@\\\s]/.test(hostname) || hasControlChars(hostname))
    return true;
  const lower = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
  if (
    !lower ||
    lower === "localhost" ||
    lower.endsWith(".localhost") ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal")
  ) {
    return true;
  }
  // IPv4 literal private / loopback / link-local / CGNAT ranges
  const ipv4 = parseIpv4Octets(lower);
  if (ipv4) {
    return isBlockedIpv4(ipv4[0], ipv4[1]);
  }
  // IPv6 loopback, unspecified, ULA, link-local, NAT64, and IPv4-mapped (hex & dotted-quad)
  if (lower.includes(":")) {
    const g = parseIpv6Groups(lower);
    if (!g) return true;
    const [g0, g1, g2, g3, g4, g5, g6, g7] = g as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    if (
      g0 === 0 &&
      g1 === 0 &&
      g2 === 0 &&
      g3 === 0 &&
      g4 === 0 &&
      g5 === 0 &&
      g6 === 0 &&
      (g7 === 0 || g7 === 1)
    ) {
      return true;
    }
    if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
    if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if (
      g0 === 0x0064 &&
      g1 === 0xff9b &&
      g2 === 0 &&
      g3 === 0 &&
      g4 === 0 &&
      g5 === 0
    ) {
      return true; // 64:ff9b::/96 NAT64
    }
    if (
      g0 === 0 &&
      g1 === 0 &&
      g2 === 0 &&
      g3 === 0 &&
      ((g4 === 0 && g5 === 0xffff) ||
        (g4 === 0 && g5 === 0) ||
        (g4 === 0xffff && g5 === 0))
    ) {
      return isBlockedIpv4(g6 >> 8, g6 & 0xff);
    }
  }
  return false;
}

export function assertPublicUrl(raw: string | URL): URL {
  const url = raw instanceof URL ? new URL(raw.href) : new URL(raw);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new PublicFetchError(`Unsupported protocol: ${url.protocol}`);
  }
  if (url.username || url.password) {
    throw new PublicFetchError("Credentials in URL are not allowed");
  }
  if (isBlockedHost(url.hostname)) {
    throw new PublicFetchError(`Blocked non-public host: ${url.hostname}`);
  }
  return url;
}

/**
 * Run an async callback with a custom `fetch` implementation (for offline tests
 * or alternate egress routing) isolated to the current async execution context.
 */
export function withImporterFetch<T>(
  fetcher: ImporterFetcher,
  fn: () => Promise<T>,
): Promise<T> {
  return fetchStorage.run(fetcher, fn);
}

/**
 * Runtime-portable public HTTP fetch (works identically on workerd and Node).
 */
export async function publicFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const activeFetcher = fetchStorage.getStore() ?? globalThis.fetch;
  const req = new Request(input, init);
  let url = assertPublicUrl(req.url);
  let method = req.method;
  const headers = new Headers(req.headers);
  if (!headers.has("user-agent")) {
    headers.set("user-agent", "siliconharbour.dev/1.0");
  }

  let body: ArrayBuffer | undefined =
    method === "GET" || method === "HEAD" ? undefined : await req.arrayBuffer();

  const signal = req.signal
    ? AbortSignal.any([req.signal, AbortSignal.timeout(TIMEOUT_MS)])
    : AbortSignal.timeout(TIMEOUT_MS);

  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    const response = await activeFetcher(url.href, {
      method,
      headers,
      body,
      redirect: "manual",
      signal,
    });

    if (
      [301, 302, 303, 307, 308].includes(response.status) &&
      req.redirect !== "manual"
    ) {
      if (req.redirect === "error") {
        throw new PublicFetchError("Redirects are not allowed");
      }
      const location = response.headers.get("location");
      if (redirects === MAX_REDIRECTS || !location) {
        throw new PublicFetchError("Too many redirects");
      }
      const next = assertPublicUrl(new URL(location, url));
      if (next.origin !== url.origin) {
        headers.delete("authorization");
        headers.delete("cookie");
      }
      if (
        (response.status === 303 && method !== "HEAD") ||
        ([301, 302].includes(response.status) && method === "POST")
      ) {
        method = "GET";
        body = undefined;
        headers.delete("content-type");
        headers.delete("content-length");
      }
      url = next;
      continue;
    }

    return response;
  }

  throw new PublicFetchError("Too many redirects");
}
