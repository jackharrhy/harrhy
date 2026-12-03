import { router } from "./app/router";
import { WV_PARITY_MAPS } from "./app/wv-parity-config";

interface Env {
  ASSETS: Fetcher;
  HARRHY_WORLD_ORIGIN?: string;
}

const noStore = { "Cache-Control": "no-store" };

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;
    const head = request.method === "HEAD";
    if (request.method !== "GET" && !head) {
      return new Response(null, { status: 405 });
    }

    if (pathname === "/healthz") {
      return new Response(
        head
          ? null
          : JSON.stringify({
              status: "ready",
              format: "kv3-wmap",
              maps: WV_PARITY_MAPS.map((m) => ({
                id: m.id,
                title: m.title,
                kind: m.kind,
              })),
            }),
        { headers: { ...noStore, "Content-Type": "application/json" } },
      );
    }

    if (/^\/assets\/[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)*$/.test(pathname)) {
      const asset = await env.ASSETS.fetch(request);
      const headers = new Headers(asset.headers);
      headers.set("X-Content-Type-Options", "nosniff");
      return new Response(head ? null : asset.body, {
        status: asset.status,
        headers,
      });
    }

    if (pathname === "/" || pathname.startsWith("/rooms/")) {
      const origin = env.HARRHY_WORLD_ORIGIN || url.origin;
      const docUrl = new URL(pathname + url.search, origin);
      const response = await router.fetch(new Request(docUrl.href));
      response.headers.set("Cache-Control", "private, no-store");
      return head ? new Response(null, response) : response;
    }

    return new Response(null, { status: 404 });
  },
} satisfies ExportedHandler<Env>;
