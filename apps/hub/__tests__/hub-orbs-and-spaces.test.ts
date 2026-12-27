import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import {
  SITE_SPACE_TYPE,
  createAtprotoOAuthClient,
  createJsonKvSessionStore,
  createJsonKvStateStore,
  type PdsSession,
} from "@harrhy/atproto";
import { hasRole, OrbAuthError, OrbRuntime } from "@harrhy/orbit";
import { resolvePublicRequestUrl } from "@harrhy/orbit/http";
import {
  SiteOrb,
  type SiteMemberRow,
  type SiteOrbPrincipal,
  type SitePageRow,
} from "@harrhy/teacms/site-orb";
import {
  getConfiguredSiteOwner,
  getOperatorDid,
  getSiteMediaBucket,
  siteMediaKey,
  type HubEnv,
} from "../src/env.ts";
import {
  buildSubdomainOrigin,
  isAllowedBounceOrigin,
  resolveHostTarget,
} from "../src/host-routing.ts";
import { runHubRequestLog } from "../src/logging.ts";
import { ContactFormOrb } from "../src/plugins/contact-form/orb.ts";
import { GuestbookOrb } from "../src/plugins/guestbook/orb.ts";
import { createAuthRouter } from "../src/routers/auth.ts";
import { createEdgeRouter } from "../src/routers/edge.ts";
import {
  createSiteOrbSyncAdapter,
  serveR2SiteAsset,
} from "../src/site-adapter.ts";
import { createElement } from "remix/component";
import { ClaimPage, LoginPage } from "../src/views/auth.tsx";
import { renderHtml } from "../src/views/html.ts";

test("SiteOrb persists public published_uri, private ATProto space_uri, and site_members with RBAC", async () => {
  const sqlite = new DatabaseSync(":memory:");
  const runtime = new OrbRuntime(sqlite, SiteOrb, {
    pollIntervalMs: 0,
    authorize: (principal: SiteOrbPrincipal) =>
      hasRole(principal.role, "viewer"),
  });

  const owner: SiteOrbPrincipal = {
    did: "did:plc:jack",
    handle: "jack.harrhy.xyz",
    role: "owner",
  };
  const viewer: SiteOrbPrincipal = {
    did: "did:plc:guest",
    handle: "guest.harrhy.xyz",
    role: "viewer",
  };

  await runtime.callMethod(owner, "upsertMember", {
    did: owner.did,
    handle: owner.handle,
    role: "owner",
  });
  await runtime.callMethod(owner, "upsertMember", {
    did: viewer.did,
    handle: viewer.handle,
    role: "viewer",
  });

  await assert.rejects(
    () =>
      runtime.callMethod(viewer, "savePage", {
        rkey: "nope",
        path: "nope",
        title: "Nope",
        content: "Denied",
      }),
    OrbAuthError,
  );

  await runtime.callMethod(owner, "savePage", {
    rkey: "hello",
    path: "hello",
    title: "Hello World",
    content: "Public post",
    visibility: "public",
    publishedUri: "at://did:plc:jack/com.whtwnd.blog.entry/hello",
  });

  await runtime.callMethod(owner, "savePage", {
    rkey: "secret-draft",
    path: "drafts/secret",
    title: "Secret Draft",
    content: "Private ATProto Space draft",
    visibility: "private",
    spaceUri: `at:space/did:plc:jack/${SITE_SPACE_TYPE}/jack/did:plc:jack/xyz.harrhy.teacms.page/secret-draft`,
  });

  const pages = (await runtime.readView("pages")) as SitePageRow[];
  assert.equal(pages.length, 2);
  const pub = pages.find((p) => p.rkey === "hello");
  const priv = pages.find((p) => p.rkey === "secret-draft");
  assert.equal(
    pub?.published_uri,
    "at://did:plc:jack/com.whtwnd.blog.entry/hello",
  );
  assert.equal(pub?.space_uri, "");
  assert.equal(priv?.visibility, "private");
  assert.ok(
    priv?.space_uri.startsWith(
      `at:space/did:plc:jack/${SITE_SPACE_TYPE}/jack/`,
    ),
  );

  const members = (await runtime.readView("members")) as SiteMemberRow[];
  assert.equal(members.length, 2);
});

test("ContactFormOrb and GuestbookOrb allow public submissions and protect moderation", async () => {
  type PluginPrincipal = { role: "owner" | "anon" };

  const contact = new OrbRuntime(new DatabaseSync(":memory:"), ContactFormOrb, {
    pollIntervalMs: 0,
    authorize: (p: PluginPrincipal, action) =>
      (action.kind === "method" && action.isPublic) || p.role === "owner",
  });
  const submitted = (await contact.callMethod({ role: "anon" }, "submit", {
    name: "Alice",
    email: "alice@example.com",
    subject: "Hi",
    message: "Hello from Hub!",
  })) as { id: string };
  assert.ok(submitted.id);

  await assert.rejects(
    () =>
      contact.callMethod({ role: "anon" }, "setStatus", {
        id: submitted.id,
        status: "read",
      }),
    OrbAuthError,
  );
  await contact.callMethod({ role: "owner" }, "setStatus", {
    id: submitted.id,
    status: "read",
  });

  const guestbook = new OrbRuntime(new DatabaseSync(":memory:"), GuestbookOrb, {
    pollIntervalMs: 0,
    authorize: (p: PluginPrincipal, action) =>
      (action.kind === "method" && action.isPublic) || p.role === "owner",
  });
  const signed = (await guestbook.callMethod({ role: "anon" }, "sign", {
    author: "Bob",
    website: "https://bob.example",
    message: "Cool site!",
  })) as { id: string; status: string };
  assert.equal(signed.status, "pending");
  await assert.rejects(
    () => guestbook.callMethod({ role: "anon" }, "remove", { id: signed.id }),
    OrbAuthError,
  );
  await guestbook.callMethod({ role: "owner" }, "setStatus", {
    id: signed.id,
    status: "approved",
  });
});

function makeMockBucket(map: Map<string, string>): R2Bucket {
  return {
    async get(key: string) {
      const val = map.get(key);
      if (!val) return null;
      return {
        body: new Blob([val]).stream(),
        httpMetadata: { contentType: "text/plain" },
      };
    },
  } as unknown as R2Bucket;
}

test("Hub isolates R2 media buckets per site and routes each subdomain safely", async () => {
  const jackMap = new Map<string, string>([["jack/logo.txt", "jack-bytes"]]);
  const andrewMap = new Map<string, string>([["score.txt", "andrew-bytes"]]);
  const lukeMap = new Map<string, string>([["track.txt", "luke-bytes"]]);

  const env = {
    MEDIA_BUCKET: makeMockBucket(jackMap),
    ANDREW_MEDIA_BUCKET: makeMockBucket(andrewMap),
    LUKE_MEDIA_BUCKET: makeMockBucket(lukeMap),
    ASSETS: {
      fetch: async () => new Response("Not found", { status: 404 }),
    } as unknown as Fetcher,
    ORBIT_HANDLE_DOMAIN: "harrhy.xyz",
    ORBIT_PDS_URL: "https://pds.harrhy.xyz",
    ORBIT_HUB_OWNER_DID: "did:plc:realjack",
  } as unknown as HubEnv;

  assert.equal(getSiteMediaBucket(env, "jack"), env.MEDIA_BUCKET);
  assert.equal(getSiteMediaBucket(env, "andrew"), env.ANDREW_MEDIA_BUCKET);
  assert.equal(getSiteMediaBucket(env, "luke"), env.LUKE_MEDIA_BUCKET);
  assert.equal(siteMediaKey("jack", "photo.jpg"), "jack/photo.jpg");
  assert.equal(siteMediaKey("andrew", "photo.jpg"), "photo.jpg");
  assert.equal(siteMediaKey("luke", "photo.jpg"), "photo.jpg");

  const edgeRouter = createEdgeRouter({ env });
  const jackAsset = await serveR2SiteAsset(env, "jack", "logo.txt");
  assert.equal(await jackAsset.text(), "jack-bytes");

  const andrewAsset = await edgeRouter.fetch(
    new Request("https://andrewgossecomposer.com/asset/site/andrew/score.txt"),
  );
  assert.equal(await andrewAsset.text(), "andrew-bytes");

  const lukeAsset = await edgeRouter.fetch(
    new Request("https://luke.jackharrhy.dev/asset/site/luke/track.txt"),
  );
  assert.equal(await lukeAsset.text(), "luke-bytes");

  assert.equal(getOperatorDid(env), "did:plc:realjack");
  assert.deepEqual(getConfiguredSiteOwner(env, "jack"), {
    did: "did:plc:realjack",
    handle: "jack.harrhy.xyz",
  });
  assert.equal(getConfiguredSiteOwner(env, "andrew"), null);
  assert.equal(
    getOperatorDid({ ORBIT_PDS_URL: "https://pds.harrhy.xyz" } as HubEnv),
    null,
  );
  assert.equal(
    getConfiguredSiteOwner(
      { ORBIT_PDS_URL: "https://pds.harrhy.xyz" } as HubEnv,
      "andrew",
    ),
    null,
  );

  assert.deepEqual(resolveHostTarget(new URL("https://auth.harrhy.xyz/")), {
    app: "auth",
  });
  assert.deepEqual(resolveHostTarget(new URL("https://teacms.harrhy.xyz/")), {
    app: "cms",
  });
  assert.deepEqual(
    resolveHostTarget(new URL("https://andrewgossecomposer.com/")),
    { app: "site", siteId: "andrew" },
  );

  // Caddy HTTPS *.harrhy.localhost reverse-proxy routing preserves subdomain & protocol
  const caddyCmsUrl = resolvePublicRequestUrl(
    new Request("http://cms.harrhy.localhost/andrew", {
      headers: { "X-Forwarded-Proto": "https" },
    }),
  );
  assert.equal(caddyCmsUrl.href, "https://cms.harrhy.localhost/andrew");
  assert.equal(
    buildSubdomainOrigin(caddyCmsUrl, env, "auth"),
    "https://auth.harrhy.localhost",
  );
  assert.equal(
    buildSubdomainOrigin(caddyCmsUrl, env, "andrew"),
    "https://andrew.harrhy.localhost",
  );
  assert.equal(
    buildSubdomainOrigin(
      new URL("http://cms.localhost:4210/andrew"),
      env,
      "auth",
    ),
    "http://auth.localhost:4210",
  );
  assert.deepEqual(resolveHostTarget(new URL("https://luke.jackharrhy.dev/")), {
    app: "site",
    siteId: "luke",
  });
  assert.deepEqual(resolveHostTarget(new URL("https://clank.harrhy.xyz/")), {
    app: "garden",
  });
});

test("Auth router rejects untrusted /bounce origins and serves Spaces-scoped OAuth metadata", async () => {
  const kvMap = new Map<string, string>();
  const kv = {
    get: (k: string) => kvMap.get(k) ?? null,
    put: (k: string, v: string) => {
      kvMap.set(k, v);
    },
    del: (k: string) => {
      kvMap.delete(k);
    },
  };
  const env = {
    ORBIT_HANDLE_DOMAIN: "harrhy.xyz",
    ORBIT_PDS_URL: "https://pds.harrhy.xyz",
  } as HubEnv;
  const router = createAuthRouter({
    getSession: async () => ({
      did: "did:plc:jack",
      handle: "jack.harrhy.xyz",
      accessJwt: "",
      refreshJwt: "",
      pdsUrl: "https://pds.harrhy.xyz",
      isLocal: false,
      authMode: "oauth",
    }),
    getLocalDomain: () => "harrhy.xyz",
    getSessionSecret: () => "test-secret",
    getCookieDomain: () => undefined,
    getDefaultAfterLoginUrl: () => "https://teacms.harrhy.xyz",
    isAllowedBounceOrigin: (origin, u) => isAllowedBounceOrigin(env, origin, u),
    isDevLocalPds: () => false,
    getPdsUrl: () => "https://pds.harrhy.xyz",
    createOAuthClient: (origin) =>
      createAtprotoOAuthClient({
        origin,
        handleResolver: "https://pds.harrhy.xyz",
        stateStore: createJsonKvStateStore(kv),
        sessionStore: createJsonKvSessionStore(kv),
      }),
    createDevSession: async (): Promise<PdsSession> => {
      throw new Error("unused");
    },
    renderLoginHtml: (p) => renderHtml(createElement(LoginPage, p)),
    renderClaimHtml: (p) => renderHtml(createElement(ClaimPage, p)),
  });

  const evilBounce = await router.fetch(
    new Request(
      "https://auth.harrhy.xyz/bounce?next=https://evil.example.com/steal",
    ),
  );
  assert.equal(evilBounce.status, 400);

  const okBounce = await router.fetch(
    new Request(
      "https://auth.harrhy.xyz/bounce?next=https://andrewgossecomposer.com/private",
    ),
  );
  assert.equal(okBounce.status, 303);
  const cbLoc = new URL(okBounce.headers.get("Location")!);
  assert.equal(cbLoc.origin, "https://andrewgossecomposer.com");
  assert.equal(cbLoc.pathname, "/_auth/callback");
  assert.ok(cbLoc.searchParams.get("token"));

  const metaRes = await router.fetch(
    new Request(
      "https://auth.harrhy.xyz/.well-known/oauth-client-metadata.json",
    ),
  );
  assert.equal(metaRes.status, 200);
  const meta = (await metaRes.json()) as {
    client_id: string;
    scope: string;
    redirect_uris: string[];
  };
  assert.equal(
    meta.client_id,
    "https://auth.harrhy.xyz/.well-known/oauth-client-metadata.json",
  );
  assert.deepEqual(meta.redirect_uris, [
    "https://auth.harrhy.xyz/oauth/callback",
  ]);
  assert.ok(meta.scope.includes(`space:${SITE_SPACE_TYPE}?manage=create`));

  const loginRes = await router.fetch(
    new Request("https://auth.harrhy.xyz/login"),
  );
  assert.equal(loginRes.status, 200);
  const html = await loginRes.text();
  assert.match(html, /data-doodle="silk"/);
  assert.match(html, /action="\/oauth\/login"/);
  assert.doesNotMatch(html, /ATProto|PDS|Workspaces — Clank/);
});

test("Hub logging correlates traceparent, warns on ATProto sync failures, and ships OTLP events", async () => {
  const shipped: unknown[] = [];
  const originalFetch = globalThis.fetch;
  const pending: Promise<unknown>[] = [];
  globalThis.fetch = (async (_input, init) => {
    shipped.push(JSON.parse(String(init?.body ?? "{}")));
    return Response.json({ ok: true });
  }) as typeof fetch;

  try {
    const env = {
      TELEMETRY_OTLP_URL: "https://infra.harrhy.xyz/v1/logs",
      TELEMETRY_TOKEN: "secret-telemetry-token",
      ORBIT_PDS_URL: "https://pds.harrhy.xyz",
    } as HubEnv;

    const traceId = "4bf92f3577b34da6a3ce929d0e0e4736";
    const req = new Request(
      "https://cms.harrhy.xyz/jack/edit/home?token=supersecret",
      {
        headers: {
          traceparent: `00-${traceId}-00f067aa0ba902b7-01`,
        },
      },
    );

    const res = await runHubRequestLog(
      req,
      env,
      (p) => {
        pending.push(p);
      },
      async (log) => {
        const sync = createSiteOrbSyncAdapter(
          env,
          {
            did: "did:plc:jack",
            handle: "jack.harrhy.xyz",
            accessJwt: "",
            refreshJwt: "",
            pdsUrl: "https://pds.harrhy.xyz",
            isLocal: false,
            authMode: "password",
          },
          "https://auth.harrhy.xyz",
        );
        const mirrorRes = await sync.mirrorPageSave!({
          siteId: "jack",
          rkey: "home",
          path: "home",
          title: "Home",
          subtitle: "",
          content: "hello",
          visibility: "public",
          theme: "jack",
          createdAt: "2026-12-02T00:00:00.000Z",
        });
        assert.ok(mirrorRes.warning);
        log.set({ "site.id": "jack" });
        return new Response("ok", { status: 200 });
      },
    );

    await Promise.allSettled(pending);
    assert.ok(res.headers.get("X-Request-Id"));
    assert.match(
      res.headers.get("traceparent") ?? "",
      new RegExp(`^00-${traceId}-`),
    );
    assert.equal(shipped.length, 1);
    const serialized = JSON.stringify(shipped[0]);
    assert.ok(!serialized.includes("supersecret"));
    assert.ok(!serialized.includes("secret-telemetry-token"));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("SiteOrb sync auto-refreshes expired PDS tokens via AuthStore and sanitizes unrecoverable warnings with a trace ref", async () => {
  const originalFetch = globalThis.fetch;
  const kvStore = new Map<string, string>();
  const authStoreStub = {
    kvGet: async (k: string) => kvStore.get(k) ?? null,
    kvPut: async (k: string, v: string) => {
      kvStore.set(k, v);
    },
    kvDel: async (k: string) => {
      kvStore.delete(k);
    },
  };
  const fakeAuthStore = {
    idFromName: () => "singleton",
    get: () => authStoreStub,
    getByName: () => authStoreStub,
  };

  let failRefresh = false;
  globalThis.fetch = (async (input, init) => {
    const url = String(input);
    const auth = new Headers(init?.headers).get("Authorization");
    if (url.endsWith("/xrpc/com.atproto.repo.putRecord")) {
      if (auth === "Bearer fresh-access-jwt") {
        return Response.json({
          uri: "at://did:plc:jack/com.whtwnd.blog.entry/home",
          cid: "bafyok",
        });
      }
      return new Response(
        JSON.stringify({
          error: "ExpiredToken",
          message: "Token has expired",
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url.endsWith("/xrpc/com.atproto.server.refreshSession")) {
      if (failRefresh) {
        return new Response(
          JSON.stringify({
            error: "ExpiredToken",
            message: "Token has expired",
          }),
          { status: 400, headers: { "Content-Type": "application/json" } },
        );
      }
      return Response.json({
        accessJwt: "fresh-access-jwt",
        refreshJwt: "fresh-refresh-jwt",
      });
    }
    return Response.json({ ok: true });
  }) as typeof fetch;

  try {
    const env = {
      ORBIT_PDS_URL: "https://pds.harrhy.xyz",
      AUTH_STORE: fakeAuthStore,
    } as unknown as HubEnv;

    const session = {
      did: "did:plc:jack",
      handle: "jack.harrhy.xyz",
      accessJwt: "expired-access-jwt",
      refreshJwt: "valid-refresh-jwt",
      pdsUrl: "https://pds.harrhy.xyz",
      isLocal: true,
      authMode: "password" as const,
    };

    // 1. Expired accessJwt transparently refreshes, persists rotated tokens, and publishes cleanly.
    const sync = createSiteOrbSyncAdapter(
      env,
      session,
      "https://auth.harrhy.xyz",
    );
    const okRes = await sync.mirrorPageSave!({
      siteId: "jack",
      rkey: "home",
      path: "home",
      title: "Home",
      subtitle: "",
      content: "hello",
      visibility: "public",
      theme: "jack",
      createdAt: "2026-12-24T00:00:00.000Z",
    });
    assert.equal(okRes.warning, undefined);
    assert.equal(
      okRes.publishedUri,
      "at://did:plc:jack/com.whtwnd.blog.entry/home",
    );
    const persisted = JSON.parse(
      kvStore.get("pds-session-tokens:did:plc:jack") ?? "{}",
    ) as { accessJwt?: string; refreshJwt?: string };
    assert.equal(persisted.accessJwt, "fresh-access-jwt");
    assert.equal(persisted.refreshJwt, "fresh-refresh-jwt");

    // 2. When refresh also fails, warning is sanitized with trace ref and never leaks raw JSON.
    kvStore.clear();
    failRefresh = true;
    const traceId = "99992f3577b34da6a3ce929d0e0e4736";
    const req = new Request("https://teacms.harrhy.xyz/jack/edit/home", {
      headers: { traceparent: `00-${traceId}-00f067aa0ba902b7-01` },
    });
    await runHubRequestLog(
      req,
      env,
      () => {},
      async () => {
        const failRes = await sync.mirrorPageSave!({
          siteId: "jack",
          rkey: "home",
          path: "home",
          title: "Home",
          subtitle: "",
          content: "hello",
          visibility: "public",
          theme: "jack",
          createdAt: "2026-12-24T00:00:00.000Z",
        });
        assert.ok(failRes.warning);
        assert.match(failRes.warning, new RegExp(`Ref: ${traceId}`));
        assert.doesNotMatch(
          failRes.warning,
          /putRecord|ExpiredToken|Token has expired|\{/,
        );
        return new Response("ok", { status: 200 });
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
