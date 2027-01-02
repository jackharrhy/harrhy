import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, join, relative } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as Y from "yjs";
import {
  createNodeSqlStorage,
  OrbAuthError,
  type DurableSqlStorage,
  type OrbPeer,
} from "@harrhy/orbit";
import {
  cmsRoutes,
  createPublicSiteRouter,
  createTeaCmsRouter,
} from "@harrhy/teacms";
import type { SiteOrbEnv, SiteOrbPrincipal } from "@harrhy/teacms/site-orb";
import { createHubStorageContract } from "../src/storage/contract.ts";
import { redact, type HubContext } from "../src/context.ts";
import { checkCsrfOrigin, type HubEnv } from "../src/env.ts";
import { ALL_SITE_PLUGINS } from "../src/plugins/registry.tsx";
import { buildTeaCmsDeps } from "../src/routers/teacms.tsx";
import { serveR2SiteAsset } from "../src/site-adapter.ts";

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

const siteOrbModulePromise = import("../src/orbs/site-orb.ts");

const HUB_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

interface RouteEntryLike {
  readonly method: string;
  readonly source: string;
  readonly regex: RegExp;
}

function compileRouteSource(source: string): RegExp {
  const path = source.startsWith("/") ? source : `/${source}`;
  const escaped = path
    .split("/")
    .map((seg) => {
      if (seg.startsWith("*")) return ".+";
      if (seg.startsWith(":")) return "[^/]+";
      return seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("/");
  return new RegExp(`^${escaped}$`);
}

function collectRouteEntries(
  obj: Record<string, unknown>,
  out: RouteEntryLike[] = [],
): RouteEntryLike[] {
  for (const val of Object.values(obj)) {
    if (!val || typeof val !== "object") continue;
    const candidate = val as {
      method?: unknown;
      pattern?: { source?: unknown };
    };
    if (candidate.pattern && typeof candidate.pattern.source === "string") {
      out.push({
        method:
          typeof candidate.method === "string"
            ? candidate.method.toUpperCase()
            : "ANY",
        source: candidate.pattern.source,
        regex: compileRouteSource(candidate.pattern.source),
      });
    } else {
      collectRouteEntries(val as Record<string, unknown>, out);
    }
  }
  return out;
}

function listTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...listTsFiles(full));
    else if (full.endsWith(".ts") || full.endsWith(".tsx")) out.push(full);
  }
  return out;
}

test("TeaCMS views have zero dead routes and render same-origin POST /logout forms compatible with checkCsrfOrigin", async () => {
  const routes = collectRouteEntries(cmsRoutes as Record<string, unknown>);
  assert.ok(routes.length > 0);

  const staticPrefixes = ["/assets/"];
  const failures: string[] = [];

  for (const file of listTsFiles(join(HUB_ROOT, "src/views/teacms"))) {
    const src = readFileSync(file, "utf8");
    const rel = relative(HUB_ROOT, file);
    const patterns: Array<{ re: RegExp; method: "GET" | "POST" | "FORM" }> = [
      { re: /\bhref\s*=\s*"(\/[^"]*)"/g, method: "GET" },
      { re: /\bhref\s*=\s*\{\s*`(\/[^`]*)`\s*\}/g, method: "GET" },
      { re: /\baction\s*=\s*"(\/[^"]*)"/g, method: "FORM" },
      { re: /\baction\s*=\s*\{\s*`(\/[^`]*)`\s*\}/g, method: "FORM" },
    ];
    for (const { re, method } of patterns) {
      for (const m of src.matchAll(re)) {
        const raw = m[1]!;
        const sample = raw
          .replace(/\$\{[^}]+\}/g, "jack")
          .split("#")[0]!
          .split("?")[0]!;
        if (
          !sample.startsWith("/") ||
          sample.startsWith("//") ||
          staticPrefixes.some((p) => sample.startsWith(p))
        ) {
          continue;
        }
        let resolvedMethod: "GET" | "POST" =
          method === "FORM" ? "POST" : method;
        if (method === "FORM") {
          const ctx = src.slice(
            Math.max(0, (m.index ?? 0) - 200),
            Math.min(src.length, (m.index ?? 0) + 200),
          );
          if (/\bmethod\s*=\s*["']get["']/i.test(ctx)) {
            resolvedMethod = "GET";
          }
        }
        const ok = routes.some(
          (r) =>
            (r.method === "ANY" || r.method === resolvedMethod) &&
            r.regex.test(sample),
        );
        if (!ok) {
          const line = src.slice(0, m.index ?? 0).split("\n").length;
          failures.push(
            `${rel}:${line} -> ${resolvedMethod} ${raw} (tested as ${sample})`,
          );
        }
      }
    }
  }
  assert.deepEqual(failures, []);

  // Verify rendered Editor, Assets, and Plugin pages emit same-origin action="/logout"
  // (never cross-origin https://auth.harrhy.xyz/logout, which 403s under checkCsrfOrigin).
  const fakeHub = makeFakeTeaCmsHub({ writeAllowed: true });
  const deps = buildTeaCmsDeps(fakeHub);
  const cms = createTeaCmsRouter(deps);

  for (const path of [
    "https://teacms.harrhy.xyz/andrew/edit/home",
    "https://teacms.harrhy.xyz/andrew/assets",
    "https://teacms.harrhy.xyz/andrew/plugins/contact-form/inbox",
  ]) {
    const res = await cms.fetch(new Request(path));
    assert.equal(res.status, 200, `expected 200 on ${path}`);
    const html = await res.text();
    assert.match(html, /<form method="post" action="\/logout">/);
    assert.doesNotMatch(html, /action="https:\/\/auth\.harrhy\.xyz\/logout"/);
  }

  // Confirm submitting that form on teacms.harrhy.xyz passes checkCsrfOrigin and clears cookies
  const logoutReq = new Request("https://teacms.harrhy.xyz/logout", {
    method: "POST",
    headers: {
      Cookie: "__Host-harrhy_session=valid.sig",
      Origin: "https://teacms.harrhy.xyz",
      "Sec-Fetch-Site": "same-origin",
    },
  });
  assert.equal(checkCsrfOrigin(logoutReq), null);
  const logoutRes = await cms.fetch(logoutReq);
  assert.equal(logoutRes.status, 303);
  assert.equal(logoutRes.headers.getSetCookie().length, 1);
});

test("TeaCMS blocks viewer POSTs on plugin admin tabs, blocks post-sanitization extension smuggling, and serves /asset/* on public sites", async () => {
  const viewerHub = makeFakeTeaCmsHub({ writeAllowed: false });
  const viewerDeps = buildTeaCmsDeps(viewerHub);
  const viewerCms = createTeaCmsRouter(viewerDeps);

  // Viewer can read plugin tab (GET) but gets 403 on POST mutation
  const getInbox = await viewerCms.fetch(
    new Request("https://teacms.harrhy.xyz/andrew/plugins/contact-form/inbox"),
  );
  assert.equal(getInbox.status, 200);

  const fd = new FormData();
  fd.set("id", "msg-1");
  fd.set("intent", "delete");
  const postInbox = await viewerCms.fetch(
    new Request("https://teacms.harrhy.xyz/andrew/plugins/contact-form/inbox", {
      method: "POST",
      body: fd,
    }),
  );
  assert.equal(postInbox.status, 403);

  // Editor cannot smuggle .svg or .html via trailing /. or /.. in uploadSiteAssetToR2
  const editorHub = makeFakeTeaCmsHub({ writeAllowed: true });
  const editorDeps = buildTeaCmsDeps(editorHub);
  for (const smuggledName of ["xss.svg/.", "xss.html/..", "xss.js/"]) {
    const out = await editorDeps.uploadSiteAssetToR2(
      "andrew",
      {
        did: "did:plc:editor",
        handle: "andrew.harrhy.xyz",
        accessJwt: "",
        refreshJwt: "",
        pdsUrl: "",
        isLocal: true,
      },
      new File(["payload"], smuggledName, { type: "image/png" }),
    );
    assert.equal(out.ok, false, `expected ${smuggledName} to fail`);
    if (!out.ok) assert.equal(out.status, 415);
  }

  // Public site router serves /asset/* from that site's own R2 bucket with sandbox headers
  const andrewPub = createPublicSiteRouter("andrew", editorDeps);
  const scoreRes = await andrewPub.fetch(
    new Request("https://andrewgossecomposer.com/asset/score.png"),
  );
  assert.equal(scoreRes.status, 200);
  assert.equal(await scoreRes.text(), "andrew-r2:score.png");

  // serveR2SiteAsset forces Content-Disposition: attachment on active extensions even when R2 contentType is application/octet-stream
  const octetSvgEnv = {
    ANDREW_MEDIA_BUCKET: {
      async get(key: string) {
        if (key === "legacy.svg") {
          return {
            body: "<svg></svg>",
            httpMetadata: { contentType: "application/octet-stream" },
          };
        }
        return null;
      },
    },
  } as unknown as HubEnv;
  const legacySvgRes = await serveR2SiteAsset(
    octetSvgEnv,
    "andrew",
    "legacy.svg",
  );
  assert.equal(legacySvgRes.status, 200);
  assert.equal(legacySvgRes.headers.get("Content-Disposition"), "attachment");
  assert.equal(legacySvgRes.headers.get("X-Content-Type-Options"), "nosniff");
});

test("SiteOrbObject.invokeOrb resolves cold-start siteId from instance and wires R2 asset deletion, while Yjs blocks viewers and unjoined room awareness leaks", async () => {
  const { SiteOrbObject } = await siteOrbModulePromise;
  const deletedR2Keys: string[] = [];
  const sql: DurableSqlStorage = createNodeSqlStorage(
    new DatabaseSync(":memory:"),
  );
  const doState = {
    id: { name: "site:andrew", toString: () => "site:andrew" },
    waitUntil: () => {},
    storage: { sql },
  } as unknown as DurableObjectState;
  const env = {
    NODE_ENV: "production",
    ORBIT_HUB_OWNER_DID: "did:plc:operator",
    ANDREW_MEDIA_BUCKET: {
      get: async () => null,
      put: async () => {},
      delete: async (key: string) => {
        deletedR2Keys.push(key);
      },
    },
  } as unknown as HubEnv;

  const siteDo = new SiteOrbObject(doState, env);

  // Cold-start invokeOrb with instance="site:andrew" (no prior getViews/fetch call!)
  await siteDo.invokeOrb(
    "registerAsset",
    {
      name: "cue.mp3",
      mimeType: "audio/mpeg",
      sizeBytes: 2048,
      r2Key: "cue.mp3",
      uploadedAt: "2026-12-26T00:00:00Z",
    },
    { did: "did:plc:operator", handle: "jack.harrhy.xyz", channel: "cli" },
    "site:andrew",
  );

  // Non-member invoked over Orb RPC is rejected by Zanzibar ReBAC
  await assert.rejects(
    () =>
      siteDo.invokeOrb(
        "deleteAsset",
        { name: "cue.mp3" },
        { did: "did:plc:stranger", handle: "stranger", channel: "cli" },
        "site:andrew",
      ),
    OrbAuthError,
  );

  // Operator deleteAsset via cold invokeOrb deletes the object from ANDREW_MEDIA_BUCKET
  await siteDo.invokeOrb(
    "deleteAsset",
    { name: "cue.mp3" },
    { did: "did:plc:operator", handle: "jack.harrhy.xyz", channel: "cli" },
    "site:andrew",
  );
  assert.deepEqual(deletedR2Keys, ["cue.mp3"]);

  // Yjs binary security: viewer updates are ignored, and unjoined awareness frames cannot leak into other rooms
  const handleYjsBinary = siteDo as unknown as {
    handleYjsBinary(
      peer: OrbPeer<SiteOrbPrincipal, SiteOrbEnv>,
      channel: string,
      payload: Uint8Array,
    ): void;
    yjsRooms: Map<
      string,
      {
        doc: Y.Doc;
        hasState: boolean;
        peers: Set<string>;
        awarenessByPeer: Map<string, Uint8Array>;
      }
    >;
    leaveYjsRoom(peerId: string): void;
  };

  const editorPeer: OrbPeer<SiteOrbPrincipal, SiteOrbEnv> = {
    id: "peer-editor",
    label: "editor",
    principal: {
      did: "did:plc:editor",
      handle: "editor.harrhy.xyz",
      role: "editor",
    },
    env: { siteId: "andrew" },
  };
  const viewerPeer: OrbPeer<SiteOrbPrincipal, SiteOrbEnv> = {
    id: "peer-viewer",
    label: "viewer",
    principal: {
      did: "did:plc:viewer",
      handle: "viewer.harrhy.xyz",
      role: "viewer",
    },
    env: { siteId: "andrew" },
  };

  handleYjsBinary.handleYjsBinary(
    editorPeer,
    "yjs:join:home",
    new Uint8Array(0),
  );
  // Viewer sends awareness for "home" WITHOUT joining "home": must be ignored (no memory leak!)
  handleYjsBinary.handleYjsBinary(
    viewerPeer,
    "yjs:aw:home",
    new Uint8Array([1, 2, 3]),
  );
  assert.equal(handleYjsBinary.yjsRooms.get("home")?.awarenessByPeer.size, 0);

  // Viewer joins "home" and tries to push a Yjs document mutation: must be blocked!
  handleYjsBinary.handleYjsBinary(
    viewerPeer,
    "yjs:join:home",
    new Uint8Array(0),
  );
  const attackerDoc = new Y.Doc();
  attackerDoc.getXmlFragment("prosemirror").insert(0, [new Y.XmlText("pwned")]);
  handleYjsBinary.handleYjsBinary(
    viewerPeer,
    "yjs:update:home",
    Y.encodeStateAsUpdate(attackerDoc),
  );
  assert.equal(
    handleYjsBinary.yjsRooms
      .get("home")
      ?.doc.getXmlFragment("prosemirror")
      .toString(),
    "",
  );

  // Clean disconnect destroys room
  handleYjsBinary.leaveYjsRoom("peer-editor");
  handleYjsBinary.leaveYjsRoom("peer-viewer");
  assert.equal(handleYjsBinary.yjsRooms.size, 0);
});

test("SiteOrbObject + uploadSiteAssetToR2 enforce atomic storage quota with R2 rollback and 2 MiB page cap", async () => {
  const { SiteOrbObject } = await siteOrbModulePromise;
  const sql: DurableSqlStorage = createNodeSqlStorage(
    new DatabaseSync(":memory:"),
  );
  const doState = {
    id: { name: "site:andrew", toString: () => "site:andrew" },
    waitUntil: () => {},
    storage: { sql },
  } as unknown as DurableObjectState;
  const storedObjects = new Map<string, Uint8Array>();
  const bucket = {
    head: async (key: string) => (storedObjects.has(key) ? { key } : null),
    get: async (key: string) => {
      const bytes = storedObjects.get(key);
      return bytes ? { body: bytes } : null;
    },
    put: async (key: string, val: ArrayBuffer) => {
      storedObjects.set(key, new Uint8Array(val));
    },
    delete: async (key: string) => {
      storedObjects.delete(key);
    },
  };
  const env = {
    NODE_ENV: "production",
    ORBIT_HUB_OWNER_DID: "did:plc:operator",
    ANDREW_MEDIA_BUCKET: bucket,
  } as unknown as HubEnv;

  const siteDo = new SiteOrbObject(doState, env);
  const operator = { did: "did:plc:operator", handle: "jack.harrhy.xyz" };

  // Set quota to 1 MiB
  const quotaRpc = await siteDo.callRpc("andrew", operator, "setSetting", {
    key: "quota_bytes",
    value: String(1024 * 1024),
  });
  assert.equal(quotaRpc.ok, true);

  // Oversized page (> 2 MiB) rejected by SiteOrb.savePage
  const bigPageRpc = await siteDo.callRpc("andrew", operator, "savePage", {
    rkey: "too-big",
    path: "too-big",
    title: "Too Big",
    content: "z".repeat(2 * 1024 * 1024 + 10),
  });
  assert.equal(bigPageRpc.ok, false);
  if (!bigPageRpc.ok) {
    assert.match(bigPageRpc.error, /2 MiB/);
  }

  // Wire uploadSiteAssetToR2 to stale getStorageStats (simulating concurrent race) + live SiteOrbObject.callRpc
  const hub = makeFakeTeaCmsHub({ writeAllowed: true });
  hub.sites.getStorageStats = async () => ({
    assets: [],
    assetBytes: 0,
    pageBytes: 0,
    totalBytes: 0,
    quotaBytes: 1024 * 1024,
    pageCount: 0,
    assetCount: 0,
  });
  hub.sites.callRpc = (siteId, actor, method, arg) =>
    siteDo.callRpc(siteId, actor, method, arg);
  hub.media.getBucket = () => bucket as unknown as R2Bucket;

  const deps = buildTeaCmsDeps(hub);
  const operatorSession = {
    did: "did:plc:operator",
    handle: "jack.harrhy.xyz",
    accessJwt: "",
    refreshJwt: "",
    pdsUrl: "https://pds.harrhy.xyz",
    isLocal: true,
  };

  const [upA, upB] = await Promise.all([
    deps.uploadSiteAssetToR2(
      "andrew",
      operatorSession,
      new File([new Uint8Array(700 * 1024)], "first.mp3", {
        type: "audio/mpeg",
      }),
    ),
    deps.uploadSiteAssetToR2(
      "andrew",
      operatorSession,
      new File([new Uint8Array(700 * 1024)], "second.mp3", {
        type: "audio/mpeg",
      }),
    ),
  ]);

  assert.equal(upA.ok, true);
  assert.equal(upB.ok, false);
  if (!upB.ok) {
    assert.equal(upB.status, 413);
  }
  assert.equal(storedObjects.has("first.mp3"), true);
  assert.equal(
    storedObjects.has("second.mp3"),
    false,
    "over-quota concurrent upload must be deleted from R2 on rollback",
  );
  const views = await siteDo.getViews("andrew");
  assert.deepEqual(
    views.assets.map((a) => a.name),
    ["first.mp3"],
  );
});

function makeFakeTeaCmsHub(opts: { writeAllowed: boolean }): HubContext {
  const session = {
    did: "did:plc:member",
    handle: "andrew.harrhy.xyz",
    accessJwt: "",
    refreshJwt: "",
    pdsUrl: "https://pds.harrhy.xyz",
    isLocal: true,
    authMode: "oauth" as const,
  };
  return {
    env: {} as HubEnv,
    storage: createHubStorageContract({} as HubEnv),
    secrets: {
      sessionSecret: redact("teacms-hardening-test-secret"),
      lastFmApiKey: null,
      telemetryToken: null,
    },
    config: {
      localDomain: "harrhy.xyz",
      isDevLocalPds: false,
      operatorDid: "did:plc:operator",
      pdsUrl: "https://pds.harrhy.xyz",
      managingAppDid: undefined,
      spaceHostDid: undefined,
      telemetryOtlpUrl: undefined,
    },
    sites: {
      async getViews() {
        return {
          pages: [
            {
              rkey: "home",
              path: "home",
              title: "Home",
              subtitle: "",
              og_image: "",
              custom_layout: "",
              content: "# Welcome",
              visibility: "public",
              theme: "andrew",
              created_at: "2026-12-26T00:00:00Z",
              updated_at: 1,
              published_uri: "",
              space_uri: "",
            },
          ],
          assets: [],
          settings: {},
        };
      },
      invalidateViews() {},
      getChrome: async () => undefined,
      getThemeTokens: async () => ({}),
      async getStorageStats() {
        return {
          assets: [],
          assetBytes: 0,
          pageBytes: 10,
          totalBytes: 10,
          quotaBytes: 10 * 1024 * 1024,
          pageCount: 1,
          assetCount: 0,
        };
      },
      canAccess: async () => true,
      checkManagedSpaceAccess: async () => ({
        read: true,
        write: opts.writeAllowed,
      }),
      callRpc: async () => ({ ok: true, status: 200, result: {} }),
      connectWs: async () => new Response("ws", { status: 200 }),
    },
    plugins: {
      getClient: () => ({
        readViews: async () => ({ submissions: [], entries: [] }),
        callRpc: async () => ({ ok: true, status: 200, result: {} }),
        callPublicRpc: async () => ({ ok: true, status: 200, result: {} }),
      }),
      getEnabled: async (siteId) =>
        ALL_SITE_PLUGINS.filter((p) => p.defaultSites.includes(siteId)),
    },
    media: {
      serveR2Asset: async (siteId, name) =>
        new Response(`${siteId}-r2:${name}`, { status: 200 }),
      fetchStaticAsset: async () => new Response("not found", { status: 404 }),
      getBucket: () =>
        ({
          head: async () => null,
          get: async () => null,
          put: async () => {},
          delete: async () => {},
        }) as unknown as R2Bucket,
      mediaKey: (siteId, safeName) =>
        siteId === "jack" ? `jack/${safeName}` : safeName,
    },
    auth: {
      readSession: async () => session,
      getKv: () => ({
        get: async () => null,
        put: async () => {},
        del: async () => {},
      }),
      createOAuthClient: () => {
        throw new Error("unused");
      },
      getCookieDomain: () => undefined,
      buildSubdomainOrigin: (_u, sub) => `https://${sub}.harrhy.xyz`,
      isAllowedBounceOrigin: () => true,
      createDevSession: async () => session,
    },
  };
}
