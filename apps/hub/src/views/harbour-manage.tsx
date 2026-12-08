import {
  renderAnalyticsBody,
  type AnalyticsSummaryData,
} from "@harrhy/ui/analytics";
import {
  Badge,
  Button,
  ButtonLink,
  Field,
  Heading,
  Inline,
  Input,
  Notice,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
  Text,
  Textarea,
} from "@harrhy/ui/native";
import {
  CollectionJumpGrid,
  CollectionToolbar,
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
  composeTheme,
  densityOverrides,
  graphiteTheme,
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
  transitionHarbourJob,
  type HarbourJobEvent,
  type HarbourJobState,
} from "../orbs/harbour-job.machine.gen.ts";
import {
  type EnrichedHarbourEntity,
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
  | "team";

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
  /** Optional display-name lookup for team members (used in preview/prototype mode). */
  memberDirectory?: Record<string, { name: string; contact: string }>;
}

const compactGraphiteTheme = composeTheme(
  graphiteTheme,
  densityOverrides.compact,
);

const STUDIO_RESET_CSS = `
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; }
`;

function normalizeTabKind(k: string): string {
  return k === "partner" ? "organization" : k;
}

const ENTITY_KIND_LABELS: Record<string, string> = {
  company: "Company",
  organization: "Organization",
  partner: "Organization",
  group: "Group",
  education: "Education",
  person: "Person",
  project: "Project",
};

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
  ["project", "Projects"],
  ["organization", "Organizations"],
];

const MODERATION_ACTIONS: ReadonlyArray<{
  event: HarbourJobEvent;
  label: string;
  variant: "primary" | "secondary" | "quiet" | "danger";
}> = [
  { event: "approve", label: "Approve", variant: "primary" },
  { event: "hide", label: "Hide", variant: "secondary" },
  { event: "reject", label: "Reject", variant: "secondary" },
  { event: "block", label: "Block", variant: "danger" },
  { event: "archive", label: "Archive", variant: "quiet" },
  { event: "reopen", label: "Reopen", variant: "secondary" },
];

const AUDIT_ACTION_LABELS: Record<string, string> = {
  upsertEntity: "Saved listing",
  deleteEntity: "Deleted listing",
  setEntityRelation: "Added member",
  removeEntityRelation: "Removed member",
  upsertJob: "Saved job",
  moderateJob: "Reviewed job",
  deleteJob: "Deleted job",
  upsertEvent: "Saved event",
  deleteEvent: "Deleted event",
  upsertNewsItem: "Saved news",
  deleteNewsItem: "Deleted news",
  upsertImportSource: "Saved import source",
  recordImportRun: "Ran job import",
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

function formatAccountLabel(
  did: string,
  directory?: Record<string, { name: string; contact: string }>,
): { primary: string; secondary?: string } {
  const entry = directory?.[did];
  if (entry) return { primary: entry.name, secondary: entry.contact };
  if (did.startsWith("did:plc:")) {
    const short = did.slice("did:plc:".length);
    return { primary: `@${short}` };
  }
  return { primary: did };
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
  const normalized = raw === "partners" ? "access" : raw;
  if (allowed.includes(normalized as HarbourManageTab)) {
    return normalized as HarbourManageTab;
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
// Styles — Compact Warm-Graphite Studio Aesthetic
// =============================================================================

const brandLinkStyles = css({
  color: tokens.ink,
  textDecoration: "none",
  fontFamily: tokens.font.display,
  fontWeight: 700,
  fontSize: "0.92rem",
  letterSpacing: "-0.02em",
  whiteSpace: "nowrap",
});

const sectionCardStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  padding: "0.95rem 1.1rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.75rem",
});

const kpiStripStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(9.5rem, 1fr))",
  gap: "0.65rem",
});

const kpiTileStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  padding: "0.65rem 0.85rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.18rem",
});

const kpiLabelStyles = css({
  fontSize: "0.68rem",
  fontFamily: tokens.font.mono,
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  color: tokens.muted,
});

const kpiValueStyles = css({
  fontSize: "1.25rem",
  fontWeight: 700,
  fontFamily: tokens.font.display,
  letterSpacing: "-0.02em",
  lineHeight: 1.15,
});

const formGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(13rem, 1fr))",
  gap: "0.75rem",
});

const SELECT_STYLE =
  "width:100%;padding:0.42rem 0.55rem;border-radius:4px;border:1px solid var(--hui-border);background:var(--hui-surface);color:var(--hui-ink);font-family:var(--hui-font-ui);font-size:0.84rem";

const reviewRowStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
  padding: "0.65rem 0.8rem",
  borderRadius: "5px",
  border: `1px solid ${tokens.border}`,
  background: tokens.canvas,
});

const mediaGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(11.5rem, 1fr))",
  gap: "0.75rem",
});

const mediaCardLinkStyles = css({
  display: "flex",
  flexDirection: "column",
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  background: tokens.surface,
  overflow: "hidden",
  textDecoration: "none",
  color: tokens.ink,
  transition: "border-color 120ms ease",
  "&:hover": {
    borderColor: tokens.ink,
  },
});

const inlineFormStyles = css({
  display: "inline-flex",
  margin: 0,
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
  width: "2.25rem",
  height: "2.25rem",
  borderRadius: "6px",
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
  flexShrink: 0,
});

const thumbHeroBoxStyles = css({
  width: "2.75rem",
  height: "2.75rem",
  borderRadius: "7px",
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
  flexShrink: 0,
});

const thumbLargeBoxStyles = css({
  width: "48px",
  height: "48px",
  borderRadius: "7px",
  border: `1px solid ${tokens.border}`,
  background: tokens.canvas,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
  flexShrink: 0,
});

const entityListStyles = css({
  display: "flex",
  flexDirection: "column",
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "8px",
  overflow: "hidden",
});

const entityRowLinkStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "1rem",
  padding: "0.78rem 1rem",
  textDecoration: "none",
  color: tokens.ink,
  borderBottom: `1px solid ${tokens.border}`,
  transition: "background 120ms ease",
  "&:last-child": {
    borderBottom: "none",
  },
  "&:hover": {
    background: tokens.hoverSurface,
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
  padding: "0.78rem 1rem",
  color: tokens.ink,
  borderBottom: `1px solid ${tokens.border}`,
  "&:last-child": {
    borderBottom: "none",
  },
});

const entityRowChevronStyles = css({
  color: tokens.muted,
  fontSize: "1.1rem",
  lineHeight: 1,
  flexShrink: 0,
});

const fadedRowStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
  padding: "0.65rem 0.8rem",
  borderRadius: "5px",
  border: `1px solid ${tokens.border}`,
  background: tokens.canvas,
  opacity: 0.58,
  transition: "opacity 140ms ease",
  "&:hover": {
    opacity: 1,
  },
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
              ? `${vtStyle};background:${cover ? "var(--hui-canvas)" : "#fff"}`
              : `background:${cover ? "var(--hui-canvas)" : "#fff"}`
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
        <span style="font-family:var(--hui-font-mono);font-size:0.72rem;font-weight:700;color:var(--hui-ink)">
          {(name || "SH").slice(0, 2).toUpperCase()}
        </span>
      </span>
    );
  };
}

function ManageDocument(
  handle: Handle<{ title: string; children: RemixNode }>,
) {
  return () => (
    <html lang="en" {...themeRoot} mix={themeStyles(compactGraphiteTheme)}>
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
// Entity Portal Renderer (/manage/:slug — e.g. /manage/technl, /manage/colab)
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
                badge: policy.reviewMemberJobs
                  ? pendingJobs.length > 0
                    ? pendingJobs.length
                    : null
                  : portalJobs.length,
                badgeTone:
                  policy.reviewMemberJobs && pendingJobs.length > 0
                    ? ("accent" as const)
                    : ("default" as const),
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
                badge: portalEvents.length,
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
                badge: memberIds.size,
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
                badge: portalAffiliations.length,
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
                badge: teamRows.length,
              },
            ]
          : []),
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
          closeHref={buildHref({
            tab: "jobs",
            status: jobStatusFilter,
            q: searchQuery,
          })}
        >
          <form method="post" action={actionPath}>
            <input type="hidden" name="op" value="upsertJob" />
            <input type="hidden" name="return_to" value={basePath} />
            <input type="hidden" name="tab" value="jobs" />
            <input type="hidden" name="status" value={jobStatusFilter} />
            {editingJob && (
              <input type="hidden" name="job_id" value={editingJob.job_id} />
            )}
            <Stack>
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
              </div>
              <Inline>
                <Button type="submit" variant="primary">
                  Save Job
                </Button>
              </Inline>
            </Stack>
          </form>
        </StudioEditorDialog>
      );
    }

    mainBody = (
      <>
        <CollectionToolbar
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
          createHref={
            scopedEntities.length > 0
              ? buildHref({ tab: "jobs", status: jobStatusFilter, new: "1" })
              : undefined
          }
          createLabel="+ Post Job"
        />

        <div mix={sectionCardStyles}>
          {filteredJobs.length === 0 ? (
            <Text tone="muted">
              {jobStatusFilter === "pending"
                ? "All caught up. No job postings are waiting for review."
                : "No job postings in this tab."}
            </Text>
          ) : (
            filteredJobs.slice(0, 100).map((job) => (
              <div key={job.job_id} data-vt-row="1" mix={reviewRowStyles}>
                <div style="display:flex;align-items:center;gap:0.7rem;min-width:0">
                  <RecordThumb
                    src={job.entity_logo_r2_key}
                    name={job.entity_name || "SH"}
                  />
                  <div style="display:flex;flex-direction:column;gap:0.1rem;min-width:0">
                    <strong style="font-size:0.86rem">{job.job_title}</strong>
                    <span style="font-size:0.76rem;color:var(--hui-muted)">
                      {job.entity_name}
                      {job.workplace_type
                        ? ` · ${job.workplace_type}`
                        : ""} ·{" "}
                      {formatShortDate(job.posted_at)}
                    </span>
                  </div>
                </div>
                <Inline>
                  {MODERATION_ACTIONS.filter((a) =>
                    Boolean(
                      transitionHarbourJob(
                        job.job_status as HarbourJobState,
                        a.event,
                      ),
                    ),
                  ).map((action) => (
                    <form
                      key={action.event}
                      method="post"
                      action={actionPath}
                      mix={inlineFormStyles}
                    >
                      <input type="hidden" name="op" value="moderateJob" />
                      <input type="hidden" name="return_to" value={basePath} />
                      <input type="hidden" name="tab" value="jobs" />
                      <input
                        type="hidden"
                        name="status"
                        value={jobStatusFilter}
                      />
                      <input type="hidden" name="job_id" value={job.job_id} />
                      <input type="hidden" name="event" value={action.event} />
                      <Button type="submit" variant={action.variant}>
                        {action.label}
                      </Button>
                    </form>
                  ))}
                  <ButtonLink
                    href={buildHref({
                      tab: "jobs",
                      status: jobStatusFilter,
                      q: searchQuery,
                      edit: job.job_id,
                    })}
                    data-vt-hero="1"
                    variant="quiet"
                  >
                    Edit
                  </ButtonLink>
                </Inline>
              </div>
            ))
          )}
        </div>
      </>
    );
  } else if (activeTab === "events") {
    const editingEvent = editId
      ? portalEvents.find((ev) => ev.event_id === editId)
      : undefined;
    if (editingEvent || isNew) {
      editorDialog = (
        <StudioEditorDialog
          title={
            editingEvent ? `Edit ${editingEvent.event_title}` : "Post an Event"
          }
          subtitle={portalEntity.entity_name}
          closeHref={buildHref({ tab: "events" })}
        >
          <form method="post" action={actionPath}>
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
            <Stack>
              <div mix={formGridStyles}>
                <Field id="pev-title" label="Event Title">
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
              </div>
              <div mix={formGridStyles}>
                <Field
                  id="pev-start"
                  label="Starts At (ISO or YYYY-MM-DD HH:MM)"
                >
                  <Input
                    id="pev-start"
                    name="starts_at"
                    required
                    value={
                      editingEvent
                        ? new Date(editingEvent.starts_at).toISOString()
                        : ""
                    }
                    placeholder="2026-12-15T18:00:00Z"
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
              <Field id="pev-url" label="Event Link">
                <Input
                  id="pev-url"
                  name="event_url"
                  value={editingEvent?.event_url ?? ""}
                  placeholder="https://..."
                />
              </Field>
              <Field id="pev-desc" label="Description">
                <Textarea
                  id="pev-desc"
                  name="event_description"
                  rows={3}
                  value={editingEvent?.event_description ?? ""}
                />
              </Field>
              <Inline>
                <Button type="submit" variant="primary">
                  {editingEvent ? "Save Event" : "Publish Event"}
                </Button>
                <ButtonLink href={buildHref({ tab: "events" })} variant="quiet">
                  Cancel
                </ButtonLink>
              </Inline>
            </Stack>
          </form>
        </StudioEditorDialog>
      );
    }

    mainBody = (
      <>
        <CollectionToolbar
          title={`${portalEntity.entity_name} Events`}
          count={portalEvents.length}
          description="Events organized by this listing publish directly to Silicon Harbour."
          createHref={buildHref({ tab: "events", new: "1" })}
          createLabel="+ New Event"
        />
        <div mix={sectionCardStyles}>
          {portalEvents.length === 0 ? (
            <Text tone="muted">No events posted yet.</Text>
          ) : (
            <TableContainer>
              <Table>
                <TableHead>
                  <TableRow>
                    <TableHeader>Event</TableHeader>
                    <TableHeader>Date</TableHeader>
                    <TableHeader>Location</TableHeader>
                    <TableHeader>Action</TableHeader>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {portalEvents.map((ev) => (
                    <TableRow key={ev.event_id}>
                      <TableCell>
                        <strong style="font-size:0.84rem">
                          {ev.event_title}
                        </strong>
                      </TableCell>
                      <TableCell>{formatDateTime(ev.starts_at)}</TableCell>
                      <TableCell>{ev.event_location ?? ""}</TableCell>
                      <TableCell>
                        <ButtonLink
                          href={buildHref({ tab: "events", edit: ev.event_id })}
                          variant="secondary"
                        >
                          Edit
                        </ButtonLink>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </div>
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
        <CollectionToolbar
          title={`${portalEntity.entity_name} Affiliations`}
          count={portalAffiliations.length}
          description="Link or unlink affiliations. Linking never grants edit access to the other listing."
        />
        <div mix={sectionCardStyles}>
          {portalAffiliations.length === 0 ? (
            <Text tone="muted">No affiliations linked yet.</Text>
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
                  mix={reviewRowStyles}
                >
                  <div style="display:flex;align-items:center;gap:0.5rem">
                    <strong style="font-size:0.84rem">
                      {other?.entity_name ?? otherId}
                    </strong>
                    {other && (
                      <Badge>{formatEntityKind(other.entity_kind)}</Badge>
                    )}
                    <Badge>{rel.relation_kind}</Badge>
                  </div>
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
              );
            })
          )}

          {linkableTargets.length > 0 && (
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
              <div mix={formGridStyles} style="align-items:end">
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
                    Link
                  </Button>
                </div>
              </div>
            </form>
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

    if (editingMember) {
      editorDialog = (
        <StudioEditorDialog
          title={`Edit ${editingMember.entity_name}`}
          subtitle={`siliconharbour.dev/directory/${editingMember.entity_slug}`}
          closeHref={buildHref({
            tab: "members",
            filter: memberFilter,
            q: searchQuery,
          })}
        >
          <form method="post" action={actionPath}>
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
            <Stack>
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
                <Textarea
                  id="mem-desc"
                  name="entity_description"
                  rows={3}
                  value={editingMember.entity_description ?? ""}
                />
              </Field>
              <Inline>
                <Button type="submit" variant="primary">
                  Save Changes
                </Button>
              </Inline>
            </Stack>
          </form>
        </StudioEditorDialog>
      );
    }

    mainBody = (
      <>
        <CollectionToolbar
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

        <div mix={sectionCardStyles}>
          {filteredCompanies.length === 0 ? (
            <div style="display:flex;align-items:center;justify-content:space-between;gap:0.75rem;flex-wrap:wrap">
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
                  mix={isFaded ? fadedRowStyles : reviewRowStyles}
                >
                  <div style="display:flex;align-items:center;gap:0.7rem;min-width:0;flex:1">
                    <RecordThumb
                      src={company.entity_logo_r2_key}
                      name={company.entity_name}
                    />
                    <div style="min-width:0;flex:1">
                      <strong>{company.entity_name}</strong>
                      {company.entity_description && (
                        <div style="font-size:0.76rem;color:var(--hui-muted)">
                          {truncateText(company.entity_description)}
                        </div>
                      )}
                    </div>
                  </div>
                  <Inline>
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
                  </Inline>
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
        <CollectionToolbar
          title={`${portalEntity.entity_name} Profile`}
          description={`Update how ${portalEntity.entity_name} appears on Silicon Harbour.`}
        />
        <div mix={sectionCardStyles}>
          <form method="post" action={actionPath}>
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
            <Stack>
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
                <Textarea
                  id="prof-desc"
                  name="entity_description"
                  rows={4}
                  value={portalEntity.entity_description ?? ""}
                />
              </Field>
              <Inline>
                <Button type="submit" variant="primary">
                  Save Profile
                </Button>
              </Inline>
            </Stack>
          </form>
        </div>
      </>
    );
  } else {
    mainBody = (
      <>
        <CollectionToolbar
          title={`${portalEntity.entity_name} Team`}
          count={teamRows.length}
          description={`Manage who can review jobs and update ${portalEntity.entity_name}.`}
        />
        <div mix={sectionCardStyles}>
          {teamRows.length === 0 ? (
            <Text tone="muted">
              No team members added for {portalEntity.entity_name} yet.
            </Text>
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
                  mix={reviewRowStyles}
                >
                  <div style="display:flex;flex-direction:column;gap:0.1rem">
                    <strong style="font-size:0.84rem">{display.primary}</strong>
                    {display.secondary && (
                      <span style="font-size:0.76rem;color:var(--hui-muted)">
                        {display.secondary}
                      </span>
                    )}
                  </div>
                  <Inline>
                    <Badge>
                      {member.relation === "admin" ? "Admin" : "Moderator"}
                    </Badge>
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
                  </Inline>
                </div>
              );
            })
          )}

          <form method="post" action={actionPath}>
            <input type="hidden" name="op" value="grantRole" />
            <input type="hidden" name="return_to" value={basePath} />
            <input type="hidden" name="tab" value="team" />
            <input
              type="hidden"
              name="entity_id"
              value={portalEntity.entity_id}
            />
            <div mix={formGridStyles} style="align-items:end">
              <Field id="pteam-account" label="Add Team Member">
                <Input
                  id="pteam-account"
                  name="subject_did"
                  required
                  placeholder="Account handle or identifier"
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
      </>
    );
  }

  return (
    <ManageDocument title={`${portalEntity.entity_name} | Silicon Harbour`}>
      {renderStudioShell({
        topLeft: (
          <>
            <a href={buildHref({ tab: "jobs" })} mix={brandLinkStyles}>
              Silicon Harbour
            </a>
            <span mix={studioTopSlashStyles}>/</span>
            <span mix={studioTopCrumbStyles}>{portalEntity.entity_name}</span>
          </>
        ),
        topRight: topRightSlot ?? (
          <Inline>
            {capabilities.isSuperadmin && (
              <ButtonLink href={adminBasePath} variant="quiet">
                Back to Admin
              </ButtonLink>
            )}
            <Badge>{isPortalAdmin ? "Admin" : "Moderator"}</Badge>
          </Inline>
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

  // Active portals = ONLY entities that actually have team members or site-wide grants
  // (plus an entity explicitly chosen via ?entity=<id> from "Manage Access ->").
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
  const formatAffLabel = (slug: string) => entityNameBySlug.get(slug) ?? slug;

  const navSections: StudioNavSection[] = [
    {
      title: "Home",
      items: [
        {
          id: "overview",
          label: "Dashboard",
          href: buildHref({ tab: "overview" }),
          active: activeTab === "overview",
          badge:
            pendingJobs.length > 0 ? `${pendingJobs.length} to review` : null,
          badgeTone: "accent",
        },
        {
          id: "jobs",
          label: "Job Review",
          href: buildHref({ tab: "jobs" }),
          active: activeTab === "jobs",
          badge: snapshot.jobs.length,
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
                badge: snapshot.entities.length,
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
                badge: snapshot.events.length,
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
                badge: snapshot.news.length,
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
                badge: mediaAssets.length > 0 ? mediaAssets.length : null,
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
                      badge:
                        activeAccessEntities.length > 0
                          ? activeAccessEntities.length
                          : null,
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
                      badge: snapshot.importSources.length,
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
  // TAB: OVERVIEW (Review Front-and-Center + Jump Cards)
  // ===========================================================================
  if (activeTab === "overview") {
    mainBody = (
      <>
        <div mix={kpiStripStyles}>
          <div mix={kpiTileStyles}>
            <span mix={kpiLabelStyles}>Needs Review</span>
            <strong mix={kpiValueStyles}>{pendingJobs.length}</strong>
          </div>
          <div mix={kpiTileStyles}>
            <span mix={kpiLabelStyles}>Active Jobs</span>
            <strong mix={kpiValueStyles}>{publishedJobs.length}</strong>
          </div>
          <div mix={kpiTileStyles}>
            <span mix={kpiLabelStyles}>Directory Listings</span>
            <strong mix={kpiValueStyles}>{snapshot.entities.length}</strong>
          </div>
          {capabilities.canReadAnalytics && (
            <div mix={kpiTileStyles}>
              <span mix={kpiLabelStyles}>14-Day Views</span>
              <strong mix={kpiValueStyles}>
                {analytics ? analytics.totals.views.toLocaleString() : "-"}
              </strong>
            </div>
          )}
        </div>

        <div mix={sectionCardStyles}>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:0.75rem;flex-wrap:wrap">
            <div style="display:flex;align-items:center;gap:0.5rem">
              <Heading level={2} style="font-size:0.96rem">
                Jobs Waiting for Review
              </Heading>
              <Badge>{pendingJobs.length} waiting</Badge>
            </div>
            <ButtonLink
              href={buildHref({ tab: "jobs", status: "pending" })}
              variant="quiet"
            >
              View all
            </ButtonLink>
          </div>
          {pendingJobs.length === 0 ? (
            <Text tone="muted">
              All caught up. No job postings are waiting for review.
            </Text>
          ) : (
            pendingJobs.slice(0, 8).map((job) => (
              <div key={job.job_id} mix={reviewRowStyles}>
                <div style="display:flex;align-items:center;gap:0.7rem;min-width:0">
                  <RecordThumb
                    src={job.entity_logo_r2_key}
                    name={job.entity_name || "SH"}
                  />
                  <div style="display:flex;flex-direction:column;gap:0.1rem;min-width:0">
                    <strong style="font-size:0.86rem">{job.job_title}</strong>
                    <span style="font-size:0.76rem;color:var(--hui-muted)">
                      {job.entity_name}
                      {job.workplace_type
                        ? ` · ${job.workplace_type}`
                        : ""} ·{" "}
                      {formatShortDate(job.posted_at)}
                    </span>
                  </div>
                </div>
                <Inline>
                  {job.affiliations.map((aff) => (
                    <Badge key={aff}>{formatAffLabel(aff)}</Badge>
                  ))}
                  {MODERATION_ACTIONS.filter((a) =>
                    Boolean(
                      transitionHarbourJob(
                        job.job_status as HarbourJobState,
                        a.event,
                      ),
                    ),
                  ).map((action) => (
                    <form
                      key={action.event}
                      method="post"
                      action={actionPath}
                      mix={inlineFormStyles}
                    >
                      <input type="hidden" name="op" value="moderateJob" />
                      <input type="hidden" name="tab" value="overview" />
                      <input type="hidden" name="job_id" value={job.job_id} />
                      <input type="hidden" name="event" value={action.event} />
                      <Button type="submit" variant={action.variant}>
                        {action.label}
                      </Button>
                    </form>
                  ))}
                </Inline>
              </div>
            ))
          )}
        </div>

        <Stack>
          <Heading level={3} style="font-size:0.9rem">
            Jump to Section
          </Heading>
          <CollectionJumpGrid
            cards={[
              {
                id: "entities",
                title: "Directory Listings",
                count: snapshot.entities.length,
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
                count: pendingJobs.length,
                description:
                  "Approve, hide, or block newly submitted and imported job postings.",
                href: buildHref({ tab: "jobs", status: "pending" }),
              },
              ...(allowedSet.has("events")
                ? [
                    {
                      id: "events",
                      title: "Events",
                      count: snapshot.events.length,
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
                      count: snapshot.news.length,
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
                      count:
                        activeAccessEntities.length > 0
                          ? `${activeAccessEntities.length} active`
                          : undefined,
                      description:
                        "Team access and portals for organizations and people.",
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
                      count: analytics
                        ? `${analytics.totals.views.toLocaleString()} views`
                        : undefined,
                      description: "Pageviews and top pages.",
                      href: buildHref({ tab: "analytics" }),
                    },
                  ]
                : []),
            ]}
          />
        </Stack>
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
          closeHref={buildHref({
            tab: "jobs",
            status: jobStatusFilter,
            q: searchQuery,
          })}
        >
          <form method="post" action={actionPath}>
            <input type="hidden" name="op" value="upsertJob" />
            <input type="hidden" name="tab" value="jobs" />
            <input type="hidden" name="status" value={jobStatusFilter} />
            {editingJob && (
              <input type="hidden" name="job_id" value={editingJob.job_id} />
            )}
            <Stack>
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
              </div>
              <Inline>
                <Button type="submit" variant="primary">
                  Save Job
                </Button>
              </Inline>
            </Stack>
          </form>
        </StudioEditorDialog>
      );
    }

    mainBody = (
      <>
        <CollectionToolbar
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
          createHref={
            snapshot.entities.length > 0
              ? buildHref({ tab: "jobs", status: jobStatusFilter, new: "1" })
              : undefined
          }
          createLabel="+ Post Job"
        />

        <div mix={sectionCardStyles}>
          {filteredJobs.length === 0 ? (
            <Text tone="muted">No job postings match these filters.</Text>
          ) : (
            filteredJobs.slice(0, 100).map((job) => (
              <div key={job.job_id} data-vt-row="1" mix={reviewRowStyles}>
                <div style="display:flex;align-items:center;gap:0.7rem;min-width:0">
                  <RecordThumb
                    src={job.entity_logo_r2_key}
                    name={job.entity_name || "SH"}
                  />
                  <div style="display:flex;flex-direction:column;gap:0.1rem;min-width:0">
                    <strong style="font-size:0.86rem">{job.job_title}</strong>
                    <span style="font-size:0.76rem;color:var(--hui-muted)">
                      {job.entity_name}
                      {job.department ? ` · ${job.department}` : ""}
                      {job.workplace_type
                        ? ` · ${job.workplace_type}`
                        : ""} ·{" "}
                      {formatShortDate(job.posted_at)}
                    </span>
                  </div>
                </div>
                <Inline>
                  <Badge>
                    {JOB_STATUS_LABELS[job.job_status as HarbourJobState] ??
                      job.job_status}
                  </Badge>
                  {job.affiliations.map((aff) => (
                    <Badge key={aff}>{formatAffLabel(aff)}</Badge>
                  ))}
                  {MODERATION_ACTIONS.filter((a) =>
                    Boolean(
                      transitionHarbourJob(
                        job.job_status as HarbourJobState,
                        a.event,
                      ),
                    ),
                  ).map((action) => (
                    <form
                      key={action.event}
                      method="post"
                      action={actionPath}
                      mix={inlineFormStyles}
                    >
                      <input type="hidden" name="op" value="moderateJob" />
                      <input type="hidden" name="tab" value="jobs" />
                      <input
                        type="hidden"
                        name="status"
                        value={jobStatusFilter}
                      />
                      <input type="hidden" name="job_id" value={job.job_id} />
                      <input type="hidden" name="event" value={action.event} />
                      <Button type="submit" variant={action.variant}>
                        {action.label}
                      </Button>
                    </form>
                  ))}
                  <ButtonLink
                    href={buildHref({
                      tab: "jobs",
                      status: jobStatusFilter,
                      q: searchQuery,
                      edit: job.job_id,
                    })}
                    data-vt-hero="1"
                    variant="quiet"
                  >
                    Edit
                  </ButtonLink>
                </Inline>
              </div>
            ))
          )}
        </div>
      </>
    );
  }

  // ===========================================================================
  // TAB: ENTITIES (Directory Listings — Search + Filter + Inline Edit/Create)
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

    if (editingEntity || showNew) {
      editorDialog = (
        <StudioEditorDialog
          title={
            editingEntity
              ? `Edit ${editingEntity.entity_name}`
              : "New Directory Listing"
          }
          subtitle={
            editingEntity
              ? `siliconharbour.dev/directory/${editingEntity.entity_slug}`
              : "Add a company, group, school, person, project, or partner"
          }
          closeHref={buildHref({
            tab: "entities",
            kind: activeKind,
            q: searchQuery,
          })}
        >
          <form method="post" action={actionPath}>
            <input type="hidden" name="op" value="upsertEntity" />
            <input type="hidden" name="tab" value="entities" />
            <input type="hidden" name="kind" value={activeKind} />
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
            <Stack>
              <HarbourImageField
                inputName="entity_logo_r2_key"
                currentUrl={editingEntity?.entity_logo_r2_key ?? null}
                folder="entities"
                slug={editingEntity?.entity_slug ?? "listing"}
                aspect="square"
                previewMode={
                  (editingEntity?.entity_kind ?? activeKind) === "person"
                    ? "person"
                    : "company"
                }
                previewTitle={editingEntity?.entity_name ?? "Directory Listing"}
              />
              <div mix={formGridStyles}>
                <Field id="e-name" label="Name">
                  <Input
                    id="e-name"
                    name="entity_name"
                    required
                    value={editingEntity?.entity_name ?? ""}
                    placeholder="CoLab Software"
                  />
                </Field>
                <Field id="e-slug" label="URL Path">
                  <Input
                    id="e-slug"
                    name="entity_slug"
                    required
                    value={editingEntity?.entity_slug ?? ""}
                    placeholder="colab"
                  />
                </Field>
                <Field id="e-kind" label="Type">
                  <select
                    id="e-kind"
                    name="entity_kind"
                    required
                    style={SELECT_STYLE}
                  >
                    {ENTITY_KIND_TABS.map(([k]) => (
                      <option
                        key={k}
                        value={k}
                        selected={
                          (editingEntity?.entity_kind ?? activeKind) === k
                        }
                      >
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
                      placeholder="https://..."
                    />
                  </Field>
                </div>
              </div>
              <Field id="e-desc" label="Description">
                <Textarea
                  id="e-desc"
                  name="entity_description"
                  rows={3}
                  value={editingEntity?.entity_description ?? ""}
                />
              </Field>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:0.75rem;flex-wrap:wrap">
                <Inline>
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
                </Inline>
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
            </Stack>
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
        <CollectionToolbar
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
          createLabel="+ New Listing"
        />

        {filteredEntities.length === 0 ? (
          <div mix={sectionCardStyles}>
            <Text tone="muted">No listings matched your search.</Text>
          </div>
        ) : (
          <div mix={entityListStyles}>
            {filteredEntities.slice(0, 150).map((entity) => {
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
                    <div style="display:flex;flex-direction:column;gap:0.12rem;min-width:0">
                      <div style="font-size:0.94rem;font-weight:600;color:var(--hui-ink);line-height:1.3">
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
                  <div style="display:flex;align-items:center;gap:0.65rem;flex-shrink:0">
                    {entity.affiliations.length > 0 && (
                      <Inline>
                        {entity.affiliations.map((aff) => (
                          <Badge key={aff}>{formatAffLabel(aff)}</Badge>
                        ))}
                      </Inline>
                    )}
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
            })}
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
          closeHref={buildHref({ tab: "events", q: searchQuery })}
        >
          <form method="post" action={actionPath}>
            <input type="hidden" name="op" value="upsertEvent" />
            <input type="hidden" name="tab" value="events" />
            {editingEvent && (
              <input
                type="hidden"
                name="event_id"
                value={editingEvent.event_id}
              />
            )}
            <Stack>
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
              <div style="display:flex;align-items:center;justify-content:space-between;gap:0.75rem;flex-wrap:wrap">
                <Button type="submit" variant="primary">
                  Save Event
                </Button>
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
            </Stack>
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
        <CollectionToolbar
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

        <div mix={sectionCardStyles}>
          {filteredEvents.length === 0 ? (
            <Text tone="muted">No events found.</Text>
          ) : (
            <TableContainer>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Event</TableHead>
                    <TableHead>Organizer</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredEvents.slice(0, 100).map((ev) => (
                    <TableRow key={ev.event_id} data-vt-row="1">
                      <TableCell>
                        <div style="display:flex;align-items:center;gap:0.7rem;min-width:0">
                          <RecordThumb
                            cover
                            src={ev.cover_r2_key ?? ev.icon_r2_key}
                            name={ev.event_title}
                          />
                          <div style="min-width:0">
                            <strong>{ev.event_title}</strong>
                            {ev.event_location && (
                              <div style="font-size:0.76rem;color:var(--hui-muted)">
                                {ev.event_location}
                              </div>
                            )}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        {ev.organizer_name ?? "Independent"}
                      </TableCell>
                      <TableCell>{formatDateTime(ev.starts_at)}</TableCell>
                      <TableCell>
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
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </div>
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

    if (editingNews || isNew) {
      editorDialog = (
        <StudioEditorDialog
          title={editingNews ? `Edit ${editingNews.news_title}` : "New Story"}
          closeHref={buildHref({ tab: "news", q: searchQuery })}
        >
          <form method="post" action={actionPath}>
            <input type="hidden" name="op" value="upsertNewsItem" />
            <input type="hidden" name="tab" value="news" />
            {editingNews && (
              <input type="hidden" name="news_id" value={editingNews.news_id} />
            )}
            <Stack>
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
              <div style="display:flex;align-items:center;justify-content:space-between;gap:0.75rem;flex-wrap:wrap">
                <Button type="submit" variant="primary">
                  Save Story
                </Button>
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
            </Stack>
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
        <CollectionToolbar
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

        <div mix={sectionCardStyles}>
          {filteredNews.length === 0 ? (
            <Text tone="muted">No stories found.</Text>
          ) : (
            <TableContainer>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Headline</TableHead>
                    <TableHead>Organization</TableHead>
                    <TableHead>Published</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredNews.slice(0, 100).map((n) => (
                    <TableRow key={n.news_id} data-vt-row="1">
                      <TableCell>
                        <div style="display:flex;align-items:center;gap:0.7rem;min-width:0">
                          <RecordThumb
                            cover
                            src={n.cover_r2_key}
                            name={n.news_title}
                          />
                          <strong>{n.news_title}</strong>
                        </div>
                      </TableCell>
                      <TableCell>{n.entity_name ?? "Community"}</TableCell>
                      <TableCell>{formatShortDate(n.published_at)}</TableCell>
                      <TableCell>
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
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </div>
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

          <div mix={sectionCardStyles}>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem">
              <Heading level={3} style="font-size:0.86rem">
                Where It&apos;s Used
              </Heading>
              <Badge>
                {usedBy.length === 0
                  ? "Unused"
                  : `${usedBy.length} ${usedBy.length === 1 ? "place" : "places"}`}
              </Badge>
            </div>
            {usedBy.length === 0 ? (
              <Text tone="muted">
                This image is not referenced by any listing, event, or story.
              </Text>
            ) : (
              usedBy.map((u) => (
                <div key={`${u.kind}:${u.href}`} mix={reviewRowStyles}>
                  <div>
                    <strong style="font-size:0.84rem">{u.label}</strong>
                    <div style="font-size:0.74rem;color:var(--hui-muted)">
                      {u.kind}
                    </div>
                  </div>
                  <ButtonLink href={u.href} variant="secondary">
                    Open
                  </ButtonLink>
                </div>
              ))
            )}
          </div>

          <div style="display:flex;align-items:center;justify-content:space-between;gap:0.75rem;flex-wrap:wrap">
            <a
              href={editingAsset.url}
              target="_blank"
              rel="noreferrer"
              style="font-size:0.78rem;color:var(--hui-muted);text-decoration:none"
            >
              Open raw file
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
        <CollectionToolbar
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

        <div mix={sectionCardStyles}>
          {filteredAssets.length === 0 ? (
            <Text tone="muted">
              {mediaAssets.length === 0
                ? "No uploaded images yet. Upload a logo or cover from any listing, event, or story edit dialog."
                : "No images match this filter."}
            </Text>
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
                      style="aspect-ratio:4/3;background:var(--hui-canvas);display:flex;align-items:center;justify-content:center;overflow:hidden;border-bottom:1px solid var(--hui-border)"
                    >
                      <img
                        src={asset.url}
                        alt={fileName}
                        loading="lazy"
                        style="width:100%;height:100%;object-fit:contain;padding:0.4rem;display:block"
                      />
                    </div>
                    <div style="padding:0.5rem 0.6rem;display:flex;flex-direction:column;gap:0.25rem">
                      <strong style="font-size:0.78rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                        {usedBy[0]?.label ?? fileName}
                      </strong>
                      <div style="display:flex;align-items:center;justify-content:space-between;gap:0.35rem;font-size:0.7rem;color:var(--hui-muted)">
                        <span>{sizeKb} KB</span>
                        <Badge>
                          {usedBy.length === 0
                            ? "Unused"
                            : `Used (${usedBy.length})`}
                        </Badge>
                      </div>
                    </div>
                  </a>
                );
              })}
            </div>
          )}
        </div>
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

    if (editingSource || isNew) {
      editorDialog = (
        <StudioEditorDialog
          title={
            editingSource
              ? `Edit ${editingSource.source_id}`
              : "New Import Source"
          }
          closeHref={buildHref({ tab: "imports" })}
        >
          <form method="post" action={actionPath}>
            <input type="hidden" name="op" value="upsertImportSource" />
            <input type="hidden" name="tab" value="imports" />
            <Stack>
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
              <Field id="imp-cfg" label="Configuration">
                <Textarea
                  id="imp-cfg"
                  name="config_json"
                  rows={2}
                  value={editingSource?.config_json ?? "{}"}
                />
              </Field>
              <Inline>
                <Button type="submit" variant="primary">
                  Save Source
                </Button>
              </Inline>
            </Stack>
          </form>
        </StudioEditorDialog>
      );
    }

    mainBody = (
      <>
        <CollectionToolbar
          title="Automated Imports"
          count={snapshot.importSources.length}
          description="Connected job boards and automated feeds."
          createHref={buildHref({ tab: "imports", new: "1" })}
          createLabel="+ New Source"
        />

        <div mix={sectionCardStyles}>
          {snapshot.importSources.length === 0 ? (
            <Text tone="muted">
              No automated import sources configured yet.
            </Text>
          ) : (
            <TableContainer>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Source</TableHead>
                    <TableHead>Feed Type</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Last Run</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {snapshot.importSources.map((src) => (
                    <TableRow key={src.source_id}>
                      <TableCell>
                        <strong>{src.source_id}</strong>
                      </TableCell>
                      <TableCell>
                        <Badge>{src.adapter}</Badge>
                      </TableCell>
                      <TableCell>
                        <Badge>{src.enabled ? "Active" : "Paused"}</Badge>
                      </TableCell>
                      <TableCell>
                        {src.last_run_at
                          ? formatDateTime(src.last_run_at)
                          : "Never"}
                      </TableCell>
                      <TableCell>
                        <ButtonLink
                          href={buildHref({
                            tab: "imports",
                            edit: src.source_id,
                          })}
                          variant="secondary"
                        >
                          Edit
                        </ButtonLink>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </div>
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
      ["organization", "Organizations"],
      ["company", "Companies"],
      ["group", "Groups"],
      ["education", "Education"],
      ["person", "People"],
    ];
    const selectedEntity = selectedEntityId
      ? entityById.get(selectedEntityId)
      : undefined;
    const defaultAccessKind =
      (countsByKind.get("organization") ?? 0) > 0 ? "organization" : "company";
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
        <CollectionToolbar
          title="Access"
          count={sortedGrants.length}
          description="Pick an entity type first, then grant someone access. What they can do is determined by the entity's kind."
          pills={accessKinds
            .filter(([k]) => (countsByKind.get(k) ?? 0) > 0)
            .map(([k, label]) => ({
              label: `${label} (${countsByKind.get(k) ?? 0})`,
              href: buildHref({ tab: "access", kind: k }),
              active: k === activeAccessKind,
            }))}
        />

        {capabilities.isSuperadmin && (
          <div mix={sectionCardStyles}>
            <form method="post" action={actionPath}>
              <input type="hidden" name="op" value="grantRole" />
              <input type="hidden" name="tab" value="access" />
              <input type="hidden" name="kind" value={activeAccessKind} />
              <input type="hidden" name="relation" value="admin" />
              <Stack>
                <div mix={formGridStyles} style="align-items:end">
                  <Field id="grant-account" label="Handle or DID">
                    <Input
                      id="grant-account"
                      name="subject_did"
                      required
                      placeholder="handle.bsky.social or did:plc:..."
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
                <Text tone="muted">
                  {activePolicy.label} access includes:{" "}
                  {describeEntityAccessPolicy(activePolicy)}
                </Text>
              </Stack>
            </form>
          </div>
        )}

        <div mix={sectionCardStyles}>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;flex-wrap:wrap">
            <Heading level={3}>Who has access</Heading>
            <Badge>
              {sortedGrants.length}{" "}
              {sortedGrants.length === 1 ? "grant" : "grants"}
            </Badge>
          </div>
          {sortedGrants.length === 0 ? (
            <Text tone="muted">No one has been granted entity access yet.</Text>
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
                  mix={reviewRowStyles}
                >
                  <div style="display:flex;flex-direction:column;gap:0.15rem">
                    <div style="display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap">
                      <strong style="font-size:0.84rem">
                        {display.primary}
                      </strong>
                      <span style="font-size:0.78rem;color:var(--hui-muted)">
                        →
                      </span>
                      <strong style="font-size:0.84rem">
                        {ent?.entity_name ?? grant.entity_id}
                      </strong>
                      {ent && (
                        <Badge>{formatEntityKind(ent.entity_kind)}</Badge>
                      )}
                    </div>
                    {entPolicy && (
                      <span style="font-size:0.74rem;color:var(--hui-muted)">
                        {describeEntityAccessPolicy(entPolicy)}
                      </span>
                    )}
                  </div>
                  <Inline>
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
                  </Inline>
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
        <CollectionToolbar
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
    mainBody = (
      <>
        <CollectionToolbar
          title="Activity"
          count={snapshot.auditLog.length}
          description="Recent changes and review decisions in your workspace."
        />
        <div mix={sectionCardStyles}>
          {snapshot.auditLog.length === 0 ? (
            <Text tone="muted">No recent activity yet.</Text>
          ) : (
            <TableContainer>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>When</TableHead>
                    <TableHead>Action</TableHead>
                    <TableHead>Person</TableHead>
                    <TableHead>Item</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {snapshot.auditLog.slice(0, 100).map((row) => (
                    <TableRow key={row.audit_id}>
                      <TableCell>{formatDateTime(row.created_at)}</TableCell>
                      <TableCell>
                        <Badge>
                          {AUDIT_ACTION_LABELS[row.action] ?? row.action}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        {
                          formatAccountLabel(row.actor_did, memberDirectory)
                            .primary
                        }
                      </TableCell>
                      <TableCell>{row.entity_id}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </div>
      </>
    );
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
              Silicon Harbour
            </a>
            <span mix={studioTopSlashStyles}>/</span>
            <span mix={studioTopCrumbStyles}>Manage</span>
          </>
        ),
        topRight: topRightSlot ?? (
          <Badge>{formatRoleLabel(capabilities)}</Badge>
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
              Silicon Harbour
            </a>
            <span mix={studioTopSlashStyles}>/</span>
            <span mix={studioTopCrumbStyles}>Manage</span>
          </>
        ),
        main: (
          <StudioMainPane maxWidth="38rem">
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
          </StudioMainPane>
        ),
      })}
    </ManageDocument>
  );
}
