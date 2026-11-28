import { createHash } from "node:crypto";
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

const STUB_ASSET_BYTES = new TextEncoder().encode("wad-bytes-for-worker-test");
const STUB_ASSET_SHA256 = createHash("sha256")
  .update(STUB_ASSET_BYTES)
  .digest("hex");
const UPPER_ASSET_BYTES = new TextEncoder().encode("upper-sha-wad-bytes");
const UPPER_ASSET_SHA256 = createHash("sha256")
  .update(UPPER_ASSET_BYTES)
  .digest("hex")
  .toUpperCase();

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          HARRHY_MAPS_REALTIME_TICKET_SECRET:
            "test-maps-realtime-ticket-secret-0001",
          HARRHY_MAPS_URL: "https://worldview.harrhy.xyz",
          AUTH_ISSUER: "https://auth.example.test",
          AUTH_CLIENT_ID: "worldview-client",
          AUTH_PROJECT_ID: "worldview-project",
          AUTH_ORGANIZATION_ID: "worldview-org",
          AUTH_INTROSPECTION_CLIENT_ID: "introspect-client",
          AUTH_INTROSPECTION_SECRET: "introspect-secret",
          HARRHY_MAPS_ARTBIN_URL: "https://artbin.example.test",
          AUTH_ARTBIN_PROJECT_ID: "artbin-project",
          AUTH_ARTBIN_CLIENT_ID: "artbin-client",
          AUTH_ARTBIN_CLIENT_SECRET: "artbin-secret",
        },
        outboundService: "artbin-stub",
        workers: [
          {
            name: "artbin-stub",
            modules: true,
            script: `
              const ASSET_TEXT = "wad-bytes-for-worker-test";
              const UPPER_ASSET_TEXT = "upper-sha-wad-bytes";
              const ASSET = {
                id: "artbin-asset-1",
                name: "textures/brick.wad",
                path: "textures/brick.wad",
                kind: "texture",
                mimeType: "application/octet-stream",
                size: ASSET_TEXT.length,
                sha256: ${JSON.stringify(STUB_ASSET_SHA256)},
                width: null,
                height: null,
                folder: { id: "folder-1", name: "Textures", slug: "textures" },
                tags: [{ id: "tag-1", name: "Quake", slug: "quake" }],
              };
              const ASSET_UPPER = {
                ...ASSET,
                id: "artbin-asset-upper",
                name: "textures/upper.wad",
                path: "textures/upper.wad",
                size: UPPER_ASSET_TEXT.length,
                sha256: ${JSON.stringify(UPPER_ASSET_SHA256)},
              };
              export default {
                async fetch(request) {
                  const url = new URL(request.url);
                  if (
                    url.origin === "https://auth.example.test" &&
                    url.pathname === "/oauth/v2/token" &&
                    request.method === "POST"
                  ) {
                    return Response.json({
                      access_token: "artbin-machine-token",
                      token_type: "Bearer",
                      expires_in: 300,
                    });
                  }
                  if (url.origin === "https://artbin.example.test") {
                    if (url.pathname === "/api/assets") {
                      const q = url.searchParams.get("q") ?? "";
                      return Response.json({
                        assets: [ASSET],
                        nextCursor: q ? "cursor:" + q : null,
                      });
                    }
                    if (url.pathname === "/api/assets/artbin-asset-1") {
                      return Response.json({ asset: ASSET });
                    }
                    if (url.pathname === "/api/assets/artbin-asset-1/content") {
                      return new Response(ASSET_TEXT, {
                        status: 200,
                        headers: { "Content-Type": "application/octet-stream" },
                      });
                    }
                    if (url.pathname === "/api/assets/artbin-asset-upper") {
                      return Response.json({ asset: ASSET_UPPER });
                    }
                    if (url.pathname === "/api/assets/artbin-asset-upper/content") {
                      return new Response(UPPER_ASSET_TEXT, {
                        status: 200,
                        headers: { "Content-Type": "application/octet-stream" },
                      });
                    }
                    if (url.pathname === "/api/assets/artbin-asset-1/wad") {
                      return Response.json({
                        asset: ASSET,
                        wad: {
                          version: "WAD2",
                          lumpCount: 1,
                          textures: [
                            {
                              index: 0,
                              name: "BRICK1",
                              width: 64,
                              height: 64,
                              transparent: false,
                            },
                          ],
                        },
                      });
                    }
                  }
                  return new Response("Not found", { status: 404 });
                },
              };
            `,
          },
        ],
      },
    }),
  ],
  test: {
    include: ["__tests__/worker/**/*.test.ts"],
  },
});
