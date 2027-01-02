import { z } from "zod";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { eq } from "drizzle-orm";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import { defineOrb, orbMethod, orbQuery, OrbRuntime } from "../src/index.ts";
import {
  buildMcpLogFields,
  createOrbMcpHandler,
  type McpTelemetryEvent,
} from "../src/mcp.ts";

const items = sqliteTable("items", {
  slug: text("slug").primaryKey(),
  title: text("title").notNull(),
});

const DemoOrb = defineOrb({
  id: "harrhy.test.demo",
  schema: { items },
  views: {
    all: (db) => db.select().from(items).all(),
  },
  queries: {
    find_item: orbQuery(
      z.object({ slug: z.string().describe("Item slug") }),
      (ctx, input) => {
        const row =
          ctx.db.select().from(items).where(eq(items.slug, input.slug)).get() ??
          null;
        return row
          ? { found: true, count: 1, item: row }
          : { found: false, count: 0 };
      },
      { public: true, description: "Find an item by slug" },
    ),
  },
  methods: {
    upsert_item: orbMethod(
      z.object({ slug: z.string(), title: z.string() }),
      (ctx, input) => {
        ctx.db
          .insert(items)
          .values(input)
          .onConflictDoUpdate({
            target: items.slug,
            set: { title: input.title },
          })
          .run();
        ctx.invalidate("all");
        return { ok: true, slug: input.slug };
      },
      { description: "Create or update an item" },
    ),
  },
});

async function rpc(
  handler: { fetch(req: Request): Promise<Response> },
  body: Record<string, unknown>,
  headers?: Record<string, string>,
) {
  const res = await handler.fetch(
    new Request("https://demo.test/mcp", {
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
  const ct = res.headers.get("Content-Type") ?? "";
  const jsonText = ct.includes("text/event-stream")
    ? (raw
        .split(/\r?\n/)
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim())
        .filter(Boolean)
        .at(-1) ?? "{}")
    : raw;
  return JSON.parse(jsonText) as {
    result?: {
      isError?: boolean;
      tools?: Array<{ name: string; annotations?: Record<string, unknown> }>;
      structuredContent?: Record<string, unknown>;
    };
  };
}

test("createOrbMcpHandler projects Orb queries & methods with Firegoat AX and PostHog telemetry", async () => {
  const db = new DatabaseSync(":memory:");
  const runtime = new OrbRuntime(db, DemoOrb, {
    pollIntervalMs: 0,
    authorize: (principal: { role: "anon" | "admin" }, action) => {
      if (action.kind === "query" && action.isPublic) return true;
      return principal.role === "admin";
    },
  });
  await runtime.callMethod({ role: "admin" }, "upsert_item", {
    slug: "alpha",
    title: "Project Alpha",
  });

  const events: McpTelemetryEvent[] = [];
  const handler = createOrbMcpHandler(runtime, {
    principal: (req): { role: "anon" | "admin" } => ({
      role: req.headers.get("x-admin") === "1" ? "admin" : "anon",
    }),
    includeMethods: ["upsert_item"],
    onTelemetry: (ev) => events.push(ev),
  });

  // 1. tools/list projects query (with readOnlyHint) + allowed method
  const list = await rpc(handler, { method: "tools/list", params: {} });
  const tools = list.result?.tools ?? [];
  assert.deepEqual(
    tools.map((t) => t.name),
    ["find_item", "upsert_item"],
  );
  assert.equal(tools[0]?.annotations?.readOnlyHint, true);

  // 2. Anonymous caller can invoke public query with intent
  const found = await rpc(
    handler,
    {
      method: "tools/call",
      params: {
        name: "find_item",
        arguments: { slug: "alpha", intent: "Look up Project Alpha" },
      },
    },
    { "Mcp-Session-Id": "sess-1" },
  );
  assert.equal(found.result?.isError, undefined);
  assert.equal(found.result?.structuredContent?.found, true);

  // 3. Anonymous caller is blocked from private method, admin succeeds
  const denied = await rpc(handler, {
    method: "tools/call",
    params: {
      name: "upsert_item",
      arguments: { slug: "x", title: "Nope" },
    },
  });
  assert.equal(denied.result?.isError, true);

  const allowed = await rpc(
    handler,
    {
      method: "tools/call",
      params: {
        name: "upsert_item",
        arguments: { slug: "x", title: "Yes" },
      },
    },
    { "x-admin": "1" },
  );
  assert.equal(allowed.result?.isError, undefined);
  assert.equal(allowed.result?.structuredContent?.ok, true);

  // 4. Telemetry + OTLP log fields
  assert.equal(events.length, 4);
  const queryFields = buildMcpLogFields(events[1]!, {
    siteId: "demo",
    operation: "demo.mcp",
  });
  assert.equal(queryFields["event.kind"], "mcp.tool_call");
  assert.equal(queryFields["mcp.tool"], "find_item");
  assert.equal(queryFields["mcp.intent"], "Look up Project Alpha");
  assert.equal(queryFields["mcp.session_id"], "sess-1");
  assert.equal(queryFields["mcp.result_count"], 1);
  assert.equal(queryFields["mcp.is_error"], false);
});
