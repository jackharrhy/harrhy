/**
 * The caller's address as Caddy saw it. Caddy trusts no upstream proxies, so it
 * overwrites X-Forwarded-For with the real peer; CF-Connecting-IP is only a
 * fallback, since nothing strips a client-sent one on this path.
 */
export function clientAddress(request: Request): string {
  const forwarded = request.headers
    .get("X-Forwarded-For")
    ?.split(",")[0]
    ?.trim();
  const address =
    forwarded || request.headers.get("CF-Connecting-IP")?.trim() || "";
  return address.slice(0, 64);
}
