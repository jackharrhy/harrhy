import assert from "node:assert/strict";
import test from "node:test";
import {
  applyKeyTransform,
  evaluateBucketAudit,
} from "../src/bucket-audit.ts";
import {
  buildSandboxedObjectHeaders,
  type BucketLike,
  type BucketObjectBodyLike,
  type BucketObjectLike,
} from "../src/buckets.ts";
import { isActiveAssetType } from "../src/http.ts";
import type { IrBucketPrefixSpec } from "../src/codegen/types.ts";
import {
  createStorageContract,
  invertKeyTransform,
  isBlobReceipt,
} from "../src/storage.ts";
import { OrbAuthError, OrbValidationError } from "../src/types.ts";

function createMemoryBucket(): BucketLike & { keys: Map<string, Uint8Array> } {
  const keys = new Map<string, Uint8Array>();
  const meta = new Map<string, { contentType?: string; uploaded: Date }>();
  return {
    keys,
    async head(key: string): Promise<BucketObjectLike | null> {
      const data = keys.get(key);
      if (!data) return null;
      const m = meta.get(key)!;
      return {
        key,
        size: data.byteLength,
        etag: `etag-${key}`,
        uploaded: m.uploaded,
        httpMetadata: { contentType: m.contentType },
      };
    },
    async get(key: string): Promise<BucketObjectBodyLike | null> {
      const data = keys.get(key);
      if (!data) return null;
      const m = meta.get(key)!;
      return {
        key,
        size: data.byteLength,
        etag: `etag-${key}`,
        uploaded: m.uploaded,
        httpMetadata: { contentType: m.contentType },
        body: new ReadableStream({
          start(c) {
            c.enqueue(data);
            c.close();
          },
        }),
        async arrayBuffer() {
          return data.slice().buffer;
        },
      };
    },
    async put(key, value, options) {
      let bytes: Uint8Array;
      if (typeof value === "string") bytes = new TextEncoder().encode(value);
      else if (value instanceof ArrayBuffer) bytes = new Uint8Array(value);
      else if (ArrayBuffer.isView(value))
        bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      else bytes = new Uint8Array();
      keys.set(key, bytes);
      const uploaded = new Date("2026-12-20T00:00:00Z");
      meta.set(key, {
        contentType: options?.httpMetadata?.contentType,
        uploaded,
      });
      return {
        key,
        size: bytes.byteLength,
        etag: `etag-${key}`,
        uploaded,
        httpMetadata: options?.httpMetadata,
      };
    },
    async delete(k) {
      for (const key of Array.isArray(k) ? k : [k]) {
        keys.delete(key);
        meta.delete(key);
      }
    },
    async list(options) {
      const pfx = options?.prefix ?? "";
      const objects: BucketObjectLike[] = [];
      for (const [key, data] of keys) {
        if (!key.startsWith(pfx)) continue;
        const m = meta.get(key)!;
        objects.push({
          key,
          size: data.byteLength,
          etag: `etag-${key}`,
          uploaded: m.uploaded,
          httpMetadata: { contentType: m.contentType },
        });
      }
      return { objects, truncated: false };
    },
  };
}

const TEST_SPECS: readonly IrBucketPrefixSpec[] = [
  {
    id: "site-media-jack",
    bucketName: "harrhy-media",
    prefix: "jack/",
    parentRuleId: null,
    ownership: {
      kind: "tracked",
      sources: [
        {
          orbNodeId: "do:SiteOrbObject",
          target: { kind: "instance", name: "site:jack" },
          tableName: "site_assets",
          colName: "r2_key",
          transform: { kind: "identity" },
        },
      ],
      sidecars: [],
      segmentRef: null,
    },
    contentRules: [],
    graceHours: 24,
    auditSchedule: "daily",
    writePolicy: {
      kind: "capability",
      modelId: "teacms",
      objectType: "site",
      relation: "editor",
      target: { kind: "systemOrStatic", objectId: "jack" },
    },
    keyShape: { kind: "nestedPath" },
    publicUrlPrefix: "/asset/site/jack/",
    allowActiveContent: false,
  },
  {
    id: "ref-board-media",
    bucketName: "harrhy-media",
    prefix: "jack/ref/",
    parentRuleId: "site-media-jack",
    ownership: {
      kind: "tracked",
      sources: [
        {
          orbNodeId: "do:SiteOrbObject",
          target: { kind: "instance", name: "site:jack" },
          tableName: "site_assets",
          colName: "r2_key",
          transform: { kind: "identity" },
        },
      ],
      sidecars: [],
      segmentRef: {
        orbNodeId: "do:RefBoardOrbObject",
        target: { kind: "instance", name: "site:jack:plugin:ref" },
        tableName: "ref_boards",
        colName: "id",
      },
    },
    contentRules: [],
    graceHours: 24,
    auditSchedule: "daily",
    writePolicy: {
      kind: "capability",
      modelId: "teacms",
      objectType: "site",
      relation: "editor",
      target: { kind: "systemOrStatic", objectId: "jack" },
    },
    keyShape: { kind: "scopedSegment", segmentName: "boardId" },
    publicUrlPrefix: "/asset/site/jack/ref/",
    allowActiveContent: false,
  },
  {
    id: "harbour-media",
    bucketName: "harrhy-media",
    prefix: "harbour/",
    parentRuleId: null,
    ownership: {
      kind: "tracked",
      sources: [
        {
          orbNodeId: "do:HarbourOrbObject",
          target: { kind: "instance", name: "singleton" },
          tableName: "entities",
          colName: "entity_logo_r2_key",
          transform: {
            kind: "rewritePrefix",
            fromPrefix: "/media/",
            toPrefix: "harbour/",
          },
        },
      ],
      sidecars: [],
      segmentRef: null,
    },
    contentRules: [],
    graceHours: 24,
    auditSchedule: "daily",
    writePolicy: {
      kind: "capability",
      modelId: "harbour",
      objectType: "entity",
      relation: "moderator",
      target: { kind: "anyInstance" },
    },
    keyShape: { kind: "scopedSegment", segmentName: "folder" },
    publicUrlPrefix: "/media/",
    allowActiveContent: false,
  },
  {
    id: "harbour-pdfs",
    bucketName: "harrhy-media",
    prefix: "harbour/pdfs/",
    parentRuleId: "harbour-media",
    ownership: {
      kind: "tracked",
      sources: [
        {
          orbNodeId: "do:HarbourOrbObject",
          target: { kind: "instance", name: "singleton" },
          tableName: "jobs",
          colName: "pdf_r2_key",
          transform: { kind: "identity" },
        },
      ],
      sidecars: [],
      segmentRef: null,
    },
    contentRules: [],
    graceHours: 24,
    auditSchedule: "daily",
    writePolicy: {
      kind: "capability",
      modelId: "harbour",
      objectType: "system",
      relation: "manage_jobs",
      target: { kind: "systemOrStatic", objectId: null },
    },
    keyShape: { kind: "nestedPath" },
    publicUrlPrefix: null,
    allowActiveContent: false,
  },
  {
    id: "fourm-media",
    bucketName: "harrhy-fourm",
    prefix: "",
    parentRuleId: null,
    ownership: {
      kind: "tracked",
      sources: [
        {
          orbNodeId: "do:FourmOrbObject",
          target: { kind: "instance", name: "singleton" },
          tableName: "fourm_media",
          colName: "storage_path",
          transform: { kind: "identity" },
        },
      ],
      sidecars: [],
      segmentRef: null,
    },
    contentRules: [],
    graceHours: 24,
    auditSchedule: "daily",
    writePolicy: { kind: "authenticated", scopedToActor: true },
    keyShape: { kind: "scopedSegment", segmentName: "username" },
    publicUrlPrefix: "/media/",
    allowActiveContent: false,
  },
  {
    id: "artbin-files",
    bucketName: "harrhy-artbin",
    prefix: "",
    parentRuleId: null,
    ownership: {
      kind: "tracked",
      sources: [
        {
          orbNodeId: "do:ArtbinOrbObject",
          target: { kind: "instance", name: "singleton" },
          tableName: "artbin_files",
          colName: "path",
          transform: { kind: "identity" },
        },
      ],
      sidecars: [
        { kind: "appendSuffix", suffix: ".preview.png" },
        { kind: "replaceExt", fromExt: ".bsp", toExt: ".artbin-bsp.json" },
      ],
      segmentRef: null,
    },
    contentRules: [],
    graceHours: 24,
    auditSchedule: "onDemand",
    writePolicy: { kind: "operator" },
    keyShape: { kind: "nestedPath" },
    publicUrlPrefix: null,
    allowActiveContent: true,
  },
  {
    id: "plow-cameras",
    bucketName: "harrhy-plow",
    prefix: "plow/cameras/",
    parentRuleId: null,
    ownership: {
      kind: "timeSeriesArchive",
      sources: [
        {
          orbNodeId: "do:CameraOrbObject",
          target: { kind: "instance", name: "cameras" },
          tableName: "camera_frames",
          colName: "r2_key",
          transform: { kind: "identity" },
        },
      ],
      coldBucket: null,
    },
    contentRules: [],
    graceHours: 24,
    auditSchedule: "onDemand",
    writePolicy: { kind: "orbInternal" },
    keyShape: {
      kind: "timePartitioned",
      scopeSegment: "cameraId",
      style: "isoDay",
    },
    publicUrlPrefix: null,
    allowActiveContent: false,
  },
];

test("openScope vs openInternalScope enforces unspoofable orbInternal boundary", async () => {
  const buckets = new Map([["harrhy-plow", createMemoryBucket()]]);
  const contract = createStorageContract({
    specs: TEST_SPECS,
    resolveBucket: (name) => buckets.get(name) ?? null,
    operatorDid: "did:plc:op",
  });

  // User principal (even operator!) CANNOT open orbInternal rule
  assert.throws(
    () => contract.openScope("plow-cameras", { did: "did:plc:op" }),
    OrbAuthError,
  );
  // Internal scope CANNOT open non-orbInternal rule
  assert.throws(() => contract.openInternalScope("artbin-files"), OrbAuthError);

  const camScope = contract.openInternalScope("plow-cameras");
  const r = await camScope.put(
    { scope: "nl511_1", partition: "2027-01-01", leaf: "120000.jpg" },
    "jpgbytes",
    { httpMetadata: { contentType: "image/jpeg" } },
  );
  assert.equal(r.r2Key, "plow/cameras/nl511_1/2027-01-01/120000.jpg");
  assert.equal(r.publicUrl, null);
  assert.ok(isBlobReceipt(r));

  // putExistingKey does not double-prefix
  const r2 = await camScope.putExistingKey(r.r2Key, "jpgbytes2", {
    httpMetadata: { contentType: "image/jpeg" },
  });
  assert.equal(r2.r2Key, r.r2Key);
});

test("child-prefix exclusion jail prevents parent rules from encroaching on child namespaces", async () => {
  const media = createMemoryBucket();
  const contract = createStorageContract({
    specs: TEST_SPECS,
    resolveBucket: (name) => (name === "harrhy-media" ? media : null),
    operatorDid: "did:plc:op",
  });

  const jackScope = contract.openScope("site-media-jack", { did: "did:plc:op" });
  const refScope = contract.openScope("ref-board-media", { did: "did:plc:op" });
  const harbourScope = contract.openScope("harbour-media", { did: "did:plc:op" });
  const pdfScope = contract.openScope("harbour-pdfs", { did: "did:plc:op" });

  // site-media-jack CANNOT write into jack/ref/...
  await assert.rejects(
    () => jackScope.put({ path: "ref/bogus/img.png" }, "x"),
    OrbValidationError,
  );
  // harbour-media CANNOT write into harbour/pdfs/...
  await assert.rejects(
    () => harbourScope.put({ segment: "pdfs", path: "job.pdf" }, "x"),
    OrbValidationError,
  );

  // Legitimate writes succeed and harbour-media.list() excludes harbour/pdfs/
  const refR = await refScope.put({ segment: "board-1", path: "pic.png" }, "a", {
    httpMetadata: { contentType: "image/png" },
  });
  assert.equal(refR.r2Key, "jack/ref/board-1/pic.png");
  assert.equal(refR.publicUrl, "/asset/site/jack/ref/board-1/pic.png");

  const imgR = await harbourScope.put(
    { segment: "images", path: "icon.webp" },
    "b",
    { httpMetadata: { contentType: "image/webp" } },
  );
  assert.equal(imgR.r2Key, "harbour/images/icon.webp");
  assert.equal(imgR.dbValue, "/media/images/icon.webp");
  assert.equal(imgR.publicUrl, "/media/images/icon.webp");

  await pdfScope.put({ path: "j1.pdf" }, "pdf", {
    httpMetadata: { contentType: "application/pdf" },
  });

  const listed = await harbourScope.list();
  assert.deepEqual(
    listed.objects.map((o) => o.key),
    ["harbour/images/icon.webp"],
  );
});

test("scopedToActor, allowActiveContent, putAndTrack safe rollback, and putSidecar", async () => {
  const fourm = createMemoryBucket();
  const artbin = createMemoryBucket();
  const contract = createStorageContract<{ did: string; username?: string }>({
    specs: TEST_SPECS,
    resolveBucket: (name) =>
      name === "harrhy-fourm" ? fourm : name === "harrhy-artbin" ? artbin : null,
    operatorDid: "did:plc:op",
    resolveActorSegment: (p) => p.username ?? null,
  });

  const alice = contract.openScope("fourm-media", {
    did: "did:plc:alice",
    username: "alice",
  });

  // Cross-actor write rejected
  await assert.rejects(
    () => alice.put({ segment: "bob", path: "hack.png" }, "x"),
    OrbAuthError,
  );
  // Active content (HTML/SVG) blocked when allowActiveContent=false
  await assert.rejects(
    () =>
      alice.put({ segment: "alice", path: "xss.svg" }, "<svg/>", {
        httpMetadata: { contentType: "image/svg+xml" },
      }),
    OrbValidationError,
  );

  // putAndTrack rolls back NEW blob when trackFn throws
  await assert.rejects(
    () =>
      alice.putAndTrack(
        { segment: "alice", path: "new.png" },
        "bytes",
        { httpMetadata: { contentType: "image/png" } },
        async () => {
          throw new Error("DB quota exceeded");
        },
      ),
    /DB quota exceeded/,
  );
  assert.equal(fourm.keys.has("alice/new.png"), false);

  // putAndTrack PRESERVES pre-existing committed blob if overwrite trackFn fails
  await alice.put({ segment: "alice", path: "existing.png" }, "v1", {
    httpMetadata: { contentType: "image/png" },
  });
  await assert.rejects(
    () =>
      alice.putAndTrack(
        { segment: "alice", path: "existing.png" },
        "v2",
        { httpMetadata: { contentType: "image/png" } },
        async () => {
          throw new Error("DB write failed");
        },
      ),
    /DB write failed/,
  );
  assert.equal(fourm.keys.has("alice/existing.png"), true);

  // Artbin allows active content (.svg) and validates declared sidecars
  const artScope = contract.openScope("artbin-files", { did: "did:plc:op" });
  const mapR = await artScope.put({ path: "maps/dust.bsp" }, "bsp");
  const sidecarR = await artScope.putSidecar(
    mapR.r2Key,
    "maps/dust.artbin-bsp.json",
    "{}",
  );
  assert.equal(sidecarR.r2Key, "maps/dust.artbin-bsp.json");
  await assert.rejects(
    () => artScope.putSidecar(mapR.r2Key, "maps/dust.undeclared.txt", "bad"),
    OrbValidationError,
  );

  // Round-trip: receipt minted by StorageScope passes evaluateBucketAudit with 0 drift!
  const transform = {
    kind: "rewritePrefix" as const,
    fromPrefix: "/media/",
    toPrefix: "harbour/",
  };
  assert.equal(
    applyKeyTransform(invertKeyTransform("harbour/images/a.webp", transform), transform),
    "harbour/images/a.webp",
  );

  const audit = evaluateBucketAudit({
    bucket: "harrhy-artbin",
    specs: TEST_SPECS,
    objects: [
      { key: mapR.r2Key, size: 3, uploaded: "2026-12-20T00:00:00Z" },
      { key: sidecarR.r2Key, size: 2, uploaded: "2026-12-20T00:00:00Z" },
    ],
    r2Truncated: false,
    dbTruncated: false,
    dbKeysByRule: new Map([["artbin-files", new Set([mapR.dbValue])]]),
  });
  assert.equal(audit.status, "ok");
  assert.equal(audit.orphanCount, 0);
});

test("adversarial hardening: blocks shape bypasses, MIME/ext mismatch, BiDi spoofing, %2e/%2f smuggling, 0-byte uploads, and copyObject active-content escalation", async () => {
  const media = createMemoryBucket();
  const fourm = createMemoryBucket();
  const plow = createMemoryBucket();

  const strictSpecs: IrBucketPrefixSpec[] = TEST_SPECS.map((s) =>
    s.id === "harbour-pdfs"
      ? {
          ...s,
          allowedContentTypes: ["application/pdf"],
          allowedExtensions: [".pdf"],
        }
      : s.id === "plow-cameras"
        ? {
            ...s,
            allowedContentTypes: ["image/jpeg", "video/h264"],
            allowedExtensions: [".jpg", ".h264"],
          }
        : s,
  );

  const contract = createStorageContract<{
    did: string;
    isOperator?: boolean;
    username?: string;
  }>({
    specs: strictSpecs,
    resolveBucket: (name) =>
      name === "harrhy-media"
        ? media
        : name === "harrhy-fourm"
          ? fourm
          : name === "harrhy-plow"
            ? plow
            : null,
    operatorDid: "did:plc:op",
    isOperator: (p) => p.isOperator === true,
    resolveActorSegment: (p) => p.username ?? null,
  });

  const op = { did: "did:plc:op", isOperator: true };
  const alice = { did: "did:plc:alice", username: "alice" };

  // 1. putExistingKey enforces BlobKeyShape (ref-board-media requires boardId/<path>)
  await assert.rejects(
    () =>
      contract
        .openScope("ref-board-media", op)
        .putExistingKey("jack/ref/no-board.png", "x", {
          httpMetadata: { contentType: "image/png" },
        }),
    OrbValidationError,
  );

  // 2. putExistingKey enforces TimePartitionStyle (plow-cameras requires YYYY-MM-DD)
  await assert.rejects(
    () =>
      contract
        .openInternalScope("plow-cameras")
        .putExistingKey("plow/cameras/cam1/NOT-A-DATE/x.jpg", "x", {
          httpMetadata: { contentType: "image/jpeg" },
        }),
    OrbValidationError,
  );

  // 3. MIME & extension allowlists enforced on harbour-pdfs
  await assert.rejects(
    () =>
      contract
        .openScope("harbour-pdfs", op)
        .put({ path: "movie.mp4" }, "x", {
          httpMetadata: { contentType: "video/mp4" },
        }),
    OrbValidationError,
  );
  await assert.rejects(
    () =>
      contract
        .openScope("harbour-pdfs", op)
        .put({ path: "fake.pdf" }, "x", {
          httpMetadata: { contentType: "video/mp4" },
        }),
    OrbValidationError,
  );

  // 4. Unicode BiDi override (RLO U+202E) filename spoofing rejected
  await assert.rejects(
    () =>
      contract
        .openScope("fourm-media", alice)
        .put({ segment: "alice", path: "photo\u202egnp.png" }, "x", {
          httpMetadata: { contentType: "image/png" },
        }),
    /BiDi/,
  );

  // 5. Empty 0-byte upload rejected by default
  await assert.rejects(
    () =>
      contract
        .openScope("fourm-media", alice)
        .put({ segment: "alice", path: "empty.png" }, "", {
          httpMetadata: { contentType: "image/png" },
        }),
    OrbValidationError,
  );

  // 6. copyObject / moveObject cannot escalate .png -> .svg (allowActiveContent=false)
  const jackScope = contract.openScope("site-media-jack", op);
  await jackScope.put({ path: "ok.png" }, "png", {
    httpMetadata: { contentType: "image/png" },
  });
  await assert.rejects(
    () => jackScope.copyObject("jack/ok.png", "jack/evil.svg"),
    OrbValidationError,
  );
  await assert.rejects(
    () => jackScope.moveObject("jack/ok.png", "jack/evil.html"),
    OrbValidationError,
  );

  // 7. Percent-encoded traversal (%2e%2e%2f) blocked
  await assert.rejects(
    () =>
      jackScope.put({ path: "%2e%2e%2fharbour/pwn.png" }, "x", {
        httpMetadata: { contentType: "image/png" },
      }),
    /percent-encoded/,
  );

  // 8. Omitting contentType on rule with allowedContentTypes MUST fail (P0-1)
  await assert.rejects(
    () => contract.openScope("harbour-pdfs", op).put({ path: "doc.pdf" }, "pdfbytes"),
    OrbValidationError,
  );
  // Comma-smuggled MIME header rejected even when matching prefix (P0-1)
  await assert.rejects(
    () =>
      contract
        .openScope("harbour-media", op)
        .put({ segment: "images", path: "a.png" }, "png", {
          httpMetadata: { contentType: "image/png, text/html" },
        }),
    OrbValidationError,
  );

  // 9. Cross-actor exfiltration via copyObject / get / head / list blocked (P0-2)
  const bob = { did: "did:plc:bob", username: "bob" };
  await contract
    .openScope("fourm-media", bob)
    .put({ segment: "bob", path: "secret.png" }, "bob-data", {
      httpMetadata: { contentType: "image/png" },
    });
  const aliceScope = contract.openScope("fourm-media", alice);
  await assert.rejects(
    () => aliceScope.copyObject("bob/secret.png", "alice/stolen.png"),
    OrbAuthError,
  );
  await assert.rejects(() => aliceScope.get("bob/secret.png"), OrbAuthError);
  await assert.rejects(() => aliceScope.head("bob/secret.png"), OrbAuthError);
  await assert.rejects(
    () => aliceScope.list({ subPrefix: "bob/" }),
    OrbAuthError,
  );

  // 10. Source Content-Type smuggling on copyObject blocked (P0-3)
  await media.put("jack/legacy-html.bin", "<html>", {
    httpMetadata: { contentType: "text/html" },
  });
  await assert.rejects(
    () => jackScope.copyObject("jack/legacy-html.bin", "jack/innocent.png"),
    OrbValidationError,
  );

  // 11. Query/fragment '?' / '#' active extension bypass in http.ts & buckets.ts blocked (P0-4)
  assert.equal(isActiveAssetType({ filename: "jack/payload.svg?1" }), true);
  assert.equal(isActiveAssetType({ filename: "exploit.html#foo" }), true);
  await assert.rejects(
    () =>
      jackScope.put({ path: "photo.png?1" }, "x", {
        httpMetadata: { contentType: "image/png" },
      }),
    /fullwidth|'?'/,
  );

  // 12. Unicode NFD, zero-width \u200b, trailing slash, whitespace segment, and RFC 8187 Content-Disposition (P1-2)
  await assert.rejects(
    () =>
      jackScope.put({ path: "cafe\u0301.png" }, "x", {
        httpMetadata: { contentType: "image/png" },
      }),
    /NFC/,
  );
  await assert.rejects(
    () =>
      jackScope.put({ path: "evil.png\u200b" }, "x", {
        httpMetadata: { contentType: "image/png" },
      }),
    /Unicode control/,
  );
  await assert.rejects(
    () =>
      jackScope.put({ path: "dir/" }, "x", {
        httpMetadata: { contentType: "image/png" },
      }),
    /end with '\/'/,
  );
  const unicodeHeaders = buildSandboxedObjectHeaders("jack/日本語.png", {
    key: "jack/日本語.png",
    size: 10,
    etag: "e1",
    uploaded: new Date(),
    httpMetadata: { contentType: "image/png" },
  });
  assert.match(
    unicodeHeaders.get("Content-Disposition") ?? "",
    /filename\*=UTF-8''/,
  );

  // 13. Empty 0-byte ReadableStream & maxBytes enforcement (P1-3)
  const emptyStream = new ReadableStream({
    start(c) {
      c.close();
    },
  });
  await assert.rejects(
    () =>
      jackScope.put({ path: "empty-stream.png" }, emptyStream, {
        httpMetadata: { contentType: "image/png" },
      }),
    OrbValidationError,
  );
  await assert.rejects(
    () =>
      jackScope.put({ path: "big.png" }, "1234567890", {
        httpMetadata: { contentType: "image/png" },
        maxBytes: 5,
      }),
    /maximum allowed size/,
  );

  // 14. list() blocks subPrefix child probing (P1-4)
  await assert.rejects(
    () => jackScope.list({ subPrefix: "ref/" }),
    OrbValidationError,
  );

  // 15. adoptKey enforces BlobKeyShape & putSidecar requires existing parent + passive MIME (P1-5)
  await assert.rejects(
    () => contract.openScope("ref-board-media", op).adoptKey("jack/ref/no-board.png"),
    OrbValidationError,
  );
  const artbin = createMemoryBucket();
  const artContract = createStorageContract<{ did: string; isOperator?: boolean }>({
    specs: strictSpecs,
    resolveBucket: (name) => (name === "harrhy-artbin" ? artbin : null),
    operatorDid: "did:plc:op",
    isOperator: (p) => p.isOperator === true,
  });
  const artScope = artContract.openScope("artbin-files", op);
  await assert.rejects(
    () => artScope.putSidecar("maps/missing.bsp", "maps/missing.bsp.preview.png", "png"),
    /does not exist/,
  );
  await artScope.put({ path: "maps/real.bsp" }, "bsp");
  await assert.rejects(
    () =>
      artScope.putSidecar("maps/real.bsp", "maps/real.bsp.preview.png", "<html>", {
        httpMetadata: { contentType: "text/html" },
      }),
    OrbValidationError,
  );

  // 16. Web File auto-extraction of contentType & rawFilename (P2-1)
  const pdfFile = new File(["%PDF-1.7"], "resume.pdf", {
    type: "application/pdf",
  });
  const pdfReceipt = await contract
    .openScope("harbour-pdfs", op)
    .put({ path: "resume.pdf" }, pdfFile);
  assert.equal(pdfReceipt.contentType, "application/pdf");
  assert.equal(pdfReceipt.r2Key, "harbour/pdfs/resume.pdf");
});

test("V2 adversarial & adherence hardening: actor list prefix, leading slash, sidecars, publicReadScope, streams, metadata", async () => {
  const fourmBucket = createMemoryBucket();
  await fourmBucket.put("alice/avatar.png", "a");
  await fourmBucket.put("alice-admin/secret.png", "b");

  const baseMeta = {
    parentRuleId: null,
    contentRules: [] as const,
    graceHours: 24,
    auditSchedule: "daily" as const,
  };
  const fourmSpec: IrBucketPrefixSpec = {
    ...baseMeta,
    id: "fourm-media",
    bucketName: "harrhy-fourm",
    prefix: "",
    ownership: { kind: "staticAssets" },
    writePolicy: { kind: "authenticated", scopedToActor: true },
    keyShape: { kind: "scopedSegment", segmentName: "username" },
    publicUrlPrefix: "https://4orm.harrhy.xyz/media/",
    allowActiveContent: false,
    allowedContentTypes: ["image/"],
    allowedExtensions: [".png"],
  };
  const adminChildSpec: IrBucketPrefixSpec = {
    ...baseMeta,
    id: "fourm-admin",
    bucketName: "harrhy-fourm",
    prefix: "admin/",
    ownership: { kind: "staticAssets" },
    writePolicy: { kind: "operator" },
    keyShape: { kind: "nestedPath" },
    publicUrlPrefix: null,
    allowActiveContent: false,
  };
  const artbinSpec: IrBucketPrefixSpec = {
    ...baseMeta,
    id: "artbin-files",
    bucketName: "harrhy-artbin",
    prefix: "",
    ownership: {
      kind: "tracked",
      sources: [
        {
          orbNodeId: "artbin-orb",
          target: { kind: "instance", name: "default" },
          tableName: "artbin_files",
          colName: "path",
          transform: { kind: "identity" },
        },
      ],
      sidecars: [{ kind: "appendSuffix", suffix: ".preview.png" }],
      segmentRef: null,
    },
    writePolicy: { kind: "operator" },
    keyShape: { kind: "nestedPath" },
    publicUrlPrefix: "https://artbin.harrhy.xyz/files/",
    allowActiveContent: true,
  };
  const logsSpec: IrBucketPrefixSpec = {
    ...baseMeta,
    id: "telemetry-logs",
    bucketName: "harrhy-telemetry",
    prefix: "logs/",
    ownership: { kind: "staticAssets" },
    writePolicy: { kind: "orbInternal" },
    keyShape: { kind: "timePartitioned", scopeSegment: null, style: "isoDay" },
    publicUrlPrefix: null,
    allowActiveContent: false,
  };

  await fourmBucket.put("admin/secret.png", "top-secret");
  const artbinBucket = createMemoryBucket();
  const telemetryBucket = createMemoryBucket();

  const contract = createStorageContract<{ did: string; handle?: string; isOp?: boolean }>({
    specs: [fourmSpec, adminChildSpec, artbinSpec, logsSpec],
    resolveBucket: (name) =>
      name === "harrhy-fourm"
        ? fourmBucket
        : name === "harrhy-artbin"
          ? artbinBucket
          : name === "harrhy-telemetry"
            ? telemetryBucket
            : null,
    operatorDid: "did:plc:op",
    isOperator: async (p) => p.isOp === true,
    resolveActorSegment: async (p) => p.handle ?? null,
  });

  const alice = { did: "did:plc:alice", handle: "alice" };
  const op = { did: "did:plc:op", isOp: true };

  // P0-1: list({ subPrefix: "alice" }) without trailing slash must NOT leak alice-admin/*
  const aliceScope = contract.openScope("fourm-media", alice);
  const listed = await aliceScope.list({ subPrefix: "alice" });
  assert.deepEqual(
    listed.objects.map((o) => o.key),
    ["alice/avatar.png"],
  );

  // P0-2: leading slash on read cannot bypass child-prefix exclusion on root rule
  await assert.rejects(() => aliceScope.get("/admin/secret.png"), OrbValidationError);
  await assert.rejects(() => aliceScope.head("admin/secret.png"), OrbValidationError);
  // list({ subPrefix: "admin" }) without trailing slash blocked as child rule stem
  const opFourmScope = contract.openScope("fourm-media", op);
  await assert.rejects(() => opFourmScope.list({ subPrefix: "admin" }), OrbValidationError);

  // Carbon #1 P0: openPublicReadScope jails reads to public rule and blocks private child rule
  const pubScope = contract.openPublicReadScope("fourm-media");
  assert.ok(await pubScope.get("alice/avatar.png"));
  await assert.rejects(() => pubScope.get("admin/secret.png"), OrbValidationError);
  assert.throws(() => contract.openPublicReadScope("fourm-admin"), OrbAuthError);

  // Carbon #1 P0: sidecars cannot bypass putSidecar via put/putExistingKey
  const artScope = contract.openScope("artbin-files", op);
  await assert.rejects(
    () => artScope.put({ path: "maps/test.bsp.preview.png" }, "<html>", { httpMetadata: { contentType: "text/html" } }),
    /putSidecar/,
  );
  await assert.rejects(
    () => artScope.putExistingKey("maps/test.bsp.preview.png", "<html>", { httpMetadata: { contentType: "text/html" } }),
    /putSidecar/,
  );

  // P0-3: ReadableStream<string> encodes cleanly instead of zeroing bytes, invalid chunk rejected
  const strStream = new ReadableStream({
    start(c) {
      c.enqueue("hello-world");
      c.close();
    },
  });
  const strReceipt = await aliceScope.put(
    { segment: "alice", path: "photo (1).png" },
    strStream,
    { httpMetadata: { contentType: "image/png" } },
  );
  assert.equal(strReceipt.sizeBytes, 11);
  // P1: RFC 3986 encodes parentheses in publicUrl
  assert.equal(
    strReceipt.publicUrl,
    "https://4orm.harrhy.xyz/media/alice/photo%20%281%29.png",
  );

  const badStream = new ReadableStream({
    start(c) {
      c.enqueue({ notBytes: true } as unknown as Uint8Array);
      c.close();
    },
  });
  await assert.rejects(
    () =>
      aliceScope.put({ segment: "alice", path: "bad.png" }, badStream, {
        httpMetadata: { contentType: "image/png" },
      }),
    OrbValidationError,
  );

  // P1: intrinsic File.name / Blob.type cannot be masked by options override
  const disguisedSvg = new File(["<svg/>"], "xss.svg", { type: "image/svg+xml" });
  await assert.rejects(
    () =>
      aliceScope.put({ segment: "alice", path: "safe.png" }, disguisedSvg, {
        rawFilename: "safe.png",
        httpMetadata: { contentType: "image/png" },
      }),
    OrbValidationError,
  );

  // P1: bare extension ".png" rejected
  await assert.rejects(
    () =>
      aliceScope.put({ segment: "alice", path: ".png" }, "abc", {
        httpMetadata: { contentType: "image/png" },
      }),
    OrbValidationError,
  );

  // P1: customMetadata / httpMetadata CR/LF injection rejected
  await assert.rejects(
    () =>
      aliceScope.put({ segment: "alice", path: "ok.png" }, "abc", {
        httpMetadata: { contentType: "image/png" },
        customMetadata: { note: "bad\r\nheader" },
      }),
    OrbValidationError,
  );

  // P1: adoptKey enforces auth & extension allowlist
  await assert.rejects(
    () => aliceScope.adoptKey("bob/other.png"),
    OrbAuthError,
  );
  await assert.rejects(
    () => aliceScope.adoptKey("alice/not-png.txt"),
    OrbValidationError,
  );

  // P1: timePartitioned rejects invalid calendar dates (2026-02-31)
  const logsScope = contract.openInternalScope("telemetry-logs");
  await assert.rejects(
    () => logsScope.put({ partition: "2026-02-31.ndjson.gz" }, "gz"),
    OrbValidationError,
  );
  assert.equal(
    logsScope.formatKey({ partition: "2026-02-28.ndjson.gz" }).r2Key,
    "logs/2026-02-28.ndjson.gz",
  );

  // P1: invalid DID rejected by default
  const badActorScope = contract.openScope("fourm-media", { did: "not-a-did", handle: "alice" });
  await assert.rejects(
    () => badActorScope.put({ segment: "alice", path: "a.png" }, "x", { httpMetadata: { contentType: "image/png" } }),
    OrbAuthError,
  );

  // deleteMany deletes validated keys in batch
  await aliceScope.deleteMany(["alice/avatar.png", "alice/photo (1).png"]);
  assert.equal(await aliceScope.head("alice/avatar.png"), null);
});
