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

test("Harbour MCP satisfies Firegoat AX patterns and emits PostHog-style telemetry", async () => {
  const { db, store } = await seedFixture();
  const telemetryEvents: McpTelemetryEvent[] = [];
  try {
    const router = createHarbourRouter(store, undefined, {
      onMcpTelemetry: (ev) => telemetryEvents.push(ev),
    });

    // 1. tools/list exposes all 7 read-only annotated tools
    const listRes = await callMcp(
      router,
      { method: "tools/list", params: {} },
      { "User-Agent": "Claude-Desktop/1.2" },
    );
    const tools = listRes.result?.tools ?? [];
    assert.equal(tools.length, 7);
    for (const t of tools) {
      assert.equal(t.annotations?.readOnlyHint, true);
      assert.equal(t.annotations?.idempotentHint, true);
    }

    // 2. Single-turn cross-entity search_harbour + intent capture
    const searchRes = await callMcp(
      router,
      {
        method: "tools/call",
        params: {
          name: "search_harbour",
          arguments: {
            q: "Spellbook",
            intent: "Find everything happening with Spellbook in St. John's",
          },
        },
      },
      { "Mcp-Session-Id": "sess-ax-1" },
    );
    const searchData = searchRes.result?.structuredContent ?? {};
    assert.equal(searchData.count, 4); // 1 entity + 1 job + 1 event + 1 news
    assert.equal((searchData.entities as unknown[]).length, 1);
    assert.equal((searchData.jobs as unknown[]).length, 1);
    assert.equal((searchData.events as unknown[]).length, 1);
    assert.equal((searchData.news as unknown[]).length, 1);

    // 3. Single-turn get_entity returns entity + jobs + events without R2/null bloat
    const entityRes = await callMcp(router, {
      method: "tools/call",
      params: {
        name: "get_entity",
        arguments: { slug: "spellbook" },
      },
    });
    const entityData = entityRes.result?.structuredContent ?? {};
    assert.equal(entityData.found, true);
    assert.equal((entityData.active_jobs as unknown[]).length, 1);
    assert.equal((entityData.upcoming_events as unknown[]).length, 1);
    const rawEntityText = entityRes.result?.content?.[0]?.text ?? "";
    assert.equal(rawEntityText.includes("entity_logo_r2_key"), false);
    assert.equal(rawEntityText.includes("cover_r2_key"), false);
    assert.equal(
      rawEntityText.includes("https://siliconharbour.dev/directory/spellbook"),
      true,
    );

    // 4. Single-turn get_event includes full description
    const evRes = await callMcp(router, {
      method: "tools/call",
      params: {
        name: "get_event",
        arguments: { slug: "devfest-st-johns-2026" },
      },
    });
    const evData = evRes.result?.structuredContent as {
      found: boolean;
      event: Record<string, unknown>;
    };
    assert.equal(evData.found, true);
    assert.equal(
      evData.event.description,
      "Annual community developer conference in St. John's.",
    );

    // 5. Empty query returns actionable hint + suggestions instead of dead-end []
    const missRes = await callMcp(router, {
      method: "tools/call",
      params: {
        name: "get_entity",
        arguments: { slug: "spell" },
      },
    });
    const missData = missRes.result?.structuredContent as {
      found: boolean;
      suggestions: Array<{ slug: string }>;
      hint: string;
    };
    assert.equal(missData.found, false);
    assert.equal(missData.suggestions[0]?.slug, "spellbook");
    assert.match(missData.hint, /suggested slugs/i);

    // 6. PostHog-style MCP telemetry captured every call accurately
    assert.equal(telemetryEvents.length, 5);
    const searchEvent = telemetryEvents[1]!;
    assert.equal(searchEvent.method, "tools/call");
    assert.equal(searchEvent.tool, "search_harbour");
    assert.equal(
      searchEvent.intent,
      "Find everything happening with Spellbook in St. John's",
    );
    assert.equal(searchEvent.sessionId, "sess-ax-1");
    assert.equal(searchEvent.resultCount, 4);
    assert.equal(searchEvent.isError, false);
    assert.ok(searchEvent.responseBytes > 0);
    assert.deepEqual(searchEvent.argsKeys, ["intent", "q"]);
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
