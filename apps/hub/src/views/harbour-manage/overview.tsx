import type { AnalyticsSummaryData } from "@harrhy/ui/analytics";
import { Heading } from "@harrhy/ui/native";
import type { Handle } from "remix/component";
import type {
  EnrichedHarbourEntity,
  EnrichedHarbourJob,
  HarbourManageSnapshot,
} from "../../orbs/harbour/store/index.ts";
import type { HarbourHrefBuilder, HarbourManageTab } from "./helpers.ts";
import { JobRow } from "./jobs.tsx";
import {
  kpiLabelStyles,
  kpiStripStyles,
  kpiTileStyles,
  kpiValueStyles,
  sectionGridStyles,
  sectionHeadingStyles,
  sectionTileNewBtnStyles,
  sectionTileStretchLinkStyles,
  sectionTileStyles,
} from "./styles.ts";

export function OverviewTab(
  handle: Handle<{
    snapshot: HarbourManageSnapshot;
    pendingJobs: readonly EnrichedHarbourJob[];
    publishedJobs: readonly EnrichedHarbourJob[];
    activeAccessEntities: readonly EnrichedHarbourEntity[];
    allowedSet: ReadonlySet<HarbourManageTab>;
    analytics?: AnalyticsSummaryData | null;
    actionPath: string;
    buildHref: HarbourHrefBuilder;
    formatAffLabel: (slug: string) => string;
  }>,
) {
  return () => {
    const {
      snapshot,
      pendingJobs,
      publishedJobs,
      activeAccessEntities,
      allowedSet,
      analytics,
      actionPath,
      buildHref,
      formatAffLabel,
    } = handle.props;
    const { capabilities } = snapshot;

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

    return (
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
              {pendingJobs.slice(0, 8).map((job) => (
                <JobRow
                  key={job.job_id}
                  job={job}
                  actionPath={actionPath}
                  tab="overview"
                  showStatusBadge={false}
                  formatAffLabel={formatAffLabel}
                />
              ))}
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
  };
}
