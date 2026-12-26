const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function isBlockedIpv4(a: number, b: number, c: number, d: number): boolean {
  if (a === 0) return true; // 0.0.0.0/8 unspecified
  if (a === 10) return true; // 10.0.0.0/8 private
  if (a === 51 && b === 222 && c === 138 && d === 167) return true; // bowring public IPv4
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT / Tailscale
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 168) return true; // 192.168.1.1/16 private
  if (a >= 224) return true; // multicast / reserved / broadcast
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

/**
 * Parses an IPv6 literal (with or without `::` compression, trailing dotted-quad
 * IPv4, or `%zone` suffix) into 8 16-bit groups. Returns `null` if malformed.
 */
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
    // Handle `::127.0.0.1` where slicing leaves `:`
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

function isBlockedIpv6Groups(g: number[]): boolean {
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
  // Unspecified `::`
  if (
    g0 === 0 &&
    g1 === 0 &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0 &&
    g5 === 0 &&
    g6 === 0 &&
    g7 === 0
  ) {
    return true;
  }
  // Loopback `::1`
  if (
    g0 === 0 &&
    g1 === 0 &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0 &&
    g5 === 0 &&
    g6 === 0 &&
    g7 === 1
  ) {
    return true;
  }
  // ULA `fc00::/7`
  if ((g0 & 0xfe00) === 0xfc00) return true;
  // Link-local `fe80::/10`
  if ((g0 & 0xffc0) === 0xfe80) return true;
  // bowring public IPv6 `2607:5300:205:200::c7e2`
  if (
    g0 === 0x2607 &&
    g1 === 0x5300 &&
    g2 === 0x0205 &&
    g3 === 0x0200 &&
    g4 === 0 &&
    g5 === 0 &&
    g6 === 0 &&
    g7 === 0xc7e2
  ) {
    return true;
  }
  // NAT64 well-known prefix `64:ff9b::/96`
  if (
    g0 === 0x0064 &&
    g1 === 0xff9b &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0 &&
    g5 === 0
  ) {
    return true;
  }
  // IPv4-mapped IPv6 `::ffff:0:0/96` (both dotted-quad and WHATWG hex-normalized)
  if (
    g0 === 0 &&
    g1 === 0 &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0 &&
    g5 === 0xffff
  ) {
    return isBlockedIpv4(g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff);
  }
  // Deprecated IPv4-compatible `::a.b.c.d`
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return isBlockedIpv4(g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff);
  }
  // IPv4-translated `::ffff:0:0:0/96`
  if (
    g0 === 0 &&
    g1 === 0 &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0xffff &&
    g5 === 0
  ) {
    return isBlockedIpv4(g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff);
  }
  return false;
}

/**
 * Returns `true` if `hostname` is an invalid, local, private, link-local,
 * CGNAT/Tailscale, loopback, ULA, NAT64, or IPv4-mapped private IPv6 host.
 */
export function isBlockedIpOrHost(hostname: string): boolean {
  if (!hostname) return true;
  if (/[/?#@\\\s]/.test(hostname) || hasControlChars(hostname)) return true;

  const unwrapped = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!unwrapped) return true;

  const normalized = unwrapped.replace(/\.+$/, "");
  if (!normalized) return true;

  if (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized.endsWith(".local") ||
    normalized.endsWith(".internal") ||
    normalized === "s3.harrhy.xyz" ||
    normalized.endsWith(".s3.harrhy.xyz")
  ) {
    return true;
  }

  const ipv4 = parseIpv4Octets(normalized);
  if (ipv4) {
    return isBlockedIpv4(ipv4[0], ipv4[1], ipv4[2], ipv4[3]);
  }

  if (normalized.includes(":")) {
    const groups = parseIpv6Groups(normalized);
    if (!groups) return true;
    return isBlockedIpv6Groups(groups);
  }

  return false;
}

export interface AssertSafePublicUrlOptions {
  allowHttpLocalhost?: boolean;
}

function isDevLocalhostName(hostname: string): boolean {
  const unwrapped = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
  return (
    unwrapped === "localhost" ||
    unwrapped.endsWith(".localhost") ||
    unwrapped === "127.0.0.1" ||
    unwrapped === "::1"
  );
}

/**
 * Validates that a URL targets a safe public HTTPS origin (or localhost over
 * HTTP/HTTPS when `allowHttpLocalhost` is explicitly enabled for dev).
 */
export function assertSafePublicUrl(
  rawUrl: string | URL,
  opts?: AssertSafePublicUrlOptions,
): URL {
  const url = rawUrl instanceof URL ? new URL(rawUrl.href) : new URL(rawUrl);
  if (url.username || url.password) {
    throw new Error("Credentials in URL are not allowed");
  }
  if (
    opts?.allowHttpLocalhost &&
    (url.protocol === "http:" || url.protocol === "https:") &&
    isDevLocalhostName(url.hostname)
  ) {
    return url;
  }
  if (url.protocol !== "https:") {
    throw new Error(`Disallowed URL protocol: ${url.protocol}`);
  }
  if (isBlockedIpOrHost(url.hostname)) {
    throw new Error(`Blocked non-public host: ${url.hostname}`);
  }
  return url;
}

export interface CreateSsrfSafeFetchOptions extends AssertSafePublicUrlOptions {
  maxRedirects?: number;
}

/**
 * Wraps `fetch` with SSRF URL validation on the initial request and every
 * manual redirect hop (up to `maxRedirects`, default 5).
 */
export function createSsrfSafeFetch(
  baseFetch?: typeof fetch,
  opts?: CreateSsrfSafeFetchOptions,
): typeof fetch {
  const innerFetch =
    baseFetch ?? ((input, init) => globalThis.fetch(input, init));
  const maxRedirects = opts?.maxRedirects ?? 5;

  return (async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const rawUrl =
      input instanceof Request
        ? input.url
        : typeof input === "string"
          ? input
          : input.href;
    let currentUrl = assertSafePublicUrl(rawUrl, opts);

    const requestedRedirect =
      init?.redirect ?? (input instanceof Request ? input.redirect : "follow");

    let method =
      init?.method ?? (input instanceof Request ? input.method : "GET");
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    let body: BodyInit | null | undefined = init?.body;
    const signal =
      init?.signal ?? (input instanceof Request ? input.signal : undefined);

    for (let redirects = 0; redirects <= maxRedirects; redirects++) {
      let response: Response;
      if (redirects === 0 && input instanceof Request && init === undefined) {
        response = await innerFetch(new Request(input, { redirect: "manual" }));
      } else if (
        redirects === 0 &&
        input instanceof Request &&
        init !== undefined
      ) {
        response = await innerFetch(
          new Request(input, { ...init, redirect: "manual" }),
        );
      } else {
        response = await innerFetch(currentUrl.href, {
          ...init,
          method,
          headers,
          body,
          signal,
          redirect: "manual",
        });
      }

      if (!REDIRECT_STATUSES.has(response.status)) {
        return response;
      }
      if (requestedRedirect === "manual") {
        return response;
      }
      if (requestedRedirect === "error") {
        throw new Error("Redirects are not allowed");
      }

      const location = response.headers.get("location");
      if (!location) {
        return response;
      }
      if (redirects === maxRedirects) {
        throw new Error("Too many redirects");
      }

      const nextUrl = assertSafePublicUrl(new URL(location, currentUrl), opts);
      if (nextUrl.origin !== currentUrl.origin) {
        headers.delete("authorization");
        headers.delete("cookie");
      }
      if (
        (response.status === 303 && method.toUpperCase() !== "HEAD") ||
        ((response.status === 301 || response.status === 302) &&
          method.toUpperCase() === "POST")
      ) {
        method = "GET";
        body = undefined;
        headers.delete("content-type");
        headers.delete("content-length");
      }
      currentUrl = nextUrl;
    }

    throw new Error("Too many redirects");
  }) as typeof fetch;
}
