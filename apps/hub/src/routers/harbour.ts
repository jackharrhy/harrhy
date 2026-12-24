import { createCookie } from "remix/cookie";
import { createRouter } from "remix/router";
import { get, post, route } from "remix/routes";
import { createCookieSessionStorage } from "remix/session-storage/cookie";
import {
  handleAuthBounceCallback,
  readSessionFromRequest,
  type PdsSession,
} from "@harrhy/atproto";
import { currentLog } from "@harrhy/logger";
import { OrbAuthError, z } from "@harrhy/orbit";
import { normalizeHarbourEntityKind } from "@harrhy/orbit/rebac";
import {
  CORS_HEADERS,
  jsonResponse,
  redirectToAuthBounce,
  renderRssXml,
  rssResponse,
  toRssDate,
  withCors,
} from "@harrhy/orbit/http";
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
import type { AnalyticsSummaryData } from "@harrhy/ui/analytics";
import {
  buildSubdomainOrigin,
  getHarbourOrbStub,
  getSessionSecret,
  type HubEnv,
} from "../env.ts";
import {
  parseTechEvidence,
  type HarbourTechEvidence,
} from "../lib/harbour-tech-icons.ts";
import { fetchSiteAnalyticsFromTelemetry } from "../telemetry-enrichment.ts";
import { sanitizeAssetPath } from "../site-adapter.ts";
import type { HarbourJobState } from "../orbs/harbour-job.machine.gen.ts";
import { HARBOUR_OPERATIONS } from "../orbs/harbour-ops.gen.ts";
import {
  HARBOUR_CAPABILITIES,
  HARBOUR_ENTITY_KINDS,
  type EnrichedHarbourEntity,
  type EnrichedHarbourEvent,
  type EnrichedHarbourJob,
  type EnrichedHarbourNews,
  type HarbourActorCapabilities,
  type HarbourAuditRow,
  type HarbourEntityQuery,
  type HarbourEntityRelationRow,
  type HarbourEventQuery,
  type HarbourImportSourceRow,
  type HarbourJobQuery,
  type HarbourJobRow,
  type HarbourManageSnapshot,
  type HarbourNewsQuery,
  type HarbourPublicJobSubmission,
} from "../orbs/harbour-store.ts";
import {
  formatAccountLabel,
  renderHarbourManageForbidden,
  renderHarbourManagePage,
  resolveActiveManageTab,
  resolveActivePortalTab,
} from "../views/harbour-manage.tsx";
import {
  DIRECTORY_CATEGORIES,
  DIRECTORY_CATEGORY_TO_KIND,
  entityDetailHref,
  eventOccursOnDateKey,
  findPeopleReferencingEntity,
  isEventPast,
  isEventUpcoming,
  renderHarbourAboutPage,
  renderHarbourApiPage,
  renderHarbourDirectoryPage,
  renderHarbourEntityDetailPage,
  renderHarbourEventDetailPage,
  renderHarbourEventsPage,
  renderHarbourHomePage,
  renderHarbourJobDetailPage,
  renderHarbourJobsPage,
  renderHarbourJobSubmitPage,
  renderHarbourNewsDetailPage,
  renderHarbourNewsPage,
  renderHarbourSitemapPage,
  renderHarbourStayConnectedPage,
  type HarbourEventsFilterMode,
} from "../views/harbour.tsx";
import { renderHtml } from "../views/html.ts";

export interface HarbourReadClient {
  queryEntities(
    filters?: HarbourEntityQuery,
  ): Promise<EnrichedHarbourEntity[]> | EnrichedHarbourEntity[];
  queryEntityRelations?():
    Promise<HarbourEntityRelationRow[]> | HarbourEntityRelationRow[];
  queryJobs(
    filters?: HarbourJobQuery,
  ): Promise<EnrichedHarbourJob[]> | EnrichedHarbourJob[];
  queryEvents(
    filters?: HarbourEventQuery,
  ): Promise<EnrichedHarbourEvent[]> | EnrichedHarbourEvent[];
  queryNews(
    filters?: HarbourNewsQuery,
  ): Promise<EnrichedHarbourNews[]> | EnrichedHarbourNews[];
  submitPublicJob?(
    input: HarbourPublicJobSubmission,
  ):
    | Promise<{ job: HarbourJobRow; entityCreated: boolean }>
    | { job: HarbourJobRow; entityCreated: boolean };
}

export interface HarbourManageClient extends HarbourReadClient {
  getActorCapabilities(
    actorDid: string,
  ): Promise<HarbourActorCapabilities> | HarbourActorCapabilities;
  queryImportSources():
    Promise<HarbourImportSourceRow[]> | HarbourImportSourceRow[];
  queryEntityRelations?():
    Promise<HarbourEntityRelationRow[]> | HarbourEntityRelationRow[];
  queryManageSnapshot?(
    actorDid: string,
  ): Promise<HarbourManageSnapshot> | HarbourManageSnapshot;
  queryViewAsAccounts?(actorDid: string):
    | Promise<{
        roleTuples: HarbourManageSnapshot["roleTuples"];
        capabilityTuples: HarbourManageSnapshot["capabilityTuples"];
        entityNames: Record<string, { name: string; slug: string }>;
      }>
    | {
        roleTuples: HarbourManageSnapshot["roleTuples"];
        capabilityTuples: HarbourManageSnapshot["capabilityTuples"];
        entityNames: Record<string, { name: string; slug: string }>;
      };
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

export interface HarbourMediaAsset {
  key: string;
  url: string;
  size: number;
  uploadedAt: number;
  contentType: string;
}

export interface HarbourMediaDeps {
  get(key: string): Promise<{
    body: ReadableStream | ArrayBuffer | Uint8Array;
    contentType: string;
  } | null>;
  put(
    key: string,
    body: ArrayBuffer | Uint8Array,
    contentType: string,
  ): Promise<void>;
  list(): Promise<HarbourMediaAsset[]>;
  delete(key: string): Promise<void>;
}

const HARBOUR_MEDIA_PREFIX = "harbour/";
const ALLOWED_IMAGE_TYPES = new Set([
  "image/webp",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/svg+xml",
]);
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

function extForMime(mime: string): string {
  switch (mime) {
    case "image/webp":
      return "webp";
    case "image/png":
      return "png";
    case "image/jpeg":
      return "jpg";
    case "image/gif":
      return "gif";
    case "image/svg+xml":
      return "svg";
    default:
      return "webp";
  }
}

function normalizeHarbourMediaKey(raw: string): string | null {
  const trimmed = raw.trim().replace(/^\/+/, "");
  const stripped = trimmed.startsWith("media/")
    ? trimmed.slice("media/".length)
    : trimmed;
  const withoutPrefix = stripped.startsWith(HARBOUR_MEDIA_PREFIX)
    ? stripped.slice(HARBOUR_MEDIA_PREFIX.length)
    : stripped;
  const safe = sanitizeAssetPath(withoutPrefix);
  if (!safe || safe.includes("..")) return null;
  return `${HARBOUR_MEDIA_PREFIX}${safe}`;
}

function harbourMediaUrlForKey(key: string): string {
  const rel = key.startsWith(HARBOUR_MEDIA_PREFIX)
    ? key.slice(HARBOUR_MEDIA_PREFIX.length)
    : key;
  return `/media/${rel}`;
}

function collectUsedMediaUrls(snapshot: HarbourManageSnapshot): Set<string> {
  const used = new Set<string>();
  for (const e of snapshot.entities) {
    if (e.entity_logo_r2_key) used.add(e.entity_logo_r2_key);
  }
  for (const ev of snapshot.events) {
    if (ev.cover_r2_key) used.add(ev.cover_r2_key);
    if (ev.icon_r2_key) used.add(ev.icon_r2_key);
  }
  for (const n of snapshot.news) {
    if (n.cover_r2_key) used.add(n.cover_r2_key);
  }
  return used;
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
  "pending",
  "published",
  "hidden",
  "rejected",
  "blocked",
  "archived",
]);

function parseJobStatusFilter(raw: string | null): HarbourJobState {
  const val = raw?.trim().toLowerCase() ?? "pending";
  return VALID_JOB_STATUSES.has(val) ? (val as HarbourJobState) : "pending";
}

function parseMemberFilter(
  raw: string | null,
): "members" | "non-members" | "all" {
  const val = raw?.trim().toLowerCase();
  if (val === "non-members" || val === "all") return val;
  return "members";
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
      const entity_id = formStr(form, "entity_id");
      const job_title = formStr(form, "job_title");
      if (!entity_id || !job_title) {
        throw new InvalidManageInputError(
          "upsertJob requires entity_id and job_title",
        );
      }
      const status = formStr(form, "job_status");
      return {
        job_id: formOptStr(form, "job_id") ?? undefined,
        entity_id,
        job_title,
        job_url: formOptStr(form, "job_url"),
        job_description: formOptStr(form, "job_description"),
        job_location: formOptStr(form, "job_location"),
        apply_instructions: formOptStr(form, "apply_instructions"),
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
    case "upsertEntity": {
      const entity_slug = formStr(form, "entity_slug");
      const entity_name = formStr(form, "entity_name");
      const entity_kind = formStr(form, "entity_kind") || "company";
      if (!entity_slug || !entity_name) {
        throw new InvalidManageInputError(
          "upsertEntity requires entity_slug and entity_name",
        );
      }
      return {
        entity_id: formOptStr(form, "entity_id") ?? undefined,
        entity_slug,
        entity_name,
        entity_kind,
        entity_website: formOptStr(form, "entity_website"),
        entity_description: formOptStr(form, "entity_description"),
        entity_logo_r2_key: formOptStr(form, "entity_logo_r2_key"),
      };
    }
    case "deleteEntity": {
      const entity_id = formStr(form, "entity_id");
      if (!entity_id) {
        throw new InvalidManageInputError("deleteEntity requires entity_id");
      }
      return { entity_id };
    }
    case "setEntityRelation":
    case "removeEntityRelation": {
      const entity_id = formStr(form, "entity_id");
      const related_entity_id = formStr(form, "related_entity_id");
      const relation_kind = formStr(form, "relation_kind") || "member";
      if (!entity_id || !related_entity_id) {
        throw new InvalidManageInputError(
          `${op} requires entity_id and related_entity_id`,
        );
      }
      return { entity_id, related_entity_id, relation_kind };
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
        organizer_entity_id: formOptStr(form, "organizer_entity_id"),
        event_title,
        event_location: formOptStr(form, "event_location"),
        event_url: formOptStr(form, "event_url"),
        cover_r2_key: formOptStr(form, "cover_r2_key"),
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
        entity_id: formOptStr(form, "entity_id"),
        news_title,
        news_url: formOptStr(form, "news_url"),
        cover_r2_key: formOptStr(form, "cover_r2_key"),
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
        entity_id: formOptStr(form, "entity_id"),
        config_json,
        enabled: enabledRaw === "0" ? 0 : 1,
      };
    }
    case "grantRole":
    case "revokeRole": {
      const entity_id = formStr(form, "entity_id");
      const relation = formStr(form, "relation");
      const subject_did = formStr(form, "subject_did");
      if (
        !entity_id ||
        !subject_did ||
        (relation !== "admin" && relation !== "moderator")
      ) {
        throw new InvalidManageInputError(
          `${op} requires entity_id, relation (admin|moderator), and subject_did`,
        );
      }
      return { entity_id, relation, subject_did };
    }
    case "grantCapability":
    case "revokeCapability": {
      const capability = formStr(form, "capability");
      const subject_type = formStr(form, "subject_type") || "entity";
      const subject_id = formStr(form, "subject_id");
      const subject_relation =
        formOptStr(form, "subject_relation") ?? undefined;
      if (
        !(HARBOUR_CAPABILITIES as readonly string[]).includes(capability) ||
        (subject_type !== "did" && subject_type !== "entity") ||
        !subject_id
      ) {
        throw new InvalidManageInputError(
          `${op} requires capability, subject_type (did|entity), and subject_id`,
        );
      }
      return { capability, subject_type, subject_id, subject_relation };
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
  const hasAnyAccess =
    capabilities.isSuperadmin ||
    capabilities.systemCapabilities.length > 0 ||
    capabilities.managedEntityIds.length > 0;
  if (!hasAnyAccess) {
    return {
      capabilities,
      entities: [],
      publicCompanies: [],
      relations: [],
      jobs: [],
      events: [],
      news: [],
      importSources: [],
      roleTuples: [],
      capabilityTuples: [],
      auditLog: [],
    };
  }
  const managedSet = new Set(capabilities.managedEntityIds);
  const adminSet = new Set(capabilities.adminEntityIds);
  const [
    allEntities,
    allJobs,
    allEvents,
    allNews,
    importSources,
    allRelations,
    auditLog,
  ] = await Promise.all([
    client.queryEntities({ limit: 2000 }),
    client.queryJobs({ status: "all", limit: 500 }),
    client.queryEvents({ limit: 500 }),
    client.queryNews({ limit: 500 }),
    capabilities.canManageImports ? client.queryImportSources() : [],
    client.queryEntityRelations ? client.queryEntityRelations() : [],
    client.queryAuditLog({ actorDid, limit: 100 }),
  ]);
  return {
    capabilities,
    entities: capabilities.canManageEntities
      ? allEntities
      : allEntities.filter((e) => managedSet.has(e.entity_id)),
    publicCompanies: allEntities.filter((e) => e.entity_kind === "company"),
    relations: capabilities.canManageEntities
      ? allRelations
      : allRelations.filter(
          (r) =>
            managedSet.has(r.entity_id) || adminSet.has(r.related_entity_id),
        ),
    jobs: capabilities.canManageJobs
      ? allJobs
      : allJobs.filter((j) => managedSet.has(j.entity_id)),
    events: capabilities.canManageEvents
      ? allEvents
      : allEvents.filter(
          (ev) =>
            ev.organizer_entity_id !== null &&
            managedSet.has(ev.organizer_entity_id),
        ),
    news: capabilities.canManageNews
      ? allNews
      : allNews.filter(
          (n) => n.entity_id !== null && managedSet.has(n.entity_id),
        ),
    importSources,
    roleTuples: [],
    capabilityTuples: [],
    auditLog,
  };
}

const FRIENDLY_OP_NOTICES: Record<string, string> = {
  moderateJob: "Updated job review status.",
  upsertJob: "Saved job posting.",
  deleteJob: "Deleted job posting.",
  upsertEntity: "Saved directory listing.",
  deleteEntity: "Deleted directory listing.",
  setEntityRelation: "Added member company.",
  removeEntityRelation: "Removed member company.",
  upsertEvent: "Saved event.",
  deleteEvent: "Deleted event.",
  upsertNewsItem: "Saved news item.",
  deleteNewsItem: "Deleted news item.",
  upsertImportSource: "Saved import source.",
  grantRole: "Added team member.",
  revokeRole: "Removed team member.",
  grantCapability: "Enabled site-wide access.",
  revokeCapability: "Disabled site-wide access.",
};

function parsePaginationParams(
  sp: URLSearchParams,
  defaultLimit: number,
  maxLimit: number,
): { limit: number; offset: number } {
  const rawLimit = sp.get("limit");
  let limit = rawLimit ? Number.parseInt(rawLimit, 10) : defaultLimit;
  if (!Number.isFinite(limit) || limit < 1) limit = defaultLimit;
  if (limit > maxLimit) limit = maxLimit;

  const rawOffset = sp.get("offset");
  const rawPage = sp.get("page");
  let offset = 0;
  if (rawOffset !== null && rawOffset !== "") {
    const parsed = Number.parseInt(rawOffset, 10);
    if (Number.isFinite(parsed) && parsed > 0) offset = parsed;
  } else if (rawPage !== null && rawPage !== "") {
    const parsed = Number.parseInt(rawPage, 10);
    if (Number.isFinite(parsed) && parsed > 1) offset = (parsed - 1) * limit;
  }
  return { limit, offset };
}

function paginateItems<T>(
  all: readonly T[],
  params: { limit: number; offset: number },
): {
  items: T[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
} {
  const total = all.length;
  const clampedOffset =
    params.offset >= total && total > 0
      ? Math.max(0, Math.floor((total - 1) / params.limit) * params.limit)
      : params.offset;
  const items = all.slice(clampedOffset, clampedOffset + params.limit);
  return {
    items,
    total,
    limit: params.limit,
    offset: clampedOffset,
    hasMore: clampedOffset + items.length < total,
  };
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
 * Resolves `?affiliation=<slug>` uniformly for any affiliated organization entity (TechNL, Genesis, etc.).
 * Keeps `?technl=true` purely as an HTTP-edge alias so the store has zero organization special-casing.
 */
function resolveAffiliationParam(sp: URLSearchParams): string | undefined {
  const explicit = sp.get("affiliation")?.trim();
  if (explicit) return explicit;
  if (parseBoolParam(sp.get("technl"))) return "technl";
  return undefined;
}

const HARBOUR_PUBLIC_ORIGIN = "https://siliconharbour.dev";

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

const HARBOUR_MCP_AUTH_TOOL_NAMES = new Set<string>([
  "list_pending_jobs",
  "moderate_job",
  "upsert_job",
  "upsert_entity",
  "upsert_event",
  "upsert_news",
  "list_audit_log",
]);

const HARBOUR_MCP_TOOLS = HARBOUR_MCP_TOOL_DEFS.map((d) => d.descriptor);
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
    url: job.job_url,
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
    url: item.news_url,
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

function createHarbourMcpHandler(
  client: HarbourReadClient | HarbourManageClient,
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
          Record<string, unknown> | undefined;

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
            const qArg = optString(args, "q");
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
                : `No active jobs matched these filters.`;
              nextSteps = [
                ...(entityArg ? [`get_entity({ slug: "${entityArg}" })`] : []),
                ...(qArg ? [`search_harbour({ q: "${qArg}" })`] : []),
                "list_jobs({ limit: 25 })",
              ];
            }
            break;
          }
          case "list_entities": {
            const qArg = optString(args, "q");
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
            const qArg = optString(args, "q");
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
                { error: "Management mutations are not enabled on this server." },
                true,
              );
            }
            const mcpReason = (raw?: string) =>
              raw?.trim() ? `[mcp] ${raw.trim()}` : "[mcp]";
            try {
              if (name === "list_pending_jobs") {
                const snap = await client.loadManageSnapshot(actorDid);
                const lim = Math.min(optNumber(args, "limit") ?? 50, 100);
                const pending = snap.jobs
                  .filter((j) => j.job_status === "pending")
                  .slice(0, lim)
                  .map(serializeJobForMcp);
                return mcpJsonResult({ items: pending, count: pending.length });
              }
              if (name === "list_audit_log") {
                const snap = await client.loadManageSnapshot(actorDid);
                const lim = Math.min(optNumber(args, "limit") ?? 50, 100);
                const rows = snap.auditLog.slice(0, lim);
                return mcpJsonResult({ items: rows, count: rows.length });
              }
              if (name === "moderate_job") {
                const jobId = optString(args, "job_id");
                const ev = optString(args, "event");
                if (!jobId || !ev) {
                  return mcpJsonResult(
                    { error: "moderate_job requires job_id and event" },
                    true,
                  );
                }
                const res = await client.mutate("moderateJob", actorDid, {
                  job_id: jobId,
                  event: ev,
                  reason: mcpReason(optString(args, "reason")),
                });
                return mcpJsonResult({ ok: true, channel: "mcp", result: res });
              }
              if (name === "upsert_job") {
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
                return mcpJsonResult({ ok: true, channel: "mcp", result: res });
              }
              if (name === "upsert_entity") {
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
                return mcpJsonResult({ ok: true, channel: "mcp", result: res });
              }
              if (name === "upsert_event") {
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
                return mcpJsonResult({ ok: true, channel: "mcp", result: res });
              }
              if (name === "upsert_news") {
                const slug = optString(args, "news_slug");
                const title = optString(args, "news_title");
                if (!slug || !title) {
                  return mcpJsonResult(
                    { error: "upsert_news requires news_slug and news_title" },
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
                return mcpJsonResult({ ok: true, channel: "mcp", result: res });
              }
            } catch (err) {
              return mcpJsonResult(
                {
                  error:
                    err instanceof Error
                      ? err.message
                      : "MCP operation failed",
                },
                true,
              );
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
  mediaAsset: get("/media/*"),
  manage: get("/manage"),
  manageAction: post("/manage/action"),
  manageViewAs: post("/manage/view-as"),
  manageUpload: post("/manage/upload"),
  manageImageProxy: get("/manage/image-proxy"),
  manageExportJobsCsv: get("/manage/export/jobs.csv"),
  manageExportJobsJson: get("/manage/export/jobs.json"),
  managePortal: get("/manage/:slug"),
  home: get("/"),
  jobs: get("/jobs"),
  jobSubmit: get("/jobs/submit"),
  jobSubmitPost: post("/jobs/submit"),
  jobDetail: get("/jobs/:id"),
  events: get("/events"),
  eventDetail: get("/events/:slug"),
  directory: get("/directory"),
  directorySlot: get("/directory/:slot"),
  entityCategoryDetail: get("/directory/:category/:slug"),
  news: get("/news"),
  newsLinks: get("/news/links"),
  newsArticles: get("/news/articles"),
  newsDetail: get("/news/:slug"),
  about: get("/about"),
  stayConnected: get("/stay-connected"),
  sitemap: get("/sitemap"),
  sitemapXml: get("/sitemap.xml"),
  calendarIcs: get("/calendar.ics"),
  llmsTxt: get("/llms.txt"),
  apiIndex: get("/api"),
  mcp: "/mcp",
  apiJobs: get("/api/jobs"),
  apiJobDetail: get("/api/jobs/:id"),
  apiEntities: get("/api/entities"),
  apiEntityDetail: get("/api/entities/:slug"),
  apiOrganizations: get("/api/organizations"),
  apiCompanies: get("/api/companies"),
  apiCompanyDetail: get("/api/companies/:slug"),
  apiGroups: get("/api/groups"),
  apiGroupDetail: get("/api/groups/:slug"),
  apiEducation: get("/api/education"),
  apiEducationDetail: get("/api/education/:slug"),
  apiEvents: get("/api/events"),
  apiEventDetail: get("/api/events/:slug"),
  apiNews: get("/api/news"),
  apiNewsDetail: get("/api/news/:slug"),
  apiPeople: get("/api/people"),
  apiPersonDetail: get("/api/people/:slug"),
  apiProjects: get("/api/projects"),
  apiProjectDetail: get("/api/projects/:slug"),
  apiProducts: get("/api/products"),
  apiProductDetail: get("/api/products/:slug"),
  apiTechnologies: get("/api/technologies"),
  apiTechnologyDetail: get("/api/technologies/:slug"),
  apiOperations: get("/api/operations"),
  rssAll: get("/rss/all.xml"),
  rssJobs: get("/rss/jobs.xml"),
  rssEvents: get("/rss/events.xml"),
  rssNews: get("/rss/news.xml"),
  feedRss: get("/feed.rss"),
  jobsRss: get("/jobs.rss"),
  eventsRss: get("/events.rss"),
  newsRss: get("/news.rss"),
});

function formatIcsDate(ms: number): string {
  return new Date(ms)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function escapeCsvCell(value: unknown): string {
  let s = value == null ? "" : String(value);
  // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR)
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function buildJobsCsv(jobs: readonly EnrichedHarbourJob[]): string {
  const headers = [
    "job_id",
    "title",
    "company",
    "company_slug",
    "affiliations",
    "company_tags",
    "job_tags",
    "status",
    "workplace",
    "location",
    "department",
    "url",
    "posted_at",
    "archived_at",
  ];
  const lines = [headers.join(",")];
  for (const job of jobs) {
    lines.push(
      [
        job.job_id,
        job.job_title,
        job.entity_name,
        job.entity_slug,
        job.affiliations.join(";"),
        job.entity_tags.join(";"),
        job.tags.join(";"),
        job.job_status,
        job.workplace_type ?? "",
        job.job_location ?? "",
        job.department ?? "",
        job.job_url ?? `${HARBOUR_PUBLIC_ORIGIN}/jobs/${encodeURIComponent(job.job_id)}`,
        job.posted_at ? new Date(job.posted_at).toISOString() : "",
        job.archived_at ? new Date(job.archived_at).toISOString() : "",
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  }
  return `${lines.join("\r\n")}\r\n`;
}

function isCorsRoute(pathname: string): boolean {
  return (
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    pathname.startsWith("/rss/") ||
    pathname.endsWith(".rss") ||
    pathname === "/mcp"
  );
}

function withFlashHeaders(res: Response, setCookie: string | null): Response {
  const headers = new Headers(res.headers);
  headers.set("Cache-Control", "no-store");
  if (setCookie) {
    headers.append("Set-Cookie", setCookie);
  }
  return new Response(res.body, { status: res.status, headers });
}

export function createHarbourRouter(
  client: HarbourReadClient | HarbourManageClient,
  auth?: HarbourAuthDeps,
  options?: {
    onMcpTelemetry?: (event: McpTelemetryEvent) => void;
    fetchAnalytics?: (days?: number) => Promise<AnalyticsSummaryData | null>;
    media?: HarbourMediaDeps;
  },
) {
  const mcpHandler = createHarbourMcpHandler(client, options?.onMcpTelemetry);
  const flashStorage = createCookieSessionStorage();

  function getFlashCookie() {
    return createCookie("__harbour_flash", {
      secrets: [auth?.getSessionSecret() ?? "harbour-flash"],
      httpOnly: true,
      sameSite: "Lax",
      path: "/manage",
    });
  }

  function getViewAsCookie() {
    return createCookie("__harbour_view_as", {
      secrets: [auth?.getSessionSecret() ?? "harbour-view-as"],
      httpOnly: true,
      sameSite: "Lax",
      path: "/manage",
      maxAge: 3600,
    });
  }

  async function readViewAsDid(request: Request): Promise<string | null> {
    const cookieHeader = request.headers.get("cookie");
    if (!cookieHeader) return null;
    try {
      const parsed = await getViewAsCookie().parse(cookieHeader);
      if (typeof parsed === "string" && parsed.trim()) {
        return parsed.trim();
      }
    } catch {
      // Ignore tampered or expired view-as cookie
    }
    return null;
  }

  function buildMemberDirectory(
    session: { did: string; handle?: string },
  ): Record<string, { name: string; contact: string }> {
    const dir: Record<string, { name: string; contact: string }> = {};
    if (session.handle) {
      dir[session.did] = {
        name: formatAccountLabel(session.handle).primary,
        contact: session.handle.startsWith("@")
          ? session.handle
          : `@${session.handle}`,
      };
    }
    return dir;
  }

  function buildViewAsState(
    accounts: {
      roleTuples: HarbourManageSnapshot["roleTuples"];
      capabilityTuples: HarbourManageSnapshot["capabilityTuples"];
      entityNames: Record<string, { name: string; slug: string }>;
    },
    selfDid: string,
    activeDid: string | null,
    returnTo: string,
    memberDirectory?: Record<string, { name: string; contact: string }>,
  ): {
    activeDid: string | null;
    activeLabel: string | null;
    returnTo: string;
    options: Array<{ did: string; label: string; portalSlug?: string }>;
  } {
    const rolesByDid = new Map<string, string[]>();
    const portalByDid = new Map<string, string>();
    for (const r of accounts.roleTuples) {
      if (r.subject_did === selfDid) continue;
      const ent = accounts.entityNames[r.entity_id];
      const entName = ent?.name ?? r.entity_id;
      const roleLabel = r.relation === "admin" ? "Admin" : "Mod";
      const list = rolesByDid.get(r.subject_did) ?? [];
      list.push(`${entName} ${roleLabel}`);
      rolesByDid.set(r.subject_did, list);
      if (ent?.slug && !portalByDid.has(r.subject_did)) {
        portalByDid.set(r.subject_did, ent.slug);
      }
    }
    for (const c of accounts.capabilityTuples) {
      if (c.subject_type !== "did" || c.subject_id === selfDid) continue;
      const list = rolesByDid.get(c.subject_id) ?? [];
      if (!list.includes(c.capability)) list.push(c.capability);
      rolesByDid.set(c.subject_id, list);
    }
    if (activeDid && activeDid !== selfDid && !rolesByDid.has(activeDid)) {
      rolesByDid.set(activeDid, ["Member"]);
    }
    const options = Array.from(rolesByDid.entries())
      .map(([did, roles]) => {
        const displayName = formatAccountLabel(did, memberDirectory).primary;
        return {
          did,
          label: `${displayName} (${roles.slice(0, 2).join(", ")})`,
          portalSlug: portalByDid.get(did),
        };
      })
      .toSorted((a, b) => a.label.localeCompare(b.label));
    const activeOpt = activeDid
      ? options.find((o) => o.did === activeDid)
      : undefined;
    return {
      activeDid: activeDid && activeDid !== selfDid ? activeDid : null,
      activeLabel:
        activeOpt?.label ??
        (activeDid
          ? formatAccountLabel(activeDid, memberDirectory).primary
          : null),
      returnTo,
      options,
    };
  }

  async function loadViewAsAccountsForSuperadmin(
    manageClient: HarbourManageClient,
    actorDid: string,
  ) {
    if (manageClient.queryViewAsAccounts) {
      return await manageClient.queryViewAsAccounts(actorDid);
    }
    const fallback = await loadManageSnapshot(manageClient, actorDid);
    const entityNames: Record<string, { name: string; slug: string }> = {};
    for (const e of fallback.entities) {
      entityNames[e.entity_id] = { name: e.entity_name, slug: e.entity_slug };
    }
    return {
      roleTuples: fallback.roleTuples,
      capabilityTuples: fallback.capabilityTuples,
      entityNames,
    };
  }

  async function readAndConsumeFlash(request: Request): Promise<{
    notice: string | null;
    error: string | null;
    setCookie: string | null;
  }> {
    const cookieHeader = request.headers.get("Cookie");
    if (!cookieHeader || !cookieHeader.includes("__harbour_flash=")) {
      return { notice: null, error: null, setCookie: null };
    }
    const flashCookie = getFlashCookie();
    const raw = await flashCookie.parse(cookieHeader);
    if (!raw) {
      return { notice: null, error: null, setCookie: null };
    }
    const session = await flashStorage.read(raw);
    const noticeVal = session.get("notice");
    const errorVal = session.get("error");
    const notice =
      typeof noticeVal === "string" && noticeVal ? noticeVal : null;
    const error = typeof errorVal === "string" && errorVal ? errorVal : null;
    const setCookie = await flashCookie.serialize("", { maxAge: 0 });
    return { notice, error, setCookie };
  }

  async function redirectWithFlash(
    location: string,
    flash: { notice?: string; error?: string },
  ): Promise<Response> {
    const flashCookie = getFlashCookie();
    const session = await flashStorage.read(null);
    if (flash.notice) session.flash("notice", flash.notice);
    if (flash.error) session.flash("error", flash.error);
    const saved = await flashStorage.save(session);
    const headers = new Headers({ Location: location });
    if (saved) {
      headers.append("Set-Cookie", await flashCookie.serialize(saved));
    }
    return new Response(null, { status: 303, headers });
  }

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

  async function listEntitiesResponse(
    url: URL,
    defaultKind?: string,
  ): Promise<Response> {
    const sp = url.searchParams;
    const page = parsePaginationParams(sp, 20, 100);
    const all = await client.queryEntities({
      kind: sp.get("kind")?.trim() || defaultKind,
      affiliation: resolveAffiliationParam(sp),
      tag: sp.get("tag")?.trim() || undefined,
      q: sp.get("q")?.trim() || undefined,
      limit: 2000,
    });
    const paged = paginateItems(all, page);
    return jsonResponse({
      items: paged.items,
      count: paged.items.length,
      total: paged.total,
      limit: paged.limit,
      offset: paged.offset,
      hasMore: paged.hasMore,
      pagination: {
        total: paged.total,
        limit: paged.limit,
        offset: paged.offset,
        hasMore: paged.hasMore,
      },
    });
  }

  async function entityDetailJsonResponse(
    rawSlug: string | undefined,
    expectedKind?: string,
  ): Promise<Response> {
    const slug = (rawSlug ?? "").trim().toLowerCase();
    const [allEntities, relations] = await Promise.all([
      client.queryEntities({ limit: 2000 }),
      client.queryEntityRelations
        ? client.queryEntityRelations()
        : Promise.resolve([]),
    ]);
    const entity =
      (expectedKind
        ? allEntities.find(
            (e) => e.entity_slug === slug && e.entity_kind === expectedKind,
          )
        : undefined) ?? allEntities.find((e) => e.entity_slug === slug);
    if (!entity) {
      return jsonResponse({ error: "Not found" }, 404);
    }
    const [jobs, events] = await Promise.all([
      client.queryJobs({
        entitySlug: entity.entity_slug,
        status: "published",
        limit: 100,
      }),
      client.queryEvents({
        entitySlug: entity.entity_slug,
        limit: 100,
      }),
    ]);
    const entityById = new Map(allEntities.map((e) => [e.entity_id, e]));
    const companies =
      entity.entity_kind === "technology"
        ? relations
            .filter(
              (r) =>
                r.relation_kind === "uses_technology" &&
                r.related_entity_id === entity.entity_id,
            )
            .map((r) => entityById.get(r.entity_id))
            .filter((e): e is EnrichedHarbourEntity => Boolean(e))
        : undefined;
    return jsonResponse({
      item: entity,
      jobs,
      events,
      ...(companies ? { companies } : {}),
    });
  }

  async function renderDirectoryForKind(
    url: URL,
    defaultKind = "company",
  ): Promise<Response> {
    const sp = url.searchParams;
    const kind = sp.get("kind")?.trim().toLowerCase() || defaultKind;
    const affiliation = resolveAffiliationParam(sp);
    const q = sp.get("q")?.trim() || undefined;

    const [entities, allEntities, techRelations] = await Promise.all([
      client.queryEntities({
        kind,
        affiliation,
        q,
        limit: 2000,
      }),
      client.queryEntities({ limit: 2000 }),
      kind === "technology" && client.queryEntityRelations
        ? client.queryEntityRelations()
        : Promise.resolve([]),
    ]);

    const techCompanies: Record<string, EnrichedHarbourEntity[]> = {};
    if (kind === "technology" && techRelations.length > 0) {
      const companyById = new Map(
        allEntities
          .filter((c) => c.entity_kind === "company")
          .map((c) => [c.entity_id, c]),
      );
      for (const rel of techRelations) {
        if (rel.relation_kind !== "uses_technology") continue;
        const company = companyById.get(rel.entity_id);
        if (!company) continue;
        (techCompanies[rel.related_entity_id] ??= []).push(company);
      }
    }

    const dirBasePath =
      kind === "company"
        ? "/directory/companies"
        : kind === "group"
          ? "/directory/groups"
          : kind === "education"
            ? "/directory/education"
            : kind === "person"
              ? "/directory/people"
              : kind === "product"
                ? "/directory/products"
                : kind === "project"
                  ? "/directory/projects"
                  : "/directory/technologies";
    const paged =
      kind === "technology"
        ? null
        : paginateItems(entities, parsePaginationParams(sp, 24, 100));

    return renderHtml(
      renderHarbourDirectoryPage({
        entities: paged ? paged.items : entities,
        allEntities,
        techCompanies,
        pagination: paged
          ? {
              total: paged.total,
              limit: paged.limit,
              offset: paged.offset,
              basePath: dirBasePath,
              query: {
                q,
                affiliation,
              },
            }
          : undefined,
        filters: { kind, affiliation, q },
      }),
    );
  }

  async function renderEntityDetailForSlug(
    rawSlug: string,
    preferredKind?: string,
  ): Promise<Response> {
    const slug = rawSlug.trim().toLowerCase();
    const [allEntities, relations, directJobs, allEvents] = await Promise.all([
      client.queryEntities({ limit: 2000 }),
      client.queryEntityRelations
        ? client.queryEntityRelations()
        : Promise.resolve([]),
      client.queryJobs({
        entitySlug: slug,
        status: "published",
        limit: 200,
      }),
      client.queryEvents({ limit: 500 }),
    ]);

    const entity =
      (preferredKind
        ? allEntities.find(
            (e) => e.entity_slug === slug && e.entity_kind === preferredKind,
          )
        : undefined) ?? allEntities.find((e) => e.entity_slug === slug);
    if (!entity) {
      return new Response("Entity not found", { status: 404 });
    }

    const entityById = new Map(allEntities.map((e) => [e.entity_id, e]));

    const techEvidenceById: Record<
      string,
      { verified_at: number | null; evidence: HarbourTechEvidence | null }
    > = {};

    const companyTechnologies =
      entity.entity_kind === "company"
        ? relations
            .filter(
              (r) =>
                r.relation_kind === "uses_technology" &&
                r.entity_id === entity.entity_id,
            )
            .map((r) => {
              const target = entityById.get(r.related_entity_id);
              if (target) {
                techEvidenceById[target.entity_id] = {
                  verified_at: r.verified_at ?? null,
                  evidence: parseTechEvidence(r.evidence_json),
                };
              }
              return target;
            })
            .filter((e): e is EnrichedHarbourEntity => Boolean(e))
        : [];

    const relatedCompanies =
      entity.entity_kind === "technology"
        ? relations
            .filter(
              (r) =>
                r.relation_kind === "uses_technology" &&
                r.related_entity_id === entity.entity_id,
            )
            .map((r) => {
              const target = entityById.get(r.entity_id);
              if (target && target.entity_kind === "company") {
                techEvidenceById[target.entity_id] = {
                  verified_at: r.verified_at ?? null,
                  evidence: parseTechEvidence(r.evidence_json),
                };
              }
              return target;
            })
            .filter(
              (e): e is EnrichedHarbourEntity =>
                e !== undefined && e.entity_kind === "company",
            )
            .toSorted((a, b) => a.entity_name.localeCompare(b.entity_name))
        : [];

    const relatedProjects =
      entity.entity_kind === "technology"
        ? relations
            .filter(
              (r) =>
                r.relation_kind === "uses_technology" &&
                r.related_entity_id === entity.entity_id,
            )
            .map((r) => entityById.get(r.entity_id))
            .filter(
              (e): e is EnrichedHarbourEntity =>
                e !== undefined && e.entity_kind === "project",
            )
            .toSorted((a, b) => a.entity_name.localeCompare(b.entity_name))
        : relations
            .filter(
              (r) =>
                r.relation_kind === "built_by" &&
                r.related_entity_id === entity.entity_id,
            )
            .map((r) => entityById.get(r.entity_id))
            .filter((e): e is EnrichedHarbourEntity => Boolean(e))
            .toSorted((a, b) => a.entity_name.localeCompare(b.entity_name));

    const targetNameLower = entity.entity_name.toLowerCase();
    const relatedEvents = allEvents.filter((ev) => {
      if (ev.organizer_slug === entity.entity_slug) return true;
      const orgTokens = (ev.organizer_name ?? "")
        .split(",")
        .map((t) => t.trim().toLowerCase());
      return orgTokens.includes(targetNameLower);
    });

    const wikiPeople = findPeopleReferencingEntity(
      allEntities,
      entity.entity_id,
    );
    const wikiPersonIds = new Set(wikiPeople.map((p) => p.person.entity_id));
    const relationPeople = relations
      .filter(
        (r) =>
          r.related_entity_id === entity.entity_id &&
          !wikiPersonIds.has(r.entity_id),
      )
      .map((r) => entityById.get(r.entity_id))
      .filter(
        (e): e is EnrichedHarbourEntity =>
          e !== undefined && e.entity_kind === "person",
      )
      .map((person) => ({ person, role: null }));

    const relatedPeople = [...wikiPeople, ...relationPeople].toSorted((a, b) =>
      a.person.entity_name.localeCompare(b.person.entity_name),
    );

    const jobs =
      entity.entity_slug === slug
        ? directJobs
        : await client.queryJobs({
            entitySlug: entity.entity_slug,
            status: "published",
            limit: 200,
          });

    return renderHtml(
      renderHarbourEntityDetailPage({
        entity,
        allEntities,
        jobs,
        events: relatedEvents,
        relatedCompanies,
        relatedProjects,
        companyTechnologies,
        techEvidenceById,
        relatedPeople,
      }),
    );
  }

  async function renderNewsListing(
    url: URL,
    tab: "all" | "links" | "articles",
  ): Promise<Response> {
    const sp = url.searchParams;
    const kind =
      tab === "links"
        ? "link"
        : tab === "articles"
          ? "article"
          : sp.get("kind")?.trim() || undefined;
    const affiliation = resolveAffiliationParam(sp);
    const tag = sp.get("tag")?.trim() || undefined;
    const q = sp.get("q")?.trim() || undefined;

    const [queriedItems, allNews, allEntities] = await Promise.all([
      client.queryNews({
        affiliation,
        kind,
        tag,
        limit: 500,
      }),
      client.queryNews({ limit: 500 }),
      client.queryEntities({ limit: 2000 }),
    ]);

    const needle = q?.toLowerCase();
    const items = needle
      ? queriedItems.filter(
          (n) =>
            n.news_title.toLowerCase().includes(needle) ||
            (n.news_excerpt ?? "").toLowerCase().includes(needle) ||
            (n.entity_name ?? "").toLowerCase().includes(needle),
        )
      : queriedItems;

    const availableKinds = Array.from(
      new Set(allNews.map((n) => n.news_kind).filter(Boolean)),
    ).toSorted();
    const newsBasePath =
      tab === "links"
        ? "/news/links"
        : tab === "articles"
          ? "/news/articles"
          : "/news";
    const paged = paginateItems(items, parsePaginationParams(sp, 15, 60));
    return renderHtml(
      renderHarbourNewsPage({
        items: paged.items,
        allEntities,
        availableKinds,
        activeTab: tab,
        pagination: {
          total: paged.total,
          limit: paged.limit,
          offset: paged.offset,
          basePath: newsBasePath,
          query: { q, affiliation, tag },
        },
        filters: { kind, affiliation, tag, q },
      }),
    );
  }

  async function buildAllRssResponse(url: URL): Promise<Response> {
    const sp = url.searchParams;
    const affiliation = resolveAffiliationParam(sp);
    const limit = parseLimit(sp.get("limit")) ?? 100;
    const [jobs, events, news] = await Promise.all([
      client.queryJobs({ affiliation, status: "published", limit }),
      client.queryEvents({ affiliation, limit }),
      client.queryNews({ affiliation, limit }),
    ]);
    const combined = [
      ...events.map((ev) => ({
        sortAt: ev.starts_at,
        item: {
          title: `[Event] ${ev.event_title}`,
          link: ev.event_url ?? `${url.origin}/events/${ev.event_slug}`,
          guid: `harbour:event:${ev.event_id}`,
          description: [ev.organizer_name, ev.event_location]
            .filter(Boolean)
            .join(" · "),
          pubDate: toRssDate(ev.starts_at),
          categories: ["event", ...ev.tags],
        },
      })),
      ...news.map((n) => ({
        sortAt: n.published_at,
        item: {
          title: n.news_title,
          link: n.news_url ?? `${url.origin}/news/${n.news_slug}`,
          guid: `harbour:news:${n.news_id}`,
          description: n.news_excerpt ?? n.news_kind,
          pubDate: toRssDate(n.published_at),
          categories: ["news", n.news_kind, ...n.tags],
        },
      })),
      ...jobs.map((job) => ({
        sortAt: job.posted_at,
        item: {
          title: `[Job] ${job.job_title} - ${job.entity_name}`,
          link: job.job_url ?? `${url.origin}/jobs`,
          guid: `harbour:job:${job.job_id}`,
          description: [job.entity_name, job.department, job.workplace_type]
            .filter(Boolean)
            .join(" · "),
          pubDate: toRssDate(job.posted_at),
          categories: ["job", ...job.affiliations, ...job.tags],
        },
      })),
    ]
      .toSorted((a, b) => b.sortAt - a.sortAt)
      .slice(0, limit)
      .map((x) => x.item);

    return rssResponse(
      renderRssXml(
        {
          title: "Silicon Harbour All Updates",
          link: url.origin,
          description:
            "Events, news, and tech jobs in St. John's & Newfoundland and Labrador.",
          selfUrl: url.href,
        },
        combined,
      ),
    );
  }

  async function buildSitemapSections() {
    const [allEntities, allEvents, allNews] = await Promise.all([
      client.queryEntities({ limit: 2000 }),
      client.queryEvents({ limit: 500 }),
      client.queryNews({ limit: 500 }),
    ]);
    const staticPages = [
      { path: "/" },
      { path: "/events" },
      { path: "/directory" },
      ...DIRECTORY_CATEGORIES.map((c) => ({ path: `/directory/${c.slug}` })),
      { path: "/news" },
      { path: "/news/links" },
      { path: "/news/articles" },
      { path: "/jobs" },
      { path: "/stay-connected" },
      { path: "/about" },
      { path: "/api" },
    ];
    return [
      { title: "Pages", entries: staticPages },
      {
        title: "Events",
        entries: allEvents.map((ev) => ({ path: `/events/${ev.event_slug}` })),
      },
      ...DIRECTORY_CATEGORIES.map((cat) => ({
        title: cat.label,
        entries: allEntities
          .filter((e) => e.entity_kind === cat.kind)
          .map((e) => ({ path: entityDetailHref(e) })),
      })),
      {
        title: "News",
        entries: allNews.map((n) => ({ path: `/news/${n.news_slug}` })),
      },
    ];
  }

  router.map(harbourRoutes, {
    actions: {
      async authCallback({ url }) {
        if (!auth) {
          return new Response("Auth not configured", { status: 404 });
        }
        return handleAuthBounceCallback(url, auth.getSessionSecret());
      },

      async mediaAsset({ url }) {
        if (!options?.media) {
          return new Response("Not found", { status: 404 });
        }
        const rawPath = decodeURIComponent(
          url.pathname.replace(/^\/media\//, ""),
        );
        const key = normalizeHarbourMediaKey(rawPath);
        if (!key) {
          return new Response("Not found", { status: 404 });
        }
        const obj = await options.media.get(key);
        if (!obj) {
          return new Response("Not found", { status: 404 });
        }
        return new Response(obj.body as BodyInit, {
          status: 200,
          headers: {
            "Content-Type": obj.contentType,
            "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
          },
        });
      },

      async manageUpload({ request }) {
        if (!auth || !isManageClient(client) || !options?.media) {
          return jsonResponse({ error: "Media upload not configured" }, 404);
        }
        const session = await auth.getSession(request);
        if (!session) {
          return jsonResponse({ error: "Unauthorized" }, 401);
        }
        const capabilities = await client.getActorCapabilities(session.did);
        const hasAnyAccess =
          capabilities.isSuperadmin ||
          capabilities.systemCapabilities.length > 0 ||
          capabilities.managedEntityIds.length > 0;
        if (!hasAnyAccess) {
          return jsonResponse({ error: "Forbidden" }, 403);
        }
        const form = await request.formData();
        const file = form.get("file");
        if (!(file instanceof File)) {
          return jsonResponse({ error: "Missing file" }, 400);
        }
        const mime = (file.type || "image/webp").toLowerCase();
        if (!ALLOWED_IMAGE_TYPES.has(mime)) {
          return jsonResponse(
            { error: "Unsupported image format. Use WebP, PNG, JPEG, or SVG." },
            400,
          );
        }
        if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) {
          return jsonResponse(
            { error: "Image must be between 1 byte and 5 MB." },
            400,
          );
        }

        const replaceKeyRaw = formStr(form, "replace_key");
        let targetKey: string | null = null;
        if (replaceKeyRaw) {
          if (!capabilities.canManageEntities && !capabilities.isSuperadmin) {
            return jsonResponse({ error: "Forbidden" }, 403);
          }
          targetKey = normalizeHarbourMediaKey(replaceKeyRaw);
        }
        if (!targetKey) {
          const folderRaw = formStr(form, "folder") || "uploads";
          const folder =
            folderRaw.replace(/[^a-z0-9_-]/gi, "").toLowerCase() || "uploads";
          const slugRaw = formStr(form, "slug") || "image";
          const slug =
            slugRaw
              .toLowerCase()
              .replace(/[^a-z0-9-]+/g, "-")
              .replace(/^-+|-+$/g, "")
              .slice(0, 48) || "image";
          const suffix = crypto.randomUUID().slice(0, 8);
          targetKey = `${HARBOUR_MEDIA_PREFIX}${folder}/${slug}-${suffix}.${extForMime(mime)}`;
        }
        const bytes = await file.arrayBuffer();
        await options.media.put(targetKey, bytes, mime);
        return jsonResponse({
          key: targetKey,
          url: harbourMediaUrlForKey(targetKey),
        });
      },

      async manageImageProxy({ request, url }) {
        if (!auth || !isManageClient(client)) {
          return new Response("Not found", { status: 404 });
        }
        const session = await auth.getSession(request);
        if (!session) {
          return new Response("Unauthorized", { status: 401 });
        }
        const rawUrl = url.searchParams.get("url")?.trim() ?? "";
        let parsed: URL;
        try {
          parsed = new URL(rawUrl);
        } catch {
          return new Response("Invalid URL", { status: 400 });
        }
        if (
          parsed.protocol !== "https:" ||
          parsed.hostname !== "siliconharbour.dev"
        ) {
          return new Response("Forbidden origin", { status: 403 });
        }
        const upstream = await fetch(parsed.toString(), {
          signal: request.signal,
        });
        if (!upstream.ok) {
          return new Response("Upstream image unavailable", {
            status: upstream.status,
          });
        }
        return new Response(upstream.body, {
          status: 200,
          headers: {
            "Content-Type":
              upstream.headers.get("Content-Type") ?? "image/webp",
            "Cache-Control": "private, max-age=300",
          },
        });
      },

      async manage({ request, url }) {
        if (!auth || !isManageClient(client)) {
          return new Response("Manage workbench not configured", {
            status: 404,
          });
        }
        const session = await auth.getSession(request);
        if (!session) {
          return redirectToAuthBounce(auth.getAuthOrigin(url), url.toString());
        }
        const realCaps = await client.getActorCapabilities(session.did);
        const requestedAsDid = realCaps.isSuperadmin
          ? await readViewAsDid(request)
          : null;
        const effectiveDid =
          requestedAsDid && requestedAsDid !== session.did
            ? requestedAsDid
            : session.did;
        const memberDirectory = buildMemberDirectory(session);
        const [snapshot, viewAsAccounts] = await Promise.all([
          loadManageSnapshot(client, effectiveDid),
          realCaps.isSuperadmin
            ? loadViewAsAccountsForSuperadmin(client, session.did)
            : Promise.resolve(null),
        ]);
        const viewAs = viewAsAccounts
          ? buildViewAsState(
              viewAsAccounts,
              session.did,
              requestedAsDid,
              `${url.pathname}${url.search}`,
              memberDirectory,
            )
          : undefined;
        const hasAnyAccess =
          snapshot.capabilities.isSuperadmin ||
          snapshot.capabilities.systemCapabilities.length > 0 ||
          snapshot.capabilities.managedEntityIds.length > 0;
        if (!hasAnyAccess) {
          return renderHtml(
            renderHarbourManageForbidden({
              actorDid: effectiveDid,
              actorHandle:
                effectiveDid === session.did ? session.handle : undefined,
            }),
            403,
          );
        }
        const sp = url.searchParams;
        const hasSiteWideAccess =
          snapshot.capabilities.isSuperadmin ||
          snapshot.capabilities.systemCapabilities.length > 0;
        if (!hasSiteWideAccess) {
          const managedSet = new Set(snapshot.capabilities.managedEntityIds);
          const childEntityIds = new Set(
            snapshot.relations
              .filter((r) => managedSet.has(r.related_entity_id))
              .map((r) => r.entity_id),
          );
          const rootCandidates = [
            ...snapshot.capabilities.adminEntityIds,
            ...snapshot.capabilities.moderatorEntityIds,
            ...snapshot.capabilities.managedEntityIds,
          ];
          const primaryId =
            rootCandidates.find((id) => !childEntityIds.has(id)) ??
            rootCandidates[0];
          const primaryEntity = snapshot.entities.find(
            (e) => e.entity_id === primaryId,
          );
          if (primaryEntity) {
            const portalUrl = new URL(
              `/manage/${primaryEntity.entity_slug}`,
              url.origin,
            );
            for (const key of ["tab", "status", "q", "edit"]) {
              const val = sp.get(key);
              if (val) portalUrl.searchParams.set(key, val);
            }
            return Response.redirect(portalUrl.toString(), 302);
          }
        }
        const flash = await readAndConsumeFlash(request);
        const activeTab = resolveActiveManageTab(
          sp.get("tab"),
          snapshot.capabilities,
        );
        const jobStatusFilter = parseJobStatusFilter(sp.get("status"));
        let analytics: AnalyticsSummaryData | null = null;
        if (
          (activeTab === "overview" || activeTab === "analytics") &&
          snapshot.capabilities.canReadAnalytics &&
          options?.fetchAnalytics
        ) {
          try {
            analytics = await options.fetchAnalytics(14);
          } catch {
            analytics = null;
          }
        }
        let mediaAssets: HarbourMediaAsset[] = [];
        if (
          activeTab === "media" &&
          snapshot.capabilities.canManageEntities &&
          options?.media
        ) {
          try {
            mediaAssets = await options.media.list();
          } catch {
            mediaAssets = [];
          }
        }
        const htmlRes = await renderHtml(
          renderHarbourManagePage({
            actorDid: effectiveDid,
            actorHandle:
              effectiveDid === session.did ? session.handle : undefined,
            activeTab,
            jobStatusFilter,
            entityKindFilter: sp.get("kind")?.trim() || undefined,
            mediaFilter: sp.get("filter")?.trim() || undefined,
            searchQuery: sp.get("q")?.trim() || undefined,
            editId: sp.get("edit")?.trim() || undefined,
            isNew: sp.get("new") === "1",
            selectedEntityId: sp.get("entity")?.trim() || undefined,
            notice: flash.notice,
            error: flash.error,
            snapshot,
            analytics,
            mediaAssets,
            memberDirectory,
            viewAs,
          }),
        );
        return withFlashHeaders(htmlRes, flash.setCookie);
      },

      async manageViewAs({ request, url }) {
        if (!auth || !isManageClient(client)) {
          return new Response("Manage workbench not configured", {
            status: 404,
          });
        }
        const session = await auth.getSession(request);
        if (!session) {
          return redirectToAuthBounce(
            auth.getAuthOrigin(url),
            new URL("/manage", url.origin).href,
          );
        }
        const realCaps = await client.getActorCapabilities(session.did);
        if (!realCaps.isSuperadmin) {
          return new Response("Forbidden", { status: 403 });
        }
        const form = await request.formData();
        const asDid = formStr(form, "as_did");
        const rawReturnTo = formStr(form, "return_to");
        const safeReturnTo =
          rawReturnTo.startsWith("/manage") && !rawReturnTo.includes("://")
            ? rawReturnTo
            : "/manage";
        const cookie = getViewAsCookie();
        const setCookie = asDid
          ? await cookie.serialize(asDid)
          : await cookie.serialize("", { maxAge: 0 });
        const targetLocation = asDid ? "/manage" : safeReturnTo;
        return new Response(null, {
          status: 303,
          headers: {
            Location: targetLocation,
            "Set-Cookie": setCookie,
            "Cache-Control": "no-store",
          },
        });
      },

      async manageExportJobsCsv({ request, url }) {
        if (!auth || !isManageClient(client)) {
          return new Response("Manage workbench not configured", {
            status: 404,
          });
        }
        const session = await auth.getSession(request);
        if (!session) {
          return redirectToAuthBounce(auth.getAuthOrigin(url), url.toString());
        }
        const snapshot = await loadManageSnapshot(client, session.did);
        const hasAccess =
          snapshot.capabilities.isSuperadmin ||
          snapshot.capabilities.canManageJobs ||
          snapshot.capabilities.managedEntityIds.length > 0;
        if (!hasAccess) {
          return new Response("Forbidden", { status: 403 });
        }
        const sp = url.searchParams;
        const statusParam = sp.get("status")?.trim().toLowerCase() || "all";
        const affParam = resolveAffiliationParam(sp);
        const fromMs = sp.get("from") ? Date.parse(sp.get("from")!) : NaN;
        const toMs = sp.get("to") ? Date.parse(sp.get("to")!) : NaN;
        const filtered = snapshot.jobs.filter((j) => {
          if (statusParam !== "all" && j.job_status !== statusParam) return false;
          if (affParam && !j.affiliations.includes(affParam)) return false;
          if (!Number.isNaN(fromMs) && j.posted_at < fromMs) return false;
          if (!Number.isNaN(toMs) && j.posted_at > toMs + 86_400_000) return false;
          return true;
        });
        const csv = buildJobsCsv(filtered);
        const dateStamp = new Date().toISOString().slice(0, 10);
        return new Response(csv, {
          status: 200,
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="silicon-harbour-jobs-${dateStamp}.csv"`,
            "Cache-Control": "no-store",
          },
        });
      },

      async manageExportJobsJson({ request, url }) {
        if (!auth || !isManageClient(client)) {
          return new Response("Manage workbench not configured", {
            status: 404,
          });
        }
        const session = await auth.getSession(request);
        if (!session) {
          return redirectToAuthBounce(auth.getAuthOrigin(url), url.toString());
        }
        const snapshot = await loadManageSnapshot(client, session.did);
        const hasAccess =
          snapshot.capabilities.isSuperadmin ||
          snapshot.capabilities.canManageJobs ||
          snapshot.capabilities.managedEntityIds.length > 0;
        if (!hasAccess) {
          return new Response("Forbidden", { status: 403 });
        }
        const sp = url.searchParams;
        const statusParam = sp.get("status")?.trim().toLowerCase() || "all";
        const affParam = resolveAffiliationParam(sp);
        const fromMs = sp.get("from") ? Date.parse(sp.get("from")!) : NaN;
        const toMs = sp.get("to") ? Date.parse(sp.get("to")!) : NaN;
        const filtered = snapshot.jobs.filter((j) => {
          if (statusParam !== "all" && j.job_status !== statusParam) return false;
          if (affParam && !j.affiliations.includes(affParam)) return false;
          if (!Number.isNaN(fromMs) && j.posted_at < fromMs) return false;
          if (!Number.isNaN(toMs) && j.posted_at > toMs + 86_400_000) return false;
          return true;
        });
        return new Response(
          JSON.stringify({ items: filtered, count: filtered.length }, null, 2),
          {
            status: 200,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "Cache-Control": "no-store",
            },
          },
        );
      },

      async managePortal({ request, url, params }) {
        if (!auth || !isManageClient(client)) {
          return new Response("Manage workbench not configured", {
            status: 404,
          });
        }
        const session = await auth.getSession(request);
        if (!session) {
          return redirectToAuthBounce(auth.getAuthOrigin(url), url.toString());
        }
        const realCaps = await client.getActorCapabilities(session.did);
        const requestedAsDid = realCaps.isSuperadmin
          ? await readViewAsDid(request)
          : null;
        const effectiveDid =
          requestedAsDid && requestedAsDid !== session.did
            ? requestedAsDid
            : session.did;
        const memberDirectory = buildMemberDirectory(session);
        const [snapshot, viewAsAccounts] = await Promise.all([
          loadManageSnapshot(client, effectiveDid),
          realCaps.isSuperadmin
            ? loadViewAsAccountsForSuperadmin(client, session.did)
            : Promise.resolve(null),
        ]);
        const viewAs = viewAsAccounts
          ? buildViewAsState(
              viewAsAccounts,
              session.did,
              requestedAsDid,
              `${url.pathname}${url.search}`,
              memberDirectory,
            )
          : undefined;
        const slug = (params.slug ?? "").trim().toLowerCase();
        const portalEntity = snapshot.entities.find(
          (e) => e.entity_slug === slug,
        );
        const canAccessPortal =
          Boolean(portalEntity) &&
          (snapshot.capabilities.isSuperadmin ||
            snapshot.capabilities.managedEntityIds.includes(
              portalEntity!.entity_id,
            ));
        if (!portalEntity || !canAccessPortal) {
          return renderHtml(
            renderHarbourManageForbidden({
              actorDid: effectiveDid,
              actorHandle:
                effectiveDid === session.did ? session.handle : undefined,
            }),
            403,
          );
        }
        const flash = await readAndConsumeFlash(request);
        const sp = url.searchParams;
        const activeTab = resolveActivePortalTab(
          sp.get("tab"),
          portalEntity,
          snapshot,
        );
        const jobStatusFilter = parseJobStatusFilter(sp.get("status"));
        const htmlRes = await renderHtml(
          renderHarbourManagePage({
            actorDid: effectiveDid,
            actorHandle:
              effectiveDid === session.did ? session.handle : undefined,
            activeTab,
            portalEntity,
            jobStatusFilter,
            memberFilter: parseMemberFilter(sp.get("filter")),
            searchQuery: sp.get("q")?.trim() || undefined,
            editId: sp.get("edit")?.trim() || undefined,
            isNew: sp.get("new") === "1",
            notice: flash.notice,
            error: flash.error,
            snapshot,
            memberDirectory,
            viewAs,
          }),
        );
        return withFlashHeaders(htmlRes, flash.setCookie);
      },

      async manageAction({ request, url }) {
        if (!auth || !isManageClient(client)) {
          return new Response("Manage workbench not configured", {
            status: 404,
          });
        }
        const session = await auth.getSession(request);
        if (!session) {
          return redirectToAuthBounce(
            auth.getAuthOrigin(url),
            new URL("/manage", url.origin).href,
          );
        }
        const form = await request.formData();
        const op = formStr(form, "op");
        const tab = formStr(form, "tab") || "jobs";
        const status = formStr(form, "status");
        const filter = formStr(form, "filter");
        const kind = formStr(form, "kind");
        const q = formStr(form, "q");
        const entity = formStr(form, "entity");
        const rawReturnTo = formStr(form, "return_to");
        const returnPath =
          rawReturnTo.startsWith("/manage") && !rawReturnTo.includes("://")
            ? rawReturnTo
            : "/manage";
        const activeViewAs = await readViewAsDid(request);
        if (activeViewAs && activeViewAs !== session.did) {
          const realCaps = await client.getActorCapabilities(session.did);
          if (realCaps.isSuperadmin) {
            return redirectWithFlash(returnPath, {
              error: "Exit 'View as' preview mode to make changes.",
            });
          }
        }
        if (op === "deleteMediaAsset" || op === "pruneUnusedMedia") {
          const capabilities = await client.getActorCapabilities(session.did);
          if (!capabilities.canManageEntities && !capabilities.isSuperadmin) {
            return new Response("Forbidden", { status: 403 });
          }
          if (!options?.media) {
            return new Response("Media storage not configured", {
              status: 404,
            });
          }
          const snapshot = await loadManageSnapshot(client, session.did);
          const usedUrls = collectUsedMediaUrls(snapshot);
          const redirectUrl = new URL(returnPath, url.origin);
          redirectUrl.searchParams.set("tab", "media");
          if (filter) redirectUrl.searchParams.set("filter", filter);

          if (op === "deleteMediaAsset") {
            const key = normalizeHarbourMediaKey(formStr(form, "key"));
            if (!key) {
              return new Response("Invalid media key", { status: 400 });
            }
            const assetUrl = harbourMediaUrlForKey(key);
            if (usedUrls.has(assetUrl)) {
              return redirectWithFlash(redirectUrl.toString(), {
                error:
                  "Cannot delete an image while it is still used by a listing, event, or story.",
              });
            }
            await options.media.delete(key);
            return redirectWithFlash(redirectUrl.toString(), {
              notice: "Deleted unused image.",
            });
          }

          const allAssets = await options.media.list();
          const unused = allAssets.filter((a) => !usedUrls.has(a.url));
          for (const asset of unused) {
            await options.media.delete(asset.key);
          }
          return redirectWithFlash(redirectUrl.toString(), {
            notice:
              unused.length === 0
                ? "No unused images to prune."
                : `Pruned ${unused.length} unused ${unused.length === 1 ? "image" : "images"}.`,
          });
        }
        let payload: Record<string, unknown>;
        let mutateResult: unknown;
        try {
          payload = buildManagePayload(op, form);
          mutateResult = await client.mutate(op, session.did, payload);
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
        let redirectKind = kind;
        if (op === "upsertEntity") {
          const savedKind = String(payload.entity_kind || kind || "company");
          redirectKind = savedKind;
          const savedId =
            (mutateResult &&
            typeof mutateResult === "object" &&
            "entity_id" in mutateResult
              ? String((mutateResult as { entity_id: unknown }).entity_id)
              : null) ??
            (payload.entity_id ? String(payload.entity_id) : null) ??
            `${savedKind}-${String(payload.entity_slug)}`;
          if (formStr(form, "entity_tags_submitted") === "1") {
            const rawCsv = formStr(form, "entity_tags_csv");
            const tagSlugs = rawCsv
              .split(",")
              .map((s) => s.trim().toLowerCase())
              .filter(Boolean);
            if (
              savedKind === "company" &&
              formStr(form, "is_tech_company") === "1" &&
              !tagSlugs.includes("tech-company")
            ) {
              tagSlugs.push("tech-company");
            }
            const techCat = formStr(form, "tech_category").toLowerCase();
            if (
              savedKind === "technology" &&
              techCat &&
              !tagSlugs.includes(techCat)
            ) {
              tagSlugs.push(techCat);
            }
            await client.mutate("setEntityTags", session.did, {
              entityKind: "entity",
              entityId: savedId,
              scopeEntityId: savedId,
              tagSlugs,
            });
          }
          const builtBy = formStr(form, "built_by_entity_id");
          if (
            (savedKind === "project" || savedKind === "product") &&
            builtBy
          ) {
            await client.mutate("setEntityRelation", session.did, {
              entity_id: savedId,
              related_entity_id: builtBy,
              relation_kind: "built_by",
            });
          }
        }
        const redirectUrl = new URL(returnPath, url.origin);
        redirectUrl.searchParams.set("tab", tab);
        if (tab === "jobs" && status) {
          redirectUrl.searchParams.set("status", status);
        }
        if (filter) redirectUrl.searchParams.set("filter", filter);
        if (redirectKind) redirectUrl.searchParams.set("kind", redirectKind);
        if (q) redirectUrl.searchParams.set("q", q);
        if (entity) redirectUrl.searchParams.set("entity", entity);
        return redirectWithFlash(redirectUrl.toString(), {
          notice: FRIENDLY_OP_NOTICES[op] ?? "Changes saved.",
        });
      },

      async home({ url }) {
        const [allJobs, allEntities, upcomingEvents, allEvents, recentNews] =
          await Promise.all([
            client.queryJobs({ status: "published", limit: 500 }),
            client.queryEntities({ limit: 2000 }),
            client.queryEvents({ upcomingOnly: true, limit: 100 }),
            client.queryEvents({ limit: 500 }),
            client.queryNews({ limit: 100 }),
          ]);
        const dailySeed = new Intl.DateTimeFormat("en-CA", {
          timeZone: "America/St_Johns",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(new Date());
        const hashDaily = (key: string): number => {
          let h = 2166136261;
          const s = `${dailySeed}:${key}`;
          for (let i = 0; i < s.length; i++) {
            h ^= s.charCodeAt(i);
            h = Math.imul(h, 16777619);
          }
          return h >>> 0;
        };
        const shuffleDaily = <T,>(items: readonly T[], keyOf: (x: T) => string): T[] =>
          items
            .map((item) => ({ item, score: hashDaily(keyOf(item)) }))
            .sort((a, b) => a.score - b.score)
            .map((x) => x.item);

        const companiesWithLogos = shuffleDaily(
          allEntities.filter(
            (e) => e.entity_kind === "company" && Boolean(e.entity_logo_r2_key),
          ),
          (e) => e.entity_id,
        );
        const companiesWithoutLogos = shuffleDaily(
          allEntities.filter(
            (e) => e.entity_kind === "company" && !e.entity_logo_r2_key,
          ),
          (e) => e.entity_id,
        );
        const featuredCompanies = companiesWithLogos
          .concat(companiesWithoutLogos)
          .slice(0, 8);

        const featuredProjects = shuffleDaily(
          allEntities.filter((e) => e.entity_kind === "project"),
          (e) => e.entity_id,
        ).slice(0, 4);

        const techJobs = allJobs.filter(
          (j) => !j.tags.includes("non-technical"),
        );
        const jobPool = shuffleDaily(
          techJobs.length >= 4 ? techJobs : allJobs,
          (j) => j.job_id,
        );
        const spotlightJobs: typeof allJobs = [];
        const seenCompanies = new Set<string>();
        for (const job of jobPool) {
          if (spotlightJobs.length >= 8) break;
          if (!seenCompanies.has(job.entity_id)) {
            seenCompanies.add(job.entity_id);
            spotlightJobs.push(job);
          }
        }
        for (const job of jobPool) {
          if (spotlightJobs.length >= 8) break;
          if (!spotlightJobs.includes(job)) {
            spotlightJobs.push(job);
          }
        }

        return renderHtml(
          renderHarbourHomePage({
            counts: {
              jobs: allJobs.length,
              entities: allEntities.length,
              upcomingEvents: upcomingEvents.length,
              news: recentNews.length,
            },
            latestJobs: spotlightJobs,
            upcomingEvents: upcomingEvents.slice(0, 30),
            calendarEvents: allEvents,
            recentNews: recentNews.slice(0, 5),
            allEntities,
            featuredCompanies,
            featuredProjects,
            monthParam: url.searchParams.get("month") ?? undefined,
          }),
        );
      },

      async jobs({ url }) {
        const sp = url.searchParams;
        const q = sp.get("q")?.trim() || undefined;
        const affiliation = resolveAffiliationParam(sp);
        const rawCompany =
          sp.get("company")?.trim() ||
          sp.get("entity")?.trim() ||
          sp.get("org")?.trim() ||
          "";
        const companySlugs = rawCompany
          ? rawCompany
              .split("|")
              .map((s) => s.trim().toLowerCase())
              .filter(Boolean)
          : [];
        const tag = sp.get("tag")?.trim() || undefined;
        const sort = sp.get("sort")?.trim() === "newest" ? "newest" : "grouped";
        const showNonTechnical = sp.get("technical") === "false";
        const ALL_WORKPLACES = ["remote", "hybrid", "onsite", "unknown"];
        const rawWorkplace = sp.get("workplace")?.trim().toLowerCase() ?? "";
        const parsedWorkplaces = rawWorkplace
          ? rawWorkplace
              .split("|")
              .map((w) => (w === "unspecified" ? "unknown" : w.trim()))
              .filter((w) => ALL_WORKPLACES.includes(w))
          : [];
        const selectedWorkplaces =
          parsedWorkplaces.length > 0 ? parsedWorkplaces : ALL_WORKPLACES;

        const [allPublishedJobs, jobsQueried, allEntities] = await Promise.all([
          client.queryJobs({ status: "published", limit: 500 }),
          client.queryJobs({
            affiliation,
            tag,
            status: "published",
            q,
            limit: 500,
          }),
          client.queryEntities({ limit: 2000 }),
        ]);

        const isNonTechnical = (job: (typeof allPublishedJobs)[number]) =>
          job.tags.includes("non-technical");

        const visiblePool = showNonTechnical
          ? allPublishedJobs
          : allPublishedJobs.filter((j) => !isNonTechnical(j));

        const companyIdsWithJobs = new Set(visiblePool.map((j) => j.entity_id));
        const companiesWithJobs = allEntities
          .filter((e) => companyIdsWithJobs.has(e.entity_id))
          .toSorted((a, b) => a.entity_name.localeCompare(b.entity_name));

        const companySet = new Set(companySlugs);
        const workplaceSet = new Set(selectedWorkplaces);

        const jobs = jobsQueried.filter((job) => {
          if (!showNonTechnical && isNonTechnical(job)) return false;
          if (
            companySet.size > 0 &&
            !companySet.has((job.entity_slug ?? "").toLowerCase())
          ) {
            return false;
          }
          const wt = (job.workplace_type ?? "").trim().toLowerCase();
          const normWt =
            wt === "remote" || wt === "hybrid" || wt === "onsite"
              ? wt
              : "unknown";
          return workplaceSet.has(normWt);
        });

        const pagedJobs = paginateItems(
          jobs,
          parsePaginationParams(sp, 25, 100),
        );
        return renderHtml(
          renderHarbourJobsPage({
            jobs: pagedJobs.items,
            entities: allEntities,
            companiesWithJobs,
            pagination: {
              total: pagedJobs.total,
              limit: pagedJobs.limit,
              offset: pagedJobs.offset,
              basePath: "/jobs",
              query: {
                q,
                affiliation,
                tag,
                sort: sort !== "grouped" ? sort : undefined,
                technical: showNonTechnical ? "false" : undefined,
                company: companySlugs.length > 0 ? companySlugs : undefined,
                workplace:
                  sp.getAll("workplace").length > 0
                    ? selectedWorkplaces
                    : undefined,
              },
            },
            filters: {
              q,
              affiliation,
              entity: companySlugs[0],
              companySlugs,
              tag,
              sort,
              showNonTechnical,
              selectedWorkplaces,
            },
          }),
        );
      },

      async jobSubmit({ url }) {
        const companies = await client.queryEntities({
          kind: "company",
          limit: 2000,
        });
        const via = url.searchParams.get("via")?.trim() || undefined;
        return renderHtml(
          renderHarbourJobSubmitPage({
            companies,
            via,
          }),
        );
      },

      async jobSubmitPost({ request }) {
        const form = await request.formData();
        const companies = await client.queryEntities({
          kind: "company",
          limit: 2000,
        });
        const via = formOptStr(form, "via") ?? undefined;
        // Honeypot check: pretend success without storing spam
        if (formStr(form, "website_confirm")) {
          return renderHtml(
            renderHarbourJobSubmitPage({
              companies,
              via,
              submitted: true,
            }),
          );
        }

        const values: Record<string, string> = {
          entity_id: formStr(form, "entity_id"),
          company_name: formStr(form, "company_name"),
          company_website: formStr(form, "company_website"),
          job_title: formStr(form, "job_title"),
          job_location: formStr(form, "job_location"),
          workplace_type: formStr(form, "workplace_type"),
          department: formStr(form, "department"),
          is_non_technical: formStr(form, "is_non_technical"),
          job_url: formStr(form, "job_url"),
          apply_instructions: formStr(form, "apply_instructions"),
          job_description: formStr(form, "job_description"),
          submitter_contact: formStr(form, "submitter_contact"),
        };

        if (!client.submitPublicJob) {
          return renderHtml(
            renderHarbourJobSubmitPage({
              companies,
              via,
              values,
              error: "Job submissions are not enabled on this instance.",
            }),
            503,
          );
        }

        const session = auth ? await auth.getSession(request) : null;
        try {
          const { job } = await client.submitPublicJob({
            entity_id: values.entity_id || null,
            company_name: values.company_name || null,
            company_website: values.company_website || null,
            job_title: values.job_title,
            job_url: values.job_url || null,
            job_description: values.job_description || null,
            job_location: values.job_location || null,
            apply_instructions: values.apply_instructions || null,
            workplace_type: values.workplace_type || null,
            department: values.department || null,
            is_non_technical: values.is_non_technical === "1",
            submitter_contact: values.submitter_contact || null,
            via: via ?? null,
            actor_did: session?.did ?? null,
          });
          return renderHtml(
            renderHarbourJobSubmitPage({
              companies,
              via,
              submitted: true,
              submittedTitle: job.job_title,
            }),
          );
        } catch (err) {
          return renderHtml(
            renderHarbourJobSubmitPage({
              companies,
              via,
              values,
              error:
                err instanceof Error
                  ? err.message
                  : "Could not submit job posting.",
            }),
            400,
          );
        }
      },

      async jobDetail({ params }) {
        const id = (params.id ?? "").trim();
        const [jobs, entities] = await Promise.all([
          client.queryJobs({ status: "published", limit: 1000 }),
          client.queryEntities({ limit: 2000 }),
        ]);
        const job = jobs.find(
          (j) => j.job_id === id || j.job_id === `job-${id}`,
        );
        if (!job) {
          return new Response("Job not found", { status: 404 });
        }
        const company =
          entities.find((e) => e.entity_id === job.entity_id) ?? null;
        return renderHtml(renderHarbourJobDetailPage({ job, company }));
      },

      async events({ url }) {
        const sp = url.searchParams;
        const rawFilter = sp.get("filter")?.trim().toLowerCase();
        const upcomingBool = parseBoolParam(sp.get("upcoming"));
        const rawDate = sp.get("date")?.trim();
        const date =
          rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : undefined;
        const q = sp.get("q")?.trim() || undefined;
        const monthParam = sp.get("month")?.trim() || undefined;
        const affiliation = resolveAffiliationParam(sp);
        const tag = sp.get("tag")?.trim() || undefined;

        const filterMode: HarbourEventsFilterMode =
          rawFilter === "past"
            ? "past"
            : rawFilter === "all"
              ? "all"
              : "upcoming";

        const [allEvents, allEntities] = await Promise.all([
          client.queryEvents({
            affiliation,
            tag,
            limit: 500,
          }),
          client.queryEntities({ limit: 2000 }),
        ]);

        const nowMs = Date.now();
        let filteredEvents: EnrichedHarbourEvent[];
        if (date) {
          filteredEvents = allEvents.filter((ev) =>
            eventOccursOnDateKey(ev, date),
          );
        } else if (filterMode === "past") {
          filteredEvents = allEvents
            .filter((ev) => isEventPast(ev, nowMs))
            .toSorted((a, b) => b.starts_at - a.starts_at);
        } else if (filterMode === "all") {
          filteredEvents = allEvents;
        } else {
          filteredEvents = allEvents
            .filter((ev) => isEventUpcoming(ev, nowMs))
            .toSorted((a, b) => {
              const ar = a.recurrence_rule ? 1 : 0;
              const br = b.recurrence_rule ? 1 : 0;
              if (ar !== br) return ar - br;
              return a.starts_at - b.starts_at;
            });
        }

        if (q) {
          const needle = q.toLowerCase();
          filteredEvents = filteredEvents.filter(
            (ev) =>
              ev.event_title.toLowerCase().includes(needle) ||
              (ev.organizer_name ?? "").toLowerCase().includes(needle) ||
              (ev.event_location ?? "").toLowerCase().includes(needle) ||
              (ev.event_description ?? "").toLowerCase().includes(needle),
          );
        }

        const pagedEvents = paginateItems(
          filteredEvents,
          parsePaginationParams(sp, 12, 60),
        );
        return renderHtml(
          renderHarbourEventsPage({
            events: pagedEvents.items,
            calendarEvents: allEvents,
            monthParam,
            pagination: {
              total: pagedEvents.total,
              limit: pagedEvents.limit,
              offset: pagedEvents.offset,
              basePath: "/events",
              query: {
                filter: filterMode !== "upcoming" ? filterMode : undefined,
                date,
                month: monthParam,
                q,
                affiliation,
                tag,
              },
            },
            filters: {
              filter: filterMode,
              upcoming: upcomingBool || filterMode === "upcoming",
              date,
              q,
              affiliation,
              tag,
            },
          }),
        );
      },

      async eventDetail({ params }) {
        const slug = (params.slug ?? "").toLowerCase();
        const [events, allEntities] = await Promise.all([
          client.queryEvents({ limit: 500 }),
          client.queryEntities({ limit: 2000 }),
        ]);
        const event = events.find((e) => e.event_slug === slug);
        if (!event) {
          return new Response("Event not found", { status: 404 });
        }
        return renderHtml(renderHarbourEventDetailPage({ event, allEntities }));
      },

      directory({ url }) {
        return renderDirectoryForKind(url, "company");
      },

      directorySlot({ url, params }) {
        const slot = (params.slot ?? "").trim().toLowerCase();
        const categoryKind = DIRECTORY_CATEGORY_TO_KIND[slot];
        if (categoryKind) {
          return renderDirectoryForKind(url, categoryKind);
        }
        return renderEntityDetailForSlug(slot);
      },

      entityCategoryDetail({ params }) {
        const category = (params.category ?? "").trim().toLowerCase();
        const preferredKind = DIRECTORY_CATEGORY_TO_KIND[category];
        return renderEntityDetailForSlug(params.slug ?? "", preferredKind);
      },

      about() {
        return renderHtml(renderHarbourAboutPage());
      },

      stayConnected() {
        return renderHtml(renderHarbourStayConnectedPage());
      },

      async sitemap() {
        const sections = await buildSitemapSections();
        return renderHtml(renderHarbourSitemapPage({ sections }));
      },

      async sitemapXml({ url }) {
        const sections = await buildSitemapSections();
        const origin = url.origin;
        const urls = sections.flatMap((sec) =>
          sec.entries.map(
            (entry) =>
              `  <url><loc>${escapeXml(`${origin}${entry.path}`)}</loc></url>`,
          ),
        );
        const xml = [
          '<?xml version="1.0" encoding="UTF-8"?>',
          '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
          ...urls,
          "</urlset>",
        ].join("\n");
        return new Response(xml, {
          headers: {
            "Content-Type": "application/xml; charset=utf-8",
          },
        });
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
            ...(ev.recurrence_rule ? [`RRULE:${ev.recurrence_rule}`] : []),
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
            "- JSON API: /api, /api/entities, /api/companies, /api/groups, /api/people, /api/projects, /api/products, /api/education, /api/technologies, /api/jobs, /api/events, /api/news",
            "- RSS 2.0: /feed.rss, /rss/jobs.xml, /rss/events.xml, /rss/news.xml",
            "- Calendar: /calendar.ics",
            "- Sitemap: /sitemap, /sitemap.xml",
            "- MCP Server: /mcp",
          ].join("\n"),
          { headers: { "Content-Type": "text/plain; charset=utf-8" } },
        );
      },

      news({ url }) {
        return renderNewsListing(url, "all");
      },

      newsLinks({ url }) {
        return renderNewsListing(url, "links");
      },

      newsArticles({ url }) {
        return renderNewsListing(url, "articles");
      },

      async newsDetail({ params }) {
        const slug = (params.slug ?? "").trim().toLowerCase();
        const [allNews, allEntities] = await Promise.all([
          client.queryNews({ limit: 500 }),
          client.queryEntities({ limit: 2000 }),
        ]);
        const item = allNews.find((n) => n.news_slug === slug);
        if (!item) {
          return new Response("News item not found", { status: 404 });
        }
        return renderHtml(renderHarbourNewsDetailPage({ item, allEntities }));
      },

      apiIndex({ request }) {
        const accept = request.headers.get("Accept") ?? "";
        if (accept.includes("text/html")) {
          return renderHtml(
            renderHarbourApiPage({
              mcpTools: HARBOUR_MCP_TOOLS.map((t) => ({
                name: t.name,
                description: t.description ?? "",
                access: HARBOUR_MCP_AUTH_TOOL_NAMES.has(t.name)
                  ? ("authenticated" as const)
                  : ("public" as const),
              })),
            }),
          );
        }
        return jsonResponse({
          service: "siliconharbour",
          endpoints: {
            entities: harbourRoutes.apiEntities.href(),
            companies: harbourRoutes.apiCompanies.href(),
            groups: harbourRoutes.apiGroups.href(),
            education: harbourRoutes.apiEducation.href(),
            people: harbourRoutes.apiPeople.href(),
            projects: harbourRoutes.apiProjects.href(),
            products: harbourRoutes.apiProducts.href(),
            technologies: harbourRoutes.apiTechnologies.href(),
            jobs: harbourRoutes.apiJobs.href(),
            events: harbourRoutes.apiEvents.href(),
            news: harbourRoutes.apiNews.href(),
            operations: harbourRoutes.apiOperations.href(),
            rss: [
              harbourRoutes.feedRss.href(),
              harbourRoutes.rssJobs.href(),
              harbourRoutes.rssEvents.href(),
              harbourRoutes.rssNews.href(),
            ],
            mcp: harbourRoutes.mcp.href(),
          },
        });
      },

      async mcp({ request }) {
        const session = auth ? await auth.getSession(request) : null;
        if (session?.did) {
          const authedHandler = createHarbourMcpHandler(
            client,
            options?.onMcpTelemetry,
            session.did,
          );
          return authedHandler.fetch(request);
        }
        return mcpHandler.fetch(request);
      },

      async apiJobs({ url }) {
        const sp = url.searchParams;
        const page = parsePaginationParams(sp, 20, 100);
        const rawAll = await client.queryJobs({
          affiliation: resolveAffiliationParam(sp),
          entitySlug:
            sp.get("entity")?.trim() ||
            sp.get("company")?.trim() ||
            sp.get("org")?.trim() ||
            undefined,
          entityTag:
            sp.get("entityTag")?.trim() ||
            sp.get("companyTag")?.trim() ||
            undefined,
          tag: sp.get("tag")?.trim() || undefined,
          techBoard: parseBoolParam(sp.get("techBoard")),
          // Public API strictly exposes published jobs so pending/hidden/rejected/blocked never leak.
          status: "published",
          q: sp.get("q")?.trim() || undefined,
          limit: 2000,
        });
        const paged = paginateItems(rawAll, page);
        const items = paged.items.map((j) => ({
          ...j,
          hosted_url: `/jobs/${encodeURIComponent(j.job_id)}`,
        }));
        return jsonResponse({
          items,
          count: items.length,
          total: paged.total,
          limit: paged.limit,
          offset: paged.offset,
          hasMore: paged.hasMore,
          pagination: {
            total: paged.total,
            limit: paged.limit,
            offset: paged.offset,
            hasMore: paged.hasMore,
          },
        });
      },

      async apiJobDetail({ params }) {
        const id = (params.id ?? "").trim();
        const items = await client.queryJobs({
          status: "published",
          limit: 500,
        });
        const item = items.find(
          (j) => j.job_id === id || j.job_id === `job-${id}`,
        );
        if (!item) return jsonResponse({ error: "Not found" }, 404);
        return jsonResponse({ item });
      },

      apiEntities({ url }) {
        return listEntitiesResponse(url);
      },

      apiEntityDetail({ params }) {
        return entityDetailJsonResponse(params.slug);
      },

      apiOrganizations({ url }) {
        return listEntitiesResponse(url);
      },

      apiCompanies({ url }) {
        return listEntitiesResponse(url, "company");
      },

      apiCompanyDetail({ params }) {
        return entityDetailJsonResponse(params.slug, "company");
      },

      apiGroups({ url }) {
        return listEntitiesResponse(url, "group");
      },

      apiGroupDetail({ params }) {
        return entityDetailJsonResponse(params.slug, "group");
      },

      apiEducation({ url }) {
        return listEntitiesResponse(url, "education");
      },

      apiEducationDetail({ params }) {
        return entityDetailJsonResponse(params.slug, "education");
      },

      apiPeople({ url }) {
        return listEntitiesResponse(url, "person");
      },

      apiPersonDetail({ params }) {
        return entityDetailJsonResponse(params.slug, "person");
      },

      apiProjects({ url }) {
        return listEntitiesResponse(url, "project");
      },

      apiProjectDetail({ params }) {
        return entityDetailJsonResponse(params.slug, "project");
      },

      apiProducts({ url }) {
        return listEntitiesResponse(url, "product");
      },

      apiProductDetail({ params }) {
        return entityDetailJsonResponse(params.slug, "product");
      },

      apiTechnologies({ url }) {
        return listEntitiesResponse(url, "technology");
      },

      apiTechnologyDetail({ params }) {
        return entityDetailJsonResponse(params.slug, "technology");
      },

      async apiEvents({ url }) {
        const sp = url.searchParams;
        const page = parsePaginationParams(sp, 20, 100);
        const all = await client.queryEvents({
          affiliation: resolveAffiliationParam(sp),
          entitySlug:
            sp.get("entity")?.trim() || sp.get("org")?.trim() || undefined,
          tag: sp.get("tag")?.trim() || undefined,
          upcomingOnly: parseBoolParam(sp.get("upcoming")),
          limit: 2000,
        });
        const paged = paginateItems(all, page);
        return jsonResponse({
          items: paged.items,
          count: paged.items.length,
          total: paged.total,
          limit: paged.limit,
          offset: paged.offset,
          hasMore: paged.hasMore,
          pagination: {
            total: paged.total,
            limit: paged.limit,
            offset: paged.offset,
            hasMore: paged.hasMore,
          },
        });
      },

      async apiEventDetail({ params }) {
        const slug = (params.slug ?? "").trim().toLowerCase();
        const items = await client.queryEvents({ limit: 500 });
        const item = items.find((e) => e.event_slug === slug);
        if (!item) return jsonResponse({ error: "Not found" }, 404);
        return jsonResponse({ item });
      },

      async apiNews({ url }) {
        const sp = url.searchParams;
        const page = parsePaginationParams(sp, 20, 100);
        const all = await client.queryNews({
          affiliation: resolveAffiliationParam(sp),
          entitySlug:
            sp.get("entity")?.trim() || sp.get("org")?.trim() || undefined,
          kind: sp.get("kind")?.trim() || undefined,
          tag: sp.get("tag")?.trim() || undefined,
          limit: 2000,
        });
        const paged = paginateItems(all, page);
        return jsonResponse({
          items: paged.items,
          count: paged.items.length,
          total: paged.total,
          limit: paged.limit,
          offset: paged.offset,
          hasMore: paged.hasMore,
          pagination: {
            total: paged.total,
            limit: paged.limit,
            offset: paged.offset,
            hasMore: paged.hasMore,
          },
        });
      },

      async apiNewsDetail({ params }) {
        const slug = (params.slug ?? "").trim().toLowerCase();
        const items = await client.queryNews({ limit: 500 });
        const item = items.find((n) => n.news_slug === slug);
        if (!item) return jsonResponse({ error: "Not found" }, 404);
        return jsonResponse({ item });
      },

      apiOperations() {
        const operations = Object.values(HARBOUR_OPERATIONS);
        return jsonResponse({
          operations,
          count: operations.length,
        });
      },

      rssAll({ url }) {
        return buildAllRssResponse(url);
      },

      feedRss({ url }) {
        return buildAllRssResponse(url);
      },

      async rssJobs({ url }) {
        const sp = url.searchParams;
        const affiliation = resolveAffiliationParam(sp);
        const items = await client.queryJobs({
          affiliation,
          entitySlug:
            sp.get("entity")?.trim() || sp.get("org")?.trim() || undefined,
          tag: sp.get("tag")?.trim() || undefined,
          status: "published",
          limit: parseLimit(sp.get("limit")) ?? 100,
        });
        const suffix = affiliation ? ` (${affiliation})` : "";
        return rssResponse(
          renderRssXml(
            {
              title: `Silicon Harbour Jobs${suffix}`,
              link: `${url.origin}/jobs`,
              description: `Active tech jobs in Newfoundland & Labrador${suffix}.`,
              selfUrl: url.href,
            },
            items.map((job) => ({
              title: `${job.job_title} - ${job.entity_name}`,
              link: job.job_url ?? `${url.origin}/jobs/${job.job_id}`,
              guid: `harbour:job:${job.job_id}`,
              description: [job.entity_name, job.department, job.workplace_type]
                .filter(Boolean)
                .join(" · "),
              pubDate: toRssDate(job.posted_at),
              categories: [...job.affiliations, ...job.tags],
            })),
          ),
        );
      },

      async rssEvents({ url }) {
        const sp = url.searchParams;
        const affiliation = resolveAffiliationParam(sp);
        const items = await client.queryEvents({
          affiliation,
          entitySlug:
            sp.get("entity")?.trim() || sp.get("org")?.trim() || undefined,
          tag: sp.get("tag")?.trim() || undefined,
          upcomingOnly: parseBoolParam(sp.get("upcoming")),
          limit: parseLimit(sp.get("limit")) ?? 100,
        });
        return rssResponse(
          renderRssXml(
            {
              title: "Silicon Harbour Events",
              link: `${url.origin}/events`,
              description: "Tech community events in Newfoundland & Labrador.",
              selfUrl: url.href,
            },
            items.map((ev) => ({
              title: ev.event_title,
              link: ev.event_url ?? `${url.origin}/events/${ev.event_slug}`,
              guid: `harbour:event:${ev.event_id}`,
              description: [ev.organizer_name, ev.event_location]
                .filter(Boolean)
                .join(" · "),
              pubDate: toRssDate(ev.starts_at),
              categories: ev.tags,
            })),
          ),
        );
      },

      async rssNews({ url }) {
        const sp = url.searchParams;
        const affiliation = resolveAffiliationParam(sp);
        const items = await client.queryNews({
          affiliation,
          entitySlug:
            sp.get("entity")?.trim() || sp.get("org")?.trim() || undefined,
          kind: sp.get("kind")?.trim() || undefined,
          tag: sp.get("tag")?.trim() || undefined,
          limit: parseLimit(sp.get("limit")) ?? 100,
        });
        return rssResponse(
          renderRssXml(
            {
              title: "Silicon Harbour News",
              link: `${url.origin}/news`,
              description: "Tech community news in Newfoundland & Labrador.",
              selfUrl: url.href,
            },
            items.map((n) => ({
              title: n.news_title,
              link: n.news_url ?? `${url.origin}/news/${n.news_slug}`,
              guid: `harbour:news:${n.news_id}`,
              description: [n.entity_name, n.news_kind]
                .filter(Boolean)
                .join(" · "),
              pubDate: toRssDate(n.published_at),
              categories: [n.news_kind, ...n.tags],
            })),
          ),
        );
      },

      async jobsRss({ url }) {
        const sp = url.searchParams;
        const affiliation = resolveAffiliationParam(sp);
        const items = await client.queryJobs({
          affiliation,
          entitySlug:
            sp.get("entity")?.trim() || sp.get("org")?.trim() || undefined,
          tag: sp.get("tag")?.trim() || undefined,
          status: "published",
          limit: parseLimit(sp.get("limit")) ?? 100,
        });
        return rssResponse(
          renderRssXml(
            {
              title: "Silicon Harbour Jobs",
              link: `${url.origin}/jobs`,
              description: "Active tech jobs in Newfoundland & Labrador.",
              selfUrl: url.href,
            },
            items.map((job) => ({
              title: `${job.job_title} - ${job.entity_name}`,
              link: job.job_url ?? `${url.origin}/jobs`,
              guid: `harbour:job:${job.job_id}`,
              description: [job.entity_name, job.department, job.workplace_type]
                .filter(Boolean)
                .join(" · "),
              pubDate: toRssDate(job.posted_at),
              categories: [...job.affiliations, ...job.tags],
            })),
          ),
        );
      },

      async eventsRss({ url }) {
        const sp = url.searchParams;
        const affiliation = resolveAffiliationParam(sp);
        const items = await client.queryEvents({
          affiliation,
          entitySlug:
            sp.get("entity")?.trim() || sp.get("org")?.trim() || undefined,
          tag: sp.get("tag")?.trim() || undefined,
          upcomingOnly: parseBoolParam(sp.get("upcoming")),
          limit: parseLimit(sp.get("limit")) ?? 100,
        });
        return rssResponse(
          renderRssXml(
            {
              title: "Silicon Harbour Events",
              link: `${url.origin}/events`,
              description: "Tech community events in Newfoundland & Labrador.",
              selfUrl: url.href,
            },
            items.map((ev) => ({
              title: ev.event_title,
              link: ev.event_url ?? `${url.origin}/events/${ev.event_slug}`,
              guid: `harbour:event:${ev.event_id}`,
              description: [ev.organizer_name, ev.event_location]
                .filter(Boolean)
                .join(" · "),
              pubDate: toRssDate(ev.starts_at),
              categories: ev.tags,
            })),
          ),
        );
      },

      async newsRss({ url }) {
        const sp = url.searchParams;
        const affiliation = resolveAffiliationParam(sp);
        const items = await client.queryNews({
          affiliation,
          entitySlug:
            sp.get("entity")?.trim() || sp.get("org")?.trim() || undefined,
          kind: sp.get("kind")?.trim() || undefined,
          tag: sp.get("tag")?.trim() || undefined,
          limit: parseLimit(sp.get("limit")) ?? 100,
        });
        return rssResponse(
          renderRssXml(
            {
              title: "Silicon Harbour News",
              link: `${url.origin}/news`,
              description: "Tech community news in Newfoundland & Labrador.",
              selfUrl: url.href,
            },
            items.map((n) => ({
              title: n.news_title,
              link: n.news_url ?? `${url.origin}/news/${n.news_slug}`,
              guid: `harbour:news:${n.news_id}`,
              description: [n.entity_name, n.news_kind]
                .filter(Boolean)
                .join(" · "),
              pubDate: toRssDate(n.published_at),
              categories: [n.news_kind, ...n.tags],
            })),
          ),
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
  const bucket = env.MEDIA_BUCKET;
  const media: HarbourMediaDeps | undefined = bucket
    ? {
        async get(key) {
          const obj = await bucket.get(key);
          if (!obj) return null;
          return {
            body: obj.body,
            contentType:
              obj.httpMetadata?.contentType ?? "application/octet-stream",
          };
        },
        async put(key, body, contentType) {
          await bucket.put(key, body, {
            httpMetadata: { contentType },
          });
        },
        async list() {
          const assets: HarbourMediaAsset[] = [];
          let cursor: string | undefined;
          for (let page = 0; page < 10; page += 1) {
            const listed = await bucket.list({
              prefix: HARBOUR_MEDIA_PREFIX,
              cursor,
              limit: 500,
            });
            for (const obj of listed.objects) {
              assets.push({
                key: obj.key,
                url: harbourMediaUrlForKey(obj.key),
                size: obj.size,
                uploadedAt: obj.uploaded.getTime(),
                contentType:
                  obj.httpMetadata?.contentType ?? "application/octet-stream",
              });
            }
            if (!listed.truncated || !listed.cursor) break;
            cursor = listed.cursor;
          }
          return assets.toSorted((a, b) => b.uploadedAt - a.uploadedAt);
        },
        async delete(key) {
          await bucket.delete(key);
        },
      }
    : undefined;

  return createHarbourRouter(
    getHarbourOrbStub(env),
    {
      getSession:
        getSession ??
        ((req) => readSessionFromRequest(req, getSessionSecret(env))),
      getSessionSecret: () => getSessionSecret(env),
      getAuthOrigin: (url) => buildSubdomainOrigin(url, env, "auth"),
    },
    {
      fetchAnalytics: (days = 14) =>
        fetchSiteAnalyticsFromTelemetry(env, "siliconharbour", days),
      media,
    },
  ).fetch(request);
}
