import { unsealSession } from "@harrhy/atproto";
import { currentLog } from "@harrhy/logger";
import { z } from "@harrhy/orbit";
import { evalOrbsScript, Host } from "@harrhy/orbit/eval";
import { jsonResponse } from "@harrhy/orbit/http";
import {
  buildMcpLogFields,
  compactMcpRecord,
  computeMcpCatalogVersion,
  createNativeHandler,
  defineTool,
  MCP_READ_ONLY_ANNOTATIONS,
  mcpErrorResult,
  mcpIntentField,
  mcpJsonResult,
  Server,
  type McpTelemetryEvent,
} from "@harrhy/orbit/mcp";
import {
  HARBOUR_ENTITY_KINDS,
  type EnrichedHarbourEntity,
  type EnrichedHarbourEvent,
  type EnrichedHarbourJob,
  type EnrichedHarbourNews,
} from "../../orbs/harbour/store/index.ts";
import { capSearchQuery, loadManageSnapshot } from "./helpers.ts";
import {
  HARBOUR_PUBLIC_ORIGIN,
  isManageClient,
  type HarbourActions,
  type HarbourAuthDeps,
  type HarbourClient,
  type HarbourRouterOptions,
} from "./types.ts";

interface HarbourOpDoc {
  readonly name: string;
  readonly access: "public" | "auth";
  readonly category: string;
  readonly signature: string;
  readonly description: string;
}

const HARBOUR_PUBLIC_OPS: readonly HarbourOpDoc[] = [
  {
    name: "searchHarbour",
    access: "public",
    category: "search",
    signature: "searchHarbour(input: { q: string; limit?: number })",
    description:
      "Search across Silicon Harbour entities, published jobs, events, and news.",
  },
  {
    name: "listJobs",
    access: "public",
    category: "jobs",
    signature:
      "listJobs(input?: { q?: string; entity?: string; affiliation?: string; tag?: string; limit?: number })",
    description:
      "List published tech jobs in Newfoundland & Labrador (alias: jobPublicList).",
  },
  {
    name: "listEntities",
    access: "public",
    category: "directory",
    signature: `listEntities(input?: { kind?: ${HARBOUR_ENTITY_KINDS.map((k) => `'${k}'`).join(" | ")}; q?: string; affiliation?: string; tag?: string; limit?: number })`,
    description:
      "List directory entities (aliases: entityPublicList, companyPublicList).",
  },
  {
    name: "getEntity",
    access: "public",
    category: "directory",
    signature: "getEntity(input: { slug: string })",
    description:
      "Get a directory entity profile with its active jobs, upcoming events, and related entities.",
  },
  {
    name: "listEvents",
    access: "public",
    category: "events",
    signature:
      "listEvents(input?: { q?: string; entity?: string; affiliation?: string; tag?: string; upcoming?: boolean; limit?: number })",
    description: "List tech events and meetups in NL (alias: eventPublicList).",
  },
  {
    name: "getEvent",
    access: "public",
    category: "events",
    signature: "getEvent(input: { slug: string })",
    description: "Get full details for a single event by slug.",
  },
  {
    name: "listNews",
    access: "public",
    category: "news",
    signature:
      "listNews(input?: { kind?: string; entity?: string; affiliation?: string; tag?: string; limit?: number })",
    description:
      "List community news and announcements (alias: newsPublicList).",
  },
];

const HARBOUR_AUTH_OPS: readonly HarbourOpDoc[] = [
  {
    name: "listPendingJobs",
    access: "auth",
    category: "moderation",
    signature: "listPendingJobs(input?: { limit?: number })",
    description: "List job postings awaiting moderation review in your scope.",
  },
  {
    name: "listAuditLog",
    access: "auth",
    category: "moderation",
    signature: "listAuditLog(input?: { limit?: number })",
    description:
      "Inspect recent moderation and editing activity in your scope.",
  },
  {
    name: "listImportSources",
    access: "auth",
    category: "sync",
    signature: "listImportSources()",
    description:
      "List ATS job import sources with last sync status, error, and schedule metadata.",
  },
  {
    name: "syncImportSource",
    access: "auth",
    category: "sync",
    signature: "syncImportSource(input: { source_id: string })",
    description: "Trigger an immediate sync for one ATS import source.",
  },
  {
    name: "syncAllImportSources",
    access: "auth",
    category: "sync",
    signature: "syncAllImportSources()",
    description:
      "Trigger an immediate sync across all enabled ATS import sources and return per-source results.",
  },
  {
    name: "moderateJob",
    access: "auth",
    category: "moderation",
    signature:
      "moderateJob(input: { job_id: string; event: 'approve' | 'hide' | 'unhide' | 'reject' | 'block'; reason?: string })",
    description: "Approve, hide, unhide, reject, or block a job posting.",
  },
  {
    name: "upsertJob",
    access: "auth",
    category: "jobs",
    signature:
      "upsertJob(input: { job_id?: string; entity_id: string; job_title: string; job_url?: string; job_description?: string; job_location?: string; workplace_type?: 'remote' | 'hybrid' | 'onsite'; department?: string; reason?: string })",
    description: "Create or update a job posting in your scope.",
  },
  {
    name: "upsertEntity",
    access: "auth",
    category: "directory",
    signature:
      "upsertEntity(input: { entity_id?: string; entity_slug: string; entity_name: string; entity_kind: string; entity_website?: string; entity_description?: string; reason?: string })",
    description: "Create or update a directory listing in your scope.",
  },
  {
    name: "upsertEvent",
    access: "auth",
    category: "events",
    signature:
      "upsertEvent(input: { event_id?: string; event_slug: string; event_title: string; starts_at: number; ends_at?: number; organizer_name?: string; event_location?: string; event_url?: string; event_description?: string; reason?: string })",
    description: "Create or update a community event in your scope.",
  },
  {
    name: "upsertNews",
    access: "auth",
    category: "news",
    signature:
      "upsertNews(input: { news_id?: string; news_slug: string; news_title: string; news_excerpt?: string; news_url?: string; news_kind?: 'link' | 'article' | 'announcement'; reason?: string })",
    description: "Create or update a news item in your scope.",
  },
];

const ALL_HARBOUR_OPS: readonly HarbourOpDoc[] = [
  ...HARBOUR_PUBLIC_OPS,
  ...HARBOUR_AUTH_OPS,
];

const HARBOUR_CATALOG_VERSION = computeMcpCatalogVersion(ALL_HARBOUR_OPS);

const HARBOUR_MCP_TOOL_DEFS = [
  defineTool({
    name: "search",
    description:
      "Code Mode discovery: find Silicon Harbour operations and TypeScript signatures by task, area, or name. Results reflect your session permissions (public by default; OAuth Bearer auth unlocks moderation and sync operations).",
    annotations: MCP_READ_ONLY_ANNOTATIONS,
    input: z.object({
      query: z
        .string()
        .optional()
        .describe(
          "Optional search term (e.g. 'jobs', 'events', 'company', 'sync', 'moderate'). Omit to list all available operations.",
        ),
      intent: mcpIntentField,
    }),
  }),
  defineTool({
    name: "query",
    description:
      "Code Mode read-only execution: run confined JavaScript/TypeScript calling `tools.siliconharbour.<op>(input)` (or `harbour.<op>(input)`) to query jobs, companies, events, and news in a single round-trip. Always use `return <value>`.",
    annotations: MCP_READ_ONLY_ANNOTATIONS,
    input: z.object({
      code: z
        .string()
        .min(1)
        .describe(
          "JavaScript or erasable TypeScript program calling `tools.siliconharbour.<op>(input)` and returning the final JSON value.",
        ),
      input: z
        .unknown()
        .optional()
        .describe("Optional JSON value bound as top-level `input`."),
      timeoutMs: z
        .number()
        .optional()
        .describe("Wall-clock timeout in ms (100..15000, default 8000)."),
      intent: mcpIntentField,
    }),
  }),
  defineTool({
    name: "execute",
    description:
      "Code Mode authenticated execution: run confined JavaScript/TypeScript with both read and write/sync operations on `tools.siliconharbour.<op>(input)` (requires moderator/editor/admin authentication; unauthenticated callers should use `query`).",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    input: z.object({
      code: z
        .string()
        .min(1)
        .describe(
          "JavaScript or erasable TypeScript program calling `tools.siliconharbour.<op>(input)` and returning JSON.",
        ),
      input: z
        .unknown()
        .optional()
        .describe("Optional JSON value bound as top-level `input`."),
      timeoutMs: z
        .number()
        .optional()
        .describe("Wall-clock timeout in ms (100..30000, default 15000)."),
      intent: mcpIntentField,
    }),
  }),
] as const;

export const HARBOUR_MCP_AUTH_TOOL_NAMES = new Set<string>(["execute"]);
export const HARBOUR_MCP_TOOLS = HARBOUR_MCP_TOOL_DEFS.map((d) => d.descriptor);
const HARBOUR_MCP_PUBLIC_TOOLS = HARBOUR_MCP_TOOLS.filter(
  (t) => !HARBOUR_MCP_AUTH_TOOL_NAMES.has(t.name),
);

function isoDate(ms: number | null | undefined): string | undefined {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) {
    return undefined;
  }
  return new Date(ms).toISOString();
}

function serializeJobForMcp(job: EnrichedHarbourJob): Record<string, unknown> {
  return compactMcpRecord({
    job_id: job.job_id,
    title: job.job_title,
    entity_name: job.entity_name,
    entity_slug: job.entity_slug,
    entity_url: job.entity_slug
      ? `${HARBOUR_PUBLIC_ORIGIN}/directory/${job.entity_slug}`
      : undefined,
    workplace_type: job.workplace_type,
    department: job.department,
    url:
      job.job_url ??
      `${HARBOUR_PUBLIC_ORIGIN}/jobs/${encodeURIComponent(job.job_id)}`,
    posted_at: isoDate(job.posted_at),
    affiliations: job.affiliations,
  });
}

function serializeEntityForMcp(
  entity: EnrichedHarbourEntity,
): Record<string, unknown> {
  return compactMcpRecord({
    slug: entity.entity_slug,
    name: entity.entity_name,
    kind: entity.entity_kind,
    website: entity.entity_website,
    description: entity.entity_description,
    harbour_url: `${HARBOUR_PUBLIC_ORIGIN}/directory/${entity.entity_slug}`,
    affiliations: entity.affiliations,
  });
}

function serializeEventForMcp(
  ev: EnrichedHarbourEvent,
  options?: { includeDescription?: boolean },
): Record<string, unknown> {
  return compactMcpRecord({
    slug: ev.event_slug,
    title: ev.event_title,
    starts_at: isoDate(ev.starts_at),
    ends_at: isoDate(ev.ends_at),
    recurrence_rule: ev.recurrence_rule,
    location: ev.event_location,
    organizer_name: ev.organizer_name,
    organizer_slug: ev.organizer_slug,
    url: ev.event_url,
    harbour_url: `${HARBOUR_PUBLIC_ORIGIN}/events/${ev.event_slug}`,
    description: options?.includeDescription ? ev.event_description : undefined,
  });
}

function serializeNewsForMcp(
  item: EnrichedHarbourNews,
): Record<string, unknown> {
  return compactMcpRecord({
    id: item.news_id,
    title: item.news_title,
    kind: item.news_kind,
    published_at: isoDate(item.published_at),
    excerpt: item.news_excerpt,
    url: item.news_url ?? `${HARBOUR_PUBLIC_ORIGIN}/news/${item.news_slug}`,
    entity_name: item.entity_name,
    entity_slug: item.entity_slug,
  });
}

function recordMcpTelemetryToLog(event: McpTelemetryEvent): void {
  currentLog()?.set(
    buildMcpLogFields(event, {
      siteId: "siliconharbour",
      operation: "harbour.mcp",
    }),
  );
}

function optString(
  args: Record<string, unknown> | undefined,
  key: string,
): string | undefined {
  const val = args?.[key];
  return typeof val === "string" && val.trim() ? val.trim() : undefined;
}

function optNumber(
  args: Record<string, unknown> | undefined,
  key: string,
): number | undefined {
  const val = args?.[key];
  return typeof val === "number" && Number.isFinite(val) ? val : undefined;
}

function optBoolean(
  args: Record<string, unknown> | undefined,
  key: string,
): boolean | undefined {
  const val = args?.[key];
  return typeof val === "boolean" ? val : undefined;
}

const mcpReason = (raw?: string) =>
  raw?.trim() ? `[mcp] ${raw.trim()}` : "[mcp]";

function asArgsObj(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
}

function renderHarbourDts(ops: readonly HarbourOpDoc[]): string {
  const lines = [
    `// Silicon Harbour Code Mode SDK (${HARBOUR_CATALOG_VERSION})`,
    "// Example: const jobs = await tools.siliconharbour.listJobs({ limit: 10 }); return jobs;",
    "",
    "declare const input: unknown;",
    "declare const tools: {",
    "  siliconharbour: {",
    ...ops.map(
      (op) =>
        `    /** ${op.description} */\n    ${op.signature}: Promise<any>;`,
    ),
    "  };",
    "};",
    "declare const harbour: typeof tools.siliconharbour;",
  ];
  return lines.join("\n");
}

function buildHarbourSandboxNamespace(
  client: HarbourClient,
  actorDid: string | null,
  allowWrite: boolean,
  onCall: () => void,
) {
  const wrap = (fn: (args: Record<string, unknown>) => Promise<unknown>) =>
    Host.fn(
      async (rawArgs) => {
        onCall();
        return await fn(asArgsObj(rawArgs[0]));
      },
      { type: "async" },
    );

  const listJobsFn = wrap(async (args) => {
    const rows = await client.queryJobs({
      affiliation: optString(args, "affiliation"),
      entitySlug: optString(args, "entity"),
      tag: optString(args, "tag"),
      status: "published",
      q: capSearchQuery(optString(args, "q")),
      limit: optNumber(args, "limit"),
    });
    const items = rows.map(serializeJobForMcp);
    return { items, count: items.length };
  });

  const listEntitiesFn = wrap(async (args) => {
    const rows = await client.queryEntities({
      kind: optString(args, "kind"),
      affiliation: optString(args, "affiliation"),
      tag: optString(args, "tag"),
      q: capSearchQuery(optString(args, "q")),
      limit: optNumber(args, "limit"),
    });
    const items = rows.map(serializeEntityForMcp);
    return { items, count: items.length };
  });

  const listEventsFn = wrap(async (args) => {
    const qArg = capSearchQuery(optString(args, "q"));
    const rows = await client.queryEvents({
      affiliation: optString(args, "affiliation"),
      entitySlug: optString(args, "entity"),
      tag: optString(args, "tag"),
      upcomingOnly: optBoolean(args, "upcoming"),
      limit: optNumber(args, "limit") ?? (qArg ? 200 : undefined),
    });
    const needle = qArg?.toLowerCase();
    const filtered = needle
      ? rows.filter(
          (ev) =>
            ev.event_title.toLowerCase().includes(needle) ||
            (ev.organizer_name ?? "").toLowerCase().includes(needle) ||
            (ev.event_location ?? "").toLowerCase().includes(needle),
        )
      : rows;
    const items = filtered.map((e) => serializeEventForMcp(e));
    return { items, count: items.length };
  });

  const listNewsFn = wrap(async (args) => {
    const rows = await client.queryNews({
      affiliation: optString(args, "affiliation"),
      entitySlug: optString(args, "entity"),
      kind: optString(args, "kind"),
      tag: optString(args, "tag"),
      limit: optNumber(args, "limit"),
    });
    const items = rows.map(serializeNewsForMcp);
    return { items, count: items.length };
  });

  const ns: Record<string, unknown> = {
    searchHarbour: wrap(async (args) => {
      const q = capSearchQuery(optString(args, "q"));
      if (!q) {
        throw Host.fail("InvalidInput", "searchHarbour requires { q: string }");
      }
      const perLimit = Math.min(optNumber(args, "limit") ?? 10, 50);
      const needle = q.toLowerCase();
      const [jobs, entities, allEvents, allNews] = await Promise.all([
        client.queryJobs({ status: "published", q, limit: perLimit }),
        client.queryEntities({ q, limit: perLimit }),
        client.queryEvents({ limit: 200 }),
        client.queryNews({ limit: 200 }),
      ]);
      const matchedEvents = allEvents
        .filter(
          (ev) =>
            ev.event_title.toLowerCase().includes(needle) ||
            (ev.organizer_name ?? "").toLowerCase().includes(needle) ||
            (ev.event_location ?? "").toLowerCase().includes(needle) ||
            (ev.event_description ?? "").toLowerCase().includes(needle),
        )
        .slice(0, perLimit);
      const matchedNews = allNews
        .filter(
          (n) =>
            n.news_title.toLowerCase().includes(needle) ||
            (n.news_excerpt ?? "").toLowerCase().includes(needle) ||
            (n.entity_name ?? "").toLowerCase().includes(needle),
        )
        .slice(0, perLimit);
      return {
        query: q,
        entities: entities.map(serializeEntityForMcp),
        jobs: jobs.map(serializeJobForMcp),
        events: matchedEvents.map((e) => serializeEventForMcp(e)),
        news: matchedNews.map(serializeNewsForMcp),
      };
    }),
    listJobs: listJobsFn,
    jobPublicList: listJobsFn,
    listEntities: listEntitiesFn,
    entityPublicList: listEntitiesFn,
    companyPublicList: wrap(async (args) => {
      const rows = await client.queryEntities({
        kind: "company",
        affiliation: optString(args, "affiliation"),
        tag: optString(args, "tag"),
        q: capSearchQuery(optString(args, "q")),
        limit: optNumber(args, "limit"),
      });
      const items = rows.map(serializeEntityForMcp);
      return { items, count: items.length };
    }),
    getEntity: wrap(async (args) => {
      const slug = optString(args, "slug")?.toLowerCase();
      if (!slug) {
        throw Host.fail("InvalidInput", "getEntity requires { slug: string }");
      }
      const allEntities = await client.queryEntities({ limit: 2000 });
      const entity = allEntities.find(
        (e) =>
          e.entity_slug.toLowerCase() === slug ||
          e.entity_name.toLowerCase() === slug,
      );
      if (!entity) return { found: false, slug };
      const [jobs, events, relatedEntities] = await Promise.all([
        client.queryJobs({
          entitySlug: entity.entity_slug,
          status: "published",
          limit: 50,
        }),
        client.queryEvents({
          entitySlug: entity.entity_slug,
          upcomingOnly: true,
          limit: 20,
        }),
        client.queryEntities({
          relatedSlug: entity.entity_slug,
          limit: 50,
        }),
      ]);
      return {
        found: true,
        entity: serializeEntityForMcp(entity),
        active_jobs: jobs.map(serializeJobForMcp),
        upcoming_events: events.map((e) => serializeEventForMcp(e)),
        related_entities: relatedEntities.map(serializeEntityForMcp),
      };
    }),
    listEvents: listEventsFn,
    eventPublicList: listEventsFn,
    getEvent: wrap(async (args) => {
      const slug = optString(args, "slug")?.toLowerCase();
      if (!slug) {
        throw Host.fail("InvalidInput", "getEvent requires { slug: string }");
      }
      const allEvents = await client.queryEvents({ limit: 500 });
      const ev = allEvents.find(
        (e) =>
          e.event_slug.toLowerCase() === slug ||
          e.event_title.toLowerCase() === slug,
      );
      if (!ev) return { found: false, slug };
      return {
        found: true,
        event: serializeEventForMcp(ev, { includeDescription: true }),
      };
    }),
    listNews: listNewsFn,
    newsPublicList: listNewsFn,
  };

  if (allowWrite && actorDid && isManageClient(client)) {
    const requireMod = async () => {
      const snap = await loadManageSnapshot(client, actorDid);
      if (
        !snap.capabilities.isSuperadmin &&
        !snap.capabilities.canManageJobs &&
        snap.capabilities.managedEntityIds.length === 0
      ) {
        throw Host.fail(
          "Forbidden",
          "Moderator or admin access required for this operation.",
        );
      }
      return snap;
    };

    ns.listPendingJobs = wrap(async (args) => {
      const snap = await requireMod();
      const lim = Math.min(optNumber(args, "limit") ?? 50, 100);
      const items = snap.jobs
        .filter((j) => j.job_status === "pending")
        .slice(0, lim)
        .map(serializeJobForMcp);
      return { items, count: items.length };
    });

    ns.listAuditLog = wrap(async (args) => {
      const snap = await loadManageSnapshot(client, actorDid);
      if (
        !snap.capabilities.isSuperadmin &&
        snap.capabilities.systemCapabilities.length === 0 &&
        snap.capabilities.managedEntityIds.length === 0
      ) {
        throw Host.fail(
          "Forbidden",
          "Moderator or admin access required to view the audit log.",
        );
      }
      const lim = Math.min(optNumber(args, "limit") ?? 50, 100);
      const items = snap.auditLog.slice(0, lim);
      return { items, count: items.length };
    });

    ns.listImportSources = wrap(async () => {
      await requireMod();
      const sources = await client.queryImportSources();
      return { items: sources, count: sources.length };
    });

    ns.syncImportSource = wrap(async (args) => {
      const snap = await requireMod();
      if (!snap.capabilities.isSuperadmin && !snap.capabilities.canManageJobs) {
        throw Host.fail("Forbidden", "Admin job-sync access required.");
      }
      const sourceId = optString(args, "source_id");
      if (!sourceId) {
        throw Host.fail(
          "InvalidInput",
          "syncImportSource requires { source_id: string }",
        );
      }
      if (!client.runImportSourceNow) {
        throw Host.fail(
          "NotConfigured",
          "Import source sync is not enabled on this server.",
        );
      }
      return await client.runImportSourceNow(sourceId, actorDid);
    });

    ns.syncAllImportSources = wrap(async () => {
      const snap = await requireMod();
      if (!snap.capabilities.isSuperadmin && !snap.capabilities.canManageJobs) {
        throw Host.fail("Forbidden", "Admin job-sync access required.");
      }
      if (!client.runImportSourceNow) {
        throw Host.fail(
          "NotConfigured",
          "Import source sync is not enabled on this server.",
        );
      }
      const sources = await client.queryImportSources();
      const enabled = sources.filter((s) => s.enabled !== 0);
      const results = [];
      for (const s of enabled) {
        try {
          const out = await client.runImportSourceNow(s.source_id, actorDid);
          results.push({ source_id: s.source_id, ok: true, result: out });
        } catch (err) {
          results.push({
            source_id: s.source_id,
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
      return { synced: results.length, results };
    });

    ns.moderateJob = wrap(async (args) => {
      const jobId = optString(args, "job_id");
      const ev = optString(args, "event");
      if (!jobId || !ev) {
        throw Host.fail(
          "InvalidInput",
          "moderateJob requires { job_id, event }",
        );
      }
      const normalizedEvent = ev === "unhide" ? "approve" : ev;
      return await client.mutate("moderateJob", actorDid, {
        job_id: jobId,
        event: normalizedEvent,
        reason: mcpReason(optString(args, "reason")),
      });
    });

    ns.upsertJob = wrap(async (args) => {
      const entityId = optString(args, "entity_id");
      const jobTitle = optString(args, "job_title");
      if (!entityId || !jobTitle) {
        throw Host.fail(
          "InvalidInput",
          "upsertJob requires { entity_id, job_title }",
        );
      }
      return await client.mutate("upsertJob", actorDid, {
        job_id: optString(args, "job_id") || undefined,
        entity_id: entityId,
        job_title: jobTitle,
        job_url: optString(args, "job_url") ?? null,
        job_description: optString(args, "job_description") ?? null,
        job_location: optString(args, "job_location") ?? null,
        workplace_type: optString(args, "workplace_type") ?? null,
        department: optString(args, "department") ?? null,
        audit_reason: mcpReason(optString(args, "reason")),
      });
    });

    ns.upsertEntity = wrap(async (args) => {
      const slug = optString(args, "entity_slug");
      const entityName = optString(args, "entity_name");
      const kind = optString(args, "entity_kind");
      if (!slug || !entityName || !kind) {
        throw Host.fail(
          "InvalidInput",
          "upsertEntity requires { entity_slug, entity_name, entity_kind }",
        );
      }
      return await client.mutate("upsertEntity", actorDid, {
        entity_id: optString(args, "entity_id") || undefined,
        entity_slug: slug,
        entity_name: entityName,
        entity_kind: kind,
        entity_website: optString(args, "entity_website") ?? null,
        entity_description: optString(args, "entity_description") ?? null,
        audit_reason: mcpReason(optString(args, "reason")),
      });
    });

    ns.upsertEvent = wrap(async (args) => {
      const slug = optString(args, "event_slug");
      const title = optString(args, "event_title");
      const startsAt = optNumber(args, "starts_at");
      if (!slug || !title || !startsAt) {
        throw Host.fail(
          "InvalidInput",
          "upsertEvent requires { event_slug, event_title, starts_at }",
        );
      }
      return await client.mutate("upsertEvent", actorDid, {
        event_id: optString(args, "event_id") || undefined,
        event_slug: slug,
        event_title: title,
        organizer_name: optString(args, "organizer_name") ?? null,
        event_location: optString(args, "event_location") ?? null,
        event_url: optString(args, "event_url") ?? null,
        event_description: optString(args, "event_description") ?? null,
        starts_at: startsAt,
        ends_at: optNumber(args, "ends_at") ?? null,
        audit_reason: mcpReason(optString(args, "reason")),
      });
    });

    ns.upsertNews = wrap(async (args) => {
      const slug = optString(args, "news_slug");
      const title = optString(args, "news_title");
      if (!slug || !title) {
        throw Host.fail(
          "InvalidInput",
          "upsertNews requires { news_slug, news_title }",
        );
      }
      return await client.mutate("upsertNewsItem", actorDid, {
        news_id: optString(args, "news_id") || undefined,
        news_slug: slug,
        news_title: title,
        news_excerpt: optString(args, "news_excerpt") ?? null,
        news_url: optString(args, "news_url") ?? null,
        news_kind: optString(args, "news_kind") ?? "link",
        audit_reason: mcpReason(optString(args, "reason")),
      });
    });
  }

  return ns;
}

function createHarbourMcpHandler(
  client: HarbourClient,
  onTelemetry?: (event: McpTelemetryEvent) => void,
  actorDid?: string | null,
) {
  const availableOps = actorDid ? ALL_HARBOUR_OPS : HARBOUR_PUBLIC_OPS;
  return createNativeHandler(
    () => {
      const server = new Server(
        { name: "siliconharbour", version: HARBOUR_CATALOG_VERSION },
        { capabilities: { tools: {} } },
      );
      server.setRequestHandler("tools/list", () => ({
        tools: actorDid ? HARBOUR_MCP_TOOLS : HARBOUR_MCP_PUBLIC_TOOLS,
      }));
      server.setRequestHandler("tools/call", async (message) => {
        const requestId = crypto.randomUUID();
        currentLog()?.set({ "mcp.request_id": requestId });
        const name = message.params.name;
        const args = (message.params.arguments ?? {}) as Record<
          string,
          unknown
        >;

        try {
          if (name === "search") {
            const q = optString(args, "query")?.toLowerCase();
            const matched = q
              ? availableOps.filter((op) =>
                  `${op.name} ${op.category} ${op.signature} ${op.description}`
                    .toLowerCase()
                    .includes(q),
                )
              : availableOps;
            return mcpJsonResult({
              version: HARBOUR_CATALOG_VERSION,
              auth_mode: actorDid ? "authenticated" : "public",
              count: matched.length,
              operations: matched,
              types: renderHarbourDts(matched),
            });
          }

          if (name === "query" || name === "execute") {
            const isExecute = name === "execute";
            if (isExecute && !actorDid) {
              return mcpErrorResult(
                "Authentication required for execute. Use `query` for public read-only access or sign in via OAuth.",
                { requestId },
              );
            }
            const code = typeof args.code === "string" ? args.code : "";
            if (!code.trim()) {
              return mcpErrorResult("code must be a non-empty string", {
                requestId,
              });
            }
            let toolCalls = 0;
            const maxCalls = isExecute ? 60 : 25;
            const ns = buildHarbourSandboxNamespace(
              client,
              actorDid ?? null,
              isExecute,
              () => {
                toolCalls += 1;
                if (toolCalls > maxCalls) {
                  throw Host.fail(
                    "CallLimitExceeded",
                    `Exceeded max ${maxCalls} tool calls in one execution.`,
                  );
                }
              },
            );
            const result = await evalOrbsScript(code, [], {
              allowWrite: false,
              input: args.input,
              timeoutMs: Math.min(
                optNumber(args, "timeoutMs") ?? (isExecute ? 15_000 : 8_000),
                isExecute ? 30_000 : 15_000,
              ),
              maxOutputBytes: isExecute ? 512_000 : 256_000,
              extraGlobals: {
                tools: { siliconharbour: ns },
                harbour: ns,
              },
            });
            return mcpJsonResult(
              {
                ...result,
                request_id: requestId,
                stats: {
                  ...result.stats,
                  toolCalls,
                  authMode: actorDid ? "authenticated" : "public",
                },
              },
              !result.ok,
            );
          }

          return mcpErrorResult(`Unknown tool: ${name}`, {
            requestId,
            extra: {
              available_tools: (actorDid
                ? HARBOUR_MCP_TOOLS
                : HARBOUR_MCP_PUBLIC_TOOLS
              ).map((t) => t.name),
            },
          });
        } catch (err) {
          return mcpErrorResult(
            err instanceof Error ? err.message : "MCP operation failed",
            { requestId },
          );
        }
      });
      return server;
    },
    {
      maxRequestBytes: 256 * 1024,
      onTelemetry(event) {
        recordMcpTelemetryToLog(event);
        onTelemetry?.(event);
      },
    },
  );
}

async function resolveMcpActorDid(
  request: Request,
  auth?: HarbourAuthDeps,
): Promise<string | null> {
  if (!auth) return null;
  try {
    const rawAuth = request.headers.get("Authorization");
    if (rawAuth !== null) {
      if (!/^Bearer\s+/i.test(rawAuth)) return null;
      const token = rawAuth.replace(/^Bearer\s+/i, "").trim();
      if (!token) return null;
      const encoded = encodeURIComponent(token);
      const synth = new Request(request.url, {
        headers: {
          Cookie: `__Host-harrhy_session=${encoded}; harrhy_session=${encoded}`,
        },
      });
      const bearerSession = await auth.getSession(synth).catch(() => null);
      if (bearerSession?.did) return bearerSession.did;
      const secret = auth.getSessionSecret()?.trim();
      if (secret) {
        const unsealed = await unsealSession(token, secret).catch(() => null);
        if (unsealed?.did) return unsealed.did;
      }
      return null;
    }
    const session = await auth.getSession(request).catch(() => null);
    return session?.did ?? null;
  } catch {
    return null;
  }
}

export function createMcpActions(
  client: HarbourClient,
  auth?: HarbourAuthDeps,
  options?: HarbourRouterOptions,
): Pick<HarbourActions, "mcp" | "oauthProtectedResource"> {
  const publicMcpHandler = createHarbourMcpHandler(
    client,
    options?.onMcpTelemetry,
  );
  return {
    async mcp({ request }) {
      const actorDid = await resolveMcpActorDid(request, auth);
      if (actorDid) {
        const authedHandler = createHarbourMcpHandler(
          client,
          options?.onMcpTelemetry,
          actorDid,
        );
        return authedHandler.fetch(request);
      }
      return publicMcpHandler.fetch(request);
    },
    oauthProtectedResource({ url }) {
      const origin = url.origin || HARBOUR_PUBLIC_ORIGIN;
      const authOrigin = auth
        ? auth.getAuthOrigin(url)
        : "https://auth.harrhy.xyz";
      return jsonResponse(
        {
          resource: `${origin}/mcp`,
          authorization_servers: [authOrigin],
          bearer_methods_supported: ["header"],
          resource_documentation: `${origin}/api`,
        },
        200,
        "public, max-age=3600",
      );
    },
  };
}
