import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  markdownToProseHtml,
  sanitizeProseLinkHref,
} from "@harrhy/prose/markdown";
import { createTeaCmsRouter, validateTeaCmsAssetUpload } from "@harrhy/teacms";
import type { HubContext } from "../src/context.ts";
import type { HubEnv } from "../src/env.ts";
import {
  createArtbinRouter,
  MAX_ZIP_BYTES,
  MAX_ZIP_FILES,
  type ArtbinBucketLike,
  type ArtbinClient,
} from "../src/routers/artbin/index.tsx";
import { createEdgeRouter } from "../src/routers/edge.ts";
import { createHarbourRouter } from "../src/routers/harbour/index.ts";
import { createPublicActions } from "../src/routers/harbour/public.tsx";
import {
  ALLOWED_IMAGE_TYPES,
  type HarbourManageClient,
} from "../src/routers/harbour/types.ts";
import { buildTeaCmsDeps } from "../src/routers/teacms.tsx";
import { serveR2SiteAsset } from "../src/site-adapter.ts";
import { harbourMutationHooks } from "../src/orbs/harbour/store/mutations.ts";
import { renderThreadHtml } from "../src/views/fourm/views.tsx";

describe("TeaCMS upload allowlist, role checks & sandbox headers", () => {
  it("rejects active/scriptable MIME types and extensions", () => {
    for (const [name, mime] of [
      ["evil.html", "text/html"],
      ["evil.htm", "application/octet-stream"],
      ["evil.xhtml", "application/xhtml+xml"],
      ["icon.svg", "image/svg+xml"],
      ["icon.svg", "application/octet-stream"],
      ["app.js", "text/javascript"],
      ["mod.mjs", "application/javascript"],
      ["feed.xml", "application/xml"],
      ["photo.png", "text/html; charset=utf-8"],
      ["photo.png", "image/svg+xml"],
      ["photo.png", "image/png, text/html"],
      ["script.bin", "text/jscript"],
      ["script.bin", "text/livescript"],
      ["script.bin", "text/javascript1.5"],
      ["script.bin", "text/x-javascript"],
      ["script.bin", "text/x-ecmascript"],
      ["script.bin", "application/x-ecmascript"],
      ["sheet.bin", "text/xsl"],
      ["archive.bin", "multipart/related"],
      ["stream.bin", "multipart/x-mixed-replace"],
      ["mail.bin", "message/rfc822"],
      ["flash.bin", "application/x-shockwave-flash"],
      ["doc.xht", "application/octet-stream"],
      ["mail.eml", "application/octet-stream"],
      ["movie.swf", "application/octet-stream"],
      ["trailing.svg .", "image/png"],
    ] as const) {
      const res = validateTeaCmsAssetUpload(name, mime);
      assert.equal(res.ok, false, `expected ${name} (${mime}) to be rejected`);
      if (!res.ok) assert.equal(res.status, 415);
    }

    assert.equal(validateTeaCmsAssetUpload("photo.png", "image/png").ok, true);
    assert.equal(validateTeaCmsAssetUpload("clip.mp4", "video/mp4").ok, true);
    assert.equal(
      validateTeaCmsAssetUpload("doc.pdf", "application/pdf").ok,
      true,
    );
  });

  it("blocks viewer role before bucket.put and preserves existing object on rollback", async () => {
    let putCalls = 0;
    let deleteCalls = 0;
    const stored = new Map<string, Uint8Array>([
      ["sites/jack/existing.png", new Uint8Array([1, 2, 3])],
    ]);
    const fakeBucket = {
      async head(key: string) {
        return stored.has(key) ? { key } : null;
      },
      async get(key: string) {
        const val = stored.get(key);
        return val
          ? { body: val, httpMetadata: { contentType: "image/png" } }
          : null;
      },
      async put(key: string, val: ArrayBuffer) {
        putCalls += 1;
        stored.set(key, new Uint8Array(val));
      },
      async delete(key: string) {
        deleteCalls += 1;
        stored.delete(key);
      },
    };

    const makeHub = (writeAllowed: boolean, registerOk: boolean): HubContext =>
      ({
        env: {} as HubEnv,
        secrets: {
          sessionSecret: {} as HubContext["secrets"]["sessionSecret"],
          lastFmApiKey: null,
          telemetryToken: null,
        },
        config: {
          localDomain: "harrhy.xyz",
          isDevLocalPds: false,
          operatorDid: "did:plc:operator",
          pdsUrl: undefined,
          managingAppDid: undefined,
          spaceHostDid: undefined,
          telemetryOtlpUrl: undefined,
        },
        sites: {
          async checkManagedSpaceAccess() {
            return { read: true, write: writeAllowed };
          },
          async getStorageStats() {
            return {
              assets: [],
              assetBytes: 0,
              pageBytes: 0,
              totalBytes: 0,
              quotaBytes: 10 * 1024 * 1024,
              pageCount: 0,
              assetCount: 0,
            };
          },
          async callRpc() {
            return registerOk
              ? { ok: true, status: 200, result: {} }
              : { ok: false, status: 500, error: "register failed" };
          },
        },
        media: {
          getBucket: () => fakeBucket as unknown as R2Bucket,
          mediaKey: (siteId: string, name: string) => `sites/${siteId}/${name}`,
        },
        auth: {
          readSession: async () => null,
          buildSubdomainOrigin: () => "https://auth.harrhy.xyz",
        },
      }) as unknown as HubContext;

    const viewerSession = {
      did: "did:plc:viewer",
      handle: "viewer.harrhy.xyz",
      accessJwt: "",
      refreshJwt: "",
      pdsUrl: "",
      isLocal: false,
    };

    const viewerDeps = buildTeaCmsDeps(makeHub(false, true));
    const denied = await viewerDeps.uploadSiteAssetToR2(
      "jack",
      viewerSession,
      new File([new Uint8Array([9, 9])], "existing.png", { type: "image/png" }),
    );
    assert.equal(denied.ok, false);
    if (!denied.ok) assert.equal(denied.status, 403);
    assert.equal(putCalls, 0);

    const editorDeps = buildTeaCmsDeps(makeHub(true, false));
    const failedOverwrite = await editorDeps.uploadSiteAssetToR2(
      "jack",
      viewerSession,
      new File([new Uint8Array([4, 5])], "existing.png", { type: "image/png" }),
    );
    assert.equal(failedOverwrite.ok, false);
    assert.equal(putCalls, 1);
    assert.equal(
      deleteCalls,
      0,
      "must not delete pre-existing object on rollback",
    );
    assert.equal(stored.has("sites/jack/existing.png"), true);
  });

  it("enforces upload allowlist in createTeaCmsRouter /api/site/assets/upload", async () => {
    let uploadCalled = false;
    const router = createTeaCmsRouter({
      knownSiteIds: ["jack"],
      defaultSiteId: "jack",
      getSession: async () => ({
        did: "did:plc:editor",
        handle: "editor.harrhy.xyz",
        accessJwt: "",
        refreshJwt: "",
        pdsUrl: "",
        isLocal: false,
      }),
      getAuthOrigin: () => "https://auth.harrhy.xyz",
      getSitePublicOrigin: () => "https://jack.harrhy.xyz",
      getLocalDomain: () => "harrhy.xyz",
      getSessionSecret: () => "secret",
      isDevLocalPds: () => false,
      isOperator: () => true,
      canAccessSite: async () => true,
      getAccessibleSiteIds: () => ["jack"],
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
      uploadSiteAssetToR2: async () => {
        uploadCalled = true;
        return { ok: true, asset: {} };
      },
      devImportSite: async () => ({ imported: 0 }),
      renderEditorHtml: async () => new Response(""),
      renderAssetsHtml: async () => new Response(""),
      renderPreviewHtml: async () => "",
      renderStandaloneSiteHtml: async () => ({ status: 200 }),
    });

    const form = new FormData();
    form.set(
      "file",
      new File(["<svg onload=alert(1)></svg>"], "xss.svg", {
        type: "image/svg+xml",
      }),
    );
    const res = await router.fetch(
      new Request("https://cms.harrhy.xyz/api/site/assets/upload?site=jack", {
        method: "POST",
        body: form,
      }),
    );
    assert.equal(res.status, 415);
    assert.equal(uploadCalled, false);
  });

  it("sets nosniff, sandbox CSP, attachment on active MIME, fallback sanitizedName, and rejects traversal in serveR2SiteAsset", async () => {
    const fakeBucket = {
      async get(key: string) {
        if (key === "sites/jack/legacy.svg" || key === "jack/legacy.svg") {
          return {
            body: "<svg></svg>",
            httpMetadata: { contentType: "image/svg+xml" },
          };
        }
        if (key === "sites/jack/fallback.svg" || key === "jack/fallback.svg") {
          return {
            body: "<svg></svg>",
            httpMetadata: { contentType: "application/octet-stream" },
          };
        }
        if (key === "sites/jack/smuggled.png" || key === "jack/smuggled.png") {
          return {
            body: new Uint8Array([1, 2, 3]),
            httpMetadata: { contentType: "image/png, text/html" },
          };
        }
        if (key.endsWith("pic.png")) {
          return {
            body: new Uint8Array([1, 2, 3]),
            httpMetadata: { contentType: "image/png" },
          };
        }
        return null;
      },
    };
    const fakeEnv = {
      MEDIA_BUCKET: fakeBucket,
    } as unknown as HubEnv;

    const traversal = await serveR2SiteAsset(fakeEnv, "jack", "../secret.txt");
    assert.equal(traversal.status, 400);

    const nullByte = await serveR2SiteAsset(fakeEnv, "jack", "foo\0.png");
    assert.equal(nullByte.status, 400);

    const svgRes = await serveR2SiteAsset(fakeEnv, "jack", "legacy.svg");
    assert.equal(svgRes.status, 200);
    assert.equal(svgRes.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(
      svgRes.headers.get("Content-Security-Policy"),
      "default-src 'none'; sandbox",
    );
    assert.equal(svgRes.headers.get("Content-Disposition"), "attachment");

    // Request with "./fallback.svg" misses direct key and resolves sanitizedName "fallback.svg"
    const fallbackSvgRes = await serveR2SiteAsset(
      fakeEnv,
      "jack",
      "./fallback.svg",
    );
    assert.equal(fallbackSvgRes.status, 200);
    assert.equal(
      fallbackSvgRes.headers.get("Content-Disposition"),
      "attachment",
    );

    // Comma-separated Content-Type metadata in R2 falls back to application/octet-stream + attachment
    const smuggledMimeRes = await serveR2SiteAsset(
      fakeEnv,
      "jack",
      "smuggled.png",
    );
    assert.equal(smuggledMimeRes.status, 200);
    assert.equal(
      smuggledMimeRes.headers.get("Content-Type"),
      "application/octet-stream",
    );
    assert.equal(
      smuggledMimeRes.headers.get("Content-Disposition"),
      "attachment",
    );

    const pngRes = await serveR2SiteAsset(fakeEnv, "jack", "pic.png");
    assert.equal(pngRes.status, 200);
    assert.equal(pngRes.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(
      pngRes.headers.get("Content-Security-Policy"),
      "default-src 'none'; sandbox",
    );
    assert.equal(pngRes.headers.get("Content-Disposition"), null);
  });

  it("uses +Content-Security-Policy in bowring Caddyfile so upstream sandbox CSP is never overwritten", () => {
    const caddyfilePath = join(
      dirname(fileURLToPath(import.meta.url)),
      "../../../infra/hosts/bowring/Caddyfile",
    );
    const caddyfile = readFileSync(caddyfilePath, "utf8");
    const cspLines = caddyfile
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.includes("Content-Security-Policy"));
    assert.equal(cspLines.length, 2);
    for (const line of cspLines) {
      assert.ok(
        line.startsWith("+Content-Security-Policy "),
        `expected Caddyfile CSP directive to append with '+', got: ${line}`,
      );
    }
  });

  it("blocks /asset/site on auth/infra hosts, handles bad encoding, and rate-limits /_telemetry/vitals", async () => {
    const fakeEnv = {
      MEDIA_BUCKET: {
        async get() {
          return {
            body: new Uint8Array([1]),
            httpMetadata: { contentType: "image/png" },
          };
        },
      },
    } as unknown as HubEnv;

    const edge = createEdgeRouter({ env: fakeEnv });

    const authAsset = await edge.fetch(
      new Request("https://auth.harrhy.xyz/asset/site/jack/pic.png"),
    );
    assert.equal(authAsset.status, 404);

    const infraAsset = await edge.fetch(
      new Request("https://infra.harrhy.xyz/asset/site/jack/pic.png"),
    );
    assert.equal(infraAsset.status, 404);

    const badEncoding = await edge.fetch(
      new Request("https://jack.harrhy.xyz/asset/site/jack/%25E0%25A4%25A"),
    );
    assert.equal(badEncoding.status, 400);

    const ip = `203.0.113.${Math.floor(Math.random() * 200) + 1}`;
    for (let i = 0; i < 120; i++) {
      const okRes = await edge.fetch(
        new Request("https://jack.harrhy.xyz/_telemetry/vitals", {
          method: "POST",
          headers: {
            "CF-Connecting-IP": ip,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ path: "/", lcp: 500 }),
        }),
      );
      assert.equal(okRes.status, 204);
    }
    const limited = await edge.fetch(
      new Request("https://jack.harrhy.xyz/_telemetry/vitals", {
        method: "POST",
        headers: {
          "CF-Connecting-IP": ip,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ path: "/", lcp: 500 }),
      }),
    );
    assert.equal(limited.status, 429);
  });
});

describe("@harrhy/prose XSS hardening", () => {
  it("validates link protocols and escapes raw HTML blocks", () => {
    assert.equal(
      sanitizeProseLinkHref("https://example.com"),
      "https://example.com",
    );
    assert.equal(sanitizeProseLinkHref("mailto:a@b.com"), "mailto:a@b.com");
    assert.equal(sanitizeProseLinkHref("#section"), "#section");
    assert.equal(sanitizeProseLinkHref("/about"), "/about");
    assert.equal(sanitizeProseLinkHref("javascript:alert(1)"), null);
    assert.equal(
      sanitizeProseLinkHref("data:text/html,<script>1</script>"),
      null,
    );
    assert.equal(sanitizeProseLinkHref("vbscript:msgbox(1)"), null);

    const md = [
      "[bad](javascript:alert(1)) and [good](https://example.com)",
      "",
      '<script>alert("xss")</script>',
      "",
      '<img src=x onerror="alert(1)">',
    ].join("\n");
    const html = markdownToProseHtml(md, "jack");
    assert.ok(!html.includes('href="javascript:'));
    assert.ok(html.includes('href="https://example.com"'));
    assert.ok(!html.includes("<script>alert"));
    assert.ok(html.includes("&lt;script&gt;alert"));
    assert.ok(!html.includes("<img src=x onerror="));
    assert.ok(html.includes("&lt;img src=x onerror="));
  });
});

describe("Silicon Harbour hardening", () => {
  it("removes SVG from ALLOWED_IMAGE_TYPES and allows raster formats", () => {
    assert.equal(ALLOWED_IMAGE_TYPES.has("image/svg+xml"), false);
    assert.equal(ALLOWED_IMAGE_TYPES.has("image/png"), true);
    assert.equal(ALLOWED_IMAGE_TYPES.has("image/jpeg"), true);
    assert.equal(ALLOWED_IMAGE_TYPES.has("image/webp"), true);
    assert.equal(ALLOWED_IMAGE_TYPES.has("image/gif"), true);
    assert.equal(ALLOWED_IMAGE_TYPES.has("image/avif"), true);
  });

  it("drops invalid/non-http(s) job_url in upsertJob hook", async () => {
    const hook = harbourMutationHooks.upsertJob!;
    const ctx = {
      db: {
        select: () => ({
          from: () => ({
            where: () => ({ get: () => ({ entity_kind: "company" }) }),
          }),
        }),
      },
    } as never;
    const bad = (await hook.before!(
      ctx,
      {
        job_id: "j1",
        entity_id: "c1",
        job_title: "Eng",
        job_url: "javascript:alert(1)",
      },
      null,
    )) as Record<string, unknown>;
    assert.equal(bad.job_url, null);

    const good = (await hook.before!(
      ctx,
      {
        job_id: "j2",
        entity_id: "c1",
        job_title: "Eng",
        job_url: "https://example.com/jobs/1",
      },
      null,
    )) as Record<string, unknown>;
    assert.equal(good.job_url, "https://example.com/jobs/1");
  });

  it("hardens /media/*, /manage/image-proxy, and caps ?q= in /api/jobs", async () => {
    let seenQuery = "";
    const makeClient = (isManager: boolean): HarbourManageClient => ({
      async queryEntities() {
        return [];
      },
      async queryJobs(filters) {
        seenQuery = filters?.q ?? "";
        return [];
      },
      async queryEvents() {
        return [];
      },
      async queryNews() {
        return [];
      },
      async getActorCapabilities() {
        return {
          actorDid: "did:plc:user",
          isSuperadmin: isManager,
          systemCapabilities: [],
          managedEntityIds: [],
          adminEntityIds: [],
          moderatorEntityIds: [],
          canManageJobs: isManager,
          canManageEntities: isManager,
          canManageEvents: isManager,
          canManageNews: isManager,
          canManageImports: isManager,
          canReadAnalytics: isManager,
        };
      },
      async queryImportSources() {
        return [];
      },
      async queryAuditLog() {
        return [];
      },
      mutate() {
        return {};
      },
    });

    const auth = {
      getSession: async () => ({
        did: "did:plc:user",
        handle: "user.harrhy.xyz",
        accessJwt: "",
        refreshJwt: "",
        pdsUrl: "",
        isLocal: false,
      }),
      getSessionSecret: () => "test-secret",
      getAuthOrigin: () => "https://auth.harrhy.xyz",
    };

    const media = {
      async get(key: string) {
        if (key === "harbour/old.svg") {
          return {
            body: new Uint8Array([60, 115, 118, 103, 62]),
            contentType: "image/svg+xml",
          };
        }
        return null;
      },
      async put() {},
      async list() {
        return [];
      },
      async delete() {},
    };

    const nonManagerRouter = createHarbourRouter(makeClient(false), auth, {
      media,
    });

    const publicActions = createPublicActions(makeClient(false), auth, {
      media,
    });
    const badMedia = await (publicActions.mediaAsset as Function)({
      url: new URL("https://siliconharbour.dev/media/%E0%A4%A"),
    });
    assert.equal(badMedia.status, 400);

    const svgMedia = await nonManagerRouter.fetch(
      new Request("https://siliconharbour.dev/media/old.svg"),
    );
    assert.equal(svgMedia.status, 200);
    assert.equal(svgMedia.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(
      svgMedia.headers.get("Content-Security-Policy"),
      "default-src 'none'; sandbox",
    );
    assert.equal(svgMedia.headers.get("Content-Disposition"), "attachment");

    const forbiddenProxy = await nonManagerRouter.fetch(
      new Request(
        "https://siliconharbour.dev/manage/image-proxy?url=https%3A%2F%2Fsiliconharbour.dev%2Flogo.png",
      ),
    );
    assert.equal(forbiddenProxy.status, 403);

    const longQ = "a".repeat(250);
    const apiRes = await nonManagerRouter.fetch(
      new Request(`https://siliconharbour.dev/api/jobs?q=${longQ}`),
    );
    assert.equal(apiRes.status, 200);
    assert.equal(seenQuery.length, 120);

    const managerRouter = createHarbourRouter(makeClient(true), auth, {
      media,
    });
    const origFetch = globalThis.fetch;
    try {
      globalThis.fetch = async () =>
        new Response(null, {
          status: 302,
          headers: { Location: "https://evil.example/secret" },
        });
      const redirectRes = await managerRouter.fetch(
        new Request(
          "https://siliconharbour.dev/manage/image-proxy?url=https%3A%2F%2Fsiliconharbour.dev%2Fredirect",
        ),
      );
      assert.equal(redirectRes.status, 403);

      globalThis.fetch = async () =>
        new Response("<svg></svg>", {
          status: 200,
          headers: { "Content-Type": "image/svg+xml" },
        });
      const svgProxyRes = await managerRouter.fetch(
        new Request(
          "https://siliconharbour.dev/manage/image-proxy?url=https%3A%2F%2Fsiliconharbour.dev%2Fbad.svg",
        ),
      );
      assert.equal(svgProxyRes.status, 415);

      globalThis.fetch = async () =>
        new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { "Content-Type": "image/png" },
        });
      const okProxyRes = await managerRouter.fetch(
        new Request(
          "https://siliconharbour.dev/manage/image-proxy?url=https%3A%2F%2Fsiliconharbour.dev%2Fok.png",
        ),
      );
      assert.equal(okProxyRes.status, 200);
      assert.equal(okProxyRes.headers.get("X-Content-Type-Options"), "nosniff");
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

function makeArtbinFileRow(i: number, size: number) {
  return {
    id: `f-${i}`,
    folder_id: "folder-1",
    name: `file-${i}.bin`,
    path: `pack/file-${i}.bin`,
    kind: "other" as const,
    mime_type: "application/octet-stream",
    size,
    width: null,
    height: null,
    sha256: null,
    source: null,
    source_archive: null,
    has_preview: 0,
    created_at: Date.now(),
  };
}

describe("Artbin ZIP caps & sandbox headers", () => {
  it("rejects folder-download exceeding MAX_ZIP_FILES or MAX_ZIP_BYTES before fetching R2", async () => {
    let r2GetCalls = 0;
    const bucket: ArtbinBucketLike = {
      async put() {},
      async get() {
        r2GetCalls += 1;
        return {
          body: new Uint8Array([1, 2, 3]),
          httpMetadata: { contentType: "text/html" },
        };
      },
      async delete() {},
    };

    const tooManyFilesClient = {
      getFolder: async () => ({
        folder: { id: "folder-1", slug: "pack", name: "pack" },
        files: [],
        breadcrumbs: [],
      }),
      listFolderTreeFiles: async () =>
        Array.from({ length: MAX_ZIP_FILES + 1 }, (_, i) =>
          makeArtbinFileRow(i, 10),
        ),
    } as unknown as ArtbinClient;

    const r1 = createArtbinRouter(tooManyFilesClient, { bucket });
    const res1 = await r1.fetch(
      new Request("https://artbin.harrhy.xyz/folder-download/pack"),
    );
    assert.equal(res1.status, 413);
    assert.equal(r2GetCalls, 0);

    const tooLargeClient = {
      getFolder: async () => ({
        folder: { id: "folder-1", slug: "pack", name: "pack" },
        files: [],
        breadcrumbs: [],
      }),
      listFolderTreeFiles: async () => [
        makeArtbinFileRow(1, MAX_ZIP_BYTES + 1),
      ],
    } as unknown as ArtbinClient;

    const r2 = createArtbinRouter(tooLargeClient, { bucket });
    const res2 = await r2.fetch(
      new Request("https://artbin.harrhy.xyz/folder-download/pack"),
    );
    assert.equal(res2.status, 413);
    assert.equal(r2GetCalls, 0);
  });

  it("adds nosniff, sandbox CSP, and attachment for HTML/SVG on media and assetContent", async () => {
    const bucket: ArtbinBucketLike = {
      async put() {},
      async get() {
        return {
          body: "<html><body>hi</body></html>",
          httpMetadata: { contentType: "text/html" },
        };
      },
      async delete() {},
    };
    const client = {
      getFile: async () => ({
        file: {
          id: "f1",
          folder_id: "folder-1",
          name: "page.html",
          path: "pack/page.html",
          kind: "other",
          mime_type: "text/html",
          size: 28,
          width: null,
          height: null,
          sha256: null,
          source: null,
          source_archive: null,
          has_preview: 0,
          created_at: Date.now(),
        },
        folder: null,
        breadcrumbs: [],
        tags: [],
      }),
    } as unknown as ArtbinClient;

    const router = createArtbinRouter(client, { bucket });
    for (const url of [
      "https://artbin.harrhy.xyz/media/f1/page.html",
      "https://artbin.harrhy.xyz/api/assets/f1/content",
    ]) {
      const res = await router.fetch(new Request(url));
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
      assert.equal(
        res.headers.get("Content-Security-Policy"),
        "default-src 'none'; sandbox",
      );
      assert.equal(res.headers.get("Content-Disposition"), "attachment");
    }
  });
});

describe("4orm non-breaking hygiene", () => {
  it("neutralizes </style breakout in thread custom_css while keeping custom_html intact", async () => {
    const html = await renderThreadHtml({
      thread: {
        id: 1,
        title: "Test Thread",
        author_id: 1,
        author_username: "alice",
        author_display_name: "Alice",
        created_at: "2026-01-01T00:00:00Z",
        is_pinned: 0,
        is_locked: 0,
        custom_css: "body { color: red; }</STYLE><script>alert(1)</script>",
        custom_html: '<div class="widget">custom widget</div>',
      },
      posts: [],
      member: null,
      page: 1,
      total_pages: 1,
      watching: false,
      media: [],
    });
    assert.ok(html.includes("<\\/style>"));
    assert.ok(!html.includes("</STYLE><script>"));
    assert.ok(html.includes('<div class="widget">custom widget</div>'));
  });
});
