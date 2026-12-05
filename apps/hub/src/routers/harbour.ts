import { createRouter } from "remix/router";
import { get, post, route } from "remix/routes";
import {
  handleAuthBounceCallback,
  readSessionFromRequest,
  type PdsSession,
} from "@harrhy/atproto";
import { currentLog } from "@harrhy/logger";
import {
  createNativeHandler,
  Server,
  type McpTelemetryEvent,
  type Tool,
  type ToolAnnotations,
} from "@harrhy/mcp";
import { OrbAuthError } from "@harrhy/orbit";
import {
  buildSubdomainOrigin,
  getHarbourOrbStub,
  getSessionSecret,
  type HubEnv,
} from "../env.ts";
import type { HarbourJobState } from "../orbs/harbour-job.machine.gen.ts";
import { HARBOUR_OPERATIONS } from "../orbs/harbour-ops.gen.ts";
import type {
  EnrichedHarbourEvent,
  EnrichedHarbourJob,
  EnrichedHarbourNews,
  EnrichedHarbourOrg,
  HarbourActorCapabilities,
  HarbourAffiliationRow,
  HarbourAuditRow,
  HarbourEventQuery,
  HarbourImportSourceRow,
  HarbourJobQuery,
  HarbourManageSnapshot,
  HarbourNewsQuery,
  HarbourOrgQuery,
  HarbourPartnerPolicyRow,
  HarbourPersonRow,
  HarbourProjectRow,
} from "../orbs/harbour-store.ts";
import {
  renderHarbourManageForbidden,
  renderHarbourManagePage,
  resolveActiveManageTab,
} from "../views/harbour-manage.tsx";
import {
  renderHarbourAboutPage,
  renderHarbourDirectoryPage,
  renderHarbourEventDetailPage,
  renderHarbourEventsPage,
  renderHarbourHomePage,
  renderHarbourJobsPage,
  renderHarbourNewsPage,
  renderHarbourOrgDetailPage,
  renderHarbourStayConnectedPage,
} from "../views/harbour.tsx";
import { renderHtml } from "../views/html.ts";

export interface HarbourReadClient {
  queryOrganizations(
    filters?: HarbourOrgQuery,
  ): Promise<EnrichedHarbourOrg[]> | EnrichedHarbourOrg[];
  queryJobs(
    filters?: HarbourJobQuery,
  ): Promise<EnrichedHarbourJob[]> | EnrichedHarbourJob[];
  queryEvents(
    filters?: HarbourEventQuery,
  ): Promise<EnrichedHarbourEvent[]> | EnrichedHarbourEvent[];
  queryNews(
    filters?: HarbourNewsQuery,
  ): Promise<EnrichedHarbourNews[]> | EnrichedHarbourNews[];
  queryPeople(filters?: {
    q?: string;
    limit?: number;
  }): Promise<HarbourPersonRow[]> | HarbourPersonRow[];
  queryProjects(filters?: {
    orgSlug?: string;
    q?: string;
    limit?: number;
  }): Promise<HarbourProjectRow[]> | HarbourProjectRow[];
}

export interface HarbourManageClient extends HarbourReadClient {
  getActorCapabilities(
    actorDid: string,
  ): Promise<HarbourActorCapabilities> | HarbourActorCapabilities;
  queryPartnerPolicies():
    | Promise<HarbourPartnerPolicyRow[]>
    | HarbourPartnerPolicyRow[];
  queryImportSources():
    | Promise<HarbourImportSourceRow[]>
    | HarbourImportSourceRow[];
  queryAffiliations?():
    | Promise<HarbourAffiliationRow[]>
    | HarbourAffiliationRow[];
  queryManageSnapshot?(
    actorDid: string,
  ): Promise<HarbourManageSnapshot> | HarbourManageSnapshot;
  queryAuditLog(params: {
    actorDid: string;
    limit?: number;
  }): Promise<HarbourAuditRow[]> | HarbourAuditRow[];
  mutate(
    opName: string,
    actorDid: string,
    payload: Record<string, unknown>,
  ): unknown;
}

export interface HarbourAuthDeps {
  getSession(request: Request): Promise<PdsSession | null>;
  getSessionSecret(): string;
  getAuthOrigin(url: URL): string;
}

function isManageClient(
  client: HarbourReadClient | HarbourManageClient,
): client is HarbourManageClient {
  return (
    "mutate" in client &&
    typeof client.mutate === "function" &&
    "getActorCapabilities" in client &&
    typeof client.getActorCapabilities === "function"
  );
}

class InvalidManageInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidManageInputError";
  }
}

function isAuthError(err: unknown): err is Error {
  if (err instanceof OrbAuthError) return true;
  if (err instanceof Error) {
    return (
      err.name === "OrbAuthError" ||
      err.message.startsWith("Forbidden:") ||
      err.message.includes("OrbAuthError")
    );
  }
  return false;
}

function isBadRequestError(err: unknown): err is Error {
  if (err instanceof InvalidManageInputError) return true;
  if (err instanceof Error) {
    return (
      err.message.includes("Invalid HarbourJob transition") ||
      err.message.includes("Unknown HarbourOrb operation") ||
      err.message.startsWith("Job not found:")
    );
  }
  return false;
}

function formStr(form: FormData, key: string): string {
  const val = form.get(key);
  return typeof val === "string" ? val.trim() : "";
}

function formOptStr(form: FormData, key: string): string | null {
  const val = formStr(form, key);
  return val ? val : null;
}

function parseTimestampInput(raw: string, fieldName: string): number {
  if (!raw) {
    throw new InvalidManageInputError(`Missing required field: ${fieldName}`);
  }
  if (/^\d+$/.test(raw)) {
    const n = Number.parseInt(raw, 10);
    if (Number.isFinite(n)) return n;
  }
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) {
    throw new InvalidManageInputError(`Invalid timestamp for ${fieldName}`);
  }
  return parsed;
}

const VALID_JOB_STATUSES = new Set<string>([
  "all",
  "pending",
  "published",
  "hidden",
  "rejected",
  "blocked",
  "archived",
]);

function parseJobStatusFilter(raw: string | null): HarbourJobState | "all" {
  const val = raw?.trim().toLowerCase() ?? "all";
  return VALID_JOB_STATUSES.has(val) ? (val as HarbourJobState | "all") : "all";
}

function buildManagePayload(
  op: string,
  form: FormData,
): Record<string, unknown> {
  switch (op) {
    case "moderateJob": {
      const job_id = formStr(form, "job_id");
      const event = formStr(form, "event");
      if (!job_id || !event) {
        throw new InvalidManageInputError(
          "moderateJob requires job_id and event",
        );
      }
      return {
        job_id,
        event,
        reason: formOptStr(form, "reason"),
      };
    }
    case "upsertJob": {
      const org_id = formStr(form, "org_id");
      const job_title = formStr(form, "job_title");
      if (!org_id || !job_title) {
        throw new InvalidManageInputError(
          "upsertJob requires org_id and job_title",
        );
      }
      const status = formStr(form, "job_status");
      return {
        job_id: formOptStr(form, "job_id") ?? undefined,
        org_id,
        job_title,
        job_url: formOptStr(form, "job_url"),
        workplace_type: formOptStr(form, "workplace_type"),
        department: formOptStr(form, "department"),
        job_status: status || undefined,
      };
    }
    case "deleteJob": {
      const job_id = formStr(form, "job_id");
      if (!job_id)
        throw new InvalidManageInputError("deleteJob requires job_id");
      return { job_id };
    }
    case "upsertOrganization": {
      const org_slug = formStr(form, "org_slug");
      const org_name = formStr(form, "org_name");
      const org_kind = formStr(form, "org_kind") || "company";
      if (!org_slug || !org_name) {
        throw new InvalidManageInputError(
          "upsertOrganization requires org_slug and org_name",
        );
      }
      return {
        org_id: formOptStr(form, "org_id") ?? undefined,
        org_slug,
        org_name,
        org_kind,
        org_website: formOptStr(form, "org_website"),
        org_description: formOptStr(form, "org_description"),
      };
    }
    case "deleteOrganization": {
      const org_id = formStr(form, "org_id");
      if (!org_id) {
        throw new InvalidManageInputError("deleteOrganization requires org_id");
      }
      return { org_id };
    }
    case "setAffiliation":
    case "removeAffiliation": {
      const org_id = formStr(form, "org_id");
      const parent_org_id = formStr(form, "parent_org_id");
      const affiliation_kind = formStr(form, "affiliation_kind") || "member";
      if (!org_id || !parent_org_id) {
        throw new InvalidManageInputError(
          `${op} requires org_id and parent_org_id`,
        );
      }
      return { org_id, parent_org_id, affiliation_kind };
    }
    case "upsertEvent": {
      const event_slug = formStr(form, "event_slug");
      const event_title = formStr(form, "event_title");
      const starts_at = parseTimestampInput(
        formStr(form, "starts_at"),
        "starts_at",
      );
      if (!event_slug || !event_title) {
        throw new InvalidManageInputError(
          "upsertEvent requires event_slug and event_title",
        );
      }
      return {
        event_id: formOptStr(form, "event_id") ?? undefined,
        event_slug,
        organizer_org_id: formOptStr(form, "organizer_org_id"),
        event_title,
        event_location: formOptStr(form, "event_location"),
        event_url: formOptStr(form, "event_url"),
        starts_at,
      };
    }
    case "deleteEvent": {
      const event_id = formStr(form, "event_id");
      if (!event_id) {
        throw new InvalidManageInputError("deleteEvent requires event_id");
      }
      return { event_id };
    }
    case "upsertNewsItem": {
      const news_slug = formStr(form, "news_slug");
      const news_title = formStr(form, "news_title");
      if (!news_slug || !news_title) {
        throw new InvalidManageInputError(
          "upsertNewsItem requires news_slug and news_title",
        );
      }
      return {
        news_id: formOptStr(form, "news_id") ?? undefined,
        news_slug,
        org_id: formOptStr(form, "org_id"),
        news_title,
        news_url: formOptStr(form, "news_url"),
        news_kind: formStr(form, "news_kind") || "announcement",
      };
    }
    case "deleteNewsItem": {
      const news_id = formStr(form, "news_id");
      if (!news_id) {
        throw new InvalidManageInputError("deleteNewsItem requires news_id");
      }
      return { news_id };
    }
    case "upsertImportSource": {
      const source_id = formStr(form, "source_id");
      const adapter = formStr(form, "adapter");
      const config_json = formStr(form, "config_json") || "{}";
      if (!source_id || !adapter) {
        throw new InvalidManageInputError(
          "upsertImportSource requires source_id and adapter",
        );
      }
      const enabledRaw = formStr(form, "enabled");
      return {
        source_id,
        adapter,
        org_id: formOptStr(form, "org_id"),
        config_json,
        enabled: enabledRaw === "0" ? 0 : 1,
      };
    }
    case "setPartnerPolicy": {
      const partner_org_id = formStr(form, "partner_org_id");
      const flood_mode = formStr(form, "flood_mode");
      if (
        !partner_org_id ||
        (flood_mode !== "normal" &&
          flood_mode !== "throttle" &&
          flood_mode !== "paused")
      ) {
        throw new InvalidManageInputError(
          "setPartnerPolicy requires partner_org_id and flood_mode (normal|throttle|paused)",
        );
      }
      return { partner_org_id, flood_mode };
    }
    case "grantRole":
    case "revokeRole": {
      const org_id = formStr(form, "org_id");
      const relation = formStr(form, "relation");
      const subject_did = formStr(form, "subject_did");
      if (
        !org_id ||
        !subject_did ||
        (relation !== "admin" && relation !== "moderator")
      ) {
        throw new InvalidManageInputError(
          `${op} requires org_id, relation (admin|moderator), and subject_did`,
        );
      }
      return { org_id, relation, subject_did };
    }
    default:
      throw new InvalidManageInputError(`Unknown HarbourOrb operation: ${op}`);
  }
}

async function loadManageSnapshot(
  client: HarbourManageClient,
  actorDid: string,
): Promise<HarbourManageSnapshot> {
  if (client.queryManageSnapshot) {
    return client.queryManageSnapshot(actorDid);
  }
  const capabilities = await client.getActorCapabilities(actorDid);
  if (!capabilities.isSuperadmin && capabilities.managedOrgIds.length === 0) {
    return {
      capabilities,
      organizations: [],
      affiliations: [],
      jobs: [],
      events: [],
      news: [],
      importSources: [],
      partnerPolicies: [],
      auditLog: [],
    };
  }
  const managedSet = new Set(capabilities.managedOrgIds);
  const adminSet = new Set(capabilities.adminOrgIds);
  const [
    allOrgs,
    allJobs,
    events,
    news,
    allPolicies,
    importSources,
    allAffs,
    auditLog,
  ] = await Promise.all([
    client.queryOrganizations({ limit: 500 }),
    client.queryJobs({ status: "all", limit: 500 }),
    capabilities.isSuperadmin ? client.queryEvents({ limit: 500 }) : [],
    capabilities.isSuperadmin ? client.queryNews({ limit: 500 }) : [],
    client.queryPartnerPolicies(),
    capabilities.isSuperadmin ? client.queryImportSources() : [],
    client.queryAffiliations ? client.queryAffiliations() : [],
    client.queryAuditLog({ actorDid, limit: 100 }),
  ]);
  return {
    capabilities,
    organizations: capabilities.isSuperadmin
      ? allOrgs
      : allOrgs.filter((o) => managedSet.has(o.org_id)),
    affiliations: capabilities.isSuperadmin
      ? allAffs
      : allAffs.filter(
          (a) => managedSet.has(a.org_id) || adminSet.has(a.parent_org_id),
        ),
    jobs: capabilities.isSuperadmin
      ? allJobs
      : allJobs.filter((j) => managedSet.has(j.org_id)),
    events,
    news,
    importSources,
    partnerPolicies: capabilities.isSuperadmin
      ? allPolicies
      : allPolicies.filter((p) => adminSet.has(p.partner_org_id)),
    auditLog,
  };
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id",
};

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    headers.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=60",
    },
  });
}

function parseLimit(raw: string | null): number | undefined {
  if (!raw) return undefined;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : undefined;
}

function parseBoolParam(raw: string | null): boolean {
  if (!raw) return false;
  const lower = raw.trim().toLowerCase();
  return lower === "1" || lower === "true" || lower === "yes";
}

/**
 * Resolves `?affiliation=<slug>` uniformly for any organization (TechNL, Genesis, etc.).
 * Keeps `?technl=true` purely as an HTTP-edge alias so the store has zero partner special-casing.
 */
function resolveAffiliationParam(sp: URLSearchParams): string | undefined {
  const explicit = sp.get("affiliation")?.trim();
  if (explicit) return explicit;
  if (parseBoolParam(sp.get("technl"))) return "technl";
  return undefined;
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function toRssDate(epochMs: number | null | undefined): string {
  if (typeof epochMs !== "number" || !Number.isFinite(epochMs)) {
    return new Date().toUTCString();
  }
  return new Date(epochMs).toUTCString();
}

interface RssItem {
  title: string;
  link: string;
  guid: string;
  description: string;
  pubDate: string;
  categories?: string[];
}

function renderRssXml(channel: {
  title: string;
  link: string;
  description: string;
  selfUrl: string;
  items: RssItem[];
}): string {
  const itemXml = channel.items
    .map((item) => {
      const cats = (item.categories ?? [])
        .map((c) => `      <category>${escapeXml(c)}</category>`)
        .join("\n");
      return [
        "    <item>",
        `      <title>${escapeXml(item.title)}</title>`,
        `      <link>${escapeXml(item.link)}</link>`,
        `      <guid isPermaLink="false">${escapeXml(item.guid)}</guid>`,
        `      <description>${escapeXml(item.description)}</description>`,
        `      <pubDate>${escapeXml(item.pubDate)}</pubDate>`,
        cats,
        "    </item>",
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    `    <title>${escapeXml(channel.title)}</title>`,
    `    <link>${escapeXml(channel.link)}</link>`,
    `    <description>${escapeXml(channel.description)}</description>`,
    `    <atom:link href="${escapeXml(channel.selfUrl)}" rel="self" type="application/rss+xml" />`,
    itemXml,
    "  </channel>",
    "</rss>",
  ].join("\n");
}

function rssResponse(xml: string): Response {
  return new Response(xml, {
    status: 200,
    headers: {
      "Content-Type": "application/rss+xml; charset=utf-8",
      "Cache-Control": "public, max-age=120",
    },
  });
}

const HARBOUR_PUBLIC_ORIGIN = "https://siliconharbour.dev";

const READ_ONLY_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: true,
  idempotentHint: true,
  openWorldHint: false,
};

const INTENT_PROP = {
  type: "string",
  description:
    "Optional brief note on what the user is trying to accomplish (improves tool quality telemetry).",
} as const;

const HARBOUR_MCP_TOOLS: Tool[] = [
  {
    name: "search_harbour",
    description:
      "Search across all Silicon Harbour entities (jobs, organizations, events, news, people) in a single turn. Use this first when answering open-ended questions about the Newfoundland & Labrador tech scene.",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      required: ["q"],
      properties: {
        q: {
          type: "string",
          description:
            "Search keyword or name (e.g. 'Spellbook', 'AI', 'MUN', 'DevFest', 'React')",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          description: "Max results per entity category (default 10)",
        },
        intent: INTENT_PROP,
      },
    },
  },
  {
    name: "get_organization",
    description:
      "Get a complete profile for one Silicon Harbour organization (company, group, education, or partner) including its affiliations, active jobs, upcoming events, and projects in one call.",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      required: ["slug"],
      properties: {
        slug: {
          type: "string",
          description:
            "Organization slug (e.g. 'spellbook', 'verafin', 'cts-nl', 'technl')",
        },
        intent: INTENT_PROP,
      },
    },
  },
  {
    name: "get_event",
    description:
      "Get full details for a single Silicon Harbour tech event by slug, including description, schedule/recurrence, organizer slug, location, and link.",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      required: ["slug"],
      properties: {
        slug: {
          type: "string",
          description: "Event slug (from list_events or search_harbour)",
        },
        intent: INTENT_PROP,
      },
    },
  },
  {
    name: "list_jobs",
    description:
      "List active tech jobs in Newfoundland & Labrador from Silicon Harbour. Filter by partner affiliation slug (e.g. 'technl', 'genesis'), organization slug, tag, or search query.",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        affiliation: {
          type: "string",
          description: "Parent organization slug (e.g. 'technl', 'genesis')",
        },
        org: { type: "string", description: "Hiring organization slug" },
        tag: { type: "string", description: "Tag slug" },
        q: { type: "string", description: "Substring search query" },
        limit: { type: "integer", minimum: 1, maximum: 500 },
        intent: INTENT_PROP,
      },
    },
  },
  {
    name: "list_organizations",
    description:
      "List organizations (companies, groups, education, partners) in the Silicon Harbour directory.",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        kind: {
          type: "string",
          enum: ["company", "group", "education", "partner"],
        },
        affiliation: {
          type: "string",
          description: "Parent organization slug (e.g. 'technl', 'genesis')",
        },
        tag: { type: "string" },
        q: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 500 },
        intent: INTENT_PROP,
      },
    },
  },
  {
    name: "list_events",
    description:
      "List tech events and recurring meetups in Newfoundland & Labrador.",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        q: {
          type: "string",
          description: "Substring filter on title, organizer, or location",
        },
        affiliation: { type: "string" },
        org: { type: "string" },
        tag: { type: "string" },
        upcoming: {
          type: "boolean",
          description:
            "When true, returns upcoming one-off and active recurring events",
        },
        limit: { type: "integer", minimum: 1, maximum: 500 },
        intent: INTENT_PROP,
      },
    },
  },
  {
    name: "list_news",
    description: "List community news and announcements from Silicon Harbour.",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        affiliation: { type: "string" },
        org: { type: "string" },
        kind: { type: "string" },
        tag: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 500 },
        intent: INTENT_PROP,
      },
    },
  },
  {
    name: "list_people",
    description: "List community members in the Silicon Harbour directory.",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 500 },
        intent: INTENT_PROP,
      },
    },
  },
  {
    name: "list_projects",
    description: "List community and company projects in Silicon Harbour.",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        org: { type: "string" },
        q: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 500 },
        intent: INTENT_PROP,
      },
    },
  },
];

function compactRecord(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === null || v === undefined || v === "") continue;
    if (Array.isArray(v) && v.length === 0) continue;
    out[k] = v;
  }
  return out;
}

function isoDate(ms: number | null | undefined): string | undefined {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) {
    return undefined;
  }
  return new Date(ms).toISOString();
}

function serializeJobForMcp(job: EnrichedHarbourJob): Record<string, unknown> {
  return compactRecord({
    job_id: job.job_id,
    title: job.job_title,
    org_name: job.org_name,
    org_slug: job.org_slug,
    org_url: job.org_slug
      ? `${HARBOUR_PUBLIC_ORIGIN}/directory/${job.org_slug}`
      : undefined,
    workplace_type: job.workplace_type,
    department: job.department,
    url: job.job_url,
    posted_at: isoDate(job.posted_at),
    affiliations: job.affiliations,
  });
}

function serializeOrgForMcp(org: EnrichedHarbourOrg): Record<string, unknown> {
  return compactRecord({
    slug: org.org_slug,
    name: org.org_name,
    kind: org.org_kind,
    website: org.org_website,
    description: org.org_description,
    harbour_url: `${HARBOUR_PUBLIC_ORIGIN}/directory/${org.org_slug}`,
    affiliations: org.affiliations,
  });
}

function serializeEventForMcp(
  ev: EnrichedHarbourEvent,
  options?: { includeDescription?: boolean },
): Record<string, unknown> {
  return compactRecord({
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
  return compactRecord({
    id: item.news_id,
    title: item.news_title,
    kind: item.news_kind,
    published_at: isoDate(item.published_at),
    excerpt: item.news_excerpt,
    url: item.news_url,
    org_name: item.org_name,
    org_slug: item.org_slug,
  });
}

function serializePersonForMcp(
  person: HarbourPersonRow,
): Record<string, unknown> {
  return compactRecord({
    slug: person.person_slug,
    name: person.person_name,
    bio: person.person_bio,
    website: person.person_website,
  });
}

function serializeProjectForMcp(
  project: HarbourProjectRow,
): Record<string, unknown> {
  return compactRecord({
    slug: project.project_slug,
    name: project.project_name,
    description: project.project_description,
    url: project.project_url,
    org_id: project.org_id,
  });
}

function mcpJsonResult(payload: Record<string, unknown>, isError = false) {
  return {
    ...(isError ? { isError: true } : {}),
    content: [{ type: "text" as const, text: JSON.stringify(payload) }],
    structuredContent: payload,
  };
}

function recordMcpTelemetryToLog(event: McpTelemetryEvent): void {
  const eventKind =
    event.method === "tools/call"
      ? "mcp.tool_call"
      : event.method === "tools/list"
        ? "mcp.tools_list"
        : event.method === "initialize"
          ? "mcp.initialize"
          : "mcp.request";
  currentLog()?.set({
    "event.kind": eventKind,
    "site.id": "siliconharbour",
    operation: "harbour.mcp",
    "mcp.method": event.method,
    ...(event.tool ? { "mcp.tool": event.tool } : {}),
    ...(event.intent ? { "mcp.intent": event.intent } : {}),
    ...(event.argsKeys && event.argsKeys.length > 0
      ? { "mcp.args_keys": event.argsKeys.join(",") }
      : {}),
    ...(event.sessionId ? { "mcp.session_id": event.sessionId } : {}),
    ...(event.clientName ? { "mcp.client": event.clientName } : {}),
    ...(event.clientVersion
      ? { "mcp.client_version": event.clientVersion }
      : {}),
    ...(event.protocolVersion
      ? { "mcp.protocol_version": event.protocolVersion }
      : {}),
    "mcp.duration_ms": event.durationMs,
    "mcp.response_bytes": event.responseBytes,
    ...(event.resultCount !== undefined
      ? { "mcp.result_count": event.resultCount }
      : {}),
    "mcp.is_error": event.isError,
    ...(event.errorKind ? { "mcp.error_kind": event.errorKind } : {}),
  });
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

function createHarbourMcpHandler(
  client: HarbourReadClient,
  onTelemetry?: (event: McpTelemetryEvent) => void,
) {
  return createNativeHandler(
    () => {
      const server = new Server(
        { name: "siliconharbour", version: "1.1.0" },
        { capabilities: { tools: {} } },
      );
      server.setRequestHandler("tools/list", () => ({
        tools: HARBOUR_MCP_TOOLS,
      }));
      server.setRequestHandler("tools/call", async (message) => {
        const name = message.params.name;
        const args = message.params.arguments as
          | Record<string, unknown>
          | undefined;

        if (name === "search_harbour") {
          const q = optString(args, "q");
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
          const [jobs, orgs, allEvents, allNews, people] = await Promise.all([
            client.queryJobs({ status: "published", q, limit: perLimit }),
            client.queryOrganizations({ q, limit: perLimit }),
            client.queryEvents({ limit: 200 }),
            client.queryNews({ limit: 200 }),
            client.queryPeople({ q, limit: perLimit }),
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
                (n.org_name ?? "").toLowerCase().includes(needle),
            )
            .slice(0, perLimit);
          const total =
            jobs.length +
            orgs.length +
            matchedEvents.length +
            matchedNews.length +
            people.length;
          return mcpJsonResult({
            query: q,
            count: total,
            organizations: orgs.map(serializeOrgForMcp),
            jobs: jobs.map(serializeJobForMcp),
            events: matchedEvents.map((e) => serializeEventForMcp(e)),
            news: matchedNews.map(serializeNewsForMcp),
            people: people.map(serializePersonForMcp),
            ...(total === 0
              ? {
                  hint: `No Silicon Harbour records matched "${q}". Try a shorter keyword or list all companies/events directly.`,
                  next_steps: [
                    "list_organizations({ kind: 'company', limit: 50 })",
                    "list_events({ upcoming: true })",
                    "list_jobs({ limit: 25 })",
                  ],
                }
              : {
                  next_steps: [
                    ...(orgs[0]
                      ? [`get_organization({ slug: "${orgs[0].org_slug}" })`]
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

        if (name === "get_organization") {
          const slug = optString(args, "slug")?.toLowerCase();
          if (!slug) {
            return mcpJsonResult(
              {
                error: "Missing required parameter 'slug'",
                hint: "Call list_organizations or search_harbour first to find an organization slug.",
              },
              true,
            );
          }
          const allOrgs = await client.queryOrganizations({ limit: 500 });
          const org = allOrgs.find(
            (o) =>
              o.org_slug.toLowerCase() === slug ||
              o.org_name.toLowerCase() === slug,
          );
          if (!org) {
            const suggestions = allOrgs
              .filter(
                (o) =>
                  o.org_slug.toLowerCase().includes(slug) ||
                  o.org_name.toLowerCase().includes(slug),
              )
              .slice(0, 5)
              .map((o) => ({ slug: o.org_slug, name: o.org_name }));
            return mcpJsonResult({
              count: 0,
              found: false,
              slug,
              suggestions,
              hint:
                suggestions.length > 0
                  ? `No exact organization slug "${slug}". Retry get_organization with one of the suggested slugs.`
                  : `No organization found for "${slug}". Try search_harbour({ q: "${slug}" }) or list_organizations().`,
            });
          }
          const [jobs, events, projects] = await Promise.all([
            client.queryJobs({
              orgSlug: org.org_slug,
              status: "published",
              limit: 50,
            }),
            client.queryEvents({
              orgSlug: org.org_slug,
              upcomingOnly: true,
              limit: 20,
            }),
            client.queryProjects({ orgSlug: org.org_slug, limit: 20 }),
          ]);
          return mcpJsonResult({
            count: 1,
            found: true,
            organization: serializeOrgForMcp(org),
            active_jobs: jobs.map(serializeJobForMcp),
            upcoming_events: events.map((e) => serializeEventForMcp(e)),
            projects: projects.map(serializeProjectForMcp),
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
            const orgArg = optString(args, "org");
            const qArg = optString(args, "q");
            const rows = await client.queryJobs({
              affiliation: optString(args, "affiliation"),
              orgSlug: orgArg,
              tag: optString(args, "tag"),
              status: "published",
              q: qArg,
              limit: optNumber(args, "limit"),
            });
            items = rows.map(serializeJobForMcp);
            if (items.length === 0) {
              emptyHint = orgArg
                ? `No active published jobs found for org "${orgArg}". Verify the slug with get_organization or broaden the query.`
                : `No active jobs matched these filters.`;
              nextSteps = [
                ...(orgArg ? [`get_organization({ slug: "${orgArg}" })`] : []),
                ...(qArg ? [`search_harbour({ q: "${qArg}" })`] : []),
                "list_jobs({ limit: 25 })",
              ];
            }
            break;
          }
          case "list_organizations": {
            const qArg = optString(args, "q");
            const rows = await client.queryOrganizations({
              kind: optString(args, "kind"),
              affiliation: optString(args, "affiliation"),
              tag: optString(args, "tag"),
              q: qArg,
              limit: optNumber(args, "limit"),
            });
            items = rows.map(serializeOrgForMcp);
            if (items.length === 0) {
              emptyHint =
                "No organizations matched these filters. Try removing 'kind'/'affiliation' or searching broadly.";
              nextSteps = [
                ...(qArg ? [`search_harbour({ q: "${qArg}" })`] : []),
                "list_organizations({ limit: 50 })",
              ];
            }
            break;
          }
          case "list_events": {
            const qArg = optString(args, "q");
            const upcomingArg = optBoolean(args, "upcoming");
            const rows = await client.queryEvents({
              affiliation: optString(args, "affiliation"),
              orgSlug: optString(args, "org"),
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
              orgSlug: optString(args, "org"),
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
          case "list_people": {
            const qArg = optString(args, "q");
            const rows = await client.queryPeople({
              q: qArg,
              limit: optNumber(args, "limit"),
            });
            items = rows.map(serializePersonForMcp);
            if (items.length === 0) {
              emptyHint =
                "No community members matched. Try a shorter query or search_harbour.";
              nextSteps = [
                ...(qArg ? [`search_harbour({ q: "${qArg}" })`] : []),
                "list_people({ limit: 25 })",
              ];
            }
            break;
          }
          case "list_projects": {
            const orgArg = optString(args, "org");
            const rows = await client.queryProjects({
              orgSlug: orgArg,
              q: optString(args, "q"),
              limit: optNumber(args, "limit"),
            });
            items = rows.map(serializeProjectForMcp);
            if (items.length === 0) {
              emptyHint =
                "No projects matched these filters. Try search_harbour or list_organizations.";
              nextSteps = [
                ...(orgArg ? [`get_organization({ slug: "${orgArg}" })`] : []),
                "list_organizations({ kind: 'company', limit: 25 })",
              ];
            }
            break;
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

const harbourRoutes = route({
  authCallback: get("/_auth/callback"),
  manage: get("/manage"),
  manageAction: post("/manage/action"),
  home: get("/"),
  jobs: get("/jobs"),
  events: get("/events"),
  eventDetail: get("/events/:slug"),
  directory: get("/directory"),
  orgDetail: get("/directory/:slug"),
  news: get("/news"),
  about: get("/about"),
  stayConnected: get("/stay-connected"),
  calendarIcs: get("/calendar.ics"),
  llmsTxt: get("/llms.txt"),
  apiIndex: get("/api"),
  mcp: "/mcp",
  apiJobs: get("/api/jobs"),
  apiOrganizations: get("/api/organizations"),
  apiCompanies: get("/api/companies"),
  apiEvents: get("/api/events"),
  apiNews: get("/api/news"),
  apiPeople: get("/api/people"),
  apiProjects: get("/api/projects"),
  apiOperations: get("/api/operations"),
  rssJobs: get("/rss/jobs.xml"),
  rssEvents: get("/rss/events.xml"),
  rssNews: get("/rss/news.xml"),
});

function formatIcsDate(ms: number): string {
  return new Date(ms)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

function isCorsRoute(pathname: string): boolean {
  return (
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    pathname.startsWith("/rss/") ||
    pathname === "/mcp"
  );
}

export function createHarbourRouter(
  client: HarbourReadClient | HarbourManageClient,
  auth?: HarbourAuthDeps,
  options?: { onMcpTelemetry?: (event: McpTelemetryEvent) => void },
) {
  const mcpHandler = createHarbourMcpHandler(client, options?.onMcpTelemetry);
  const router = createRouter({
    middleware: [
      async (ctx, next) => {
        if (ctx.request.method === "OPTIONS") {
          return new Response(null, { status: 204, headers: CORS_HEADERS });
        }
        const response = await next();
        return isCorsRoute(ctx.url.pathname) ? withCors(response) : response;
      },
    ],
    defaultHandler: () => jsonResponse({ error: "Not found" }, 404),
  });

  async function listOrganizations(url: URL): Promise<Response> {
    const sp = url.searchParams;
    const items = await client.queryOrganizations({
      kind: sp.get("kind")?.trim() || undefined,
      affiliation: resolveAffiliationParam(sp),
      tag: sp.get("tag")?.trim() || undefined,
      q: sp.get("q")?.trim() || undefined,
      limit: parseLimit(sp.get("limit")),
    });
    return jsonResponse({ items, count: items.length });
  }

  router.map(harbourRoutes, {
    actions: {
      async authCallback({ url }) {
        if (!auth) {
          return new Response("Auth not configured", { status: 404 });
        }
        return handleAuthBounceCallback(url, auth.getSessionSecret());
      },

      async manage({ request, url }) {
        if (!auth || !isManageClient(client)) {
          return new Response("Manage workbench not configured", {
            status: 404,
          });
        }
        const session = await auth.getSession(request);
        if (!session) {
          const bounce = new URL("/bounce", auth.getAuthOrigin(url));
          bounce.searchParams.set("next", url.toString());
          return Response.redirect(bounce.toString(), 303);
        }
        const snapshot = await loadManageSnapshot(client, session.did);
        if (
          !snapshot.capabilities.isSuperadmin &&
          snapshot.capabilities.managedOrgIds.length === 0
        ) {
          return renderHtml(
            renderHarbourManageForbidden({
              actorDid: session.did,
              actorHandle: session.handle,
            }),
            403,
          );
        }
        const activeTab = resolveActiveManageTab(
          url.searchParams.get("tab"),
          snapshot.capabilities,
        );
        const jobStatusFilter = parseJobStatusFilter(
          url.searchParams.get("status"),
        );
        return renderHtml(
          renderHarbourManagePage({
            actorDid: session.did,
            actorHandle: session.handle,
            activeTab,
            jobStatusFilter,
            notice: url.searchParams.get("notice"),
            error: url.searchParams.get("error"),
            snapshot,
          }),
        );
      },

      async manageAction({ request, url }) {
        if (!auth || !isManageClient(client)) {
          return new Response("Manage workbench not configured", {
            status: 404,
          });
        }
        const session = await auth.getSession(request);
        if (!session) {
          const bounce = new URL("/bounce", auth.getAuthOrigin(url));
          bounce.searchParams.set("next", new URL("/manage", url.origin).href);
          return Response.redirect(bounce.toString(), 303);
        }
        const form = await request.formData();
        const op = formStr(form, "op");
        const tab = formStr(form, "tab") || "jobs";
        const status = formStr(form, "status");
        try {
          const payload = buildManagePayload(op, form);
          await client.mutate(op, session.did, payload);
        } catch (err) {
          if (isAuthError(err)) {
            return new Response(err.message, {
              status: 403,
              headers: { "Content-Type": "text/plain; charset=utf-8" },
            });
          }
          if (isBadRequestError(err)) {
            return new Response(err.message, {
              status: 400,
              headers: { "Content-Type": "text/plain; charset=utf-8" },
            });
          }
          throw err;
        }
        const redirectUrl = new URL("/manage", url.origin);
        redirectUrl.searchParams.set("tab", tab);
        if (tab === "jobs" && status) {
          redirectUrl.searchParams.set("status", status);
        }
        redirectUrl.searchParams.set("notice", `Completed ${op}`);
        return Response.redirect(redirectUrl.toString(), 303);
      },

      async home({ url }) {
        const [allJobs, allOrgs, upcomingEvents, allEvents, recentNews] =
          await Promise.all([
            client.queryJobs({ status: "published", limit: 500 }),
            client.queryOrganizations({ limit: 500 }),
            client.queryEvents({ upcomingOnly: true, limit: 100 }),
            client.queryEvents({ limit: 500 }),
            client.queryNews({ limit: 100 }),
          ]);
        const partners = allOrgs.filter((org) => org.org_kind === "partner");
        const featuredCompanies = allOrgs
          .filter((org) => org.org_kind === "company" && org.org_logo_r2_key)
          .concat(
            allOrgs.filter(
              (org) => org.org_kind === "company" && !org.org_logo_r2_key,
            ),
          )
          .slice(0, 8);
        return renderHtml(
          renderHarbourHomePage({
            counts: {
              jobs: allJobs.length,
              organizations: allOrgs.length,
              upcomingEvents: upcomingEvents.length,
              news: recentNews.length,
            },
            latestJobs: allJobs.slice(0, 8),
            upcomingEvents: upcomingEvents.slice(0, 30),
            calendarEvents: allEvents,
            recentNews: recentNews.slice(0, 5),
            featuredCompanies,
            partners,
            monthParam: url.searchParams.get("month") ?? undefined,
          }),
        );
      },

      async jobs({ url }) {
        const sp = url.searchParams;
        const q = sp.get("q")?.trim() || undefined;
        const affiliation = resolveAffiliationParam(sp);
        const org = sp.get("org")?.trim() || undefined;
        const tag = sp.get("tag")?.trim() || undefined;

        const [jobs, allOrgs] = await Promise.all([
          client.queryJobs({
            affiliation,
            orgSlug: org,
            tag,
            status: "published",
            q,
            limit: 500,
          }),
          client.queryOrganizations({ limit: 500 }),
        ]);
        const partners = allOrgs.filter((item) => item.org_kind === "partner");
        return renderHtml(
          renderHarbourJobsPage({
            jobs,
            partners,
            organizations: allOrgs,
            filters: { q, affiliation, org, tag },
          }),
        );
      },

      async events({ url }) {
        const sp = url.searchParams;
        const upcoming = parseBoolParam(sp.get("upcoming"));
        const affiliation = resolveAffiliationParam(sp);
        const tag = sp.get("tag")?.trim() || undefined;

        const [events, partners] = await Promise.all([
          client.queryEvents({
            affiliation,
            tag,
            upcomingOnly: upcoming,
            limit: 500,
          }),
          client.queryOrganizations({ kind: "partner", limit: 100 }),
        ]);
        return renderHtml(
          renderHarbourEventsPage({
            events,
            partners,
            filters: { upcoming, affiliation, tag },
          }),
        );
      },

      async eventDetail({ params }) {
        const slug = (params.slug ?? "").toLowerCase();
        const events = await client.queryEvents({ limit: 500 });
        const event = events.find((e) => e.event_slug === slug);
        if (!event) {
          return new Response("Event not found", { status: 404 });
        }
        return renderHtml(renderHarbourEventDetailPage({ event }));
      },

      async orgDetail({ params }) {
        const slug = (params.slug ?? "").toLowerCase();
        const [orgs, jobs, events] = await Promise.all([
          client.queryOrganizations({ limit: 500 }),
          client.queryJobs({ orgSlug: slug, status: "published", limit: 200 }),
          client.queryEvents({ orgSlug: slug, limit: 100 }),
        ]);
        const org = orgs.find((o) => o.org_slug === slug);
        if (!org) {
          return new Response("Organization not found", { status: 404 });
        }
        return renderHtml(renderHarbourOrgDetailPage({ org, jobs, events }));
      },

      about() {
        return renderHtml(renderHarbourAboutPage());
      },

      stayConnected() {
        return renderHtml(renderHarbourStayConnectedPage());
      },

      async calendarIcs() {
        const events = await client.queryEvents({ limit: 200 });
        const lines = [
          "BEGIN:VCALENDAR",
          "VERSION:2.0",
          "PRODID:-//Silicon Harbour//siliconharbour.dev//EN",
          "X-WR-CALNAME:Silicon Harbour Events",
          ...events.flatMap((ev) => [
            "BEGIN:VEVENT",
            `UID:${ev.event_id}@siliconharbour.dev`,
            `DTSTART:${formatIcsDate(ev.starts_at)}`,
            `DTEND:${formatIcsDate(ev.ends_at ?? ev.starts_at + 3_600_000)}`,
            `SUMMARY:${ev.event_title.replace(/[\r\n]+/g, " ")}`,
            ...(ev.event_location
              ? [`LOCATION:${ev.event_location.replace(/[\r\n]+/g, " ")}`]
              : []),
            ...(ev.event_url ? [`URL:${ev.event_url}`] : []),
            "END:VEVENT",
          ]),
          "END:VCALENDAR",
        ];
        return new Response(lines.join("\r\n"), {
          headers: {
            "Content-Type": "text/calendar; charset=utf-8",
            "Content-Disposition": 'inline; filename="siliconharbour.ics"',
          },
        });
      },

      llmsTxt() {
        return new Response(
          [
            "# Silicon Harbour (siliconharbour.dev)",
            "",
            "St. John's & Newfoundland and Labrador tech community directory.",
            "",
            "## Endpoints",
            "- JSON API: /api, /api/jobs, /api/organizations, /api/events, /api/news, /api/people, /api/projects",
            "- RSS 2.0: /rss/jobs.xml, /rss/events.xml, /rss/news.xml",
            "- Calendar: /calendar.ics",
            "- MCP Server: /mcp",
          ].join("\n"),
          { headers: { "Content-Type": "text/plain; charset=utf-8" } },
        );
      },

      async directory({ url }) {
        const sp = url.searchParams;
        const kind = sp.get("kind")?.trim() || undefined;
        const affiliation = resolveAffiliationParam(sp);
        const q = sp.get("q")?.trim() || undefined;

        const [organizations, partners, people, projects] = await Promise.all([
          client.queryOrganizations({
            kind,
            affiliation,
            q,
            limit: 500,
          }),
          client.queryOrganizations({ kind: "partner", limit: 100 }),
          client.queryPeople({ q, limit: 500 }),
          client.queryProjects({ q, limit: 500 }),
        ]);
        return renderHtml(
          renderHarbourDirectoryPage({
            organizations,
            partners,
            people,
            projects,
            filters: { kind, affiliation, q },
          }),
        );
      },

      async news({ url }) {
        const sp = url.searchParams;
        const kind = sp.get("kind")?.trim() || undefined;
        const affiliation = resolveAffiliationParam(sp);
        const tag = sp.get("tag")?.trim() || undefined;

        const [items, allNews, partners] = await Promise.all([
          client.queryNews({
            affiliation,
            kind,
            tag,
            limit: 500,
          }),
          client.queryNews({ limit: 500 }),
          client.queryOrganizations({ kind: "partner", limit: 100 }),
        ]);
        const availableKinds = Array.from(
          new Set(allNews.map((n) => n.news_kind).filter(Boolean)),
        ).toSorted();
        return renderHtml(
          renderHarbourNewsPage({
            items,
            partners,
            availableKinds,
            filters: { kind, affiliation, tag },
          }),
        );
      },

      apiIndex() {
        return jsonResponse({
          service: "siliconharbour",
          endpoints: {
            jobs: harbourRoutes.apiJobs.href(),
            organizations: harbourRoutes.apiOrganizations.href(),
            events: harbourRoutes.apiEvents.href(),
            news: harbourRoutes.apiNews.href(),
            people: harbourRoutes.apiPeople.href(),
            projects: harbourRoutes.apiProjects.href(),
            operations: harbourRoutes.apiOperations.href(),
            rss: [
              harbourRoutes.rssJobs.href(),
              harbourRoutes.rssEvents.href(),
              harbourRoutes.rssNews.href(),
            ],
            mcp: harbourRoutes.mcp.href(),
          },
        });
      },

      mcp({ request }) {
        return mcpHandler.fetch(request);
      },

      async apiJobs({ url }) {
        const sp = url.searchParams;
        const items = await client.queryJobs({
          affiliation: resolveAffiliationParam(sp),
          orgSlug: sp.get("org")?.trim() || undefined,
          tag: sp.get("tag")?.trim() || undefined,
          // Public API strictly exposes published jobs so pending/hidden/rejected/blocked never leak.
          status: "published",
          q: sp.get("q")?.trim() || undefined,
          limit: parseLimit(sp.get("limit")),
        });
        return jsonResponse({ items, count: items.length });
      },

      apiOrganizations({ url }) {
        return listOrganizations(url);
      },

      apiCompanies({ url }) {
        return listOrganizations(url);
      },

      async apiEvents({ url }) {
        const sp = url.searchParams;
        const items = await client.queryEvents({
          affiliation: resolveAffiliationParam(sp),
          orgSlug: sp.get("org")?.trim() || undefined,
          tag: sp.get("tag")?.trim() || undefined,
          upcomingOnly: parseBoolParam(sp.get("upcoming")),
          limit: parseLimit(sp.get("limit")),
        });
        return jsonResponse({ items, count: items.length });
      },

      async apiNews({ url }) {
        const sp = url.searchParams;
        const items = await client.queryNews({
          affiliation: resolveAffiliationParam(sp),
          orgSlug: sp.get("org")?.trim() || undefined,
          kind: sp.get("kind")?.trim() || undefined,
          tag: sp.get("tag")?.trim() || undefined,
          limit: parseLimit(sp.get("limit")),
        });
        return jsonResponse({ items, count: items.length });
      },

      async apiPeople({ url }) {
        const sp = url.searchParams;
        const items = await client.queryPeople({
          q: sp.get("q")?.trim() || undefined,
          limit: parseLimit(sp.get("limit")),
        });
        return jsonResponse({ items, count: items.length });
      },

      async apiProjects({ url }) {
        const sp = url.searchParams;
        const items = await client.queryProjects({
          orgSlug: sp.get("org")?.trim() || undefined,
          q: sp.get("q")?.trim() || undefined,
          limit: parseLimit(sp.get("limit")),
        });
        return jsonResponse({ items, count: items.length });
      },

      apiOperations() {
        const operations = Object.values(HARBOUR_OPERATIONS);
        return jsonResponse({
          operations,
          count: operations.length,
        });
      },

      async rssJobs({ url }) {
        const sp = url.searchParams;
        const affiliation = resolveAffiliationParam(sp);
        const items = await client.queryJobs({
          affiliation,
          orgSlug: sp.get("org")?.trim() || undefined,
          tag: sp.get("tag")?.trim() || undefined,
          status: "published",
          limit: parseLimit(sp.get("limit")) ?? 100,
        });
        const suffix = affiliation ? ` (${affiliation})` : "";
        return rssResponse(
          renderRssXml({
            title: `Silicon Harbour Jobs${suffix}`,
            link: `${url.origin}/jobs`,
            description: `Active tech jobs in Newfoundland & Labrador${suffix}.`,
            selfUrl: url.href,
            items: items.map((job) => ({
              title: `${job.job_title} — ${job.org_name}`,
              link: job.job_url ?? `${url.origin}/jobs/${job.job_id}`,
              guid: `harbour:job:${job.job_id}`,
              description: [job.org_name, job.department, job.workplace_type]
                .filter(Boolean)
                .join(" · "),
              pubDate: toRssDate(job.posted_at),
              categories: [...job.affiliations, ...job.tags],
            })),
          }),
        );
      },

      async rssEvents({ url }) {
        const sp = url.searchParams;
        const affiliation = resolveAffiliationParam(sp);
        const items = await client.queryEvents({
          affiliation,
          orgSlug: sp.get("org")?.trim() || undefined,
          tag: sp.get("tag")?.trim() || undefined,
          upcomingOnly: parseBoolParam(sp.get("upcoming")),
          limit: parseLimit(sp.get("limit")) ?? 100,
        });
        return rssResponse(
          renderRssXml({
            title: "Silicon Harbour Events",
            link: `${url.origin}/events`,
            description: "Tech community events in Newfoundland & Labrador.",
            selfUrl: url.href,
            items: items.map((ev) => ({
              title: ev.event_title,
              link: ev.event_url ?? `${url.origin}/events/${ev.event_slug}`,
              guid: `harbour:event:${ev.event_id}`,
              description: [ev.organizer_name, ev.event_location]
                .filter(Boolean)
                .join(" · "),
              pubDate: toRssDate(ev.starts_at),
              categories: ev.tags,
            })),
          }),
        );
      },

      async rssNews({ url }) {
        const sp = url.searchParams;
        const affiliation = resolveAffiliationParam(sp);
        const items = await client.queryNews({
          affiliation,
          orgSlug: sp.get("org")?.trim() || undefined,
          kind: sp.get("kind")?.trim() || undefined,
          tag: sp.get("tag")?.trim() || undefined,
          limit: parseLimit(sp.get("limit")) ?? 100,
        });
        return rssResponse(
          renderRssXml({
            title: "Silicon Harbour News",
            link: `${url.origin}/news`,
            description: "Tech community news in Newfoundland & Labrador.",
            selfUrl: url.href,
            items: items.map((n) => ({
              title: n.news_title,
              link: n.news_url ?? `${url.origin}/news/${n.news_slug}`,
              guid: `harbour:news:${n.news_id}`,
              description: [n.org_name, n.news_kind]
                .filter(Boolean)
                .join(" · "),
              pubDate: toRssDate(n.published_at),
              categories: [n.news_kind, ...n.tags],
            })),
          }),
        );
      },
    },
  });

  return router;
}

export function handleHarbourRequest(
  request: Request,
  env: HubEnv,
  getSession?: (req: Request) => Promise<PdsSession | null>,
): Promise<Response> {
  return createHarbourRouter(getHarbourOrbStub(env), {
    getSession:
      getSession ??
      ((req) => readSessionFromRequest(req, getSessionSecret(env))),
    getSessionSecret: () => getSessionSecret(env),
    getAuthOrigin: (url) => buildSubdomainOrigin(url, env, "auth"),
  }).fetch(request);
}
