import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  sealAuthBounce,
  unsealSession,
  type PdsSession,
} from "@harrhy/atproto";
import { createNodeSqlStorage, OrbValidationError } from "@harrhy/orbit";
import { checkCsrfOrigin, type HubEnv } from "../src/env.ts";
import { detectMimeType } from "../src/orbs/artbin/detect.ts";
import { createArtbinStore } from "../src/orbs/artbin/store.ts";
import {
  artbinRoutes,
  createArtbinRouter,
  handleArtbinRequest,
  MAX_ARTBIN_UPLOAD_BYTES,
  MAX_ZIP_BYTES,
  type ArtbinBucketLike,
  type ArtbinClient,
} from "../src/routers/artbin/index.tsx";

const HUB_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OPERATOR_DID = "did:plc:jackoperator";
const SESSION_SECRET = "artbin-hardening-test-secret-key";
const OPERATOR_TOKEN = "artbin-operator-bearer-token";

function makeMinimalPng(width = 16, height = 16): Uint8Array<ArrayBuffer> {
  const buf = new Uint8Array(new ArrayBuffer(33));
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  buf.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8);
  const view = new DataView(buf.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  buf[24] = 8;
  buf[25] = 6;
  return buf;
}

function createMockBucket() {
  const objects = new Map<
    string,
    { bytes: Uint8Array; contentType?: string; etag: string }
  >();
  let putCalls = 0;

  const bucket: ArtbinBucketLike & {
    readonly putCalls: number;
    setRaw(key: string, bytes: Uint8Array, contentType?: string): void;
    has(key: string): boolean;
  } = {
    get putCalls() {
      return putCalls;
    },
    setRaw(key, bytes, contentType) {
      const etag = createHash("sha256")
        .update(bytes)
        .digest("hex")
        .slice(0, 32);
      objects.set(key, { bytes, contentType, etag });
    },
    has(key) {
      return objects.has(key);
    },
    async put(key, value, options) {
      putCalls += 1;
      const bytes =
        value instanceof Uint8Array
          ? new Uint8Array(value)
          : value instanceof ArrayBuffer
            ? new Uint8Array(value.slice(0))
            : typeof value === "string"
              ? new TextEncoder().encode(value)
              : new Uint8Array(await new Response(value).arrayBuffer());
      const etag = createHash("sha256")
        .update(bytes)
        .digest("hex")
        .slice(0, 32);
      objects.set(key, {
        bytes,
        contentType: options?.httpMetadata?.contentType,
        etag,
      });
    },
    async get(key) {
      const entry = objects.get(key);
      if (!entry) return null;
      return {
        body: entry.bytes,
        size: entry.bytes.byteLength,
        etag: entry.etag,
        httpEtag: `"${entry.etag}"`,
        httpMetadata: entry.contentType
          ? { contentType: entry.contentType }
          : undefined,
        writeHttpMetadata(headers: Headers) {
          if (entry.contentType) {
            headers.set("Content-Type", entry.contentType);
          }
        },
      };
    },
    async delete(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) {
        objects.delete(k);
      }
    },
  };
  return bucket;
}

function compileArtbinRouteSource(source: string): RegExp {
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

function listArtbinTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...listArtbinTsFiles(full));
    else if (full.endsWith(".ts") || full.endsWith(".tsx")) out.push(full);
  }
  return out;
}

function extractOgImageMeta(html: string): string {
  const m = /<meta\s+property="og:image"\s+content="([^"]+)"/.exec(html);
  assert.ok(m, `Expected og:image meta tag in HTML`);
  return m[1]!;
}

test("Artbin views only reference registered artbinRoutes", () => {
  interface RouteEntry {
    method: string;
    regex: RegExp;
  }
  function collect(obj: Record<string, unknown>, out: RouteEntry[] = []) {
    for (const val of Object.values(obj)) {
      if (!val || typeof val !== "object") continue;
      const cand = val as { method?: unknown; pattern?: { source?: unknown } };
      if (cand.pattern && typeof cand.pattern.source === "string") {
        out.push({
          method:
            typeof cand.method === "string" ? cand.method.toUpperCase() : "ANY",
          regex: compileArtbinRouteSource(cand.pattern.source),
        });
      } else {
        collect(val as Record<string, unknown>, out);
      }
    }
    return out;
  }

  const staticPrefixes = ["/assets/", "/og.png", "/favicon"];
  const routes = collect(artbinRoutes as unknown as Record<string, unknown>);
  assert.ok(routes.length > 0);

  const failures: string[] = [];
  const patterns: Array<{ re: RegExp; method: "GET" | "FORM" }> = [
    { re: /\bhref\s*=\s*"(\/[^"]*)"/g, method: "GET" },
    { re: /\bhref\s*=\s*\{\s*`(\/[^`]*)`\s*\}/g, method: "GET" },
    { re: /\baction\s*=\s*"(\/[^"]*)"/g, method: "FORM" },
    { re: /\baction\s*=\s*\{\s*`(\/[^`]*)`\s*\}/g, method: "FORM" },
  ];

  for (const dir of ["src/views/artbin", "src/client/artbin"]) {
    for (const filePath of listArtbinTsFiles(join(HUB_ROOT, dir))) {
      const src = readFileSync(filePath, "utf8");
      const rel = relative(HUB_ROOT, filePath);
      for (const { re, method } of patterns) {
        for (const m of src.matchAll(re)) {
          const raw = m[1]!;
          const cleaned = raw
            .replace(/\$\{[^}]+\}/g, "sample")
            .split("#")[0]!
            .split("?")[0]!;
          if (!cleaned.startsWith("/") || cleaned.startsWith("//")) continue;
          if (
            staticPrefixes.some((p) => cleaned === p || cleaned.startsWith(p))
          ) {
            continue;
          }
          let resolved: "GET" | "POST" = method === "FORM" ? "POST" : "GET";
          if (method === "FORM") {
            const ctx = src.slice(
              Math.max(0, (m.index ?? 0) - 200),
              Math.min(src.length, (m.index ?? 0) + 200),
            );
            if (/\bmethod\s*=\s*["']get["']/i.test(ctx)) resolved = "GET";
          }
          const ok = routes.some(
            (r) =>
              (r.method === "ANY" || r.method === resolved) &&
              r.regex.test(cleaned),
          );
          if (!ok) {
            const line = src.slice(0, m.index ?? 0).split("\n").length;
            failures.push(`${rel}:${line} -> ${resolved} ${raw}`);
          }
        }
      }
    }
  }
  assert.deepEqual(failures, []);
});

test("assetContent & media enforce DB MIME over bogus S3 text/plain, prevent MIME escalation, and sandbox active/+xml content", async () => {
  assert.equal(detectMimeType("index.html"), "text/html");
  assert.equal(detectMimeType("legacy.htm"), "text/html");
  assert.equal(detectMimeType("doc.xhtml"), "application/xhtml+xml");

  const store = await createArtbinStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { operatorDid: OPERATOR_DID },
  );
  const bucket = createMockBucket();
  const router = createArtbinRouter(store, {
    bucket,
    operatorDid: OPERATOR_DID,
  });

  const folder = store.createFolder({ name: "Audio & Web" }, OPERATOR_DID);

  // 1. WAV file whose S3 object metadata defaulted to "text/plain; charset=utf-8" (VersityGW behavior)
  const wavBytes = new TextEncoder().encode("RIFF____WAVEfmt ");
  bucket.setRaw(
    "audio-web/bug_loop.wav",
    wavBytes,
    "text/plain; charset=utf-8",
  );
  const wavFile = store.registerFile(
    {
      folderId: folder.id,
      name: "bug_loop.wav",
      path: "audio-web/bug_loop.wav",
      mimeType: "audio/wav",
      size: wavBytes.byteLength,
      sha256: createHash("sha256").update(wavBytes).digest("hex"),
    },
    OPERATOR_DID,
  );

  for (const path of [
    `/media/${wavFile.id}/bug_loop.wav`,
    `/api/assets/${wavFile.id}/content`,
  ]) {
    const res = await router.fetch(
      new Request(`https://artbin.harrhy.xyz${path}`),
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Content-Type"), "audio/wav");
    assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(
      res.headers.get("Content-Security-Policy"),
      "default-src 'none'; sandbox",
    );
    assert.equal(res.headers.get("Content-Disposition"), null);
  }

  // ETag 304 and HEAD on /api/assets/:id/content
  const contentRes = await router.fetch(
    new Request(`https://artbin.harrhy.xyz/api/assets/${wavFile.id}/content`),
  );
  const etag = contentRes.headers.get("ETag")!;
  assert.ok(etag);
  const notMod = await router.fetch(
    new Request(`https://artbin.harrhy.xyz/api/assets/${wavFile.id}/content`, {
      headers: { "If-None-Match": etag },
    }),
  );
  assert.equal(notMod.status, 304);

  const headRes = await router.fetch(
    new Request(`https://artbin.harrhy.xyz/api/assets/${wavFile.id}/content`, {
      method: "HEAD",
    }),
  );
  assert.equal(headRes.status, 200);
  assert.equal((await headRes.arrayBuffer()).byteLength, 0);

  // 2. HTML, SVG, and Collada (+xml) force Content-Disposition: attachment even if S3 metadata says text/plain
  for (const [filename, expectedMime] of [
    ["exploit.html", "text/html"],
    ["vector.svg", "image/svg+xml"],
    ["mesh.dae", "model/vnd.collada+xml"],
  ] as const) {
    const payload = new TextEncoder().encode("<xml/>");
    bucket.setRaw(`audio-web/${filename}`, payload, "text/plain");
    const rec = store.registerFile(
      {
        folderId: folder.id,
        name: filename,
        path: `audio-web/${filename}`,
        size: payload.byteLength,
      },
      OPERATOR_DID,
    );
    for (const path of [
      `/media/${rec.id}/${filename}`,
      `/api/assets/${rec.id}/content`,
    ]) {
      const res = await router.fetch(
        new Request(`https://artbin.harrhy.xyz${path}`),
      );
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("Content-Type"), expectedMime);
      assert.equal(res.headers.get("Content-Disposition"), "attachment");
      assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
      assert.equal(
        res.headers.get("Content-Security-Policy"),
        "default-src 'none'; sandbox",
      );
    }
  }

  // 3. Untyped .bin asset cannot escalate from application/octet-stream to text/html via S3 httpMetadata
  const rawBin = new TextEncoder().encode("<script>alert(1)</script>");
  bucket.setRaw("audio-web/mystery.bin", rawBin, "text/html");
  const binRec = store.registerFile(
    {
      folderId: folder.id,
      name: "mystery.bin",
      path: "audio-web/mystery.bin",
      size: rawBin.byteLength,
    },
    OPERATOR_DID,
  );
  for (const path of [
    `/media/${binRec.id}/mystery.bin`,
    `/api/assets/${binRec.id}/content`,
  ]) {
    const res = await router.fetch(
      new Request(`https://artbin.harrhy.xyz${path}`),
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Content-Type"), "application/octet-stream");
    assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
  }
});

test("ArtbinFilePage and ArtbinFolderPage og:image URLs resolve to valid 200 responses", async () => {
  const store = await createArtbinStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { operatorDid: OPERATOR_DID },
  );
  const bucket = createMockBucket();
  const router = createArtbinRouter(store, {
    bucket,
    operatorDid: OPERATOR_DID,
  });

  // Empty folder -> /og.png (not a 404 /folder-preview/empty)
  const emptyFolder = store.createFolder({ name: "Empty" }, OPERATOR_DID);
  const emptyFolderHtml = await (
    await router.fetch(
      new Request(`https://artbin.harrhy.xyz/folder/${emptyFolder.slug}`),
    )
  ).text();
  assert.equal(extractOgImageMeta(emptyFolderHtml), "/og.png");

  // Folder without custom _folder-preview.png but with a PNG texture -> resolves to 200 image/png
  const pack = store.createFolder({ name: "Quake Pack" }, OPERATOR_DID);
  const pngBytes = makeMinimalPng(32, 32);
  bucket.setRaw("quake-pack/wall.png", pngBytes, "image/png");
  const pngFile = store.registerFile(
    {
      folderId: pack.id,
      name: "wall.png",
      path: "quake-pack/wall.png",
      size: pngBytes.byteLength,
      width: 32,
      height: 32,
    },
    OPERATOR_DID,
  );

  const collageFolderHtml = await (
    await router.fetch(
      new Request(`https://artbin.harrhy.xyz/folder/${pack.slug}`),
    )
  ).text();
  const collageOg = extractOgImageMeta(collageFolderHtml);
  const collageOgRes = await router.fetch(
    new Request(`https://artbin.harrhy.xyz${collageOg}`),
  );
  assert.equal(collageOgRes.status, 200);
  assert.equal(collageOgRes.headers.get("Content-Type"), "image/png");

  // Folder with custom preview_path -> /folder-preview/quake-pack resolves 200 with nosniff + sandbox CSP
  bucket.setRaw("quake-pack/_folder-preview.png", pngBytes, "image/png");
  store.updateFolder(
    { id: pack.id, previewPath: "quake-pack/_folder-preview.png" },
    OPERATOR_DID,
  );
  const customFolderHtml = await (
    await router.fetch(
      new Request(`https://artbin.harrhy.xyz/folder/${pack.slug}`),
    )
  ).text();
  const customFolderOg = extractOgImageMeta(customFolderHtml);
  assert.equal(customFolderOg, "/folder-preview/quake-pack");
  const previewRes = await router.fetch(
    new Request(`https://artbin.harrhy.xyz${customFolderOg}`),
  );
  assert.equal(previewRes.status, 200);
  assert.equal(previewRes.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(
    previewRes.headers.get("Content-Security-Policy"),
    "default-src 'none'; sandbox",
  );

  // PNG texture file page -> og:image uses /media/:fileId/:name?thumbnail=1 and resolves 200
  const pngFileHtml = await (
    await router.fetch(
      new Request(`https://artbin.harrhy.xyz/file/${pngFile.path}`),
    )
  ).text();
  const pngOg = extractOgImageMeta(pngFileHtml);
  assert.equal(pngOg, `/media/${pngFile.id}/wall.png?thumbnail=1`);
  const pngOgRes = await router.fetch(
    new Request(`https://artbin.harrhy.xyz${pngOg}`),
  );
  assert.equal(pngOgRes.status, 200);
  assert.equal(pngOgRes.headers.get("Content-Type"), "image/png");

  // TGA decoded game texture file page -> og:image uses ?decode=1 and resolves 200 image/png
  const tgaBytes = new Uint8Array(21);
  tgaBytes[2] = 2;
  tgaBytes[12] = 1;
  tgaBytes[14] = 1;
  tgaBytes[16] = 24;
  tgaBytes[17] = 0x20;
  tgaBytes.set([10, 20, 30], 18);
  bucket.setRaw("quake-pack/skin.tga", tgaBytes);
  const tgaFile = store.registerFile(
    {
      folderId: pack.id,
      name: "skin.tga",
      path: "quake-pack/skin.tga",
      size: tgaBytes.byteLength,
    },
    OPERATOR_DID,
  );
  const tgaFileHtml = await (
    await router.fetch(
      new Request(`https://artbin.harrhy.xyz/file/${tgaFile.path}`),
    )
  ).text();
  const tgaOg = extractOgImageMeta(tgaFileHtml);
  assert.equal(tgaOg, `/media/${tgaFile.id}/skin.tga?decode=1`);
  const tgaOgRes = await router.fetch(
    new Request(`https://artbin.harrhy.xyz${tgaOg}`),
  );
  assert.equal(tgaOgRes.status, 200);
  assert.equal(tgaOgRes.headers.get("Content-Type"), "image/png");

  // BSP map with hasPreview + walkability -> og:image resolves 200 image/webp, walkability has nosniff + CSP
  const webpBytes = new TextEncoder().encode("RIFF____WEBP");
  bucket.setRaw("quake-pack/dm1.bsp", new Uint8Array(16));
  bucket.setRaw("quake-pack/dm1.bsp.thumbnail.webp", webpBytes, "image/webp");
  bucket.setRaw(
    "quake-pack/dm1.tea-maps-walkability.json",
    new TextEncoder().encode('{"regions":[]}'),
  );
  const bspFile = store.registerFile(
    {
      folderId: pack.id,
      name: "dm1.bsp",
      path: "quake-pack/dm1.bsp",
      size: 16,
      kind: "map",
      hasPreview: true,
    },
    OPERATOR_DID,
  );
  const bspHtml = await (
    await router.fetch(
      new Request(`https://artbin.harrhy.xyz/file/${bspFile.path}`),
    )
  ).text();
  const bspOg = extractOgImageMeta(bspHtml);
  assert.equal(bspOg, `/media/${bspFile.id}/dm1.bsp?thumbnail=1`);
  const bspOgRes = await router.fetch(
    new Request(`https://artbin.harrhy.xyz${bspOg}`),
  );
  assert.equal(bspOgRes.status, 200);
  assert.equal(bspOgRes.headers.get("Content-Type"), "image/webp");

  const walkRes = await router.fetch(
    new Request(`https://artbin.harrhy.xyz/api/walkability/${bspFile.id}`),
  );
  assert.equal(walkRes.status, 200);
  assert.equal(walkRes.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(
    walkRes.headers.get("Content-Security-Policy"),
    "default-src 'none'; sandbox",
  );

  // SVG file page -> og:image falls back to /og.png (avoids attachment SVG URL)
  const svgBytes = new TextEncoder().encode("<svg></svg>");
  bucket.setRaw("quake-pack/badge.svg", svgBytes, "image/svg+xml");
  const svgFile = store.registerFile(
    {
      folderId: pack.id,
      name: "badge.svg",
      path: "quake-pack/badge.svg",
      size: svgBytes.byteLength,
    },
    OPERATOR_DID,
  );
  const svgHtml = await (
    await router.fetch(
      new Request(`https://artbin.harrhy.xyz/file/${svgFile.path}`),
    )
  ).text();
  assert.equal(extractOgImageMeta(svgHtml), "/og.png");
});

test("enforces 256 MiB upload cap via Content-Length pre-check and batch size check, plus mid-stream ZIP byte cap", async () => {
  const store = await createArtbinStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { operatorDid: OPERATOR_DID },
  );
  const bucket = createMockBucket();
  const router = createArtbinRouter(store, {
    bucket,
    operatorDid: OPERATOR_DID,
    operatorToken: OPERATOR_TOKEN,
    readSession: async () => ({
      did: OPERATOR_DID,
      handle: "jack.harrhy.xyz",
      accessJwt: "",
      refreshJwt: "",
      pdsUrl: "https://pds.harrhy.xyz",
      isLocal: true,
    }),
  });
  const folder = store.createFolder({ name: "Caps" }, OPERATOR_DID);

  // 1. Oversized Content-Length rejected with 413 before formData parsing on /api/upload and /folder/:slug
  const oversizedHeader = String(MAX_ARTBIN_UPLOAD_BYTES + 2 * 1024 * 1024);
  const apiPreCheck = await router.fetch(
    new Request("https://artbin.harrhy.xyz/api/upload", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${OPERATOR_TOKEN}`,
        "Content-Length": oversizedHeader,
      },
      body: "not-even-parsed",
    }),
  );
  assert.equal(apiPreCheck.status, 413);
  assert.equal(bucket.putCalls, 0);

  const folderPreCheck = await router.fetch(
    new Request(`https://artbin.harrhy.xyz/folder/${folder.slug}`, {
      method: "POST",
      headers: { "Content-Length": oversizedHeader },
      body: "not-even-parsed",
    }),
  );
  assert.equal(folderPreCheck.status, 413);
  assert.equal(bucket.putCalls, 0);

  // 2. Multi-file upload whose cumulative size exceeds MAX_ARTBIN_UPLOAD_BYTES is rejected with 413 without writing partial files
  const halfPlus = Math.floor(MAX_ARTBIN_UPLOAD_BYTES / 2) + 1024;
  const fakeLargeFile = (name: string) => {
    const f = new File([new Uint8Array([1])], name, {
      type: "application/octet-stream",
    });
    Object.defineProperty(f, "size", { value: halfPlus });
    return f;
  };
  const batchForm = new FormData();
  batchForm.set("folderSlug", folder.slug);
  batchForm.append("files", fakeLargeFile("part1.bin"));
  batchForm.append("files", fakeLargeFile("part2.bin"));
  const batchReq = new Request("https://artbin.harrhy.xyz/api/upload", {
    method: "POST",
    headers: { Authorization: `Bearer ${OPERATOR_TOKEN}` },
  });
  Object.defineProperty(batchReq, "formData", {
    value: async () => batchForm,
  });
  const batchRes = await router.fetch(batchReq);
  assert.equal(batchRes.status, 413);
  assert.equal(bucket.putCalls, 0);

  // 3. ZIP download sets nosniff and aborts mid-stream if R2 object size exceeds MAX_ZIP_BYTES despite stale DB size
  const sneakyBucket: ArtbinBucketLike = {
    async put() {},
    async get() {
      return {
        body: new Uint8Array(16),
        size: MAX_ZIP_BYTES + 100,
      };
    },
    async delete() {},
  };
  const sneakyClient = {
    getFolder: async () => ({
      folder: { id: "f1", slug: "pack", name: "pack" },
      files: [],
      breadcrumbs: [],
      subfolders: [],
    }),
    listFolderTreeFiles: async () => [
      {
        id: "file-1",
        folder_id: "f1",
        name: "underreported.bin",
        path: "pack/underreported.bin",
        kind: "other",
        mime_type: "application/octet-stream",
        size: 10, // Under-reported in DB
        width: null,
        height: null,
        sha256: null,
        source: null,
        source_archive: null,
        has_preview: 0,
        status: "approved",
        created_at: Date.now(),
      },
    ],
  } as unknown as ArtbinClient;

  const zipRouter = createArtbinRouter(sneakyClient, { bucket: sneakyBucket });
  const zipRes = await zipRouter.fetch(
    new Request("https://artbin.harrhy.xyz/folder-download/pack"),
  );
  assert.equal(zipRes.headers.get("X-Content-Type-Options"), "nosniff");
  await assert.rejects(() => zipRes.arrayBuffer(), /exceeds maximum size/);
});

test("Artbin login open-redirect hardening, __Host-harrhy_session callback, multi-cookie logout, CSRF guard, and path traversal checks", async () => {
  const store = await createArtbinStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { operatorDid: OPERATOR_DID },
  );
  const bucket = createMockBucket();

  // Path traversal rejected in registerFile & updateFolder
  const root = store.createFolder({ name: "Safe" }, OPERATOR_DID);
  assert.throws(
    () =>
      store.registerFile(
        {
          folderId: root.id,
          name: "evil.png",
          path: "../secret/evil.png",
          size: 10,
        },
        OPERATOR_DID,
      ),
    OrbValidationError,
  );
  assert.throws(
    () =>
      store.updateFolder(
        { id: root.id, previewPath: "safe/../../secret.png" },
        OPERATOR_DID,
      ),
    OrbValidationError,
  );

  // moveFolder renames .thumbnail.webp for non-BSP assets with hasPreview
  const target = store.createFolder({ name: "Archive" }, OPERATOR_DID);
  store.registerFile(
    {
      folderId: root.id,
      name: "hero.glb",
      path: "safe/hero.glb",
      size: 128,
      kind: "model",
      hasPreview: true,
    },
    OPERATOR_DID,
  );
  const moved = store.moveFolder(
    { id: root.id, targetParentId: target.id },
    OPERATOR_DID,
  );
  assert.deepEqual(
    moved.renames.toSorted((a, b) => a.from.localeCompare(b.from)),
    [
      { from: "safe/hero.glb", to: "archive/safe/hero.glb" },
      {
        from: "safe/hero.glb.preview.png",
        to: "archive/safe/hero.glb.preview.png",
      },
      {
        from: "safe/hero.glb.thumbnail.webp",
        to: "archive/safe/hero.glb.thumbnail.webp",
      },
    ],
  );

  const env = {
    NODE_ENV: "production",
    ORBIT_HANDLE_DOMAIN: "harrhy.xyz",
    ORBIT_SESSION_SECRET: SESSION_SECRET,
    ORBIT_HUB_OWNER_DID: OPERATOR_DID,
    ORBIT_PDS_ADMIN_PASSWORD: OPERATOR_TOKEN,
    ARTBIN_BUCKET: bucket as unknown as R2Bucket,
    ARTBIN_ORBS: {
      getByName: () => store,
    },
  } as unknown as HubEnv;

  // 1. Open-redirect / malformed returnTo payloads safely fall back to https://artbin.harrhy.xyz/
  for (const malicious of [
    "/\\evil.example/pwn",
    "//evil.example/pwn",
    "/\\http://[::1",
    "https://evil.example/pwn",
    "/ok\r\nSet-Cookie:a=b",
  ]) {
    const res = await handleArtbinRequest(
      new Request(
        `https://artbin.harrhy.xyz/login?returnTo=${encodeURIComponent(malicious)}`,
      ),
      env,
    );
    assert.equal(res.status, 303);
    assert.equal(
      res.headers.get("Location"),
      "https://auth.harrhy.xyz/bounce?next=https%3A%2F%2Fartbin.harrhy.xyz%2F",
    );
  }

  // Folder page header preserves returnTo=/folder/archive/safe in login link
  const folderPageHtml = await (
    await handleArtbinRequest(
      new Request("https://artbin.harrhy.xyz/folder/archive/safe"),
      env,
    )
  ).text();
  assert.match(
    folderPageHtml,
    /href="\/login\?returnTo=%2Ffolder%2Farchive%2Fsafe"/,
  );

  // 2. /_auth/callback issues host-only __Host-harrhy_session (no Domain=)
  const operatorSession: PdsSession = {
    did: OPERATOR_DID,
    handle: "jack.harrhy.xyz",
    accessJwt: "",
    refreshJwt: "",
    pdsUrl: "https://pds.harrhy.xyz",
    isLocal: true,
  };
  const bounceToken = await sealAuthBounce(
    operatorSession,
    "https://artbin.harrhy.xyz",
    SESSION_SECRET,
  );
  const cbRes = await handleArtbinRequest(
    new Request(
      `https://artbin.harrhy.xyz/_auth/callback?token=${encodeURIComponent(bounceToken)}&next=%2Ffolders`,
    ),
    env,
  );
  assert.equal(cbRes.status, 303);
  assert.equal(cbRes.headers.get("Location"), "/folders");
  const setCookie = cbRes.headers.get("Set-Cookie") ?? "";
  assert.match(setCookie, /^__Host-harrhy_session=/);
  assert.doesNotMatch(setCookie, /Domain=/i);
  assert.match(setCookie, /;\s*Secure/i);
  assert.match(setCookie, /;\s*HttpOnly/i);

  const rawCookieVal = /^__Host-harrhy_session=([^;]+)/.exec(setCookie)![1]!;
  const unsealed = await unsealSession(
    decodeURIComponent(rawCookieVal),
    SESSION_SECRET,
  );
  assert.equal(unsealed?.did, OPERATOR_DID);

  const cookieHeader = `__Host-harrhy_session=${rawCookieVal}`;

  // 3. Authenticated operator POST works with __Host-harrhy_session and same-origin
  const createForm = new FormData();
  createForm.set("name", "Host Cookie Folder");
  const sameOriginReq = new Request("https://artbin.harrhy.xyz/folders", {
    method: "POST",
    headers: {
      Cookie: cookieHeader,
      Origin: "https://artbin.harrhy.xyz",
    },
    body: createForm,
  });
  assert.equal(checkCsrfOrigin(sameOriginReq), null);
  const createRes = await handleArtbinRequest(sameOriginReq, env);
  assert.equal(createRes.status, 303);
  assert.ok(store.getFolder({ slug: "host-cookie-folder" }));

  // Cross-subdomain CSRF (e.g. from alice.4orm.harrhy.xyz) is blocked by checkCsrfOrigin
  const csrfAttack = new Request("https://artbin.harrhy.xyz/folders", {
    method: "POST",
    headers: {
      Cookie: cookieHeader,
      Origin: "https://alice.4orm.harrhy.xyz",
      "Sec-Fetch-Site": "same-site",
    },
  });
  assert.equal(checkCsrfOrigin(csrfAttack)?.status, 403);

  // 4. POST /logout clears __Host-harrhy_session, host-only harrhy_session, and legacy Domain=harrhy.xyz
  const logoutRes = await handleArtbinRequest(
    new Request("https://artbin.harrhy.xyz/logout", {
      method: "POST",
      headers: {
        Cookie: cookieHeader,
        Origin: "https://artbin.harrhy.xyz",
      },
    }),
    env,
  );
  assert.equal(logoutRes.status, 303);
  assert.equal(logoutRes.headers.get("Location"), "/");
  const clearCookies = logoutRes.headers.getSetCookie();
  assert.equal(clearCookies.length, 3);
  assert.ok(
    clearCookies.some(
      (c) =>
        c.startsWith("__Host-harrhy_session=;") &&
        !/Domain=/i.test(c) &&
        /Max-Age=0/.test(c),
    ),
  );
  assert.ok(
    clearCookies.some(
      (c) =>
        c.startsWith("harrhy_session=;") &&
        !/Domain=/i.test(c) &&
        /Max-Age=0/.test(c),
    ),
  );
  assert.ok(
    clearCookies.some(
      (c) =>
        c.startsWith("harrhy_session=;") &&
        /Domain=harrhy\.xyz/i.test(c) &&
        /Max-Age=0/.test(c),
    ),
  );
});
