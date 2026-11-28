import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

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
        },
      },
    }),
  ],
  test: {
    include: ["__tests__/worker/**/*.test.ts"],
  },
});
