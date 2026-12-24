import {
  renderAnalyticsBody,
  type AnalyticsSummaryData,
} from "@harrhy/ui/analytics";
import {
  Button,
  ButtonLink,
  Field,
  Heading,
  Input,
  Notice,
  Text,
  Textarea,
} from "@harrhy/ui/native";
import {
  renderStudioShell,
  STUDIO_VIEW_TRANSITION_CSS,
  studioBodyStyles,
  StudioEditorDialog,
  studioFooterLinkStyles,
  studioSidebarFooterRowStyles,
  StudioMainPane,
  StudioSidebarNav,
  studioTopCrumbStyles,
  studioTopSlashStyles,
  type StudioNavSection,
} from "@harrhy/ui/studio";
import {
  extendTheme,
  harbourTheme,
  themeRoot,
  themeStyles,
  tokens,
} from "@harrhy/ui/theme";
import {
  getHarbourEntityAccessPolicy,
  type HarbourEntityAccessPolicy,
} from "@harrhy/orbit/rebac";
import { css, type Handle, type RemixNode } from "remix/component";
import {
  formatTechCategory,
  getBundledTechIconSrc,
  TECH_CATEGORY_META,
} from "../lib/harbour-tech-icons.ts";
import {
  transitionHarbourJob,
  type HarbourJobEvent,
  type HarbourJobState,
} from "../orbs/harbour-job.machine.gen.ts";
import {
  type EnrichedHarbourEntity,
  type EnrichedHarbourJob,
  type HarbourActorCapabilities,
  type HarbourManageSnapshot,
} from "../orbs/harbour-store.ts";
import type { HarbourMediaAsset } from "../routers/harbour.ts";
import { HarbourImageField } from "./harbour-media-cropper.tsx";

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
  memberFilter?: "members" | "non-members" | "all";
  mediaFilter?: string;
  entityKindFilter?: string;
  searchQuery?: string;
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
  /** Superadmin-only live "View as" account switcher state. */
  viewAs?: {
    activeDid: string | null;
    activeLabel: string | null;
    returnTo: string;
    options: ReadonlyArray<{ did: string; label: string; portalSlug?: string }>;
  };
}

const compactHarbourTheme = extendTheme(harbourTheme, {
  canvas: "oklch(0.985 0.005 264)",
  surface: "#ffffff",
  elevated: "oklch(0.953534 0.021948 263.192)",
  ink: "oklch(0.24 0.045 265)",
  muted: "oklch(0.47 0.04 265)",
  border: "oklch(0.88 0.025 265)",
  hoverSurface: "oklch(0.953534 0.021948 263.192)",
  selectedSurface: "oklch(0.905198 0.04555 264.925)",
  selectedInk: "oklch(0.444163 0.191072 265.855)",
  accent: "oklch(0.491771 0.2018 266.128)",
  onAccent: "#ffffff",
  focus: "oklch(0.554761 0.19316 267.205)",
  danger: "#dc2626",
  onDanger: "#ffffff",
  dangerSurface: "#fef2f2",
  success: "#15803d",
  successSurface: "#f0fdf4",
  space: "0.75rem",
  field: {
    gap: "0.38rem",
  },
  label: {
    size: "0.8125rem",
    weight: "600",
  },
  control: {
    border: "oklch(0.80 0.038 265)",
    height: "2.15rem",
    padding: "0.38rem 0.65rem",
    textSize: "0.85rem",
    radius: "0",
    shadow: "none",
  },
  button: {
    border: "transparent",
    primaryBorder: "transparent",
    height: "2.15rem",
    padding: "0.38rem 0.85rem",
    textSize: "0.82rem",
    weight: "600",
    shadow: "none",
  },
  panel: {
    radius: "0",
    padding: "1.2rem 1.35rem",
  },
  table: {
    border: "oklch(0.88 0.025 265)",
    surface: "#ffffff",
    containerSurface: "#ffffff",
    header: "oklch(0.953534 0.021948 263.192)",
    textSize: "0.85rem",
    headerTextSize: "0.76rem",
    cellPadding: "0.78rem 1.15rem",
  },
  popup: { radius: "0" },
  option: { radius: "0" },
});

const STUDIO_RESET_CSS = `
*, *::before, *::after { box-sizing: border-box; border-radius: 0 !important; }
html { -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; }
::selection {
  background: oklch(0.905198 0.04555 264.925);
  color: oklch(0.326882 0.138556 266.431);
}
:root, body {
  --hui-radius-sm: 0px;
  --hui-radius-md: 0px;
  --hui-radius-lg: 0px;
  --hui-font-body: var(--hui-font-ui);
  --sh-heading: oklch(0.444163 0.191072 265.855);
  --sh-primary: oklch(0.491771 0.2018 266.128);
  --sh-soft: oklch(0.953534 0.021948 263.192);
  --sh-tint: oklch(0.905198 0.04555 264.925);
  --sh-line-hover: oklch(0.687251 0.155366 269.728);
}
main > div {
  padding: 1.5rem 1.75rem 3.5rem !important;
}
@media (max-width: 52rem) {
  main > div {
    padding: 1.15rem 1rem 2.75rem !important;
  }
}
main > div > div {
  gap: 1.5rem !important;
}
aside nav a {
  border: none !important;
  padding: 0.48rem 0.75rem !important;
  font-size: 0.86rem !important;
}
aside nav a[aria-current="page"] {
  background: var(--sh-soft) !important;
  color: var(--sh-heading) !important;
  box-shadow: inset 3px 0 0 var(--hui-accent) !important;
  font-weight: 600 !important;
}
aside nav a:hover:not([aria-current="page"]) {
  background: var(--sh-soft) !important;
  color: var(--hui-ink) !important;
}
aside nav a [data-tone] {
  border: none !important;
  background: var(--sh-tint) !important;
  color: var(--sh-heading) !important;
  font-family: var(--hui-font-ui) !important;
  font-weight: 600 !important;
  font-size: 0.72rem !important;
  padding: 0.1rem 0.42rem !important;
  font-variant-numeric: tabular-nums !important;
}
aside nav a [data-tone="accent"] {
  background: #fef3c7 !important;
  color: #b45309 !important;
}
button[data-variant="primary"], a[data-variant="primary"] {
  background-color: var(--sh-primary) !important;
  color: #ffffff !important;
  border-color: transparent !important;
}
button[data-variant="primary"]:hover:not(:disabled),
a[data-variant="primary"]:hover:not([aria-disabled="true"]) {
  background-color: var(--sh-heading) !important;
  color: #ffffff !important;
  filter: none !important;
}
button[data-variant="secondary"], a[data-variant="secondary"] {
  background-color: var(--sh-soft) !important;
  color: var(--sh-heading) !important;
  border-color: transparent !important;
}
button[data-variant="secondary"]:hover:not(:disabled),
a[data-variant="secondary"]:hover:not([aria-disabled="true"]) {
  background-color: var(--sh-tint) !important;
  color: oklch(0.384046 0.16601 266.154) !important;
  filter: none !important;
}
button[data-variant="quiet"], a[data-variant="quiet"] {
  background-color: transparent !important;
  color: var(--hui-muted) !important;
  border-color: transparent !important;
}
button[data-variant="quiet"]:hover:not(:disabled),
a[data-variant="quiet"]:hover:not([aria-disabled="true"]) {
  background-color: var(--sh-soft) !important;
  color: var(--sh-heading) !important;
  filter: none !important;
}
button[data-variant="danger"], a[data-variant="danger"] {
  background-color: #dc2626 !important;
  color: #ffffff !important;
  border-color: transparent !important;
}
button[data-variant="danger"]:hover:not(:disabled),
a[data-variant="danger"]:hover:not([aria-disabled="true"]) {
  background-color: #b91c1c !important;
  color: #ffffff !important;
  filter: none !important;
}
[data-sh-actions] button[data-variant],
[data-sh-actions] a[data-variant] {
  min-height: 1.85rem !important;
  padding: 0.24rem 0.65rem !important;
  font-size: 0.78rem !important;
  white-space: nowrap !important;
}
input:focus-visible, select:focus-visible, textarea:focus-visible {
  outline: 2px solid oklch(0.554761 0.19316 267.205) !important;
  outline-offset: -1px !important;
  border-color: oklch(0.554761 0.19316 267.205) !important;
}
section[role="dialog"] {
  box-shadow: 0 18px 44px oklch(0.24 0.045 265 / 0.18) !important;
}
section[role="dialog"] > div:first-child {
  background: var(--sh-soft) !important;
  padding: 0.85rem 1.2rem !important;
}
section[role="dialog"] > div:last-child {
  padding: 1.15rem 1.2rem 1.25rem !important;
}
section[role="dialog"] h2 {
  color: var(--sh-heading) !important;
  font-size: 1.02rem !important;
}
section[role="dialog"] > div:first-child p {
  font-family: var(--hui-font-ui) !important;
  font-size: 0.8rem !important;
}
section > div > strong,
section > div > div > strong {
  color: var(--sh-heading) !important;
  font-family: var(--hui-font-display) !important;
  font-size: 0.9rem !important;
}
svg rect {
  rx: 0px !important;
  ry: 0px !important;
}
div[data-tone="success"] {
  background: #f0fdf4 !important;
  border-color: #bbf7d0 !important;
  color: #15803d !important;
}
div[data-tone="danger"] {
  background: #fef2f2 !important;
  border-color: #fecaca !important;
  color: #b91c1c !important;
}
div[data-tone="neutral"] {
  background: var(--sh-soft) !important;
  border-color: var(--hui-border) !important;
  color: var(--sh-heading) !important;
}
/* Silicon Harbour @harrhy/prose rich editor + WikiLink picker */
.sh-prose-wrap {
  position: relative;
  border: 1px solid var(--hui-control-border);
  background: var(--hui-surface);
}
.sh-prose-wrap:focus-within {
  border-color: var(--hui-accent);
}
.sh-prose-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.25rem;
  padding: 0.35rem 0.5rem;
  border-bottom: 1px solid var(--hui-border);
  background: var(--sh-soft);
}
.sh-prose-btn {
  appearance: none;
  border: 1px solid transparent;
  background: transparent;
  color: var(--hui-ink);
  font-family: var(--hui-font-ui);
  font-size: 0.76rem;
  font-weight: 600;
  padding: 0.22rem 0.5rem;
  cursor: pointer;
  line-height: 1.3;
}
.sh-prose-btn:hover {
  background: var(--sh-tint);
  color: var(--sh-heading);
}
.sh-prose-btn-wiki {
  margin-left: auto;
  background: var(--hui-surface);
  border-color: var(--hui-border);
  color: var(--sh-heading);
}
.sh-prose-btn-wiki:hover {
  border-color: var(--hui-accent);
  background: var(--sh-tint);
}
.sh-prose-surface .ProseMirror {
  outline: none;
  padding: 0.65rem 0.75rem;
  font-size: 0.88rem;
  line-height: 1.55;
  color: var(--hui-ink);
  min-height: 7rem;
}
.sh-prose-surface .ProseMirror p {
  margin: 0 0 0.55rem;
}
.sh-prose-surface .ProseMirror p:last-child {
  margin-bottom: 0;
}
.sh-prose-surface .ProseMirror p.is-editor-empty:first-child::before {
  content: attr(data-placeholder);
  float: left;
  color: var(--hui-muted);
  pointer-events: none;
  height: 0;
}
.sh-prose-surface .ProseMirror ul,
.sh-prose-surface .ProseMirror ol {
  margin: 0.35rem 0 0.55rem 1.25rem;
  padding: 0;
}
.sh-prose-surface .ProseMirror code {
  font-family: var(--hui-font-mono);
  font-size: 0.84em;
  background: var(--sh-soft);
  padding: 0.08rem 0.3rem;
}
.sh-prose-surface .prose-wikilink {
  display: inline-block;
  background: var(--sh-tint);
  color: var(--sh-heading);
  padding: 0.04rem 0.42rem;
  font-weight: 500;
  text-decoration: none;
  cursor: pointer;
}
.sh-prose-surface .prose-wikilink:hover {
  background: var(--hui-accent);
  color: #fff;
}
.sh-wiki-popover {
  position: fixed;
  z-index: 9999;
  width: 17rem;
  max-width: calc(100vw - 1.5rem);
  background: var(--hui-surface);
  border: 1px solid var(--hui-border);
  box-shadow: 0 6px 20px rgba(15, 23, 42, 0.14);
  display: flex;
  flex-direction: column;
}
.sh-wiki-results {
  max-height: 11.5rem;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
}
.sh-wiki-item {
  appearance: none;
  border: none;
  border-bottom: 1px solid var(--hui-border);
  background: transparent;
  padding: 0.36rem 0.6rem;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  text-align: left;
  cursor: pointer;
  font-family: var(--hui-font-ui);
  font-size: 0.81rem;
  color: var(--hui-ink);
}
.sh-wiki-item:last-child {
  border-bottom: none;
}
.sh-wiki-item:hover,
.sh-wiki-item[data-active="true"] {
  background: var(--sh-soft);
  color: var(--sh-heading);
}
.sh-wiki-kind {
  font-size: 0.7rem;
  padding: 0.08rem 0.38rem;
  background: var(--sh-tint);
  color: var(--sh-heading);
  text-transform: capitalize;
  flex-shrink: 0;
}
/* Type-aware tag multi-select combobox */
.sh-tag-wrap {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35rem;
  min-height: 2.35rem;
  padding: 0.32rem 0.5rem;
  border: 1px solid var(--hui-control-border);
  background: var(--hui-surface);
  cursor: text;
}
.sh-tag-wrap:focus-within {
  border-color: var(--hui-accent);
}
.sh-tag-chip {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.14rem 0.45rem;
  background: var(--sh-tint);
  color: var(--sh-heading);
  font-size: 0.78rem;
  font-weight: 500;
  line-height: 1.3;
}
.sh-tag-chip-rm {
  appearance: none;
  border: none;
  background: transparent;
  color: var(--sh-heading);
  font-size: 0.85rem;
  line-height: 1;
  padding: 0;
  cursor: pointer;
  opacity: 0.7;
}
.sh-tag-chip-rm:hover {
  opacity: 1;
}
.sh-tag-entry {
  flex: 1 1 8rem;
  min-width: 6rem;
  border: none !important;
  outline: none !important;
  box-shadow: none !important;
  background: transparent !important;
  padding: 0.14rem 0.2rem !important;
  font-size: 0.84rem;
  font-family: var(--hui-font-ui);
  color: var(--hui-ink);
}
.sh-tag-entry:focus,
.sh-tag-entry:focus-visible {
  outline: none !important;
  box-shadow: none !important;
  border: none !important;
}
`;

function normalizeTabKind(k: string): string {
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

const TECH_CATEGORY_OPTIONS: ReadonlyArray<readonly [string, string]> = [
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

const TECH_CATEGORY_SLUGS = new Set(TECH_CATEGORY_OPTIONS.map(([s]) => s));

function describeEntityAccessPolicy(policy: HarbourEntityAccessPolicy): string {
  const parts: string[] = ["Profile"];
  if (policy.manageCompanies) parts.push("Member companies");
  if (policy.reviewMemberJobs) parts.push("Job review queue");
  if (policy.manageJobs) parts.push("Jobs");
  if (policy.manageEvents) parts.push("Events");
  if (policy.manageAffiliations) parts.push("Affiliations");
  if (policy.manageTeam) parts.push("Team");
  return parts.join(" · ");
}

const JOB_STATUS_LABELS: Record<HarbourJobState, string> = {
  pending: "Needs Review",
  published: "Published",
  hidden: "Hidden",
  rejected: "Rejected",
  blocked: "Blocked",
  archived: "Archived",
};

const JOB_STATUSES: ReadonlyArray<HarbourJobState> = [
  "pending",
  "published",
  "hidden",
  "rejected",
  "blocked",
  "archived",
];

const ENTITY_KIND_TABS: ReadonlyArray<readonly [string, string]> = [
  ["company", "Companies"],
  ["group", "Groups"],
  ["education", "Education"],
  ["person", "People"],
  ["product", "Products"],
  ["project", "Projects"],
  ["technology", "Technologies"],
];

const MODERATION_ACTIONS: ReadonlyArray<{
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

const AUDIT_ACTION_LABELS: Record<string, string> = {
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

function truncateText(text: string, maxLen = 115): string {
  const clean = text.trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen).trimEnd()}…`;
}

function formatEntityKind(kind: string): string {
  return ENTITY_KIND_LABELS[kind] ?? kind;
}

function formatRoleLabel(capabilities: HarbourActorCapabilities): string {
  if (capabilities.isSuperadmin) return "Admin";
  if (capabilities.adminEntityIds.length > 0) return "Organization Admin";
  return "Moderator";
}

function humanizeIdentifier(raw: string): string {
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
      dropTld.length >= 2 && dropTld[dropTld.length - 1]?.toLowerCase() === "bsky"
        ? dropTld.slice(0, -1)
        : dropTld;
    return nameParts
      .join(" ")
      .replace(/[-_]+/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .replace(/\btechnl\b/gi, "techNL");
  }
  if (/^[a-z0-9]{20,}$/i.test(cleaned)) {
    return "Member";
  }
  return cleaned
    .replace(/[-_]+/g, " ")
    .replace(/\btechnl\b/gi, "techNL")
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

function formatAuditTargetLabel(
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

type AuditChannel = "mcp" | "web" | "scraper" | "public";

function detectAuditChannel(row: {
  actor_did: string;
  action: string;
  reason?: string | null;
}): AuditChannel {
  const reason = (row.reason ?? "").trim().toLowerCase();
  if (reason.startsWith("[mcp]") || row.actor_did.includes(":mcp")) {
    return "mcp";
  }
  if (
    row.action === "submitPublicJob" ||
    row.actor_did.startsWith("public:")
  ) {
    return "public";
  }
  if (row.actor_did.startsWith("system:")) {
    return "scraper";
  }
  return "web";
}

function formatAuditChannelMeta(channel: AuditChannel): {
  label: string;
  tone: "purple" | "green" | "default";
} {
  if (channel === "mcp") return { label: "MCP", tone: "purple" };
  if (channel === "public") return { label: "Public", tone: "green" };
  if (channel === "scraper") return { label: "Scraper", tone: "default" };
  return { label: "Web", tone: "default" };
}

function resolveAuditTargetLinks(
  row: { entity_kind: string; entity_id: string },
  snapshot: HarbourManageSnapshot,
  buildHref: (params: Record<string, string | undefined>) => string,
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

function extractAuditChanges(
  beforeJson: string | null | undefined,
  afterJson: string | null | undefined,
): Array<{ field: string; before?: string; after?: string }> {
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
  const before = parseObj(beforeJson);
  const after = parseObj(afterJson);
  const keys = Array.from(
    new Set([...Object.keys(before), ...Object.keys(after)]),
  ).filter((k) => !k.endsWith("_at") && k !== "verified_by");
  const fmt = (v: unknown): string | undefined => {
    if (v === undefined || v === null || v === "") return undefined;
    if (typeof v === "string") {
      return v.length > 90 ? `${v.slice(0, 87)}...` : v;
    }
    const s = JSON.stringify(v);
    return s.length > 90 ? `${s.slice(0, 87)}...` : s;
  };
  const changes: Array<{ field: string; before?: string; after?: string }> = [];
  for (const key of keys) {
    const b = fmt(before[key]);
    const a = fmt(after[key]);
    if (b === a) continue;
    changes.push({ field: key, before: b, after: a });
    if (changes.length >= 8) break;
  }
  return changes;
}

function sanitizeAuditReason(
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

function formatShortDate(ms: number): string {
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

function formatDateTime(ms: number): string {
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

function toDatetimeLocalValue(ms: number | undefined): string {
  if (!ms || !Number.isFinite(ms)) return "";
  try {
    return new Date(ms).toISOString().slice(0, 16);
  } catch {
    return "";
  }
}

function getAllowedManageTabs(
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

function getAllowedPortalTabs(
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

// =============================================================================
// Styles: Silicon Harbour Editorial Studio Aesthetic (0px square corners, harbour blue)
// =============================================================================

type HarbourBadgeTone =
  | "default"
  | "soft"
  | "success"
  | "warning"
  | "danger"
  | "remote"
  | "hybrid"
  | "onsite"
  | "muted";

const harbourBadgeStyles = css({
  display: "inline-flex",
  alignItems: "center",
  whiteSpace: "nowrap",
  padding: "0.16rem 0.48rem",
  fontSize: "0.73rem",
  fontWeight: 500,
  lineHeight: 1.35,
  fontFamily: tokens.font.ui,
  fontVariantNumeric: "tabular-nums",
  border: "none",
  background: "var(--sh-tint)",
  color: "var(--sh-heading)",
  "&[data-sh-badge='soft']": {
    background: "var(--sh-soft)",
    color: "var(--sh-heading)",
  },
  "&[data-sh-badge='success']": {
    background: "#dcfce7",
    color: "#15803d",
  },
  "&[data-sh-badge='warning']": {
    background: "#fef3c7",
    color: "#b45309",
  },
  "&[data-sh-badge='danger']": {
    background: "#fee2e2",
    color: "#b91c1c",
  },
  "&[data-sh-badge='remote']": {
    background: "#f3e8ff",
    color: "#7e22ce",
  },
  "&[data-sh-badge='hybrid']": {
    background: "#ffedd5",
    color: "#c2410c",
  },
  "&[data-sh-badge='onsite']": {
    background: "#dbeafe",
    color: "#1d4ed8",
  },
  "&[data-sh-badge='muted']": {
    background: "#f1f5f9",
    color: "#475569",
  },
});

function HarbourBadge(
  handle: Handle<{
    tone?: HarbourBadgeTone;
    children: RemixNode;
  }>,
) {
  return () => (
    <span
      data-sh-badge={handle.props.tone ?? "default"}
      mix={harbourBadgeStyles}
    >
      {handle.props.children}
    </span>
  );
}

function jobStatusBadgeTone(status: HarbourJobState): HarbourBadgeTone {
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

function workplaceBadgeTone(workplace: string): HarbourBadgeTone {
  const lower = workplace.toLowerCase();
  if (lower.includes("remote")) return "remote";
  if (lower.includes("hybrid")) return "hybrid";
  if (lower.includes("on-site") || lower.includes("onsite")) return "onsite";
  return "soft";
}

function auditActionBadgeTone(action: string): HarbourBadgeTone {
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

interface HarbourFilterPill {
  label: string;
  href: string;
  active?: boolean;
  count?: number;
}

const pageHeaderWrapStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.95rem",
  paddingBottom: "1.1rem",
  borderBottom: `1px solid ${tokens.border}`,
});

const pageHeaderTopRowStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: "0.9rem",
});

const pageTitleGroupStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.6rem",
  flexWrap: "wrap",
});

const pageHeadingStyles = css({
  margin: 0,
  fontFamily: tokens.font.display,
  fontSize: "1.35rem",
  fontWeight: 600,
  color: "var(--sh-heading)",
  letterSpacing: "-0.015em",
  lineHeight: 1.25,
});

const pageDescStyles = css({
  margin: "0.28rem 0 0",
  color: tokens.muted,
  fontSize: "0.86rem",
  lineHeight: 1.45,
  maxWidth: "48rem",
});

const pageHeaderActionsStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.45rem",
  flexWrap: "wrap",
});

const controlsRowStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
});

const filterPillListStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: "0.35rem",
});

const harbourFilterPillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.4rem",
  height: "2.15rem",
  padding: "0 0.72rem",
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  color: tokens.ink,
  fontSize: "0.8rem",
  fontWeight: 500,
  textDecoration: "none",
  lineHeight: 1,
  whiteSpace: "nowrap",
  transition:
    "background-color 120ms ease, border-color 120ms ease, color 120ms ease",
  "&:hover": {
    background: "var(--sh-soft)",
    borderColor: "var(--sh-line-hover)",
    color: "var(--sh-heading)",
  },
  "&[data-active='true']": {
    background: "var(--sh-primary)",
    borderColor: "var(--sh-primary)",
    color: "#ffffff",
    fontWeight: 600,
  },
  "&[data-active='true']:hover": {
    background: "var(--sh-heading)",
    borderColor: "var(--sh-heading)",
    color: "#ffffff",
  },
});

const harbourFilterCountStyles = css({
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "0.14rem 0.36rem",
  fontSize: "0.71rem",
  fontWeight: 600,
  lineHeight: 1,
  fontVariantNumeric: "tabular-nums",
  background: "var(--sh-soft)",
  color: "var(--sh-heading)",
  "&[data-zero='true']": {
    background: "transparent",
    color: tokens.muted,
    fontWeight: 500,
    padding: "0.14rem 0.08rem",
  },
  "a[data-active='true'] &": {
    background: "rgba(255, 255, 255, 0.2)",
    color: "#ffffff",
    fontWeight: 600,
    padding: "0.14rem 0.36rem",
  },
});

const harbourSearchFormStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.4rem",
  flexWrap: "nowrap",
});

const auditRowStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.55rem",
  padding: "0.85rem 1.05rem",
  borderBottom: `1px solid ${tokens.border}`,
  "&:last-child": {
    borderBottom: "none",
  },
});

const auditDetailsToggleStyles = css({
  fontSize: "0.75rem",
  color: tokens.muted,
  cursor: "pointer",
  userSelect: "none",
  "&:hover": {
    color: "var(--sh-heading)",
  },
});

const auditDiffBoxStyles = css({
  marginTop: "0.5rem",
  padding: "0.65rem 0.8rem",
  background: "var(--sh-tint)",
  border: `1px solid ${tokens.border}`,
  fontSize: "0.78rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.4rem",
});

function renderAuditActivitySection(params: {
  snapshot: HarbourManageSnapshot;
  memberDirectory?: Record<string, { name: string; contact: string }>;
  searchQuery?: string;
  channelFilter?: string;
  basePath: string;
  extraQueryParams?: Record<string, string | undefined>;
  buildHref: (params: Record<string, string | undefined>) => string;
  description: string;
}): RemixNode {
  const {
    snapshot,
    memberDirectory,
    searchQuery,
    channelFilter,
    basePath,
    extraQueryParams,
    buildHref,
    description,
  } = params;
  const activeChannel =
    channelFilter === "mcp" ||
    channelFilter === "web" ||
    channelFilter === "scraper" ||
    channelFilter === "public"
      ? channelFilter
      : "all";

  const countsByChannel = new Map<string, number>([
    ["all", snapshot.auditLog.length],
    ["mcp", 0],
    ["web", 0],
    ["scraper", 0],
    ["public", 0],
  ]);
  for (const row of snapshot.auditLog) {
    const ch = detectAuditChannel(row);
    countsByChannel.set(ch, (countsByChannel.get(ch) ?? 0) + 1);
  }

  const needle = searchQuery?.trim().toLowerCase() ?? "";
  const filteredRows = snapshot.auditLog.filter((row) => {
    const ch = detectAuditChannel(row);
    if (activeChannel !== "all" && ch !== activeChannel) return false;
    if (!needle) return true;
    const actor = formatAccountLabel(row.actor_did, memberDirectory).primary;
    const target = formatAuditTargetLabel(
      row.entity_id,
      snapshot,
      memberDirectory,
    );
    const reason = sanitizeAuditReason(row.reason, memberDirectory);
    const actionLabel = AUDIT_ACTION_LABELS[row.action] ?? row.action;
    return (
      actor.toLowerCase().includes(needle) ||
      target.toLowerCase().includes(needle) ||
      reason.toLowerCase().includes(needle) ||
      actionLabel.toLowerCase().includes(needle) ||
      ch.includes(needle)
    );
  });

  const channelTabs: ReadonlyArray<[string, string]> = [
    ["all", "All"],
    ["mcp", "MCP"],
    ["web", "Web"],
    ["scraper", "Scraper"],
    ["public", "Public"],
  ];

  return (
    <>
      <HarbourPageHeader
        title="Activity"
        count={filteredRows.length}
        description={description}
        searchAction={basePath}
        searchQuery={searchQuery}
        searchPlaceholder="Search activity..."
        hiddenFields={{
          ...extraQueryParams,
          tab: "audit",
          status: activeChannel !== "all" ? activeChannel : undefined,
        }}
        pills={channelTabs.map(([ch, label]) => ({
          label,
          href: buildHref({
            tab: "audit",
            status: ch === "all" ? undefined : ch,
            q: searchQuery,
          }),
          active: activeChannel === ch,
          count: countsByChannel.get(ch) ?? 0,
        }))}
      />
      <div mix={listCardStyles}>
        {filteredRows.length === 0 ? (
          <div mix={emptyStateStyles}>
            <Text tone="muted">No matching activity entries.</Text>
          </div>
        ) : (
          filteredRows.slice(0, 100).map((row) => {
            const channel = detectAuditChannel(row);
            const chMeta = formatAuditChannelMeta(channel);
            const actor = formatAccountLabel(row.actor_did, memberDirectory);
            const targetLabel = formatAuditTargetLabel(
              row.entity_id,
              snapshot,
              memberDirectory,
            );
            const links = resolveAuditTargetLinks(row, snapshot, buildHref);
            const reasonText = sanitizeAuditReason(row.reason, memberDirectory);
            const changes = extractAuditChanges(
              row.before_json,
              row.after_json,
            );

            return (
              <div key={row.audit_id} mix={auditRowStyles}>
                <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:0.65rem">
                  <div style="display:flex;flex-wrap:wrap;align-items:center;gap:0.45rem;min-width:0">
                    <HarbourBadge tone={auditActionBadgeTone(row.action)}>
                      {AUDIT_ACTION_LABELS[row.action] ?? row.action}
                    </HarbourBadge>
                    <HarbourBadge tone={chMeta.tone}>
                      {chMeta.label}
                    </HarbourBadge>
                    <span
                      style="font-size:0.86rem;font-weight:600;color:var(--hui-ink)"
                      title={
                        actor.secondary
                          ? `${actor.primary} (${actor.secondary})`
                          : actor.primary
                      }
                    >
                      {actor.primary}
                    </span>
                    <span style="font-size:0.84rem;color:var(--hui-muted)">
                      on
                    </span>
                    {links.editHref ? (
                      <a
                        href={links.editHref}
                        style="font-size:0.86rem;font-weight:600;color:var(--sh-heading);text-decoration:none"
                      >
                        {targetLabel}
                      </a>
                    ) : (
                      <span style="font-size:0.86rem;font-weight:500;color:var(--hui-ink)">
                        {targetLabel}
                      </span>
                    )}
                    {links.publicHref ? (
                      <a
                        href={links.publicHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        style="font-size:0.75rem;color:var(--hui-muted);text-decoration:none"
                        title="Open live page"
                      >
                        View ↗
                      </a>
                    ) : null}
                  </div>
                  <span
                    style="font-size:0.78rem;color:var(--hui-muted);white-space:nowrap;font-variant-numeric:tabular-nums"
                    title={new Date(row.created_at).toISOString()}
                  >
                    {formatDateTime(row.created_at)}
                  </span>
                </div>

                {reasonText ? (
                  <div style="font-size:0.81rem;color:var(--hui-muted)">
                    {reasonText}
                  </div>
                ) : null}

                <details>
                  <summary mix={auditDetailsToggleStyles}>
                    Inspect details
                    {changes.length > 0
                      ? ` (${changes.length} field${changes.length === 1 ? "" : "s"} changed)`
                      : ""}
                  </summary>
                  <div mix={auditDiffBoxStyles}>
                    {changes.length > 0 ? (
                      <div style="display:flex;flex-direction:column;gap:0.25rem">
                        {changes.map((c) => (
                          <div
                            key={c.field}
                            style="font-family:var(--hui-font-mono);font-size:0.74rem;line-height:1.45"
                          >
                            <span style="font-weight:600;color:var(--hui-ink)">
                              {c.field}
                            </span>
                            :{" "}
                            {c.before !== undefined ? (
                              <>
                                <span style="color:var(--hui-muted);text-decoration:line-through">
                                  {c.before}
                                </span>{" "}
                                →{" "}
                              </>
                            ) : null}
                            <span style="color:var(--sh-heading)">
                              {c.after ?? "(cleared)"}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div style="color:var(--hui-muted)">
                        No field diff recorded.
                      </div>
                    )}
                    <div style="display:flex;flex-wrap:wrap;gap:0.85rem;padding-top:0.35rem;border-top:1px solid var(--hui-border);font-family:var(--hui-font-mono);font-size:0.71rem;color:var(--hui-muted)">
                      <span>Actor ID: {row.actor_did}</span>
                      <span>Target ID: {row.entity_id}</span>
                      <span>Channel: {chMeta.label}</span>
                    </div>
                  </div>
                </details>
              </div>
            );
          })
        )}
      </div>
    </>
  );
}

const overflowMenuWrapStyles = css({
  position: "relative",
  display: "inline-block",
  "& > summary": {
    listStyle: "none",
  },
  "& > summary::-webkit-details-marker": {
    display: "none",
  },
});

const overflowMenuBtnStyles = css({
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  height: "var(--hui-control-height)",
  width: "var(--hui-control-height)",
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  color: tokens.ink,
  cursor: "pointer",
  transition: "border-color 120ms ease, background-color 120ms ease",
  "&:hover": {
    borderColor: "var(--sh-line-hover)",
    background: "var(--sh-tint)",
    color: "var(--sh-heading)",
  },
});

const overflowMenuPanelStyles = css({
  position: "absolute",
  top: "calc(100% + 4px)",
  right: 0,
  minWidth: "13rem",
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  boxShadow: "0 8px 24px rgba(15, 23, 42, 0.1)",
  zIndex: 40,
  display: "flex",
  flexDirection: "column",
  padding: "0.25rem 0",
});

const overflowMenuItemStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.5rem",
  padding: "0.5rem 0.8rem",
  fontSize: "0.82rem",
  fontWeight: 500,
  color: tokens.ink,
  textDecoration: "none",
  whiteSpace: "nowrap",
  "&:hover": {
    background: "var(--sh-tint)",
    color: "var(--sh-heading)",
  },
});

function HarbourJobsOverflowMenu(
  handle: Handle<{ portalSlug?: string }>,
) {
  return () => {
    const portalSlug = handle.props.portalSlug;
    const submitHref = portalSlug
      ? `/jobs/submit?via=${encodeURIComponent(portalSlug)}`
      : "/jobs/submit";
    return (
      <details mix={overflowMenuWrapStyles}>
        <summary
          mix={overflowMenuBtnStyles}
          aria-label="More job actions"
          title="Export & submission links"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <line x1="4" y1="6" x2="20" y2="6" />
            <line x1="4" y1="12" x2="20" y2="12" />
            <line x1="4" y1="18" x2="20" y2="18" />
          </svg>
        </summary>
        <div mix={overflowMenuPanelStyles}>
          <a
            href="/manage/export/jobs.csv?status=all"
            mix={overflowMenuItemStyles}
          >
            <span>Export History (CSV)</span>
          </a>
          <a
            href="/manage/export/jobs.json?status=all"
            mix={overflowMenuItemStyles}
          >
            <span>Export History (JSON)</span>
          </a>
          <div style="height:1px;background:var(--hui-border);margin:0.25rem 0" />
          <a
            href={submitHref}
            target="_blank"
            rel="noopener noreferrer"
            mix={overflowMenuItemStyles}
          >
            <span>Public Submit Form</span>
            <span style="color:var(--hui-muted);font-size:0.75rem">↗</span>
          </a>
        </div>
      </details>
    );
  };
}

const manageTechGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(12.5rem, 1fr))",
  gap: "0.55rem",
});

const manageTechCardStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.6rem",
  padding: "0.62rem 0.78rem",
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  textDecoration: "none",
  color: tokens.ink,
  transition: "border-color 120ms ease, background-color 120ms ease",
  "&:hover": {
    borderColor: "var(--sh-line-hover)",
    background: "var(--sh-tint)",
  },
});

const manageTechCategoryHeaderStyles = css({
  display: "flex",
  alignItems: "baseline",
  gap: "0.45rem",
  paddingBottom: "0.45rem",
  borderBottom: `1px solid ${tokens.border}`,
  fontSize: "0.95rem",
  fontWeight: 600,
  color: "var(--sh-heading)",
});

const underlineTabBarStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: "0.2rem",
  borderBottom: `1px solid ${tokens.border}`,
});

const underlineTabStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.4rem",
  padding: "0.52rem 0.85rem",
  fontSize: "0.875rem",
  fontWeight: 500,
  textDecoration: "none",
  whiteSpace: "nowrap",
  color: tokens.muted,
  boxShadow: "inset 0 -2px 0 transparent",
  transition: "color 120ms ease, box-shadow 120ms ease",
  "&:hover": {
    color: tokens.ink,
  },
  "&[data-active='true']": {
    color: "var(--sh-heading)",
    fontWeight: 600,
    boxShadow: `inset 0 -2px 0 ${tokens.accent}`,
  },
});

const underlineTabCountStyles = css({
  fontSize: "0.75rem",
  fontWeight: 500,
  fontVariantNumeric: "tabular-nums",
  color: tokens.muted,
});

function HarbourPageHeader(
  handle: Handle<{
    title: string;
    count?: number;
    description?: string;
    searchAction?: string;
    searchQuery?: string;
    searchPlaceholder?: string;
    hiddenFields?: Record<string, string | undefined>;
    pills?: readonly HarbourFilterPill[];
    createHref?: string;
    createLabel?: string;
    rightSlot?: RemixNode;
  }>,
) {
  return () => {
    const p = handle.props;
    const hasPills = Boolean(p.pills && p.pills.length > 0);
    const inlineSearchInTopRow = !hasPills && Boolean(p.searchAction);
    const hasTopRight = Boolean(
      inlineSearchInTopRow || p.rightSlot || p.createHref,
    );

    const searchFormNode = p.searchAction ? (
      <form
        method="get"
        action={p.searchAction}
        mix={harbourSearchFormStyles}
        style={hasPills ? "width:100%" : undefined}
      >
        {Object.entries(p.hiddenFields ?? {}).map(([k, v]) =>
          v ? <input key={k} type="hidden" name={k} value={v} /> : null,
        )}
        <Input
          name="q"
          value={p.searchQuery ?? ""}
          placeholder={p.searchPlaceholder ?? "Search..."}
          data-harbour-live-search=""
          style={
            hasPills
              ? "flex:1 1 16rem;min-height:2.25rem;height:2.25rem;padding:0.32rem 0.7rem;font-size:0.86rem"
              : "width:15rem;min-width:10.5rem;min-height:2.15rem;height:2.15rem;padding:0.28rem 0.65rem;font-size:0.82rem"
          }
        />
        <Button
          type="submit"
          variant={hasPills ? "primary" : "secondary"}
          style="min-height:2.25rem;height:2.25rem;padding:0 0.9rem;font-size:0.82rem"
        >
          Search
        </Button>
      </form>
    ) : null;

    return (
      <div mix={pageHeaderWrapStyles}>
        <div mix={pageHeaderTopRowStyles}>
          <div style="min-width:0">
            <div mix={pageTitleGroupStyles}>
              <h1 mix={pageHeadingStyles}>{p.title}</h1>
              {p.count !== undefined && (
                <HarbourBadge tone="default">{p.count}</HarbourBadge>
              )}
            </div>
            {p.description && <p mix={pageDescStyles}>{p.description}</p>}
          </div>
          {hasTopRight && (
            <div mix={pageHeaderActionsStyles}>
              {inlineSearchInTopRow && searchFormNode}
              {p.rightSlot}
              {p.createHref && (
                <ButtonLink href={p.createHref} variant="primary">
                  {p.createLabel ?? "+ New"}
                </ButtonLink>
              )}
            </div>
          )}
        </div>

        {hasPills && (
          <nav aria-label={`${p.title} categories`} mix={underlineTabBarStyles}>
            {p.pills!.map((pill) => (
              <a
                key={pill.label}
                href={pill.href}
                data-active={pill.active ? "true" : undefined}
                aria-current={pill.active ? "page" : undefined}
                mix={underlineTabStyles}
              >
                <span>{pill.label}</span>
                {pill.count !== undefined && pill.count > 0 && (
                  <span mix={underlineTabCountStyles}>{pill.count}</span>
                )}
              </a>
            ))}
          </nav>
        )}

        {hasPills && searchFormNode ? (
          <div style="display:flex;align-items:center;gap:0.5rem">
            {searchFormNode}
          </div>
        ) : null}
      </div>
    );
  };
}

const brandLinkStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.5rem",
  color: tokens.ink,
  textDecoration: "none",
  fontFamily: tokens.font.display,
  fontWeight: 600,
  fontSize: "0.9rem",
  letterSpacing: "-0.015em",
  whiteSpace: "nowrap",
  "&:hover": {
    color: tokens.accent,
  },
});

const sectionHeadingStyles = css({
  margin: 0,
  fontFamily: tokens.font.display,
  fontSize: "0.95rem",
  fontWeight: 600,
  color: "var(--sh-heading)",
  lineHeight: 1.3,
});

const formCardStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  padding: "1.25rem 1.4rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.95rem",
});

const listCardStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
});

const listCardHeaderStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
  flexWrap: "wrap",
  padding: "0.75rem 1.15rem",
  background: "var(--sh-soft)",
  borderBottom: `1px solid ${tokens.border}`,
});

const emptyStateStyles = css({
  padding: "2rem 1.4rem",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "1rem",
  flexWrap: "wrap",
});

const flatRowStyles = css({
  display: "flex",
  flexWrap: "nowrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "1rem",
  padding: "0.85rem 1.15rem",
  borderBottom: `1px solid ${tokens.border}`,
  background: "transparent",
  transition: "background-color 120ms ease",
  "&:last-child": {
    borderBottom: "none",
  },
  "&:hover": {
    background: "oklch(0.992 0.005 264)",
  },
  "@media (max-width: 740px)": {
    flexWrap: "wrap",
  },
});

const fadedFlatRowStyles = css({
  display: "flex",
  flexWrap: "nowrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "1rem",
  padding: "0.85rem 1.15rem",
  borderBottom: `1px solid ${tokens.border}`,
  background: "transparent",
  opacity: 0.62,
  transition: "opacity 140ms ease, background-color 120ms ease",
  "&:last-child": {
    borderBottom: "none",
  },
  "&:hover": {
    opacity: 1,
    background: "oklch(0.992 0.005 264)",
  },
  "@media (max-width: 740px)": {
    flexWrap: "wrap",
  },
});

const rowActionsStyles = css({
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "flex-end",
  gap: "0.35rem",
  flexShrink: 0,
  flexWrap: "wrap",
});

const tableCardStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  overflowX: "auto",
});

const harbourTableStyles = css({
  width: "100%",
  borderCollapse: "collapse",
  fontSize: "0.85rem",
  color: tokens.ink,
  background: tokens.surface,
  fontVariantNumeric: "tabular-nums",
  "& thead": {
    background: "var(--sh-soft)",
    borderBottom: `1px solid ${tokens.border}`,
  },
  "& th": {
    textAlign: "left",
    padding: "0.72rem 1.15rem",
    fontSize: "0.76rem",
    fontWeight: 600,
    color: "var(--sh-heading)",
    letterSpacing: "0.01em",
    verticalAlign: "middle",
    whiteSpace: "nowrap",
  },
  "& tbody tr": {
    borderBottom: `1px solid ${tokens.border}`,
    transition: "background-color 120ms ease",
  },
  "& tbody tr:last-child": {
    borderBottom: "none",
  },
  "& tbody tr:hover": {
    background: "var(--sh-soft)",
  },
  "& td": {
    padding: "0.8rem 1.15rem",
    verticalAlign: "middle",
  },
  "& th[data-align='right'], & td[data-align='right']": {
    textAlign: "right",
  },
});

const kpiStripStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(10.5rem, 1fr))",
  gap: "1rem",
});

const kpiTileStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  padding: "1rem 1.15rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.35rem",
});

const kpiLabelStyles = css({
  fontSize: "0.72rem",
  fontFamily: tokens.font.ui,
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  color: tokens.muted,
});

const kpiValueStyles = css({
  fontSize: "1.65rem",
  fontWeight: 700,
  fontFamily: tokens.font.display,
  letterSpacing: "-0.025em",
  lineHeight: 1.1,
  fontVariantNumeric: "tabular-nums",
  color: tokens.ink,
});

const sectionGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(16.5rem, 1fr))",
  gap: "1rem",
});

const sectionTileStyles = css({
  position: "relative",
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  padding: "1.15rem 1.25rem",
  display: "flex",
  flexDirection: "column",
  justifyContent: "space-between",
  gap: "0.95rem",
  transition: "border-color 120ms ease, background-color 120ms ease",
  "&:hover": {
    borderColor: tokens.accent,
    background: "oklch(0.992 0.005 264)",
  },
});

const sectionTileStretchLinkStyles = css({
  fontWeight: 600,
  fontSize: "0.98rem",
  color: "var(--sh-heading)",
  textDecoration: "none",
  "&::after": {
    content: '""',
    position: "absolute",
    inset: 0,
    zIndex: 1,
  },
});

const sectionTileNewBtnStyles = css({
  position: "relative",
  zIndex: 2,
  padding: "0.34rem 0.72rem",
  background: "var(--sh-soft)",
  color: "var(--sh-heading)",
  fontSize: "0.8rem",
  fontWeight: 600,
  textDecoration: "none",
  transition: "background-color 120ms ease",
  "&:hover": {
    background: "var(--sh-tint)",
  },
});

const formStackStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.95rem",
});

const formGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(13.5rem, 1fr))",
  gap: "0.85rem",
});

const inlineTwoFieldBarStyles = css({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr) auto",
  gap: "0.85rem",
  alignItems: "end",
  "@media (max-width: 680px)": {
    gridTemplateColumns: "1fr",
  },
});

const inlineOneFieldBarStyles = css({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) auto",
  gap: "0.85rem",
  alignItems: "end",
  "@media (max-width: 600px)": {
    gridTemplateColumns: "1fr",
  },
});

const dialogFooterStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
  flexWrap: "wrap",
  paddingTop: "0.85rem",
  borderTop: `1px solid ${tokens.border}`,
});

const SELECT_STYLE =
  "width:100%;height:2.15rem;padding:0.38rem 0.65rem;border-radius:0px;border:1px solid var(--hui-control-border);background:var(--hui-surface);color:var(--hui-ink);font-family:var(--hui-font-ui);font-size:0.85rem";

const mediaGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(12.5rem, 1fr))",
  gap: "1rem",
});

const mediaCardLinkStyles = css({
  display: "flex",
  flexDirection: "column",
  border: `1px solid ${tokens.border}`,
  borderRadius: "0px",
  background: tokens.surface,
  overflow: "hidden",
  textDecoration: "none",
  color: tokens.ink,
  transition: "border-color 120ms ease, background-color 120ms ease",
  "&:hover": {
    borderColor: tokens.accent,
  },
});

const inlineFormStyles = css({
  display: "inline-flex",
  margin: 0,
});

const topRightBarStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.5rem",
});

function resolveImageSrc(raw: string | null | undefined): string | null {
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

const thumbBoxStyles = css({
  width: "2.35rem",
  height: "2.35rem",
  borderRadius: "0px",
  border: `1px solid ${tokens.border}`,
  background: "var(--sh-soft)",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
  flexShrink: 0,
});

const thumbHeroBoxStyles = css({
  width: "2.75rem",
  height: "2.75rem",
  borderRadius: "0px",
  border: `1px solid ${tokens.border}`,
  background: "var(--sh-soft)",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
  flexShrink: 0,
});

const thumbLargeBoxStyles = css({
  width: "2.75rem",
  height: "2.75rem",
  borderRadius: "0px",
  border: `1px solid ${tokens.border}`,
  background: "var(--sh-soft)",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
  flexShrink: 0,
});

const entityRowLinkStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "1rem",
  padding: "0.85rem 1.15rem",
  textDecoration: "none",
  color: tokens.ink,
  borderBottom: `1px solid ${tokens.border}`,
  transition: "background-color 120ms ease",
  "&:last-child": {
    borderBottom: "none",
  },
  "&:hover": {
    background: "var(--sh-soft)",
  },
  "&:focus-visible": {
    outline: `2px solid ${tokens.focus}`,
    outlineOffset: "-2px",
  },
});

const entityRowStaticStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "1rem",
  padding: "0.85rem 1.15rem",
  color: tokens.ink,
  borderBottom: `1px solid ${tokens.border}`,
  "&:last-child": {
    borderBottom: "none",
  },
});

const entityRowChevronStyles = css({
  color: "var(--sh-heading)",
  fontSize: "1.1rem",
  lineHeight: 1,
  flexShrink: 0,
  opacity: 0.7,
});

function RecordThumb(
  handle: Handle<{
    src?: string | null;
    name: string;
    cover?: boolean;
    hero?: boolean;
    size?: "md" | "lg";
  }>,
) {
  return () => {
    const { src, name, cover, hero, size = "md" } = handle.props;
    const resolved = resolveImageSrc(src);
    const boxMix = hero
      ? thumbHeroBoxStyles
      : size === "lg"
        ? thumbLargeBoxStyles
        : thumbBoxStyles;
    const vtStyle = hero
      ? "view-transition-name:studio-record-hero"
      : undefined;
    if (resolved) {
      return (
        <span
          mix={boxMix}
          data-vt-thumb={hero ? undefined : "1"}
          style={
            vtStyle
              ? `${vtStyle};background:${cover ? "var(--sh-soft)" : "#fff"}`
              : `background:${cover ? "var(--sh-soft)" : "#fff"}`
          }
        >
          <img
            src={resolved}
            alt={name}
            loading="lazy"
            style={
              cover
                ? "width:100%;height:100%;object-fit:cover;display:block"
                : "width:100%;height:100%;object-fit:contain;padding:3px;display:block"
            }
          />
        </span>
      );
    }
    return (
      <span mix={boxMix} data-vt-thumb={hero ? undefined : "1"} style={vtStyle}>
        <span style="font-size:0.74rem;font-weight:600;color:var(--sh-heading)">
          {(name || "SH").slice(0, 2).toUpperCase()}
        </span>
      </span>
    );
  };
}

function renderJobRow(options: {
  job: EnrichedHarbourJob;
  actionPath: string;
  returnTo?: string;
  tab: "jobs" | "overview";
  statusFilter?: HarbourJobState;
  editHref?: string;
  showStatusBadge: boolean;
  formatAffLabel: (slug: string) => string;
}): RemixNode {
  const {
    job,
    actionPath,
    returnTo,
    tab,
    statusFilter,
    editHref,
    showStatusBadge,
    formatAffLabel,
  } = options;
  const status = job.job_status as HarbourJobState;
  const availableActions = MODERATION_ACTIONS.filter((a) =>
    Boolean(transitionHarbourJob(status, a.event)),
  );

  return (
    <div key={job.job_id} data-vt-row="1" mix={flatRowStyles}>
      <div style="display:flex;align-items:flex-start;gap:0.85rem;min-width:0;flex:1">
        <div style="margin-top:0.08rem;flex-shrink:0">
          <RecordThumb
            src={job.entity_logo_r2_key}
            name={job.entity_name || "SH"}
          />
        </div>
        <div style="display:flex;flex-direction:column;gap:0.26rem;min-width:0;flex:1">
          <div style="display:flex;align-items:center;gap:0.48rem;flex-wrap:wrap">
            <strong style="font-size:0.91rem;font-weight:600;color:var(--hui-ink);line-height:1.35">
              {job.job_title}
            </strong>
            {showStatusBadge && (
              <HarbourBadge tone={jobStatusBadgeTone(status)}>
                {JOB_STATUS_LABELS[status] ?? job.job_status}
              </HarbourBadge>
            )}
          </div>
          <div style="display:flex;align-items:center;gap:0.4rem;flex-wrap:wrap;font-size:0.8rem;color:var(--hui-muted);line-height:1.4">
            <span style="font-weight:500;color:var(--hui-ink)">
              {job.entity_name}
            </span>
            {job.department ? (
              <>
                <span aria-hidden="true">·</span>
                <span>{job.department}</span>
              </>
            ) : null}
            {job.job_location ? (
              <>
                <span aria-hidden="true">·</span>
                <span>{job.job_location}</span>
              </>
            ) : null}
            <span aria-hidden="true">·</span>
            <span style="font-variant-numeric:tabular-nums">
              {formatShortDate(job.posted_at)}
            </span>
            {job.workplace_type ? (
              <HarbourBadge tone={workplaceBadgeTone(job.workplace_type)}>
                {job.workplace_type}
              </HarbourBadge>
            ) : null}
            {job.affiliations.map((aff) => (
              <HarbourBadge key={aff} tone="default">
                {formatAffLabel(aff)}
              </HarbourBadge>
            ))}
            {job.tags.slice(0, 3).map((tag) => (
              <HarbourBadge key={tag} tone="soft">
                {tag}
              </HarbourBadge>
            ))}
          </div>
        </div>
      </div>

      <div data-sh-actions="1" mix={rowActionsStyles}>
        {availableActions.map((action) => (
          <form
            key={action.event}
            method="post"
            action={actionPath}
            mix={inlineFormStyles}
          >
            <input type="hidden" name="op" value="moderateJob" />
            {returnTo && (
              <input type="hidden" name="return_to" value={returnTo} />
            )}
            <input type="hidden" name="tab" value={tab} />
            {statusFilter && (
              <input type="hidden" name="status" value={statusFilter} />
            )}
            <input type="hidden" name="job_id" value={job.job_id} />
            <input type="hidden" name="event" value={action.event} />
            <Button type="submit" variant={action.variant}>
              {action.label}
            </Button>
          </form>
        ))}
        {editHref && (
          <ButtonLink href={editHref} data-vt-hero="1" variant="quiet">
            Edit
          </ButtonLink>
        )}
      </div>
    </div>
  );
}

function renderViewAsSwitcher(
  viewAs: HarbourManagePageProps["viewAs"],
): RemixNode {
  if (!viewAs) return null;
  return (
    <div style="display:inline-flex;align-items:center;gap:0.45rem">
      <form
        method="post"
        action="/manage/view-as"
        style="display:inline-flex;align-items:center;gap:0.4rem;margin:0"
      >
        <input type="hidden" name="return_to" value={viewAs.returnTo} />
        <label
          for="harbour-view-as"
          style="font-size:0.74rem;color:var(--hui-muted);white-space:nowrap"
        >
          View as
        </label>
        <select
          id="harbour-view-as"
          name="as_did"
          data-harbour-autosubmit=""
          style="padding:0.26rem 0.55rem;line-height:1.25;font-size:0.78rem;border:1px solid var(--hui-control-border);background:var(--hui-surface);color:var(--hui-ink);max-width:17rem;cursor:pointer"
        >
          <option value="" selected={!viewAs.activeDid}>
            Yourself (Superadmin)
          </option>
          {viewAs.options.map((opt) => (
            <option
              key={opt.did}
              value={opt.did}
              selected={viewAs.activeDid === opt.did}
            >
              {opt.label}
            </option>
          ))}
        </select>
        <noscript>
          <Button type="submit" variant="secondary">
            Switch
          </Button>
        </noscript>
      </form>
      {viewAs.activeDid ? (
        <form method="post" action="/manage/view-as" mix={inlineFormStyles}>
          <input type="hidden" name="as_did" value="" />
          <input type="hidden" name="return_to" value="/manage" />
          <button
            type="submit"
            title="Previewing in read-only mode. Click to exit."
            style="display:inline-flex;align-items:center;gap:0.3rem;padding:0.22rem 0.55rem;font-size:0.74rem;font-weight:600;border:1px solid var(--hui-accent);background:var(--hui-elevated);color:var(--hui-accent);cursor:pointer;line-height:1.25"
          >
            Preview · Exit
          </button>
        </form>
      ) : null}
    </div>
  );
}

function HarbourRichEditor(
  handle: Handle<{
    id: string;
    name: string;
    value?: string | null;
    placeholder?: string;
    rows?: number;
  }>,
) {
  return () => {
    const props = handle.props;
    const initial = props.value ?? "";
    return (
      <div
        class="sh-prose-wrap"
        data-harbour-prose=""
        data-placeholder={
          props.placeholder ?? "Write a description or link Silicon Harbour listings."
        }
      >
        <div class="sh-prose-toolbar">
          <button
            type="button"
            class="sh-prose-btn"
            data-prose-cmd="bold"
            title="Bold"
          >
            B
          </button>
          <button
            type="button"
            class="sh-prose-btn"
            data-prose-cmd="italic"
            title="Italic"
            style="font-style:italic"
          >
            I
          </button>
          <button
            type="button"
            class="sh-prose-btn"
            data-prose-cmd="code"
            title="Inline code"
            style="font-family:var(--hui-font-mono)"
          >
            {"</>"}
          </button>
          <button
            type="button"
            class="sh-prose-btn"
            data-prose-cmd="link"
            title="Insert external link"
          >
            Link
          </button>
          <button
            type="button"
            class="sh-prose-btn sh-prose-btn-wiki"
            data-prose-cmd="wikilink"
            title="Link a Silicon Harbour listing"
          >
            + Link Listing
          </button>
        </div>
        <div class="sh-wiki-popover" data-wiki-popover="" style="display:none">
          <div class="sh-wiki-results" data-wiki-results="" />
        </div>
        <div class="sh-prose-surface" data-prose-mount="" />
        <Textarea
          id={props.id}
          name={props.name}
          rows={props.rows ?? 4}
          value={initial}
          placeholder={props.placeholder}
          data-prose-input=""
        />
      </div>
    );
  };
}

function ManageDocument(
  handle: Handle<{ title: string; children: RemixNode }>,
) {
  return () => (
    <html lang="en" {...themeRoot} mix={themeStyles(compactHarbourTheme)}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{handle.props.title}</title>
        <style>{`${STUDIO_RESET_CSS}${STUDIO_VIEW_TRANSITION_CSS}`}</style>
      </head>
      <body mix={studioBodyStyles}>
        {handle.props.children}
        <script type="module" src="/assets/harbour-manage-client.js" />
      </body>
    </html>
  );
}

// =============================================================================
// Entity Portal Renderer (/manage/:slug, e.g. /manage/technl, /manage/colab)
// =============================================================================

function renderEntityPortalPage(
  props: HarbourManagePageProps,
  portalEntity: EnrichedHarbourEntity,
): RemixNode {
  const {
    actorDid,
    actorHandle,
    jobStatusFilter = "pending",
    memberFilter = "members",
    searchQuery,
    editId,
    isNew,
    notice,
    error,
    snapshot,
    basePath = `/manage/${portalEntity.entity_slug}`,
    adminBasePath = "/manage",
    actionPath = "/manage/action",
    extraQueryParams,
    topRightSlot,
    extraNavSections = [],
    footerLabel,
    liveSiteHref = `/directory/${portalEntity.entity_slug}`,
    memberDirectory,
  } = props;

  const { capabilities } = snapshot;
  const activeTab = resolveActivePortalTab(
    props.activeTab,
    portalEntity,
    snapshot,
  );
  const isPortalAdmin =
    capabilities.isSuperadmin ||
    capabilities.adminEntityIds.includes(portalEntity.entity_id);

  const policy = getHarbourEntityAccessPolicy(portalEntity.entity_kind);
  const memberIds = new Set(
    snapshot.relations
      .filter((r) => r.related_entity_id === portalEntity.entity_id)
      .map((r) => r.entity_id),
  );
  const scopedEntityIds = new Set([portalEntity.entity_id, ...memberIds]);
  const scopedEntities = snapshot.entities.filter((e) =>
    scopedEntityIds.has(e.entity_id),
  );
  const portalJobs = snapshot.jobs.filter((j) =>
    scopedEntityIds.has(j.entity_id),
  );
  const pendingJobs = portalJobs.filter((j) => j.job_status === "pending");
  const portalEvents = snapshot.events.filter(
    (ev) => ev.organizer_entity_id === portalEntity.entity_id,
  );
  const portalAffiliations = snapshot.relations.filter(
    (r) =>
      r.entity_id === portalEntity.entity_id ||
      r.related_entity_id === portalEntity.entity_id,
  );
  const teamRows = snapshot.roleTuples.filter(
    (r) => r.entity_id === portalEntity.entity_id,
  );
  const defaultTab =
    getAllowedPortalTabs(portalEntity, snapshot)[0] ?? "profile";

  const entityNameBySlug = new Map(
    snapshot.entities.map((e) => [e.entity_slug, e.entity_name]),
  );
  const formatAffLabel = (slug: string) =>
    entityNameBySlug.get(slug) ?? humanizeIdentifier(slug);

  const buildHref = (overrides: Record<string, string | undefined>) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(extraQueryParams ?? {})) {
      if (v) sp.set(k, v);
    }
    const tab = overrides.tab ?? activeTab;
    if (tab && tab !== defaultTab) sp.set("tab", tab);
    for (const key of ["status", "filter", "q", "edit", "new"]) {
      const val = overrides[key];
      if (val) sp.set(key, val);
    }
    const qs = sp.toString();
    return qs ? `${basePath}?${qs}` : basePath;
  };

  const navSections: StudioNavSection[] = [
    {
      title: portalEntity.entity_name,
      items: [
        ...(policy.reviewMemberJobs || policy.manageJobs
          ? [
              {
                id: "jobs",
                label: policy.reviewMemberJobs ? "Review Queue" : "Jobs",
                href: buildHref({ tab: "jobs" }),
                active: activeTab === "jobs",
                badge:
                  policy.reviewMemberJobs && pendingJobs.length > 0
                    ? pendingJobs.length
                    : null,
                badgeTone: "accent" as const,
              },
            ]
          : []),
        ...(policy.manageEvents
          ? [
              {
                id: "events",
                label: "Events",
                href: buildHref({ tab: "events" }),
                active: activeTab === "events",
              },
            ]
          : []),
        ...(isPortalAdmin && policy.manageCompanies
          ? [
              {
                id: "members",
                label: "Member Companies",
                href: buildHref({ tab: "members" }),
                active: activeTab === "members",
              },
            ]
          : []),
        ...(isPortalAdmin && policy.manageAffiliations
          ? [
              {
                id: "affiliations",
                label: "Affiliations",
                href: buildHref({ tab: "affiliations" }),
                active: activeTab === "affiliations",
              },
            ]
          : []),
        ...(isPortalAdmin && policy.editSelf
          ? [
              {
                id: "profile",
                label: "Profile",
                href: buildHref({ tab: "profile" }),
                active: activeTab === "profile",
              },
            ]
          : []),
        ...(isPortalAdmin && policy.manageTeam
          ? [
              {
                id: "team",
                label: "Team",
                href: buildHref({ tab: "team" }),
                active: activeTab === "team",
              },
            ]
          : []),
        {
          id: "audit",
          label: "Activity",
          href: buildHref({ tab: "audit" }),
          active: activeTab === "audit",
        },
      ],
    },
    ...extraNavSections,
  ];

  let mainBody: RemixNode;
  let editorDialog: RemixNode = null;

  if (activeTab === "jobs") {
    const countsByStatus = new Map<string, number>();
    for (const job of portalJobs) {
      countsByStatus.set(
        job.job_status,
        (countsByStatus.get(job.job_status) ?? 0) + 1,
      );
    }
    const needle = searchQuery?.trim().toLowerCase() ?? "";
    const filteredJobs = portalJobs.filter((j) => {
      if (j.job_status !== jobStatusFilter) return false;
      if (!needle) return true;
      return (
        j.job_title.toLowerCase().includes(needle) ||
        j.entity_name.toLowerCase().includes(needle) ||
        (j.department ?? "").toLowerCase().includes(needle)
      );
    });
    const editingJob = editId
      ? portalJobs.find((j) => j.job_id === editId)
      : undefined;
    const closeJobsHref = buildHref({
      tab: "jobs",
      status: jobStatusFilter,
      q: searchQuery,
    });

    if ((editingJob || isNew) && scopedEntities.length > 0) {
      editorDialog = (
        <StudioEditorDialog
          title={editingJob ? `Edit ${editingJob.job_title}` : "Post a Job"}
          subtitle={
            editingJob ? editingJob.entity_name : portalEntity.entity_name
          }
          heroSlot={
            <RecordThumb
              hero
              src={
                editingJob?.entity_logo_r2_key ??
                portalEntity.entity_logo_r2_key
              }
              name={editingJob?.entity_name ?? portalEntity.entity_name}
            />
          }
          closeHref={closeJobsHref}
        >
          <form method="post" action={actionPath} mix={formStackStyles}>
            <input type="hidden" name="op" value="upsertJob" />
            <input type="hidden" name="return_to" value={basePath} />
            <input type="hidden" name="tab" value="jobs" />
            <input type="hidden" name="status" value={jobStatusFilter} />
            {editingJob && (
              <input type="hidden" name="job_id" value={editingJob.job_id} />
            )}
            <div mix={formGridStyles}>
              <Field id="pjob-entity" label="Company">
                <select
                  id="pjob-entity"
                  name="entity_id"
                  required
                  style={SELECT_STYLE}
                >
                  {scopedEntities.map((e) => (
                    <option
                      key={e.entity_id}
                      value={e.entity_id}
                      selected={editingJob?.entity_id === e.entity_id}
                    >
                      {e.entity_name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="pjob-title" label="Job Title">
                <Input
                  id="pjob-title"
                  name="job_title"
                  required
                  value={editingJob?.job_title ?? ""}
                  placeholder="Senior Software Engineer"
                />
              </Field>
              <Field id="pjob-url" label="Application Link">
                <Input
                  id="pjob-url"
                  name="job_url"
                  type="url"
                  value={editingJob?.job_url ?? ""}
                  placeholder="https://..."
                />
              </Field>
              <Field id="pjob-workplace" label="Workplace">
                <Input
                  id="pjob-workplace"
                  name="workplace_type"
                  value={editingJob?.workplace_type ?? ""}
                  placeholder="Hybrid, Remote, On-site"
                />
              </Field>
              <Field id="pjob-location" label="Location">
                <Input
                  id="pjob-location"
                  name="job_location"
                  value={editingJob?.job_location ?? ""}
                  placeholder="St. John's, NL"
                />
              </Field>
              <Field id="pjob-apply" label="Apply Email / Instructions">
                <Input
                  id="pjob-apply"
                  name="apply_instructions"
                  value={editingJob?.apply_instructions ?? ""}
                  placeholder="careers@company.com (if no URL)"
                />
              </Field>
            </div>
            <Field id="pjob-desc" label="Job Description">
              <HarbourRichEditor
                id="pjob-desc"
                name="job_description"
                rows={5}
                value={editingJob?.job_description ?? ""}
                placeholder="Optional. Hosted at /jobs/:id when filled in."
              />
            </Field>
            <div mix={dialogFooterStyles}>
              <div style="display:flex;align-items:center;gap:0.5rem">
                <Button type="submit" variant="primary">
                  Save Job
                </Button>
                <ButtonLink href={closeJobsHref} variant="quiet">
                  Cancel
                </ButtonLink>
              </div>
            </div>
          </form>
        </StudioEditorDialog>
      );
    }

    mainBody = (
      <>
        <HarbourPageHeader
          title={
            policy.reviewMemberJobs
              ? "Review Queue"
              : `${portalEntity.entity_name} Jobs`
          }
          count={filteredJobs.length}
          description={`Job postings for ${portalEntity.entity_name}${policy.manageCompanies ? " and member companies" : ""}.`}
          searchAction={basePath}
          searchQuery={searchQuery}
          searchPlaceholder="Search jobs or companies..."
          hiddenFields={{
            ...extraQueryParams,
            tab: "jobs",
            status: jobStatusFilter,
          }}
          pills={JOB_STATUSES.map((st) => ({
            label: JOB_STATUS_LABELS[st],
            href: buildHref({ tab: "jobs", status: st, q: searchQuery }),
            active: jobStatusFilter === st,
            count: countsByStatus.get(st) ?? 0,
          }))}
          rightSlot={
            <HarbourJobsOverflowMenu portalSlug={portalEntity.entity_slug} />
          }
          createHref={
            scopedEntities.length > 0
              ? buildHref({ tab: "jobs", status: jobStatusFilter, new: "1" })
              : undefined
          }
          createLabel="+ Post Job"
        />

        <div mix={listCardStyles}>
          {filteredJobs.length === 0 ? (
            <div mix={emptyStateStyles}>
              <Text tone="muted">
                {jobStatusFilter === "pending" && !needle
                  ? "All caught up. No job postings are waiting for review."
                  : "No job postings match these filters."}
              </Text>
            </div>
          ) : (
            filteredJobs.slice(0, 100).map((job) =>
              renderJobRow({
                job,
                actionPath,
                returnTo: basePath,
                tab: "jobs",
                statusFilter: jobStatusFilter,
                editHref: buildHref({
                  tab: "jobs",
                  status: jobStatusFilter,
                  q: searchQuery,
                  edit: job.job_id,
                }),
                showStatusBadge: true,
                formatAffLabel,
              }),
            )
          )}
        </div>
      </>
    );
  } else if (activeTab === "events") {
    const editingEvent = editId
      ? portalEvents.find((ev) => ev.event_id === editId)
      : undefined;
    const closeEventsHref = buildHref({ tab: "events" });

    if (editingEvent || isNew) {
      editorDialog = (
        <StudioEditorDialog
          title={
            editingEvent ? `Edit ${editingEvent.event_title}` : "Post an Event"
          }
          subtitle={portalEntity.entity_name}
          closeHref={closeEventsHref}
        >
          <form method="post" action={actionPath} mix={formStackStyles}>
            <input type="hidden" name="op" value="upsertEvent" />
            <input type="hidden" name="return_to" value={basePath} />
            <input type="hidden" name="tab" value="events" />
            <input
              type="hidden"
              name="organizer_entity_id"
              value={portalEntity.entity_id}
            />
            <input
              type="hidden"
              name="organizer_name"
              value={portalEntity.entity_name}
            />
            {editingEvent && (
              <input
                type="hidden"
                name="event_id"
                value={editingEvent.event_id}
              />
            )}
            <HarbourImageField
              inputName="cover_r2_key"
              currentUrl={editingEvent?.cover_r2_key ?? null}
              folder="events"
              slug={editingEvent?.event_slug ?? "event"}
              aspect="wide"
              previewMode="event"
              previewTitle={editingEvent?.event_title ?? "Community Event"}
            />
            <div mix={formGridStyles}>
              <Field id="pev-title" label="Title">
                <Input
                  id="pev-title"
                  name="event_title"
                  required
                  value={editingEvent?.event_title ?? ""}
                  placeholder="Monthly Tech Meetup"
                />
              </Field>
              <Field id="pev-slug" label="URL Slug">
                <Input
                  id="pev-slug"
                  name="event_slug"
                  required
                  value={editingEvent?.event_slug ?? ""}
                  placeholder="monthly-tech-meetup"
                />
              </Field>
              <Field id="pev-start" label="Starts At">
                <Input
                  id="pev-start"
                  name="starts_at"
                  type="datetime-local"
                  required
                  value={toDatetimeLocalValue(editingEvent?.starts_at)}
                />
              </Field>
              <Field id="pev-location" label="Location">
                <Input
                  id="pev-location"
                  name="event_location"
                  value={editingEvent?.event_location ?? ""}
                  placeholder="St. John's, NL"
                />
              </Field>
            </div>
            <Field id="pev-url" label="External Link">
              <Input
                id="pev-url"
                name="event_url"
                type="url"
                value={editingEvent?.event_url ?? ""}
                placeholder="https://..."
              />
            </Field>
            <Field id="pev-desc" label="Description">
              <HarbourRichEditor
                id="pev-desc"
                name="event_description"
                rows={3}
                value={editingEvent?.event_description ?? ""}
                placeholder="Event details, schedule, and speakers."
              />
            </Field>
            <div mix={dialogFooterStyles}>
              <div style="display:flex;align-items:center;gap:0.5rem">
                <Button type="submit" variant="primary">
                  {editingEvent ? "Save Changes" : "Publish"}
                </Button>
                <ButtonLink href={closeEventsHref} variant="quiet">
                  Cancel
                </ButtonLink>
              </div>
            </div>
          </form>
        </StudioEditorDialog>
      );
    }

    mainBody = (
      <>
        <HarbourPageHeader
          title={`${portalEntity.entity_name} Events`}
          count={portalEvents.length}
          description="Events organized by this listing publish directly to Silicon Harbour."
          createHref={buildHref({ tab: "events", new: "1" })}
          createLabel="+ New Event"
        />
        {portalEvents.length === 0 ? (
          <div mix={listCardStyles}>
            <div mix={emptyStateStyles}>
              <Text tone="muted">No events scheduled yet.</Text>
              <ButtonLink
                href={buildHref({ tab: "events", new: "1" })}
                variant="secondary"
              >
                + New Event
              </ButtonLink>
            </div>
          </div>
        ) : (
          <div mix={tableCardStyles}>
            <table mix={harbourTableStyles}>
              <thead>
                <tr>
                  <th scope="col">Event</th>
                  <th scope="col">Date</th>
                  <th scope="col">Location</th>
                  <th scope="col" data-align="right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {portalEvents.map((ev) => (
                  <tr key={ev.event_id} data-vt-row="1">
                    <td>
                      <div style="display:flex;align-items:center;gap:0.75rem;min-width:0">
                        <RecordThumb
                          cover
                          src={ev.cover_r2_key ?? ev.icon_r2_key}
                          name={ev.event_title}
                        />
                        <strong style="font-size:0.88rem;font-weight:600">
                          {ev.event_title}
                        </strong>
                      </div>
                    </td>
                    <td>{formatDateTime(ev.starts_at)}</td>
                    <td style="color:var(--hui-muted)">
                      {ev.event_location ?? "TBD"}
                    </td>
                    <td data-align="right">
                      <div data-sh-actions="1" mix={rowActionsStyles}>
                        <ButtonLink
                          href={buildHref({ tab: "events", edit: ev.event_id })}
                          data-vt-hero="1"
                          variant="secondary"
                        >
                          Edit
                        </ButtonLink>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </>
    );
  } else if (activeTab === "affiliations") {
    const entityById = new Map(snapshot.entities.map((e) => [e.entity_id, e]));
    const linkableTargets = snapshot.entities.filter(
      (e) =>
        e.entity_id !== portalEntity.entity_id &&
        (policy.kind === "person"
          ? e.entity_kind === "company" ||
            e.entity_kind === "group" ||
            e.entity_kind === "education"
          : e.entity_kind === "person"),
    );

    mainBody = (
      <>
        <HarbourPageHeader
          title={`${portalEntity.entity_name} Affiliations`}
          count={portalAffiliations.length}
          description="Link or unlink affiliations. Linking never grants edit access to the other listing."
        />

        {linkableTargets.length > 0 && (
          <div mix={formCardStyles}>
            <h2 mix={sectionHeadingStyles}>Add Affiliation</h2>
            <form method="post" action={actionPath}>
              <input type="hidden" name="op" value="setEntityRelation" />
              <input type="hidden" name="return_to" value={basePath} />
              <input type="hidden" name="tab" value="affiliations" />
              <input
                type="hidden"
                name="relation_kind"
                value={policy.kind === "person" ? "affiliated" : "member"}
              />
              <input
                type="hidden"
                name={
                  policy.kind === "person" ? "entity_id" : "related_entity_id"
                }
                value={portalEntity.entity_id}
              />
              <div mix={inlineOneFieldBarStyles}>
                <Field
                  id="paff-target"
                  label={
                    policy.kind === "person"
                      ? "Company, Group, or School"
                      : "Person"
                  }
                >
                  <select
                    id="paff-target"
                    name={
                      policy.kind === "person"
                        ? "related_entity_id"
                        : "entity_id"
                    }
                    required
                    style={SELECT_STYLE}
                  >
                    {linkableTargets.map((t) => (
                      <option key={t.entity_id} value={t.entity_id}>
                        {t.entity_name} ({formatEntityKind(t.entity_kind)})
                      </option>
                    ))}
                  </select>
                </Field>
                <div>
                  <Button type="submit" variant="primary">
                    Link Affiliation
                  </Button>
                </div>
              </div>
            </form>
          </div>
        )}

        <div mix={listCardStyles}>
          {portalAffiliations.length === 0 ? (
            <div mix={emptyStateStyles}>
              <Text tone="muted">No affiliations linked yet.</Text>
            </div>
          ) : (
            portalAffiliations.map((rel) => {
              const otherId =
                rel.entity_id === portalEntity.entity_id
                  ? rel.related_entity_id
                  : rel.entity_id;
              const other = entityById.get(otherId);
              return (
                <div
                  key={`${rel.entity_id}:${rel.related_entity_id}:${rel.relation_kind}`}
                  mix={flatRowStyles}
                >
                  <div style="display:flex;align-items:center;gap:0.75rem;min-width:0">
                    <RecordThumb
                      src={other?.entity_logo_r2_key}
                      name={other?.entity_name ?? otherId}
                      cover={other?.entity_kind === "person"}
                    />
                    <div style="display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap">
                      <strong style="font-size:0.88rem;font-weight:600">
                        {other?.entity_name ?? otherId}
                      </strong>
                      {other && (
                        <HarbourBadge tone="soft">
                          {formatEntityKind(other.entity_kind)}
                        </HarbourBadge>
                      )}
                      <HarbourBadge tone="default">
                        {rel.relation_kind}
                      </HarbourBadge>
                    </div>
                  </div>
                  <div data-sh-actions="1" mix={rowActionsStyles}>
                    <form
                      method="post"
                      action={actionPath}
                      mix={inlineFormStyles}
                    >
                      <input
                        type="hidden"
                        name="op"
                        value="removeEntityRelation"
                      />
                      <input type="hidden" name="return_to" value={basePath} />
                      <input type="hidden" name="tab" value="affiliations" />
                      <input
                        type="hidden"
                        name="entity_id"
                        value={rel.entity_id}
                      />
                      <input
                        type="hidden"
                        name="related_entity_id"
                        value={rel.related_entity_id}
                      />
                      <input
                        type="hidden"
                        name="relation_kind"
                        value={rel.relation_kind}
                      />
                      <Button type="submit" variant="quiet">
                        Unlink
                      </Button>
                    </form>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </>
    );
  } else if (activeTab === "members") {
    const needle = searchQuery?.trim().toLowerCase() ?? "";
    const allCompanies =
      snapshot.publicCompanies.length > 0
        ? snapshot.publicCompanies
        : snapshot.entities.filter((e) => e.entity_kind === "company");
    const searchMatched = allCompanies.filter(
      (c) =>
        !needle ||
        c.entity_name.toLowerCase().includes(needle) ||
        (c.entity_description ?? "").toLowerCase().includes(needle),
    );
    const memberCount = searchMatched.filter((c) =>
      memberIds.has(c.entity_id),
    ).length;
    const nonMemberCount = searchMatched.length - memberCount;

    const filteredCompanies = searchMatched
      .filter((c) => {
        const isMem = memberIds.has(c.entity_id);
        if (memberFilter === "members") return isMem;
        if (memberFilter === "non-members") return !isMem;
        return true;
      })
      .toSorted((a, b) => {
        const aMem = memberIds.has(a.entity_id) ? 0 : 1;
        const bMem = memberIds.has(b.entity_id) ? 0 : 1;
        if (aMem !== bMem) return aMem - bMem;
        return a.entity_name.localeCompare(b.entity_name);
      });

    const editingMember =
      editId && memberIds.has(editId)
        ? allCompanies.find((c) => c.entity_id === editId)
        : undefined;
    const closeMembersHref = buildHref({
      tab: "members",
      filter: memberFilter,
      q: searchQuery,
    });

    if (editingMember) {
      editorDialog = (
        <StudioEditorDialog
          title={`Edit ${editingMember.entity_name}`}
          subtitle={`siliconharbour.dev/directory/${editingMember.entity_slug}`}
          closeHref={closeMembersHref}
        >
          <form method="post" action={actionPath} mix={formStackStyles}>
            <input type="hidden" name="op" value="upsertEntity" />
            <input type="hidden" name="return_to" value={basePath} />
            <input type="hidden" name="tab" value="members" />
            <input type="hidden" name="filter" value={memberFilter} />
            {searchQuery && (
              <input type="hidden" name="q" value={searchQuery} />
            )}
            <input
              type="hidden"
              name="entity_id"
              value={editingMember.entity_id}
            />
            <input
              type="hidden"
              name="entity_slug"
              value={editingMember.entity_slug}
            />
            <input
              type="hidden"
              name="entity_kind"
              value={editingMember.entity_kind}
            />
            <HarbourImageField
              inputName="entity_logo_r2_key"
              currentUrl={editingMember.entity_logo_r2_key}
              folder="entities"
              slug={editingMember.entity_slug}
              aspect="square"
              previewMode="company"
              previewTitle={editingMember.entity_name}
            />
            <div mix={formGridStyles}>
              <Field id="mem-name" label="Name">
                <Input
                  id="mem-name"
                  name="entity_name"
                  required
                  value={editingMember.entity_name}
                />
              </Field>
              <Field id="mem-website" label="Website">
                <Input
                  id="mem-website"
                  name="entity_website"
                  type="url"
                  value={editingMember.entity_website ?? ""}
                  placeholder="https://..."
                />
              </Field>
            </div>
            <Field id="mem-desc" label="Description">
              <HarbourRichEditor
                id="mem-desc"
                name="entity_description"
                rows={3}
                value={editingMember.entity_description ?? ""}
                placeholder="Company description, products, and technologies."
              />
            </Field>
            <div mix={dialogFooterStyles}>
              <div style="display:flex;align-items:center;gap:0.5rem">
                <Button type="submit" variant="primary">
                  Save Changes
                </Button>
                <ButtonLink href={closeMembersHref} variant="quiet">
                  Cancel
                </ButtonLink>
              </div>
            </div>
          </form>
        </StudioEditorDialog>
      );
    }

    mainBody = (
      <>
        <HarbourPageHeader
          title={`${portalEntity.entity_name} Member Companies`}
          count={filteredCompanies.length}
          description={`Mark which companies belong to ${portalEntity.entity_name} so their jobs appear in your review queue and feed.`}
          searchAction={basePath}
          searchQuery={searchQuery}
          searchPlaceholder="Search companies..."
          hiddenFields={{
            ...extraQueryParams,
            tab: "members",
            filter: memberFilter,
          }}
          pills={[
            {
              label: "Members",
              href: buildHref({
                tab: "members",
                filter: "members",
                q: searchQuery,
              }),
              active: memberFilter === "members",
              count: memberCount,
            },
            {
              label: "Non-Members",
              href: buildHref({
                tab: "members",
                filter: "non-members",
                q: searchQuery,
              }),
              active: memberFilter === "non-members",
              count: nonMemberCount,
            },
            {
              label: "All",
              href: buildHref({
                tab: "members",
                filter: "all",
                q: searchQuery,
              }),
              active: memberFilter === "all",
              count: searchMatched.length,
            },
          ]}
        />

        <div mix={listCardStyles}>
          {filteredCompanies.length === 0 ? (
            <div mix={emptyStateStyles}>
              <Text tone="muted">
                {memberFilter === "members"
                  ? `No companies are marked as ${portalEntity.entity_name} members yet.`
                  : "No companies matched your filter."}
              </Text>
              {memberFilter === "members" && (
                <ButtonLink
                  href={buildHref({
                    tab: "members",
                    filter: "non-members",
                    q: searchQuery,
                  })}
                  variant="secondary"
                >
                  Browse Non-Members
                </ButtonLink>
              )}
            </div>
          ) : (
            filteredCompanies.slice(0, 120).map((company) => {
              const isMember = memberIds.has(company.entity_id);
              const isFaded = !isMember && memberFilter === "all";
              return (
                <div
                  key={company.entity_id}
                  data-vt-row="1"
                  mix={isFaded ? fadedFlatRowStyles : flatRowStyles}
                >
                  <div style="display:flex;align-items:center;gap:0.85rem;min-width:0;flex:1">
                    <RecordThumb
                      src={company.entity_logo_r2_key}
                      name={company.entity_name}
                    />
                    <div style="display:flex;flex-direction:column;gap:0.16rem;min-width:0;flex:1">
                      <div style="display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap">
                        <strong style="font-size:0.9rem;font-weight:600">
                          {company.entity_name}
                        </strong>
                        {isMember && memberFilter === "all" && (
                          <HarbourBadge tone="success">Member</HarbourBadge>
                        )}
                      </div>
                      {company.entity_description && (
                        <div style="font-size:0.79rem;color:var(--hui-muted)">
                          {truncateText(company.entity_description)}
                        </div>
                      )}
                    </div>
                  </div>
                  <div data-sh-actions="1" mix={rowActionsStyles}>
                    {isMember && (
                      <ButtonLink
                        href={buildHref({
                          tab: "members",
                          filter: memberFilter,
                          q: searchQuery,
                          edit: company.entity_id,
                        })}
                        data-vt-hero="1"
                        variant="quiet"
                      >
                        Edit
                      </ButtonLink>
                    )}
                    <form
                      method="post"
                      action={actionPath}
                      mix={inlineFormStyles}
                    >
                      <input
                        type="hidden"
                        name="op"
                        value={
                          isMember
                            ? "removeEntityRelation"
                            : "setEntityRelation"
                        }
                      />
                      <input type="hidden" name="return_to" value={basePath} />
                      <input type="hidden" name="tab" value="members" />
                      <input type="hidden" name="filter" value={memberFilter} />
                      {searchQuery && (
                        <input type="hidden" name="q" value={searchQuery} />
                      )}
                      <input
                        type="hidden"
                        name="entity_id"
                        value={company.entity_id}
                      />
                      <input
                        type="hidden"
                        name="related_entity_id"
                        value={portalEntity.entity_id}
                      />
                      <input
                        type="hidden"
                        name="relation_kind"
                        value="member"
                      />
                      <Button
                        type="submit"
                        variant={isMember ? "secondary" : "primary"}
                      >
                        {isMember ? "Remove Member" : "Make Member"}
                      </Button>
                    </form>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </>
    );
  } else if (activeTab === "profile") {
    mainBody = (
      <>
        <HarbourPageHeader
          title={`${portalEntity.entity_name} Profile`}
          description={`Update how ${portalEntity.entity_name} appears on Silicon Harbour.`}
        />
        <div mix={formCardStyles}>
          <form method="post" action={actionPath} mix={formStackStyles}>
            <input type="hidden" name="op" value="upsertEntity" />
            <input type="hidden" name="return_to" value={basePath} />
            <input type="hidden" name="tab" value="profile" />
            <input
              type="hidden"
              name="entity_id"
              value={portalEntity.entity_id}
            />
            <input
              type="hidden"
              name="entity_slug"
              value={portalEntity.entity_slug}
            />
            <input
              type="hidden"
              name="entity_kind"
              value={portalEntity.entity_kind}
            />
            <HarbourImageField
              inputName="entity_logo_r2_key"
              currentUrl={portalEntity.entity_logo_r2_key}
              folder="entities"
              slug={portalEntity.entity_slug}
              aspect="square"
              previewMode={
                portalEntity.entity_kind === "person" ? "person" : "company"
              }
              previewTitle={portalEntity.entity_name}
            />
            <div mix={formGridStyles}>
              <Field id="prof-name" label="Name">
                <Input
                  id="prof-name"
                  name="entity_name"
                  required
                  value={portalEntity.entity_name}
                />
              </Field>
              <Field id="prof-website" label="Website">
                <Input
                  id="prof-website"
                  name="entity_website"
                  type="url"
                  value={portalEntity.entity_website ?? ""}
                  placeholder="https://..."
                />
              </Field>
            </div>
            <Field id="prof-desc" label="About">
              <HarbourRichEditor
                id="prof-desc"
                name="entity_description"
                rows={4}
                value={portalEntity.entity_description ?? ""}
                placeholder="About this listing."
              />
            </Field>
            <div mix={dialogFooterStyles}>
              <Button type="submit" variant="primary">
                Save Profile
              </Button>
            </div>
          </form>
        </div>
      </>
    );
  } else if (activeTab === "team") {
    mainBody = (
      <>
        <HarbourPageHeader
          title={`${portalEntity.entity_name} Team`}
          count={teamRows.length}
          description={`Manage who can review jobs and update ${portalEntity.entity_name}.`}
        />

        <div mix={formCardStyles}>
          <h2 mix={sectionHeadingStyles}>Invite Collaborator</h2>
          <form method="post" action={actionPath}>
            <input type="hidden" name="op" value="grantRole" />
            <input type="hidden" name="return_to" value={basePath} />
            <input type="hidden" name="tab" value="team" />
            <input
              type="hidden"
              name="entity_id"
              value={portalEntity.entity_id}
            />
            <div mix={inlineTwoFieldBarStyles}>
              <Field id="pteam-account" label="Account Handle">
                <Input
                  id="pteam-account"
                  name="subject_did"
                  required
                  placeholder="e.g. sarah.technl.ca"
                />
              </Field>
              <Field id="pteam-role" label="Role">
                <select id="pteam-role" name="relation" style={SELECT_STYLE}>
                  <option value="moderator">Moderator</option>
                  {capabilities.isSuperadmin && (
                    <option value="admin">Admin</option>
                  )}
                </select>
              </Field>
              <div>
                <Button type="submit" variant="primary">
                  Add Person
                </Button>
              </div>
            </div>
          </form>
        </div>

        <div mix={listCardStyles}>
          {teamRows.length === 0 ? (
            <div mix={emptyStateStyles}>
              <Text tone="muted">
                No collaborators added for {portalEntity.entity_name} yet.
              </Text>
            </div>
          ) : (
            teamRows.map((member) => {
              const display = formatAccountLabel(
                member.subject_did,
                memberDirectory,
              );
              const canRemove =
                capabilities.isSuperadmin || member.relation === "moderator";
              return (
                <div
                  key={`${member.subject_did}:${member.relation}`}
                  mix={flatRowStyles}
                >
                  <div style="display:flex;align-items:center;gap:0.8rem;min-width:0">
                    <RecordThumb name={display.primary} />
                    <div style="display:flex;flex-direction:column;gap:0.12rem;min-width:0">
                      <strong style="font-size:0.88rem;font-weight:600">
                        {display.primary}
                      </strong>
                      {display.secondary && (
                        <span style="font-size:0.78rem;color:var(--hui-muted)">
                          {display.secondary}
                        </span>
                      )}
                    </div>
                  </div>
                  <div data-sh-actions="1" mix={rowActionsStyles}>
                    <HarbourBadge
                      tone={member.relation === "admin" ? "default" : "soft"}
                    >
                      {member.relation === "admin" ? "Admin" : "Moderator"}
                    </HarbourBadge>
                    {canRemove && (
                      <form
                        method="post"
                        action={actionPath}
                        mix={inlineFormStyles}
                      >
                        <input type="hidden" name="op" value="revokeRole" />
                        <input
                          type="hidden"
                          name="return_to"
                          value={basePath}
                        />
                        <input type="hidden" name="tab" value="team" />
                        <input
                          type="hidden"
                          name="entity_id"
                          value={portalEntity.entity_id}
                        />
                        <input
                          type="hidden"
                          name="relation"
                          value={member.relation}
                        />
                        <input
                          type="hidden"
                          name="subject_did"
                          value={member.subject_did}
                        />
                        <Button type="submit" variant="quiet">
                          Remove
                        </Button>
                      </form>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </>
    );
  } else if (activeTab === "audit") {
    mainBody = renderAuditActivitySection({
      snapshot,
      memberDirectory,
      searchQuery,
      channelFilter: props.statusFilter,
      basePath,
      extraQueryParams,
      buildHref,
      description:
        "Shared audit log of moderation, edits, MCP actions, and submissions.",
    });
  }

  return (
    <ManageDocument title={`${portalEntity.entity_name} | Silicon Harbour`}>
      {renderStudioShell({
        topLeft: (
          <>
            <a href={buildHref({ tab: "jobs" })} mix={brandLinkStyles}>
              <img
                src="/siliconharbour.svg"
                alt=""
                style="height:1.35rem;width:auto;display:block"
              />
              <span>siliconharbour.dev</span>
            </a>
            <span mix={studioTopSlashStyles}>/</span>
            <span mix={studioTopCrumbStyles}>{portalEntity.entity_name}</span>
          </>
        ),
        topRight: topRightSlot ?? (
          <div mix={topRightBarStyles}>
            {renderViewAsSwitcher(props.viewAs)}
            {capabilities.isSuperadmin && (
              <ButtonLink
                href={adminBasePath}
                variant="quiet"
                style="min-height:1.85rem;padding:0.2rem 0.55rem;font-size:0.78rem"
              >
                Back to Admin
              </ButtonLink>
            )}
            <HarbourBadge tone="default">
              {isPortalAdmin ? "Admin" : "Moderator"}
            </HarbourBadge>
          </div>
        ),
        sidebar: (
          <StudioSidebarNav
            sections={navSections}
            footer={
              <div mix={studioSidebarFooterRowStyles}>
                <span style="font-size:0.74rem;color:var(--hui-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                  {footerLabel ??
                    actorHandle ??
                    formatAccountLabel(actorDid, memberDirectory).primary}
                </span>
                <a
                  href={liveSiteHref}
                  data-rmx-document
                  mix={studioFooterLinkStyles}
                >
                  View listing
                </a>
              </div>
            }
          />
        ),
        main: (
          <StudioMainPane dialog={editorDialog}>
            {notice && <Notice tone="success">{notice}</Notice>}
            {error && <Notice tone="danger">{error}</Notice>}
            {mainBody}
          </StudioMainPane>
        ),
      })}
    </ManageDocument>
  );
}

// =============================================================================
// Main Exported Workbench Renderer (Used by BOTH Live /manage & UI Showcase)
// =============================================================================

export function renderHarbourManagePage(
  props: HarbourManagePageProps,
): RemixNode {
  if (props.portalEntity) {
    return renderEntityPortalPage(props, props.portalEntity);
  }

  const {
    actorDid,
    actorHandle,
    activeTab,
    jobStatusFilter = "pending",
    mediaFilter = "all",
    entityKindFilter,
    searchQuery,
    editId,
    isNew,
    selectedEntityId,
    notice,
    error,
    snapshot,
    analytics,
    mediaAssets = [],
    basePath = "/manage",
    actionPath = "/manage/action",
    portalHrefForEntity = (slug: string) => `/manage/${slug}`,
    extraQueryParams,
    topRightSlot,
    extraNavSections = [],
    footerLabel,
    liveSiteHref = "/",
    memberDirectory,
  } = props;

  const { capabilities } = snapshot;
  const allowedTabs = getAllowedManageTabs(capabilities);
  const allowedSet = new Set(allowedTabs);
  const isAnyAdmin =
    capabilities.isSuperadmin || capabilities.adminEntityIds.length > 0;

  const buildHref = (overrides: Record<string, string | undefined>) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(extraQueryParams ?? {})) {
      if (v) sp.set(k, v);
    }
    const tab = overrides.tab ?? activeTab;
    if (tab && tab !== "overview") sp.set("tab", tab);
    for (const key of [
      "status",
      "filter",
      "kind",
      "q",
      "edit",
      "new",
      "entity",
    ]) {
      const val = overrides[key];
      if (val) sp.set(key, val);
    }
    const qs = sp.toString();
    return qs ? `${basePath}?${qs}` : basePath;
  };

  const pendingJobs = snapshot.jobs.filter((j) => j.job_status === "pending");
  const publishedJobs = snapshot.jobs.filter(
    (j) => j.job_status === "published",
  );

  // Active portals = ONLY entities that actually have role grants or site-wide grants
  // (plus an entity explicitly chosen via ?entity=<id> from "Manage Access").
  const activeAccessIds = new Set<string>();
  for (const r of snapshot.roleTuples) activeAccessIds.add(r.entity_id);
  for (const c of snapshot.capabilityTuples) {
    if (c.subject_type === "entity") activeAccessIds.add(c.subject_id);
  }
  if (selectedEntityId) activeAccessIds.add(selectedEntityId);
  const activeAccessEntities = snapshot.entities.filter((e) =>
    activeAccessIds.has(e.entity_id),
  );

  const entityNameBySlug = new Map(
    snapshot.entities.map((e) => [e.entity_slug, e.entity_name]),
  );
  const formatAffLabel = (slug: string) =>
    entityNameBySlug.get(slug) ?? humanizeIdentifier(slug);

  const navSections: StudioNavSection[] = [
    {
      title: "Home",
      items: [
        {
          id: "overview",
          label: "Dashboard",
          href: buildHref({ tab: "overview" }),
          active: activeTab === "overview",
        },
        {
          id: "jobs",
          label: "Job Review",
          href: buildHref({ tab: "jobs" }),
          active: activeTab === "jobs",
          badge: pendingJobs.length > 0 ? pendingJobs.length : null,
          badgeTone: "accent",
        },
      ],
    },
    {
      title: "Directory",
      items: [
        ...(allowedSet.has("entities")
          ? [
              {
                id: "entities",
                label: "Listings",
                href: buildHref({ tab: "entities" }),
                active: activeTab === "entities",
              },
            ]
          : []),
        ...(allowedSet.has("events")
          ? [
              {
                id: "events",
                label: "Events",
                href: buildHref({ tab: "events" }),
                active: activeTab === "events",
              },
            ]
          : []),
        ...(allowedSet.has("news")
          ? [
              {
                id: "news",
                label: "News",
                href: buildHref({ tab: "news" }),
                active: activeTab === "news",
              },
            ]
          : []),
        ...(allowedSet.has("media")
          ? [
              {
                id: "media",
                label: "Media",
                href: buildHref({ tab: "media" }),
                active: activeTab === "media",
              },
            ]
          : []),
      ],
    },
    ...(allowedSet.has("access") ||
    allowedSet.has("imports") ||
    allowedSet.has("analytics") ||
    allowedSet.has("audit")
      ? [
          {
            title: "Operations",
            items: [
              ...(allowedSet.has("access")
                ? [
                    {
                      id: "access",
                      label: "Access",
                      href: buildHref({
                        tab: "access",
                        entity: activeAccessEntities[0]?.entity_id,
                      }),
                      active: activeTab === "access",
                    },
                  ]
                : []),
              ...(allowedSet.has("imports")
                ? [
                    {
                      id: "imports",
                      label: "Imports",
                      href: buildHref({ tab: "imports" }),
                      active: activeTab === "imports",
                    },
                  ]
                : []),
              ...(allowedSet.has("analytics")
                ? [
                    {
                      id: "analytics",
                      label: "Analytics",
                      href: buildHref({ tab: "analytics" }),
                      active: activeTab === "analytics",
                    },
                  ]
                : []),
              ...(allowedSet.has("audit")
                ? [
                    {
                      id: "audit",
                      label: "Activity",
                      href: buildHref({ tab: "audit" }),
                      active: activeTab === "audit",
                    },
                  ]
                : []),
            ],
          },
        ]
      : []),
    ...extraNavSections,
  ];

  let mainBody: RemixNode;
  let editorDialog: RemixNode = null;

  // ===========================================================================
  // TAB: OVERVIEW (Review Front-and-Center + Silicon Harbour Section Grid)
  // ===========================================================================
  if (activeTab === "overview") {
    const failingImports = snapshot.importSources.filter(
      (s) => s.enabled === 1 && s.last_status === "error",
    );
    const hasPending = pendingJobs.length > 0;
    const overviewCards: Array<{
      id: string;
      title: string;
      meta?: string;
      description: string;
      href: string;
      createHref?: string;
    }> = [
      {
        id: "entities",
        title: "Directory Listings",
        meta: `${snapshot.entities.length} listings`,
        description:
          "Companies, groups, schools, people, and projects across Newfoundland and Labrador.",
        href: buildHref({ tab: "entities" }),
        createHref: capabilities.canManageEntities
          ? buildHref({ tab: "entities", new: "1" })
          : undefined,
      },
      {
        id: "jobs",
        title: "Job Review",
        meta: `${publishedJobs.length} active`,
        description:
          "Approve, hide, or block newly submitted and imported job postings.",
        href: buildHref({ tab: "jobs", status: "pending" }),
      },
      ...(allowedSet.has("events")
        ? [
            {
              id: "events",
              title: "Events",
              meta: `${snapshot.events.length} events`,
              description: "Local meetups and recurring events.",
              href: buildHref({ tab: "events" }),
              createHref: buildHref({ tab: "events", new: "1" }),
            },
          ]
        : []),
      ...(allowedSet.has("news")
        ? [
            {
              id: "news",
              title: "News",
              meta: `${snapshot.news.length} stories`,
              description: "Announcements and community stories.",
              href: buildHref({ tab: "news" }),
              createHref: buildHref({ tab: "news", new: "1" }),
            },
          ]
        : []),
      ...(allowedSet.has("access")
        ? [
            {
              id: "access",
              title: "Access & Portals",
              meta:
                activeAccessEntities.length > 0
                  ? `${activeAccessEntities.length} active`
                  : undefined,
              description:
                "Collaborator access and portals for organizations and people.",
              href: buildHref({
                tab: "access",
                entity: activeAccessEntities[0]?.entity_id,
              }),
            },
          ]
        : []),
      ...(allowedSet.has("analytics")
        ? [
            {
              id: "analytics",
              title: "Site Analytics",
              meta: analytics
                ? `${analytics.totals.views.toLocaleString()} views`
                : undefined,
              description: "Pageviews and top pages.",
              href: buildHref({ tab: "analytics" }),
            },
          ]
        : []),
    ];

    mainBody = (
      <>
        <div mix={kpiStripStyles}>
          <div
            mix={kpiTileStyles}
            style={`border-top:3px solid ${hasPending ? "#d97706" : "#16a34a"}`}
          >
            <span mix={kpiLabelStyles}>Needs Review</span>
            <strong mix={kpiValueStyles}>{pendingJobs.length}</strong>
          </div>
          <div
            mix={kpiTileStyles}
            style="border-top:3px solid var(--hui-accent)"
          >
            <span mix={kpiLabelStyles}>Active Jobs</span>
            <strong mix={kpiValueStyles}>{publishedJobs.length}</strong>
          </div>
          <div
            mix={kpiTileStyles}
            style="border-top:3px solid var(--hui-border)"
          >
            <span mix={kpiLabelStyles}>Directory Listings</span>
            <strong mix={kpiValueStyles}>{snapshot.entities.length}</strong>
          </div>
          {capabilities.canReadAnalytics && (
            <div
              mix={kpiTileStyles}
              style="border-top:3px solid var(--hui-border)"
            >
              <span mix={kpiLabelStyles}>14-Day Views</span>
              <strong mix={kpiValueStyles}>
                {analytics ? analytics.totals.views.toLocaleString() : "-"}
              </strong>
            </div>
          )}
        </div>

        {failingImports.length > 0 && allowedSet.has("imports") && (
          <div style="border:1px solid #fecaca;background:#fef2f2;padding:1rem 1.25rem;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:0.75rem">
            <div>
              <strong style="color:#b91c1c;font-size:0.92rem">
                Import failures ({failingImports.length})
              </strong>
              <p style="margin:0.2rem 0 0;font-size:0.84rem;color:#991b1b">
                {failingImports.length} job source
                {failingImports.length === 1 ? " is" : "s are"} failing and may
                leave postings stale.
              </p>
            </div>
            <a
              href={buildHref({ tab: "imports" })}
              style="padding:0.4rem 0.8rem;background:#dc2626;color:#fff;font-size:0.8rem;font-weight:600;text-decoration:none"
            >
              Inspect imports
            </a>
          </div>
        )}

        <div
          style={`border:1px solid ${hasPending ? "#fde68a" : "#bbf7d0"};background:${hasPending ? "#fffbeb" : "#f0fdf4"};padding:1.15rem 1.35rem;display:flex;flex-direction:column;gap:0.85rem`}
        >
          <div style="display:flex;align-items:center;justify-content:space-between;gap:0.75rem;flex-wrap:wrap">
            <div style="display:flex;align-items:center;gap:0.65rem">
              <Heading
                level={2}
                style="font-size:1rem;color:var(--sh-heading);margin:0"
              >
                Jobs Waiting for Review
              </Heading>
              <span
                style={`padding:0.18rem 0.55rem;font-size:0.74rem;font-weight:600;background:${hasPending ? "#d97706" : "#16a34a"};color:#fff`}
              >
                {hasPending ? `${pendingJobs.length} waiting` : "All caught up"}
              </span>
            </div>
            <a
              href={buildHref({ tab: "jobs", status: "pending" })}
              style="font-size:0.84rem;font-weight:600;color:var(--sh-heading);text-decoration:none"
            >
              Open queue →
            </a>
          </div>
          {pendingJobs.length === 0 ? (
            <p style="margin:0;font-size:0.88rem;color:#166534">
              Everything has been reviewed. No job postings are waiting in the
              queue.
            </p>
          ) : (
            <div style="background:#fff;border:1px solid #fde68a;overflow:hidden">
              {pendingJobs.slice(0, 8).map((job) =>
                renderJobRow({
                  job,
                  actionPath,
                  tab: "overview",
                  showStatusBadge: false,
                  formatAffLabel,
                }),
              )}
            </div>
          )}
        </div>

        <div style="display:flex;flex-direction:column;gap:0.85rem">
          <Heading level={3} mix={sectionHeadingStyles}>
            Sections
          </Heading>
          <div mix={sectionGridStyles}>
            {overviewCards.map((card) => (
              <div key={card.id} mix={sectionTileStyles}>
                <div style="display:flex;flex-direction:column;gap:0.4rem">
                  <div style="display:flex;align-items:baseline;justify-content:space-between;gap:0.75rem">
                    <a href={card.href} mix={sectionTileStretchLinkStyles}>
                      {card.title}
                    </a>
                    {card.meta ? (
                      <span style="font-size:0.76rem;color:var(--hui-muted);font-variant-numeric:tabular-nums;white-space:nowrap">
                        {card.meta}
                      </span>
                    ) : null}
                  </div>
                  <p style="margin:0;font-size:0.84rem;color:var(--hui-muted);line-height:1.5">
                    {card.description}
                  </p>
                </div>
                {card.createHref ? (
                  <div style="display:flex;justify-content:flex-end;padding-top:0.15rem">
                    <a href={card.createHref} mix={sectionTileNewBtnStyles}>
                      + New
                    </a>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      </>
    );
  }

  // ===========================================================================
  // TAB: JOBS
  // ===========================================================================
  else if (activeTab === "jobs") {
    const countsByStatus = new Map<string, number>();
    for (const j of snapshot.jobs) {
      countsByStatus.set(
        j.job_status,
        (countsByStatus.get(j.job_status) ?? 0) + 1,
      );
    }
    const needle = searchQuery?.trim().toLowerCase() ?? "";
    const filteredJobs = snapshot.jobs.filter((j) => {
      if (j.job_status !== jobStatusFilter) return false;
      if (!needle) return true;
      return (
        j.job_title.toLowerCase().includes(needle) ||
        j.entity_name.toLowerCase().includes(needle) ||
        (j.department ?? "").toLowerCase().includes(needle)
      );
    });
    const editingJob = editId
      ? snapshot.jobs.find((j) => j.job_id === editId)
      : undefined;
    const closeJobsHref = buildHref({
      tab: "jobs",
      status: jobStatusFilter,
      q: searchQuery,
    });

    if ((editingJob || isNew) && snapshot.entities.length > 0) {
      editorDialog = (
        <StudioEditorDialog
          title={editingJob ? `Edit ${editingJob.job_title}` : "Post a Job"}
          subtitle={
            editingJob
              ? editingJob.entity_name
              : "Add a job posting to Silicon Harbour"
          }
          heroSlot={
            editingJob ? (
              <RecordThumb
                hero
                src={editingJob.entity_logo_r2_key}
                name={editingJob.entity_name}
              />
            ) : undefined
          }
          closeHref={closeJobsHref}
        >
          <form method="post" action={actionPath} mix={formStackStyles}>
            <input type="hidden" name="op" value="upsertJob" />
            <input type="hidden" name="tab" value="jobs" />
            <input type="hidden" name="status" value={jobStatusFilter} />
            {editingJob && (
              <input type="hidden" name="job_id" value={editingJob.job_id} />
            )}
            <div mix={formGridStyles}>
              <Field id="job-entity" label="Company / Organization">
                <select
                  id="job-entity"
                  name="entity_id"
                  required
                  style={SELECT_STYLE}
                >
                  {snapshot.entities.map((e) => (
                    <option
                      key={e.entity_id}
                      value={e.entity_id}
                      selected={editingJob?.entity_id === e.entity_id}
                    >
                      {e.entity_name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="job-title" label="Job Title">
                <Input
                  id="job-title"
                  name="job_title"
                  required
                  value={editingJob?.job_title ?? ""}
                  placeholder="Senior Software Engineer"
                />
              </Field>
              <Field id="job-url" label="Application Link">
                <Input
                  id="job-url"
                  name="job_url"
                  type="url"
                  value={editingJob?.job_url ?? ""}
                  placeholder="https://..."
                />
              </Field>
              <Field id="job-workplace" label="Workplace">
                <Input
                  id="job-workplace"
                  name="workplace_type"
                  value={editingJob?.workplace_type ?? ""}
                  placeholder="Hybrid, Remote, On-site"
                />
              </Field>
              <Field id="job-dept" label="Department">
                <Input
                  id="job-dept"
                  name="department"
                  value={editingJob?.department ?? ""}
                  placeholder="Engineering"
                />
              </Field>
              <Field id="job-location" label="Location">
                <Input
                  id="job-location"
                  name="job_location"
                  value={editingJob?.job_location ?? ""}
                  placeholder="St. John's, NL"
                />
              </Field>
              <Field id="job-apply" label="Apply Email / Instructions">
                <Input
                  id="job-apply"
                  name="apply_instructions"
                  value={editingJob?.apply_instructions ?? ""}
                  placeholder="careers@company.com (if no URL)"
                />
              </Field>
            </div>
            <Field id="job-desc" label="Job Description">
              <HarbourRichEditor
                id="job-desc"
                name="job_description"
                rows={5}
                value={editingJob?.job_description ?? ""}
                placeholder="Optional. Hosted at /jobs/:id when filled in."
              />
            </Field>
            <div mix={dialogFooterStyles}>
              <div style="display:flex;align-items:center;gap:0.5rem">
                <Button type="submit" variant="primary">
                  Save Job
                </Button>
                <ButtonLink href={closeJobsHref} variant="quiet">
                  Cancel
                </ButtonLink>
              </div>
            </div>
          </form>
        </StudioEditorDialog>
      );
    }

    mainBody = (
      <>
        <HarbourPageHeader
          title="Job Review"
          count={filteredJobs.length}
          description="Review newly submitted and imported job postings before they appear on Silicon Harbour."
          searchAction={basePath}
          searchQuery={searchQuery}
          searchPlaceholder="Search jobs or companies..."
          hiddenFields={{
            ...extraQueryParams,
            tab: "jobs",
            status: jobStatusFilter,
          }}
          pills={JOB_STATUSES.map((st) => ({
            label: JOB_STATUS_LABELS[st],
            href: buildHref({ tab: "jobs", status: st, q: searchQuery }),
            active: jobStatusFilter === st,
            count: countsByStatus.get(st) ?? 0,
          }))}
          rightSlot={<HarbourJobsOverflowMenu />}
          createHref={
            snapshot.entities.length > 0
              ? buildHref({ tab: "jobs", status: jobStatusFilter, new: "1" })
              : undefined
          }
          createLabel="+ Post Job"
        />

        <div mix={listCardStyles}>
          {filteredJobs.length === 0 ? (
            <div mix={emptyStateStyles}>
              <Text tone="muted">
                {jobStatusFilter === "pending" && !needle
                  ? "All caught up. No job postings are waiting for review."
                  : "No job postings match these filters."}
              </Text>
            </div>
          ) : (
            filteredJobs.slice(0, 100).map((job) =>
              renderJobRow({
                job,
                actionPath,
                tab: "jobs",
                statusFilter: jobStatusFilter,
                editHref: buildHref({
                  tab: "jobs",
                  status: jobStatusFilter,
                  q: searchQuery,
                  edit: job.job_id,
                }),
                showStatusBadge: true,
                formatAffLabel,
              }),
            )
          )}
        </div>
      </>
    );
  }

  // ===========================================================================
  // TAB: ENTITIES (Directory Listings: Search + Filter + Inline Edit/Create)
  // ===========================================================================
  else if (activeTab === "entities") {
    const canEditAny = capabilities.canManageEntities || isAnyAdmin;
    const activeKind = normalizeTabKind(entityKindFilter || "company");
    const countsByKind = new Map<string, number>();
    for (const e of snapshot.entities) {
      const k = normalizeTabKind(e.entity_kind);
      countsByKind.set(k, (countsByKind.get(k) ?? 0) + 1);
    }
    const needle = searchQuery?.trim().toLowerCase() ?? "";
    const filteredEntities = snapshot.entities.filter((e) => {
      if (normalizeTabKind(e.entity_kind) !== activeKind) return false;
      if (!needle) return true;
      return (
        e.entity_name.toLowerCase().includes(needle) ||
        e.entity_slug.toLowerCase().includes(needle) ||
        (e.entity_description ?? "").toLowerCase().includes(needle)
      );
    });
    const editingEntity =
      canEditAny && editId
        ? snapshot.entities.find((e) => e.entity_id === editId)
        : undefined;
    const showNew = capabilities.canManageEntities && Boolean(isNew);
    const closeEntitiesHref = buildHref({
      tab: "entities",
      kind: activeKind,
      q: searchQuery,
    });

    if (editingEntity || showNew) {
      const initialKind = editingEntity?.entity_kind ?? activeKind;
      const existingTags = editingEntity?.tags ?? [];
      const isTechCompany = existingTags.includes("tech-company");
      const existingTechCategory =
        existingTags.find((t) => TECH_CATEGORY_SLUGS.has(t)) ?? "";
      const extraTags = existingTags.filter(
        (t) => t !== "tech-company" && !TECH_CATEGORY_SLUGS.has(t),
      );
      const extraTagsCsv = extraTags.join(", ");
      const tagCountsByKind = new Map<string, Map<string, number>>();
      for (const ent of snapshot.entities) {
        const k = ent.entity_kind;
        let kindMap = tagCountsByKind.get(k);
        if (!kindMap) {
          kindMap = new Map();
          tagCountsByKind.set(k, kindMap);
        }
        for (const t of ent.tags) {
          if (t === "tech-company" || TECH_CATEGORY_SLUGS.has(t)) continue;
          kindMap.set(t, (kindMap.get(t) ?? 0) + 1);
        }
      }
      const tagsByKindJson = JSON.stringify(
        Object.fromEntries(
          Array.from(tagCountsByKind.entries()).map(([k, map]) => [
            k,
            Array.from(map.entries())
              .map(([slug, count]) => ({ slug, count }))
              .toSorted(
                (a, b) => b.count - a.count || a.slug.localeCompare(b.slug),
              ),
          ]),
        ),
      );
      const existingBuiltBy = editingEntity
        ? snapshot.relations.find(
            (r) =>
              r.entity_id === editingEntity.entity_id &&
              r.relation_kind === "built_by",
          )?.related_entity_id ?? ""
        : "";
      const builderEntities = snapshot.entities
        .filter(
          (e) =>
            e.entity_kind === "company" ||
            e.entity_kind === "group" ||
            e.entity_kind === "education",
        )
        .toSorted((a, b) => a.entity_name.localeCompare(b.entity_name));
      const kindPlaceholders: Record<
        string,
        { name: string; slug: string; website: string; descLabel: string }
      > = {
        company: {
          name: "CoLab Software",
          slug: "colab",
          website: "https://colabsoftware.com",
          descLabel: "Description",
        },
        person: {
          name: "Jane Doe",
          slug: "jane-doe",
          website: "https://janedoe.dev",
          descLabel: "Bio",
        },
        technology: {
          name: "TypeScript",
          slug: "typescript",
          website: "https://www.typescriptlang.org",
          descLabel: "Description",
        },
        project: {
          name: "Silicon Harbour",
          slug: "silicon-harbour",
          website: "https://siliconharbour.dev",
          descLabel: "Description",
        },
        product: {
          name: "Spellbook",
          slug: "spellbook",
          website: "https://spellbook.legal",
          descLabel: "Description",
        },
        group: {
          name: "CTSNL",
          slug: "ctsnl",
          website: "https://ctsnl.ca",
          descLabel: "About",
        },
        education: {
          name: "Memorial University",
          slug: "mun",
          website: "https://mun.ca",
          descLabel: "About",
        },
      };
      const ph = kindPlaceholders[initialKind] ?? kindPlaceholders.company!;

      editorDialog = (
        <StudioEditorDialog
          title={
            editingEntity
              ? `Edit ${editingEntity.entity_name}`
              : `New ${formatEntityKind(initialKind)}`
          }
          subtitle={
            editingEntity
              ? `siliconharbour.dev/directory/${editingEntity.entity_slug}`
              : `Add a ${formatEntityKind(initialKind).toLowerCase()} to the Silicon Harbour directory`
          }
          closeHref={closeEntitiesHref}
        >
          <form
            method="post"
            action={actionPath}
            mix={formStackStyles}
            data-entity-kind-form=""
          >
            <input type="hidden" name="op" value="upsertEntity" />
            <input type="hidden" name="tab" value="entities" />
            <input type="hidden" name="kind" value={activeKind} />
            <input type="hidden" name="entity_tags_submitted" value="1" />
            {searchQuery && (
              <input type="hidden" name="q" value={searchQuery} />
            )}
            {editingEntity && (
              <input
                type="hidden"
                name="entity_id"
                value={editingEntity.entity_id}
              />
            )}
            <HarbourImageField
              inputName="entity_logo_r2_key"
              currentUrl={
                editingEntity?.entity_logo_r2_key ??
                (editingEntity?.entity_kind === "technology"
                  ? getBundledTechIconSrc(editingEntity.entity_slug)
                  : null)
              }
              folder="entities"
              slug={editingEntity?.entity_slug ?? "listing"}
              aspect="square"
              previewMode={initialKind === "person" ? "person" : "company"}
              previewTitle={
                editingEntity?.entity_name ?? formatEntityKind(initialKind)
              }
            />
            <div mix={formGridStyles}>
              <Field id="e-name" label="Name">
                <Input
                  id="e-name"
                  name="entity_name"
                  required
                  value={editingEntity?.entity_name ?? ""}
                  placeholder={ph.name}
                />
              </Field>
              <Field id="e-slug" label="URL Path">
                <Input
                  id="e-slug"
                  name="entity_slug"
                  required
                  value={editingEntity?.entity_slug ?? ""}
                  placeholder={ph.slug}
                />
              </Field>
              <Field id="e-kind" label="Type">
                <select
                  id="e-kind"
                  name="entity_kind"
                  required
                  data-entity-kind-select=""
                  style={SELECT_STYLE}
                >
                  {ENTITY_KIND_TABS.map(([k]) => (
                    <option key={k} value={k} selected={initialKind === k}>
                      {formatEntityKind(k)}
                    </option>
                  ))}
                </select>
              </Field>
              <div style="grid-column:1/-1">
                <Field id="e-website" label="Website">
                  <Input
                    id="e-website"
                    name="entity_website"
                    type="url"
                    value={editingEntity?.entity_website ?? ""}
                    placeholder={ph.website}
                  />
                </Field>
              </div>
            </div>

            {/* Company-specific properties */}
            <div
              data-show-for-kinds="company"
              style={initialKind === "company" ? "" : "display:none"}
            >
              <label style="display:inline-flex;align-items:center;gap:0.55rem;font-size:0.86rem;cursor:pointer;color:var(--hui-ink)">
                <input
                  type="checkbox"
                  name="is_tech_company"
                  value="1"
                  checked={isTechCompany}
                />
                <span>
                  Tech company (include all roles from this company on community
                  tech job boards)
                </span>
              </label>
            </div>

            {/* Technology-specific properties */}
            <div
              data-show-for-kinds="technology"
              style={initialKind === "technology" ? "" : "display:none"}
            >
              <Field id="e-tech-cat" label="Technology Category">
                <select
                  id="e-tech-cat"
                  name="tech_category"
                  style={SELECT_STYLE}
                >
                  <option value="">Uncategorized (Other)</option>
                  {TECH_CATEGORY_OPTIONS.map(([slug, label]) => (
                    <option
                      key={slug}
                      value={slug}
                      selected={existingTechCategory === slug}
                    >
                      {label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>

            {/* Project / Product-specific properties */}
            <div
              data-show-for-kinds="project,product"
              style={
                initialKind === "project" || initialKind === "product"
                  ? ""
                  : "display:none"
              }
            >
              <Field id="e-built-by" label="Built By (Company or Organization)">
                <select
                  id="e-built-by"
                  name="built_by_entity_id"
                  style={SELECT_STYLE}
                >
                  <option value="">Independent / Not linked</option>
                  {builderEntities.map((b) => (
                    <option
                      key={b.entity_id}
                      value={b.entity_id}
                      selected={existingBuiltBy === b.entity_id}
                    >
                      {b.entity_name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>

            <Field id="e-tags-entry" label="Tags">
              <div
                class="sh-tag-wrap"
                data-harbour-tags=""
                data-tags-by-kind={tagsByKindJson}
                data-initial-kind={initialKind}
              >
                <div
                  data-tag-chips=""
                  style="display:contents"
                >
                  {extraTags.map((tag) => (
                    <span key={tag} class="sh-tag-chip" data-tag-val={tag}>
                      <span>{tag}</span>
                      <button
                        type="button"
                        class="sh-tag-chip-rm"
                        data-tag-remove={tag}
                        aria-label={`Remove ${tag}`}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
                <input
                  id="e-tags-entry"
                  type="text"
                  class="sh-tag-entry"
                  data-tag-entry=""
                  placeholder="Select or type a tag..."
                  autoComplete="off"
                />
                <input
                  type="hidden"
                  id="e-tags"
                  name="entity_tags_csv"
                  value={extraTagsCsv}
                  data-tag-hidden=""
                />
                <div
                  class="sh-wiki-popover"
                  data-tag-popover=""
                  style="display:none"
                >
                  <div class="sh-wiki-results" data-tag-results="" />
                </div>
              </div>
            </Field>

            <Field id="e-desc" label={ph.descLabel}>
              <HarbourRichEditor
                id="e-desc"
                name="entity_description"
                rows={4}
                value={editingEntity?.entity_description ?? ""}
                placeholder="Write a description."
              />
            </Field>
            <div mix={dialogFooterStyles}>
              <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap">
                <Button type="submit" variant="primary">
                  Save Changes
                </Button>
                {editingEntity && capabilities.isSuperadmin && (
                  <ButtonLink
                    href={buildHref({
                      tab: "access",
                      entity: editingEntity.entity_id,
                    })}
                    variant="secondary"
                  >
                    Manage Access
                  </ButtonLink>
                )}
              </div>
              {editingEntity && capabilities.canManageEntities && (
                <Button
                  type="submit"
                  form="delete-entity-form"
                  variant="danger"
                >
                  Delete Listing
                </Button>
              )}
            </div>
          </form>
          {editingEntity && capabilities.canManageEntities && (
            <form
              id="delete-entity-form"
              method="post"
              action={actionPath}
              style="display:none"
            >
              <input type="hidden" name="op" value="deleteEntity" />
              <input type="hidden" name="tab" value="entities" />
              <input type="hidden" name="kind" value={activeKind} />
              <input
                type="hidden"
                name="entity_id"
                value={editingEntity.entity_id}
              />
            </form>
          )}
        </StudioEditorDialog>
      );
    }

    mainBody = (
      <>
        <HarbourPageHeader
          title="Directory Listings"
          count={filteredEntities.length}
          description={
            capabilities.canManageEntities
              ? "Companies, groups, schools, people, and projects."
              : "Listings in your organization."
          }
          searchAction={basePath}
          searchQuery={searchQuery}
          searchPlaceholder="Search listings..."
          hiddenFields={{
            ...extraQueryParams,
            tab: "entities",
            kind: activeKind,
          }}
          pills={ENTITY_KIND_TABS.map(([k, label]) => ({
            label,
            href: buildHref({
              tab: "entities",
              kind: k,
              q: searchQuery,
            }),
            active: activeKind === k,
            count: countsByKind.get(k) ?? 0,
          }))}
          createHref={
            capabilities.canManageEntities
              ? buildHref({
                  tab: "entities",
                  kind: activeKind,
                  q: searchQuery,
                  new: "1",
                })
              : undefined
          }
          createLabel={`+ New ${formatEntityKind(activeKind)}`}
        />

        {activeKind === "technology" ? (
          (() => {
            const techUsageCount = new Map<string, number>();
            for (const rel of snapshot.relations) {
              if (rel.relation_kind !== "uses_technology") continue;
              techUsageCount.set(
                rel.related_entity_id,
                (techUsageCount.get(rel.related_entity_id) ?? 0) + 1,
              );
            }
            const byCategory = new Map<string, EnrichedHarbourEntity[]>();
            for (const tech of filteredEntities) {
              const cat = tech.tags[0] || "specialized";
              const list = byCategory.get(cat) ?? [];
              list.push(tech);
              byCategory.set(cat, list);
            }
            const categories = Array.from(byCategory.entries()).toSorted(
              ([a], [b]) => {
                const oa = TECH_CATEGORY_META[a]?.order ?? 50;
                const ob = TECH_CATEGORY_META[b]?.order ?? 50;
                return oa !== ob ? oa - ob : a.localeCompare(b);
              },
            );
            if (categories.length === 0) {
              return (
                <div mix={listCardStyles}>
                  <div mix={emptyStateStyles}>
                    <Text tone="muted">No technologies matched your search.</Text>
                  </div>
                </div>
              );
            }
            return (
              <div style="display:flex;flex-direction:column;gap:1.65rem">
                {categories.map(([cat, list]) => {
                  const sorted = list.toSorted((a, b) => {
                    const ca = techUsageCount.get(a.entity_id) ?? 0;
                    const cb = techUsageCount.get(b.entity_id) ?? 0;
                    return cb !== ca
                      ? cb - ca
                      : a.entity_name.localeCompare(b.entity_name);
                  });
                  return (
                    <section
                      key={cat}
                      style="display:flex;flex-direction:column;gap:0.75rem"
                    >
                      <h2 mix={manageTechCategoryHeaderStyles} style="margin:0">
                        <span>{formatTechCategory(cat)}</span>
                        <span style="font-size:0.8rem;font-weight:400;color:var(--hui-muted);font-variant-numeric:tabular-nums">
                          ({sorted.length})
                        </span>
                      </h2>
                      <div mix={manageTechGridStyles}>
                        {sorted.map((tech) => {
                          const editHref = buildHref({
                            tab: "entities",
                            kind: activeKind,
                            q: searchQuery,
                            edit: tech.entity_id,
                          });
                          const count = techUsageCount.get(tech.entity_id) ?? 0;
                          const iconSrc =
                            resolveImageSrc(tech.entity_logo_r2_key) ??
                            getBundledTechIconSrc(tech.entity_slug);
                          const cardInner = (
                            <>
                              {iconSrc ? (
                                <img
                                  src={iconSrc}
                                  alt=""
                                  loading="lazy"
                                  style="width:1.4rem;height:1.4rem;object-fit:contain;flex-shrink:0"
                                />
                              ) : (
                                <span style="width:1.4rem;height:1.4rem;display:inline-flex;align-items:center;justify-content:center;background:var(--sh-tint);color:var(--hui-muted);font-size:0.7rem;font-weight:600;flex-shrink:0">
                                  {tech.entity_name.charAt(0).toUpperCase()}
                                </span>
                              )}
                              <div style="min-width:0;flex:1;display:flex;flex-direction:column;gap:0.08rem">
                                <span style="font-size:0.86rem;font-weight:600;color:var(--hui-ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">
                                  {tech.entity_name}
                                </span>
                                <span style="font-size:0.72rem;color:var(--hui-muted);font-variant-numeric:tabular-nums">
                                  {count === 1
                                    ? "1 company"
                                    : `${count} companies`}
                                </span>
                              </div>
                            </>
                          );
                          return canEditAny ? (
                            <a
                              key={tech.entity_id}
                              href={editHref}
                              data-rmx-prefetch="intent"
                              aria-label={`Edit ${tech.entity_name}`}
                              mix={manageTechCardStyles}
                              style={count === 0 ? "opacity:0.65" : undefined}
                            >
                              {cardInner}
                            </a>
                          ) : (
                            <div
                              key={tech.entity_id}
                              mix={manageTechCardStyles}
                              style={count === 0 ? "opacity:0.65" : undefined}
                            >
                              {cardInner}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  );
                })}
              </div>
            );
          })()
        ) : (
          <div mix={listCardStyles}>
            {filteredEntities.length === 0 ? (
              <div mix={emptyStateStyles}>
                <Text tone="muted">No listings matched your search.</Text>
              </div>
            ) : (
              filteredEntities.slice(0, 150).map((entity) => {
                const editHref = buildHref({
                  tab: "entities",
                  kind: activeKind,
                  q: searchQuery,
                  edit: entity.entity_id,
                });
                const domain = entity.entity_website
                  ? entity.entity_website
                      .replace(/^https?:\/\//, "")
                      .replace(/\/$/, "")
                  : null;
                const rowContent = (
                  <>
                    <div style="display:flex;align-items:center;gap:0.9rem;min-width:0;flex:1">
                      <RecordThumb
                        src={entity.entity_logo_r2_key}
                        name={entity.entity_name}
                        cover={entity.entity_kind === "person"}
                        size="lg"
                      />
                      <div style="display:flex;flex-direction:column;gap:0.14rem;min-width:0">
                        <div style="font-size:0.92rem;font-weight:600;color:var(--hui-ink);line-height:1.3">
                          {entity.entity_name}
                        </div>
                        {(domain || entity.entity_description) && (
                          <div style="font-size:0.79rem;color:var(--hui-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:44rem">
                            {domain}
                            {domain && entity.entity_description ? " · " : ""}
                            {entity.entity_description ?? ""}
                          </div>
                        )}
                      </div>
                    </div>
                    <div style="display:flex;align-items:center;gap:0.5rem;flex-shrink:0">
                      {entity.affiliations.map((aff) => (
                        <HarbourBadge key={aff} tone="default">
                          {formatAffLabel(aff)}
                        </HarbourBadge>
                      ))}
                      {canEditAny && (
                        <span aria-hidden="true" mix={entityRowChevronStyles}>
                          ›
                        </span>
                      )}
                    </div>
                  </>
                );

                return canEditAny ? (
                  <a
                    key={entity.entity_id}
                    href={editHref}
                    data-vt-row="1"
                    data-vt-hero="1"
                    data-rmx-prefetch="intent"
                    aria-label={`Edit ${entity.entity_name}`}
                    mix={entityRowLinkStyles}
                  >
                    {rowContent}
                  </a>
                ) : (
                  <div key={entity.entity_id} mix={entityRowStaticStyles}>
                    {rowContent}
                  </div>
                );
              })
            )}
          </div>
        )}
      </>
    );
  }

  // ===========================================================================
  // TAB: EVENTS
  // ===========================================================================
  else if (activeTab === "events") {
    const needle = searchQuery?.trim().toLowerCase() ?? "";
    const filteredEvents = snapshot.events.filter(
      (ev) =>
        !needle ||
        ev.event_title.toLowerCase().includes(needle) ||
        (ev.organizer_name ?? "").toLowerCase().includes(needle) ||
        (ev.event_location ?? "").toLowerCase().includes(needle),
    );
    const editingEvent = editId
      ? snapshot.events.find((ev) => ev.event_id === editId)
      : undefined;
    const closeEventsHref = buildHref({ tab: "events", q: searchQuery });

    if (editingEvent || isNew) {
      editorDialog = (
        <StudioEditorDialog
          title={
            editingEvent ? `Edit ${editingEvent.event_title}` : "New Event"
          }
          subtitle={
            editingEvent
              ? `siliconharbour.dev/events/${editingEvent.event_slug}`
              : undefined
          }
          closeHref={closeEventsHref}
        >
          <form method="post" action={actionPath} mix={formStackStyles}>
            <input type="hidden" name="op" value="upsertEvent" />
            <input type="hidden" name="tab" value="events" />
            {editingEvent && (
              <input
                type="hidden"
                name="event_id"
                value={editingEvent.event_id}
              />
            )}
            <HarbourImageField
              inputName="cover_r2_key"
              currentUrl={editingEvent?.cover_r2_key ?? null}
              folder="events"
              slug={editingEvent?.event_slug ?? "event"}
              aspect="wide"
              previewMode="event"
              previewTitle={editingEvent?.event_title ?? "Community Event"}
            />
            <div mix={formGridStyles}>
              <Field id="ev-title" label="Title">
                <Input
                  id="ev-title"
                  name="event_title"
                  required
                  value={editingEvent?.event_title ?? ""}
                  placeholder="NL Rust Meetup"
                />
              </Field>
              <Field id="ev-slug" label="URL Path">
                <Input
                  id="ev-slug"
                  name="event_slug"
                  required
                  value={editingEvent?.event_slug ?? ""}
                  placeholder="nl-rust-meetup"
                />
              </Field>
              <Field id="ev-org" label="Organizer">
                <select
                  id="ev-org"
                  name="organizer_entity_id"
                  style={SELECT_STYLE}
                >
                  <option value="">Independent</option>
                  {snapshot.entities.map((e) => (
                    <option
                      key={e.entity_id}
                      value={e.entity_id}
                      selected={
                        editingEvent?.organizer_entity_id === e.entity_id
                      }
                    >
                      {e.entity_name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="ev-starts" label="Starts At">
                <Input
                  id="ev-starts"
                  name="starts_at"
                  type="datetime-local"
                  required
                  value={toDatetimeLocalValue(editingEvent?.starts_at)}
                />
              </Field>
              <Field id="ev-loc" label="Location">
                <Input
                  id="ev-loc"
                  name="event_location"
                  value={editingEvent?.event_location ?? ""}
                  placeholder="St. John's, NL"
                />
              </Field>
              <Field id="ev-url" label="Event Link">
                <Input
                  id="ev-url"
                  name="event_url"
                  type="url"
                  value={editingEvent?.event_url ?? ""}
                  placeholder="https://..."
                />
              </Field>
            </div>
            <div mix={dialogFooterStyles}>
              <div style="display:flex;align-items:center;gap:0.5rem">
                <Button type="submit" variant="primary">
                  Save Event
                </Button>
                <ButtonLink href={closeEventsHref} variant="quiet">
                  Cancel
                </ButtonLink>
              </div>
              {editingEvent && capabilities.canManageEvents && (
                <Button
                  type="submit"
                  form="delete-event-form"
                  variant="danger"
                >
                  Delete Event
                </Button>
              )}
            </div>
          </form>
          {editingEvent && capabilities.canManageEvents && (
            <form
              id="delete-event-form"
              method="post"
              action={actionPath}
              style="display:none"
            >
              <input type="hidden" name="op" value="deleteEvent" />
              <input type="hidden" name="tab" value="events" />
              <input
                type="hidden"
                name="event_id"
                value={editingEvent.event_id}
              />
            </form>
          )}
        </StudioEditorDialog>
      );
    }

    mainBody = (
      <>
        <HarbourPageHeader
          title="Events"
          count={filteredEvents.length}
          description="Local meetups and recurring events."
          searchAction={basePath}
          searchQuery={searchQuery}
          searchPlaceholder="Search events..."
          hiddenFields={{ ...extraQueryParams, tab: "events" }}
          createHref={buildHref({ tab: "events", new: "1" })}
          createLabel="+ New Event"
        />

        {filteredEvents.length === 0 ? (
          <div mix={listCardStyles}>
            <div mix={emptyStateStyles}>
              <Text tone="muted">No events found.</Text>
            </div>
          </div>
        ) : (
          <div mix={tableCardStyles}>
            <table mix={harbourTableStyles}>
              <thead>
                <tr>
                  <th scope="col">Event</th>
                  <th scope="col">Organizer</th>
                  <th scope="col">Date</th>
                  <th scope="col" data-align="right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredEvents.slice(0, 100).map((ev) => (
                  <tr key={ev.event_id} data-vt-row="1">
                    <td>
                      <div style="display:flex;align-items:center;gap:0.75rem;min-width:0">
                        <RecordThumb
                          cover
                          src={ev.cover_r2_key ?? ev.icon_r2_key}
                          name={ev.event_title}
                        />
                        <div style="min-width:0">
                          <strong style="font-size:0.88rem;font-weight:600">
                            {ev.event_title}
                          </strong>
                          {ev.event_location && (
                            <div style="font-size:0.78rem;color:var(--hui-muted)">
                              {ev.event_location}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td>{ev.organizer_name ?? "Independent"}</td>
                    <td style="white-space:nowrap">
                      {formatDateTime(ev.starts_at)}
                    </td>
                    <td data-align="right">
                      <div data-sh-actions="1" mix={rowActionsStyles}>
                        <ButtonLink
                          href={buildHref({
                            tab: "events",
                            q: searchQuery,
                            edit: ev.event_id,
                          })}
                          data-vt-hero="1"
                          variant="secondary"
                        >
                          Edit
                        </ButtonLink>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </>
    );
  }

  // ===========================================================================
  // TAB: NEWS
  // ===========================================================================
  else if (activeTab === "news") {
    const needle = searchQuery?.trim().toLowerCase() ?? "";
    const filteredNews = snapshot.news.filter(
      (n) =>
        !needle ||
        n.news_title.toLowerCase().includes(needle) ||
        (n.entity_name ?? "").toLowerCase().includes(needle),
    );
    const editingNews = editId
      ? snapshot.news.find((n) => n.news_id === editId)
      : undefined;
    const closeNewsHref = buildHref({ tab: "news", q: searchQuery });

    if (editingNews || isNew) {
      editorDialog = (
        <StudioEditorDialog
          title={editingNews ? `Edit ${editingNews.news_title}` : "New Story"}
          closeHref={closeNewsHref}
        >
          <form method="post" action={actionPath} mix={formStackStyles}>
            <input type="hidden" name="op" value="upsertNewsItem" />
            <input type="hidden" name="tab" value="news" />
            {editingNews && (
              <input type="hidden" name="news_id" value={editingNews.news_id} />
            )}
            <HarbourImageField
              inputName="cover_r2_key"
              currentUrl={editingNews?.cover_r2_key ?? null}
              folder="news"
              slug={editingNews?.news_slug ?? "story"}
              aspect="wide"
              previewMode="news"
              previewTitle={editingNews?.news_title ?? "Community Story"}
            />
            <div mix={formGridStyles}>
              <Field id="n-title" label="Headline">
                <Input
                  id="n-title"
                  name="news_title"
                  required
                  value={editingNews?.news_title ?? ""}
                  placeholder="CoLab Announces Milestone"
                />
              </Field>
              <Field id="n-slug" label="URL Path">
                <Input
                  id="n-slug"
                  name="news_slug"
                  required
                  value={editingNews?.news_slug ?? ""}
                  placeholder="colab-milestone"
                />
              </Field>
              <Field id="n-entity" label="Organization">
                <select id="n-entity" name="entity_id" style={SELECT_STYLE}>
                  <option value="">Community-wide</option>
                  {snapshot.entities.map((e) => (
                    <option
                      key={e.entity_id}
                      value={e.entity_id}
                      selected={editingNews?.entity_id === e.entity_id}
                    >
                      {e.entity_name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="n-url" label="Article Link">
                <Input
                  id="n-url"
                  name="news_url"
                  type="url"
                  value={editingNews?.news_url ?? ""}
                  placeholder="https://..."
                />
              </Field>
            </div>
            <div mix={dialogFooterStyles}>
              <div style="display:flex;align-items:center;gap:0.5rem">
                <Button type="submit" variant="primary">
                  Save Story
                </Button>
                <ButtonLink href={closeNewsHref} variant="quiet">
                  Cancel
                </ButtonLink>
              </div>
              {editingNews && capabilities.canManageNews && (
                <Button
                  type="submit"
                  form="delete-news-form"
                  variant="danger"
                >
                  Delete Story
                </Button>
              )}
            </div>
          </form>
          {editingNews && capabilities.canManageNews && (
            <form
              id="delete-news-form"
              method="post"
              action={actionPath}
              style="display:none"
            >
              <input type="hidden" name="op" value="deleteNewsItem" />
              <input type="hidden" name="tab" value="news" />
              <input type="hidden" name="news_id" value={editingNews.news_id} />
            </form>
          )}
        </StudioEditorDialog>
      );
    }

    mainBody = (
      <>
        <HarbourPageHeader
          title="News"
          count={filteredNews.length}
          description="Announcements and local tech stories."
          searchAction={basePath}
          searchQuery={searchQuery}
          searchPlaceholder="Search news..."
          hiddenFields={{ ...extraQueryParams, tab: "news" }}
          createHref={buildHref({ tab: "news", new: "1" })}
          createLabel="+ New Story"
        />

        {filteredNews.length === 0 ? (
          <div mix={listCardStyles}>
            <div mix={emptyStateStyles}>
              <Text tone="muted">No stories found.</Text>
            </div>
          </div>
        ) : (
          <div mix={tableCardStyles}>
            <table mix={harbourTableStyles}>
              <thead>
                <tr>
                  <th scope="col">Headline</th>
                  <th scope="col">Organization</th>
                  <th scope="col">Published</th>
                  <th scope="col" data-align="right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredNews.slice(0, 100).map((n) => (
                  <tr key={n.news_id} data-vt-row="1">
                    <td>
                      <div style="display:flex;align-items:center;gap:0.75rem;min-width:0">
                        <RecordThumb
                          cover
                          src={n.cover_r2_key}
                          name={n.news_title}
                        />
                        <strong style="font-size:0.88rem;font-weight:600">
                          {n.news_title}
                        </strong>
                      </div>
                    </td>
                    <td>{n.entity_name ?? "Community"}</td>
                    <td style="white-space:nowrap">
                      {formatShortDate(n.published_at)}
                    </td>
                    <td data-align="right">
                      <div data-sh-actions="1" mix={rowActionsStyles}>
                        <ButtonLink
                          href={buildHref({
                            tab: "news",
                            q: searchQuery,
                            edit: n.news_id,
                          })}
                          data-vt-hero="1"
                          variant="secondary"
                        >
                          Edit
                        </ButtonLink>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </>
    );
  }

  // ===========================================================================
  // TAB: MEDIA (R2 Asset Library · Usage Tracking · In-Place Crop · Safe Prune)
  // ===========================================================================
  else if (activeTab === "media") {
    const usageByUrl = new Map<
      string,
      Array<{ kind: string; label: string; href: string }>
    >();
    const recordUsage = (
      url: string | null | undefined,
      entry: { kind: string; label: string; href: string },
    ) => {
      if (!url) return;
      const list = usageByUrl.get(url) ?? [];
      list.push(entry);
      usageByUrl.set(url, list);
    };

    for (const e of snapshot.entities) {
      recordUsage(e.entity_logo_r2_key, {
        kind: formatEntityKind(e.entity_kind),
        label: e.entity_name,
        href: buildHref({
          tab: "entities",
          kind: e.entity_kind,
          edit: e.entity_id,
        }),
      });
    }
    for (const ev of snapshot.events) {
      recordUsage(ev.cover_r2_key, {
        kind: "Event Cover",
        label: ev.event_title,
        href: buildHref({ tab: "events", edit: ev.event_id }),
      });
      recordUsage(ev.icon_r2_key, {
        kind: "Event Icon",
        label: ev.event_title,
        href: buildHref({ tab: "events", edit: ev.event_id }),
      });
    }
    for (const n of snapshot.news) {
      recordUsage(n.cover_r2_key, {
        kind: "News Cover",
        label: n.news_title,
        href: buildHref({ tab: "news", edit: n.news_id }),
      });
    }

    const needle = searchQuery?.trim().toLowerCase() ?? "";
    const searchMatched = mediaAssets.filter((a) => {
      if (!needle) return true;
      const used = usageByUrl.get(a.url) ?? [];
      return (
        a.key.toLowerCase().includes(needle) ||
        used.some((u) => u.label.toLowerCase().includes(needle))
      );
    });

    const inUseCount = searchMatched.filter(
      (a) => (usageByUrl.get(a.url)?.length ?? 0) > 0,
    ).length;
    const unusedCount = searchMatched.length - inUseCount;
    const activeMediaFilter =
      mediaFilter === "used" || mediaFilter === "unused" ? mediaFilter : "all";

    const filteredAssets = searchMatched.filter((a) => {
      const used = (usageByUrl.get(a.url)?.length ?? 0) > 0;
      if (activeMediaFilter === "used") return used;
      if (activeMediaFilter === "unused") return !used;
      return true;
    });

    const editingAsset = editId
      ? mediaAssets.find((a) => a.key === editId || a.url === editId)
      : undefined;

    if (editingAsset) {
      const usedBy = usageByUrl.get(editingAsset.url) ?? [];
      const isWideAsset =
        editingAsset.key.includes("/events/") ||
        editingAsset.key.includes("/news/");
      const fileName = editingAsset.key.split("/").pop() ?? editingAsset.key;
      const sizeKb = Math.max(1, Math.round(editingAsset.size / 1024));

      editorDialog = (
        <StudioEditorDialog
          title={fileName}
          subtitle={`${sizeKb} KB · ${formatShortDate(editingAsset.uploadedAt)}`}
          closeHref={buildHref({
            tab: "media",
            filter: activeMediaFilter,
            q: searchQuery,
          })}
        >
          <HarbourImageField
            currentUrl={editingAsset.url}
            folder={
              editingAsset.key.includes("/events/")
                ? "events"
                : editingAsset.key.includes("/news/")
                  ? "news"
                  : "entities"
            }
            slug={fileName.replace(/\.[^.]+$/, "")}
            aspect={isWideAsset ? "wide" : "square"}
            previewMode={isWideAsset ? "event" : "company"}
            previewTitle={usedBy[0]?.label ?? fileName}
            previewMeta={usedBy[0]?.kind ?? editingAsset.url}
            replaceKey={editingAsset.key}
            defaultOpen
            label="Replace or Re-Crop In Place"
          />

          <div mix={listCardStyles}>
            <div mix={listCardHeaderStyles}>
              <Heading level={3} mix={sectionHeadingStyles}>
                Where It&apos;s Used
              </Heading>
              <HarbourBadge tone={usedBy.length > 0 ? "success" : "muted"}>
                {usedBy.length === 0
                  ? "Unused"
                  : `${usedBy.length} ${usedBy.length === 1 ? "place" : "places"}`}
              </HarbourBadge>
            </div>
            {usedBy.length === 0 ? (
              <div mix={emptyStateStyles}>
                <Text tone="muted">
                  This image is not referenced by any listing, event, or story.
                </Text>
              </div>
            ) : (
              usedBy.map((u) => (
                <div key={`${u.kind}:${u.href}`} mix={flatRowStyles}>
                  <div>
                    <strong style="font-size:0.86rem;font-weight:600">
                      {u.label}
                    </strong>
                    <div style="font-size:0.76rem;color:var(--hui-muted)">
                      {u.kind}
                    </div>
                  </div>
                  <div data-sh-actions="1" mix={rowActionsStyles}>
                    <ButtonLink href={u.href} variant="secondary">
                      Open
                    </ButtonLink>
                  </div>
                </div>
              ))
            )}
          </div>

          <div mix={dialogFooterStyles}>
            <a
              href={editingAsset.url}
              target="_blank"
              rel="noreferrer"
              style="font-size:0.8rem;font-weight:500;color:var(--sh-heading);text-decoration:none"
            >
              Open raw file ↗
            </a>
            {usedBy.length === 0 ? (
              <form method="post" action={actionPath} mix={inlineFormStyles}>
                <input type="hidden" name="op" value="deleteMediaAsset" />
                <input type="hidden" name="tab" value="media" />
                <input type="hidden" name="filter" value={activeMediaFilter} />
                <input type="hidden" name="key" value={editingAsset.key} />
                <Button type="submit" variant="danger">
                  Delete Unused Image
                </Button>
              </form>
            ) : (
              <Text tone="muted">
                Clear this image from the items above before deleting it.
              </Text>
            )}
          </div>
        </StudioEditorDialog>
      );
    }

    mainBody = (
      <>
        <HarbourPageHeader
          title="Media Library"
          count={filteredAssets.length}
          description="Uploaded logos and cover images. Click an image to see where it's used, re-crop it, or remove unused files."
          searchAction={basePath}
          searchQuery={searchQuery}
          searchPlaceholder="Search filenames or listings..."
          hiddenFields={{
            ...extraQueryParams,
            tab: "media",
            filter: activeMediaFilter,
          }}
          pills={[
            {
              label: "All",
              href: buildHref({ tab: "media", filter: "all", q: searchQuery }),
              active: activeMediaFilter === "all",
              count: searchMatched.length,
            },
            {
              label: "In Use",
              href: buildHref({ tab: "media", filter: "used", q: searchQuery }),
              active: activeMediaFilter === "used",
              count: inUseCount,
            },
            {
              label: "Unused",
              href: buildHref({
                tab: "media",
                filter: "unused",
                q: searchQuery,
              }),
              active: activeMediaFilter === "unused",
              count: unusedCount,
            },
          ]}
          rightSlot={
            unusedCount > 0 ? (
              <form method="post" action={actionPath} mix={inlineFormStyles}>
                <input type="hidden" name="op" value="pruneUnusedMedia" />
                <input type="hidden" name="tab" value="media" />
                <input type="hidden" name="filter" value={activeMediaFilter} />
                <Button type="submit" variant="danger">
                  Prune {unusedCount} Unused
                </Button>
              </form>
            ) : undefined
          }
        />

        {filteredAssets.length === 0 ? (
          <div mix={listCardStyles}>
            <div mix={emptyStateStyles}>
              <Text tone="muted">
                {mediaAssets.length === 0
                  ? "No uploaded images yet. Upload a logo or cover from any listing, event, or story edit dialog."
                  : "No images match this filter."}
              </Text>
            </div>
          </div>
        ) : (
          <div mix={mediaGridStyles}>
            {filteredAssets.slice(0, 120).map((asset) => {
              const usedBy = usageByUrl.get(asset.url) ?? [];
              const fileName = asset.key.split("/").pop() ?? asset.key;
              const sizeKb = Math.max(1, Math.round(asset.size / 1024));
              return (
                <a
                  key={asset.key}
                  href={buildHref({
                    tab: "media",
                    filter: activeMediaFilter,
                    q: searchQuery,
                    edit: asset.key,
                  })}
                  data-vt-row="1"
                  data-vt-hero="1"
                  mix={mediaCardLinkStyles}
                >
                  <div
                    data-vt-thumb="1"
                    style="aspect-ratio:4/3;background:var(--sh-soft);display:flex;align-items:center;justify-content:center;overflow:hidden;border-bottom:1px solid var(--hui-border)"
                  >
                    <img
                      src={asset.url}
                      alt={fileName}
                      loading="lazy"
                      style="width:100%;height:100%;object-fit:contain;padding:0.5rem;display:block"
                    />
                  </div>
                  <div style="padding:0.65rem 0.75rem;display:flex;flex-direction:column;gap:0.35rem">
                    <strong style="font-size:0.82rem;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                      {usedBy[0]?.label ?? fileName}
                    </strong>
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:0.4rem;font-size:0.74rem;color:var(--hui-muted);font-variant-numeric:tabular-nums">
                      <span>{sizeKb} KB</span>
                      <HarbourBadge
                        tone={usedBy.length > 0 ? "success" : "muted"}
                      >
                        {usedBy.length === 0
                          ? "Unused"
                          : `Used (${usedBy.length})`}
                      </HarbourBadge>
                    </div>
                  </div>
                </a>
              );
            })}
          </div>
        )}
      </>
    );
  }

  // ===========================================================================
  // TAB: IMPORTS
  // ===========================================================================
  else if (activeTab === "imports") {
    const editingSource = editId
      ? snapshot.importSources.find((s) => s.source_id === editId)
      : undefined;
    const closeImportsHref = buildHref({ tab: "imports" });

    if (editingSource || isNew) {
      editorDialog = (
        <StudioEditorDialog
          title={
            editingSource
              ? `Edit ${editingSource.source_id}`
              : "New Import Source"
          }
          closeHref={closeImportsHref}
        >
          <form method="post" action={actionPath} mix={formStackStyles}>
            <input type="hidden" name="op" value="upsertImportSource" />
            <input type="hidden" name="tab" value="imports" />
            <div mix={formGridStyles}>
              <Field id="imp-id" label="Source Name">
                <Input
                  id="imp-id"
                  name="source_id"
                  required
                  value={editingSource?.source_id ?? ""}
                  placeholder="colab-ashby"
                />
              </Field>
              <Field id="imp-adapter" label="Feed Type">
                <Input
                  id="imp-adapter"
                  name="adapter"
                  required
                  value={editingSource?.adapter ?? ""}
                  placeholder="ashby, greenhouse, lever"
                />
              </Field>
              <Field id="imp-entity" label="Organization">
                <select id="imp-entity" name="entity_id" style={SELECT_STYLE}>
                  <option value="">Multiple organizations</option>
                  {snapshot.entities.map((e) => (
                    <option
                      key={e.entity_id}
                      value={e.entity_id}
                      selected={editingSource?.entity_id === e.entity_id}
                    >
                      {e.entity_name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <Field id="imp-cfg" label="Configuration (JSON)">
              <Textarea
                id="imp-cfg"
                name="config_json"
                rows={3}
                value={editingSource?.config_json ?? "{}"}
              />
            </Field>
            <div mix={dialogFooterStyles}>
              <div style="display:flex;align-items:center;gap:0.5rem">
                <Button type="submit" variant="primary">
                  Save Source
                </Button>
                <ButtonLink href={closeImportsHref} variant="quiet">
                  Cancel
                </ButtonLink>
              </div>
            </div>
          </form>
        </StudioEditorDialog>
      );
    }

    mainBody = (
      <>
        <HarbourPageHeader
          title="Automated Imports"
          count={snapshot.importSources.length}
          description="Connected job boards and automated feeds."
          createHref={buildHref({ tab: "imports", new: "1" })}
          createLabel="+ New Source"
        />

        {snapshot.importSources.length === 0 ? (
          <div mix={listCardStyles}>
            <div mix={emptyStateStyles}>
              <Text tone="muted">
                No automated import sources configured yet.
              </Text>
            </div>
          </div>
        ) : (
          <div mix={tableCardStyles}>
            <table mix={harbourTableStyles}>
              <thead>
                <tr>
                  <th scope="col">Source</th>
                  <th scope="col">Feed Type</th>
                  <th scope="col">Status</th>
                  <th scope="col">Last Run</th>
                  <th scope="col" data-align="right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {snapshot.importSources.map((src) => {
                  const statusTone: HarbourBadgeTone = !src.enabled
                    ? "muted"
                    : src.last_status === "error"
                      ? "danger"
                      : "success";
                  const statusLabel = !src.enabled
                    ? "Paused"
                    : src.last_status === "error"
                      ? "Error"
                      : "Active";
                  return (
                    <tr key={src.source_id}>
                      <td>
                        <strong style="font-size:0.88rem;font-weight:600">
                          {src.source_id}
                        </strong>
                      </td>
                      <td>
                        <HarbourBadge tone="soft">{src.adapter}</HarbourBadge>
                      </td>
                      <td>
                        <HarbourBadge tone={statusTone}>
                          {statusLabel}
                        </HarbourBadge>
                      </td>
                      <td style="color:var(--hui-muted);white-space:nowrap">
                        {src.last_run_at
                          ? formatDateTime(src.last_run_at)
                          : "Never"}
                      </td>
                      <td data-align="right">
                        <div data-sh-actions="1" mix={rowActionsStyles}>
                          <ButtonLink
                            href={buildHref({
                              tab: "imports",
                              edit: src.source_id,
                            })}
                            variant="secondary"
                          >
                            Edit
                          </ButtonLink>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </>
    );
  }

  // ===========================================================================
  // TAB: ACCESS (Minimal Who-Has-Access List + Kind-Filtered Add Form)
  // ===========================================================================
  else if (activeTab === "access") {
    const entityById = new Map(snapshot.entities.map((e) => [e.entity_id, e]));
    const sortedGrants = snapshot.roleTuples.toSorted((a, b) => {
      const ea = entityById.get(a.entity_id)?.entity_name ?? a.entity_id;
      const eb = entityById.get(b.entity_id)?.entity_name ?? b.entity_id;
      return ea.localeCompare(eb) || a.subject_did.localeCompare(b.subject_did);
    });
    const countsByKind = new Map<string, number>();
    for (const e of snapshot.entities) {
      const k = normalizeTabKind(e.entity_kind);
      countsByKind.set(k, (countsByKind.get(k) ?? 0) + 1);
    }
    const accessKinds: ReadonlyArray<readonly [string, string]> = [
      ["company", "Companies"],
      ["group", "Groups"],
      ["education", "Education"],
      ["person", "People"],
    ];
    const selectedEntity = selectedEntityId
      ? entityById.get(selectedEntityId)
      : undefined;
    const defaultAccessKind = "company";
    const activeAccessKind = entityKindFilter
      ? normalizeTabKind(entityKindFilter)
      : selectedEntity
        ? normalizeTabKind(selectedEntity.entity_kind)
        : defaultAccessKind;
    const filteredEntities = snapshot.entities
      .filter((e) => normalizeTabKind(e.entity_kind) === activeAccessKind)
      .toSorted((a, b) => a.entity_name.localeCompare(b.entity_name));
    const activePolicy = getHarbourEntityAccessPolicy(activeAccessKind);

    mainBody = (
      <>
        <HarbourPageHeader
          title="Access"
          count={sortedGrants.length}
          description="Pick an entity type first, then grant someone access. What they can do is determined by the entity's kind."
          pills={accessKinds
            .filter(([k]) => (countsByKind.get(k) ?? 0) > 0)
            .map(([k, label]) => ({
              label,
              href: buildHref({ tab: "access", kind: k }),
              active: k === activeAccessKind,
              count: countsByKind.get(k) ?? 0,
            }))}
        />

        {capabilities.isSuperadmin && (
          <div mix={formCardStyles}>
            <h2 mix={sectionHeadingStyles}>Grant Entity Access</h2>
            <form method="post" action={actionPath} mix={formStackStyles}>
              <input type="hidden" name="op" value="grantRole" />
              <input type="hidden" name="tab" value="access" />
              <input type="hidden" name="kind" value={activeAccessKind} />
              <input type="hidden" name="relation" value="admin" />
              <div mix={inlineTwoFieldBarStyles}>
                <Field id="grant-account" label="Account">
                  <Input
                    id="grant-account"
                    name="subject_did"
                    required
                    placeholder="e.g. sarah.technl.ca"
                  />
                </Field>
                <Field
                  id="grant-entity"
                  label={formatEntityKind(activeAccessKind)}
                >
                  <select
                    id="grant-entity"
                    name="entity_id"
                    required
                    style={SELECT_STYLE}
                  >
                    {filteredEntities.map((e) => (
                      <option
                        key={e.entity_id}
                        value={e.entity_id}
                        selected={e.entity_id === selectedEntityId}
                      >
                        {e.entity_name}
                      </option>
                    ))}
                  </select>
                </Field>
                <div>
                  <Button type="submit" variant="primary">
                    Add Access
                  </Button>
                </div>
              </div>
              <div style="padding:0.55rem 0.8rem;background:var(--sh-soft);color:var(--sh-heading);font-size:0.8rem;line-height:1.4">
                <strong>{activePolicy.label} access includes:</strong>{" "}
                {describeEntityAccessPolicy(activePolicy)}
              </div>
            </form>
          </div>
        )}

        <div mix={listCardStyles}>
          <div mix={listCardHeaderStyles}>
            <Heading level={3} mix={sectionHeadingStyles}>
              Who has access
            </Heading>
            <HarbourBadge tone="default">
              {sortedGrants.length}{" "}
              {sortedGrants.length === 1 ? "grant" : "grants"}
            </HarbourBadge>
          </div>
          {sortedGrants.length === 0 ? (
            <div mix={emptyStateStyles}>
              <Text tone="muted">
                No one has been granted entity access yet.
              </Text>
            </div>
          ) : (
            sortedGrants.map((grant) => {
              const ent = entityById.get(grant.entity_id);
              const display = formatAccountLabel(
                grant.subject_did,
                memberDirectory,
              );
              const entPolicy = ent
                ? getHarbourEntityAccessPolicy(ent.entity_kind)
                : null;
              const canRemove =
                capabilities.isSuperadmin || grant.relation === "moderator";
              return (
                <div
                  key={`${grant.entity_id}:${grant.subject_did}:${grant.relation}`}
                  mix={flatRowStyles}
                >
                  <div style="display:flex;align-items:center;gap:0.85rem;min-width:0;flex:1">
                    <RecordThumb
                      src={ent?.entity_logo_r2_key}
                      name={ent?.entity_name ?? display.primary}
                      cover={ent?.entity_kind === "person"}
                    />
                    <div style="display:flex;flex-direction:column;gap:0.18rem;min-width:0">
                      <div style="display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap">
                        <strong style="font-size:0.88rem;font-weight:600">
                          {display.primary}
                        </strong>
                        <span style="font-size:0.78rem;color:var(--hui-muted)">
                          →
                        </span>
                        <strong style="font-size:0.88rem;font-weight:600;color:var(--sh-heading)">
                          {ent?.entity_name ?? grant.entity_id}
                        </strong>
                        {ent && (
                          <HarbourBadge tone="soft">
                            {formatEntityKind(ent.entity_kind)}
                          </HarbourBadge>
                        )}
                        <HarbourBadge
                          tone={grant.relation === "admin" ? "default" : "soft"}
                        >
                          {grant.relation === "admin" ? "Admin" : "Moderator"}
                        </HarbourBadge>
                      </div>
                      {entPolicy && (
                        <span style="font-size:0.76rem;color:var(--hui-muted)">
                          {describeEntityAccessPolicy(entPolicy)}
                        </span>
                      )}
                    </div>
                  </div>
                  <div data-sh-actions="1" mix={rowActionsStyles}>
                    {ent && (
                      <ButtonLink
                        href={portalHrefForEntity(ent.entity_slug)}
                        variant="secondary"
                      >
                        /manage/{ent.entity_slug}
                      </ButtonLink>
                    )}
                    {canRemove && (
                      <form
                        method="post"
                        action={actionPath}
                        mix={inlineFormStyles}
                      >
                        <input type="hidden" name="op" value="revokeRole" />
                        <input type="hidden" name="tab" value="access" />
                        <input
                          type="hidden"
                          name="entity_id"
                          value={grant.entity_id}
                        />
                        <input
                          type="hidden"
                          name="relation"
                          value={grant.relation}
                        />
                        <input
                          type="hidden"
                          name="subject_did"
                          value={grant.subject_did}
                        />
                        <Button type="submit" variant="quiet">
                          Remove
                        </Button>
                      </form>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </>
    );
  }

  // ===========================================================================
  // TAB: ANALYTICS
  // ===========================================================================
  else if (activeTab === "analytics") {
    mainBody = (
      <>
        <HarbourPageHeader
          title="Site Analytics"
          description="Pageviews and top pages across Silicon Harbour."
        />
        {analytics ? (
          renderAnalyticsBody(analytics)
        ) : (
          <Notice tone="neutral">
            Analytics data is currently unavailable. Check that Telemetry is
            running and connected.
          </Notice>
        )}
      </>
    );
  }

  // ===========================================================================
  // TAB: ACTIVITY (Scoped Audit Log)
  // ===========================================================================
  else {
    mainBody = renderAuditActivitySection({
      snapshot,
      memberDirectory,
      searchQuery,
      channelFilter: props.statusFilter,
      basePath,
      extraQueryParams,
      buildHref,
      description:
        "Recent changes, MCP actions, and review decisions in your workspace.",
    });
  }

  const displayUser =
    footerLabel ??
    actorHandle ??
    formatAccountLabel(actorDid, memberDirectory).primary;

  return (
    <ManageDocument title="Manage | Silicon Harbour">
      {renderStudioShell({
        topLeft: (
          <>
            <a href={buildHref({ tab: "overview" })} mix={brandLinkStyles}>
              <img
                src="/siliconharbour.svg"
                alt=""
                style="height:1.35rem;width:auto;display:block"
              />
              <span>siliconharbour.dev</span>
            </a>
            <span mix={studioTopSlashStyles}>/</span>
            <span mix={studioTopCrumbStyles}>Manage</span>
          </>
        ),
        topRight: topRightSlot ?? (
          <div mix={topRightBarStyles}>
            {renderViewAsSwitcher(props.viewAs)}
            <HarbourBadge tone="default">
              {formatRoleLabel(capabilities)}
            </HarbourBadge>
          </div>
        ),
        sidebar: (
          <StudioSidebarNav
            sections={navSections}
            footer={
              <div mix={studioSidebarFooterRowStyles}>
                <span style="font-size:0.74rem;color:var(--hui-muted)">
                  {displayUser}
                </span>
                <a
                  href={liveSiteHref}
                  data-rmx-document
                  mix={studioFooterLinkStyles}
                >
                  Live site
                </a>
              </div>
            }
          />
        ),
        main: (
          <StudioMainPane dialog={editorDialog}>
            {notice && <Notice tone="success">{notice}</Notice>}
            {error && <Notice tone="danger">{error}</Notice>}
            {mainBody}
          </StudioMainPane>
        ),
      })}
    </ManageDocument>
  );
}

export function renderHarbourManageForbidden(props: {
  actorDid: string;
  actorHandle?: string;
}): RemixNode {
  return (
    <ManageDocument title="Access Denied | Silicon Harbour">
      {renderStudioShell({
        hideSidebar: true,
        topLeft: (
          <>
            <a href="/" mix={brandLinkStyles}>
              <img
                src="/siliconharbour.svg"
                alt=""
                style="height:1.35rem;width:auto;display:block"
              />
              <span>siliconharbour.dev</span>
            </a>
            <span mix={studioTopSlashStyles}>/</span>
            <span mix={studioTopCrumbStyles}>Manage</span>
          </>
        ),
        main: (
          <StudioMainPane maxWidth="38rem">
            <div mix={formCardStyles}>
              <h1 mix={pageHeadingStyles}>Access Denied</h1>
              <Notice tone="danger">
                You don&apos;t have permission to access Silicon Harbour Manage
                with this account (
                {props.actorHandle ?? formatAccountLabel(props.actorDid).primary}
                ).
              </Notice>
              <div>
                <ButtonLink href="/" variant="secondary">
                  Back to Silicon Harbour
                </ButtonLink>
              </div>
            </div>
          </StudioMainPane>
        ),
      })}
    </ManageDocument>
  );
}
