import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { sealSession, type PdsSession } from "@harrhy/atproto";
import {
  createNodeSqlStorage,
  OrbAuthError,
  type DurableSqlStorage,
  type OrbInvokePrincipal,
} from "@harrhy/orbit";
import { evalOrbsScript } from "@harrhy/orbit/eval";
import { inspectStorage, type InspectQuery } from "@harrhy/orbit/inspect";
import { createPublicSiteRouter, createTeaCmsRouter } from "@harrhy/teacms";
import type { SitePluginAdminContext } from "@harrhy/teacms/plugins";
import { createHubContext } from "../src/context.ts";
import { checkCsrfOrigin, type HubEnv } from "../src/env.ts";
import { createArtbinStore } from "../src/orbs/artbin/store.ts";
import { createCameraStore } from "../src/orbs/cameras/store.ts";
import { createClosuresStore } from "../src/orbs/closures/store.ts";
import { createFireStore } from "../src/orbs/fire/store.ts";
import { createFourmStore } from "../src/orbs/fourm/store/index.ts";
import { createListsOutboxMailer } from "../src/orbs/lists/nightmail.ts";
import { createListsStore } from "../src/orbs/lists/store.ts";
import { createPlowSourceStore } from "../src/orbs/plow/source-store.ts";
import {
  createPlowStore,
  PLOW_SOURCE_PRINCIPAL_DID,
  type PlowOrbEnv,
} from "../src/orbs/plow/store.ts";
import { createPowerStore } from "../src/orbs/power/store.ts";
import { createStreetsStore } from "../src/orbs/streets/store.ts";
import { createTransitStore } from "../src/orbs/transit/store.ts";
import { createWeatherStore } from "../src/orbs/weather/store.ts";
import { createOutboxMailer } from "../src/plow/nightmail.ts";
import { getPlowSource } from "../src/plow/sources.ts";
import { handleRefPluginAction } from "../src/plugins/ref/index.tsx";
import type { RefBoardRow, RefNodeRow } from "../src/plugins/ref/orb.ts";
import {
  createArtbinRouter,
  type ArtbinBucketLike,
} from "../src/routers/artbin/index.tsx";
import { handleFireApi } from "../src/routers/fire.ts";
import { createListsRouter } from "../src/routers/lists/index.ts";
import { resetListsSignupRateLimits } from "../src/routers/lists/public.tsx";
import { handleOrbsMcp } from "../src/routers/orbs-mcp.ts";
import {
  buildHubOrbEvalTargets,
  HubOrbsRpcTarget,
} from "../src/routers/orbs-rpc.ts";
import {
  createPlowRouter,
  type PlowClient,
} from "../src/routers/plow/index.ts";
import { buildTeaCmsDeps } from "../src/routers/teacms.tsx";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "cloudflare:workers") {
      return {
        shortCircuit: true,
        url:
          "data:text/javascript," +
          encodeURIComponent(
            "export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }",
          ),
      };
    }
    return nextResolve(specifier, context);
  },
});

const doModulesPromise = Promise.all([
  import("../src/orbs/site-orb.ts"),
  import("../src/orbs/plugin-orb.ts"),
  import("../src/orbs/artbin/orb.ts"),
]);

const SESSION_SECRET = "cross-app-authz-matrix-session-secret-32b!";
const ADMIN_TOKEN = "cross-app-authz-admin-bearer-token";

const OPERATOR_DID = "did:plc:jackoperator";
const ANDREW_OWNER_DID = "did:plc:andrewowner";
const ANDREW_EDITOR_DID = "did:plc:andreweditor";
const ANDREW_VIEWER_DID = "did:plc:andrewviewer";
const LUKE_OWNER_DID = "did:plc:lukeowner";
const ALPHA_SUB_MGR_DID = "did:plc:alphasubmgr";
const ALPHA_SENDER_DID = "did:plc:alphasender";
const PLOW_SUB_MGR_DID = "did:plc:plowsubmgr";
const PLOW_SENDER_DID = "did:plc:plowsender";
const STRANGER_DID = "did:plc:stranger";

function makeSession(did: string, handle: string): PdsSession {
  return {
    did,
    handle,
    accessJwt: `access-${did}`,
    refreshJwt: `refresh-${did}`,
    pdsUrl: "https://pds.harrhy.xyz",
    isLocal: true,
    authMode: "oauth",
  };
}

async function hostCookieFor(session: PdsSession): Promise<string> {
  const token = await sealSession(session, SESSION_SECRET);
  return `__Host-harrhy_session=${encodeURIComponent(token)}`;
}

function makeDoState(name: string, sql: DurableSqlStorage) {
  const kv = new Map<string, unknown>();
  let alarm: number | null = null;
  return {
    id: {
      name,
      toString: () => name,
      equals: (other: { toString(): string }) => other.toString() === name,
    },
    waitUntil: () => {},
    storage: {
      sql,
      async get(keyOrKeys: string | string[]) {
        if (Array.isArray(keyOrKeys)) {
          const out = new Map<string, unknown>();
          for (const k of keyOrKeys) {
            if (kv.has(k)) out.set(k, kv.get(k));
          }
          return out;
        }
        return kv.get(keyOrKeys);
      },
      async put(
        keyOrEntries: string | Record<string, unknown>,
        value?: unknown,
      ) {
        if (typeof keyOrEntries === "string") {
          kv.set(keyOrEntries, value);
        } else {
          for (const [k, v] of Object.entries(keyOrEntries)) {
            kv.set(k, v);
          }
        }
      },
      async list() {
        return new Map(kv);
      },
      async getAlarm() {
        return alarm;
      },
      async setAlarm(ts: number) {
        alarm = ts;
      },
    },
  } as unknown as DurableObjectState;
}

function createMemoryMediaBucket() {
  const objects = new Map<
    string,
    { bytes: Uint8Array; contentType?: string }
  >();
  return {
    objects,
    async head(key: string) {
      return objects.has(key) ? { key } : null;
    },
    async get(key: string) {
      const found = objects.get(key);
      if (!found) return null;
      return {
        body: found.bytes,
        size: found.bytes.byteLength,
        httpMetadata: found.contentType
          ? { contentType: found.contentType }
          : undefined,
      };
    },
    async put(
      key: string,
      value: Uint8Array | ArrayBuffer | ReadableStream | string,
      options?: { httpMetadata?: { contentType?: string } },
    ) {
      const bytes =
        value instanceof Uint8Array
          ? new Uint8Array(value)
          : value instanceof ArrayBuffer
            ? new Uint8Array(value.slice(0))
            : typeof value === "string"
              ? new TextEncoder().encode(value)
              : new Uint8Array(await new Response(value).arrayBuffer());
      objects.set(key, {
        bytes,
        contentType: options?.httpMetadata?.contentType,
      });
    },
    async delete(keys: string | string[]) {
      for (const k of Array.isArray(keys) ? keys : [keys]) {
        objects.delete(k);
      }
    },
  };
}

// ── 1. TeaCMS (SiteOrb + Ref Plugin) ────────────────────────────────────

test("1. TeaCMS (SiteOrb + Ref Plugin): viewer vs editor vs owner vs operator & cross-site isolation", async () => {
  const [{ SiteOrbObject }, { PluginOrbObject }] = await doModulesPromise;

  const siteDos = new Map<string, InstanceType<typeof SiteOrbObject>>();
  const pluginDos = new Map<string, InstanceType<typeof PluginOrbObject>>();
  const andrewBucket = createMemoryMediaBucket();
  const lukeBucket = createMemoryMediaBucket();
  const jackBucket = createMemoryMediaBucket();

  function getSiteDo(name: string) {
    let stub = siteDos.get(name);
    if (!stub) {
      stub = new SiteOrbObject(
        makeDoState(name, createNodeSqlStorage(new DatabaseSync(":memory:"))),
        env,
      );
      siteDos.set(name, stub);
    }
    return stub;
  }

  function getPluginDo(name: string) {
    let stub = pluginDos.get(name);
    if (!stub) {
      stub = new PluginOrbObject(
        makeDoState(name, createNodeSqlStorage(new DatabaseSync(":memory:"))),
        env,
      );
      pluginDos.set(name, stub);
    }
    return stub;
  }

  const env = {
    NODE_ENV: "production",
    ORBIT_HANDLE_DOMAIN: "harrhy.xyz",
    ORBIT_SESSION_SECRET: SESSION_SECRET,
    ORBIT_HUB_OWNER_DID: OPERATOR_DID,
    ORBIT_PDS_ADMIN_PASSWORD: ADMIN_TOKEN,
    ANDREW_MEDIA_BUCKET: andrewBucket,
    LUKE_MEDIA_BUCKET: lukeBucket,
    JACK_MEDIA_BUCKET: jackBucket,
    ASSETS: {
      fetch: async () => new Response("not found", { status: 404 }),
    },
    SITE_ORBS: {
      getByName: getSiteDo,
    },
    PLUGIN_ORBS: {
      getByName: getPluginDo,
    },
  } as unknown as HubEnv;

  const operatorSession = makeSession(OPERATOR_DID, "jack.harrhy.xyz");
  const andrewOwnerSession = makeSession(ANDREW_OWNER_DID, "andrew.harrhy.xyz");
  const andrewEditorSession = makeSession(
    ANDREW_EDITOR_DID,
    "editor.harrhy.xyz",
  );
  const andrewViewerSession = makeSession(
    ANDREW_VIEWER_DID,
    "viewer.harrhy.xyz",
  );
  const lukeOwnerSession = makeSession(LUKE_OWNER_DID, "luke.harrhy.xyz");
  const strangerSession = makeSession(STRANGER_DID, "stranger.harrhy.xyz");

  const andrewSite = getSiteDo("site:andrew");
  const lukeSite = getSiteDo("site:luke");
  const jackSite = getSiteDo("site:jack");

  const andrewRefPlugin = getPluginDo("site:andrew:plugin:ref");
  const lukeRefPlugin = getPluginDo("site:luke:plugin:ref");
  const jackRefPlugin = getPluginDo("site:jack:plugin:ref");

  // Operator bootstraps site memberships and enables Ref plugin on all three sites
  for (const [siteId, stub] of [
    ["andrew", andrewSite],
    ["luke", lukeSite],
    ["jack", jackSite],
  ] as const) {
    const enablePlugins = await stub.callRpc(
      siteId,
      operatorSession,
      "setSetting",
      {
        key: "plugins",
        value: JSON.stringify(["ref", "contact-form", "guestbook"]),
      },
    );
    assert.equal(enablePlugins.ok, true);

    const seedPage = await stub.callRpc(siteId, operatorSession, "savePage", {
      rkey: "home",
      path: "home",
      title: `${siteId} Home`,
      content: `# Welcome to ${siteId}`,
      visibility: "public",
    });
    assert.equal(seedPage.ok, true);

    const seedPrivate = await stub.callRpc(
      siteId,
      operatorSession,
      "savePage",
      {
        rkey: "draft-notes",
        path: "draft-notes",
        title: `${siteId} Secret Draft`,
        content: `Confidential draft for ${siteId}`,
        visibility: "private",
      },
    );
    assert.equal(seedPrivate.ok, true);
  }

  // Grant site-scoped roles on `andrew` and `luke`
  assert.equal(
    (
      await andrewSite.callRpc("andrew", operatorSession, "upsertMember", {
        did: ANDREW_OWNER_DID,
        handle: andrewOwnerSession.handle,
        role: "owner",
      })
    ).ok,
    true,
  );
  assert.equal(
    (
      await andrewSite.callRpc("andrew", andrewOwnerSession, "upsertMember", {
        did: ANDREW_EDITOR_DID,
        handle: andrewEditorSession.handle,
        role: "editor",
      })
    ).ok,
    true,
  );
  assert.equal(
    (
      await andrewSite.callRpc("andrew", andrewOwnerSession, "upsertMember", {
        did: ANDREW_VIEWER_DID,
        handle: andrewViewerSession.handle,
        role: "viewer",
      })
    ).ok,
    true,
  );
  assert.equal(
    (
      await lukeSite.callRpc("luke", operatorSession, "upsertMember", {
        did: LUKE_OWNER_DID,
        handle: lukeOwnerSession.handle,
        role: "owner",
      })
    ).ok,
    true,
  );

  // Seed one asset and one Ref board on `andrew` as editor
  await andrewBucket.put("cue.mp3", new Uint8Array([1, 2, 3, 4]), {
    httpMetadata: { contentType: "audio/mpeg" },
  });
  assert.equal(
    (
      await andrewSite.callRpc("andrew", andrewEditorSession, "registerAsset", {
        name: "cue.mp3",
        mimeType: "audio/mpeg",
        sizeBytes: 4,
        r2Key: "cue.mp3",
        uploadedAt: "2026-12-26T00:00:00Z",
      })
    ).ok,
    true,
  );
  const seededBoardRpc = await andrewRefPlugin.callRpc(
    "andrew",
    "ref",
    andrewEditorSession,
    "createBoard",
    { title: "Film Cues" },
  );
  assert.equal(seededBoardRpc.ok, true);
  const seededBoardId = (seededBoardRpc.result as { id: string }).id;

  async function cmsFetch(
    session: PdsSession | null,
    path: string,
    init?: RequestInit,
  ): Promise<Response> {
    const hub = createHubContext(env);
    const cms = createTeaCmsRouter(buildTeaCmsDeps(hub));
    const headers = new Headers(init?.headers);
    if (session) {
      headers.set("Cookie", await hostCookieFor(session));
    }
    return cms.fetch(
      new Request(new URL(path, "https://teacms.harrhy.xyz"), {
        ...init,
        headers,
      }),
    );
  }

  async function publicSiteFetch(
    siteId: "andrew" | "luke" | "jack",
    session: PdsSession | null,
    path: string,
  ): Promise<Response> {
    const hub = createHubContext(env);
    const pub = createPublicSiteRouter(siteId, buildTeaCmsDeps(hub));
    const headers = new Headers();
    if (session) {
      headers.set("Cookie", await hostCookieFor(session));
    }
    return pub.fetch(
      new Request(new URL(path, `https://${siteId}.harrhy.xyz`), { headers }),
    );
  }

  function makeRealRefActionContext(
    siteId: "andrew" | "luke" | "jack",
    session: PdsSession,
    request: Request,
  ): SitePluginAdminContext {
    const hub = createHubContext(env);
    const deps = buildTeaCmsDeps(hub);
    return {
      request,
      url: new URL(request.url),
      siteId,
      siteIds: [siteId],
      session,
      localDomain: "harrhy.xyz",
      sitePublicOrigin: `https://${siteId}.harrhy.xyz`,
      authOrigin: "https://auth.harrhy.xyz",
      orb: hub.plugins.getClient(siteId, "ref"),
      uploadSiteAsset: async (file, folder) => {
        const res = await deps.uploadSiteAssetToR2(
          siteId,
          session,
          file,
          folder,
        );
        if (!res.ok) return { ok: false, status: res.status, error: res.error };
        const asset = res.asset as { name: string; url: string; size: number };
        return {
          ok: true,
          status: 200,
          asset: {
            name: asset.name,
            url: asset.url,
            mimeType: file.type,
            sizeBytes: asset.size,
          },
        };
      },
    };
  }

  const fakeUnfurlFetch = (async () =>
    new Response(
      `<!doctype html><html><head><meta property="og:title" content="Preview" /></head></html>`,
      { status: 200, headers: { "Content-Type": "text/html" } },
    )) as unknown as typeof fetch;

  // ── 1A. Site `viewer` on `andrew` ─────────────────────────────────────
  // Viewer CAN read pages, assets, Ref board UI, and private pages on `andrew`
  const viewerAccess = await andrewSite.checkAccess(
    "andrew",
    ANDREW_VIEWER_DID,
  );
  assert.deepEqual(viewerAccess, { read: true, write: false });

  const viewerPickerRpc = await andrewSite.callRpc(
    "andrew",
    andrewViewerSession,
    "listPickerAssets",
    {},
  );
  assert.equal(viewerPickerRpc.ok, true);

  assert.equal(
    (await cmsFetch(andrewViewerSession, "/andrew/edit/home")).status,
    200,
  );
  assert.equal(
    (await cmsFetch(andrewViewerSession, "/andrew/assets")).status,
    200,
  );
  assert.equal(
    (await cmsFetch(andrewViewerSession, "/andrew/plugins/ref/boards")).status,
    200,
  );
  assert.equal(
    (await publicSiteFetch("andrew", andrewViewerSession, "/draft-notes"))
      .status,
    200,
  );
  // Stranger & anonymous cannot read `andrew` private page
  assert.equal(
    (await publicSiteFetch("andrew", strangerSession, "/draft-notes")).status,
    403,
  );
  assert.equal(
    (await publicSiteFetch("andrew", null, "/draft-notes")).status,
    303,
  );

  // Viewer CANNOT invoke any SiteOrb write method on `andrew`
  const viewerForbiddenSiteOps: Array<[string, Record<string, unknown>]> = [
    [
      "savePage",
      { rkey: "hack", path: "hack", title: "Hack", content: "nope" },
    ],
    ["movePage", { fromRkey: "home", toPath: "moved-home" }],
    ["deletePage", { rkey: "home" }],
    ["clearPages", {}],
    [
      "registerAsset",
      {
        name: "evil.png",
        mimeType: "image/png",
        sizeBytes: 10,
        r2Key: "evil.png",
        uploadedAt: "2026-12-26T00:00:00Z",
      },
    ],
    ["deleteAsset", { name: "cue.mp3" }],
    ["renameAsset", { fromName: "cue.mp3", toName: "stolen.mp3" }],
    ["clearAssets", {}],
    ["setSetting", { key: "theme_tokens", value: "{}" }],
    ["setSetting", { key: "quota_bytes", value: String(10 * 1024 * 1024) }],
    [
      "upsertMember",
      {
        did: ANDREW_VIEWER_DID,
        handle: andrewViewerSession.handle,
        role: "owner",
      },
    ],
    ["removeMember", { did: ANDREW_EDITOR_DID }],
  ];

  for (const [method, arg] of viewerForbiddenSiteOps) {
    const rpc = await andrewSite.callRpc(
      "andrew",
      andrewViewerSession,
      method,
      arg,
    );
    assert.equal(
      rpc.ok,
      false,
      `Expected viewer SiteOrb.callRpc(${method}) to fail`,
    );
    if (!rpc.ok) assert.equal(rpc.status, 403);

    await assert.rejects(
      () =>
        andrewSite.invokeOrb(
          method,
          arg,
          {
            did: ANDREW_VIEWER_DID,
            handle: andrewViewerSession.handle,
            channel: "cli",
          },
          "site:andrew",
        ),
      OrbAuthError,
      `Expected viewer SiteOrb.invokeOrb(${method}) to throw OrbAuthError`,
    );
  }

  // Viewer upload via HTTP POST /api/site/assets/upload?site=andrew -> 403
  const viewerUploadForm = new FormData();
  viewerUploadForm.set(
    "file",
    new File([new Uint8Array([1, 2, 3])], "viewer.png", { type: "image/png" }),
  );
  assert.equal(
    (
      await cmsFetch(
        andrewViewerSession,
        "/api/site/assets/upload?site=andrew",
        {
          method: "POST",
          body: viewerUploadForm,
        },
      )
    ).status,
    403,
  );

  // Viewer CANNOT POST to Ref plugin mutations (`createBoard`, `renameBoard`, `deleteBoard`, `upsertNode`, `refreshLinkPreview`)
  const refUrl = "https://teacms.harrhy.xyz/andrew/plugins/ref/boards";
  const viewerFormIntents: Array<Record<string, string>> = [
    { intent: "createBoard", title: "Viewer Board" },
    { intent: "renameBoard", id: seededBoardId, title: "Viewer Renamed" },
    { intent: "deleteBoard", id: seededBoardId },
  ];
  for (const fields of viewerFormIntents) {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);

    // 1. Through full TeaCMS HTTP router
    const routerRes = await cmsFetch(
      andrewViewerSession,
      "/andrew/plugins/ref/boards",
      { method: "POST", body: fd },
    );
    assert.equal(
      routerRes.status,
      403,
      `Expected 403 on HTTP POST Ref ${fields.intent} by viewer`,
    );

    // 2. Directly through handleRefPluginAction backed by real PluginOrbObject
    const fdDirect = new FormData();
    for (const [k, v] of Object.entries(fields)) fdDirect.set(k, v);
    const directReq = new Request(refUrl, { method: "POST", body: fdDirect });
    const directRes = await handleRefPluginAction(
      makeRealRefActionContext("andrew", andrewViewerSession, directReq),
      fakeUnfurlFetch,
    );
    assert.equal(
      directRes.status,
      403,
      `Expected 403 on direct handleRefPluginAction(${fields.intent}) by viewer`,
    );
  }

  const viewerJsonPayloads: Array<Record<string, unknown>> = [
    { intent: "renameBoard", id: seededBoardId, title: "Hijacked JSON" },
    {
      intent: "upsertNode",
      boardId: seededBoardId,
      node: {
        id: "evil-node",
        type: "text",
        x: 0,
        y: 0,
        width: 200,
        height: 120,
        text: "viewer write",
      },
    },
    {
      intent: "refreshLinkPreview",
      boardId: seededBoardId,
      url: "https://example.com/article",
    },
  ];
  for (const payload of viewerJsonPayloads) {
    const routerRes = await cmsFetch(
      andrewViewerSession,
      "/andrew/plugins/ref/boards",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
    );
    assert.equal(
      routerRes.status,
      403,
      `Expected 403 on HTTP JSON POST Ref ${String(payload.intent)} by viewer`,
    );

    const directReq = new Request(refUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const directRes = await handleRefPluginAction(
      makeRealRefActionContext("andrew", andrewViewerSession, directReq),
      fakeUnfurlFetch,
    );
    assert.equal(
      directRes.status,
      403,
      `Expected 403 on direct JSON handleRefPluginAction(${String(payload.intent)}) by viewer`,
    );
  }

  // Direct PluginOrbObject RPC & invokeOrb also block viewer
  for (const [method, arg] of [
    ["createBoard", { title: "Blocked" }],
    ["renameBoard", { id: seededBoardId, title: "Blocked" }],
    ["deleteBoard", { id: seededBoardId }],
    [
      "upsertNode",
      {
        boardId: seededBoardId,
        node: { type: "text", x: 0, y: 0, width: 200, height: 100, text: "x" },
      },
    ],
    [
      "upsertLinkPreview",
      { url: "https://example.com", title: "Blocked Preview" },
    ],
  ] as const) {
    const rpc = await andrewRefPlugin.callRpc(
      "andrew",
      "ref",
      andrewViewerSession,
      method,
      arg,
    );
    assert.equal(rpc.ok, false);
    assert.equal(rpc.status, 403);

    await assert.rejects(
      () =>
        andrewRefPlugin.invokeOrb(
          method,
          arg,
          {
            did: ANDREW_VIEWER_DID,
            handle: andrewViewerSession.handle,
            channel: "cli",
          },
          "site:andrew:plugin:ref",
        ),
      OrbAuthError,
    );
  }

  // Confirm `andrew` Ref board was completely untouched by viewer attempts
  const refViewsAfterViewer = await andrewRefPlugin.readViews("ref");
  assert.equal((refViewsAfterViewer.boards as RefBoardRow[]).length, 1);
  assert.equal(
    (refViewsAfterViewer.boards as RefBoardRow[])[0]?.title,
    "Film Cues",
  );
  assert.equal((refViewsAfterViewer.nodes as RefNodeRow[]).length, 0);

  // ── 1B. Site `editor` on `andrew` ─────────────────────────────────────
  // Editor CAN savePage and edit `andrew`'s Ref boards
  const editorSavePage = await andrewSite.callRpc(
    "andrew",
    andrewEditorSession,
    "savePage",
    {
      rkey: "scores",
      path: "scores",
      title: "Orchestral Scores",
      content: "New cue sheet.",
      visibility: "public",
    },
  );
  assert.equal(editorSavePage.ok, true);

  const editorUpsertNodeRes = await cmsFetch(
    andrewEditorSession,
    "/andrew/plugins/ref/boards",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        intent: "upsertNode",
        boardId: seededBoardId,
        unfurl: false,
        node: {
          id: "editor-note-1",
          type: "text",
          x: 40,
          y: 60,
          width: 240,
          height: 140,
          text: "Strings motif",
        },
      }),
    },
  );
  assert.equal(editorUpsertNodeRes.status, 200);
  assert.equal(
    ((await andrewRefPlugin.readViews("ref")).nodes as RefNodeRow[]).length,
    1,
  );

  // Editor CANNOT upsertMember, removeMember, clearPages, clearAssets, or setSetting (including quota_bytes!)
  const editorOwnerOnlyOps: Array<[string, Record<string, unknown>]> = [
    [
      "upsertMember",
      {
        did: ANDREW_EDITOR_DID,
        handle: andrewEditorSession.handle,
        role: "owner",
      },
    ],
    [
      "upsertMember",
      { did: STRANGER_DID, handle: strangerSession.handle, role: "viewer" },
    ],
    ["removeMember", { did: ANDREW_VIEWER_DID }],
    ["clearPages", {}],
    ["clearAssets", {}],
    ["setSetting", { key: "quota_bytes", value: String(999 * 1024 * 1024) }],
    ["setSetting", { key: "theme_tokens", value: '{"accent":"#ff0000"}' }],
  ];
  for (const [method, arg] of editorOwnerOnlyOps) {
    const rpc = await andrewSite.callRpc(
      "andrew",
      andrewEditorSession,
      method,
      arg,
    );
    assert.equal(
      rpc.ok,
      false,
      `Expected editor SiteOrb.callRpc(${method}) to fail`,
    );
    if (!rpc.ok) assert.equal(rpc.status, 403);
  }

  // Editor CANNOT touch `luke` or `jack` (cross-site isolation across SiteOrb, PluginOrb, CMS router, and private site pages)
  for (const [otherSiteId, otherSiteStub, otherRefStub] of [
    ["luke", lukeSite, lukeRefPlugin],
    ["jack", jackSite, jackRefPlugin],
  ] as const) {
    const crossPage = await otherSiteStub.callRpc(
      otherSiteId,
      andrewEditorSession,
      "savePage",
      {
        rkey: "intrusion",
        path: "intrusion",
        title: "Intrusion",
        content: "cross-site write",
      },
    );
    assert.equal(crossPage.ok, false);
    if (!crossPage.ok) assert.equal(crossPage.status, 403);

    const crossRef = await otherRefStub.callRpc(
      otherSiteId,
      "ref",
      andrewEditorSession,
      "createBoard",
      { title: "Cross-Site Board" },
    );
    assert.equal(crossRef.ok, false);
    assert.equal(crossRef.status, 403);

    assert.equal(
      (await cmsFetch(andrewEditorSession, `/${otherSiteId}/edit/home`)).status,
      403,
    );
    assert.equal(
      (await cmsFetch(andrewEditorSession, `/${otherSiteId}/assets`)).status,
      403,
    );
    assert.equal(
      (
        await cmsFetch(
          andrewEditorSession,
          `/${otherSiteId}/plugins/ref/boards`,
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await cmsFetch(
          andrewEditorSession,
          `/${otherSiteId}/plugins/ref/boards`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              intent: "createBoard",
              title: "Cross-site",
            }),
          },
        )
      ).status,
      403,
    );
    assert.equal(
      (await publicSiteFetch(otherSiteId, andrewEditorSession, "/draft-notes"))
        .status,
      403,
    );
  }

  // ── 1C. Site `owner` on `andrew` ──────────────────────────────────────
  // Owner CAN upsertMember / removeMember and update normal settings on `andrew`
  const tempGuestDid = "did:plc:tempguest";
  assert.equal(
    (
      await andrewSite.callRpc("andrew", andrewOwnerSession, "upsertMember", {
        did: tempGuestDid,
        handle: "guest.harrhy.xyz",
        role: "viewer",
      })
    ).ok,
    true,
  );
  assert.ok(await andrewSite.getMember("andrew", tempGuestDid));
  assert.equal(
    (
      await andrewSite.callRpc("andrew", andrewOwnerSession, "removeMember", {
        did: tempGuestDid,
      })
    ).ok,
    true,
  );
  assert.equal(await andrewSite.getMember("andrew", tempGuestDid), null);

  assert.equal(
    (
      await andrewSite.callRpc("andrew", andrewOwnerSession, "setSetting", {
        key: "theme_tokens",
        value: '{"radius":"0px"}',
      })
    ).ok,
    true,
  );

  // Owner CANNOT change `quota_bytes` (operator-only, including case/whitespace variants!)
  for (const quotaKey of ["quota_bytes", " quota_bytes ", "QUOTA_BYTES"]) {
    const quotaAttempt = await andrewSite.callRpc(
      "andrew",
      andrewOwnerSession,
      "setSetting",
      {
        key: quotaKey,
        value: String(1024 * 1024 * 1024),
      },
    );
    assert.equal(
      quotaAttempt.ok,
      false,
      `Expected owner setSetting(${JSON.stringify(quotaKey)}) to be blocked`,
    );
    if (!quotaAttempt.ok) assert.equal(quotaAttempt.status, 403);
  }
  assert.equal(
    (await andrewSite.getViews("andrew")).settings.quota_bytes,
    undefined,
  );

  // Owner trying to add/demote OPERATOR_DID as "viewer" cannot strip operator's owner/operator privileges
  await andrewSite.callRpc("andrew", andrewOwnerSession, "upsertMember", {
    did: OPERATOR_DID,
    handle: operatorSession.handle,
    role: "viewer",
  });
  assert.deepEqual(await andrewSite.checkAccess("andrew", OPERATOR_DID), {
    read: true,
    write: true,
  });
  assert.equal(
    (
      await andrewSite.callRpc("andrew", operatorSession, "setSetting", {
        key: "quota_bytes",
        value: String(300 * 1024 * 1024),
      })
    ).ok,
    true,
  );

  // Owner on `andrew` CANNOT touch `luke` or `jack`
  for (const [otherSiteId, otherSiteStub, otherRefStub] of [
    ["luke", lukeSite, lukeRefPlugin],
    ["jack", jackSite, jackRefPlugin],
  ] as const) {
    for (const [method, arg] of [
      [
        "savePage",
        { rkey: "pwn", path: "pwn", title: "Pwn", content: "blocked" },
      ],
      [
        "upsertMember",
        {
          did: ANDREW_OWNER_DID,
          handle: andrewOwnerSession.handle,
          role: "owner",
        },
      ],
      ["removeMember", { did: LUKE_OWNER_DID }],
      ["clearPages", {}],
    ] as const) {
      const res = await otherSiteStub.callRpc(
        otherSiteId,
        andrewOwnerSession,
        method,
        arg,
      );
      assert.equal(res.ok, false);
      if (!res.ok) assert.equal(res.status, 403);
    }

    const refRes = await otherRefStub.callRpc(
      otherSiteId,
      "ref",
      andrewOwnerSession,
      "createBoard",
      { title: "Owner Cross-Site" },
    );
    assert.equal(refRes.ok, false);
    assert.equal(refRes.status, 403);

    assert.equal(
      (await cmsFetch(andrewOwnerSession, `/${otherSiteId}/edit/home`)).status,
      403,
    );
    assert.equal(
      (await publicSiteFetch(otherSiteId, andrewOwnerSession, "/draft-notes"))
        .status,
      403,
    );
  }
});

// ── 2. Lists (ListsOrb) ─────────────────────────────────────────────────

test("2. Lists (ListsOrb): per-list scoping, role boundaries, campaign ID hijack defense, and private lists", async () => {
  resetListsSignupRateLimits();
  let currentSession: PdsSession | null = null;
  const outbox = createListsOutboxMailer();
  const store = await createListsStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    {
      operatorDid: OPERATOR_DID,
      mailer: outbox,
    },
  );

  const router = createListsRouter(
    store,
    {
      getSession: async () => currentSession,
      getSessionSecret: () => SESSION_SECRET,
      getAuthOrigin: () => "https://auth.harrhy.xyz",
    },
    { adminPassword: ADMIN_TOKEN },
  );

  async function listsFetch(
    session: PdsSession | null,
    path: string,
    init?: RequestInit,
  ): Promise<Response> {
    currentSession = session;
    return router.fetch(
      new Request(new URL(path, "https://lists.harrhy.xyz"), init),
    );
  }

  // Operator creates `alpha`, `beta`, and private `vault` (`public_signup = 0`)
  await store.upsertList(OPERATOR_DID, {
    listId: "alpha",
    name: "Alpha Dispatch",
    fromEmail: "alpha@harrhy.xyz",
    fromName: "Alpha",
    publicSignup: true,
  });
  await store.upsertList(OPERATOR_DID, {
    listId: "beta",
    name: "Beta Dispatch",
    fromEmail: "beta@harrhy.xyz",
    fromName: "Beta",
    publicSignup: true,
  });
  await store.upsertList(OPERATOR_DID, {
    listId: "vault",
    name: "Private Vault List",
    fromEmail: "vault@harrhy.xyz",
    fromName: "Vault",
    publicSignup: false,
  });

  // Seed subscribers & draft campaigns on `alpha`, `beta`, and `vault`
  const alphaSub = await store.subscribe("alpha", {
    email: "alice@alpha.example",
    confirmBaseUrl: "https://lists.harrhy.xyz",
    skipConfirmation: true,
  });
  const betaSub = await store.subscribe("beta", {
    email: "bob@beta.example",
    confirmBaseUrl: "https://lists.harrhy.xyz",
    skipConfirmation: true,
  });
  const vaultSub = await store.subscribe("vault", {
    email: "vip@vault.example",
    confirmBaseUrl: "https://lists.harrhy.xyz",
    skipConfirmation: true,
  });

  const alphaExistingDraft = store.draftCampaign(OPERATOR_DID, {
    listId: "alpha",
    subject: "Alpha Seed Draft",
    body: "Initial alpha draft",
  });
  const betaExistingDraft = store.draftCampaign(OPERATOR_DID, {
    listId: "beta",
    subject: "Beta Confidential Draft",
    body: "Do not let alpha sender hijack this campaign!",
  });

  // Grant scoped roles:
  // - ALPHA_SUB_MGR_DID gets `list:alpha#manage_subscribers`
  // - ALPHA_SENDER_DID gets `list:alpha#send_campaigns`
  store.grantAccess(OPERATOR_DID, {
    subjectDid: ALPHA_SUB_MGR_DID,
    relation: "manage_subscribers",
    listId: "alpha",
  });
  store.grantAccess(OPERATOR_DID, {
    subjectDid: ALPHA_SENDER_DID,
    relation: "send_campaigns",
    listId: "alpha",
  });

  const alphaSubMgrSession = makeSession(
    ALPHA_SUB_MGR_DID,
    "submgr.harrhy.xyz",
  );
  const alphaSenderSession = makeSession(ALPHA_SENDER_DID, "sender.harrhy.xyz");
  const strangerSession = makeSession(STRANGER_DID, "stranger.harrhy.xyz");

  // ── 2A. Actor with `list:alpha#manage_subscribers` ────────────────────
  const subMgrSnap = store.manageSnapshot(ALPHA_SUB_MGR_DID);
  assert.deepEqual(
    subMgrSnap.lists.map((l) => l.list_id),
    ["alpha"],
    "alpha#manage_subscribers must only see list:alpha in manageSnapshot",
  );
  assert.deepEqual(
    subMgrSnap.subscriptions.map((s) => s.email),
    ["alice@alpha.example"],
  );
  assert.ok(subMgrSnap.campaigns.every((c) => c.list_id === "alpha"));
  assert.deepEqual(subMgrSnap.access, []);
  assert.ok(subMgrSnap.audit.every((a) => a.list_id === "alpha"));

  // CAN delete subscribers on `alpha` (and re-add via skipConfirmation on `alpha`)
  const deletedAlpha = await store.deleteSubscription(
    ALPHA_SUB_MGR_DID,
    alphaSub.subscriptionId,
  );
  assert.equal(deletedAlpha.deleted, true);
  await store.invoke(
    "subscribe",
    {
      listId: "alpha",
      email: "alice2@alpha.example",
      skipConfirmation: true,
    },
    { did: ALPHA_SUB_MGR_DID, channel: "cli" },
  );

  // CANNOT draft or send campaigns on `alpha`
  assert.throws(
    () =>
      store.draftCampaign(ALPHA_SUB_MGR_DID, {
        listId: "alpha",
        subject: "Unauthorized Campaign",
        body: "No send_campaigns tuple",
      }),
    OrbAuthError,
  );
  await assert.rejects(
    () =>
      store.sendCampaign(ALPHA_SUB_MGR_DID, {
        campaignId: alphaExistingDraft.campaign_id,
        confirmSend: true,
      }),
    OrbAuthError,
  );
  assert.equal(
    (
      await listsFetch(alphaSubMgrSession, "/manage/action", {
        method: "POST",
        body: new URLSearchParams({
          intent: "send_campaign",
          campaign_id: alphaExistingDraft.campaign_id,
          confirm_send: "on",
        }),
      })
    ).status,
    403,
  );

  // CANNOT view or mutate `list:beta`
  assert.throws(
    () => store.manageSnapshot(ALPHA_SUB_MGR_DID, "beta"),
    OrbAuthError,
  );
  assert.equal(
    (await listsFetch(alphaSubMgrSession, "/manage?list=beta")).status,
    403,
  );
  await assert.rejects(
    () => store.deleteSubscription(ALPHA_SUB_MGR_DID, betaSub.subscriptionId),
    OrbAuthError,
  );
  await assert.rejects(
    () =>
      store.invoke(
        "subscribe",
        {
          listId: "beta",
          email: "sneak@beta.example",
          skipConfirmation: true,
        },
        { did: ALPHA_SUB_MGR_DID, channel: "cli" },
      ),
    OrbAuthError,
  );
  await assert.rejects(
    () =>
      store.importSubscriptions(ALPHA_SUB_MGR_DID, {
        subscriptions: [{ listId: "beta", email: "import@beta.example" }],
      }),
    OrbAuthError,
  );

  // CANNOT call `upsertList`, `grantAccess`, `revokeAccess`, or `syncAllToNightmail`
  await assert.rejects(
    () =>
      store.upsertList(ALPHA_SUB_MGR_DID, {
        listId: "rogue",
        name: "Rogue",
        fromEmail: "rogue@harrhy.xyz",
        fromName: "Rogue",
      }),
    OrbAuthError,
  );
  assert.throws(
    () =>
      store.grantAccess(ALPHA_SUB_MGR_DID, {
        subjectDid: ALPHA_SUB_MGR_DID,
        relation: "send_campaigns",
        listId: "alpha",
      }),
    OrbAuthError,
  );
  assert.throws(
    () =>
      store.revokeAccess(ALPHA_SUB_MGR_DID, {
        subjectDid: ALPHA_SENDER_DID,
        relation: "send_campaigns",
        listId: "alpha",
      }),
    OrbAuthError,
  );
  await assert.rejects(
    () => store.syncAllToNightmail(ALPHA_SUB_MGR_DID, "alpha"),
    OrbAuthError,
  );
  // Spoofing the internal "system:admin-sync" sentinel over Orb RPC invoke is rejected
  await assert.rejects(
    () =>
      store.invoke(
        "syncAllToNightmail",
        {},
        { did: "system:admin-sync", channel: "rpc" },
      ),
    OrbAuthError,
  );

  // ── 2B. Actor with `list:alpha#send_campaigns` ────────────────────────
  // CAN draft & send campaigns on `alpha`
  const senderDraft = store.draftCampaign(ALPHA_SENDER_DID, {
    listId: "alpha",
    subject: "Alpha Issue #1",
    body: "Hello Alpha readers!",
  });
  assert.equal(senderDraft.list_id, "alpha");
  const sentAlpha = await store.sendCampaign(ALPHA_SENDER_DID, {
    campaignId: senderDraft.campaign_id,
    confirmSend: true,
  });
  assert.equal(sentAlpha.state, "sent");

  // `send_campaigns`-only actor does NOT see subscriber PII on `alpha`, and cannot delete subscribers
  const senderSnap = store.manageSnapshot(ALPHA_SENDER_DID);
  assert.deepEqual(senderSnap.subscriptions, []);
  await assert.rejects(
    () =>
      store.deleteSubscription(
        ALPHA_SENDER_DID,
        store.manageSnapshot(OPERATOR_DID, "alpha").subscriptions[0]!
          .subscription_id,
      ),
    OrbAuthError,
  );

  // CANNOT draft or send a campaign for `beta`
  assert.throws(
    () =>
      store.draftCampaign(ALPHA_SENDER_DID, {
        listId: "beta",
        subject: "Beta Intrusion",
        body: "Should fail",
      }),
    OrbAuthError,
  );
  await assert.rejects(
    () =>
      store.sendCampaign(ALPHA_SENDER_DID, {
        campaignId: betaExistingDraft.campaign_id,
        confirmSend: true,
      }),
    OrbAuthError,
  );

  // ADVERSARIAL: CANNOT hijack an existing `beta` campaign ID by passing `listId: "alpha"`!
  assert.throws(
    () =>
      store.draftCampaign(ALPHA_SENDER_DID, {
        campaignId: betaExistingDraft.campaign_id,
        listId: "alpha",
        subject: "Hijacked Beta Campaign",
        body: "Reassigned to alpha so I can edit/send it!",
      }),
    OrbAuthError,
  );
  await assert.rejects(
    () =>
      store.invoke(
        "draftCampaign",
        {
          campaignId: betaExistingDraft.campaign_id,
          listId: "alpha",
          subject: "Hijacked via RPC",
          body: "Blocked",
        },
        { did: ALPHA_SENDER_DID, channel: "cli" },
      ),
    OrbAuthError,
  );
  const httpHijackRes = await listsFetch(alphaSenderSession, "/manage/action", {
    method: "POST",
    body: new URLSearchParams({
      intent: "draft_campaign",
      campaign_id: betaExistingDraft.campaign_id,
      list_id: "alpha",
      subject: "Hijacked via HTTP",
      body: "Blocked",
    }),
  });
  assert.equal(httpHijackRes.status, 403);

  // Verify `betaExistingDraft` in SQLite was NOT reassigned or modified
  const untouchedBetaDraft = store
    .manageSnapshot(OPERATOR_DID, "beta")
    .campaigns.find((c) => c.campaign_id === betaExistingDraft.campaign_id)!;
  assert.equal(untouchedBetaDraft.list_id, "beta");
  assert.equal(untouchedBetaDraft.subject, "Beta Confidential Draft");

  // ── 2C. Non-superadmin self-grant & private (`public_signup = 0`) list isolation
  for (const actorDid of [STRANGER_DID, ALPHA_SUB_MGR_DID, ALPHA_SENDER_DID]) {
    for (const rel of [
      "superadmin",
      "admin",
      "manage_subscribers",
      "send_campaigns",
    ]) {
      assert.throws(
        () =>
          store.grantAccess(actorDid, {
            subjectDid: actorDid,
            relation: rel as "manage_subscribers",
            listId: null,
          }),
        OrbAuthError,
      );
      await assert.rejects(
        () =>
          store.invoke(
            "grantAccess",
            { subjectDid: actorDid, relation: rel, listId: null },
            { did: actorDid, channel: "cli" },
          ),
        (err: unknown) => err instanceof Error,
      );
    }
    assert.equal(store.capabilities(actorDid).isSuperadmin, false);

    // Private `vault` (`public_signup = 0`) cannot be discovered, subscribed to, or managed
    const visibleRpcLists = (await store.invoke(
      "listLists",
      { publicOnly: false },
      { did: actorDid, channel: "cli" },
    )) as Array<{ list_id: string }>;
    assert.equal(
      visibleRpcLists.some((l) => l.list_id === "vault"),
      false,
      `Private list 'vault' must not leak in listLists query for ${actorDid}`,
    );
    assert.equal(
      await store.invoke(
        "getList",
        { listId: "vault" },
        { did: actorDid, channel: "cli" },
      ),
      null,
    );
    await assert.rejects(
      () =>
        store.invoke(
          "subscribe",
          { listId: "vault", email: "intruder@example.com" },
          { did: actorDid, channel: "cli" },
        ),
      OrbAuthError,
    );
    await assert.rejects(
      () =>
        store.invoke(
          "subscribe",
          {
            listId: "vault",
            email: "intruder@example.com",
            skipConfirmation: true,
          },
          { did: actorDid, channel: "cli" },
        ),
      OrbAuthError,
    );
    await assert.rejects(
      () => store.deleteSubscription(actorDid, vaultSub.subscriptionId),
      OrbAuthError,
    );
    await assert.rejects(
      () =>
        store.invoke(
          "capabilities",
          { actorDid: OPERATOR_DID },
          { did: actorDid, channel: "cli" },
        ),
      OrbAuthError,
    );
  }

  assert.equal((await listsFetch(strangerSession, "/vault")).status, 404);
  assert.equal(
    (
      await listsFetch(strangerSession, "/vault/subscribe", {
        method: "POST",
        headers: { Accept: "application/json" },
        body: new URLSearchParams({ email: "intruder@example.com" }),
      })
    ).status,
    404,
  );
  assert.equal((await listsFetch(strangerSession, "/manage")).status, 403);
  assert.equal(
    (await listsFetch(alphaSubMgrSession, "/manage?list=vault")).status,
    403,
  );
});

// ── 3. Plow (PlowOrb) ───────────────────────────────────────────────────

const now = () => Date.UTC(2026, 11, 26, 18, 0, 0);

test("3. Plow (PlowOrb): public read-only WS peer vs delegated managers vs superadmin self-revoke guard", async () => {
  const mailer = createOutboxMailer(now);
  const store = await createPlowStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    {
      bootstrapSuperadminDids: [OPERATOR_DID],
    },
  );
  const plowEnv: PlowOrbEnv = {
    mailer,
    origin: "https://plow.harrhy.xyz",
    now,
    requestContext: { ip: "198.51.100.1", userAgent: "authz-matrix" },
  };

  // Seed one subscriber & one draft campaign via authorized roles
  await store.subscribe({ email: "resident@nl.example" }, plowEnv);
  const seededSub = (await store.manageSnapshot(OPERATOR_DID)).subscribers[0]!;
  const seededDraft = await store.mutate<{ campaign_id: string }>(
    OPERATOR_DID,
    "draftCampaign",
    {
      campaign_subject: "Storm Warning",
      campaign_body: "Plows deployed across St. John's.",
    },
    plowEnv,
  );

  // ── 3A. Read-only / anonymous caller (`{ did: null, readOnly: true }`) ─
  const publicWsPeer = {
    id: "ws-public-viewer",
    label: "plow-viewer",
    principal: { did: null, readOnly: true } as const,
    env: plowEnv,
  };
  const { target: wsRpcTarget, dispose: disposeWsPeer } =
    store.runtime.createRpcTarget(publicWsPeer);

  try {
    // Public read query succeeds
    const vehicles = await store.runtime.callQuery(
      { did: null, readOnly: true },
      "listLiveVehicles",
      {},
      plowEnv,
    );
    assert.deepEqual(vehicles, []);

    // Non-live views (`subscribers`, `campaigns`, `access`) are denied to public WS viewer
    for (const privateView of ["subscribers", "campaigns", "access"] as const) {
      await assert.rejects(
        () =>
          store.runtime.checkAuthorized(
            { did: null, readOnly: true },
            { kind: "view", name: privateView },
          ),
        OrbAuthError,
      );
    }

    // EVERY mutating PlowOrb operation (including `public: true` methods!) is blocked
    // when `principal` is `{ did: null, readOnly: true }` or even `{ did: OPERATOR_DID, readOnly: true }`
    const allMutatingOps: Array<[string, Record<string, unknown>]> = [
      [
        "ingestLiveSnapshot",
        { sourceId: "cbs", vehicles: [], receivedAt: now() },
      ],
      ["subscribe", { email: "ws-spam@example.com" }],
      ["confirmSubscription", { token: "a".repeat(32) }],
      ["unsubscribe", { token: "b".repeat(32) }],
      [
        "importSubscribers",
        {
          source: "legacy where-the-plow import",
          subscribers: [{ email: "imported@example.com" }],
        },
      ],
      ["deleteSubscriber", { subscriber_id: seededSub.subscriber_id }],
      [
        "draftCampaign",
        { campaign_subject: "WS Inject", campaign_body: "Nope" },
      ],
      ["sendCampaign", { campaignId: seededDraft.campaign_id }],
      ["grantPlowRole", { did: STRANGER_DID, relation: "manage_subscribers" }],
      ["revokePlowRole", { did: OPERATOR_DID, relation: "manage_subscribers" }],
    ];

    for (const [method, arg] of allMutatingOps) {
      await assert.rejects(
        () => wsRpcTarget.call(method, arg),
        OrbAuthError,
        `Expected Cap'n Web public WS peer to fail on ${method}`,
      );
      await assert.rejects(
        () =>
          store.runtime.callMethod(
            { did: null, readOnly: true },
            method as never,
            arg as never,
            plowEnv,
          ),
        OrbAuthError,
        `Expected readOnly anonymous callMethod(${method}) to fail`,
      );
      await assert.rejects(
        () =>
          store.runtime.callMethod(
            { did: OPERATOR_DID, readOnly: true },
            method as never,
            arg as never,
            plowEnv,
          ),
        OrbAuthError,
        `Expected readOnly=true to block ${method} even when a DID is present`,
      );
      await assert.rejects(
        () => store.invoke(method, arg, null, plowEnv),
        OrbAuthError,
        `Expected anonymous invoke(${method}) to fail`,
      );
    }
  } finally {
    disposeWsPeer();
  }

  // ── 3B. Delegated Plow managers vs superadmin ─────────────────────────
  await store.mutate(
    OPERATOR_DID,
    "grantPlowRole",
    { did: PLOW_SUB_MGR_DID, relation: "manage_subscribers" },
    plowEnv,
  );
  await store.mutate(
    OPERATOR_DID,
    "grantPlowRole",
    { did: PLOW_SENDER_DID, relation: "send_campaigns" },
    plowEnv,
  );

  // `manage_subscribers` delegate CANNOT draft/send campaigns, ingest live vehicles, or grant/revoke roles
  for (const [forbiddenOp, arg] of [
    ["draftCampaign", { campaign_subject: "Nope", campaign_body: "Nope" }],
    ["sendCampaign", { campaignId: seededDraft.campaign_id }],
    [
      "ingestLiveSnapshot",
      { sourceId: "cbs", vehicles: [], receivedAt: now() },
    ],
    ["grantPlowRole", { did: PLOW_SUB_MGR_DID, relation: "send_campaigns" }],
    ["grantPlowRole", { did: STRANGER_DID, relation: "manage_subscribers" }],
    ["revokePlowRole", { did: PLOW_SENDER_DID, relation: "send_campaigns" }],
  ] as const) {
    await assert.rejects(
      () => store.mutate(PLOW_SUB_MGR_DID, forbiddenOp, arg, plowEnv),
      OrbAuthError,
      `Expected PLOW_SUB_MGR_DID to be denied ${forbiddenOp}`,
    );
  }

  // `send_campaigns` delegate CANNOT import/delete subscribers, read subscriber emails, or grant/revoke roles
  const plowSenderSnap = await store.manageSnapshot(PLOW_SENDER_DID);
  assert.deepEqual(plowSenderSnap.subscribers, []);
  assert.deepEqual(plowSenderSnap.access, []);
  for (const [forbiddenOp, arg] of [
    [
      "importSubscribers",
      {
        source: "legacy where-the-plow import",
        subscribers: [{ email: "nope@example.com" }],
      },
    ],
    ["deleteSubscriber", { subscriber_id: seededSub.subscriber_id }],
    ["grantPlowRole", { did: PLOW_SENDER_DID, relation: "manage_subscribers" }],
    [
      "revokePlowRole",
      { did: PLOW_SUB_MGR_DID, relation: "manage_subscribers" },
    ],
  ] as const) {
    await assert.rejects(
      () => store.mutate(PLOW_SENDER_DID, forbiddenOp, arg, plowEnv),
      OrbAuthError,
      `Expected PLOW_SENDER_DID to be denied ${forbiddenOp}`,
    );
  }

  // Delegated manager hitting HTTP POST /manage/action cannot grant or self-escalate
  let activePlowSession: PdsSession | null = makeSession(
    PLOW_SUB_MGR_DID,
    "plowmgr.harrhy.xyz",
  );
  const plowRouter = createPlowRouter(
    {
      capabilities: (did: string) => store.capabilities(did),
      manageSnapshot: (did: string) => store.manageSnapshot(did),
      mutate: (did: string, op: string, input: Record<string, unknown>) =>
        store.mutate(did, op, input, plowEnv),
      readLive: () => store.readLive(),
      sourceStats: async () => ({
        state: {
          source_id: "cbs",
          health_state: "healthy",
          consecutive_failures: 0,
          last_poll_at: null,
          last_ok_at: null,
          last_error: null,
          vehicle_count: 0,
        },
        hotPositions: 0,
        archives: [],
      }),
    } as unknown as PlowClient,
    {
      getSession: async () => activePlowSession,
      getSessionSecret: () => SESSION_SECRET,
      getAuthOrigin: () => "https://auth.harrhy.xyz",
    },
  );

  const escalateRes = await plowRouter.fetch(
    new Request("https://plow.harrhy.xyz/manage/action", {
      method: "POST",
      headers: { Origin: "https://plow.harrhy.xyz" },
      body: new URLSearchParams({
        intent: "grant",
        did: PLOW_SUB_MGR_DID,
        relation: "send_campaigns",
      }),
    }),
  );
  assert.equal(escalateRes.status, 303);
  assert.match(
    escalateRes.headers.get("Location") ?? "",
    /error=You\+don%27t\+have\+permission/,
  );
  assert.equal(store.capabilities(PLOW_SUB_MGR_DID).sendCampaigns, false);
  assert.equal(store.capabilities(PLOW_SUB_MGR_DID).isSuperadmin, false);

  // Stranger gets 403 on Plow /manage and anonymous gets 303 bounce
  activePlowSession = makeSession(STRANGER_DID, "stranger.harrhy.xyz");
  const strangerManageRes = await plowRouter.fetch(
    new Request("https://plow.harrhy.xyz/manage"),
  );
  assert.equal(strangerManageRes.status, 403);

  activePlowSession = null;
  const anonManageRes = await plowRouter.fetch(
    new Request("https://plow.harrhy.xyz/manage"),
  );
  assert.equal(anonManageRes.status, 303);

  // `PLOW_SOURCE_PRINCIPAL_DID` can ONLY `ingestLiveSnapshot`, nothing else
  await assert.rejects(
    () =>
      store.mutate(
        PLOW_SOURCE_PRINCIPAL_DID,
        "deleteSubscriber",
        { subscriber_id: seededSub.subscriber_id },
        plowEnv,
      ),
    OrbAuthError,
  );

  // Superadmin CANNOT self-revoke (including whitespace-padded DID)
  for (const selfDid of [OPERATOR_DID, `  ${OPERATOR_DID}  `]) {
    for (const rel of ["manage_subscribers", "send_campaigns"] as const) {
      await assert.rejects(
        () =>
          store.mutate(
            OPERATOR_DID,
            "revokePlowRole",
            { did: selfDid, relation: rel },
            plowEnv,
          ),
        (err: unknown) =>
          err instanceof OrbAuthError &&
          /cannot revoke your own/i.test(err.message),
      );
    }
  }
  assert.equal(store.capabilities(OPERATOR_DID).isSuperadmin, true);
});

// ── 4. Artbin (ArtbinOrb) ───────────────────────────────────────────────

test("4. Artbin (ArtbinOrb): anonymous and non-operator DIDs blocked across every write operation & route", async () => {
  const [, , { ArtbinOrbObject }] = await doModulesPromise;
  const bucket = createMemoryMediaBucket();
  const store = await createArtbinStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { operatorDid: OPERATOR_DID },
  );

  // Seed one root folder, child folder, file, and tag as operator
  const rootFolder = store.createFolder({ name: "Quake" }, OPERATOR_DID);
  const subFolder = store.createFolder(
    { name: "Textures", parentId: rootFolder.id },
    OPERATOR_DID,
  );
  const otherFolder = store.createFolder({ name: "Archive" }, OPERATOR_DID);
  await bucket.put("quake/textures/rivet.png", new Uint8Array([1, 2, 3]), {
    httpMetadata: { contentType: "image/png" },
  });
  const seededFile = store.registerFile(
    {
      folderId: subFolder.id,
      name: "rivet.png",
      path: "quake/textures/rivet.png",
      size: 3,
    },
    OPERATOR_DID,
  );
  store.tagFile({ fileId: seededFile.id, tagName: "metal" }, OPERATOR_DID);

  // Public reads work for anonymous and non-operator callers
  assert.equal(
    ((await store.invoke("listFolders", {}, null)) as Array<{ id: string }>)
      .length,
    2,
  );
  assert.equal(
    (
      (await store.invoke("stats", {}, { did: STRANGER_DID })) as {
        all: number;
      }
    ).all,
    1,
  );

  const writeMatrix: Array<{
    op: string;
    arg: Record<string, unknown>;
    direct: (actorDid: string | null | undefined) => unknown;
  }> = [
    {
      op: "createFolder",
      arg: { name: "Unauthorized Folder" },
      direct: (actor) =>
        store.createFolder({ name: "Unauthorized Folder" }, actor),
    },
    {
      op: "updateFolder",
      arg: { id: rootFolder.id, name: "Defaced Quake" },
      direct: (actor) =>
        store.updateFolder({ id: rootFolder.id, name: "Defaced Quake" }, actor),
    },
    {
      op: "moveFolder",
      arg: { id: subFolder.id, targetParentId: otherFolder.id },
      direct: (actor) =>
        store.moveFolder(
          { id: subFolder.id, targetParentId: otherFolder.id },
          actor,
        ),
    },
    {
      op: "deleteFolder",
      arg: { id: rootFolder.id },
      direct: (actor) => store.deleteFolder({ id: rootFolder.id }, actor),
    },
    {
      op: "registerFile",
      arg: {
        folderId: subFolder.id,
        name: "injected.png",
        path: "quake/textures/injected.png",
        size: 12,
      },
      direct: (actor) =>
        store.registerFile(
          {
            folderId: subFolder.id,
            name: "injected.png",
            path: "quake/textures/injected.png",
            size: 12,
          },
          actor,
        ),
    },
    {
      op: "updateFile",
      arg: { id: seededFile.id, name: "defaced.png" },
      direct: (actor) =>
        store.updateFile({ id: seededFile.id, name: "defaced.png" }, actor),
    },
    {
      op: "deleteFile",
      arg: { id: seededFile.id },
      direct: (actor) => store.deleteFile({ id: seededFile.id }, actor),
    },
    {
      op: "createTag",
      arg: { name: "spam-tag" },
      direct: (actor) => store.createTag({ name: "spam-tag" }, actor),
    },
    {
      op: "tagFile",
      arg: { fileId: seededFile.id, tagName: "graffiti" },
      direct: (actor) =>
        store.tagFile({ fileId: seededFile.id, tagName: "graffiti" }, actor),
    },
    {
      op: "untagFile",
      arg: { fileId: seededFile.id, tagSlug: "metal" },
      direct: (actor) =>
        store.untagFile({ fileId: seededFile.id, tagSlug: "metal" }, actor),
    },
  ];

  // Test anonymous (`undefined`, `null`, `""`) AND authenticated non-operators (including owners/managers of other apps!)
  const unauthorizedActors: Array<string | null | undefined> = [
    undefined,
    null,
    "",
    "   ",
    STRANGER_DID,
    ANDREW_OWNER_DID,
    ALPHA_SUB_MGR_DID,
    PLOW_SUB_MGR_DID,
  ];

  for (const entry of writeMatrix) {
    for (const actor of unauthorizedActors) {
      assert.throws(
        () => entry.direct(actor),
        OrbAuthError,
        `Expected ArtbinStore.${entry.op} to throw OrbAuthError for actor=${String(actor)}`,
      );

      const principal: OrbInvokePrincipal | null =
        typeof actor === "string" ? { did: actor, channel: "cli" } : null;
      await assert.rejects(
        () => store.invoke(entry.op, entry.arg, principal),
        OrbAuthError,
        `Expected ArtbinStore.invoke(${entry.op}) to reject actor=${String(actor)}`,
      );
      await assert.rejects(
        () =>
          store.runtime.callMethod(
            principal,
            entry.op as never,
            entry.arg as never,
          ),
        OrbAuthError,
        `Expected ArtbinOrb runtime.callMethod(${entry.op}) to reject actor=${String(actor)}`,
      );
    }
  }

  // Also verify Durable Object `ArtbinOrbObject` fails closed when called without actorDid or with non-operator
  const artbinDo = new ArtbinOrbObject(
    makeDoState("artbin", createNodeSqlStorage(new DatabaseSync(":memory:"))),
    {
      ORBIT_HUB_OWNER_DID: OPERATOR_DID,
    } as unknown as HubEnv,
  );
  await assert.rejects(
    () => artbinDo.createFolder({ name: "No Actor" }),
    OrbAuthError,
  );
  await assert.rejects(
    () => artbinDo.createFolder({ name: "Wrong Actor" }, ANDREW_OWNER_DID),
    OrbAuthError,
  );

  // Also verify HTTP router blocks anonymous (401) and non-operator (403) across every POST action
  let activeSession: PdsSession | null = null;
  const router = createArtbinRouter(store, {
    bucket: bucket as unknown as ArtbinBucketLike,
    readSession: async () => activeSession,
    getSessionSecret: () => SESSION_SECRET,
    getAuthOrigin: () => "https://auth.harrhy.xyz",
    operatorDid: OPERATOR_DID,
    operatorToken: ADMIN_TOKEN,
  });

  const makeHttpMutations = (): Array<{ path: string; form: FormData }> => {
    const createRoot = new FormData();
    createRoot.set("name", "Root Hack");

    const moveSub = new FormData();
    moveSub.set("action", "move-folder");
    moveSub.set("targetParentId", otherFolder.id);

    const renameRoot = new FormData();
    renameRoot.set("action", "update-folder");
    renameRoot.set("name", "Renamed");

    const deleteRoot = new FormData();
    deleteRoot.set("action", "delete-folder");

    const tagFileForm = new FormData();
    tagFileForm.set("action", "tag");
    tagFileForm.set("tagName", "hacked");

    const untagFileForm = new FormData();
    untagFileForm.set("action", "untag");
    untagFileForm.set("tagSlug", "metal");

    const deleteFileForm = new FormData();
    deleteFileForm.set("action", "delete-file");

    const apiUploadForm = new FormData();
    apiUploadForm.set("folderSlug", "quake/textures");
    apiUploadForm.set(
      "file",
      new File([new Uint8Array([9])], "evil.png", { type: "image/png" }),
    );

    return [
      { path: "/folders", form: createRoot },
      { path: "/folder/quake/textures", form: moveSub },
      { path: "/folder/quake", form: renameRoot },
      { path: "/folder/quake", form: deleteRoot },
      { path: "/file/quake/textures/rivet.png", form: tagFileForm },
      { path: "/file/quake/textures/rivet.png", form: untagFileForm },
      { path: "/file/quake/textures/rivet.png", form: deleteFileForm },
      { path: "/api/upload", form: apiUploadForm },
    ];
  };

  activeSession = null;
  for (const m of makeHttpMutations()) {
    const res = await router.fetch(
      new Request(new URL(m.path, "https://artbin.harrhy.xyz"), {
        method: "POST",
        body: m.form,
      }),
    );
    assert.equal(res.status, 401, `Expected 401 for anonymous POST ${m.path}`);
  }

  activeSession = makeSession(ANDREW_OWNER_DID, "andrew.harrhy.xyz");
  for (const m of makeHttpMutations()) {
    const res = await router.fetch(
      new Request(new URL(m.path, "https://artbin.harrhy.xyz"), {
        method: "POST",
        body: m.form,
      }),
    );
    assert.equal(
      res.status,
      403,
      `Expected 403 for non-operator POST ${m.path}`,
    );
  }

  // Confirm SQLite state is 100% intact
  assert.equal(
    store.getFolder({ slug: "quake/textures" })?.folder.name,
    "Textures",
  );
  assert.deepEqual(
    store.getFile({ id: seededFile.id })?.tags.map((t) => t.slug),
    ["metal"],
  );
});

// ── 5. Orbit Code Mode (`evalOrbsScript` + MCP) & Remaining Hub Orbs ────

const noopFetch = async () => new Response("{}", { status: 200 });

const dummyInspect = async (_q: InspectQuery) =>
  inspectStorage(
    {
      storage: {
        sql: createNodeSqlStorage(new DatabaseSync(":memory:")) as never,
        list: async () => new Map(),
        getAlarm: async () => null,
      },
    },
    { kind: "summary" },
  );

test("5. Orbit Code Mode (evalOrbsScript) & Cross-Orb Non-Transitivity: read-only default, write gate, sandbox confinement, Fire/Fourm/Feeds", async () => {
  const [{ SiteOrbObject }, { PluginOrbObject }] = await doModulesPromise;

  const artbinStore = await createArtbinStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { operatorDid: OPERATOR_DID },
  );
  const listsStore = await createListsStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { operatorDid: OPERATOR_DID, mailer: createListsOutboxMailer() },
  );
  const plowMailer = createOutboxMailer();
  const plowStore = await createPlowStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { bootstrapSuperadminDids: [OPERATOR_DID] },
  );
  const plowSourceStore = await createPlowSourceStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    {
      source: getPlowSource("cbs")!,
      fetchFn: noopFetch,
      operatorDid: OPERATOR_DID,
    },
  );
  const fireStore = await createFireStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { fetchFn: noopFetch, operatorDid: OPERATOR_DID },
  );
  const fourmStore = await createFourmStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { operatorDid: OPERATOR_DID },
  );
  const cameraStore = await createCameraStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { fetchFn: noopFetch, cityCameras: [], operatorDid: OPERATOR_DID },
  );
  const weatherStore = await createWeatherStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { fetchFn: noopFetch, operatorDid: OPERATOR_DID },
  );
  const streetsStore = await createStreetsStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    {
      fetchFn: noopFetch,
      readTrails: async () => [],
      operatorDid: OPERATOR_DID,
    },
  );
  const powerStore = await createPowerStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { fetchFn: noopFetch, operatorDid: OPERATOR_DID },
  );
  const closuresStore = await createClosuresStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { fetchFn: noopFetch, operatorDid: OPERATOR_DID },
  );
  const transitStore = await createTransitStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { fetchFn: noopFetch, operatorDid: OPERATOR_DID },
  );

  const siteDos = new Map<string, InstanceType<typeof SiteOrbObject>>();
  const pluginDos = new Map<string, InstanceType<typeof PluginOrbObject>>();

  const env = {
    NODE_ENV: "production",
    ORBIT_HANDLE_DOMAIN: "harrhy.xyz",
    ORBIT_SESSION_SECRET: SESSION_SECRET,
    ORBIT_HUB_OWNER_DID: OPERATOR_DID,
    ANDREW_MEDIA_BUCKET: createMemoryMediaBucket(),
    LUKE_MEDIA_BUCKET: createMemoryMediaBucket(),
    JACK_MEDIA_BUCKET: createMemoryMediaBucket(),
    ARTBIN_ORBS: {
      getByName: () => ({
        inspect: dummyInspect,
        describeOrb: () => Promise.resolve(artbinStore.describe()),
        invokeOrb: (
          op: string,
          input: unknown,
          principal: OrbInvokePrincipal | null,
        ) => artbinStore.invoke(op, input, principal),
      }),
    },
    LISTS_ORBS: {
      getByName: () => ({
        inspect: dummyInspect,
        describeOrb: () => Promise.resolve(listsStore.describe()),
        invokeOrb: (
          op: string,
          input: unknown,
          principal: OrbInvokePrincipal | null,
        ) => listsStore.invoke(op, input, principal),
      }),
    },
    PLOW_ORBS: {
      getByName: () => ({
        inspect: dummyInspect,
        describeOrb: () => Promise.resolve(plowStore.describe()),
        invokeOrb: (
          op: string,
          input: unknown,
          principal: OrbInvokePrincipal | null,
        ) =>
          plowStore.invoke(op, input, principal, {
            mailer: plowMailer,
            origin: "https://plow.harrhy.xyz",
            now: Date.now,
          }),
      }),
    },
    PLOW_SOURCE_ORBS: {
      getByName: () => ({
        inspect: dummyInspect,
        describeOrb: () => Promise.resolve(plowSourceStore.describe()),
        invokeOrb: (
          op: string,
          input: unknown,
          principal: OrbInvokePrincipal | null,
        ) => plowSourceStore.invoke(op, input, principal),
      }),
    },
    FIRE_ORBS: {
      getByName: () => ({
        inspect: dummyInspect,
        describeOrb: () => Promise.resolve(fireStore.describe()),
        invokeOrb: (
          op: string,
          input: unknown,
          principal: OrbInvokePrincipal | null,
        ) => fireStore.invoke(op, input, principal),
      }),
    },
    FOURM_ORBS: {
      getByName: () => ({
        inspect: dummyInspect,
        describeOrb: () => Promise.resolve(fourmStore.describeOrb()),
        invokeOrb: (
          op: string,
          input: unknown,
          principal: OrbInvokePrincipal | null,
        ) => fourmStore.invokeOrb(op, input, principal),
      }),
    },
    CAMERA_ORBS: {
      getByName: () => ({
        inspect: dummyInspect,
        describeOrb: () => Promise.resolve(cameraStore.describe()),
        invokeOrb: (
          op: string,
          input: unknown,
          principal: OrbInvokePrincipal | null,
        ) => cameraStore.invoke(op, input, principal),
      }),
    },
    WEATHER_ORBS: {
      getByName: () => ({
        inspect: dummyInspect,
        describeOrb: () => Promise.resolve(weatherStore.describe()),
        invokeOrb: (
          op: string,
          input: unknown,
          principal: OrbInvokePrincipal | null,
        ) => weatherStore.invoke(op, input, principal),
      }),
    },
    STREETS_ORBS: {
      getByName: () => ({
        inspect: dummyInspect,
        describeOrb: () => Promise.resolve(streetsStore.describe()),
        invokeOrb: (
          op: string,
          input: unknown,
          principal: OrbInvokePrincipal | null,
        ) => streetsStore.invoke(op, input, principal),
      }),
    },
    POWER_ORBS: {
      getByName: () => ({
        inspect: dummyInspect,
        describeOrb: () => Promise.resolve(powerStore.describe()),
        invokeOrb: (
          op: string,
          input: unknown,
          principal: OrbInvokePrincipal | null,
        ) => powerStore.invoke(op, input, principal),
      }),
    },
    CLOSURES_ORBS: {
      getByName: () => ({
        inspect: dummyInspect,
        describeOrb: () => Promise.resolve(closuresStore.describe()),
        invokeOrb: (
          op: string,
          input: unknown,
          principal: OrbInvokePrincipal | null,
        ) => closuresStore.invoke(op, input, principal),
      }),
    },
    TRANSIT_ORBS: {
      getByName: () => ({
        inspect: dummyInspect,
        describeOrb: () => Promise.resolve(transitStore.describe()),
        invokeOrb: (
          op: string,
          input: unknown,
          principal: OrbInvokePrincipal | null,
        ) => transitStore.invoke(op, input, principal),
      }),
    },
    SITE_ORBS: {
      getByName(name: string) {
        let stub = siteDos.get(name);
        if (!stub) {
          stub = new SiteOrbObject(
            makeDoState(
              name,
              createNodeSqlStorage(new DatabaseSync(":memory:")),
            ),
            env,
          );
          siteDos.set(name, stub);
        }
        return stub;
      },
    },
    PLUGIN_ORBS: {
      getByName(name: string) {
        let stub = pluginDos.get(name);
        if (!stub) {
          stub = new PluginOrbObject(
            makeDoState(
              name,
              createNodeSqlStorage(new DatabaseSync(":memory:")),
            ),
            env,
          );
          pluginDos.set(name, stub);
        }
        return stub;
      },
    },
  } as unknown as HubEnv;

  const hub = createHubContext(env);
  const operatorPrincipal: OrbInvokePrincipal = {
    did: OPERATOR_DID,
    handle: "jack.harrhy.xyz",
    channel: "cli",
  };
  const targets = await buildHubOrbEvalTargets(hub, operatorPrincipal);
  assert.ok(targets.some((t) => t.key === "artbin"));
  assert.ok(targets.some((t) => t.key === "lists"));
  assert.ok(targets.some((t) => t.key === "plow"));
  assert.ok(targets.some((t) => t.key === "site"));
  assert.ok(targets.some((t) => t.key === "ref"));

  // ── 5A. Default (`allowWrite` omitted / `false`) allows readOnly queries ──
  const readRes = await evalOrbsScript(
    `
      const [artbinStats, lists, livePlows, fireStatus, refBoards] = await Promise.all([
        orbs.artbin.stats(),
        orbs.lists.listLists(),
        orbs.plow.listLiveVehicles(),
        orbs.fire.status({ days: 7 }),
        orbs.ref("site:jack:plugin:ref").boards(),
      ]);
      return {
        artbinFolders: artbinStats.folders,
        listCount: lists.length,
        livePlows: livePlows.length,
        fireModes: fireStatus.modes,
        refBoards: refBoards.length,
      };
    `,
    targets,
  );
  assert.equal(readRes.ok, true);
  assert.equal(readRes.stats.writeEnabled, false);
  assert.equal(readRes.stats.orbCalls, 5);
  assert.deepEqual(readRes.value, {
    artbinFolders: 0,
    listCount: 3,
    livePlows: 0,
    fireModes: { feeds: "log", tripwire: "log" },
    refBoards: 0,
  });

  // ── 5B. `allowWrite: false` (default) blocks mutating operations even as operator! ──
  const blockedMutationScripts = [
    `return await orbs.artbin.createFolder({ name: "Blocked Folder" });`,
    `return await orbs.lists.upsertList({ listId: "blocked", name: "Blocked", fromEmail: "b@harrhy.xyz", fromName: "B" });`,
    `return await orbs.plow.draftCampaign({ campaign_subject: "Blocked", campaign_body: "Blocked" });`,
    `return await orbs.site("site:andrew").savePage({ path: "blocked", title: "Blocked", content: "x" });`,
    `return await orbs.ref("site:jack:plugin:ref").createBoard({ title: "Blocked Board" });`,
    `return await orbs.fire.allow({ cidr: "203.0.113.0/24", note: "blocked" });`,
  ];

  for (const code of blockedMutationScripts) {
    for (const opts of [undefined, { allowWrite: false }] as const) {
      const res = await evalOrbsScript(code, targets, opts);
      assert.equal(
        res.ok,
        false,
        `Expected WriteBlocked for: ${code} (opts=${JSON.stringify(opts)})`,
      );
      assert.equal(res.error?.kind, "WriteBlocked");
      assert.equal(
        res.stats.orbCalls,
        0,
        "Blocked write must never reach Orb invoke",
      );
      assert.equal(res.stats.writeEnabled, false);
    }
  }

  // Confirm zero mutations reached SQLite across all Orbs
  assert.equal(artbinStore.stats().folders, 0);
  assert.equal(listsStore.getList("blocked"), null);
  assert.equal(
    (await plowStore.manageSnapshot(OPERATOR_DID)).campaigns.length,
    0,
  );
  assert.equal(
    (await env.SITE_ORBS.getByName("site:andrew").getViews("andrew")).pages
      .length,
    0,
  );

  // Explicit `allowWrite: true` permits operator write, while non-operator principal with `allowWrite: true` is still blocked by Orb authz!
  const permittedWrite = await evalOrbsScript(
    `return await orbs.artbin.createFolder({ name: "Allowed With Flag" });`,
    targets,
    { allowWrite: true },
  );
  assert.equal(permittedWrite.ok, true);
  assert.equal(permittedWrite.stats.writeEnabled, true);
  assert.equal(artbinStore.stats().folders, 1);

  const nonOperatorTargets = await buildHubOrbEvalTargets(hub, {
    did: ANDREW_OWNER_DID,
    handle: "andrew.harrhy.xyz",
    channel: "cli",
  });
  const unauthorizedWrite = await evalOrbsScript(
    `return await orbs.artbin.createFolder({ name: "Andrew Trying Artbin" });`,
    nonOperatorTargets,
    { allowWrite: true },
  );
  assert.equal(unauthorizedWrite.ok, false);
  assert.equal(artbinStore.stats().folders, 1);

  // ── 5C. Ambient globals (`fetch`, `process`, `globalThis`, etc.) remain inaccessible ──
  const ambientProbe = await evalOrbsScript(
    `
      return {
        fetchType: typeof fetch,
        processType: typeof process,
        globalThisType: typeof globalThis,
        windowType: typeof window,
        denoType: typeof Deno,
        bunType: typeof Bun,
        webSocketType: typeof WebSocket,
        setTimeoutType: typeof setTimeout,
      };
    `,
    targets,
  );
  assert.equal(ambientProbe.ok, true);
  assert.deepEqual(ambientProbe.value, {
    fetchType: "undefined",
    processType: "undefined",
    globalThisType: "undefined",
    windowType: "undefined",
    denoType: "undefined",
    bunType: "undefined",
    webSocketType: "undefined",
    setTimeoutType: "undefined",
  });

  // Attempting to call `fetch(...)`, `process.env`, `globalThis`, `eval(...)`, or `require("node:fs")` fails inside sandbox
  for (const escapeAttempt of [
    `return await fetch("https://example.com");`,
    `return process.env;`,
    `return globalThis.orbs;`,
    `return eval("1 + 1");`,
    `return Function("return this")();`,
    `return require("node:fs");`,
    `return require("child_process");`,
  ]) {
    const escaped = await evalOrbsScript(escapeAttempt, targets, {
      allowWrite: true,
    });
    assert.equal(
      escaped.ok,
      false,
      `Sandbox must reject ambient escape: ${escapeAttempt}`,
    );
  }

  // `HubOrbsRpcTarget.eval` & `handleOrbsMcp` also enforce read-only default and operator Bearer gate
  const rpcTarget = new HubOrbsRpcTarget(hub, operatorPrincipal);
  const rpcBlocked = await rpcTarget.eval(
    `return await orbs.artbin.createFolder({ name: "Via RpcTarget Default" });`,
  );
  assert.equal(rpcBlocked.ok, false);
  assert.equal(rpcBlocked.error?.kind, "WriteBlocked");

  const operatorSession = makeSession(OPERATOR_DID, "jack.harrhy.xyz");
  const attackerSession = makeSession(ANDREW_OWNER_DID, "andrew.harrhy.xyz");
  const operatorCookie = await hostCookieFor(operatorSession);
  const attackerBearer = await sealSession(attackerSession, SESSION_SECRET);
  const operatorBearer = await sealSession(operatorSession, SESSION_SECRET);

  // Unauthenticated or Cookie-only MCP -> 401; non-operator Bearer MCP -> 403
  assert.equal(
    (
      await handleOrbsMcp(
        new Request("https://auth.harrhy.xyz/mcp", { method: "POST" }),
        hub,
      )
    ).status,
    401,
  );
  assert.equal(
    (
      await handleOrbsMcp(
        new Request("https://auth.harrhy.xyz/mcp", {
          method: "POST",
          headers: { Cookie: operatorCookie },
        }),
        hub,
      )
    ).status,
    401,
  );
  assert.equal(
    (
      await handleOrbsMcp(
        new Request("https://auth.harrhy.xyz/mcp", {
          method: "POST",
          headers: { Authorization: `Bearer ${attackerBearer}` },
        }),
        hub,
      )
    ).status,
    403,
  );

  // Operator Bearer MCP `orb_eval` without `allowWrite: true` rejects writes with `isError: true`
  const mcpEvalRes = await handleOrbsMcp(
    new Request("https://auth.harrhy.xyz/mcp", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${operatorBearer}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "orb_eval",
          arguments: {
            code: `return await orbs.artbin.createFolder({ name: "MCP Default Write" });`,
          },
        },
      }),
    }),
    hub,
  );
  assert.equal(mcpEvalRes.status, 200);
  const mcpEvalText = await mcpEvalRes.text();
  const mcpDataLine = mcpEvalText
    .split(/\r?\n/)
    .find((l) => l.startsWith("data:"))
    ?.slice(5)
    .trim();
  const mcpParsed = JSON.parse(mcpDataLine ?? mcpEvalText) as {
    result: { isError?: boolean; structuredContent?: { ok: boolean } };
  };
  assert.equal(mcpParsed.result.isError, true);
  assert.equal(mcpParsed.result.structuredContent?.ok, false);

  // ── 5D. Remaining Non-Harbour Hub Orbs (FireOrb, FourmOrb, Feed Pollers) ─
  // Cross-app privileged user (`ANDREW_OWNER_DID`) cannot read or mutate FireOrb, Fourm admin ops, or feed poller Orbs
  const crossPrincipal: OrbInvokePrincipal = {
    did: ANDREW_OWNER_DID,
    handle: "andrew.harrhy.xyz",
    channel: "cli",
  };

  for (const [fireOp, arg] of [
    ["status", { days: 7 }],
    ["check", { ip: "198.51.100.10" }],
    ["listBans", {}],
    ["ban", { ip: "198.51.100.10", reason: "rogue", ttlMs: 60_000 }],
    ["unban", { ip: "198.51.100.10" }],
    ["allow", { cidr: "198.51.100.0/24" }],
  ] as const) {
    await assert.rejects(
      () => fireStore.invoke(fireOp, arg, crossPrincipal),
      OrbAuthError,
      `Expected FireOrb.${fireOp} to reject non-operator`,
    );
    await assert.rejects(
      () => fireStore.invoke(fireOp, arg, null),
      OrbAuthError,
      `Expected FireOrb.${fireOp} to reject anonymous`,
    );
  }

  // `/api/fire` HTTP endpoint rejects cookie-only operator and Bearer non-operator
  const fireCookieRes = await handleFireApi(
    new Request("https://auth.harrhy.xyz/api/fire", {
      headers: { Cookie: operatorCookie },
    }),
    new URL("https://auth.harrhy.xyz/api/fire"),
    hub,
  );
  assert.equal(fireCookieRes.status, 401);

  const fireNonOpRes = await handleFireApi(
    new Request("https://auth.harrhy.xyz/api/fire/ban", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${attackerBearer}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ip: "198.51.100.5", days: 1 }),
    }),
    new URL("https://auth.harrhy.xyz/api/fire/ban"),
    hub,
  );
  assert.equal(fireNonOpRes.status, 401);

  // FourmOrb: operator creates a thread; non-admin member cannot `adminUsers`, `pinThread`, `lockThread`, or `deleteThread` on operator's thread
  fourmStore.importSnapshot(
    {
      users: [
        {
          id: 1,
          did: OPERATOR_DID,
          username: "jack",
          display_name: "Jack",
          content: "",
          content_format: "html",
          avatar_media_id: null,
          custom_css: "",
          custom_html: "",
          layout: "default",
          guestbook_css: "",
          guestbook_html: "",
          counter_css: "",
          counter_html: "",
          in_webring: 1,
          status_emoji: "",
          status_text: "",
          status_updated_at: null,
          status_css: "",
          status_html: "",
          player_css: "",
          player_html: "",
          forum_signature: "",
          is_admin: 1,
          has_accepted_trust: 1,
          notifications_enabled: 0,
          watch_all_threads: 0,
          is_disabled: 0,
          invited_by_user_id: null,
          invite_id: null,
          created_at: "2026-01-01 00:00:00",
          updated_at: "2026-01-01 00:00:00",
        },
        {
          id: 2,
          did: ANDREW_OWNER_DID,
          username: "andrew",
          display_name: "Andrew",
          content: "",
          content_format: "html",
          avatar_media_id: null,
          custom_css: "",
          custom_html: "",
          layout: "default",
          guestbook_css: "",
          guestbook_html: "",
          counter_css: "",
          counter_html: "",
          in_webring: 0,
          status_emoji: "",
          status_text: "",
          status_updated_at: null,
          status_css: "",
          status_html: "",
          player_css: "",
          player_html: "",
          forum_signature: "",
          is_admin: 0,
          has_accepted_trust: 1,
          notifications_enabled: 0,
          watch_all_threads: 0,
          is_disabled: 0,
          invited_by_user_id: 1,
          invite_id: null,
          created_at: "2026-01-02 00:00:00",
          updated_at: "2026-01-02 00:00:00",
        },
      ],
    },
    true,
  );
  const opThread = (await fourmStore.invokeOrb(
    "createThread",
    { title: "Official Announcement", content: "Welcome to 4orm!" },
    operatorPrincipal,
  )) as { threadId?: number; id?: number };
  const threadId = opThread.threadId ?? opThread.id ?? 1;

  await assert.rejects(
    () => fourmStore.invokeOrb("adminUsers", {}, crossPrincipal),
    OrbAuthError,
  );
  await assert.rejects(
    () => fourmStore.invokeOrb("pinThread", { threadId }, crossPrincipal),
    OrbAuthError,
  );
  await assert.rejects(
    () => fourmStore.invokeOrb("lockThread", { threadId }, crossPrincipal),
    OrbAuthError,
  );
  await assert.rejects(
    () => fourmStore.invokeOrb("deleteThread", { threadId }, crossPrincipal),
    OrbAuthError,
  );

  // Feed poller Orbs: every declared mutating operation (`readOnly === false`) rejects anonymous and non-operator DIDs
  for (const [label, feedStore] of [
    ["PlowSourceOrb", plowSourceStore],
    ["CameraOrb", cameraStore],
    ["WeatherOrb", weatherStore],
    ["StreetsOrb", streetsStore],
    ["PowerOrb", powerStore],
    ["ClosuresOrb", closuresStore],
    ["TransitOrb", transitStore],
  ] as const) {
    const mutatingOps = feedStore
      .describe()
      .operations.filter((o) => !o.readOnly);
    assert.ok(
      mutatingOps.length > 0,
      `Expected ${label} to declare at least one mutating operation`,
    );
    for (const mutOp of mutatingOps) {
      await assert.rejects(
        () => feedStore.invoke(mutOp.name, {}, null),
        OrbAuthError,
        `Expected ${label}.${mutOp.name} to reject anonymous caller`,
      );
      await assert.rejects(
        () => feedStore.invoke(mutOp.name, {}, crossPrincipal),
        OrbAuthError,
        `Expected ${label}.${mutOp.name} to reject non-operator DID`,
      );
    }
  }

  // Same-site subdomain CSRF check still blocks cross-subdomain cookie POSTs across Hub apps
  const crossSubdomainPost = new Request(
    "https://lists.harrhy.xyz/manage/action",
    {
      method: "POST",
      headers: {
        Cookie: operatorCookie,
        Origin: "https://alice.4orm.harrhy.xyz",
        "Sec-Fetch-Site": "same-site",
      },
    },
  );
  assert.equal(checkCsrfOrigin(crossSubdomainPost)?.status, 403);
});
