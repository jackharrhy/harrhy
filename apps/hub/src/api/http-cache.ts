import { IfNoneMatch } from "remix/headers/if-none-match";

async function etagFor(body: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-1",
    new TextEncoder().encode(body),
  );
  return `"${[...new Uint8Array(digest)]
    .slice(0, 10)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")}"`;
}

function matchesIfNoneMatch(request: Request, etag: string | null): boolean {
  if (!etag) return false;
  return IfNoneMatch.from(request.headers.get("If-None-Match")).matches(etag);
}

function notModifiedResponse(headersSource: Headers): Response {
  const headers = new Headers();
  for (const name of [
    "ETag",
    "Cache-Control",
    "Content-Type",
    "Last-Modified",
  ]) {
    const value = headersSource.get(name);
    if (value !== null) headers.set(name, value);
  }
  return new Response(null, { status: 304, headers });
}

/** JSON with an ETag so polling clients get cheap 304s. */
export async function cachedJson(
  request: Request,
  payload: unknown,
  cacheControl: string,
): Promise<Response> {
  const body = JSON.stringify(payload);
  const etag = await etagFor(body);
  const headers = new Headers({
    ETag: etag,
    "Cache-Control": cacheControl,
    "Content-Type": "application/json; charset=utf-8",
  });
  if (matchesIfNoneMatch(request, etag)) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(body, { headers });
}

/** Edge cache for anonymous GETs when the runtime provides one (Cloudflare `caches.default`). */
export async function edgeCached(
  cacheKeyRequest: Request,
  build: () => Promise<Response>,
  clientRequest: Request = cacheKeyRequest,
): Promise<Response> {
  const cache = (globalThis as { caches?: { default?: Cache } }).caches
    ?.default;
  if (!cache) {
    const res = await build();
    if (
      res.status === 200 &&
      matchesIfNoneMatch(clientRequest, res.headers.get("ETag"))
    ) {
      return notModifiedResponse(res.headers);
    }
    return res;
  }
  const lookupKey = new Request(cacheKeyRequest.url, { method: "GET" });
  const hit = await cache.match(lookupKey);
  if (hit) {
    if (matchesIfNoneMatch(clientRequest, hit.headers.get("ETag"))) {
      return notModifiedResponse(hit.headers);
    }
    return new Response(hit.body, {
      status: hit.status,
      statusText: hit.statusText,
      headers: new Headers(hit.headers),
    });
  }
  const res = await build();
  if (res.status === 200) {
    await cache.put(lookupKey, res.clone());
    if (matchesIfNoneMatch(clientRequest, res.headers.get("ETag"))) {
      return notModifiedResponse(res.headers);
    }
  }
  return res;
}
