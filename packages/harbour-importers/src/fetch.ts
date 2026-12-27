import { AsyncLocalStorage } from "node:async_hooks";
import {
  HARRHY_BLOCKED_HOST_OPTIONS,
  isBlockedPublicHost,
} from "@harrhy/orbit/ssrf";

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

export function assertPublicUrl(raw: string | URL): URL {
  const url = raw instanceof URL ? new URL(raw.href) : new URL(raw);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new PublicFetchError(`Unsupported protocol: ${url.protocol}`);
  }
  if (url.username || url.password) {
    throw new PublicFetchError("Credentials in URL are not allowed");
  }
  if (isBlockedPublicHost(url.hostname, HARRHY_BLOCKED_HOST_OPTIONS)) {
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
