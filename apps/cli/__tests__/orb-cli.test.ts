import assert from "node:assert/strict";
import test from "node:test";
import type { HarrhyAuthConfig } from "../src/config.ts";
import { parseArgsForSchema, runOrb } from "../src/commands/orb.ts";
import { dispatchCli } from "../src/index.ts";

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
  handler: (
    req: RecordedFetch,
  ) => Response | Promise<Response>,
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

test("orb and domain shorthands are hidden when unauthenticated or non-operator", async () => {
  const prevToken = process.env.HARRHY_TOKEN;
  delete process.env.HARRHY_TOKEN;

  const protectedCommands = [
    "orb",
    "orbs",
    "harbour",
    "lists",
    "plow",
    "teacms",
    "fourm",
  ];

  try {
    for (const cfg of [{}, MEMBER_CFG]) {
      const help = await captureDispatch(["--help"], cfg);
      assert.equal(help.code, 0);
      for (const cmd of ["orb", "harbour", "lists", "plow", "teacms", "fourm"]) {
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
    for (const cmd of ["orb", "harbour", "lists", "plow", "teacms", "fourm"]) {
      assert.match(opHelp.stdout, new RegExp(`\\b${cmd}\\b`));
    }
  } finally {
    if (prevToken !== undefined) process.env.HARRHY_TOKEN = prevToken;
  }
});

// ---------------------------------------------------------------------------
// 3. Mocked fetch tests for orb list, ops, inspect, call, shorthands & errors
// ---------------------------------------------------------------------------

test("orb list sends Bearer token and supports both { orbs } and legacy array responses", async () => {
  await withMockFetch(
    () =>
      jsonResponse({
        orbs: [
          {
            nodeId: "do:HarbourOrbObject",
            instances: ["harbour:default"],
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
      const res = await captureDispatch(["orb", "list", "--json"], OPERATOR_CFG);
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
    () =>
      jsonResponse([
        { nodeId: "do:PlowOrbObject", instances: ["plow:default"] },
      ]),
    async () => {
      const res = await captureDispatch(["orbs", "list", "--json"], OPERATOR_CFG);
      assert.equal(res.code, 0);
      const body = JSON.parse(res.stdout);
      assert.deepEqual(body, {
        orbs: [{ nodeId: "do:PlowOrbObject", instances: ["plow:default"] }],
      });
    },
  );
});

test("orb ops and dynamic --help fetch /ops for known aliases and render schema flags", async () => {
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
    () => jsonResponse(sampleOps),
    async (calls) => {
      // `harrhy orb ops teacms --json` resolves teacms -> do:SiteOrbObject / site:jack
      const opsJson = await captureDispatch(
        ["orb", "ops", "teacms", "--json"],
        OPERATOR_CFG,
      );
      assert.equal(opsJson.code, 0);
      assert.equal(calls.length, 1);
      assert.equal(
        calls[0]!.url,
        "https://auth.harrhy.xyz/api/orbs/do%3ASiteOrbObject/site%3Ajack/ops",
      );
      assert.equal(
        calls[0]!.headers.get("Authorization"),
        "Bearer op-secret-token-123",
      );
      assert.deepEqual(JSON.parse(opsJson.stdout), sampleOps);

      // `harrhy teacms --help` fetches /ops and prints human-readable flags
      const aliasHelp = await captureDispatch(
        ["teacms", "--help"],
        OPERATOR_CFG,
      );
      assert.equal(aliasHelp.code, 0);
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
    },
  );
});

test("orb inspect fetches summary and paged table rows, resolving unknown orbs dynamically", async () => {
  await withMockFetch(
    (req) => {
      if (req.url === "https://auth.harrhy.xyz/api/orbs") {
        return jsonResponse({
          orbs: [{ nodeId: "do:WeatherOrbObject", instances: ["weather"] }],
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
        "https://auth.harrhy.xyz/api/orbs/do%3AHarbourOrbObject/harbour%3Adefault/tables/entities?offset=10&limit=5"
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
      // Dynamic prefix match: "weath" -> do:WeatherOrbObject / weather
      const summaryRes = await captureDispatch(
        ["orb", "inspect", "weath", "--json"],
        OPERATOR_CFG,
      );
      assert.equal(summaryRes.code, 0);
      assert.equal(JSON.parse(summaryRes.stdout).sizeBytes, 16384);

      // Table rows with offset & limit on known orb
      const rowsRes = await captureDispatch(
        [
          "orb",
          "inspect",
          "harbour",
          "harbour:default",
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
      assert.equal(calls.length, 3);
      for (const c of calls) {
        assert.equal(
          c.headers.get("Authorization"),
          "Bearer op-secret-token-123",
        );
      }
    },
  );
});

test("orb call and domain shorthand post typed JSON payload from schema flags or --input", async () => {
  await withMockFetch(
    (req) => {
      if (
        req.url ===
        "https://auth.harrhy.xyz/api/orbs/do%3AHarbourOrbObject/harbour%3Adefault/ops"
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
          "https://auth.harrhy.xyz/api/orbs/do%3AHarbourOrbObject/harbour%3Adefault/call/getJob" &&
        req.method === "POST"
      ) {
        return jsonResponse({
          ok: true,
          result: { echoed: JSON.parse(req.body ?? "{}") },
        });
      }
      if (
        req.url ===
          "https://auth.harrhy.xyz/api/orbs/do%3APlowOrbObject/plow%3Adefault/call/ping" &&
        req.method === "POST"
      ) {
        return jsonResponse({
          ok: true,
          result: { pong: true, input: JSON.parse(req.body ?? "{}") },
        });
      }
      return jsonResponse({ error: `unexpected ${req.method} ${req.url}` }, 404);
    },
    async (calls) => {
      // Shorthand `harrhy harbour getJob --job-id j_42 --include-archived --max-tags 3 --json`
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

      // Explicit `harrhy orb call plow ping --input '{"fast":true}' --json`
      const inputRes = await captureDispatch(
        ["orb", "call", "plow", "ping", "--input", '{"fast":true}', "--json"],
        OPERATOR_CFG,
      );
      assert.equal(inputRes.code, 0);
      assert.deepEqual(JSON.parse(inputRes.stdout), {
        pong: true,
        input: { fast: true },
      });

      assert.equal(calls.length, 3);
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
