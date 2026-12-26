import { unsealSession } from "@harrhy/atproto";
import { currentLog } from "@harrhy/logger";
import { z } from "@harrhy/orbit";
import {
  buildMcpLogFields,
  compactMcpRecord,
  createNativeHandler,
  defineTool,
  MCP_READ_ONLY_ANNOTATIONS,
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

const HARBOUR_MCP_TOOL_DEFS = [
  defineTool({
    name: "search_harbour",
    description:
      "Search across all Silicon Harbour entities (companies, groups, education, people, products, projects, technologies), jobs, events, and news in a single turn. Use this first when answering open-ended questions about the Newfoundland & Labrador tech scene.",
    annotations: MCP_READ_ONLY_ANNOTATIONS,
    input: z.object({
      q: z
        .string()
        .describe(
          "Search keyword or name (e.g. 'Spellbook', 'AI', 'MUN', 'DevFest', 'React')",
        ),
      limit: z
        .number()
        .int()
        .min(1)
        .max(50)
        .optional()
        .describe("Max results per category (default 10)"),
      intent: mcpIntentField,
    }),
  }),
  defineTool({
    name: "get_entity",
    description:
      "Get a complete profile for one Silicon Harbour directory entity (company, group, education, person, product, project, or technology) including its active jobs, upcoming events, and related entities in one call.",
    annotations: MCP_READ_ONLY_ANNOTATIONS,
    input: z.object({
      slug: z
        .string()
        .describe(
          "Entity slug (e.g. 'spellbook', 'verafin', 'cts-nl', 'technl')",
        ),
      intent: mcpIntentField,
    }),
  }),
  defineTool({
    name: "get_event",
    description:
      "Get full details for a single Silicon Harbour tech event by slug, including description, schedule/recurrence, organizer slug, location, and link.",
    annotations: MCP_READ_ONLY_ANNOTATIONS,
    input: z.object({
      slug: z
        .string()
        .describe("Event slug (from list_events or search_harbour)"),
      intent: mcpIntentField,
    }),
  }),
  defineTool({
    name: "list_jobs",
    description:
      "List active tech jobs in Newfoundland & Labrador from Silicon Harbour. Filter by entity slug, tag, or search query.",
    annotations: MCP_READ_ONLY_ANNOTATIONS,
    input: z.object({
      affiliation: z
        .string()
        .optional()
        .describe("Related organization slug (optional)"),
      entity: z.string().optional().describe("Hiring entity slug"),
      tag: z.string().optional().describe("Tag slug"),
      q: z.string().optional().describe("Substring search query"),
      limit: z.number().int().min(1).max(500).optional(),
      intent: mcpIntentField,
    }),
  }),
  defineTool({
    name: "list_entities",
    description:
      "List directory entities (companies, groups, education, people, products, projects, technologies) in Silicon Harbour.",
    annotations: MCP_READ_ONLY_ANNOTATIONS,
    input: z.object({
      kind: z.enum(HARBOUR_ENTITY_KINDS).optional(),
      affiliation: z
        .string()
        .optional()
        .describe("Related organization slug (optional)"),
      tag: z.string().optional(),
      q: z.string().optional(),
      limit: z.number().int().min(1).max(500).optional(),
      intent: mcpIntentField,
    }),
  }),
  defineTool({
    name: "list_events",
    description:
      "List tech events and recurring meetups in Newfoundland & Labrador.",
    annotations: MCP_READ_ONLY_ANNOTATIONS,
    input: z.object({
      q: z
        .string()
        .optional()
        .describe("Substring filter on title, organizer, or location"),
      affiliation: z.string().optional(),
      entity: z.string().optional(),
      tag: z.string().optional(),
      upcoming: z
        .boolean()
        .optional()
        .describe(
          "When true, returns upcoming one-off and active recurring events",
        ),
      limit: z.number().int().min(1).max(500).optional(),
      intent: mcpIntentField,
    }),
  }),
  defineTool({
    name: "list_news",
    description: "List community news and announcements from Silicon Harbour.",
    annotations: MCP_READ_ONLY_ANNOTATIONS,
    input: z.object({
      affiliation: z.string().optional(),
      entity: z.string().optional(),
      kind: z.string().optional(),
      tag: z.string().optional(),
      limit: z.number().int().min(1).max(500).optional(),
      intent: mcpIntentField,
    }),
  }),
  defineTool({
    name: "list_pending_jobs",
    description:
      "List job postings awaiting moderation review in your organization scope (e.g. techNL moderators or site admins). Requires authentication.",
    annotations: MCP_READ_ONLY_ANNOTATIONS,
    input: z.object({
      limit: z.number().int().min(1).max(100).optional(),
      intent: mcpIntentField,
    }),
  }),
  defineTool({
    name: "moderate_job",
    description:
      "Approve, hide, reject, or block a job posting in your scope. Recorded with the MCP channel in the shared Activity log. Requires moderator or admin authentication.",
    input: z.object({
      job_id: z.string().describe("Job ID to moderate"),
      event: z
        .enum(["approve", "hide", "unhide", "reject", "block"])
        .describe("Moderation action to apply"),
      reason: z
        .string()
        .optional()
        .describe("Optional note recorded in the Activity log"),
      intent: mcpIntentField,
    }),
  }),
  defineTool({
    name: "upsert_job",
    description:
      "Create or update a job posting for a company in your scope. Recorded with the MCP channel in the shared Activity log. Requires moderator or admin authentication.",
    input: z.object({
      job_id: z.string().optional().describe("Existing job ID to update"),
      entity_id: z.string().describe("Hiring company entity_id"),
      job_title: z.string().describe("Role title"),
      job_url: z.string().optional().describe("External application URL"),
      job_description: z.string().optional().describe("Role description"),
      job_location: z.string().optional().describe("Location"),
      workplace_type: z
        .enum(["remote", "hybrid", "onsite"])
        .optional()
        .describe("Workplace type"),
      department: z.string().optional().describe("Department or team"),
      reason: z.string().optional().describe("Optional audit log note"),
      intent: mcpIntentField,
    }),
  }),
  defineTool({
    name: "upsert_entity",
    description:
      "Create or update a directory listing (company, group, education, person, product, project, or technology) in your scope. Recorded with the MCP channel in the Activity log. Requires editor or admin authentication.",
    input: z.object({
      entity_id: z.string().optional(),
      entity_slug: z.string().describe("URL slug"),
      entity_name: z.string().describe("Display name"),
      entity_kind: z.enum(HARBOUR_ENTITY_KINDS),
      entity_website: z.string().optional(),
      entity_description: z.string().optional(),
      reason: z.string().optional().describe("Optional audit log note"),
      intent: mcpIntentField,
    }),
  }),
  defineTool({
    name: "upsert_event",
    description:
      "Create or update a community event in your scope. Recorded with the MCP channel in the Activity log. Requires editor or admin authentication.",
    input: z.object({
      event_id: z.string().optional(),
      event_slug: z.string().describe("URL slug"),
      event_title: z.string().describe("Event title"),
      organizer_name: z.string().optional(),
      event_location: z.string().optional(),
      event_url: z.string().optional(),
      event_description: z.string().optional(),
      starts_at: z.number().describe("Start timestamp (epoch ms)"),
      ends_at: z.number().optional(),
      reason: z.string().optional().describe("Optional audit log note"),
      intent: mcpIntentField,
    }),
  }),
  defineTool({
    name: "upsert_news",
    description:
      "Create or update a news link or article in your scope. Recorded with the MCP channel in the Activity log. Requires editor or admin authentication.",
    input: z.object({
      news_id: z.string().optional(),
      news_slug: z.string().describe("URL slug"),
      news_title: z.string().describe("Headline"),
      news_excerpt: z.string().optional(),
      news_url: z.string().optional(),
      news_kind: z.enum(["link", "article", "announcement"]).optional(),
      reason: z.string().optional().describe("Optional audit log note"),
      intent: mcpIntentField,
    }),
  }),
  defineTool({
    name: "list_audit_log",
    description:
      "Inspect recent moderation and editing activity in your scope (including Web, MCP, Scraper, and Public actions). Requires moderator or admin authentication.",
    annotations: MCP_READ_ONLY_ANNOTATIONS,
    input: z.object({
      limit: z.number().int().min(1).max(100).optional(),
      intent: mcpIntentField,
    }),
  }),
] as const;

export const HARBOUR_MCP_AUTH_TOOL_NAMES = new Set<string>([
  "list_pending_jobs",
  "moderate_job",
  "upsert_job",
  "upsert_entity",
  "upsert_event",
  "upsert_news",
  "list_audit_log",
]);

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

function createHarbourMcpHandler(
  client: HarbourClient,
  onTelemetry?: (event: McpTelemetryEvent) => void,
  actorDid?: string | null,
) {
  return createNativeHandler(
    () => {
      const server = new Server(
        { name: "siliconharbour", version: "2.0.0" },
        { capabilities: { tools: {} } },
      );
      server.setRequestHandler("tools/list", () => ({
        tools: actorDid ? HARBOUR_MCP_TOOLS : HARBOUR_MCP_PUBLIC_TOOLS,
      }));
      server.setRequestHandler("tools/call", async (message) => {
        const name = message.params.name;
        const args = message.params.arguments as
          | Record<string, unknown>
          | undefined;

        if (name === "search_harbour") {
          const q = capSearchQuery(optString(args, "q"));
          if (!q) {
            return mcpJsonResult(
              {
                error: "Missing required parameter 'q'",
                hint: "Provide a keyword like 'Spellbook', 'AI', 'MUN', or 'DevFest'.",
              },
              true,
            );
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
          const total =
            jobs.length +
            entities.length +
            matchedEvents.length +
            matchedNews.length;
          return mcpJsonResult({
            query: q,
            count: total,
            entities: entities.map(serializeEntityForMcp),
            jobs: jobs.map(serializeJobForMcp),
            events: matchedEvents.map((e) => serializeEventForMcp(e)),
            news: matchedNews.map(serializeNewsForMcp),
            ...(total === 0
              ? {
                  hint: `No Silicon Harbour records matched "${q}". Try a shorter keyword or list entities/events directly.`,
                  next_steps: [
                    "list_entities({ kind: 'company', limit: 50 })",
                    "list_events({ upcoming: true })",
                    "list_jobs({ limit: 25 })",
                  ],
                }
              : {
                  next_steps: [
                    ...(entities[0]
                      ? [`get_entity({ slug: "${entities[0].entity_slug}" })`]
                      : []),
                    ...(matchedEvents[0]
                      ? [
                          `get_event({ slug: "${matchedEvents[0].event_slug}" })`,
                        ]
                      : []),
                  ],
                }),
          });
        }

        if (name === "get_entity") {
          const slug = optString(args, "slug")?.toLowerCase();
          if (!slug) {
            return mcpJsonResult(
              {
                error: "Missing required parameter 'slug'",
                hint: "Call list_entities or search_harbour first to find an entity slug.",
              },
              true,
            );
          }
          const allEntities = await client.queryEntities({ limit: 2000 });
          const entity = allEntities.find(
            (e) =>
              e.entity_slug.toLowerCase() === slug ||
              e.entity_name.toLowerCase() === slug,
          );
          if (!entity) {
            const suggestions = allEntities
              .filter(
                (e) =>
                  e.entity_slug.toLowerCase().includes(slug) ||
                  e.entity_name.toLowerCase().includes(slug),
              )
              .slice(0, 5)
              .map((e) => ({
                slug: e.entity_slug,
                name: e.entity_name,
                kind: e.entity_kind,
              }));
            return mcpJsonResult({
              count: 0,
              found: false,
              slug,
              suggestions,
              hint:
                suggestions.length > 0
                  ? `No exact entity slug "${slug}". Retry get_entity with one of the suggested slugs.`
                  : `No entity found for "${slug}". Try search_harbour({ q: "${slug}" }) or list_entities().`,
            });
          }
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
          return mcpJsonResult({
            count: 1,
            found: true,
            entity: serializeEntityForMcp(entity),
            active_jobs: jobs.map(serializeJobForMcp),
            upcoming_events: events.map((e) => serializeEventForMcp(e)),
            related_entities: relatedEntities.map(serializeEntityForMcp),
          });
        }

        if (name === "get_event") {
          const slug = optString(args, "slug")?.toLowerCase();
          if (!slug) {
            return mcpJsonResult(
              {
                error: "Missing required parameter 'slug'",
                hint: "Call list_events({ upcoming: true }) or search_harbour first to find an event slug.",
              },
              true,
            );
          }
          const allEvents = await client.queryEvents({ limit: 500 });
          const ev = allEvents.find(
            (e) =>
              e.event_slug.toLowerCase() === slug ||
              e.event_title.toLowerCase() === slug,
          );
          if (!ev) {
            const suggestions = allEvents
              .filter(
                (e) =>
                  e.event_slug.toLowerCase().includes(slug) ||
                  e.event_title.toLowerCase().includes(slug),
              )
              .slice(0, 5)
              .map((e) => ({ slug: e.event_slug, title: e.event_title }));
            return mcpJsonResult({
              count: 0,
              found: false,
              slug,
              suggestions,
              hint:
                suggestions.length > 0
                  ? `No exact event slug "${slug}". Retry get_event with one of the suggested slugs.`
                  : `No event found for "${slug}". Try list_events({ upcoming: true }) or search_harbour({ q: "${slug}" }).`,
            });
          }
          return mcpJsonResult({
            count: 1,
            found: true,
            event: serializeEventForMcp(ev, { includeDescription: true }),
          });
        }

        let items: Record<string, unknown>[];
        let emptyHint: string | undefined;
        let nextSteps: string[] | undefined;

        switch (name) {
          case "list_jobs": {
            const entityArg = optString(args, "entity");
            const qArg = capSearchQuery(optString(args, "q"));
            const rows = await client.queryJobs({
              affiliation: optString(args, "affiliation"),
              entitySlug: entityArg,
              tag: optString(args, "tag"),
              status: "published",
              q: qArg,
              limit: optNumber(args, "limit"),
            });
            items = rows.map(serializeJobForMcp);
            if (items.length === 0) {
              emptyHint = entityArg
                ? `No active published jobs found for entity "${entityArg}". Verify the slug with get_entity or broaden the query.`
                : "No active jobs matched these filters.";
              nextSteps = [
                ...(entityArg ? [`get_entity({ slug: "${entityArg}" })`] : []),
                ...(qArg ? [`search_harbour({ q: "${qArg}" })`] : []),
                "list_jobs({ limit: 25 })",
              ];
            }
            break;
          }
          case "list_entities": {
            const qArg = capSearchQuery(optString(args, "q"));
            const rows = await client.queryEntities({
              kind: optString(args, "kind"),
              affiliation: optString(args, "affiliation"),
              tag: optString(args, "tag"),
              q: qArg,
              limit: optNumber(args, "limit"),
            });
            items = rows.map(serializeEntityForMcp);
            if (items.length === 0) {
              emptyHint =
                "No entities matched these filters. Try removing 'kind'/'affiliation' or searching broadly.";
              nextSteps = [
                ...(qArg ? [`search_harbour({ q: "${qArg}" })`] : []),
                "list_entities({ limit: 50 })",
              ];
            }
            break;
          }
          case "list_events": {
            const qArg = capSearchQuery(optString(args, "q"));
            const upcomingArg = optBoolean(args, "upcoming");
            const rows = await client.queryEvents({
              affiliation: optString(args, "affiliation"),
              entitySlug: optString(args, "entity"),
              tag: optString(args, "tag"),
              upcomingOnly: upcomingArg,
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
            items = filtered.map((e) => serializeEventForMcp(e));
            if (items.length === 0) {
              emptyHint = upcomingArg
                ? "No upcoming events matched these filters. Try upcoming: false to include past events."
                : "No events matched these filters.";
              nextSteps = [
                ...(upcomingArg ? ["list_events({ upcoming: false })"] : []),
                ...(qArg ? [`search_harbour({ q: "${qArg}" })`] : []),
              ];
            }
            break;
          }
          case "list_news": {
            const rows = await client.queryNews({
              affiliation: optString(args, "affiliation"),
              entitySlug: optString(args, "entity"),
              kind: optString(args, "kind"),
              tag: optString(args, "tag"),
              limit: optNumber(args, "limit"),
            });
            items = rows.map(serializeNewsForMcp);
            if (items.length === 0) {
              emptyHint =
                "No news items matched these filters. Try list_news({ limit: 20 }) without filters.";
              nextSteps = ["list_news({ limit: 20 })"];
            }
            break;
          }
          case "list_pending_jobs":
          case "moderate_job":
          case "upsert_job":
          case "upsert_entity":
          case "upsert_event":
          case "upsert_news":
          case "list_audit_log": {
            if (!actorDid) {
              return mcpJsonResult(
                {
                  error:
                    "Authentication required. Sign in to siliconharbour.dev with a moderator or admin account to use this tool.",
                },
                true,
              );
            }
            if (!isManageClient(client)) {
              return mcpJsonResult(
                {
                  error: "Management mutations are not enabled on this server.",
                },
                true,
              );
            }
            try {
              switch (name) {
                case "list_pending_jobs": {
                  const snap = await loadManageSnapshot(client, actorDid);
                  if (
                    !snap.capabilities.isSuperadmin &&
                    !snap.capabilities.canManageJobs &&
                    snap.capabilities.managedEntityIds.length === 0
                  ) {
                    return mcpJsonResult(
                      {
                        error:
                          "Forbidden: moderator or admin access required to list pending jobs.",
                      },
                      true,
                    );
                  }
                  const lim = Math.min(optNumber(args, "limit") ?? 50, 100);
                  const pending = snap.jobs
                    .filter((j) => j.job_status === "pending")
                    .slice(0, lim)
                    .map(serializeJobForMcp);
                  return mcpJsonResult({
                    items: pending,
                    count: pending.length,
                  });
                }
                case "list_audit_log": {
                  const snap = await loadManageSnapshot(client, actorDid);
                  if (
                    !snap.capabilities.isSuperadmin &&
                    snap.capabilities.systemCapabilities.length === 0 &&
                    snap.capabilities.managedEntityIds.length === 0
                  ) {
                    return mcpJsonResult(
                      {
                        error:
                          "Forbidden: moderator or admin access required to view the audit log.",
                      },
                      true,
                    );
                  }
                  const lim = Math.min(optNumber(args, "limit") ?? 50, 100);
                  const rows = snap.auditLog.slice(0, lim);
                  return mcpJsonResult({ items: rows, count: rows.length });
                }
                case "moderate_job": {
                  const jobId = optString(args, "job_id");
                  const ev = optString(args, "event");
                  if (!jobId || !ev) {
                    return mcpJsonResult(
                      { error: "moderate_job requires job_id and event" },
                      true,
                    );
                  }
                  const normalizedEvent = ev === "unhide" ? "approve" : ev;
                  const res = await client.mutate("moderateJob", actorDid, {
                    job_id: jobId,
                    event: normalizedEvent,
                    reason: mcpReason(optString(args, "reason")),
                  });
                  return mcpJsonResult({
                    ok: true,
                    channel: "mcp",
                    result: res,
                  });
                }
                case "upsert_job": {
                  const entityId = optString(args, "entity_id");
                  const jobTitle = optString(args, "job_title");
                  if (!entityId || !jobTitle) {
                    return mcpJsonResult(
                      { error: "upsert_job requires entity_id and job_title" },
                      true,
                    );
                  }
                  const res = await client.mutate("upsertJob", actorDid, {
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
                  return mcpJsonResult({
                    ok: true,
                    channel: "mcp",
                    result: res,
                  });
                }
                case "upsert_entity": {
                  const slug = optString(args, "entity_slug");
                  const entityName = optString(args, "entity_name");
                  const kind = optString(args, "entity_kind");
                  if (!slug || !entityName || !kind) {
                    return mcpJsonResult(
                      {
                        error:
                          "upsert_entity requires entity_slug, entity_name, and entity_kind",
                      },
                      true,
                    );
                  }
                  const res = await client.mutate("upsertEntity", actorDid, {
                    entity_id: optString(args, "entity_id") || undefined,
                    entity_slug: slug,
                    entity_name: entityName,
                    entity_kind: kind,
                    entity_website: optString(args, "entity_website") ?? null,
                    entity_description:
                      optString(args, "entity_description") ?? null,
                    audit_reason: mcpReason(optString(args, "reason")),
                  });
                  return mcpJsonResult({
                    ok: true,
                    channel: "mcp",
                    result: res,
                  });
                }
                case "upsert_event": {
                  const slug = optString(args, "event_slug");
                  const title = optString(args, "event_title");
                  const startsAt = optNumber(args, "starts_at");
                  if (!slug || !title || !startsAt) {
                    return mcpJsonResult(
                      {
                        error:
                          "upsert_event requires event_slug, event_title, and starts_at",
                      },
                      true,
                    );
                  }
                  const res = await client.mutate("upsertEvent", actorDid, {
                    event_id: optString(args, "event_id") || undefined,
                    event_slug: slug,
                    event_title: title,
                    organizer_name: optString(args, "organizer_name") ?? null,
                    event_location: optString(args, "event_location") ?? null,
                    event_url: optString(args, "event_url") ?? null,
                    event_description:
                      optString(args, "event_description") ?? null,
                    starts_at: startsAt,
                    ends_at: optNumber(args, "ends_at") ?? null,
                    audit_reason: mcpReason(optString(args, "reason")),
                  });
                  return mcpJsonResult({
                    ok: true,
                    channel: "mcp",
                    result: res,
                  });
                }
                case "upsert_news": {
                  const slug = optString(args, "news_slug");
                  const title = optString(args, "news_title");
                  if (!slug || !title) {
                    return mcpJsonResult(
                      {
                        error: "upsert_news requires news_slug and news_title",
                      },
                      true,
                    );
                  }
                  const res = await client.mutate("upsertNewsItem", actorDid, {
                    news_id: optString(args, "news_id") || undefined,
                    news_slug: slug,
                    news_title: title,
                    news_excerpt: optString(args, "news_excerpt") ?? null,
                    news_url: optString(args, "news_url") ?? null,
                    news_kind: optString(args, "news_kind") ?? "link",
                    audit_reason: mcpReason(optString(args, "reason")),
                  });
                  return mcpJsonResult({
                    ok: true,
                    channel: "mcp",
                    result: res,
                  });
                }
              }
            } catch (err) {
              return mcpJsonResult(
                {
                  error:
                    err instanceof Error ? err.message : "MCP operation failed",
                },
                true,
              );
            }
          }
          default:
            return mcpJsonResult(
              {
                error: `Unknown tool: ${name}`,
                available_tools: HARBOUR_MCP_TOOLS.map((t) => t.name),
              },
              true,
            );
        }

        return mcpJsonResult({
          items,
          count: items.length,
          ...(emptyHint ? { hint: emptyHint } : {}),
          ...(nextSteps && nextSteps.length > 0
            ? { next_steps: nextSteps }
            : {}),
        });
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
  const rawAuth = request.headers.get("Authorization");
  if (rawAuth !== null) {
    // Strictly authenticate from the Bearer token and never fall back to cookies
    // when an Authorization header is present (checkCsrfOrigin exempts Bearer).
    if (!/^Bearer\s+/i.test(rawAuth)) return null;
    const token = rawAuth.replace(/^Bearer\s+/i, "").trim();
    if (!token) return null;
    const encoded = encodeURIComponent(token);
    const synth = new Request(request.url, {
      headers: {
        Cookie: `__Host-harrhy_session=${encoded}; harrhy_session=${encoded}`,
      },
    });
    const bearerSession = await auth.getSession(synth);
    if (bearerSession?.did) return bearerSession.did;
    const secret = auth.getSessionSecret()?.trim();
    if (secret) {
      const unsealed = await unsealSession(token, secret);
      if (unsealed?.did) return unsealed.did;
    }
    return null;
  }
  const session = await auth.getSession(request);
  return session?.did ?? null;
}

export function createMcpActions(
  client: HarbourClient,
  auth?: HarbourAuthDeps,
  options?: HarbourRouterOptions,
): Pick<HarbourActions, "mcp"> {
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
  };
}
