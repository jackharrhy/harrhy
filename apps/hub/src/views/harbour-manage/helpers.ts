import {
  getHarbourEntityAccessPolicy,
  type HarbourEntityAccessPolicy,
} from "@harrhy/spec/rebac";
import type { AnalyticsSummaryData } from "@harrhy/ui/analytics";
import type { StudioNavSection } from "@harrhy/ui/studio";
import type { RemixNode } from "remix/component";
import type {
  HarbourJobEvent,
  HarbourJobState,
} from "../../orbs/harbour-job.machine.gen.ts";
import type {
  EnrichedHarbourEntity,
  HarbourActorCapabilities,
  HarbourManageSnapshot,
  HarbourMediaAsset,
} from "../../orbs/harbour/store/index.ts";
import type { HarbourBadgeTone } from "./styles.ts";

export type HarbourManageTab =
  | "overview"
  | "jobs"
  | "entities"
  | "events"
  | "news"
  | "media"
  | "imports"
  | "access"
  | "analytics"
  | "audit";

export type HarbourPortalTab =
  | "jobs"
  | "events"
  | "members"
  | "affiliations"
  | "profile"
  | "team"
  | "audit";

export interface HarbourManagePageProps {
  actorDid: string;
  actorHandle?: string;
  activeTab: HarbourManageTab | HarbourPortalTab;
  /** When set, renders the focused `/manage/:slug` portal for this entity. */
  portalEntity?: EnrichedHarbourEntity;
  jobStatusFilter?: HarbourJobState;
  /** Optional channel/status filter used on the Activity (audit) tab. */
  statusFilter?: string;
  memberFilter?: "members" | "non-members" | "all";
  mediaFilter?: string;
  entityKindFilter?: string;
  searchQuery?: string;
  /** 1-based page number for paginated list tabs. */
  page?: number;
  editId?: string;
  isNew?: boolean;
  selectedEntityId?: string;
  notice?: string | null;
  error?: string | null;
  snapshot: HarbourManageSnapshot;
  analytics?: AnalyticsSummaryData | null;
  mediaAssets?: HarbourMediaAsset[];
  /** Optional overrides so the UI Showcase prototype renders the exact same component on fixture data. */
  basePath?: string;
  adminBasePath?: string;
  actionPath?: string;
  portalHrefForEntity?: (slug: string) => string;
  extraQueryParams?: Record<string, string>;
  topRightSlot?: RemixNode;
  extraNavSections?: readonly StudioNavSection[];
  footerLabel?: string;
  liveSiteHref?: string;
  /** Optional display-name lookup for portal members (used in preview/prototype mode). */
  memberDirectory?: Record<string, { name: string; contact: string }>;
  /** Incoming request URL used for the top-left domain switcher. */
  requestUrl?: URL;
  /** Superadmin-only live "View as" account switcher state. */
  viewAs?: {
    activeDid: string | null;
    activeLabel: string | null;
    returnTo: string;
    options: ReadonlyArray<{ did: string; label: string; portalSlug?: string }>;
  };
}

export type HarbourHrefBuilder = (
  overrides: Record<string, string | undefined>,
) => string;

export interface PaginatedSlice<T> {
  readonly items: readonly T[];
  readonly page: number;
  readonly pageSize: number;
  readonly totalItems: number;
  readonly totalPages: number;
  readonly startIndex: number;
  readonly endIndex: number;
}

export function parsePageParam(raw: string | null | undefined): number {
  if (!raw) return 1;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 1;
  return parsed;
}

export function paginateItems<T>(
  allItems: readonly T[],
  rawPage: number | undefined,
  pageSize: number,
): PaginatedSlice<T> {
  const totalItems = allItems.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const requested =
    typeof rawPage === "number" && Number.isFinite(rawPage)
      ? Math.floor(rawPage)
      : 1;
  const page = Math.min(Math.max(1, requested), totalPages);
  const start = (page - 1) * pageSize;
  const items = allItems.slice(start, start + pageSize);
  return {
    items,
    page,
    pageSize,
    totalItems,
    totalPages,
    startIndex: totalItems === 0 ? 0 : start + 1,
    endIndex: totalItems === 0 ? 0 : start + items.length,
  };
}

export function normalizeTabKind(k: string): string {
  return k;
}

const ENTITY_KIND_LABELS: Record<string, string> = {
  company: "Company",
  group: "Group",
  education: "Education",
  person: "Person",
  product: "Product",
  project: "Project",
  technology: "Technology",
};

export const TECH_CATEGORY_OPTIONS: ReadonlyArray<readonly [string, string]> = [
  ["languages", "Languages"],
  ["frontend", "Frontend"],
  ["backend", "Backend"],
  ["databases", "Databases"],
  ["cloud", "Cloud & Hosting"],
  ["devops", "DevOps & Tooling"],
  ["mobile", "Mobile"],
  ["data-ai", "Data & AI"],
  ["design", "Design"],
  ["hardware", "Hardware & IoT"],
  ["other", "Other"],
];

export const TECH_CATEGORY_SLUGS = new Set(
  TECH_CATEGORY_OPTIONS.map(([s]) => s),
);

export function describeEntityAccessPolicy(
  policy: HarbourEntityAccessPolicy,
): string {
  const parts: string[] = ["Profile"];
  if (policy.manageCompanies) parts.push("Member companies");
  if (policy.reviewMemberJobs) parts.push("Job review queue");
  if (policy.manageJobs) parts.push("Jobs");
  if (policy.manageEvents) parts.push("Events");
  if (policy.manageAffiliations) parts.push("Affiliations");
  if (policy.manageTeam) parts.push("Team");
  return parts.join(" · ");
}

export const JOB_STATUS_LABELS: Record<HarbourJobState, string> = {
  pending: "Needs Review",
  published: "Published",
  hidden: "Hidden",
  rejected: "Rejected",
  blocked: "Blocked",
  archived: "Archived",
};

export const JOB_STATUSES: ReadonlyArray<HarbourJobState> = [
  "pending",
  "published",
  "hidden",
  "rejected",
  "blocked",
  "archived",
];

export const ENTITY_KIND_TABS: ReadonlyArray<readonly [string, string]> = [
  ["company", "Companies"],
  ["group", "Groups"],
  ["education", "Education"],
  ["person", "People"],
  ["product", "Products"],
  ["project", "Projects"],
  ["technology", "Technologies"],
];

export const MODERATION_ACTIONS: ReadonlyArray<{
  event: HarbourJobEvent;
  label: string;
  variant: "primary" | "secondary" | "quiet" | "danger";
}> = [
  { event: "approve", label: "Approve", variant: "primary" },
  { event: "hide", label: "Hide", variant: "quiet" },
  { event: "reject", label: "Reject", variant: "quiet" },
  { event: "block", label: "Block", variant: "danger" },
  { event: "archive", label: "Archive", variant: "quiet" },
  { event: "reopen", label: "Reopen", variant: "secondary" },
];

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  submitPublicJob: "Public job submitted",
  upsertEntity: "Saved listing",
  deleteEntity: "Deleted listing",
  setEntityRelation: "Added member",
  removeEntityRelation: "Removed member",
  setEntityTags: "Updated tags",
  upsertTag: "Saved tag",
  upsertJob: "Saved job",
  moderateJob: "Reviewed job",
  deleteJob: "Deleted job",
  upsertEvent: "Saved event",
  deleteEvent: "Deleted event",
  upsertNewsItem: "Saved news",
  deleteNewsItem: "Deleted news",
  upsertImportSource: "Saved import source",
  recordImportRun: "Ran job import",
  deleteMediaAsset: "Deleted image",
  pruneUnusedMedia: "Pruned unused images",
  grantRole: "Added team member",
  revokeRole: "Removed team member",
  grantCapability: "Enabled site-wide access",
  revokeCapability: "Disabled site-wide access",
};

export function truncateText(text: string, maxLen = 115): string {
  const clean = text.trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen).trimEnd()}…`;
}

export function formatEntityKind(kind: string): string {
  return ENTITY_KIND_LABELS[kind] ?? kind;
}

export function formatRoleLabel(
  capabilities: HarbourActorCapabilities,
): string {
  if (capabilities.isSuperadmin) return "Admin";
  if (capabilities.adminEntityIds.length > 0) return "Organization Admin";
  return "Moderator";
}

export function humanizeIdentifier(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^did:plc:/i, "")
    .replace(/^did:web:/i, "")
    .replace(/^orbitdev/i, "");
  if (!cleaned) return "Member";
  if (cleaned.includes(".") && !cleaned.includes(" ")) {
    const parts = cleaned.split(".").filter(Boolean);
    const tld = parts[parts.length - 1]?.toLowerCase() ?? "";
    const dropTld =
      parts.length >= 2 &&
      ["xyz", "dev", "com", "ca", "org", "net", "io", "social"].includes(tld)
        ? parts.slice(0, -1)
        : parts;
    const nameParts =
      dropTld.length >= 2 &&
      dropTld[dropTld.length - 1]?.toLowerCase() === "bsky"
        ? dropTld.slice(0, -1)
        : dropTld;
    return nameParts
      .join(" ")
      .replace(/[-_]+/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }
  if (/^[a-z0-9]{20,}$/i.test(cleaned)) {
    return "Member";
  }
  return cleaned
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function formatAccountLabel(
  did: string,
  directory?: Record<string, { name: string; contact: string }>,
): { primary: string; secondary?: string } {
  if (did === "public:web") {
    return { primary: "Public submission" };
  }
  const entry = directory?.[did];
  if (entry) return { primary: entry.name, secondary: entry.contact };
  return { primary: humanizeIdentifier(did) };
}

export function formatAuditTargetLabel(
  rawId: string,
  snapshot: HarbourManageSnapshot,
  memberDirectory?: Record<string, { name: string; contact: string }>,
): string {
  const trimmed = rawId.trim();
  if (!trimmed) return "-";

  const entityById = new Map(
    snapshot.entities.map((e) => [e.entity_id, e.entity_name]),
  );
  const resolveEntityName = (id: string) =>
    entityById.get(id) ?? humanizeIdentifier(id);

  // Role grant/revoke tuple: entity:<entityId>#<role>@<subjectDid>
  const roleMatch = /^entity:([^#@]+)#([^@]+)@(.+)$/i.exec(trimmed);
  if (roleMatch) {
    const [, entId = "", role = "", subject = ""] = roleMatch;
    const person = formatAccountLabel(subject, memberDirectory).primary;
    const roleLabel = role === "admin" ? "Admin" : "Moderator";
    return `${resolveEntityName(entId)} · ${roleLabel} (${person})`;
  }

  // Site-wide capability tuple: <cap>@entity:<entityId>#<role> or <cap>@<did>
  const capEntityMatch = /^([^@]+)@entity:([^#]+)#(.+)$/i.exec(trimmed);
  if (capEntityMatch) {
    const [, , entId = "", role = ""] = capEntityMatch;
    const roleLabel = role === "admin" ? "Admin" : "Moderator";
    return `${resolveEntityName(entId)} (${roleLabel})`;
  }
  const capDidMatch = /^([^@]+)@(did:.+)$/i.exec(trimmed);
  if (capDidMatch) {
    const [, , subject = ""] = capDidMatch;
    return formatAccountLabel(subject, memberDirectory).primary;
  }

  // Relation tuple: <entityId>:<relatedEntityId>:<relationKind>
  const relParts = trimmed.split(":");
  if (relParts.length === 3 && !trimmed.startsWith("did:")) {
    const [left = "", right = "", relKind = ""] = relParts;
    return `${resolveEntityName(left)} → ${resolveEntityName(right)} (${relKind})`;
  }

  const entName = entityById.get(trimmed);
  if (entName) return entName;

  const job = snapshot.jobs.find((j) => j.job_id === trimmed);
  if (job) return job.job_title;

  const ev = snapshot.events.find((e) => e.event_id === trimmed);
  if (ev) return ev.event_title;

  const news = snapshot.news.find((n) => n.news_id === trimmed);
  if (news) return news.news_title;

  if (/did:(?:plc|web):/i.test(trimmed)) {
    return trimmed.replace(/did:(?:plc|web):([^\s,;)]+)/gi, (_, id: string) =>
      humanizeIdentifier(id),
    );
  }
  return trimmed;
}

export type AuditChannel = "mcp" | "web" | "scraper" | "public";

export function detectAuditChannel(row: {
  actor_did: string;
  action: string;
  reason?: string | null;
}): AuditChannel {
  const reason = (row.reason ?? "").trim().toLowerCase();
  if (reason.startsWith("[mcp]") || row.actor_did.includes(":mcp")) {
    return "mcp";
  }
  if (row.action === "submitPublicJob" || row.actor_did.startsWith("public:")) {
    return "public";
  }
  if (row.actor_did.startsWith("system:")) {
    return "scraper";
  }
  return "web";
}

export function formatAuditChannelMeta(channel: AuditChannel): {
  label: string;
  tone: HarbourBadgeTone;
} {
  if (channel === "mcp") return { label: "MCP", tone: "purple" };
  if (channel === "public") return { label: "Public", tone: "green" };
  if (channel === "scraper") return { label: "Scraper", tone: "default" };
  return { label: "Web", tone: "default" };
}

export function resolveAuditTargetLinks(
  row: { entity_kind: string; entity_id: string },
  snapshot: HarbourManageSnapshot,
  buildHref: HarbourHrefBuilder,
): { editHref?: string; publicHref?: string } {
  const id = row.entity_id.trim();
  const kind = row.entity_kind.trim().toLowerCase();

  if (kind === "job") {
    const job = snapshot.jobs.find((j) => j.job_id === id);
    if (job) {
      return {
        editHref: buildHref({
          tab: "jobs",
          status: job.job_status,
          edit: job.job_id,
        }),
        publicHref:
          job.job_status === "published"
            ? `/jobs/${encodeURIComponent(job.job_id)}`
            : undefined,
      };
    }
    return {};
  }

  if (kind === "entity" || kind === "relation") {
    const targetId = kind === "relation" ? (id.split(":")[0] ?? id) : id;
    const ent = snapshot.entities.find((e) => e.entity_id === targetId);
    if (ent) {
      const cat =
        ent.entity_kind === "company"
          ? "companies"
          : ent.entity_kind === "group"
            ? "groups"
            : ent.entity_kind === "education"
              ? "education"
              : ent.entity_kind === "person"
                ? "people"
                : ent.entity_kind === "product"
                  ? "products"
                  : ent.entity_kind === "project"
                    ? "projects"
                    : "technologies";
      return {
        editHref: buildHref({
          tab: "entities",
          kind: ent.entity_kind,
          edit: ent.entity_id,
        }),
        publicHref: `/directory/${cat}/${encodeURIComponent(ent.entity_slug)}`,
      };
    }
    return {};
  }

  if (kind === "event") {
    const ev = snapshot.events.find((e) => e.event_id === id);
    if (ev) {
      return {
        editHref: buildHref({ tab: "events", edit: ev.event_id }),
        publicHref: `/events/${encodeURIComponent(ev.event_slug)}`,
      };
    }
    return {};
  }

  if (kind === "news") {
    const item = snapshot.news.find((n) => n.news_id === id);
    if (item) {
      return {
        editHref: buildHref({ tab: "news", edit: item.news_id }),
        publicHref:
          item.news_url || `/news/${encodeURIComponent(item.news_slug)}`,
      };
    }
    return {};
  }

  return {};
}

const parseObj = (raw: string | null | undefined): Record<string, unknown> => {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
};
const fmtAuditValue = (v: unknown): string | undefined => {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v === "string") {
    return v.length > 90 ? `${v.slice(0, 87)}...` : v;
  }
  const s = JSON.stringify(v);
  return s.length > 90 ? `${s.slice(0, 87)}...` : s;
};
export function extractAuditChanges(
  beforeJson: string | null | undefined,
  afterJson: string | null | undefined,
): Array<{ field: string; before?: string; after?: string }> {
  const before = parseObj(beforeJson);
  const after = parseObj(afterJson);
  const keys = Array.from(
    new Set([...Object.keys(before), ...Object.keys(after)]),
  ).filter((k) => !k.endsWith("_at") && k !== "verified_by");

  const changes: Array<{ field: string; before?: string; after?: string }> = [];
  for (const key of keys) {
    const b = fmtAuditValue(before[key]);
    const a = fmtAuditValue(after[key]);
    if (b === a) continue;
    changes.push({ field: key, before: b, after: a });
    if (changes.length >= 8) break;
  }
  return changes;
}

export function sanitizeAuditReason(
  reason: string | null | undefined,
  memberDirectory?: Record<string, { name: string; contact: string }>,
): string {
  if (!reason) return "";
  const cleaned = reason.replace(/^\[mcp\]\s*/i, "").trim();
  if (!cleaned) return "";
  return cleaned.replace(
    /did:(?:plc|web):[^\s,;)]+/gi,
    (did) => formatAccountLabel(did, memberDirectory).primary,
  );
}

export function formatShortDate(ms: number): string {
  try {
    return new Date(ms).toLocaleDateString("en-CA", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return "";
  }
}

export function formatDateTime(ms: number): string {
  try {
    return new Date(ms).toLocaleString("en-CA", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export function toDatetimeLocalValue(ms: number | undefined): string {
  if (!ms || !Number.isFinite(ms)) return "";
  try {
    return new Date(ms).toISOString().slice(0, 16);
  } catch {
    return "";
  }
}

export function getAllowedManageTabs(
  capabilities: HarbourActorCapabilities,
): HarbourManageTab[] {
  const canManageAnything =
    capabilities.isSuperadmin ||
    capabilities.systemCapabilities.length > 0 ||
    capabilities.managedEntityIds.length > 0;
  if (!canManageAnything) return [];

  const isAnyAdmin =
    capabilities.isSuperadmin || capabilities.adminEntityIds.length > 0;

  const allowed: HarbourManageTab[] = ["overview", "jobs", "entities"];
  if (
    capabilities.canManageEvents ||
    capabilities.managedEntityIds.length > 0
  ) {
    allowed.push("events");
  }
  if (capabilities.canManageNews || capabilities.managedEntityIds.length > 0) {
    allowed.push("news");
  }
  if (capabilities.canManageEntities) {
    allowed.push("media");
  }
  if (capabilities.canManageImports) {
    allowed.push("imports");
  }
  if (isAnyAdmin) {
    allowed.push("access");
  }
  if (capabilities.canReadAnalytics) {
    allowed.push("analytics");
  }
  allowed.push("audit");
  return allowed;
}

export function resolveActiveManageTab(
  requested: string | null | undefined,
  capabilities: HarbourActorCapabilities,
): HarbourManageTab {
  const allowed = getAllowedManageTabs(capabilities);
  if (allowed.length === 0) return "overview";
  const raw = requested?.trim().toLowerCase() ?? "overview";
  if (allowed.includes(raw as HarbourManageTab)) {
    return raw as HarbourManageTab;
  }
  return allowed[0]!;
}

export function getAllowedPortalTabs(
  portalEntity: EnrichedHarbourEntity,
  snapshot: HarbourManageSnapshot,
): HarbourPortalTab[] {
  const isPortalAdmin =
    snapshot.capabilities.isSuperadmin ||
    snapshot.capabilities.adminEntityIds.includes(portalEntity.entity_id);
  const policy = getHarbourEntityAccessPolicy(portalEntity.entity_kind);
  const allowed: HarbourPortalTab[] = [];
  if (policy.reviewMemberJobs || policy.manageJobs) allowed.push("jobs");
  if (policy.manageEvents) allowed.push("events");
  if (isPortalAdmin && policy.manageCompanies) allowed.push("members");
  if (isPortalAdmin && policy.manageAffiliations) allowed.push("affiliations");
  if (isPortalAdmin && policy.editSelf) allowed.push("profile");
  if (isPortalAdmin && policy.manageTeam) allowed.push("team");
  allowed.push("audit");
  return allowed.length > 0 ? allowed : ["profile"];
}

export function resolveActivePortalTab(
  requested: string | null | undefined,
  portalEntity: EnrichedHarbourEntity,
  snapshot: HarbourManageSnapshot,
): HarbourPortalTab {
  const allowed = getAllowedPortalTabs(portalEntity, snapshot);
  const normalized = requested?.trim().toLowerCase() ?? allowed[0] ?? "profile";
  if (allowed.includes(normalized as HarbourPortalTab)) {
    return normalized as HarbourPortalTab;
  }
  return allowed[0]!;
}

export function jobStatusBadgeTone(status: HarbourJobState): HarbourBadgeTone {
  switch (status) {
    case "published":
      return "success";
    case "pending":
    case "hidden":
      return "warning";
    case "rejected":
    case "blocked":
      return "danger";
    case "archived":
      return "muted";
  }
}

export function workplaceBadgeTone(workplace: string): HarbourBadgeTone {
  const lower = workplace.toLowerCase();
  if (lower.includes("remote")) return "remote";
  if (lower.includes("hybrid")) return "hybrid";
  if (lower.includes("on-site") || lower.includes("onsite")) return "onsite";
  return "soft";
}

export function auditActionBadgeTone(action: string): HarbourBadgeTone {
  if (
    action.startsWith("delete") ||
    action.startsWith("revoke") ||
    action === "removeEntityRelation"
  ) {
    return "danger";
  }
  if (action === "submitPublicJob") {
    return "warning";
  }
  if (
    action === "moderateJob" ||
    action.startsWith("grant") ||
    action === "recordImportRun"
  ) {
    return "default";
  }
  return "soft";
}

export function resolveImageSrc(raw: string | null | undefined): string | null {
  if (!raw) return null;
  if (
    raw.startsWith("http://") ||
    raw.startsWith("https://") ||
    raw.startsWith("/")
  ) {
    return raw;
  }
  return null;
}
