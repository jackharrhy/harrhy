import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { sealAuthBounce, type PdsSession } from "@harrhy/atproto";
import { hasRole, OrbAuthError, OrbRuntime } from "@harrhy/orbit";
import {
  createPublicSiteRouter,
  createTeaCmsRouter,
  type TeaCmsRouterDeps,
} from "../src/router.ts";
import {
  SiteOrb,
  canonicalRouteId,
  sanitizeAssetPath,
  type SiteOrbPrincipal,
} from "../src/site-orb.ts";

function makeMockDeps(overrides?: Partial<TeaCmsRouterDeps>): TeaCmsRouterDeps {
  const session: PdsSession = {
    did: "did:plc:studio1",
    handle: "studio.harrhy.xyz",
    accessJwt: "",
    refreshJwt: "",
    pdsUrl: "https://pds.harrhy.xyz",
    isLocal: true,
    authMode: "oauth",
  };
  return {
    knownSiteIds: ["jack", "custom-site"],
    defaultSiteId: "jack",
    getSession: async () => session,
    getAuthOrigin: () => "https://auth.harrhy.xyz",
    getSitePublicOrigin: (_url, id) => `https://${id}.harrhy.xyz`,
    getLocalDomain: () => "harrhy.xyz",
    getSessionSecret: () => "teacms-test-secret",
    isDevLocalPds: () => false,
    isOperator: () => false,
    canAccessSite: async (_s, siteId) => siteId === "custom-site",
    getAccessibleSiteIds: async () => ["custom-site"],
    listSitePages: async () => [],
    getSiteChrome: async () => undefined,
    getSiteStats: async () => ({
      assets: [],
      assetBytes: 0,
      pageBytes: 0,
      totalBytes: 0,
      quotaBytes: 1024 * 1024,
      pageCount: 0,
      assetCount: 0,
    }),
    uploadSiteAssetToR2: async () => ({ ok: true, asset: {} }),
    devImportSite: async () => ({ imported: 0 }),
    renderEditorHtml: async (p) =>
      new Response(`editor:${p.siteId}:${p.routeId}`),
    renderAssetsHtml: async (p) =>
      new Response(`assets:${p.siteId}:op=${p.isOperator}`),
    renderPreviewHtml: async (p) => `<p>${p.title}</p>`,
    renderStandaloneSiteHtml: async (p) => ({
      status: 200,
      response: new Response(`site:${p.siteId}:${p.routeId}`),
    }),
    ...overrides,
  };
}

test("TeaCMS supports arbitrary configured knownSiteIds and rejects unknown sites", async () => {
  const deps = makeMockDeps();
  const cms = createTeaCmsRouter(deps);

  const rootRes = await cms.fetch(new Request("https://cms.harrhy.xyz/"));
  assert.equal(rootRes.status, 303);
  assert.equal(
    rootRes.headers.get("Location"),
    "https://cms.harrhy.xyz/custom-site",
  );

  const editRes = await cms.fetch(
    new Request("https://cms.harrhy.xyz/custom-site/edit/About%20Me"),
  );
  assert.equal(editRes.status, 200);
  assert.equal(await editRes.text(), "editor:custom-site:about-me");

  const unknownRes = await cms.fetch(
    new Request("https://cms.harrhy.xyz/nope/edit/home"),
  );
  assert.equal(unknownRes.status, 404);

  const pub = createPublicSiteRouter("custom-site", deps);
  const pubRes = await pub.fetch(
    new Request("https://custom-site.harrhy.xyz/"),
  );
  assert.equal(pubRes.status, 200);
  assert.equal(await pubRes.text(), "site:custom-site:home");

  const token = await sealAuthBounce(
    {
      did: "did:plc:studio1",
      handle: "studio.harrhy.xyz",
      accessJwt: "",
      refreshJwt: "",
      pdsUrl: "https://pds.harrhy.xyz",
      isLocal: true,
      authMode: "oauth",
    },
    "https://custom-site.harrhy.xyz",
    "teacms-test-secret",
  );
  const cbRes = await pub.fetch(
    new Request(
      `https://custom-site.harrhy.xyz/_auth/callback?token=${encodeURIComponent(token)}&next=/private-note`,
    ),
  );
  assert.equal(cbRes.status, 303);
  assert.equal(cbRes.headers.get("Location"), "/private-note");
});

test("SiteOrb canonicalizes routes, enforces operator-only quota changes, and sanitizes asset paths", async () => {
  assert.equal(canonicalRouteId("Garden/Hello World.md"), "hello-world");
  assert.equal(
    sanitizeAssetPath("../../folder name/photo (1).png"),
    "folder_name/photo_-1-.png",
  );

  const runtime = new OrbRuntime(new DatabaseSync(":memory:"), SiteOrb, {
    pollIntervalMs: 0,
    authorize: (p: SiteOrbPrincipal) => hasRole(p.role, "viewer"),
  });

  const siteOwner: SiteOrbPrincipal = {
    did: "did:plc:andrew",
    handle: "andrew.harrhy.xyz",
    role: "owner",
    isOperator: false,
  };
  const operator: SiteOrbPrincipal = {
    did: "did:plc:jack",
    handle: "jack.harrhy.xyz",
    role: "owner",
    isOperator: true,
  };

  const saved = (await runtime.callMethod(siteOwner, "savePage", {
    path: "Works/New Piece.md",
    title: "New Piece",
    content: "Score notes",
  })) as { rkey: string; path: string };
  assert.equal(saved.path, "works/new-piece");
  assert.equal(saved.rkey, "works-new-piece");

  await assert.rejects(
    () =>
      runtime.callMethod(siteOwner, "setSetting", {
        key: "quota_bytes",
        value: String(500 * 1024 * 1024),
      }),
    OrbAuthError,
  );
  await runtime.callMethod(operator, "setSetting", {
    key: "quota_bytes",
    value: String(500 * 1024 * 1024),
  });
});
