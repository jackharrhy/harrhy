import assert from "node:assert/strict";
import test from "node:test";
import type { HarrhyAuthConfig } from "../src/config.ts";
import * as orbModule from "../src/commands/orb.ts";
import {
  parseArgsForSchema,
  resolveCatalogOrb,
  runOrb,
} from "../src/commands/orb.ts";
import { CLI_COMMANDS, dispatchCli } from "../src/index.ts";
import { ORB_CATALOG } from "../src/orb-catalog.gen.ts";

const OPERATOR_CFG: HarrhyAuthConfig = {
  token: "op-secret-token-123",
  handle: "jack.harrhy.xyz",
  did: "did:plc:bgdnqrszz5g4qfvtfagwo52u",
  capabilities: ["operator"],
  authUrl: "https://auth.harrhy.xyz",
};

const MEMBER_CFG: HarrhyAuthConfig = {
  token: "member-token-456",
  handle: "member.harrhy.xyz",
  did: "did:plc:member456",
  capabilities: [],
  authUrl: "https://auth.harrhy.xyz",
};

async function captureDispatch(argv: string[], cfg: HarrhyAuthConfig) {
  let stdout = "";
  let stderr = "";
  const code = await dispatchCli(argv, cfg, {
    stdout: (t) => {
      stdout += t;
    },
    stderr: (t) => {
      stderr += t;
    },
  });
  return { code, stdout, stderr };
}

interface RecordedFetch {
  url: string;
  method: string;
  headers: Headers;
  body: string | null;
}

async function withMockFetch<T>(
  handler: (req: RecordedFetch) => Response | Promise<Response>,
  fn: (calls: RecordedFetch[]) => Promise<T>,
): Promise<T> {
  const prevFetch = globalThis.fetch;
  const prevToken = process.env.HARRHY_TOKEN;
  const prevAuthUrl = process.env.HARRHY_AUTH_URL;
  delete process.env.HARRHY_TOKEN;
  delete process.env.HARRHY_AUTH_URL;

  const calls: RecordedFetch[] = [];
  globalThis.fetch = (async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === "string" ? init.body : null;
    const rec: RecordedFetch = { url, method, headers, body };
    calls.push(rec);
    return handler(rec);
  }) as typeof fetch;

  try {
    return await fn(calls);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevToken !== undefined) process.env.HARRHY_TOKEN = prevToken;
    if (prevAuthUrl !== undefined) process.env.HARRHY_AUTH_URL = prevAuthUrl;
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// ---------------------------------------------------------------------------
// 1. parseArgsForSchema unit tests
// ---------------------------------------------------------------------------

test("parseArgsForSchema parses strings, numbers, integers, booleans, objects, and arrays", () => {
  const schema = {
    type: "object",
    properties: {
      title: { type: "string" },
      limit: { type: "integer" },
      score: { type: "number" },
      offset: { type: "integer" },
      published: { type: "boolean" },
      archived: { type: "boolean" },
      tag: { type: "array", items: { type: "string" } },
      counts: { type: "array", items: { type: "integer" } },
      meta: { type: "object" },
    },
  };

  const parsed = parseArgsForSchema(
    [
      "--title",
      "42",
      "--limit=25",
      "--score",
      "9.75",
      "--offset",
      "-3",
      "--published",
      "--no-archived",
      "--tag",
      "rust",
      "--tag",
      "cloudflare,sqlite",
      "--counts",
      "1,2",
      "--counts",
      "3",
      "--meta",
      '{"tier":"gold"}',
    ],
    schema,
  );

  assert.deepEqual(parsed, {
    title: "42",
    limit: 25,
    score: 9.75,
    offset: -3,
    published: true,
    archived: false,
    tag: ["rust", "cloudflare", "sqlite"],
    counts: [1, 2, 3],
    meta: { tier: "gold" },
  });
});

test("parseArgsForSchema maps kebab-case flags to camelCase and snake_case schema properties", () => {
  const schema = {
    type: "object",
    properties: {
      jobId: { type: "string" },
      entity_slug: { type: "string" },
      dryRun: { type: "boolean" },
      public_signup: { type: "boolean" },
    },
  };

  const parsed = parseArgsForSchema(
    [
      "--job-id",
      "job_99",
      "--entity-slug=silicon-harbour",
      "--dry-run",
      "--no-public-signup",
    ],
    schema,
  );

  assert.deepEqual(parsed, {
    jobId: "job_99",
    entity_slug: "silicon-harbour",
    dryRun: true,
    public_signup: false,
  });
});

test("parseArgsForSchema supports --input JSON payload", () => {
  const parsed = parseArgsForSchema(
    ["--input", '{"jobId":"abc","limit":10,"tags":["a","b"]}'],
    {
      type: "object",
      properties: {
        jobId: { type: "string" },
        limit: { type: "integer" },
      },
    },
  );
  assert.deepEqual(parsed, {
    jobId: "abc",
    limit: 10,
    tags: ["a", "b"],
  });
});

test("parseArgsForSchema rejects invalid numbers, non-integers, and invalid JSON", () => {
  const schema = {
    type: "object",
    properties: {
      count: { type: "integer" },
      ratio: { type: "number" },
      meta: { type: "object" },
      active: { type: "boolean" },
    },
  };

  assert.throws(
    () => parseArgsForSchema(["--ratio", "not-a-number"], schema),
    /Invalid number/,
  );
  assert.throws(
    () => parseArgsForSchema(["--ratio", "Infinity"], schema),
    /Invalid number/,
  );
  assert.throws(
    () => parseArgsForSchema(["--ratio", ""], schema),
    /Invalid number/,
  );
  assert.throws(
    () => parseArgsForSchema(["--count", "3.14"], schema),
    /Invalid integer/,
  );
  assert.throws(
    () => parseArgsForSchema(["--meta", "{broken"], schema),
    /Invalid JSON object/,
  );
  assert.throws(
    () => parseArgsForSchema(["--meta", "[1,2]"], schema),
    /Expected JSON object/,
  );
  assert.throws(
    () => parseArgsForSchema(["--input", "{broken"], schema),
    /Invalid JSON for --input/,
  );
  assert.throws(
    () => parseArgsForSchema(["--input", "[1,2,3]"], schema),
    /--input payload must be a JSON object/,
  );
  assert.throws(
    () => parseArgsForSchema(["--active=maybe"], schema),
    /Invalid boolean/,
  );
});

// ---------------------------------------------------------------------------
// 2. Operator-only visibility tests
// ---------------------------------------------------------------------------

test("orb and catalog-generated domain shorthands are hidden when unauthenticated or non-operator", async () => {
  const prevToken = process.env.HARRHY_TOKEN;
  delete process.env.HARRHY_TOKEN;

  const catalogShorthands = [
    "harbour",
    "lists",
    "plow",
    "teacms",
    "fourm",
    "cameras",
    "weather",
    "streets",
    "power",
    "closures",
    "transit",
  ];

  const protectedCommands = ["orb", "orbs", "site", ...catalogShorthands];

  try {
    for (const cfg of [{}, MEMBER_CFG]) {
      const help = await captureDispatch(["--help"], cfg);
      assert.equal(help.code, 0);
      for (const cmd of ["orb", ...catalogShorthands]) {
        assert.doesNotMatch(help.stdout, new RegExp(`\\b${cmd}\\b`));
      }

      for (const cmd of protectedCommands) {
        const res = await captureDispatch([cmd, "--help"], cfg);
        assert.equal(res.code, 2);
        assert.match(res.stderr, new RegExp(`Unknown command: ${cmd}`));
      }
    }

    const opHelp = await captureDispatch(["--help"], OPERATOR_CFG);
    assert.equal(opHelp.code, 0);
    for (const cmd of ["orb", "fire", "infra", ...catalogShorthands]) {
      assert.match(opHelp.stdout, new RegExp(`\\b${cmd}\\b`));
    }
  } finally {
    if (prevToken !== undefined) process.env.HARRHY_TOKEN = prevToken;
  }
});

// ---------------------------------------------------------------------------
// 3. Lean ORB_CATALOG derivation & inner Orbs exposure tests
// ---------------------------------------------------------------------------

test("inner Orbs and selectors are derived purely from Lean ORB_CATALOG with zero hardcoded KNOWN_ORBS", async () => {
  assert.equal("KNOWN_ORBS" in orbModule, false);

  const expectedSingletons: readonly [string, string, string][] = [
    ["harbour", "do:HarbourOrbObject", "singleton"],
    ["lists", "do:ListsOrbObject", "lists"],
    ["plow", "do:PlowOrbObject", "plow"],
    ["fourm", "do:FourmOrbObject", "fourm"],
    ["cameras", "do:CameraOrbObject", "cameras"],
    ["weather", "do:WeatherOrbObject", "weather"],
    ["streets", "do:StreetsOrbObject", "streets"],
    ["power", "do:PowerOrbObject", "power"],
    ["closures", "do:ClosuresOrbObject", "closures"],
    ["transit", "do:TransitOrbObject", "metrobus"],
  ];

  const commandNames = new Set(CLI_COMMANDS.map((c) => c.name));
  for (const [
    telemetryId,
    expectedNodeId,
    expectedInstance,
  ] of expectedSingletons) {
    assert.equal(
      commandNames.has(telemetryId),
      true,
      `expected top-level command "${telemetryId}" derived from ORB_CATALOG`,
    );
    const catalogEntry = resolveCatalogOrb(telemetryId);
    assert.ok(catalogEntry);
    assert.equal(catalogEntry.nodeId, expectedNodeId);
    assert.equal(catalogEntry.instancing.kind, "singleton");
    if (catalogEntry.instancing.kind === "singleton") {
      assert.equal(catalogEntry.instancing.name, expectedInstance);
    }
  }

  // Verify selectors by telemetryId, pluginId, nodeId, className, and teacms -> site
  assert.equal(resolveCatalogOrb("teacms")?.nodeId, "do:SiteOrbObject");
  assert.equal(resolveCatalogOrb("site")?.nodeId, "do:SiteOrbObject");
  assert.equal(resolveCatalogOrb("guestbook")?.nodeId, "do:GuestbookOrbObject");
  assert.equal(
    resolveCatalogOrb("plugin.guestbook")?.nodeId,
    "do:GuestbookOrbObject",
  );
  assert.equal(
    resolveCatalogOrb("contact-form")?.nodeId,
    "do:ContactFormOrbObject",
  );
  assert.equal(
    resolveCatalogOrb("plugin.contact-form")?.nodeId,
    "do:ContactFormOrbObject",
  );
  assert.equal(resolveCatalogOrb("ref")?.nodeId, "do:RefBoardOrbObject");
  assert.equal(resolveCatalogOrb("plugin.ref")?.nodeId, "do:RefBoardOrbObject");
  assert.equal(
    resolveCatalogOrb("plow_source")?.nodeId,
    "do:PlowSourceOrbObject",
  );
  assert.equal(
    resolveCatalogOrb("TransitOrbObject")?.nodeId,
    "do:TransitOrbObject",
  );
  assert.equal(
    resolveCatalogOrb("do:HarbourOrbObject")?.nodeId,
    "do:HarbourOrbObject",
  );
  assert.equal(ORB_CATALOG.length >= 18, true);

  // Inner Orbs invoke their exact Lean singleton instance names directly without GET /api/orbs
  const innerOrbs: readonly [string, string, string][] = [
    ["cameras", "do:CameraOrbObject", "cameras"],
    ["weather", "do:WeatherOrbObject", "weather"],
    ["streets", "do:StreetsOrbObject", "streets"],
    ["power", "do:PowerOrbObject", "power"],
    ["closures", "do:ClosuresOrbObject", "closures"],
    ["transit", "do:TransitOrbObject", "metrobus"],
  ];

  await withMockFetch(
    (req) => {
      for (const [cmd, nodeId, inst] of innerOrbs) {
        const expectedUrl = `https://auth.harrhy.xyz/api/orbs/${encodeURIComponent(nodeId)}/${encodeURIComponent(inst)}/call/status`;
        if (req.url === expectedUrl && req.method === "POST") {
          return jsonResponse({
            ok: true,
            result: { orb: cmd, instance: inst },
          });
        }
      }
      return jsonResponse(
        { error: `unexpected ${req.method} ${req.url}` },
        404,
      );
    },
    async (calls) => {
      for (const [cmd, , inst] of innerOrbs) {
        const res = await captureDispatch(
          [cmd, "status", "--json"],
          OPERATOR_CFG,
        );
        assert.equal(res.code, 0, `failed for ${cmd}: ${res.stderr}`);
        assert.deepEqual(JSON.parse(res.stdout), { orb: cmd, instance: inst });
      }
      // 1 direct POST per inner Orb (zero GET /api/orbs round-trips!)
      assert.equal(calls.length, innerOrbs.length);
    },
  );
});

// ---------------------------------------------------------------------------
// 4. Mocked fetch tests for orb list, ops, inspect, call, shorthands & errors
// ---------------------------------------------------------------------------

test("orb list sends Bearer token and supports both { orbs } and legacy array responses", async () => {
  await withMockFetch(
    () =>
      jsonResponse({
        orbs: [
          {
            nodeId: "do:HarbourOrbObject",
            instances: ["singleton"],
            callable: true,
          },
          {
            nodeId: "do:SiteOrbObject",
            instances: ["site:jack"],
            callable: true,
          },
        ],
      }),
    async (calls) => {
      const res = await captureDispatch(
        ["orb", "list", "--json"],
        OPERATOR_CFG,
      );
      assert.equal(res.code, 0);
      assert.equal(calls.length, 1);
      assert.equal(calls[0]!.url, "https://auth.harrhy.xyz/api/orbs");
      assert.equal(calls[0]!.method, "GET");
      assert.equal(
        calls[0]!.headers.get("Authorization"),
        "Bearer op-secret-token-123",
      );
      const body = JSON.parse(res.stdout);
      assert.equal(body.orbs.length, 2);
      assert.equal(body.orbs[0].nodeId, "do:HarbourOrbObject");
    },
  );

  // Legacy bare array tolerance
  await withMockFetch(
    () => jsonResponse([{ nodeId: "do:PlowOrbObject", instances: ["plow"] }]),
    async () => {
      const res = await captureDispatch(
        ["orbs", "list", "--json"],
        OPERATOR_CFG,
      );
      assert.equal(res.code, 0);
      const body = JSON.parse(res.stdout);
      assert.deepEqual(body, {
        orbs: [{ nodeId: "do:PlowOrbObject", instances: ["plow"] }],
      });
    },
  );
});

test("orb ops and dynamic --help discover custom instances via /api/orbs or require --instance when none live", async () => {
  const sampleOps = {
    id: "do:SiteOrbObject",
    operations: [
      {
        name: "upsertPage",
        kind: "operation",
        readOnly: false,
        description: "Create or update a site page",
        group: "pages",
        inputSchema: {
          type: "object",
          properties: {
            pagePath: { type: "string", description: "URL path" },
            isDraft: { type: "boolean" },
          },
          required: ["pagePath"],
        },
      },
    ],
  };

  await withMockFetch(
    (req) => {
      if (req.url === "https://auth.harrhy.xyz/api/orbs") {
        return jsonResponse({
          orbs: [
            {
              nodeId: "do:SiteOrbObject",
              instances: ["site:jack"],
              callable: true,
            },
            {
              nodeId: "do:GuestbookOrbObject",
              instances: [],
              callable: true,
            },
          ],
        });
      }
      if (
        req.url ===
        "https://auth.harrhy.xyz/api/orbs/do%3ASiteOrbObject/site%3Ajack/ops"
      ) {
        return jsonResponse(sampleOps);
      }
      if (
        req.url ===
        "https://auth.harrhy.xyz/api/orbs/do%3AGuestbookOrbObject/site%3Ajack%3Aplugin%3Aguestbook/ops"
      ) {
        return jsonResponse({ id: "do:GuestbookOrbObject", operations: [] });
      }
      return jsonResponse({ error: `unexpected ${req.url}` }, 404);
    },
    async (calls) => {
      // `harrhy orb ops teacms --json` resolves teacms -> do:SiteOrbObject (`custom`) -> discovers `site:jack` via /api/orbs
      const opsJson = await captureDispatch(
        ["orb", "ops", "teacms", "--json"],
        OPERATOR_CFG,
      );
      assert.equal(opsJson.code, 0);
      assert.equal(calls.length, 2);
      assert.equal(calls[0]!.url, "https://auth.harrhy.xyz/api/orbs");
      assert.equal(
        calls[1]!.url,
        "https://auth.harrhy.xyz/api/orbs/do%3ASiteOrbObject/site%3Ajack/ops",
      );
      assert.equal(
        calls[1]!.headers.get("Authorization"),
        "Bearer op-secret-token-123",
      );
      assert.deepEqual(JSON.parse(opsJson.stdout), sampleOps);

      // `harrhy teacms --help` fetches /ops and prints human-readable flags
      const aliasHelp = await captureDispatch(
        ["teacms", "--help"],
        OPERATOR_CFG,
      );
      assert.equal(aliasHelp.code, 0);
      assert.match(aliasHelp.stdout, /Usage: harrhy teacms <operation>/);
      assert.match(aliasHelp.stdout, /upsertPage/);
      assert.match(aliasHelp.stdout, /--page-path <string>/);
      assert.match(aliasHelp.stdout, /\(required\)/);
      assert.match(aliasHelp.stdout, /--is-draft \[--no-is-draft\]/);

      // `harrhy orb site --help` also resolves `site` -> do:SiteOrbObject / site:jack
      const orbSiteHelp = await captureDispatch(
        ["orb", "site", "--help"],
        OPERATOR_CFG,
      );
      assert.equal(orbSiteHelp.code, 0);
      assert.match(orbSiteHelp.stdout, /upsertPage/);

      // Custom/plugin Orb with zero live instances requires --instance
      const missingInst = await captureDispatch(
        ["orb", "ops", "guestbook", "--json"],
        OPERATOR_CFG,
      );
      assert.equal(missingInst.code, 2);
      assert.match(missingInst.stderr, /--instance/);

      // Passing --instance explicitly resolves directly without hitting /api/orbs
      const beforeExplicit = calls.length;
      const explicitInst = await captureDispatch(
        [
          "orb",
          "ops",
          "guestbook",
          "--instance",
          "site:jack:plugin:guestbook",
          "--json",
        ],
        OPERATOR_CFG,
      );
      assert.equal(explicitInst.code, 0);
      assert.equal(calls.length, beforeExplicit + 1);
      assert.equal(
        calls[calls.length - 1]!.url,
        "https://auth.harrhy.xyz/api/orbs/do%3AGuestbookOrbObject/site%3Ajack%3Aplugin%3Aguestbook/ops",
      );
    },
  );
});

test("orb inspect fetches summary and paged table rows using Lean singleton and keyed instancing", async () => {
  await withMockFetch(
    (req) => {
      if (req.url === "https://auth.harrhy.xyz/api/orbs") {
        return jsonResponse({
          orbs: [
            {
              nodeId: "do:PlowSourceOrbObject",
              instances: ["source:stjohns"],
            },
          ],
        });
      }
      if (
        req.url ===
        "https://auth.harrhy.xyz/api/orbs/do%3AWeatherOrbObject/weather"
      ) {
        return jsonResponse({
          sizeBytes: 16384,
          alarmAt: null,
          tables: [{ name: "weather_alerts", rows: 2 }],
          kv: [],
        });
      }
      if (
        req.url ===
        "https://auth.harrhy.xyz/api/orbs/do%3APlowSourceOrbObject/source%3Astjohns"
      ) {
        return jsonResponse({
          sizeBytes: 8192,
          alarmAt: null,
          tables: [{ name: "plow_vehicles", rows: 14 }],
          kv: [],
        });
      }
      if (
        req.url ===
        "https://auth.harrhy.xyz/api/orbs/do%3AHarbourOrbObject/singleton/tables/entities?offset=10&limit=5"
      ) {
        return jsonResponse({
          table: "entities",
          columns: ["entity_id", "entity_name"],
          rows: [["e1", "CoLab"]],
          total: 11,
          offset: 10,
          limit: 5,
        });
      }
      return jsonResponse({ error: `unexpected url ${req.url}` }, 404);
    },
    async (calls) => {
      // Catalog prefix match: "weath" -> do:WeatherOrbObject / singleton "weather" (no /api/orbs call)
      const summaryRes = await captureDispatch(
        ["orb", "inspect", "weath", "--json"],
        OPERATOR_CFG,
      );
      assert.equal(summaryRes.code, 0);
      assert.equal(JSON.parse(summaryRes.stdout).sizeBytes, 16384);
      assert.equal(calls.length, 1);

      // Keyed Orb `plow_source` discovers first live instance `source:stjohns` via /api/orbs
      const keyedRes = await captureDispatch(
        ["orb", "inspect", "plow_source", "--json"],
        OPERATOR_CFG,
      );
      assert.equal(keyedRes.code, 0);
      assert.equal(JSON.parse(keyedRes.stdout).sizeBytes, 8192);
      assert.equal(calls.length, 3);

      // Table rows with offset & limit on harbour singleton ("singleton")
      const rowsRes = await captureDispatch(
        [
          "orb",
          "inspect",
          "harbour",
          "singleton",
          "entities",
          "--offset",
          "10",
          "--limit",
          "5",
          "--json",
        ],
        OPERATOR_CFG,
      );
      assert.equal(rowsRes.code, 0);
      assert.equal(JSON.parse(rowsRes.stdout).table, "entities");
      assert.equal(calls.length, 4);
      for (const c of calls) {
        assert.equal(
          c.headers.get("Authorization"),
          "Bearer op-secret-token-123",
        );
      }
    },
  );
});

test("orb call and domain shorthand post typed JSON payload to Lean singleton instances", async () => {
  await withMockFetch(
    (req) => {
      if (
        req.url ===
        "https://auth.harrhy.xyz/api/orbs/do%3AHarbourOrbObject/singleton/ops"
      ) {
        return jsonResponse({
          id: "do:HarbourOrbObject",
          operations: [
            {
              name: "getJob",
              kind: "query",
              readOnly: true,
              description: "Fetch job by ID",
              inputSchema: {
                type: "object",
                properties: {
                  jobId: { type: "string" },
                  includeArchived: { type: "boolean" },
                  maxTags: { type: "integer" },
                },
                required: ["jobId"],
              },
            },
          ],
        });
      }
      if (
        req.url ===
          "https://auth.harrhy.xyz/api/orbs/do%3AHarbourOrbObject/singleton/call/getJob" &&
        req.method === "POST"
      ) {
        return jsonResponse({
          ok: true,
          result: { echoed: JSON.parse(req.body ?? "{}") },
        });
      }
      if (
        req.url ===
          "https://auth.harrhy.xyz/api/orbs/do%3APlowOrbObject/plow/call/ping" &&
        req.method === "POST"
      ) {
        return jsonResponse({
          ok: true,
          result: { pong: true, input: JSON.parse(req.body ?? "{}") },
        });
      }
      if (
        req.url ===
          "https://auth.harrhy.xyz/api/orbs/do%3AListsOrbObject/lists/call/listLists" &&
        req.method === "POST"
      ) {
        return jsonResponse({
          ok: true,
          result: { lists: [] },
        });
      }
      return jsonResponse(
        { error: `unexpected ${req.method} ${req.url}` },
        404,
      );
    },
    async (calls) => {
      // Shorthand `harrhy harbour getJob --job-id j_42 --include-archived --max-tags 3 --json` -> singleton
      const flagRes = await captureDispatch(
        [
          "harbour",
          "getJob",
          "--job-id",
          "j_42",
          "--include-archived",
          "--max-tags",
          "3",
          "--json",
        ],
        OPERATOR_CFG,
      );
      assert.equal(flagRes.code, 0);
      assert.deepEqual(JSON.parse(flagRes.stdout), {
        echoed: {
          jobId: "j_42",
          includeArchived: true,
          maxTags: 3,
        },
      });

      // Explicit `harrhy orb call plow ping --input '{"fast":true}' --json` -> plow
      const inputRes = await captureDispatch(
        ["orb", "call", "plow", "ping", "--input", '{"fast":true}', "--json"],
        OPERATOR_CFG,
      );
      assert.equal(inputRes.code, 0);
      assert.deepEqual(JSON.parse(inputRes.stdout), {
        pong: true,
        input: { fast: true },
      });

      // Shorthand `harrhy lists listLists --json` -> lists
      const listsRes = await captureDispatch(
        ["lists", "listLists", "--json"],
        OPERATOR_CFG,
      );
      assert.equal(listsRes.code, 0);
      assert.deepEqual(JSON.parse(listsRes.stdout), { lists: [] });

      assert.equal(calls.length, 4);
      for (const c of calls) {
        assert.equal(
          c.headers.get("Authorization"),
          "Bearer op-secret-token-123",
        );
      }
    },
  );
});

test("orb commands surface 401 and 403 errors cleanly with non-zero exit codes", async () => {
  for (const [status, errMsg] of [
    [401, "operator token required"],
    [403, "forbidden: insufficient capability"],
  ] as const) {
    await withMockFetch(
      () => jsonResponse({ error: errMsg }, status),
      async () => {
        const listRes = await captureDispatch(["orb", "list"], OPERATOR_CFG);
        assert.notEqual(listRes.code, 0);
        assert.match(listRes.stderr, new RegExp(String(status)));
        assert.match(listRes.stderr, new RegExp(errMsg));

        const opsRes = await captureDispatch(
          ["orb", "ops", "lists"],
          OPERATOR_CFG,
        );
        assert.notEqual(opsRes.code, 0);
        assert.match(opsRes.stderr, new RegExp(String(status)));

        const inspectRes = await captureDispatch(
          ["orb", "inspect", "fourm"],
          OPERATOR_CFG,
        );
        assert.notEqual(inspectRes.code, 0);
        assert.match(inspectRes.stderr, new RegExp(String(status)));

        const callRes = await captureDispatch(
          ["orb", "call", "plow", "sync"],
          OPERATOR_CFG,
        );
        assert.notEqual(callRes.code, 0);
        assert.match(callRes.stderr, new RegExp(String(status)));
        assert.match(callRes.stderr, new RegExp(errMsg));
      },
    );
  }

  // Missing token in direct runOrb returns exit code 3 cleanly
  let stderr = "";
  const noAuthCode = await runOrb(["list"], {
    cfg: {},
    io: {
      stdout: () => {},
      stderr: (t) => {
        stderr += t;
      },
    },
  });
  assert.equal(noAuthCode, 3);
  assert.match(stderr, /Not signed in/);
});
