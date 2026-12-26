import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { sealAuthBounce, type PdsSession } from "@harrhy/atproto";
import {
  hasRole,
  OrbAuthError,
  OrbRuntime,
  OrbValidationError,
} from "@harrhy/orbit";
import {
  createPublicSiteRouter,
  createTeaCmsRouter,
  MAX_TEACMS_PAGE_BYTES,
  validateTeaCmsAssetUpload,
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

test("TeaCMS POST /logout clears host-only and legacy cookies, public site router serves /asset/*, and SiteOrb hardens registerAsset/renameAsset", async () => {
  const deps = makeMockDeps({
    serveSiteAsset: async (siteId, _req, name) =>
      new Response(`asset:${siteId}:${name}`, { status: 200 }),
  });
  const cms = createTeaCmsRouter(deps);

  const logoutRes = await cms.fetch(
    new Request("https://teacms.harrhy.xyz/logout", { method: "POST" }),
  );
  assert.equal(logoutRes.status, 303);
  assert.equal(logoutRes.headers.get("Location"), "https://auth.harrhy.xyz/");
  const cookies = logoutRes.headers.getSetCookie();
  assert.equal(cookies.length, 1);
  assert.match(cookies[0]!, /^__Host-harrhy_session=;.*Max-Age=0/);

  // Malformed percent-encoding (both single and double-encoded) never throws URIError 500
  const singleBadEdit = await cms.fetch(
    new Request("https://teacms.harrhy.xyz/custom-site/edit/%E0%A4%A"),
  );
  assert.equal(singleBadEdit.status, 404);
  const doubleBadEdit = await cms.fetch(
    new Request("https://teacms.harrhy.xyz/custom-site/edit/%25E0%25A4%25A"),
  );
  assert.equal(doubleBadEdit.status, 400);

  // Public site router serves /asset/* for non-jack sites
  const pub = createPublicSiteRouter("custom-site", deps);
  const assetRes = await pub.fetch(
    new Request("https://custom-site.harrhy.xyz/asset/scores/prelude.png"),
  );
  assert.equal(assetRes.status, 200);
  assert.equal(await assetRes.text(), "asset:custom-site:scores/prelude.png");

  // Extension smuggling before sanitizeAssetPath is blocked
  for (const smuggled of [
    "evil.svg/.",
    "evil.html/..",
    "evil.js/",
    "evil.svgz",
    "evil.cjs",
  ]) {
    const check = validateTeaCmsAssetUpload(smuggled, "image/png");
    assert.equal(check.ok, false, `expected ${smuggled} to be rejected`);
  }

  // SiteOrb registerAsset blocks negative sizeBytes, active extensions, and R2 key mismatch; renameAsset blocks .svg/.html target
  const copied: Array<[string, string]> = [];
  const runtime = new OrbRuntime(new DatabaseSync(":memory:"), SiteOrb, {
    pollIntervalMs: 0,
    authorize: (p: SiteOrbPrincipal) => hasRole(p.role, "viewer"),
  });
  const owner: SiteOrbPrincipal = {
    did: "did:plc:owner",
    handle: "owner.harrhy.xyz",
    role: "owner",
  };
  const siteEnv = {
    siteId: "jack",
    assets: {
      buildLocations: (fromName: string, toName: string) => ({
        toR2Key: `jack/${toName}`,
        oldUrl: `/asset/site/jack/${fromName}`,
        newUrl: `/asset/site/jack/${toName}`,
      }),
      copyObject: async (fromKey: string, toKey: string) => {
        copied.push([fromKey, toKey]);
        return true;
      },
      deleteObject: async () => {},
      listPickerAssets: async () => [],
    },
  };

  await runtime.callMethod(
    owner,
    "upsertMember",
    { did: owner.did, handle: owner.handle, role: "owner" },
    siteEnv,
  );

  // Negative sizeBytes quota-bypass rejected
  await assert.rejects(() =>
    runtime.callMethod(
      owner,
      "registerAsset",
      {
        name: "neg.png",
        mimeType: "image/png",
        sizeBytes: -5000,
        r2Key: "jack/neg.png",
        uploadedAt: "2026-12-26T00:00:00Z",
      },
      siteEnv,
    ),
  );

  // Arbitrary cross-prefix R2 key injection (_runtime/8mb/...) rejected
  await assert.rejects(
    () =>
      runtime.callMethod(
        owner,
        "registerAsset",
        {
          name: "stolen.png",
          mimeType: "image/png",
          sizeBytes: 100,
          r2Key: "_runtime/8mb/ffmpeg-core.wasm",
          uploadedAt: "2026-12-26T00:00:00Z",
        },
        siteEnv,
      ),
    /Asset storage key mismatch/,
  );

  // Valid registration succeeds, then renaming to .svg or .html is rejected
  await runtime.callMethod(
    owner,
    "registerAsset",
    {
      name: "clean.png",
      mimeType: "image/png",
      sizeBytes: 128,
      r2Key: "jack/clean.png",
      uploadedAt: "2026-12-26T00:00:00Z",
    },
    siteEnv,
  );
  await assert.rejects(
    () =>
      runtime.callMethod(
        owner,
        "renameAsset",
        { fromName: "clean.png", toName: "xss.svg" },
        siteEnv,
      ),
    /Unsupported or unsafe asset file extension/,
  );
  assert.equal(copied.length, 0);
});

test("SiteOrb atomically enforces quota_bytes and 2 MiB page cap, and router pre-checks Content-Length before formData()", async () => {
  const runtime = new OrbRuntime(new DatabaseSync(":memory:"), SiteOrb, {
    pollIntervalMs: 0,
    authorize: (p: SiteOrbPrincipal) => hasRole(p.role, "viewer"),
  });
  const operator: SiteOrbPrincipal = {
    did: "did:plc:operator",
    handle: "jack.harrhy.xyz",
    role: "owner",
    isOperator: true,
  };
  await runtime.callMethod(operator, "upsertMember", {
    did: operator.did,
    handle: operator.handle,
    role: "owner",
  });

  // 2 MiB per-page cap enforced even when site quota is much larger (250 MiB default)
  await assert.rejects(
    () =>
      runtime.callMethod(operator, "savePage", {
        rkey: "huge-page",
        path: "huge-page",
        title: "Huge",
        content: "x".repeat(MAX_TEACMS_PAGE_BYTES + 1),
      }),
    (err: unknown) =>
      err instanceof OrbValidationError && /2 MiB/.test(err.message),
  );

  // Set site quota to 1 MiB and verify atomic enforcement across registerAsset + savePage
  await runtime.callMethod(operator, "setSetting", {
    key: "quota_bytes",
    value: String(1024 * 1024),
  });

  await runtime.callMethod(operator, "registerAsset", {
    name: "track.mp3",
    mimeType: "audio/mpeg",
    sizeBytes: 700 * 1024,
    r2Key: "track.mp3",
    uploadedAt: "2026-12-26T00:00:00Z",
  });

  // Replacing the same asset name in-place within 1 MiB quota succeeds
  await runtime.callMethod(operator, "registerAsset", {
    name: "track.mp3",
    mimeType: "audio/mpeg",
    sizeBytes: 800 * 1024,
    r2Key: "track.mp3",
    uploadedAt: "2026-12-26T00:01:00Z",
  });

  // Second asset pushing total over 1 MiB is rejected atomically
  await assert.rejects(
    () =>
      runtime.callMethod(operator, "registerAsset", {
        name: "overflow.mp3",
        mimeType: "audio/mpeg",
        sizeBytes: 300 * 1024,
        r2Key: "overflow.mp3",
        uploadedAt: "2026-12-26T00:02:00Z",
      }),
    (err: unknown) =>
      err instanceof OrbValidationError && /storage quota/i.test(err.message),
  );

  // Page save pushing total (800 KiB asset + 300 KiB page) over 1 MiB is also rejected
  await assert.rejects(
    () =>
      runtime.callMethod(operator, "savePage", {
        rkey: "over-quota-page",
        path: "over-quota-page",
        title: "Over Quota",
        content: "y".repeat(300 * 1024),
      }),
    (err: unknown) =>
      err instanceof OrbValidationError && /storage quota/i.test(err.message),
  );

  // Router Content-Length pre-check rejects oversized uploads BEFORE request.formData() is parsed
  let uploadCalled = false;
  const cms = createTeaCmsRouter(
    makeMockDeps({
      getSiteStats: async () => ({
        assets: [],
        assetBytes: 900 * 1024,
        pageBytes: 0,
        totalBytes: 900 * 1024,
        quotaBytes: 1024 * 1024,
        pageCount: 0,
        assetCount: 1,
      }),
      uploadSiteAssetToR2: async () => {
        uploadCalled = true;
        return { ok: true, asset: {} };
      },
    }),
  );

  const req = new Request(
    "https://teacms.harrhy.xyz/api/site/assets/upload?site=custom-site",
    {
      method: "POST",
      headers: {
        "Content-Type": "multipart/form-data; boundary=---fake",
        "Content-Length": String(512 * 1024),
      },
      body: "not-even-valid-multipart",
    },
  );
  let formDataCalled = false;
  req.formData = async () => {
    formDataCalled = true;
    return new FormData();
  };
  const precheckRes = await cms.fetch(req);
  assert.equal(precheckRes.status, 413);
  assert.equal(formDataCalled, false);
  assert.equal(uploadCalled, false);
});
