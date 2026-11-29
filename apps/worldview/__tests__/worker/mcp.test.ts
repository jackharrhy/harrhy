import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { env, SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";

const ORIGIN = "https://worldview.harrhy.xyz";
const ISSUER = "https://auth.example.test";

describe("Worldview MCP and OAuth protected resource metadata", () => {
  it("publishes protected resource metadata and rejects unauthenticated requests", async () => {
    const metadata = await SELF.fetch(
      `${ORIGIN}/.well-known/oauth-protected-resource/mcp`,
    );
    expect(metadata.status).toBe(200);
    expect(await metadata.json()).toMatchObject({
      resource: `${ORIGIN}/mcp`,
      authorization_servers: [ISSUER],
      bearer_methods_supported: ["header"],
    });

    const unauth = await SELF.fetch(`${ORIGIN}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get("WWW-Authenticate")).toContain(
      `resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp"`,
    );

    const sse = await SELF.fetch(`${ORIGIN}/mcp`);
    expect(sse.status).toBe(405);
  });

  it("authenticates admin MCP clients, executes project tools, and issues redeemable automation grants", async () => {
    const service = env.MAPS_SERVICE.getByName("main");
    await service.upsertUser({
      authSubject: "admin-sub-1",
      username: "admin",
      displayName: "Admin User",
      isAdmin: true,
    });

    const originalFetch = globalThis.fetch;
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        if (url === `${ISSUER}/.well-known/openid-configuration`) {
          return new Response(
            JSON.stringify({
              issuer: ISSUER,
              authorization_endpoint: `${ISSUER}/oauth/v2/authorize`,
              token_endpoint: `${ISSUER}/oauth/v2/token`,
              userinfo_endpoint: `${ISSUER}/oidc/v1/userinfo`,
              jwks_uri: `${ISSUER}/oauth/v2/keys`,
              introspection_endpoint: `${ISSUER}/oauth/v2/introspect`,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url === `${ISSUER}/oauth/v2/introspect`) {
          return new Response(
            JSON.stringify({
              active: true,
              iss: ISSUER,
              sub: "admin-sub-1",
              client_id: "worldview-client",
              exp: Math.floor(Date.now() / 1000) + 600,
              scope:
                "openid profile urn:zitadel:iam:org:project:id:worldview-project:aud urn:zitadel:iam:org:projects:roles urn:zitadel:iam:org:project:role:admin",
              token_type: "Bearer",
              aud: ["worldview-project"],
              jack_auth_principal_type: "user",
              "urn:zitadel:iam:org:project:worldview-project:roles": {
                admin: { "worldview-org": "worldview" },
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return originalFetch(input, init);
      });

    const transport = new StreamableHTTPClientTransport(
      new URL(`${ORIGIN}/mcp`),
      {
        fetch: (input: RequestInfo | URL, init?: RequestInit) =>
          SELF.fetch(input, init),
        requestInit: {
          headers: {
            Authorization: "Bearer valid-admin-token",
          },
        },
      },
    );
    const client = new Client({
      name: "worldview-worker-test",
      version: "1.0.0",
    });

    try {
      await client.connect(transport);
      const listedTools = await client.listTools();
      expect(listedTools.tools.map((t) => t.name)).toContain(
        "tea_maps_create_project",
      );

      const created = await client.callTool({
        name: "tea_maps_create_project",
        arguments: { name: "MCP Project", game: "quake" },
      });
      const createdPayload = created.structuredContent as {
        project: { id: string; name: string };
      };
      expect(createdPayload.project.name).toBe("MCP Project");

      const grantResult = await client.callTool({
        name: "tea_maps_create_browser_grant",
        arguments: { projectId: createdPayload.project.id },
      });
      const grantPayload = grantResult.structuredContent as {
        code: string;
        redeemUrl: string;
      };
      expect(grantPayload.code).toBeTruthy();

      const redeemed = await SELF.fetch(`${ORIGIN}/api/automation/redeem`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: ORIGIN,
        },
        body: JSON.stringify({ code: grantPayload.code }),
      });
      expect(redeemed.status).toBe(200);
      expect(redeemed.headers.get("Set-Cookie")).toContain(
        "tea_maps_automation=",
      );
    } finally {
      await client.close();
      fetchSpy.mockRestore();
    }
  });
});
