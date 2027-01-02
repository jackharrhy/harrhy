import assert from "node:assert/strict";
import test from "node:test";
import {
  applyKeyTransform,
  deriveSidecarParentKeys,
  evaluateBucketAudit,
  extractChromeJsonAssetRefs,
  extractMarkdownAssetRefs,
  extractRefBoardAssetRefs,
  matchPrefixRule,
} from "../src/bucket-audit.ts";
import type { IrBucketPrefixSpec } from "../src/codegen/types.ts";

const NOW_MS = Date.parse("2027-01-01T12:00:00Z");
const OLD_UPLOAD = "2026-12-20T00:00:00Z";
const FRESH_UPLOAD = "2027-01-01T11:30:00Z"; // 30m old (within 24h grace)

const SAMPLE_SPECS: readonly IrBucketPrefixSpec[] = [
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
  },
  {
    id: "plugin-8mb-runtime",
    bucketName: "harrhy-media",
    prefix: "_runtime/8mb/",
    parentRuleId: null,
    ownership: { kind: "staticAssets" },
    contentRules: [],
    graceHours: 24,
    auditSchedule: "daily",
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
        { kind: "appendSuffix", suffix: ".thumbnail.webp" },
        { kind: "replaceExt", fromExt: ".bsp", toExt: ".artbin-bsp.json" },
      ],
      segmentRef: null,
    },
    contentRules: [],
    graceHours: 24,
    auditSchedule: "onDemand",
  },
];

test("matchPrefixRule chooses longest matching prefix", () => {
  assert.equal(
    matchPrefixRule(SAMPLE_SPECS, "harrhy-media", "jack/ref/b1/img.png")?.id,
    "ref-board-media",
  );
  assert.equal(
    matchPrefixRule(SAMPLE_SPECS, "harrhy-media", "jack/photo.png")?.id,
    "site-media-jack",
  );
  assert.equal(
    matchPrefixRule(SAMPLE_SPECS, "harrhy-media", "rogue/foo.png"),
    null,
  );
});

test("applyKeyTransform rewrites Harbour /media/ prefix cleanly", () => {
  assert.equal(
    applyKeyTransform("/media/images/icon-1.webp", {
      kind: "rewritePrefix",
      fromPrefix: "/media/",
      toPrefix: "harbour/",
    }),
    "harbour/images/icon-1.webp",
  );
});

test("extractMarkdownAssetRefs skips code fences & backticks, parses component fences & Obsidian embeds", () => {
  const md = [
    "---",
    "title: How this is built",
    "---",
    "We serve images via `/asset/...` and `/previews/foo.png`.",
    "```ts",
    'const x = "/asset/fake-in-code.png";',
    "```",
    "```component",
    "type: Project",
    "image: /asset/site/jack/real-project.webp",
    'adornments: [{"src": "/asset/legacy-adorn.png"}]',
    "```",
    "Here is an Obsidian embed: ![[my photo.png|400]]",
    "And a markdown image: ![alt](/asset/site/jack/hello%20world.png)",
    "And a legacy link: ![old](/asset/old-shot.png)",
  ].join("\n");

  const refs = extractMarkdownAssetRefs(md);
  assert.deepEqual(refs, [
    { kind: "url", value: "/asset/site/jack/real-project.webp" },
    { kind: "url", value: "/asset/legacy-adorn.png" },
    { kind: "obsidian", value: "my photo.png" },
    { kind: "url", value: "/asset/site/jack/hello%20world.png" },
    { kind: "url", value: "/asset/old-shot.png" },
  ]);
});

test("extractChromeJsonAssetRefs and extractRefBoardAssetRefs extract only media URLs", () => {
  const chrome = JSON.stringify({
    portraitUrl: "/asset/site/luke/portrait.jpg",
    categories: [{ backgroundImageUrl: "/asset/site/luke/bg.jpg" }],
    socialLinks: [{ iconUrl: "https://external.example/icon.svg" }],
  });
  assert.deepEqual(extractChromeJsonAssetRefs(chrome), [
    { kind: "url", value: "/asset/site/luke/portrait.jpg" },
    { kind: "url", value: "/asset/site/luke/bg.jpg" },
  ]);

  assert.deepEqual(
    extractRefBoardAssetRefs(
      "see `/asset/ref/example.png` and /asset/ref/real.png",
    ),
    [{ kind: "url", value: "/asset/ref/real.png" }],
  );
});

test("evaluateBucketAudit detects drift, respects graceHours, staticAssets, segmentRef, and sidecars", () => {
  const summary = evaluateBucketAudit({
    bucket: "harrhy-media",
    specs: SAMPLE_SPECS,
    objects: [
      { key: "jack/ok.png", size: 100, uploaded: OLD_UPLOAD },
      { key: "jack/my_photo.png", size: 100, uploaded: OLD_UPLOAD },
      { key: "jack/orphan-old.png", size: 500, uploaded: OLD_UPLOAD },
      { key: "jack/orphan-fresh.png", size: 500, uploaded: FRESH_UPLOAD },
      {
        key: "jack/ref/board-live/overview-v2.webp",
        size: 200,
        uploaded: OLD_UPLOAD,
      },
      {
        key: "jack/ref/board-deleted/overview-v2.webp",
        size: 300,
        uploaded: OLD_UPLOAD,
      },
      {
        key: "_runtime/8mb/ffmpeg/ffmpeg-core.wasm",
        size: 9000,
        uploaded: OLD_UPLOAD,
      },
      { key: "rogue/unclaimed.txt", size: 50, uploaded: OLD_UPLOAD },
    ],
    r2Truncated: false,
    dbTruncated: false,
    dbKeysByRule: new Map([
      [
        "site-media-jack",
        new Set(["jack/ok.png", "jack/my_photo.png", "jack/missing-in-r2.png"]),
      ],
      [
        "ref-board-media",
        new Set([
          "jack/ref/board-live/overview-v2.webp",
          "jack/ref/board-deleted/overview-v2.webp",
        ]),
      ],
      ["harbour-media", new Set()],
    ]),
    segmentRefValuesByRule: new Map([
      ["ref-board-media", new Set(["board-live"])],
    ]),
    contentRows: [
      {
        ruleId: "site-media-jack",
        orbInstance: "site:jack",
        tableName: "site_pages",
        pk: "projects",
        colName: "content",
        siteId: "jack",
        canonicalPrefix: "/asset/site/jack/",
        forbiddenLegacyPrefixes: ["/asset/", "/previews/"],
        refs: [
          { kind: "obsidian", value: "my photo.png" }, // resolves via sanitize fallback to jack/my_photo.png
          { kind: "obsidian", value: "missing-embed.png" }, // dangling
          { kind: "url", value: "/asset/site/jack/ok.png" }, // ok
          { kind: "url", value: "/asset/legacy.png" }, // legacy
        ],
      },
    ],
    siteBuckets: new Map([
      ["jack", { bucketName: "harrhy-media", keyPrefix: "jack/" }],
    ]),
    nowMs: NOW_MS,
  });

  assert.equal(summary.status, "drift");
  assert.equal(summary.danglingDbCount, 1);
  assert.equal(summary.danglingDbRefs[0]?.target, "jack/missing-in-r2.png");
  assert.equal(summary.danglingUrlCount, 1);
  assert.equal(
    summary.danglingContentUrls[0]?.target,
    "![[missing-embed.png]]",
  );
  assert.equal(summary.legacyUrlCount, 1);
  assert.equal(summary.legacyContentUrls[0]?.target, "/asset/legacy.png");
  assert.equal(summary.unclaimedCount, 1);
  assert.deepEqual(summary.unclaimedKeys, ["rogue/unclaimed.txt"]);
  // orphan-old.png (unreferenced) + board-deleted/overview-v2.webp (invalid_segment_ref);
  // orphan-fresh.png is within 24h grace; _runtime/8mb/ is staticAssets!
  assert.equal(summary.orphanCount, 2);
  assert.equal(summary.orphanBytes, 800);
  assert.deepEqual(
    summary.orphanBlobs.map((o) => [o.key, o.reason]),
    [
      ["jack/orphan-old.png", "unreferenced"],
      ["jack/ref/board-deleted/overview-v2.webp", "invalid_segment_ref"],
    ],
  );
});

test("evaluateBucketAudit recognizes Artbin sidecars and refuses to diff truncated sets", () => {
  assert.deepEqual(
    deriveSidecarParentKeys("maps/de_dust.artbin-bsp.json", [
      { kind: "replaceExt", fromExt: ".bsp", toExt: ".artbin-bsp.json" },
    ]),
    ["maps/de_dust.bsp"],
  );

  const ok = evaluateBucketAudit({
    bucket: "harrhy-artbin",
    specs: SAMPLE_SPECS,
    objects: [
      { key: "maps/de_dust.bsp", size: 1000, uploaded: OLD_UPLOAD },
      { key: "maps/de_dust.artbin-bsp.json", size: 200, uploaded: OLD_UPLOAD },
      { key: "maps/de_dust.bsp.preview.png", size: 300, uploaded: OLD_UPLOAD },
      { key: "maps/orphan.preview.png", size: 400, uploaded: OLD_UPLOAD },
    ],
    r2Truncated: false,
    dbTruncated: false,
    dbKeysByRule: new Map([["artbin-files", new Set(["maps/de_dust.bsp"])]]),
    nowMs: NOW_MS,
  });
  assert.equal(ok.status, "ok");
  assert.equal(ok.orphanCount, 1);
  assert.equal(ok.orphanBlobs[0]?.key, "maps/orphan.preview.png");

  const truncated = evaluateBucketAudit({
    bucket: "harrhy-artbin",
    specs: SAMPLE_SPECS,
    objects: [{ key: "maps/de_dust.bsp", size: 1000, uploaded: OLD_UPLOAD }],
    r2Truncated: true,
    dbTruncated: false,
    dbKeysByRule: new Map([["artbin-files", new Set(["maps/z_missing.bsp"])]]),
    nowMs: NOW_MS,
  });
  assert.equal(truncated.status, "truncated");
  assert.equal(truncated.danglingDbCount, 0);
  assert.equal(truncated.orphanCount, 0);
});
