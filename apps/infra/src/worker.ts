import { brandTileSvg } from "@harrhy/ui/brand-tile";
import { BRANDS } from "@harrhy/orbit/brand";
import type { TelemetryEnv } from "./env.ts";
import { InfraOrbObject } from "./orb.ts";
import { createTelemetryRouter, resolveInfraPublicUrl } from "./router.tsx";

export { InfraOrbObject };

export default {
  async fetch(request: Request, env: TelemetryEnv): Promise<Response> {
    const url = resolveInfraPublicUrl(request);
    if (url.pathname.startsWith("/assets/") && env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    const iconSize =
      url.pathname === "/favicon.ico" || url.pathname === "/favicon.png"
        ? 64
        : url.pathname.startsWith("/apple-touch-icon")
          ? 180
          : null;
    if (iconSize && env.ASSETS) {
      const png = await env.ASSETS.fetch(
        new Request(new URL(`/brand/infra-${iconSize}.png`, url), request),
      );
      if (png.ok) return png;
    }
    if (iconSize || url.pathname === "/favicon.svg") {
      return new Response(BRANDS.infra ? brandTileSvg(BRANDS.infra) : "", {
        headers: {
          "Content-Type": "image/svg+xml; charset=utf-8",
          "Cache-Control": "public, max-age=86400",
        },
      });
    }
    const routedRequest =
      url.href !== request.url &&
      request.headers.get("Upgrade")?.toLowerCase() !== "websocket"
        ? new Request(url.href, request)
        : request;
    return createTelemetryRouter(env).fetch(routedRequest);
  },
} satisfies ExportedHandler<TelemetryEnv>;
