import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { McpTelemetryEvent } from "@harrhy/orbit/mcp";
import { createNodeSqlStorage } from "@harrhy/orbit";
import { createHarbourStore } from "../src/orbs/harbour/store/index.ts";
import { createHarbourRouter } from "../src/routers/harbour/index.ts";
import {
  injectTelemetryBeacon,
  TELEMETRY_BEACON_OPT_OUT_HEADER,
} from "../src/telemetry-enrichment.ts";

const OWNER = "did:plc:jack";

async function seedFixture() {
  const db = new DatabaseSync(":memory:");
  const store = await createHarbourStore(createNodeSqlStorage(db), {
    bootstrapSuperadminDids: [OWNER],
  });
  await store.mutate("upsertEntity", OWNER, {
    entity_id: "technl",
    entity_slug: "technl",
    entity_name: "TechNL",
    entity_kind: "company",
  });
  await store.mutate("upsertEntity", OWNER, {
    entity_id: "company-spellbook",
    entity_slug: "spellbook",
    entity_name: "Spellbook",
    entity_kind: "company",
    entity_website: "https://spellbook.legal",
    entity_description: "AI contract drafting in St. John's",
    entity_logo_r2_key: "https://siliconharbour.dev/images/spellbook.webp",
  });
  await store.mutate("setEntityRelation", OWNER, {
    entity_id: "company-spellbook",
    related_entity_id: "technl",
    relation_kind: "member",
  });
  await store.mutate("upsertJob", OWNER, {
    job_id: "job-sb-1",
    entity_id: "company-spellbook",
    job_title: "Staff TypeScript Engineer",
    job_url: "https://spellbook.legal/careers/staff-ts",
    workplace_type: "hybrid",
    department: "Engineering",
    job_status: "published",
    posted_at: Date.UTC(2026, 11, 1),
  });
  await store.mutate("upsertEvent", OWNER, {
    event_id: "ev-devfest",
    event_slug: "devfest-st-johns-2026",
    event_title: "DevFest St. John's 2026",
    organizer_entity_id: "company-spellbook",
    organizer_name: "Spellbook",
    event_description: "Annual community developer conference in St. John's.",
    starts_at: Date.now() + 86_400_000 * 10,
    event_location: "Core Sciences Facility, MUN",
    event_url: "https://gdgstjohns.ca",
    cover_r2_key: "https://siliconharbour.dev/images/devfest.webp",
  });
  await store.mutate("upsertNewsItem", OWNER, {
    news_id: "news-1",
    news_slug: "spellbook-expands",
    news_title: "Spellbook expands St. John's team",
    news_url: "https://betakit.com/spellbook",
    news_kind: "article",
    news_excerpt:
      "St. John's legal AI company announces new engineering roles.",
    entity_id: "company-spellbook",
    published_at: Date.UTC(2026, 11, 2),
  });
  return { db, store };
}

async function callMcp(
  router: ReturnType<typeof createHarbourRouter>,
  body: Record<string, unknown>,
  headers?: Record<string, string>,
) {
  const res = await router.fetch(
    new Request("https://siliconharbour.dev/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...headers,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, ...body }),
    }),
  );
  assert.equal(res.status, 200);
  const raw = await res.text();
  const contentType = res.headers.get("Content-Type") ?? "";
  const jsonText = contentType.includes("text/event-stream")
    ? (raw
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
        .filter(Boolean)
        .at(-1) ?? "{}")
    : raw;
  return JSON.parse(jsonText) as {
    result?: {
      isError?: boolean;
      tools?: Array<{ name: string; annotations?: Record<string, unknown> }>;
      structuredContent?: Record<string, unknown>;
      content?: Array<{ type: string; text: string }>;
    };
  };
}

test("Harbour MCP exposes Code Mode 3.0 search + execute and emits PostHog-style telemetry", async () => {
  const { db, store } = await seedFixture();
  const telemetryEvents: McpTelemetryEvent[] = [];
  try {
    const router = createHarbourRouter(store, undefined, {
      onMcpTelemetry: (ev) => telemetryEvents.push(ev),
    });

    // 1. tools/list exposes Code Mode 3.0 tools: search (read-only) + execute
    const listRes = await callMcp(
      router,
      { method: "tools/list", params: {} },
      { "User-Agent": "Claude-Desktop/1.2" },
    );
    const tools = listRes.result?.tools ?? [];
    assert.deepEqual(
      tools.map((t) => t.name),
      ["search", "execute"],
    );
    const searchTool = tools.find((t) => t.name === "search");
    assert.equal(searchTool?.annotations?.readOnlyHint, true);
    assert.equal(searchTool?.annotations?.idempotentHint, true);

    // 2. Public search advertises only public read-only harbour operations + TypeScript types
    const searchRes = await callMcp(
      router,
      {
        method: "tools/call",
        params: {
          name: "search",
          arguments: {
            query: "harbour",
            intent: "Discover Silicon Harbour operations for Spellbook",
          },
        },
      },
      { "Mcp-Session-Id": "sess-ax-1" },
    );
    const searchData = searchRes.result?.structuredContent as {
      auth_mode: string;
      orbs: Array<{
        key: string;
        operations: Array<{ name: string; readOnly: boolean }>;
      }>;
      types: string;
    };
    assert.equal(searchData.auth_mode, "public");
    assert.equal(searchData.orbs.length, 1);
    assert.equal(searchData.orbs[0]?.key, "harbour");
    const opNames = (searchData.orbs[0]?.operations ?? [])
      .map((op) => op.name)
      .toSorted();
    assert.deepEqual(opNames, [
      "listEntities",
      "listEvents",
      "listJobs",
      "listNews",
    ]);
    assert.match(searchData.types, /declare const orbs/);
    assert.doesNotMatch(searchData.types, /listImportSources|getCapabilities/);

    // 3. Single-turn Code Mode execute queries entities, jobs, events, and news together
    const execRes = await callMcp(
      router,
      {
        method: "tools/call",
        params: {
          name: "execute",
          arguments: {
            intent: "Find everything happening with Spellbook in St. John's",
            code: `
              const [entities, jobs, events, news] = await Promise.all([
                orbs.harbour.listEntities({ q: "Spellbook" }),
                orbs.harbour.listJobs({ entitySlug: "spellbook" }),
                orbs.harbour.listEvents({ entitySlug: "spellbook" }),
                orbs.harbour.listNews({ entitySlug: "spellbook" }),
              ]);
              return {
                entities: entities.length,
                jobs: jobs.length,
                events: events.length,
                news: news.length,
                eventDescription: events[0]?.event_description ?? null,
              };
            `,
          },
        },
      },
      { "Mcp-Session-Id": "sess-ax-1" },
    );
    assert.equal(execRes.result?.isError, undefined);
    const execData = execRes.result?.structuredContent as {
      ok: boolean;
      value: {
        entities: number;
        jobs: number;
        events: number;
        news: number;
        eventDescription: string | null;
      };
      stats: { orbCalls: number; authMode: string };
    };
    assert.equal(execData.ok, true);
    assert.deepEqual(execData.value, {
      entities: 1,
      jobs: 1,
      events: 1,
      news: 1,
      eventDescription: "Annual community developer conference in St. John's.",
    });
    assert.equal(execData.stats.orbCalls, 4);
    assert.equal(execData.stats.authMode, "public");

    // 4. PostHog-style MCP telemetry captured every call accurately
    assert.equal(telemetryEvents.length, 3);
    const searchEvent = telemetryEvents[1]!;
    assert.equal(searchEvent.method, "tools/call");
    assert.equal(searchEvent.tool, "search");
    assert.equal(
      searchEvent.intent,
      "Discover Silicon Harbour operations for Spellbook",
    );
    assert.equal(searchEvent.sessionId, "sess-ax-1");
    assert.equal(searchEvent.isError, false);
    assert.ok(searchEvent.responseBytes > 0);
    assert.deepEqual(searchEvent.argsKeys, ["intent", "query"]);

    const execEvent = telemetryEvents[2]!;
    assert.equal(execEvent.method, "tools/call");
    assert.equal(execEvent.tool, "execute");
    assert.equal(
      execEvent.intent,
      "Find everything happening with Spellbook in St. John's",
    );
    assert.equal(execEvent.sessionId, "sess-ax-1");
    assert.equal(execEvent.isError, false);
    assert.ok(execEvent.responseBytes > 0);
    assert.deepEqual(execEvent.argsKeys, ["code", "intent"]);
  } finally {
    db.close();
  }
});

test("injectTelemetryBeacon is auto opt-in for HTML 200 and respects opt-out", async () => {
  const html = "<!doctype html><html><body><p>hi</p></body></html>";
  const injected = await injectTelemetryBeacon(
    new Response(html, {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    }),
  );
  const injectedBody = await injected.text();
  assert.match(injectedBody, /\/assets\/telemetry-beacon\.js/);

  // Explicit header opt-out
  const optedOutHeader = await injectTelemetryBeacon(
    new Response(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        [TELEMETRY_BEACON_OPT_OUT_HEADER]: "off",
      },
    }),
  );
  assert.equal(
    optedOutHeader.headers.has(TELEMETRY_BEACON_OPT_OUT_HEADER),
    false,
  );
  assert.equal((await optedOutHeader.text()).includes("beacon.js"), false);

  // Explicit option opt-out (e.g. /manage)
  const optedOutOption = await injectTelemetryBeacon(
    new Response(html, {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    }),
    { optOut: true },
  );
  assert.equal((await optedOutOption.text()).includes("beacon.js"), false);
});
