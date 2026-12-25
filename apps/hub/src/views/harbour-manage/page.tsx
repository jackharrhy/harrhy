import { renderAnalyticsBody } from "@harrhy/ui/analytics";
import { Notice } from "@harrhy/ui/native";
import type { RemixNode } from "remix/component";
import { renderAccessTab } from "./access.tsx";
import { renderAuditTab } from "./audit.tsx";
import { renderEntitiesTab } from "./entities.tsx";
import { renderEventsTab } from "./events.tsx";
import {
  formatAccountLabel,
  getAllowedManageTabs,
  humanizeIdentifier,
  type HarbourManagePageProps,
} from "./helpers.ts";
import { renderImportsTab } from "./imports.tsx";
import { renderJobsTab } from "./jobs.tsx";
import { renderMediaTab } from "./media.tsx";
import { renderNewsTab } from "./news.tsx";
import { renderOverviewTab } from "./overview.tsx";
import { renderEntityPortalPage } from "./portal.tsx";
import {
  buildManageNavSections,
  HarbourPageHeader,
  renderManageStudioFrame,
} from "./shell.tsx";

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

  const navSections = buildManageNavSections({
    activeTab,
    allowedSet,
    pendingJobsCount: pendingJobs.length,
    activeAccessEntities,
    extraNavSections,
    buildHref,
  });

  let mainBody: RemixNode;
  let editorDialog: RemixNode = null;

  if (activeTab === "overview") {
    mainBody = renderOverviewTab({
      snapshot,
      pendingJobs,
      publishedJobs,
      activeAccessEntities,
      allowedSet,
      analytics,
      actionPath,
      buildHref,
      formatAffLabel,
    });
  } else if (activeTab === "jobs") {
    const res = renderJobsTab({
      snapshot,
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
  } else if (activeTab === "entities") {
    const res = renderEntitiesTab({
      snapshot,
      isAnyAdmin,
      entityKindFilter,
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
    const res = renderEventsTab({
      snapshot,
      searchQuery,
      editId,
      isNew,
      basePath,
      actionPath,
      extraQueryParams,
      buildHref,
    });
    mainBody = res.mainBody;
    editorDialog = res.editorDialog ?? null;
  } else if (activeTab === "news") {
    const res = renderNewsTab({
      snapshot,
      searchQuery,
      editId,
      isNew,
      basePath,
      actionPath,
      extraQueryParams,
      buildHref,
    });
    mainBody = res.mainBody;
    editorDialog = res.editorDialog ?? null;
  } else if (activeTab === "media") {
    const res = renderMediaTab({
      snapshot,
      mediaAssets,
      mediaFilter,
      searchQuery,
      editId,
      basePath,
      actionPath,
      extraQueryParams,
      buildHref,
    });
    mainBody = res.mainBody;
    editorDialog = res.editorDialog ?? null;
  } else if (activeTab === "imports") {
    const res = renderImportsTab({
      snapshot,
      editId,
      isNew,
      actionPath,
      buildHref,
    });
    mainBody = res.mainBody;
    editorDialog = res.editorDialog ?? null;
  } else if (activeTab === "access") {
    mainBody = renderAccessTab({
      snapshot,
      entityKindFilter,
      selectedEntityId,
      actionPath,
      portalHrefForEntity,
      memberDirectory,
      buildHref,
    });
  } else if (activeTab === "analytics") {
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
  } else {
    mainBody = renderAuditTab({
      snapshot,
      memberDirectory,
      searchQuery,
      channelFilter: props.statusFilter,
      basePath,
      extraQueryParams,
      buildHref,
    });
  }

  const displayUser =
    footerLabel ??
    actorHandle ??
    formatAccountLabel(actorDid, memberDirectory).primary;

  return renderManageStudioFrame({
    homeHref: buildHref({ tab: "overview" }),
    navSections,
    capabilities,
    displayUser,
    liveSiteHref,
    requestUrl: props.requestUrl,
    viewAs: props.viewAs,
    topRightSlot,
    notice,
    error,
    editorDialog,
    mainBody,
  });
}
