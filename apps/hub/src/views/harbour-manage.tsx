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
  RecordEditorPanel,
  renderStudioShell,
  STUDIO_SIDEBAR_TOGGLE_SCRIPT,
  studioBodyStyles,
  studioFooterLinkStyles,
  studioSidebarFooterRowStyles,
  StudioMainPane,
  StudioSegmentedControl,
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
import { css, type Handle, type RemixNode } from "remix/component";
import {
  transitionHarbourJob,
  type HarbourJobEvent,
  type HarbourJobState,
} from "../orbs/harbour-job.machine.gen.ts";
import {
  HARBOUR_CAPABILITIES,
  type HarbourActorCapabilities,
  type HarbourCapability,
  type HarbourFloodMode,
  type HarbourManageSnapshot,
} from "../orbs/harbour-store.ts";

export type HarbourManageTab =
  | "overview"
  | "jobs"
  | "entities"
  | "events"
  | "news"
  | "imports"
  | "partners"
  | "analytics"
  | "audit";

export interface HarbourManagePageProps {
  actorDid: string;
  actorHandle?: string;
  activeTab: HarbourManageTab;
  jobStatusFilter?: HarbourJobState | "all";
  entityKindFilter?: string;
  searchQuery?: string;
  editId?: string;
  isNew?: boolean;
  selectedPartnerId?: string;
  notice?: string | null;
  error?: string | null;
  snapshot: HarbourManageSnapshot;
  analytics?: AnalyticsSummaryData | null;
  /** Optional overrides so the UI Showcase prototype renders the exact same component on fixture data. */
  basePath?: string;
  actionPath?: string;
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

const ENTITY_KIND_LABELS: Record<string, string> = {
  company: "Company",
  partner: "Partner",
  group: "Group",
  education: "Education",
  person: "Person",
  project: "Project",
};

const CAPABILITY_LABELS: Record<HarbourCapability, string> = {
  manage_entities: "Directory & Listings",
  manage_jobs: "All Job Postings",
  manage_events: "Community Events",
  manage_news: "News & Announcements",
  manage_imports: "Automated Imports",
  read_analytics: "Site Analytics",
};

const JOB_STATUS_LABELS: Record<HarbourJobState | "all", string> = {
  pending: "Needs Review",
  published: "Published",
  hidden: "Hidden",
  rejected: "Rejected",
  blocked: "Blocked",
  archived: "Archived",
  all: "All",
};

const JOB_STATUSES: ReadonlyArray<HarbourJobState> = [
  "pending",
  "published",
  "hidden",
  "rejected",
  "blocked",
  "archived",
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

const FLOOD_MODES: ReadonlyArray<{
  mode: HarbourFloodMode;
  label: string;
  description: string;
}> = [
  {
    mode: "normal",
    label: "Publish Immediately",
    description: "New jobs go live right away",
  },
  {
    mode: "throttle",
    label: "Review First",
    description: "New jobs wait in the review queue",
  },
  {
    mode: "paused",
    label: "Pause New Jobs",
    description: "Hold all incoming jobs for manual review",
  },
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
  setPartnerPolicy: "Updated job intake mode",
  grantRole: "Added team member",
  revokeRole: "Removed team member",
  grantCapability: "Enabled site-wide access",
  revokeCapability: "Disabled site-wide access",
};

function formatEntityKind(kind: string): string {
  return ENTITY_KIND_LABELS[kind] ?? kind;
}

function formatRoleLabel(capabilities: HarbourActorCapabilities): string {
  if (capabilities.isSuperadmin) return "Admin";
  if (capabilities.adminEntityIds.length > 0) return "Partner Admin";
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
  if (capabilities.canManageImports) {
    allowed.push("imports");
  }
  if (isAnyAdmin) {
    allowed.push("partners");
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
  const normalized = requested?.trim().toLowerCase() ?? "overview";
  if (allowed.includes(normalized as HarbourManageTab)) {
    return normalized as HarbourManageTab;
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

const monogramStyles = css({
  width: "1.9rem",
  height: "1.9rem",
  borderRadius: "5px",
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  fontFamily: tokens.font.mono,
  fontSize: "0.72rem",
  fontWeight: 700,
  color: tokens.ink,
  flexShrink: 0,
});

const capGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(13.5rem, 1fr))",
  gap: "0.55rem",
});

const capTileBtnStyles = css({
  appearance: "none",
  width: "100%",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.5rem",
  padding: "0.52rem 0.7rem",
  borderRadius: "5px",
  border: `1px solid ${tokens.border}`,
  background: tokens.canvas,
  color: tokens.ink,
  fontSize: "0.8rem",
  fontFamily: tokens.font.ui,
  cursor: "pointer",
  textAlign: "left",
  "&:hover": {
    borderColor: tokens.ink,
  },
  "&[data-enabled='true']": {
    borderColor: tokens.ink,
    background: tokens.surface,
    fontWeight: 600,
  },
});

const grantedPillStyles = css({
  fontSize: "0.68rem",
  fontFamily: tokens.font.mono,
  padding: "0.08rem 0.42rem",
  borderRadius: "4px",
  background: "#e6f4ea",
  color: "#137333",
  border: "1px solid #b7dfc4",
});

const scopedPillStyles = css({
  fontSize: "0.68rem",
  fontFamily: tokens.font.mono,
  padding: "0.08rem 0.42rem",
  borderRadius: "4px",
  background: tokens.canvas,
  color: tokens.muted,
  border: `1px solid ${tokens.border}`,
});

const inlineFormStyles = css({
  display: "inline-flex",
  margin: 0,
});

function ManageDocument(
  handle: Handle<{ title: string; children: RemixNode }>,
) {
  return () => (
    <html lang="en" {...themeRoot} mix={themeStyles(compactGraphiteTheme)}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{handle.props.title}</title>
        <style>{STUDIO_RESET_CSS}</style>
      </head>
      <body mix={studioBodyStyles}>
        {handle.props.children}
        <script>{STUDIO_SIDEBAR_TOGGLE_SCRIPT}</script>
      </body>
    </html>
  );
}

// =============================================================================
// Main Exported Workbench Renderer (Used by BOTH Live /manage & UI Showcase)
// =============================================================================

export function renderHarbourManagePage(
  props: HarbourManagePageProps,
): RemixNode {
  const {
    actorDid,
    actorHandle,
    activeTab,
    jobStatusFilter = "all",
    entityKindFilter,
    searchQuery,
    editId,
    isNew,
    selectedPartnerId,
    notice,
    error,
    snapshot,
    analytics,
    basePath = "/manage",
    actionPath = "/manage/action",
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
  const adminSet = new Set(capabilities.adminEntityIds);

  const buildHref = (overrides: Record<string, string | undefined>) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(extraQueryParams ?? {})) {
      if (v) sp.set(k, v);
    }
    const tab = overrides.tab ?? activeTab;
    if (tab && tab !== "overview") sp.set("tab", tab);
    for (const key of ["status", "kind", "q", "edit", "new", "partner"]) {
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
  const partnerEntities = capabilities.isSuperadmin
    ? snapshot.entities.filter((e) => e.entity_kind === "partner")
    : snapshot.entities.filter((e) => adminSet.has(e.entity_id));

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
      ],
    },
    ...(allowedSet.has("partners") ||
    allowedSet.has("imports") ||
    allowedSet.has("analytics") ||
    allowedSet.has("audit")
      ? [
          {
            title: capabilities.isSuperadmin
              ? "Partners & Operations"
              : "Organization",
            items: [
              ...(allowedSet.has("partners")
                ? [
                    {
                      id: "partners",
                      label: capabilities.isSuperadmin
                        ? "Partners"
                        : partnerEntities[0]
                          ? `${partnerEntities[0].entity_name} Settings`
                          : "Partner Settings",
                      href: buildHref({
                        tab: "partners",
                        partner: partnerEntities[0]?.entity_id,
                      }),
                      active: activeTab === "partners",
                      badge: capabilities.isSuperadmin
                        ? partnerEntities.length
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
                {analytics ? analytics.totals.views.toLocaleString() : "—"}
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
              View all →
            </ButtonLink>
          </div>
          {pendingJobs.length === 0 ? (
            <Text tone="muted">
              All caught up — no job postings are waiting for review.
            </Text>
          ) : (
            pendingJobs.slice(0, 8).map((job) => (
              <div key={job.job_id} mix={reviewRowStyles}>
                <div style="display:flex;align-items:center;gap:0.65rem;min-width:0">
                  <span mix={monogramStyles}>
                    {(job.entity_name || "SH").slice(0, 2).toUpperCase()}
                  </span>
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
                      description:
                        "Community meetups, talks, and recurring events.",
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
              ...(allowedSet.has("partners")
                ? [
                    {
                      id: "partners",
                      title: capabilities.isSuperadmin
                        ? "Partners"
                        : partnerEntities[0]
                          ? `${partnerEntities[0].entity_name} Settings`
                          : "Partner Settings",
                      count: capabilities.isSuperadmin
                        ? `${partnerEntities.length} partners`
                        : undefined,
                      description: capabilities.isSuperadmin
                        ? "Manage partner access, job posting controls, team members, and member directories."
                        : "Manage job posting controls, your team, and verified member companies.",
                      href: buildHref({
                        tab: "partners",
                        partner: partnerEntities[0]?.entity_id,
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
                      description:
                        "Traffic trends, popular pages, and visitor insights.",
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
      if (jobStatusFilter !== "all" && j.job_status !== jobStatusFilter) {
        return false;
      }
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
          pills={[
            ...JOB_STATUSES.map((st) => ({
              label: JOB_STATUS_LABELS[st],
              href: buildHref({ tab: "jobs", status: st, q: searchQuery }),
              active: jobStatusFilter === st,
              count: countsByStatus.get(st) ?? 0,
            })),
            {
              label: "All",
              href: buildHref({ tab: "jobs", status: "all", q: searchQuery }),
              active: jobStatusFilter === "all",
              count: snapshot.jobs.length,
            },
          ]}
          createHref={
            snapshot.entities.length > 0
              ? buildHref({ tab: "jobs", status: jobStatusFilter, new: "1" })
              : undefined
          }
          createLabel="+ Post Job"
        />

        {(editingJob || isNew) && snapshot.entities.length > 0 && (
          <RecordEditorPanel
            title={editingJob ? `Edit ${editingJob.job_title}` : "Post a Job"}
            subtitle={
              editingJob
                ? editingJob.entity_name
                : "Add a job posting directly to Silicon Harbour"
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
          </RecordEditorPanel>
        )}

        <div mix={sectionCardStyles}>
          {filteredJobs.length === 0 ? (
            <Text tone="muted">No job postings match these filters.</Text>
          ) : (
            filteredJobs.slice(0, 100).map((job) => (
              <div key={job.job_id} mix={reviewRowStyles}>
                <div style="display:flex;align-items:center;gap:0.65rem;min-width:0">
                  <span mix={monogramStyles}>
                    {(job.entity_name || "SH").slice(0, 2).toUpperCase()}
                  </span>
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
    const needle = searchQuery?.trim().toLowerCase() ?? "";
    const filteredEntities = snapshot.entities.filter((e) => {
      if (entityKindFilter && e.entity_kind !== entityKindFilter) return false;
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
    const kinds = [
      ["", "All"],
      ["company", "Companies"],
      ["partner", "Partners"],
      ["group", "Groups"],
      ["education", "Education"],
      ["person", "People"],
      ["project", "Projects"],
    ] as const;

    mainBody = (
      <>
        <CollectionToolbar
          title="Directory Listings"
          count={filteredEntities.length}
          description={
            capabilities.canManageEntities
              ? "Search, filter, update existing profiles, or add a new listing."
              : "Browse directory listings in your organization."
          }
          searchAction={basePath}
          searchQuery={searchQuery}
          searchPlaceholder="Search listings..."
          hiddenFields={{
            ...extraQueryParams,
            tab: "entities",
            kind: entityKindFilter,
          }}
          pills={kinds.map(([k, label]) => ({
            label,
            href: buildHref({
              tab: "entities",
              kind: k || undefined,
              q: searchQuery,
            }),
            active: (entityKindFilter ?? "") === k,
          }))}
          createHref={
            capabilities.canManageEntities
              ? buildHref({
                  tab: "entities",
                  kind: entityKindFilter,
                  q: searchQuery,
                  new: "1",
                })
              : undefined
          }
          createLabel="+ New Listing"
        />

        {(editingEntity || showNew) && (
          <RecordEditorPanel
            title={
              editingEntity
                ? `Edit ${editingEntity.entity_name}`
                : "New Directory Listing"
            }
            subtitle={
              editingEntity
                ? `siliconharbour.dev/directory/${editingEntity.entity_slug}`
                : "Add a company, partner, group, school, person, or project"
            }
            closeHref={buildHref({
              tab: "entities",
              kind: entityKindFilter,
              q: searchQuery,
            })}
          >
            <form method="post" action={actionPath}>
              <input type="hidden" name="op" value="upsertEntity" />
              <input type="hidden" name="tab" value="entities" />
              {entityKindFilter && (
                <input type="hidden" name="kind" value={entityKindFilter} />
              )}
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
                      {(
                        [
                          "company",
                          "partner",
                          "group",
                          "education",
                          "person",
                          "project",
                        ] as const
                      ).map((k) => (
                        <option
                          key={k}
                          value={k}
                          selected={
                            (editingEntity?.entity_kind ??
                              entityKindFilter ??
                              "company") === k
                          }
                        >
                          {formatEntityKind(k)}
                        </option>
                      ))}
                    </select>
                  </Field>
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
                <Field id="e-desc" label="Description">
                  <Textarea
                    id="e-desc"
                    name="entity_description"
                    rows={2}
                    value={editingEntity?.entity_description ?? ""}
                  />
                </Field>
                <Inline>
                  <Button type="submit" variant="primary">
                    Save Changes
                  </Button>
                </Inline>
              </Stack>
            </form>
            {editingEntity && capabilities.canManageEntities && (
              <form method="post" action={actionPath} mix={inlineFormStyles}>
                <input type="hidden" name="op" value="deleteEntity" />
                <input type="hidden" name="tab" value="entities" />
                <input
                  type="hidden"
                  name="entity_id"
                  value={editingEntity.entity_id}
                />
                <Button type="submit" variant="danger">
                  Delete Listing
                </Button>
              </form>
            )}
          </RecordEditorPanel>
        )}

        <div mix={sectionCardStyles}>
          {filteredEntities.length === 0 ? (
            <Text tone="muted">No listings matched your search.</Text>
          ) : (
            <TableContainer>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Member Of</TableHead>
                    {canEditAny && <TableHead>Actions</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredEntities.slice(0, 150).map((entity) => (
                    <TableRow key={entity.entity_id}>
                      <TableCell>
                        <div>
                          <strong>{entity.entity_name}</strong>
                        </div>
                        {entity.entity_website && (
                          <div style="font-size:0.76rem;color:var(--hui-muted)">
                            {entity.entity_website.replace(/^https?:\/\//, "")}
                          </div>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge>{formatEntityKind(entity.entity_kind)}</Badge>
                      </TableCell>
                      <TableCell>
                        {entity.affiliations.length > 0 ? (
                          <Inline>
                            {entity.affiliations.map((aff) => (
                              <Badge key={aff}>{formatAffLabel(aff)}</Badge>
                            ))}
                          </Inline>
                        ) : (
                          "—"
                        )}
                      </TableCell>
                      {canEditAny && (
                        <TableCell>
                          <ButtonLink
                            href={buildHref({
                              tab: "entities",
                              kind: entityKindFilter,
                              q: searchQuery,
                              edit: entity.entity_id,
                            })}
                            variant="secondary"
                          >
                            Edit
                          </ButtonLink>
                        </TableCell>
                      )}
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

    mainBody = (
      <>
        <CollectionToolbar
          title="Events"
          count={filteredEvents.length}
          description="Community meetups, talks, and recurring events."
          searchAction={basePath}
          searchQuery={searchQuery}
          searchPlaceholder="Search events..."
          hiddenFields={{ ...extraQueryParams, tab: "events" }}
          createHref={buildHref({ tab: "events", new: "1" })}
          createLabel="+ New Event"
        />

        {(editingEvent || isNew) && (
          <RecordEditorPanel
            title={
              editingEvent ? `Edit ${editingEvent.event_title}` : "New Event"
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
                <Inline>
                  <Button type="submit" variant="primary">
                    Save Event
                  </Button>
                </Inline>
              </Stack>
            </form>
            {editingEvent && capabilities.canManageEvents && (
              <form method="post" action={actionPath} mix={inlineFormStyles}>
                <input type="hidden" name="op" value="deleteEvent" />
                <input type="hidden" name="tab" value="events" />
                <input
                  type="hidden"
                  name="event_id"
                  value={editingEvent.event_id}
                />
                <Button type="submit" variant="danger">
                  Delete Event
                </Button>
              </form>
            )}
          </RecordEditorPanel>
        )}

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
                    <TableRow key={ev.event_id}>
                      <TableCell>
                        <strong>{ev.event_title}</strong>
                        {ev.event_location && (
                          <div style="font-size:0.76rem;color:var(--hui-muted)">
                            {ev.event_location}
                          </div>
                        )}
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

    mainBody = (
      <>
        <CollectionToolbar
          title="News"
          count={filteredNews.length}
          description="Community announcements, launches, and local tech stories."
          searchAction={basePath}
          searchQuery={searchQuery}
          searchPlaceholder="Search news..."
          hiddenFields={{ ...extraQueryParams, tab: "news" }}
          createHref={buildHref({ tab: "news", new: "1" })}
          createLabel="+ New Story"
        />

        {(editingNews || isNew) && (
          <RecordEditorPanel
            title={editingNews ? `Edit ${editingNews.news_title}` : "New Story"}
            closeHref={buildHref({ tab: "news", q: searchQuery })}
          >
            <form method="post" action={actionPath}>
              <input type="hidden" name="op" value="upsertNewsItem" />
              <input type="hidden" name="tab" value="news" />
              {editingNews && (
                <input
                  type="hidden"
                  name="news_id"
                  value={editingNews.news_id}
                />
              )}
              <Stack>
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
                <Inline>
                  <Button type="submit" variant="primary">
                    Save Story
                  </Button>
                </Inline>
              </Stack>
            </form>
            {editingNews && capabilities.canManageNews && (
              <form method="post" action={actionPath} mix={inlineFormStyles}>
                <input type="hidden" name="op" value="deleteNewsItem" />
                <input type="hidden" name="tab" value="news" />
                <input
                  type="hidden"
                  name="news_id"
                  value={editingNews.news_id}
                />
                <Button type="submit" variant="danger">
                  Delete Story
                </Button>
              </form>
            )}
          </RecordEditorPanel>
        )}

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
                    <TableRow key={n.news_id}>
                      <TableCell>
                        <strong>{n.news_title}</strong>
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
  // TAB: IMPORTS
  // ===========================================================================
  else if (activeTab === "imports") {
    const editingSource = editId
      ? snapshot.importSources.find((s) => s.source_id === editId)
      : undefined;

    mainBody = (
      <>
        <CollectionToolbar
          title="Automated Imports"
          count={snapshot.importSources.length}
          description="Connected job boards and automated feeds."
          createHref={buildHref({ tab: "imports", new: "1" })}
          createLabel="+ New Source"
        />

        {(editingSource || isNew) && (
          <RecordEditorPanel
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
                    <select
                      id="imp-entity"
                      name="entity_id"
                      style={SELECT_STYLE}
                    >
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
          </RecordEditorPanel>
        )}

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
  // TAB: PARTNERS (Flood Mode · Superadmin Site-Wide Access · Team · Member Checklist)
  // ===========================================================================
  else if (activeTab === "partners") {
    const activePartner =
      partnerEntities.find((p) => p.entity_id === selectedPartnerId) ??
      partnerEntities[0];
    const policy = activePartner
      ? snapshot.partnerPolicies.find(
          (p) => p.partner_entity_id === activePartner.entity_id,
        )
      : undefined;
    const currentMode: HarbourFloodMode =
      (policy?.flood_mode as HarbourFloodMode | undefined) ?? "normal";

    const grantedCaps = new Set<HarbourCapability>(
      activePartner
        ? snapshot.capabilityTuples
            .filter(
              (c) =>
                c.subject_type === "entity" &&
                c.subject_id === activePartner.entity_id &&
                c.subject_relation === "admin",
            )
            .map((c) => c.capability)
        : [],
    );

    const teamRows = activePartner
      ? snapshot.roleTuples.filter(
          (r) => r.entity_id === activePartner.entity_id,
        )
      : [];

    const memberSet = new Set(
      activePartner
        ? snapshot.relations
            .filter((r) => r.related_entity_id === activePartner.entity_id)
            .map((r) => r.entity_id)
        : [],
    );

    const needle = searchQuery?.trim().toLowerCase() ?? "";
    const companyList = snapshot.entities
      .filter((e) => e.entity_kind === "company")
      .filter(
        (c) =>
          !needle ||
          c.entity_name.toLowerCase().includes(needle) ||
          (c.entity_description ?? "").toLowerCase().includes(needle),
      );

    mainBody = (
      <>
        <CollectionToolbar
          title={
            activePartner
              ? capabilities.isSuperadmin
                ? `Partner Setup — ${activePartner.entity_name}`
                : `${activePartner.entity_name} Settings`
              : "Partners"
          }
          description="Control how new job postings are reviewed, manage your team, and keep member companies up to date."
          rightSlot={
            partnerEntities.length > 1 ? (
              <StudioSegmentedControl
                options={partnerEntities.map((p) => ({
                  label: p.entity_name,
                  href: buildHref({
                    tab: "partners",
                    partner: p.entity_id,
                    q: searchQuery,
                  }),
                  active: p.entity_id === activePartner?.entity_id,
                }))}
              />
            ) : undefined
          }
        />

        {!activePartner ? (
          <div mix={sectionCardStyles}>
            <Text tone="muted">No partner organizations found.</Text>
          </div>
        ) : (
          <>
            {/* 1. Job Intake Mode */}
            <div mix={sectionCardStyles}>
              <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:0.75rem">
                <div>
                  <Heading level={3}>Job Intake Mode</Heading>
                  <Text tone="muted">
                    Choose whether new jobs from {activePartner.entity_name}{" "}
                    members publish right away or wait for review first.
                  </Text>
                </div>
                <Inline>
                  {FLOOD_MODES.map((m) => (
                    <form
                      key={m.mode}
                      method="post"
                      action={actionPath}
                      mix={inlineFormStyles}
                    >
                      <input type="hidden" name="op" value="setPartnerPolicy" />
                      <input type="hidden" name="tab" value="partners" />
                      <input
                        type="hidden"
                        name="partner"
                        value={activePartner.entity_id}
                      />
                      <input
                        type="hidden"
                        name="partner_entity_id"
                        value={activePartner.entity_id}
                      />
                      <input type="hidden" name="flood_mode" value={m.mode} />
                      <Button
                        type="submit"
                        title={m.description}
                        variant={
                          currentMode === m.mode
                            ? "primary"
                            : m.mode === "paused"
                              ? "danger"
                              : "secondary"
                        }
                      >
                        {m.label}
                      </Button>
                    </form>
                  ))}
                </Inline>
              </div>
            </div>

            {/* 2. Site-Wide Access (Strictly Superadmin Only!) */}
            {capabilities.isSuperadmin && (
              <div mix={sectionCardStyles}>
                <Heading level={3}>
                  Site-Wide Access for {activePartner.entity_name} Admins
                </Heading>
                <Text tone="muted">
                  Grant {activePartner.entity_name} admins extra access across
                  Silicon Harbour beyond their own member companies.
                </Text>
                <div mix={capGridStyles}>
                  {HARBOUR_CAPABILITIES.map((cap) => {
                    const enabled = grantedCaps.has(cap);
                    return (
                      <form
                        key={cap}
                        method="post"
                        action={actionPath}
                        style="margin:0"
                      >
                        <input
                          type="hidden"
                          name="op"
                          value={
                            enabled ? "revokeCapability" : "grantCapability"
                          }
                        />
                        <input type="hidden" name="tab" value="partners" />
                        <input
                          type="hidden"
                          name="partner"
                          value={activePartner.entity_id}
                        />
                        <input type="hidden" name="capability" value={cap} />
                        <input
                          type="hidden"
                          name="subject_type"
                          value="entity"
                        />
                        <input
                          type="hidden"
                          name="subject_id"
                          value={activePartner.entity_id}
                        />
                        <input
                          type="hidden"
                          name="subject_relation"
                          value="admin"
                        />
                        <button
                          type="submit"
                          data-enabled={enabled ? "true" : undefined}
                          mix={capTileBtnStyles}
                        >
                          <span>{CAPABILITY_LABELS[cap]}</span>
                          <span
                            mix={enabled ? grantedPillStyles : scopedPillStyles}
                          >
                            {enabled ? "Enabled" : "Off"}
                          </span>
                        </button>
                      </form>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 3. Team Members */}
            <div mix={sectionCardStyles}>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;flex-wrap:wrap">
                <Heading level={3}>{activePartner.entity_name} Team</Heading>
                <Badge>
                  {teamRows.length}{" "}
                  {teamRows.length === 1 ? "person" : "people"}
                </Badge>
              </div>
              {teamRows.length === 0 ? (
                <Text tone="muted">
                  No team members added for {activePartner.entity_name} yet.
                </Text>
              ) : (
                teamRows.map((member) => {
                  const display = formatAccountLabel(
                    member.subject_did,
                    memberDirectory,
                  );
                  const canRemove =
                    capabilities.isSuperadmin ||
                    member.relation === "moderator";
                  return (
                    <div
                      key={`${member.subject_did}:${member.relation}`}
                      mix={reviewRowStyles}
                    >
                      <div style="display:flex;flex-direction:column;gap:0.1rem">
                        <strong style="font-size:0.84rem">
                          {display.primary}
                        </strong>
                        {display.secondary && (
                          <span style="font-size:0.76rem;color:var(--hui-muted)">
                            {display.secondary}
                          </span>
                        )}
                      </div>
                      <Inline>
                        <Badge>
                          {member.relation === "admin"
                            ? "Partner Admin"
                            : "Moderator"}
                        </Badge>
                        {canRemove && (
                          <form
                            method="post"
                            action={actionPath}
                            mix={inlineFormStyles}
                          >
                            <input type="hidden" name="op" value="revokeRole" />
                            <input type="hidden" name="tab" value="partners" />
                            <input
                              type="hidden"
                              name="partner"
                              value={activePartner.entity_id}
                            />
                            <input
                              type="hidden"
                              name="entity_id"
                              value={activePartner.entity_id}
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
                <input type="hidden" name="tab" value="partners" />
                <input
                  type="hidden"
                  name="partner"
                  value={activePartner.entity_id}
                />
                <input
                  type="hidden"
                  name="entity_id"
                  value={activePartner.entity_id}
                />
                <div mix={formGridStyles} style="align-items:end">
                  <Field id="team-account" label="Add Team Member">
                    <Input
                      id="team-account"
                      name="subject_did"
                      required
                      placeholder="Account handle or identifier"
                    />
                  </Field>
                  <Field id="team-role" label="Role">
                    <select id="team-role" name="relation" style={SELECT_STYLE}>
                      <option value="moderator">Moderator</option>
                      {capabilities.isSuperadmin && (
                        <option value="admin">Partner Admin</option>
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

            {/* 4. Member Companies Checklist */}
            <div mix={sectionCardStyles}>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:0.75rem;flex-wrap:wrap">
                <div>
                  <Heading level={3}>
                    {activePartner.entity_name} Member Companies
                  </Heading>
                  <Text tone="muted">
                    Mark which companies belong to {activePartner.entity_name}{" "}
                    so their jobs and events appear in your feed and review
                    queue.
                  </Text>
                </div>
                <form
                  method="get"
                  action={basePath}
                  style="display:flex;gap:0.4rem;align-items:center"
                >
                  {Object.entries(extraQueryParams ?? {}).map(([k, v]) => (
                    <input key={k} type="hidden" name={k} value={v} />
                  ))}
                  <input type="hidden" name="tab" value="partners" />
                  <input
                    type="hidden"
                    name="partner"
                    value={activePartner.entity_id}
                  />
                  <Input
                    name="q"
                    value={searchQuery ?? ""}
                    placeholder="Filter companies..."
                    style="width:13rem"
                  />
                  <Button type="submit" variant="secondary">
                    Filter
                  </Button>
                </form>
              </div>
              {companyList.length === 0 ? (
                <Text tone="muted">No companies matched your filter.</Text>
              ) : (
                companyList.slice(0, 60).map((company) => {
                  const isMember = memberSet.has(company.entity_id);
                  return (
                    <div key={company.entity_id} mix={reviewRowStyles}>
                      <div style="min-width:0">
                        <strong>{company.entity_name}</strong>
                        {company.entity_description && (
                          <div style="font-size:0.76rem;color:var(--hui-muted)">
                            {company.entity_description.slice(0, 120)}
                          </div>
                        )}
                      </div>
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
                        <input type="hidden" name="tab" value="partners" />
                        <input
                          type="hidden"
                          name="partner"
                          value={activePartner.entity_id}
                        />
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
                          value={activePartner.entity_id}
                        />
                        <input
                          type="hidden"
                          name="relation_kind"
                          value="member"
                        />
                        <Button
                          type="submit"
                          variant={isMember ? "primary" : "secondary"}
                        >
                          {isMember ? "✓ Member" : "+ Add as Member"}
                        </Button>
                      </form>
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}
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
          description="Pageviews, visitors, and popular content across Silicon Harbour."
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
    <ManageDocument title="Silicon Harbour — Manage">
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
                <a href={liveSiteHref} mix={studioFooterLinkStyles}>
                  Live site ↗
                </a>
              </div>
            }
          />
        ),
        main: (
          <StudioMainPane>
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
    <ManageDocument title="Access Denied — Silicon Harbour">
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
                ← Back to Silicon Harbour
              </ButtonLink>
            </div>
          </StudioMainPane>
        ),
      })}
    </ManageDocument>
  );
}
