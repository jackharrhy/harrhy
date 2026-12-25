import { getHarbourEntityAccessPolicy } from "@harrhy/orbit/rebac";
import { ButtonLink, Notice } from "@harrhy/ui/native";
import {
  studioFooterLinkStyles,
  StudioMainPane,
  StudioShell,
  studioSidebarFooterRowStyles,
  StudioSidebarNav,
  studioTopCrumbStyles,
  studioTopSlashStyles,
} from "@harrhy/ui/studio";
import type { RemixNode } from "remix/component";
import { DomainSwitcher } from "../../domain-switcher.tsx";
import type { EnrichedHarbourEntity } from "../../../orbs/harbour/store/index.ts";
import {
  formatAccountLabel,
  getAllowedPortalTabs,
  humanizeIdentifier,
  resolveActivePortalTab,
  type HarbourManagePageProps,
} from "../helpers.ts";
import {
  HarbourBadge,
  ManageDocument,
  renderViewAsSwitcher,
} from "../shell.tsx";
import { brandLinkStyles, topRightBarStyles } from "../styles.ts";
import {
  renderPortalAffiliationsTab,
  renderPortalMembersTab,
} from "./affiliations.tsx";
import { renderPortalAuditTab } from "./audit.tsx";
import { renderPortalJobsTab } from "./jobs.tsx";
import {
  buildPortalNavSections,
  renderPortalEventsTab,
  renderPortalProfileTab,
} from "./overview.tsx";
import { renderPortalTeamTab } from "./team.tsx";

export function renderEntityPortalPage(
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

  const navSections = buildPortalNavSections({
    portalEntity,
    policy,
    isPortalAdmin,
    activeTab,
    pendingJobsCount: pendingJobs.length,
    extraNavSections,
    buildHref,
  });

  let mainBody: RemixNode = null;
  let editorDialog: RemixNode = null;

  if (activeTab === "jobs") {
    const res = renderPortalJobsTab({
      portalEntity,
      policy,
      scopedEntities,
      portalJobs,
      jobStatusFilter,
      searchQuery,
      editId,
      isNew,
      basePath,
      actionPath,
      extraQueryParams,
      buildHref,
      formatAffLabel,
    });
    mainBody = res.mainBody;
    editorDialog = res.editorDialog ?? null;
  } else if (activeTab === "events") {
    const res = renderPortalEventsTab({
      portalEntity,
      portalEvents,
      editId,
      isNew,
      basePath,
      actionPath,
      buildHref,
    });
    mainBody = res.mainBody;
    editorDialog = res.editorDialog ?? null;
  } else if (activeTab === "affiliations") {
    mainBody = renderPortalAffiliationsTab({
      portalEntity,
      policy,
      snapshot,
      portalAffiliations,
      basePath,
      actionPath,
    });
  } else if (activeTab === "members") {
    const res = renderPortalMembersTab({
      portalEntity,
      snapshot,
      memberIds,
      memberFilter,
      searchQuery,
      editId,
      basePath,
      actionPath,
      extraQueryParams,
      buildHref,
    });
    mainBody = res.mainBody;
    editorDialog = res.editorDialog ?? null;
  } else if (activeTab === "profile") {
    mainBody = renderPortalProfileTab({
      portalEntity,
      basePath,
      actionPath,
    });
  } else if (activeTab === "team") {
    mainBody = renderPortalTeamTab({
      portalEntity,
      capabilities,
      teamRows,
      memberDirectory,
      basePath,
      actionPath,
    });
  } else if (activeTab === "audit") {
    mainBody = renderPortalAuditTab({
      snapshot,
      memberDirectory,
      searchQuery,
      channelFilter: props.statusFilter,
      basePath,
      extraQueryParams,
      buildHref,
    });
  }

  return (
    <ManageDocument title={`${portalEntity.entity_name} | Silicon Harbour`}>
      <StudioShell
        topLeft={
          <>
            <DomainSwitcher
              currentId="hub:siliconharbour"
              requestUrl={props.requestUrl}
              enabled={capabilities.isSuperadmin || Boolean(props.viewAs)}
              homeHref={buildHref({ tab: "jobs" })}
              icon={
                <img
                  src="/siliconharbour.svg"
                  alt=""
                  style="height:1.2rem;width:auto;display:block"
                />
              }
            />
            <span mix={studioTopSlashStyles}>/</span>
            <span mix={studioTopCrumbStyles}>{portalEntity.entity_name}</span>
          </>
        }
        topRight={
          topRightSlot ?? (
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
          )
        }
        sidebar={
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
        }
        main={
          <StudioMainPane dialog={editorDialog}>
            {notice && <Notice tone="success">{notice}</Notice>}
            {error && <Notice tone="danger">{error}</Notice>}
            {mainBody}
          </StudioMainPane>
        }
      />
    </ManageDocument>
  );
}
