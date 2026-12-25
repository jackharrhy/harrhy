import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { PdsSession } from "@harrhy/atproto";
import { createNodeSqlStorage, OrbAuthError } from "@harrhy/orbit";
import { createHubContext } from "../src/context.ts";
import { resolveHostTarget, type HubEnv } from "../src/env.ts";
import { createArtbinStore } from "../src/orbs/artbin/store.ts";
import { HUB_APPS } from "../src/routers/app-registry.tsx";
import {
  createArtbinRouter,
  type ArtbinBucketLike,
} from "../src/routers/artbin/index.tsx";

const OPERATOR_DID = "did:plc:jackoperator";
const STRANGER_DID = "did:plc:strangeruser";
const OPERATOR_TOKEN = "artbin-operator-secret-token";

interface StoredR2Entry {
  bytes: Uint8Array;
  contentType?: string;
  customMetadata?: Record<string, string>;
  etag: string;
}

function toBytes(
  value: Uint8Array | ArrayBuffer | ReadableStream | string,
): Promise<Uint8Array> | Uint8Array {
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
  if (typeof value === "string") return new TextEncoder().encode(value);
  return new Response(value).arrayBuffer().then((ab) => new Uint8Array(ab));
}

function createMemoryR2Bucket() {
  const objects = new Map<string, StoredR2Entry>();

  const bucket: ArtbinBucketLike & {
    keys(): string[];
    has(key: string): boolean;
  } = {
    async put(key, value, options) {
      const bytes = await toBytes(value);
      const etag = createHash("sha256")
        .update(bytes)
        .digest("hex")
        .slice(0, 32);
      objects.set(key, {
        bytes,
        contentType: options?.httpMetadata?.contentType,
        customMetadata: options?.customMetadata,
        etag,
      });
    },
    async get(key) {
      const found = objects.get(key);
      if (!found) return null;
      return {
        body: found.bytes,
        size: found.bytes.byteLength,
        etag: found.etag,
        httpEtag: `"${found.etag}"`,
        httpMetadata: found.contentType
          ? { contentType: found.contentType }
          : undefined,
        writeHttpMetadata(headers: Headers) {
          if (found.contentType) {
            headers.set("Content-Type", found.contentType);
          }
        },
      };
    },
    async delete(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const key of list) {
        objects.delete(key);
      }
    },
    keys() {
      return [...objects.keys()].toSorted();
    },
    has(key: string) {
      return objects.has(key);
    },
  };

  return bucket;
}

/** Minimal valid 16x16 PNG header + IEND for dimension-sniffing & SHA-256 tests. */
function makeMinimalPng(width = 16, height = 16): Uint8Array<ArrayBuffer> {
  const buf = new Uint8Array(new ArrayBuffer(33));
  // PNG signature
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  // IHDR length (13) + "IHDR"
  buf.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8);
  const view = new DataView(buf.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  buf[24] = 8; // bit depth
  buf[25] = 6; // RGBA
  return buf;
}

async function setupArtbinTest(options?: { session?: PdsSession | null }) {
  let currentSession: PdsSession | null = options?.session ?? null;
  let now = Date.UTC(2026, 11, 25, 18, 0, 0);
  const bucket = createMemoryR2Bucket();
  const store = await createArtbinStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    {
      operatorDid: OPERATOR_DID,
      now: () => {
        now += 1000;
        return now;
      },
    },
  );

  const router = createArtbinRouter(store, {
    bucket,
    readSession: async () => currentSession,
    getSessionSecret: () => "test-artbin-session-secret",
    getCookieDomain: () => "harrhy.xyz",
    getAuthOrigin: () => "https://auth.harrhy.xyz",
    localDomain: "harrhy.xyz",
    operatorDid: OPERATOR_DID,
    operatorToken: OPERATOR_TOKEN,
  });

  function fetchArtbin(path: string, init?: RequestInit): Promise<Response> {
    const url = new URL(path, "https://artbin.harrhy.xyz");
    return router.fetch(new Request(url, init));
  }

  return {
    store,
    bucket,
    router,
    fetch: fetchArtbin,
    setSession(next: PdsSession | null) {
      currentSession = next;
    },
  };
}

test("resolveHostTarget, HUB_APPS.artbin, and auth.harrhy.xyz operator service card wiring", async () => {
  assert.deepEqual(
    resolveHostTarget(new URL("https://artbin.harrhy.xyz/folders")),
    { app: "artbin" },
  );
  assert.deepEqual(
    resolveHostTarget(new URL("http://artbin.localhost:4200/")),
    { app: "artbin" },
  );
  assert.equal(HUB_APPS.artbin.id, "artbin");
  assert.equal(HUB_APPS.artbin.siteId, "artbin");
  assert.equal(
    HUB_APPS.artbin.resolveStaticAsset?.("/assets/harbour-client.js"),
    "/assets/harbour-client.js",
  );
  assert.equal(HUB_APPS.artbin.resolveStaticAsset?.("/folders"), null);

  // Verify auth.harrhy.xyz/ account home renders Artbin tile for operator only
  const operatorSession: PdsSession = {
    did: OPERATOR_DID,
    handle: "jack.harrhy.xyz",
    accessJwt: "",
    refreshJwt: "",
    pdsUrl: "https://pds.harrhy.xyz",
    isLocal: true,
  };
  const strangerSession: PdsSession = {
    did: STRANGER_DID,
    handle: "stranger.bsky.social",
    accessJwt: "",
    refreshJwt: "",
    pdsUrl: "https://bsky.social",
    isLocal: false,
  };

  function makeStubHub(session: PdsSession) {
    const env = {
      ORBIT_SESSION_SECRET: "test-secret-for-auth-home-check",
      ORBIT_HUB_OWNER_DID: OPERATOR_DID,
      ORBIT_HANDLE_DOMAIN: "harrhy.xyz",
      HARBOUR_ORBS: {
        getByName: () => ({
          getActorCapabilities: async () => null,
        }),
      },
      PLOW_ORBS: {
        getByName: () => ({
          capabilities: async () => null,
        }),
      },
    } as unknown as HubEnv;

    const baseHub = createHubContext(env);
    return {
      ...baseHub,
      auth: {
        ...baseHub.auth,
        readSession: async () => session,
      },
      sites: {
        ...baseHub.sites,
        canAccess: async () => false,
      },
    };
  }

  const operatorHomeRes = await HUB_APPS.auth.handle({
    request: new Request("https://auth.harrhy.xyz/"),
    url: new URL("https://auth.harrhy.xyz/"),
    hub: makeStubHub(operatorSession),
    log: { set() {} },
  });
  assert.equal(operatorHomeRes.status, 200);
  const operatorHomeHtml = await operatorHomeRes.text();
  assert.match(operatorHomeHtml, /Artbin/);
  assert.match(operatorHomeHtml, /https:\/\/artbin\.harrhy\.xyz/);

  const strangerHomeRes = await HUB_APPS.auth.handle({
    request: new Request("https://auth.harrhy.xyz/"),
    url: new URL("https://auth.harrhy.xyz/"),
    hub: makeStubHub(strangerSession),
    log: { set() {} },
  });
  assert.equal(strangerHomeRes.status, 200);
  const strangerHomeHtml = await strangerHomeRes.text();
  assert.doesNotMatch(strangerHomeHtml, /https:\/\/artbin\.harrhy\.xyz/);
});

test("rejects unauthenticated (401) and non-operator (403) POST mutations across all write endpoints", async () => {
  const { store, bucket, fetch, setSession } = await setupArtbinTest();

  // Seed one folder and one file as operator directly on store
  const quake = store.createFolder({ name: "Quake" }, OPERATOR_DID);
  const texBytes = makeMinimalPng(32, 32);
  await bucket.put("quake/wall.png", texBytes, {
    httpMetadata: { contentType: "image/png" },
  });
  const wall = store.registerFile(
    {
      folderId: quake.id,
      name: "wall.png",
      path: "quake/wall.png",
      size: texBytes.byteLength,
      sha256: createHash("sha256").update(texBytes).digest("hex"),
    },
    OPERATOR_DID,
  );

  // Store-level RBAC check
  assert.throws(
    () => store.createFolder({ name: "Evil" }, STRANGER_DID),
    OrbAuthError,
  );

  // 1. Unauthenticated (401)
  const rootCreateForm = new FormData();
  rootCreateForm.set("name", "Hacked");
  assert.equal(
    (await fetch("/folders", { method: "POST", body: rootCreateForm })).status,
    401,
  );

  const folderUploadForm = new FormData();
  folderUploadForm.set("action", "upload");
  folderUploadForm.append(
    "files",
    new File([new Uint8Array([1, 2, 3])], "hack.png", { type: "image/png" }),
  );
  assert.equal(
    (
      await fetch("/folder/quake", {
        method: "POST",
        body: folderUploadForm,
      })
    ).status,
    401,
  );

  const fileDeleteForm = new FormData();
  fileDeleteForm.set("action", "delete-file");
  assert.equal(
    (
      await fetch("/file/quake/wall.png", {
        method: "POST",
        body: fileDeleteForm,
      })
    ).status,
    401,
  );

  const apiUploadForm = new FormData();
  apiUploadForm.set("folderSlug", "quake");
  apiUploadForm.set(
    "file",
    new File([new Uint8Array([1, 2, 3])], "api.png", { type: "image/png" }),
  );
  assert.equal(
    (await fetch("/api/upload", { method: "POST", body: apiUploadForm }))
      .status,
    401,
  );

  // Wrong Bearer token -> 401
  const badBearerForm = new FormData();
  badBearerForm.set("folderSlug", "quake");
  badBearerForm.set(
    "file",
    new File([new Uint8Array([1, 2, 3])], "api.png", { type: "image/png" }),
  );
  assert.equal(
    (
      await fetch("/api/upload", {
        method: "POST",
        headers: { Authorization: "Bearer wrong-token" },
        body: badBearerForm,
      })
    ).status,
    401,
  );

  // 2. Signed-in non-operator (403)
  setSession({
    did: STRANGER_DID,
    handle: "stranger.harrhy.xyz",
    accessJwt: "",
    refreshJwt: "",
    pdsUrl: "https://pds.harrhy.xyz",
    isLocal: true,
  });

  const nonOpFolderForm = new FormData();
  nonOpFolderForm.set("name", "Forbidden Folder");
  assert.equal(
    (await fetch("/folders", { method: "POST", body: nonOpFolderForm })).status,
    403,
  );

  const nonOpDeleteFolder = new FormData();
  nonOpDeleteFolder.set("action", "delete-folder");
  assert.equal(
    (
      await fetch("/folder/quake", {
        method: "POST",
        body: nonOpDeleteFolder,
      })
    ).status,
    403,
  );

  const nonOpTagForm = new FormData();
  nonOpTagForm.set("action", "tag");
  nonOpTagForm.set("tagName", "rust");
  assert.equal(
    (
      await fetch("/file/quake/wall.png", {
        method: "POST",
        body: nonOpTagForm,
      })
    ).status,
    403,
  );

  const nonOpApiUpload = new FormData();
  nonOpApiUpload.set("folderId", quake.id);
  nonOpApiUpload.set(
    "file",
    new File([new Uint8Array([1, 2, 3])], "nope.png", { type: "image/png" }),
  );
  assert.equal(
    (await fetch("/api/upload", { method: "POST", body: nonOpApiUpload }))
      .status,
    403,
  );

  // Confirm nothing was altered or deleted
  assert.ok(store.getFile({ id: wall.id }));
  assert.equal(bucket.has("quake/wall.png"), true);
  assert.equal(bucket.has("quake/hack.png"), false);
});

test("operator create folder, upload files to R2, public browse, stream media, tag/untag, search, lucky, and delete with R2 cleanup", async () => {
  const { store, bucket, fetch, setSession } = await setupArtbinTest();

  // Public empty browse view
  const emptyHomeRes = await fetch("/", {
    headers: { Accept: "text/html" },
  });
  assert.equal(emptyHomeRes.status, 200);
  const emptyHomeHtml = await emptyHomeRes.text();
  assert.match(emptyHomeHtml, />artbin<\/a>/);
  assert.doesNotMatch(emptyHomeHtml, /data-hui-domain-switcher/);
  assert.match(emptyHomeHtml, /href="\/login"[^>]*data-rmx-document/);
  assert.match(emptyHomeHtml, /No folders yet/);

  // Login bounce & logout redirect
  const loginRes = await fetch("/login?returnTo=/folders");
  assert.equal(loginRes.status, 303);
  assert.equal(
    loginRes.headers.get("Location"),
    "https://auth.harrhy.xyz/bounce?next=https%3A%2F%2Fartbin.harrhy.xyz%2Ffolders",
  );

  const logoutRes = await fetch("/logout", { method: "POST" });
  assert.equal(logoutRes.status, 303);
  assert.equal(logoutRes.headers.get("Location"), "/");
  assert.match(logoutRes.headers.get("Set-Cookie") ?? "", /Max-Age=0/);

  // Sign in as operator
  setSession({
    did: OPERATOR_DID,
    handle: "jack.harrhy.xyz",
    accessJwt: "",
    refreshJwt: "",
    pdsUrl: "https://pds.harrhy.xyz",
    isLocal: true,
  });

  // Operator sees DomainSwitcher (artbin.harrhy.xyz), @jack, logout with data-rmx-document, and harbour-client.js
  const opBrowseHtml = await (await fetch("/folders")).text();
  assert.match(opBrowseHtml, /data-hui-domain-switcher/);
  assert.match(opBrowseHtml, /artbin\.harrhy\.xyz/);
  assert.match(opBrowseHtml, /@jack/);
  assert.match(opBrowseHtml, /action="\/logout"[^>]*data-rmx-document/);
  assert.match(opBrowseHtml, /\/assets\/harbour-client\.js/);

  // 1. Operator creates root folder via POST /folders
  const createRootForm = new FormData();
  createRootForm.set("name", "Quake Archive");
  createRootForm.set("description", "Classic id Tech 2 textures and sounds.");
  const createRootRes = await fetch("/folders", {
    method: "POST",
    body: createRootForm,
  });
  assert.equal(createRootRes.status, 303);
  assert.match(
    createRootRes.headers.get("Location") ?? "",
    /^\/folder\/quake-archive\?notice=/,
  );

  // 2. Operator creates subfolder via POST /folder/quake-archive
  const createSubForm = new FormData();
  createSubForm.set("action", "create-folder");
  createSubForm.set("name", "Base Wall");
  createSubForm.set("description", "Metal & rivets.");
  const createSubRes = await fetch("/folder/quake-archive", {
    method: "POST",
    body: createSubForm,
  });
  assert.equal(createSubRes.status, 303);
  assert.match(
    createSubRes.headers.get("Location") ?? "",
    /^\/folder\/quake-archive\/base-wall\?notice=/,
  );

  // 3. Operator uploads PNG texture + WAV sound via POST /folder/quake-archive/base-wall
  const pngBytes = makeMinimalPng(64, 32);
  const expectedPngSha = createHash("sha256").update(pngBytes).digest("hex");
  const wavBytes = new TextEncoder().encode("RIFF____WAVEfmt ");
  const expectedWavSha = createHash("sha256").update(wavBytes).digest("hex");

  const uploadForm = new FormData();
  uploadForm.set("action", "upload");
  uploadForm.set("source", "pak0.pak");
  uploadForm.append(
    "files",
    new File([pngBytes], "rivet_01.png", { type: "image/png" }),
  );
  uploadForm.append(
    "files",
    new File([wavBytes], "door_open.wav", { type: "audio/wav" }),
  );

  const uploadRes = await fetch("/folder/quake-archive/base-wall", {
    method: "POST",
    body: uploadForm,
  });
  assert.equal(uploadRes.status, 303);
  assert.match(
    uploadRes.headers.get("Location") ?? "",
    /^\/folder\/quake-archive\/base-wall\?notice=Uploaded\+2\+files/,
  );

  assert.equal(bucket.has("quake-archive/base-wall/rivet_01.png"), true);
  assert.equal(bucket.has("quake-archive/base-wall/door_open.wav"), true);

  // 4. Operator uploads a model via POST /api/upload using Bearer token (without session!)
  setSession(null);
  const glbBytes = new TextEncoder().encode("glTF-binary-payload");
  const apiForm = new FormData();
  apiForm.set("folderSlug", "quake-archive");
  apiForm.set("source", "cli");
  apiForm.set(
    "file",
    new File([glbBytes], "shambler.glb", { type: "model/gltf-binary" }),
  );
  const apiUploadRes = await fetch("/api/upload", {
    method: "POST",
    headers: { Authorization: `Bearer ${OPERATOR_TOKEN}` },
    body: apiForm,
  });
  assert.equal(apiUploadRes.status, 201);
  const apiUploadJson = (await apiUploadRes.json()) as {
    file: { id: string; kind: string; path: string; sha256: string };
  };
  assert.equal(apiUploadJson.file.kind, "model");
  assert.equal(apiUploadJson.file.path, "quake-archive/shambler.glb");
  assert.equal(bucket.has("quake-archive/shambler.glb"), true);

  // 5. Public browse across /, /folders, /folder/*path, /file/*path
  const publicFoldersHtml = await (await fetch("/folders")).text();
  assert.match(publicFoldersHtml, /Quake Archive/);
  assert.match(publicFoldersHtml, /3 files/);

  const publicSubfolderHtml = await (
    await fetch("/folder/quake-archive/base-wall")
  ).text();
  assert.match(publicSubfolderHtml, /Quake Archive/);
  assert.match(publicSubfolderHtml, /Base Wall/);
  assert.match(publicSubfolderHtml, /Metal &amp; rivets\.|Metal & rivets\./);
  assert.match(publicSubfolderHtml, /rivet_01\.png/);
  assert.match(publicSubfolderHtml, /64 × 32/);
  assert.match(publicSubfolderHtml, /image-rendering:\s*pixelated/);
  assert.match(publicSubfolderHtml, /<audio[^>]*controls/);

  const rivetDetail = store.getFile({
    path: "quake-archive/base-wall/rivet_01.png",
  })!;
  assert.equal(rivetDetail.file.sha256, expectedPngSha);
  assert.equal(rivetDetail.file.width, 64);
  assert.equal(rivetDetail.file.height, 32);

  const publicFileHtml = await (
    await fetch("/file/quake-archive/base-wall/rivet_01.png")
  ).text();
  assert.match(publicFileHtml, /rivet_01\.png/);
  assert.match(publicFileHtml, new RegExp(expectedPngSha));
  assert.match(publicFileHtml, /pak0\.pak/);
  assert.match(publicFileHtml, /image\/png/);

  // 6. Stream /media/:fileId/*filename + ETag 304 + ?preview=1 fallback and custom preview
  const mediaRes = await fetch(`/media/${rivetDetail.file.id}/rivet_01.png`);
  assert.equal(mediaRes.status, 200);
  assert.equal(mediaRes.headers.get("Content-Type"), "image/png");
  assert.equal(
    mediaRes.headers.get("Cache-Control"),
    "public, max-age=31536000, immutable",
  );
  const etag = mediaRes.headers.get("ETag");
  assert.ok(etag);
  const streamedBytes = new Uint8Array(await mediaRes.arrayBuffer());
  assert.deepEqual(streamedBytes, pngBytes);

  // If-None-Match returns 304
  const cachedRes = await fetch(`/media/${rivetDetail.file.id}/rivet_01.png`, {
    headers: { "If-None-Match": etag! },
  });
  assert.equal(cachedRes.status, 304);

  // ?preview=1 falls back to original object when .preview.png is absent, then serves .preview.png when present
  const fallbackPreviewRes = await fetch(
    `/media/${rivetDetail.file.id}/rivet_01.png?preview=1`,
  );
  assert.equal(fallbackPreviewRes.status, 200);
  assert.deepEqual(
    new Uint8Array(await fallbackPreviewRes.arrayBuffer()),
    pngBytes,
  );

  const customPreviewBytes = makeMinimalPng(8, 8);
  await bucket.put(
    "quake-archive/base-wall/rivet_01.png.preview.png",
    customPreviewBytes,
    { httpMetadata: { contentType: "image/png" } },
  );
  store.updateFile({ id: rivetDetail.file.id, hasPreview: true }, OPERATOR_DID);

  const customPreviewRes = await fetch(
    `/media/${rivetDetail.file.id}/rivet_01.png?preview=1`,
  );
  assert.equal(customPreviewRes.status, 200);
  assert.equal(customPreviewRes.headers.get("Content-Type"), "image/png");
  assert.deepEqual(
    new Uint8Array(await customPreviewRes.arrayBuffer()),
    customPreviewBytes,
  );

  // 7. Operator tags & untags file via POST /file/*path, then searches by query, kind, and tag
  setSession({
    did: OPERATOR_DID,
    handle: "jack.harrhy.xyz",
    accessJwt: "",
    refreshJwt: "",
    pdsUrl: "https://pds.harrhy.xyz",
    isLocal: true,
  });

  const addTag1 = new FormData();
  addTag1.set("action", "tag");
  addTag1.set("tagName", "Industrial Metal");
  const tagRes1 = await fetch("/file/quake-archive/base-wall/rivet_01.png", {
    method: "POST",
    body: addTag1,
  });
  assert.equal(tagRes1.status, 303);

  const addTag2 = new FormData();
  addTag2.set("action", "tag");
  addTag2.set("tagName", "TempTag");
  await fetch("/file/quake-archive/base-wall/rivet_01.png", {
    method: "POST",
    body: addTag2,
  });

  assert.deepEqual(
    store.getFile({ id: rivetDetail.file.id })!.tags.map((t) => t.slug),
    ["industrial-metal", "temptag"],
  );

  // Untag TempTag
  const untagForm = new FormData();
  untagForm.set("action", "untag");
  untagForm.set("tagSlug", "temptag");
  const untagRes = await fetch("/file/quake-archive/base-wall/rivet_01.png", {
    method: "POST",
    body: untagForm,
  });
  assert.equal(untagRes.status, 303);
  assert.deepEqual(
    store.getFile({ id: rivetDetail.file.id })!.tags.map((t) => t.slug),
    ["industrial-metal"],
  );

  // Search HTML & JSON APIs by query, kind, and tag
  const texBrowseHtml = await (
    await fetch("/folders?view=textures&tag=industrial-metal")
  ).text();
  assert.match(texBrowseHtml, /rivet_01\.png/);
  assert.doesNotMatch(texBrowseHtml, /shambler\.glb/);

  const queryAssetsRes = await fetch("/api/assets?q=door&kind=audio");
  assert.equal(queryAssetsRes.status, 200);
  const queryAssetsJson = (await queryAssetsRes.json()) as {
    assets: Array<{ id: string; name: string; sha256: string }>;
    total: number;
  };
  assert.equal(queryAssetsJson.total, 1);
  assert.equal(queryAssetsJson.assets[0]!.name, "door_open.wav");
  assert.equal(queryAssetsJson.assets[0]!.sha256, expectedWavSha);

  const singleAssetRes = await fetch(
    `/api/assets/${queryAssetsJson.assets[0]!.id}`,
  );
  assert.equal(singleAssetRes.status, 200);

  const assetContentMismatch = await fetch(
    `/api/assets/${queryAssetsJson.assets[0]!.id}/content?sha256=${"0".repeat(64)}`,
  );
  assert.equal(assetContentMismatch.status, 409);

  const assetContentOk = await fetch(
    `/api/assets/${queryAssetsJson.assets[0]!.id}/content?sha256=${expectedWavSha}`,
  );
  assert.equal(assetContentOk.status, 200);
  assert.deepEqual(
    new Uint8Array(await assetContentOk.arrayBuffer()),
    wavBytes,
  );

  // POST /api/lucky redirects 303 for browsers and returns JSON when Accept: application/json
  const luckyHtmlRes = await fetch("/api/lucky", { method: "POST" });
  assert.equal(luckyHtmlRes.status, 303);
  assert.match(luckyHtmlRes.headers.get("Location") ?? "", /^\/file\//);

  const luckyJsonRes = await fetch("/api/lucky", {
    method: "POST",
    headers: { Accept: "application/json" },
  });
  assert.equal(luckyJsonRes.status, 200);
  const luckyJson = (await luckyJsonRes.json()) as { href: string };
  assert.match(luckyJson.href, /^\/file\//);

  // 8. Delete file -> verifies DB removal AND R2 object + preview cleanup
  const deleteFileForm = new FormData();
  deleteFileForm.set("action", "delete-file");
  const deleteFileRes = await fetch(
    "/file/quake-archive/base-wall/rivet_01.png",
    {
      method: "POST",
      body: deleteFileForm,
    },
  );
  assert.equal(deleteFileRes.status, 303);
  assert.equal(store.getFile({ id: rivetDetail.file.id }), null);
  assert.equal(bucket.has("quake-archive/base-wall/rivet_01.png"), false);
  assert.equal(
    bucket.has("quake-archive/base-wall/rivet_01.png.preview.png"),
    false,
  );

  // 9. Delete root folder -> recursively removes subfolders, files, AND remaining R2 objects!
  const deleteFolderForm = new FormData();
  deleteFolderForm.set("action", "delete-folder");
  const deleteFolderRes = await fetch("/folder/quake-archive", {
    method: "POST",
    body: deleteFolderForm,
  });
  assert.equal(deleteFolderRes.status, 303);
  assert.match(
    deleteFolderRes.headers.get("Location") ?? "",
    /^\/folders\?notice=/,
  );

  assert.equal(store.getFolder({ slug: "quake-archive" }), null);
  assert.equal(store.getFolder({ slug: "quake-archive/base-wall" }), null);
  assert.deepEqual(bucket.keys(), []);

  // Missing folder & missing file return 404 in brutalist chrome
  const missingFolderRes = await fetch("/folder/quake-archive", {
    headers: { Accept: "text/html" },
  });
  assert.equal(missingFolderRes.status, 404);
  assert.match(await missingFolderRes.text(), /HTTP 404/);
});
