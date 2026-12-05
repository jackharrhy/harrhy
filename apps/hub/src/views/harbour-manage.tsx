import { Badge, Button, Input, Notice, Text } from "@harrhy/ui/native";
import { space } from "@harrhy/ui/spacing";
import { harbourTheme, themeRoot, themeStyles, tokens } from "@harrhy/ui/theme";
import { css, type Handle, type RemixNode } from "remix/component";
import {
  transitionHarbourJob,
  type HarbourJobEvent,
  type HarbourJobState,
} from "../orbs/harbour-job.machine.gen.ts";
import type {
  EnrichedHarbourEntity,
  EnrichedHarbourEvent,
  EnrichedHarbourJob,
  EnrichedHarbourNews,
  HarbourActorCapabilities,
  HarbourAuditRow,
  HarbourEntityRelationRow,
  HarbourFloodMode,
  HarbourImportSourceRow,
  HarbourManageSnapshot,
  HarbourPartnerPolicyRow,
} from "../orbs/harbour-store.ts";

export type HarbourManageTab =
  | "overview"
  | "jobs"
  | "entities"
  | "events"
  | "news"
  | "imports"
  | "partners"
  | "audit";

export interface HarbourManagePageProps {
  actorDid: string;
  actorHandle?: string;
  activeTab: HarbourManageTab;
  jobStatusFilter?: HarbourJobState | "all";
  notice?: string | null;
  error?: string | null;
  snapshot: HarbourManageSnapshot;
}

const ALL_TABS: ReadonlyArray<{
  id: HarbourManageTab;
  label: string;
  group: "Home" | "Moderation" | "Directory" | "Operations";
}> = [
  { id: "overview", label: "Dashboard", group: "Home" },
  { id: "jobs", label: "Jobs", group: "Moderation" },
  { id: "entities", label: "Entities", group: "Directory" },
  { id: "events", label: "Events", group: "Directory" },
  { id: "news", label: "News", group: "Directory" },
  { id: "imports", label: "Imports", group: "Operations" },
  { id: "partners", label: "Partners & Roles", group: "Operations" },
  { id: "audit", label: "Audit Log", group: "Operations" },
];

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
    label: "Normal",
    description: "New jobs publish immediately",
  },
  {
    mode: "throttle",
    label: "Throttle",
    description: "New jobs queue as pending",
  },
  {
    mode: "paused",
    label: "Paused",
    description: "All new intake quarantined pending",
  },
];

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

  const allowed: HarbourManageTab[] = ["overview", "jobs"];
  if (isAnyAdmin || capabilities.canManageEntities) allowed.push("entities");
  if (capabilities.canManageEvents || capabilities.managedEntityIds.length > 0)
    allowed.push("events");
  if (capabilities.canManageNews || capabilities.managedEntityIds.length > 0)
    allowed.push("news");
  if (capabilities.canManageImports) allowed.push("imports");
  if (isAnyAdmin) allowed.push("partners");
  allowed.push("audit");
  return allowed;
}

export function resolveActiveManageTab(
  requested: string | null | undefined,
  capabilities: HarbourActorCapabilities,
): HarbourManageTab {
  const allowed = getAllowedManageTabs(capabilities);
  if (requested && allowed.includes(requested as HarbourManageTab)) {
    return requested as HarbourManageTab;
  }
  return allowed[0] ?? "overview";
}

function roleBadgeLabel(capabilities: HarbourActorCapabilities): string {
  if (capabilities.isSuperadmin) return "Superadmin";
  if (capabilities.adminEntityIds.length > 0) return "Partner Admin";
  return "Partner Moderator";
}

function formatDateTime(epochMs: number | null | undefined): string {
  if (typeof epochMs !== "number" || !Number.isFinite(epochMs)) return "—";
  const d = new Date(epochMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

function safeExternalUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.startsWith("https://") || trimmed.startsWith("http://")) {
    return trimmed;
  }
  return null;
}

const bodyStyles = css({
  margin: 0,
  minHeight: "100dvh",
  background: tokens.canvas,
  color: tokens.ink,
  fontFamily: tokens.font.ui,
  WebkitFontSmoothing: "antialiased",
});

const containerStyles = css({
  width: "min(76rem, 100%)",
  margin: "0 auto",
  padding: `${space(2)} ${space(2.5)} ${space(6)}`,
  boxSizing: "border-box",
  "@media (max-width: 720px)": {
    padding: `${space(1.5)} ${space(1.25)} ${space(4)}`,
  },
});

const topBarStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: `${space(1)} ${space(2)}`,
  paddingBottom: space(1.5),
  borderBottom: `2px solid ${tokens.ink}`,
});

const brandGroupStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "baseline",
  gap: `${space(0.5)} ${space(1.25)}`,
});

const brandTitleStyles = css({
  color: tokens.ink,
  textDecoration: "none",
  fontFamily: tokens.font.display,
  fontSize: "1.2rem",
  fontWeight: 800,
  letterSpacing: "0.06em",
  textTransform: "uppercase",
});

const brandSubStyles = css({
  fontSize: "0.75rem",
  fontWeight: 700,
  textTransform: "uppercase",
  letterSpacing: "0.1em",
  color: tokens.muted,
});

const actorMetaStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: space(1),
  fontSize: "0.8125rem",
});

const actorDidStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.75rem",
  color: tokens.muted,
});

const backLinkStyles = css({
  fontSize: "0.8125rem",
  fontWeight: 600,
  color: tokens.ink,
  textDecoration: "none",
  padding: `${space(0.375)} ${space(1)}`,
  border: `1px solid ${tokens.border}`,
  "&:hover": {
    background: tokens.hoverSurface,
    borderColor: tokens.ink,
  },
});

const tabCountStyles = css({
  fontVariantNumeric: "tabular-nums",
  fontFamily: tokens.font.mono,
  fontSize: "0.75rem",
  opacity: 0.8,
});

const mainStyles = css({
  paddingTop: space(2.5),
  display: "flex",
  flexDirection: "column",
  gap: space(2.5),
});

const sectionBoxStyles = css({
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
  padding: space(2),
  display: "flex",
  flexDirection: "column",
  gap: space(1.5),
});

const sectionTitleStyles = css({
  margin: 0,
  fontSize: "0.875rem",
  fontWeight: 800,
  textTransform: "uppercase",
  letterSpacing: "0.08em",
  paddingBottom: space(0.75),
  borderBottom: `1px solid ${tokens.border}`,
});

const filterStripStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: space(0.5),
});

const pillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: space(0.5),
  padding: `${space(0.375)} ${space(0.875)}`,
  fontSize: "0.75rem",
  fontWeight: 700,
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  color: tokens.ink,
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  textDecoration: "none",
  fontVariantNumeric: "tabular-nums",
  "&:hover": {
    background: tokens.hoverSurface,
    borderColor: tokens.ink,
  },
});

const pillActiveStyles = css({
  background: tokens.ink,
  color: tokens.onAccent,
  borderColor: tokens.ink,
  "&:hover": {
    background: tokens.accent,
    color: tokens.onAccent,
    borderColor: tokens.accent,
  },
});

const detailsStyles = css({
  border: `1px solid ${tokens.border}`,
  background: tokens.elevated,
  padding: space(1.5),
});

const summaryToggleStyles = css({
  cursor: "pointer",
  fontSize: "0.8125rem",
  fontWeight: 700,
  textTransform: "uppercase",
  letterSpacing: "0.06em",
});

const formGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(13rem, 1fr))",
  gap: space(1.25),
  marginTop: space(1.5),
  alignItems: "end",
});

const fieldGroupStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(0.375),
  "& select": {
    appearance: "none",
    background: tokens.surface,
    color: tokens.ink,
    border: `1px solid ${tokens.border}`,
    borderRadius: 0,
    padding: `${space(0.5)} ${space(0.75)}`,
    fontFamily: tokens.font.ui,
    fontSize: "0.875rem",
    lineHeight: 1.4,
  },
});

const labelStyles = css({
  fontSize: "0.75rem",
  fontWeight: 700,
  textTransform: "uppercase",
  letterSpacing: "0.06em",
  color: tokens.muted,
});

const tableWrapStyles = css({
  width: "100%",
  overflowX: "auto",
});

const tableStyles = css({
  width: "100%",
  borderCollapse: "collapse",
  fontSize: "0.875rem",
});

const thStyles = css({
  textAlign: "left",
  fontSize: "0.6875rem",
  fontWeight: 800,
  textTransform: "uppercase",
  letterSpacing: "0.08em",
  color: tokens.muted,
  padding: `${space(0.75)} ${space(1)}`,
  borderBottom: `2px solid ${tokens.ink}`,
  whiteSpace: "nowrap",
});

const tdStyles = css({
  padding: `${space(1)} ${space(1)}`,
  borderBottom: `1px solid ${tokens.border}`,
  verticalAlign: "top",
});

const monoCellStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.75rem",
  fontVariantNumeric: "tabular-nums",
  whiteSpace: "nowrap",
});

const actionsRowStyles = css({
  display: "flex",
  flexWrap: "wrap",
  gap: space(0.5),
  alignItems: "center",
});

const inlineFormStyles = css({
  display: "inline",
  margin: 0,
});

const partnerCardStyles = css({
  border: `1px solid ${tokens.border}`,
  padding: space(1.5),
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space(1.5),
});

const leverGroupStyles = css({
  display: "flex",
  flexWrap: "wrap",
  gap: space(0.5),
});

const emptyStateStyles = css({
  padding: space(2.5),
  border: `1px dashed ${tokens.border}`,
  color: tokens.muted,
  fontSize: "0.875rem",
  textAlign: "center",
});

const manageShellGridStyles = css({
  display: "grid",
  gridTemplateColumns: "14.5rem minmax(0, 1fr)",
  gap: space(3),
  alignItems: "start",
  marginTop: space(2.5),
  "@media (max-width: 860px)": {
    gridTemplateColumns: "minmax(0, 1fr)",
  },
});

const manageSidebarStyles = css({
  position: "sticky",
  top: space(2),
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
  padding: space(1.5),
  display: "flex",
  flexDirection: "column",
  gap: space(1.5),
  "@media (max-width: 860px)": {
    position: "static",
  },
});

const sidebarGroupLabelStyles = css({
  fontSize: "0.6875rem",
  fontWeight: 700,
  textTransform: "uppercase",
  letterSpacing: "0.08em",
  color: tokens.muted,
  padding: `${space(0.5)} ${space(1)} ${space(0.25)}`,
});

const sidebarLinkStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space(1),
  padding: `${space(0.75)} ${space(1)}`,
  textDecoration: "none",
  fontSize: "0.875rem",
  fontWeight: 500,
  color: tokens.ink,
  borderLeft: "2px solid transparent",
  "&:hover": {
    background: tokens.hoverSurface,
  },
});

const sidebarLinkActiveStyles = css({
  background: tokens.selectedSurface,
  borderLeftColor: tokens.accent,
  fontWeight: 600,
});

const overviewGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(11rem, 1fr))",
  gap: space(1.5),
});

const overviewCardStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(0.5),
  padding: space(2),
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
  textDecoration: "none",
  color: tokens.ink,
  "&:hover": {
    background: tokens.hoverSurface,
  },
});

const miniLogoBoxStyles = css({
  width: "1.75rem",
  height: "1.75rem",
  flexShrink: 0,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
  border: `1px solid color-mix(in oklab, ${tokens.border} 55%, transparent)`,
  background: tokens.surface,
});

const miniLogoImgStyles = css({
  width: "100%",
  height: "100%",
  objectFit: "contain",
  display: "block",
});

function ManageOrgLogo(
  handle: Handle<{ name: string; logo: string | null | undefined }>,
) {
  return () => {
    const { name, logo } = handle.props;
    const src =
      logo &&
      (logo.startsWith("http://") ||
        logo.startsWith("https://") ||
        logo.startsWith("/"))
        ? logo
        : null;
    return (
      <span mix={miniLogoBoxStyles}>
        {src ? (
          <img src={src} alt="" loading="lazy" mix={miniLogoImgStyles} />
        ) : (
          <span style="font-size:0.75rem;font-weight:600;color:var(--hui-muted)">
            {(name || "?").charAt(0).toUpperCase()}
          </span>
        )}
      </span>
    );
  };
}

function OverviewTab(
  handle: Handle<{
    snapshot: HarbourManageSnapshot;
    visibleTabs: ReadonlyArray<{
      id: HarbourManageTab;
      label: string;
      group: string;
    }>;
    tabCounts: Record<HarbourManageTab, number>;
  }>,
) {
  return () => {
    const { snapshot, visibleTabs, tabCounts } = handle.props;
    const pendingJobs = snapshot.jobs.filter((j) => j.job_status === "pending");
    const failingSources = snapshot.importSources.filter(
      (s) => s.last_status && s.last_status !== "ok",
    );
    const sectionTabs = visibleTabs.filter((t) => t.id !== "overview");

    return (
      <div style="display:flex;flex-direction:column;gap:1.5rem">
        {failingSources.length > 0 && (
          <Notice tone="danger">
            {failingSources.length} import source
            {failingSources.length === 1 ? " is" : "s are"} failing. Check the{" "}
            <a href="/manage?tab=imports">Imports</a> workspace.
          </Notice>
        )}

        <section mix={sectionBoxStyles}>
          <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:0.75rem">
            <div>
              <h2 mix={sectionTitleStyles} style="margin:0">
                Review Queue ({pendingJobs.length} pending)
              </h2>
              <Text tone="muted">
                {pendingJobs.length === 0
                  ? "Everything in your scope has been reviewed."
                  : "Approve or block pending job postings directly from here."}
              </Text>
            </div>
            <a href="/manage?tab=jobs&status=pending" mix={backLinkStyles}>
              Open Jobs Queue →
            </a>
          </div>

          {pendingJobs.length > 0 && (
            <div mix={tableWrapStyles}>
              <table mix={tableStyles}>
                <thead>
                  <tr>
                    <th mix={thStyles}>Job</th>
                    <th mix={thStyles}>Organization</th>
                    <th mix={thStyles}>Quick Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pendingJobs.slice(0, 8).map((job) => (
                    <tr key={job.job_id}>
                      <td mix={tdStyles}>
                        <strong>{job.job_title}</strong>
                      </td>
                      <td mix={tdStyles}>
                        <div style="display:flex;align-items:center;gap:0.5rem">
                          <ManageOrgLogo
                            name={job.entity_name || job.entity_id}
                            logo={job.entity_logo_r2_key}
                          />
                          <span>{job.entity_name || job.entity_id}</span>
                        </div>
                      </td>
                      <td mix={tdStyles}>
                        <div mix={actionsRowStyles}>
                          <form
                            method="post"
                            action="/manage/action"
                            mix={inlineFormStyles}
                          >
                            <input
                              type="hidden"
                              name="op"
                              value="moderateJob"
                            />
                            <input type="hidden" name="tab" value="overview" />
                            <input
                              type="hidden"
                              name="job_id"
                              value={job.job_id}
                            />
                            <input type="hidden" name="event" value="approve" />
                            <Button type="submit" variant="primary">
                              Approve
                            </Button>
                          </form>
                          <form
                            method="post"
                            action="/manage/action"
                            mix={inlineFormStyles}
                          >
                            <input
                              type="hidden"
                              name="op"
                              value="moderateJob"
                            />
                            <input type="hidden" name="tab" value="overview" />
                            <input
                              type="hidden"
                              name="job_id"
                              value={job.job_id}
                            />
                            <input type="hidden" name="event" value="block" />
                            <Button type="submit" variant="danger">
                              Block
                            </Button>
                          </form>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section style="display:flex;flex-direction:column;gap:0.75rem">
          <h2 mix={sectionTitleStyles}>Workspaces</h2>
          <div mix={overviewGridStyles}>
            {sectionTabs.map((tab) => (
              <a
                key={tab.id}
                href={`/manage?tab=${tab.id}`}
                mix={overviewCardStyles}
              >
                <span style="font-size:0.75rem;color:var(--hui-muted);text-transform:uppercase;letter-spacing:0.06em">
                  {tab.group}
                </span>
                <span style="font-size:1rem;font-weight:600">{tab.label}</span>
                <span style="font-size:1.5rem;font-weight:700">
                  {tabCounts[tab.id]}
                </span>
              </a>
            ))}
          </div>
        </section>
      </div>
    );
  };
}

function ManageDocument(
  handle: Handle<{
    title: string;
    children: RemixNode;
  }>,
) {
  return () => {
    const { title, children } = handle.props;
    return (
      <html lang="en">
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width,initial-scale=1" />
          <title>{title}</title>
        </head>
        <body mix={[themeStyles(harbourTheme), themeRoot, bodyStyles]}>
          <div mix={containerStyles}>{children}</div>
        </body>
      </html>
    );
  };
}

function JobsTab(
  handle: Handle<{
    jobs: EnrichedHarbourJob[];
    entities: EnrichedHarbourEntity[];
    statusFilter: HarbourJobState | "all";
  }>,
) {
  return () => {
    const { jobs, entities, statusFilter } = handle.props;
    const countsByStatus = new Map<string, number>();
    for (const job of jobs) {
      countsByStatus.set(
        job.job_status,
        (countsByStatus.get(job.job_status) ?? 0) + 1,
      );
    }
    const filteredJobs =
      statusFilter === "all"
        ? jobs
        : jobs.filter((job) => job.job_status === statusFilter);

    return (
      <>
        <div mix={filterStripStyles} role="navigation" aria-label="Job status">
          <a
            href="/manage?tab=jobs&status=all"
            mix={[pillStyles, statusFilter === "all" ? pillActiveStyles : null]}
          >
            All ({jobs.length})
          </a>
          {JOB_STATUSES.map((st) => (
            <a
              key={st}
              href={`/manage?tab=jobs&status=${st}`}
              mix={[pillStyles, statusFilter === st ? pillActiveStyles : null]}
            >
              {st} ({countsByStatus.get(st) ?? 0})
            </a>
          ))}
        </div>

        {entities.length > 0 && (
          <details mix={detailsStyles}>
            <summary mix={summaryToggleStyles}>+ Post Job</summary>
            <form method="post" action="/manage/action" mix={formGridStyles}>
              <input type="hidden" name="op" value="upsertJob" />
              <input type="hidden" name="tab" value="jobs" />
              <input type="hidden" name="status" value={statusFilter} />
              <label mix={fieldGroupStyles}>
                <span mix={labelStyles}>Entity</span>
                <select name="entity_id" required>
                  {entities.map((entity) => (
                    <option key={entity.entity_id} value={entity.entity_id}>
                      {entity.entity_name}
                    </option>
                  ))}
                </select>
              </label>
              <label mix={fieldGroupStyles}>
                <span mix={labelStyles}>Job Title</span>
                <Input
                  name="job_title"
                  required
                  placeholder="Senior Rust Engineer"
                />
              </label>
              <label mix={fieldGroupStyles}>
                <span mix={labelStyles}>Job URL</span>
                <Input
                  name="job_url"
                  type="url"
                  placeholder="https://example.com/careers/role"
                />
              </label>
              <label mix={fieldGroupStyles}>
                <span mix={labelStyles}>Department</span>
                <Input name="department" placeholder="Engineering" />
              </label>
              <label mix={fieldGroupStyles}>
                <span mix={labelStyles}>Workplace</span>
                <select name="workplace_type">
                  <option value="">Unspecified</option>
                  <option value="onsite">Onsite</option>
                  <option value="hybrid">Hybrid</option>
                  <option value="remote">Remote</option>
                </select>
              </label>
              <div>
                <Button type="submit" variant="primary">
                  Create Job
                </Button>
              </div>
            </form>
          </details>
        )}

        <section mix={sectionBoxStyles}>
          <h2 mix={sectionTitleStyles}>
            Moderation Queue ({filteredJobs.length})
          </h2>
          {filteredJobs.length === 0 ? (
            <div mix={emptyStateStyles}>No jobs match this status filter.</div>
          ) : (
            <div mix={tableWrapStyles}>
              <table mix={tableStyles}>
                <thead>
                  <tr>
                    <th mix={thStyles}>Job</th>
                    <th mix={thStyles}>Organization</th>
                    <th mix={thStyles}>Status</th>
                    <th mix={thStyles}>Posted</th>
                    <th mix={thStyles}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredJobs.map((job) => {
                    const currentState = job.job_status as HarbourJobState;
                    const validActions = MODERATION_ACTIONS.filter(
                      (a) =>
                        transitionHarbourJob(currentState, a.event) !== null,
                    );
                    const href = safeExternalUrl(job.job_url);
                    return (
                      <tr key={job.job_id}>
                        <td mix={tdStyles}>
                          <div>
                            {href ? (
                              <a href={href} target="_blank" rel="noreferrer">
                                {job.job_title}
                              </a>
                            ) : (
                              <strong>{job.job_title}</strong>
                            )}
                          </div>
                          {(job.department || job.workplace_type) && (
                            <Text tone="muted">
                              {[job.department, job.workplace_type]
                                .filter(Boolean)
                                .join(" · ")}
                            </Text>
                          )}
                        </td>
                        <td mix={tdStyles}>
                          <div style="display:flex;align-items:center;gap:0.5rem">
                            <ManageOrgLogo
                              name={job.entity_name || job.entity_id}
                              logo={job.entity_logo_r2_key}
                            />
                            <div>{job.entity_name || job.entity_id}</div>
                          </div>
                          {job.affiliations.length > 0 && (
                            <div mix={actionsRowStyles}>
                              {job.affiliations.map((aff) => (
                                <Badge key={aff}>{aff}</Badge>
                              ))}
                            </div>
                          )}
                        </td>
                        <td mix={tdStyles}>
                          <Badge>{job.job_status}</Badge>
                        </td>
                        <td mix={[tdStyles, monoCellStyles]}>
                          {formatDateTime(job.posted_at)}
                        </td>
                        <td mix={tdStyles}>
                          <div mix={actionsRowStyles}>
                            {validActions.map((action) => (
                              <form
                                key={action.event}
                                method="post"
                                action="/manage/action"
                                mix={inlineFormStyles}
                              >
                                <input
                                  type="hidden"
                                  name="op"
                                  value="moderateJob"
                                />
                                <input type="hidden" name="tab" value="jobs" />
                                <input
                                  type="hidden"
                                  name="status"
                                  value={statusFilter}
                                />
                                <input
                                  type="hidden"
                                  name="job_id"
                                  value={job.job_id}
                                />
                                <input
                                  type="hidden"
                                  name="event"
                                  value={action.event}
                                />
                                <Button type="submit" variant={action.variant}>
                                  {action.label}
                                </Button>
                              </form>
                            ))}
                            {validActions.length === 0 && (
                              <Text tone="muted">Terminal</Text>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </>
    );
  };
}

function EntitiesTab(
  handle: Handle<{
    entities: EnrichedHarbourEntity[];
    relations: HarbourEntityRelationRow[];
    capabilities: HarbourActorCapabilities;
  }>,
) {
  return () => {
    const { entities, relations, capabilities } = handle.props;
    const entityById = new Map(entities.map((e) => [e.entity_id, e]));
    const adminSet = new Set(capabilities.adminEntityIds);
    const parentCandidates = capabilities.canManageEntities
      ? entities
      : entities.filter((e) => adminSet.has(e.entity_id));

    return (
      <>
        {capabilities.canManageEntities && (
          <section mix={sectionBoxStyles}>
            <h2 mix={sectionTitleStyles}>Add / Update Entity</h2>
            <form method="post" action="/manage/action" mix={formGridStyles}>
              <input type="hidden" name="op" value="upsertEntity" />
              <input type="hidden" name="tab" value="entities" />
              <label mix={fieldGroupStyles}>
                <span mix={labelStyles}>Slug</span>
                <Input name="entity_slug" required placeholder="colab" />
              </label>
              <label mix={fieldGroupStyles}>
                <span mix={labelStyles}>Name</span>
                <Input
                  name="entity_name"
                  required
                  placeholder="CoLab Software"
                />
              </label>
              <label mix={fieldGroupStyles}>
                <span mix={labelStyles}>Kind</span>
                <select name="entity_kind" required>
                  <option value="company">Company</option>
                  <option value="partner">Partner</option>
                  <option value="group">Group</option>
                  <option value="education">Education</option>
                  <option value="person">Person</option>
                  <option value="project">Project</option>
                </select>
              </label>
              <label mix={fieldGroupStyles}>
                <span mix={labelStyles}>Website</span>
                <Input
                  name="entity_website"
                  type="url"
                  placeholder="https://colabsoftware.com"
                />
              </label>
              <label mix={fieldGroupStyles}>
                <span mix={labelStyles}>Description</span>
                <Input
                  name="entity_description"
                  placeholder="Short directory summary"
                />
              </label>
              <div>
                <Button type="submit" variant="primary">
                  Save Entity
                </Button>
              </div>
            </form>
          </section>
        )}

        <section mix={sectionBoxStyles}>
          <h2 mix={sectionTitleStyles}>Entities ({entities.length})</h2>
          {entities.length === 0 ? (
            <div mix={emptyStateStyles}>No entities in scope.</div>
          ) : (
            <div mix={tableWrapStyles}>
              <table mix={tableStyles}>
                <thead>
                  <tr>
                    <th mix={thStyles}>Name</th>
                    <th mix={thStyles}>ID / Slug</th>
                    <th mix={thStyles}>Kind</th>
                    <th mix={thStyles}>Affiliations</th>
                    <th mix={thStyles}>Website</th>
                  </tr>
                </thead>
                <tbody>
                  {entities.map((entity) => {
                    const href = safeExternalUrl(entity.entity_website);
                    return (
                      <tr key={entity.entity_id}>
                        <td mix={tdStyles}>
                          <div style="display:flex;align-items:center;gap:0.5rem">
                            <ManageOrgLogo
                              name={entity.entity_name}
                              logo={entity.entity_logo_r2_key}
                            />
                            <strong>{entity.entity_name}</strong>
                          </div>
                        </td>
                        <td mix={[tdStyles, monoCellStyles]}>
                          {entity.entity_id} ({entity.entity_slug})
                        </td>
                        <td mix={tdStyles}>
                          <Badge>{entity.entity_kind}</Badge>
                        </td>
                        <td mix={tdStyles}>
                          <div mix={actionsRowStyles}>
                            {entity.affiliations.length > 0 ? (
                              entity.affiliations.map((aff) => (
                                <Badge key={aff}>{aff}</Badge>
                              ))
                            ) : (
                              <Text tone="muted">—</Text>
                            )}
                          </div>
                        </td>
                        <td mix={tdStyles}>
                          {href ? (
                            <a href={href} target="_blank" rel="noreferrer">
                              {href}
                            </a>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section mix={sectionBoxStyles}>
          <h2 mix={sectionTitleStyles}>Relations ({relations.length})</h2>
          {parentCandidates.length > 0 && entities.length > 0 && (
            <form method="post" action="/manage/action" mix={formGridStyles}>
              <input type="hidden" name="op" value="setEntityRelation" />
              <input type="hidden" name="tab" value="entities" />
              <label mix={fieldGroupStyles}>
                <span mix={labelStyles}>Subject Entity</span>
                <select name="entity_id" required>
                  {entities.map((entity) => (
                    <option key={entity.entity_id} value={entity.entity_id}>
                      {entity.entity_name} ({entity.entity_id})
                    </option>
                  ))}
                </select>
              </label>
              <label mix={fieldGroupStyles}>
                <span mix={labelStyles}>Related / Parent Entity</span>
                <select name="related_entity_id" required>
                  {parentCandidates.map((entity) => (
                    <option key={entity.entity_id} value={entity.entity_id}>
                      {entity.entity_name} ({entity.entity_id})
                    </option>
                  ))}
                </select>
              </label>
              <label mix={fieldGroupStyles}>
                <span mix={labelStyles}>Relation Kind</span>
                <Input
                  name="relation_kind"
                  required
                  defaultValue="member"
                  placeholder="member"
                />
              </label>
              <div>
                <Button type="submit" variant="primary">
                  Link Relation
                </Button>
              </div>
            </form>
          )}

          {relations.length === 0 ? (
            <div mix={emptyStateStyles}>No relations linked yet.</div>
          ) : (
            <div mix={tableWrapStyles}>
              <table mix={tableStyles}>
                <thead>
                  <tr>
                    <th mix={thStyles}>Entity</th>
                    <th mix={thStyles}>Related Entity</th>
                    <th mix={thStyles}>Kind</th>
                    <th mix={thStyles}>Verified By</th>
                    <th mix={thStyles}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {relations.map((rel) => {
                    const canRemove =
                      capabilities.canManageEntities ||
                      adminSet.has(rel.related_entity_id);
                    return (
                      <tr
                        key={`${rel.entity_id}:${rel.related_entity_id}:${rel.relation_kind}`}
                      >
                        <td mix={tdStyles}>
                          {entityById.get(rel.entity_id)?.entity_name ??
                            rel.entity_id}
                        </td>
                        <td mix={tdStyles}>
                          {entityById.get(rel.related_entity_id)?.entity_name ??
                            rel.related_entity_id}
                        </td>
                        <td mix={tdStyles}>
                          <Badge>{rel.relation_kind}</Badge>
                        </td>
                        <td mix={[tdStyles, monoCellStyles]}>
                          {rel.verified_by ?? "—"}
                        </td>
                        <td mix={tdStyles}>
                          {canRemove && (
                            <form
                              method="post"
                              action="/manage/action"
                              mix={inlineFormStyles}
                            >
                              <input
                                type="hidden"
                                name="op"
                                value="removeEntityRelation"
                              />
                              <input
                                type="hidden"
                                name="tab"
                                value="entities"
                              />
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
                              <Button type="submit" variant="danger">
                                Remove
                              </Button>
                            </form>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </>
    );
  };
}

function EventsTab(
  handle: Handle<{
    events: EnrichedHarbourEvent[];
    entities: EnrichedHarbourEntity[];
  }>,
) {
  return () => {
    const { events, entities } = handle.props;
    return (
      <>
        <section mix={sectionBoxStyles}>
          <h2 mix={sectionTitleStyles}>Add Event</h2>
          <form method="post" action="/manage/action" mix={formGridStyles}>
            <input type="hidden" name="op" value="upsertEvent" />
            <input type="hidden" name="tab" value="events" />
            <label mix={fieldGroupStyles}>
              <span mix={labelStyles}>Slug</span>
              <Input name="event_slug" required placeholder="nl-rust-meetup" />
            </label>
            <label mix={fieldGroupStyles}>
              <span mix={labelStyles}>Title</span>
              <Input name="event_title" required placeholder="NL Rust Meetup" />
            </label>
            <label mix={fieldGroupStyles}>
              <span mix={labelStyles}>Organizer</span>
              <select name="organizer_entity_id">
                <option value="">Independent</option>
                {entities.map((entity) => (
                  <option key={entity.entity_id} value={entity.entity_id}>
                    {entity.entity_name}
                  </option>
                ))}
              </select>
            </label>
            <label mix={fieldGroupStyles}>
              <span mix={labelStyles}>Starts At (ISO / datetime)</span>
              <Input name="starts_at" type="datetime-local" required />
            </label>
            <label mix={fieldGroupStyles}>
              <span mix={labelStyles}>Location</span>
              <Input name="event_location" placeholder="St. John's, NL" />
            </label>
            <label mix={fieldGroupStyles}>
              <span mix={labelStyles}>Event URL</span>
              <Input
                name="event_url"
                type="url"
                placeholder="https://example.com/event"
              />
            </label>
            <div>
              <Button type="submit" variant="primary">
                Save Event
              </Button>
            </div>
          </form>
        </section>

        <section mix={sectionBoxStyles}>
          <h2 mix={sectionTitleStyles}>Events ({events.length})</h2>
          {events.length === 0 ? (
            <div mix={emptyStateStyles}>No events yet.</div>
          ) : (
            <div mix={tableWrapStyles}>
              <table mix={tableStyles}>
                <thead>
                  <tr>
                    <th mix={thStyles}>Title</th>
                    <th mix={thStyles}>Organizer</th>
                    <th mix={thStyles}>Location</th>
                    <th mix={thStyles}>Starts</th>
                    <th mix={thStyles}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {events.map((ev) => (
                    <tr key={ev.event_id}>
                      <td mix={tdStyles}>
                        <strong>{ev.event_title}</strong>
                      </td>
                      <td mix={tdStyles}>{ev.organizer_name ?? "—"}</td>
                      <td mix={tdStyles}>{ev.event_location ?? "—"}</td>
                      <td mix={[tdStyles, monoCellStyles]}>
                        {formatDateTime(ev.starts_at)}
                      </td>
                      <td mix={tdStyles}>
                        <form
                          method="post"
                          action="/manage/action"
                          mix={inlineFormStyles}
                        >
                          <input type="hidden" name="op" value="deleteEvent" />
                          <input type="hidden" name="tab" value="events" />
                          <input
                            type="hidden"
                            name="event_id"
                            value={ev.event_id}
                          />
                          <Button type="submit" variant="danger">
                            Delete
                          </Button>
                        </form>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </>
    );
  };
}

function NewsTab(
  handle: Handle<{
    news: EnrichedHarbourNews[];
    entities: EnrichedHarbourEntity[];
  }>,
) {
  return () => {
    const { news, entities } = handle.props;
    return (
      <>
        <section mix={sectionBoxStyles}>
          <h2 mix={sectionTitleStyles}>Add News</h2>
          <form method="post" action="/manage/action" mix={formGridStyles}>
            <input type="hidden" name="op" value="upsertNewsItem" />
            <input type="hidden" name="tab" value="news" />
            <label mix={fieldGroupStyles}>
              <span mix={labelStyles}>Slug</span>
              <Input
                name="news_slug"
                required
                placeholder="colab-growth-milestone"
              />
            </label>
            <label mix={fieldGroupStyles}>
              <span mix={labelStyles}>Headline</span>
              <Input
                name="news_title"
                required
                placeholder="CoLab Announces Milestone"
              />
            </label>
            <label mix={fieldGroupStyles}>
              <span mix={labelStyles}>Entity</span>
              <select name="entity_id">
                <option value="">Community</option>
                {entities.map((entity) => (
                  <option key={entity.entity_id} value={entity.entity_id}>
                    {entity.entity_name}
                  </option>
                ))}
              </select>
            </label>
            <label mix={fieldGroupStyles}>
              <span mix={labelStyles}>Kind</span>
              <select name="news_kind">
                <option value="announcement">Announcement</option>
                <option value="funding">Funding</option>
                <option value="release">Release</option>
                <option value="community">Community</option>
              </select>
            </label>
            <label mix={fieldGroupStyles}>
              <span mix={labelStyles}>URL</span>
              <Input
                name="news_url"
                type="url"
                placeholder="https://example.com/news"
              />
            </label>
            <div>
              <Button type="submit" variant="primary">
                Publish News
              </Button>
            </div>
          </form>
        </section>

        <section mix={sectionBoxStyles}>
          <h2 mix={sectionTitleStyles}>News ({news.length})</h2>
          {news.length === 0 ? (
            <div mix={emptyStateStyles}>No news items yet.</div>
          ) : (
            <div mix={tableWrapStyles}>
              <table mix={tableStyles}>
                <thead>
                  <tr>
                    <th mix={thStyles}>Headline</th>
                    <th mix={thStyles}>Organization</th>
                    <th mix={thStyles}>Kind</th>
                    <th mix={thStyles}>Published</th>
                    <th mix={thStyles}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {news.map((item) => (
                    <tr key={item.news_id}>
                      <td mix={tdStyles}>
                        <strong>{item.news_title}</strong>
                      </td>
                      <td mix={tdStyles}>{item.entity_name ?? "—"}</td>
                      <td mix={tdStyles}>
                        <Badge>{item.news_kind}</Badge>
                      </td>
                      <td mix={[tdStyles, monoCellStyles]}>
                        {formatDateTime(item.published_at)}
                      </td>
                      <td mix={tdStyles}>
                        <form
                          method="post"
                          action="/manage/action"
                          mix={inlineFormStyles}
                        >
                          <input
                            type="hidden"
                            name="op"
                            value="deleteNewsItem"
                          />
                          <input type="hidden" name="tab" value="news" />
                          <input
                            type="hidden"
                            name="news_id"
                            value={item.news_id}
                          />
                          <Button type="submit" variant="danger">
                            Delete
                          </Button>
                        </form>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </>
    );
  };
}

function ImportsTab(
  handle: Handle<{
    importSources: HarbourImportSourceRow[];
    entities: EnrichedHarbourEntity[];
  }>,
) {
  return () => {
    const { importSources, entities } = handle.props;
    return (
      <>
        <section mix={sectionBoxStyles}>
          <h2 mix={sectionTitleStyles}>Add Import Source</h2>
          <form method="post" action="/manage/action" mix={formGridStyles}>
            <input type="hidden" name="op" value="upsertImportSource" />
            <input type="hidden" name="tab" value="imports" />
            <label mix={fieldGroupStyles}>
              <span mix={labelStyles}>Source ID</span>
              <Input name="source_id" required placeholder="src-colab-ashby" />
            </label>
            <label mix={fieldGroupStyles}>
              <span mix={labelStyles}>Adapter</span>
              <Input name="adapter" required placeholder="ashby" />
            </label>
            <label mix={fieldGroupStyles}>
              <span mix={labelStyles}>Entity</span>
              <select name="entity_id">
                <option value="">Multi-entity</option>
                {entities.map((entity) => (
                  <option key={entity.entity_id} value={entity.entity_id}>
                    {entity.entity_name}
                  </option>
                ))}
              </select>
            </label>
            <label mix={fieldGroupStyles}>
              <span mix={labelStyles}>Config JSON</span>
              <Input
                name="config_json"
                required
                defaultValue="{}"
                placeholder='{"board":"colab"}'
              />
            </label>
            <label mix={fieldGroupStyles}>
              <span mix={labelStyles}>Enabled</span>
              <select name="enabled">
                <option value="1">Enabled</option>
                <option value="0">Disabled</option>
              </select>
            </label>
            <div>
              <Button type="submit" variant="primary">
                Save Source
              </Button>
            </div>
          </form>
        </section>

        <section mix={sectionBoxStyles}>
          <h2 mix={sectionTitleStyles}>
            Import Sources ({importSources.length})
          </h2>
          {importSources.length === 0 ? (
            <div mix={emptyStateStyles}>No import sources configured.</div>
          ) : (
            <div mix={tableWrapStyles}>
              <table mix={tableStyles}>
                <thead>
                  <tr>
                    <th mix={thStyles}>Source ID</th>
                    <th mix={thStyles}>Adapter</th>
                    <th mix={thStyles}>Org</th>
                    <th mix={thStyles}>Enabled</th>
                    <th mix={thStyles}>Last Status</th>
                    <th mix={thStyles}>Last Run</th>
                  </tr>
                </thead>
                <tbody>
                  {importSources.map((src) => (
                    <tr key={src.source_id}>
                      <td mix={[tdStyles, monoCellStyles]}>{src.source_id}</td>
                      <td mix={tdStyles}>
                        <Badge>{src.adapter}</Badge>
                      </td>
                      <td mix={[tdStyles, monoCellStyles]}>
                        {src.entity_id ?? "—"}
                      </td>
                      <td mix={tdStyles}>
                        <Badge>{src.enabled ? "enabled" : "disabled"}</Badge>
                      </td>
                      <td mix={tdStyles}>
                        {src.last_status ?? "never"}
                        {src.last_error && (
                          <Text tone="muted">{src.last_error}</Text>
                        )}
                      </td>
                      <td mix={[tdStyles, monoCellStyles]}>
                        {formatDateTime(src.last_run_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </>
    );
  };
}

function PartnersTab(
  handle: Handle<{
    entities: EnrichedHarbourEntity[];
    partnerPolicies: HarbourPartnerPolicyRow[];
    capabilities: HarbourActorCapabilities;
  }>,
) {
  return () => {
    const { entities, partnerPolicies, capabilities } = handle.props;
    const adminSet = new Set(capabilities.adminEntityIds);
    const policyByEntityId = new Map(
      partnerPolicies.map((p) => [p.partner_entity_id, p]),
    );

    const partnerEntities = capabilities.isSuperadmin
      ? entities.filter((e) => e.entity_kind === "partner")
      : entities.filter((e) => adminSet.has(e.entity_id));

    const delegatableEntities = capabilities.isSuperadmin
      ? entities
      : entities.filter((e) => adminSet.has(e.entity_id));

    return (
      <>
        <section mix={sectionBoxStyles}>
          <h2 mix={sectionTitleStyles}>
            Partner Flood Mode Levers ({partnerEntities.length})
          </h2>
          {partnerEntities.length === 0 ? (
            <div mix={emptyStateStyles}>
              No partner entities under your administration.
            </div>
          ) : (
            partnerEntities.map((entity) => {
              const policy = policyByEntityId.get(entity.entity_id);
              const currentMode = (policy?.flood_mode ??
                "normal") as HarbourFloodMode;
              return (
                <div key={entity.entity_id} mix={partnerCardStyles}>
                  <div>
                    <div>
                      <strong>{entity.entity_name}</strong>{" "}
                      <Badge>{currentMode}</Badge>
                    </div>
                    <Text tone="muted">
                      {policy
                        ? `Updated ${formatDateTime(policy.updated_at)} by ${policy.updated_by}`
                        : "Default policy (normal)"}
                    </Text>
                  </div>
                  <div mix={leverGroupStyles}>
                    {FLOOD_MODES.map((item) => (
                      <form
                        key={item.mode}
                        method="post"
                        action="/manage/action"
                        mix={inlineFormStyles}
                      >
                        <input
                          type="hidden"
                          name="op"
                          value="setPartnerPolicy"
                        />
                        <input type="hidden" name="tab" value="partners" />
                        <input
                          type="hidden"
                          name="partner_entity_id"
                          value={entity.entity_id}
                        />
                        <input
                          type="hidden"
                          name="flood_mode"
                          value={item.mode}
                        />
                        <Button
                          type="submit"
                          variant={
                            currentMode === item.mode
                              ? "primary"
                              : item.mode === "paused"
                                ? "danger"
                                : "secondary"
                          }
                          title={item.description}
                        >
                          {item.label}
                        </Button>
                      </form>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </section>

        <section mix={sectionBoxStyles}>
          <h2 mix={sectionTitleStyles}>Delegate Role</h2>
          {delegatableEntities.length === 0 ? (
            <div mix={emptyStateStyles}>
              No entities available for role delegation.
            </div>
          ) : (
            <div mix={formGridStyles}>
              <form method="post" action="/manage/action" mix={formGridStyles}>
                <input type="hidden" name="tab" value="partners" />
                <label mix={fieldGroupStyles}>
                  <span mix={labelStyles}>Entity</span>
                  <select name="entity_id" required>
                    {delegatableEntities.map((entity) => (
                      <option key={entity.entity_id} value={entity.entity_id}>
                        {entity.entity_name} ({entity.entity_id})
                      </option>
                    ))}
                  </select>
                </label>
                <label mix={fieldGroupStyles}>
                  <span mix={labelStyles}>Role</span>
                  <select name="relation" required>
                    <option value="moderator">entity#moderator</option>
                    {capabilities.isSuperadmin && (
                      <option value="admin">entity#admin</option>
                    )}
                  </select>
                </label>
                <label mix={fieldGroupStyles}>
                  <span mix={labelStyles}>Subject DID</span>
                  <Input
                    name="subject_did"
                    required
                    placeholder="did:plc:..."
                  />
                </label>
                <div mix={actionsRowStyles}>
                  <Button
                    type="submit"
                    name="op"
                    value="grantRole"
                    variant="primary"
                  >
                    Grant Role
                  </Button>
                  <Button
                    type="submit"
                    name="op"
                    value="revokeRole"
                    variant="danger"
                  >
                    Revoke Role
                  </Button>
                </div>
              </form>
            </div>
          )}
        </section>
      </>
    );
  };
}

function AuditTab(
  handle: Handle<{
    auditLog: HarbourAuditRow[];
  }>,
) {
  return () => {
    const { auditLog } = handle.props;
    return (
      <section mix={sectionBoxStyles}>
        <h2 mix={sectionTitleStyles}>Audit Log ({auditLog.length})</h2>
        {auditLog.length === 0 ? (
          <div mix={emptyStateStyles}>No audit entries in scope.</div>
        ) : (
          <div mix={tableWrapStyles}>
            <table mix={tableStyles}>
              <thead>
                <tr>
                  <th mix={thStyles}>Time (UTC)</th>
                  <th mix={thStyles}>Actor</th>
                  <th mix={thStyles}>Action</th>
                  <th mix={thStyles}>Entity</th>
                  <th mix={thStyles}>Scope Org</th>
                  <th mix={thStyles}>Reason</th>
                </tr>
              </thead>
              <tbody>
                {auditLog.map((row) => (
                  <tr key={row.audit_id}>
                    <td mix={[tdStyles, monoCellStyles]}>
                      {formatDateTime(row.created_at)}
                    </td>
                    <td mix={[tdStyles, monoCellStyles]}>{row.actor_did}</td>
                    <td mix={tdStyles}>
                      <Badge>{row.action}</Badge>
                    </td>
                    <td mix={[tdStyles, monoCellStyles]}>
                      {row.entity_kind}:{row.entity_id}
                    </td>
                    <td mix={[tdStyles, monoCellStyles]}>
                      {row.scope_entity_id ?? "—"}
                    </td>
                    <td mix={tdStyles}>{row.reason ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    );
  };
}

export function renderHarbourManagePage(
  props: HarbourManagePageProps,
): RemixNode {
  const {
    actorDid,
    actorHandle,
    activeTab,
    jobStatusFilter = "all",
    notice,
    error,
    snapshot,
  } = props;
  const allowedTabs = getAllowedManageTabs(snapshot.capabilities);
  const visibleTabs = ALL_TABS.filter((t) => allowedTabs.includes(t.id));

  const tabCounts: Record<HarbourManageTab, number> = {
    overview: snapshot.jobs.filter((j) => j.job_status === "pending").length,
    jobs: snapshot.jobs.length,
    entities: snapshot.entities.length,
    events: snapshot.events.length,
    news: snapshot.news.length,
    imports: snapshot.importSources.length,
    partners: snapshot.capabilities.isSuperadmin
      ? snapshot.entities.filter((e) => e.entity_kind === "partner").length
      : snapshot.capabilities.adminEntityIds.length,
    audit: snapshot.auditLog.length,
  };

  const sidebarGroups: ReadonlyArray<
    "Home" | "Moderation" | "Directory" | "Operations"
  > = ["Home", "Moderation", "Directory", "Operations"];

  return (
    <ManageDocument title="Manage — Silicon Harbour">
      <header mix={topBarStyles}>
        <div mix={brandGroupStyles}>
          <a
            href="/manage"
            style="display:inline-flex;align-items:center;gap:0.6rem;text-decoration:none;color:var(--hui-ink);font-weight:600;font-size:1rem"
          >
            <img
              src="/siliconharbour.svg"
              alt="Silicon Harbour"
              style="height:1.75rem;width:auto;display:block"
            />
            <span>siliconharbour.dev</span>
          </a>
          <span mix={brandSubStyles}>Manage</span>
        </div>
        <div mix={actorMetaStyles}>
          <Badge>{roleBadgeLabel(snapshot.capabilities)}</Badge>
          <span mix={actorDidStyles}>{actorHandle || actorDid}</span>
          <a href="/" mix={backLinkStyles}>
            View site ↗
          </a>
        </div>
      </header>

      <div mix={manageShellGridStyles}>
        <aside aria-label="Workbench navigation" mix={manageSidebarStyles}>
          {sidebarGroups.map((group) => {
            const groupTabs = visibleTabs.filter((t) => t.group === group);
            if (groupTabs.length === 0) return null;
            return (
              <div
                key={group}
                style="display:flex;flex-direction:column;gap:0.15rem"
              >
                {group !== "Home" && (
                  <div mix={sidebarGroupLabelStyles}>{group}</div>
                )}
                {groupTabs.map((tab) => (
                  <a
                    key={tab.id}
                    href={`/manage?tab=${tab.id}`}
                    aria-current={activeTab === tab.id ? "page" : undefined}
                    mix={[
                      sidebarLinkStyles,
                      activeTab === tab.id ? sidebarLinkActiveStyles : null,
                    ]}
                  >
                    <span>{tab.label}</span>
                    {tab.id !== "overview" && (
                      <span mix={tabCountStyles}>{tabCounts[tab.id]}</span>
                    )}
                  </a>
                ))}
              </div>
            );
          })}
        </aside>

        <main mix={mainStyles}>
          {notice && <Notice tone="success">{notice}</Notice>}
          {error && <Notice tone="danger">{error}</Notice>}

          {activeTab === "overview" && (
            <OverviewTab
              snapshot={snapshot}
              visibleTabs={visibleTabs}
              tabCounts={tabCounts}
            />
          )}
          {activeTab === "jobs" && (
            <JobsTab
              jobs={snapshot.jobs}
              entities={snapshot.entities}
              statusFilter={jobStatusFilter}
            />
          )}
          {activeTab === "entities" && (
            <EntitiesTab
              entities={snapshot.entities}
              relations={snapshot.relations}
              capabilities={snapshot.capabilities}
            />
          )}
          {activeTab === "events" && (
            <EventsTab events={snapshot.events} entities={snapshot.entities} />
          )}
          {activeTab === "news" && (
            <NewsTab news={snapshot.news} entities={snapshot.entities} />
          )}
          {activeTab === "imports" && (
            <ImportsTab
              importSources={snapshot.importSources}
              entities={snapshot.entities}
            />
          )}
          {activeTab === "partners" && (
            <PartnersTab
              entities={snapshot.entities}
              partnerPolicies={snapshot.partnerPolicies}
              capabilities={snapshot.capabilities}
            />
          )}
          {activeTab === "audit" && <AuditTab auditLog={snapshot.auditLog} />}
        </main>
      </div>
    </ManageDocument>
  );
}

export function renderHarbourManageForbidden(props: {
  actorDid: string;
  actorHandle?: string;
}): RemixNode {
  return (
    <ManageDocument title="Forbidden — Silicon Harbour">
      <header mix={topBarStyles}>
        <div mix={brandGroupStyles}>
          <a href="/" mix={brandTitleStyles}>
            Silicon Harbour
          </a>
          <span mix={brandSubStyles}>Manage Workbench</span>
        </div>
        <div mix={actorMetaStyles}>
          <span mix={actorDidStyles}>
            {props.actorHandle || props.actorDid}
          </span>
          <a href="/" mix={backLinkStyles}>
            Public Directory
          </a>
        </div>
      </header>
      <main mix={mainStyles}>
        <Notice tone="danger">
          Forbidden: your account ({props.actorHandle || props.actorDid}) does
          not hold any Silicon Harbour management role.
        </Notice>
      </main>
    </ManageDocument>
  );
}
