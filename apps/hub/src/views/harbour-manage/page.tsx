import { AnalyticsBody } from "@harrhy/ui/analytics";
import { Notice } from "@harrhy/ui/native";
import type { Handle, RemixNode } from "remix/component";
import { AccessTab } from "./access.tsx";
import { AuditTab } from "./audit.tsx";
import { EntitiesTab, EntityEditorDialog } from "./entities.tsx";
import { EventEditorDialog, EventsTab } from "./events.tsx";
import {
  formatAccountLabel,
  getAllowedManageTabs,
  humanizeIdentifier,
  type HarbourManagePageProps,
} from "./helpers.ts";
import { ImportSourceEditorDialog, ImportsTab } from "./imports.tsx";
import { JobEditorDialog, JobsTab } from "./jobs.tsx";
import { MediaEditorDialog, MediaTab } from "./media.tsx";
import { NewsEditorDialog, NewsTab } from "./news.tsx";
import { OverviewTab } from "./overview.tsx";
import { EntityPortalPage } from "./portal/index.tsx";
import {
  buildManageNavSections,
  HarbourPageHeader,
  ManageStudioFrame,
} from "./shell.tsx";

export function HarbourManagePage(handle: Handle<HarbourManagePageProps>) {
  return () => {
    const props = handle.props;
    if (props.portalEntity) {
      return <EntityPortalPage {...props} portalEntity={props.portalEntity} />;
    }

    const {
      actorDid,
      actorHandle,
      activeTab,
      jobStatusFilter = "pending",
      mediaFilter = "all",
      entityKindFilter,
      searchQuery,
      page = 1,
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
        "page",
        "edit",
        "new",
        "entity",
      ]) {
        const val = overrides[key];
        if (val && !(key === "page" && val === "1")) sp.set(key, val);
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
      mainBody = (
        <OverviewTab
          snapshot={snapshot}
          pendingJobs={pendingJobs}
          publishedJobs={publishedJobs}
          activeAccessEntities={activeAccessEntities}
          allowedSet={allowedSet}
          analytics={analytics}
          actionPath={actionPath}
          buildHref={buildHref}
          formatAffLabel={formatAffLabel}
        />
      );
    } else if (activeTab === "jobs") {
      mainBody = (
        <JobsTab
          snapshot={snapshot}
          jobStatusFilter={jobStatusFilter}
          searchQuery={searchQuery}
          page={page}
          basePath={basePath}
          actionPath={actionPath}
          extraQueryParams={extraQueryParams}
          buildHref={buildHref}
          formatAffLabel={formatAffLabel}
        />
      );
      editorDialog = (
        <JobEditorDialog
          snapshot={snapshot}
          jobStatusFilter={jobStatusFilter}
          searchQuery={searchQuery}
          editId={editId}
          isNew={isNew}
          actionPath={actionPath}
          buildHref={buildHref}
        />
      );
    } else if (activeTab === "entities") {
      mainBody = (
        <EntitiesTab
          snapshot={snapshot}
          isAnyAdmin={isAnyAdmin}
          entityKindFilter={entityKindFilter}
          searchQuery={searchQuery}
          page={page}
          basePath={basePath}
          extraQueryParams={extraQueryParams}
          buildHref={buildHref}
          formatAffLabel={formatAffLabel}
        />
      );
      editorDialog = (
        <EntityEditorDialog
          snapshot={snapshot}
          isAnyAdmin={isAnyAdmin}
          entityKindFilter={entityKindFilter}
          searchQuery={searchQuery}
          editId={editId}
          isNew={isNew}
          actionPath={actionPath}
          buildHref={buildHref}
        />
      );
    } else if (activeTab === "events") {
      mainBody = (
        <EventsTab
          snapshot={snapshot}
          searchQuery={searchQuery}
          page={page}
          basePath={basePath}
          extraQueryParams={extraQueryParams}
          buildHref={buildHref}
        />
      );
      editorDialog = (
        <EventEditorDialog
          snapshot={snapshot}
          searchQuery={searchQuery}
          editId={editId}
          isNew={isNew}
          actionPath={actionPath}
          buildHref={buildHref}
        />
      );
    } else if (activeTab === "news") {
      mainBody = (
        <NewsTab
          snapshot={snapshot}
          searchQuery={searchQuery}
          page={page}
          basePath={basePath}
          extraQueryParams={extraQueryParams}
          buildHref={buildHref}
        />
      );
      editorDialog = (
        <NewsEditorDialog
          snapshot={snapshot}
          searchQuery={searchQuery}
          editId={editId}
          isNew={isNew}
          actionPath={actionPath}
          buildHref={buildHref}
        />
      );
    } else if (activeTab === "media") {
      mainBody = (
        <MediaTab
          snapshot={snapshot}
          mediaAssets={mediaAssets}
          mediaFilter={mediaFilter}
          searchQuery={searchQuery}
          page={page}
          basePath={basePath}
          actionPath={actionPath}
          extraQueryParams={extraQueryParams}
          buildHref={buildHref}
        />
      );
      editorDialog = (
        <MediaEditorDialog
          snapshot={snapshot}
          mediaAssets={mediaAssets}
          mediaFilter={mediaFilter}
          searchQuery={searchQuery}
          editId={editId}
          actionPath={actionPath}
          buildHref={buildHref}
        />
      );
    } else if (activeTab === "imports") {
      mainBody = <ImportsTab snapshot={snapshot} buildHref={buildHref} />;
      editorDialog = (
        <ImportSourceEditorDialog
          snapshot={snapshot}
          editId={editId}
          isNew={isNew}
          actionPath={actionPath}
          buildHref={buildHref}
        />
      );
    } else if (activeTab === "access") {
      mainBody = (
        <AccessTab
          snapshot={snapshot}
          entityKindFilter={entityKindFilter}
          selectedEntityId={selectedEntityId}
          actionPath={actionPath}
          portalHrefForEntity={portalHrefForEntity}
          memberDirectory={memberDirectory}
          buildHref={buildHref}
        />
      );
    } else if (activeTab === "analytics") {
      mainBody = (
        <>
          <HarbourPageHeader
            title="Site Analytics"
            description="Pageviews and top pages across Silicon Harbour."
          />
          {analytics ? (
            <AnalyticsBody data={analytics} />
          ) : (
            <Notice tone="neutral">
              Analytics data is currently unavailable. Check that Telemetry is
              running and connected.
            </Notice>
          )}
        </>
      );
    } else {
      mainBody = (
        <AuditTab
          snapshot={snapshot}
          memberDirectory={memberDirectory}
          searchQuery={searchQuery}
          page={page}
          channelFilter={props.statusFilter}
          basePath={basePath}
          extraQueryParams={extraQueryParams}
          buildHref={buildHref}
        />
      );
    }

    const displayUser =
      footerLabel ??
      actorHandle ??
      formatAccountLabel(actorDid, memberDirectory).primary;

    return (
      <ManageStudioFrame
        homeHref={buildHref({ tab: "overview" })}
        navSections={navSections}
        capabilities={capabilities}
        displayUser={displayUser}
        liveSiteHref={liveSiteHref}
        requestUrl={props.requestUrl}
        viewAs={props.viewAs}
        topRightSlot={topRightSlot}
        notice={notice}
        error={error}
        editorDialog={editorDialog}
      >
        {mainBody}
      </ManageStudioFrame>
    );
  };
}
