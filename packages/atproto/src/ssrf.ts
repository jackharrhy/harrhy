import { isBlockedPublicHost } from "@harrhy/orbit/ssrf";

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const ATPROTO_BLOCKED_HOST_OPTIONS = {
  extraBlockedHosts: ["s3.harrhy.xyz"],
  // bowring public IPv4 / IPv6
  extraBlockedIpv4: [[51, 222, 138, 167] as const],
  extraBlockedIpv6: [
    [0x2607, 0x5300, 0x0205, 0x0200, 0, 0, 0, 0xc7e2] as const,
  ],
} as const;

/**
 * Returns `true` if `hostname` is an invalid, local, private, link-local,
 * CGNAT/Tailscale, loopback, ULA, NAT64, or IPv4-mapped private IPv6 host.
 */
export function isBlockedIpOrHost(hostname: string): boolean {
  return isBlockedPublicHost(hostname, ATPROTO_BLOCKED_HOST_OPTIONS);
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
