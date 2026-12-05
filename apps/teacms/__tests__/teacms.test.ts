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

test("SiteOrb enforces Lean TEACMS_REBAC_MODEL tuples, demotion revocation, TeaCMSPage isolation, and audit log", async () => {
  const runtime = new OrbRuntime(new DatabaseSync(":memory:"), SiteOrb, {
    pollIntervalMs: 0,
    authorize: (p: SiteOrbPrincipal) => hasRole(p.role, "viewer"),
  });

  const owner: SiteOrbPrincipal = {
    did: "did:plc:andrew",
    handle: "andrew.harrhy.xyz",
    role: "owner",
  };
  const editor: SiteOrbPrincipal = {
    did: "did:plc:editor",
    handle: "editor.harrhy.xyz",
    role: "editor",
  };

  // Bootstrap owner & add editor
  await runtime.callMethod(owner, "upsertMember", {
    did: owner.did,
    handle: owner.handle,
    role: "owner",
  });
  await runtime.callMethod(owner, "upsertMember", {
    did: editor.did,
    handle: editor.handle,
    role: "editor",
  });

  // Editor can savePage, CANNOT invoke owner-only ops (setSetting / clearPages / upsertMember)
  await runtime.callMethod(editor, "savePage", {
    rkey: "essay-1",
    path: "essay-1",
    title: "Essay One",
    content: "Public content",
    visibility: "public",
    publishedUri: "at://did:plc:andrew/com.whtwnd.blog.entry/essay-1",
  });
  await assert.rejects(
    () =>
      runtime.callMethod(editor, "setSetting", {
        key: "site_title",
        value: "Hijacked",
      }),
    OrbAuthError,
  );
  await assert.rejects(
    () => runtime.callMethod(editor, "clearPages", {}),
    OrbAuthError,
  );

  // TeaCMSPage visibility transition: unpublishing public -> private clears stale published_uri
  const unpublished = (await runtime.callMethod(editor, "savePage", {
    rkey: "essay-1",
    path: "essay-1",
    title: "Essay One",
    content: "Now private",
    visibility: "private",
    spaceUri: "at:space/did:plc:andrew/teacms/essay-1",
  })) as { publishedUri: string; spaceUri: string };
  assert.equal(unpublished.publishedUri, "");
  assert.equal(unpublished.spaceUri, "at:space/did:plc:andrew/teacms/essay-1");

  // Demote editor -> viewer; even with a spoofed stale principal.role="editor", Zanzibar blocks savePage!
  await runtime.callMethod(owner, "upsertMember", {
    did: editor.did,
    handle: editor.handle,
    role: "viewer",
  });
  await assert.rejects(
    () =>
      runtime.callMethod(editor, "savePage", {
        rkey: "essay-1",
        path: "essay-1",
        title: "Stale Token Attack",
        content: "Should fail",
      }),
    OrbAuthError,
  );

  // Append-only audit log recorded all successful mutations
  const audits = runtime.rebac?.listAuditForDid({
    actorDid: owner.did,
    scopeRelation: "owner",
    limit: 50,
  });
  assert.ok(audits && audits.length >= 5);
  assert.ok(audits.some((a) => a.action === "savePage"));
  assert.ok(audits.some((a) => a.action === "upsertMember"));
});
