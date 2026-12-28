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

export type ApiResponseFormat = "json" | "image/jpeg" | "text/calendar";

export interface TypedResponse<
  out T,
  out Format extends ApiResponseFormat = "json",
> extends Response {
  readonly __responsePayload?: () => T;
  readonly __responseFormat?: Format;
}

type DiscriminantTag =
  | "FeatureCollection"
  | "Feature"
  | "Point"
  | "LineString"
  | "MultiLineString"
  | "active"
  | "history"
  | "live"
  | "current";

type ContextualHints = {
  readonly type?: DiscriminantTag | (string & {});
  readonly mode?: DiscriminantTag | (string & {});
};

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

export function binaryResponse<
  Format extends Exclude<ApiResponseFormat, "json"> = "image/jpeg",
>(
  body: BodyInit | null,
  init?: ResponseInit,
): TypedResponse<ArrayBuffer, Format> {
  return new Response(body, init) as TypedResponse<ArrayBuffer, Format>;
}

export function textResponse<
  Format extends Exclude<ApiResponseFormat, "json"> = "text/calendar",
>(body: string, init?: ResponseInit): TypedResponse<string, Format> {
  return new Response(body, init) as TypedResponse<string, Format>;
}

/** JSON with an ETag so polling clients get cheap 304s. */
export async function cachedJson<T>(
  request: Request,
  payload: T & ContextualHints,
  cacheControl: string,
): Promise<TypedResponse<T>>;
export async function cachedJson<T>(
  request: Request,
  payload: T,
  cacheControl: string,
): Promise<TypedResponse<T>>;
export async function cachedJson<T>(
  request: Request,
  payload: T,
  cacheControl: string,
): Promise<TypedResponse<T>> {
  const body = JSON.stringify(payload);
  const etag = await etagFor(body);
  const headers = new Headers({
    ETag: etag,
    "Cache-Control": cacheControl,
    "Content-Type": "application/json; charset=utf-8",
  });
  if (matchesIfNoneMatch(request, etag)) {
    return new Response(null, { status: 304, headers }) as TypedResponse<T>;
  }
  return new Response(body, { headers }) as TypedResponse<T>;
}

/** Edge cache for anonymous GETs when the runtime provides one (Cloudflare `caches.default`). */
export async function edgeCached<R extends Response>(
  cacheKeyRequest: Request,
  build: () => Promise<R>,
  clientRequest: Request = cacheKeyRequest,
): Promise<R> {
  const cache = (globalThis as { caches?: { default?: Cache } }).caches
    ?.default;
  if (!cache) {
    const res = await build();
    if (
      res.status === 200 &&
      matchesIfNoneMatch(clientRequest, res.headers.get("ETag"))
    ) {
      return notModifiedResponse(res.headers) as R;
    }
    return res;
  }
  const lookupKey = new Request(cacheKeyRequest.url, { method: "GET" });
  const hit = await cache.match(lookupKey);
  if (hit) {
    if (matchesIfNoneMatch(clientRequest, hit.headers.get("ETag"))) {
      return notModifiedResponse(hit.headers) as R;
    }
    return new Response(hit.body, {
      status: hit.status,
      statusText: hit.statusText,
      headers: new Headers(hit.headers),
    }) as R;
  }
  const res = await build();
  if (res.status === 200) {
    await cache.put(lookupKey, res.clone());
    if (matchesIfNoneMatch(clientRequest, res.headers.get("ETag"))) {
      return notModifiedResponse(res.headers) as R;
    }
  }
  return res;
}
