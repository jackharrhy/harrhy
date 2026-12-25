import { getHarbourEntityAccessPolicy } from "@harrhy/orbit/rebac";
import {
  Button,
  ButtonLink,
  Field,
  Input,
  Notice,
  Text,
} from "@harrhy/ui/native";
import {
  renderStudioShell,
  StudioEditorDialog,
  studioFooterLinkStyles,
  StudioMainPane,
  studioSidebarFooterRowStyles,
  StudioSidebarNav,
  studioTopCrumbStyles,
  studioTopSlashStyles,
  type StudioNavSection,
} from "@harrhy/ui/studio";
import type { RemixNode } from "remix/component";
import type { EnrichedHarbourEntity } from "../../orbs/harbour-store.ts";
import { HarbourEntityPicker } from "../harbour-entity-picker.tsx";
import { HarbourImageField } from "../harbour-media-cropper.tsx";
import { renderAuditActivitySection } from "./audit.tsx";
import {
  formatAccountLabel,
  formatDateTime,
  formatEntityKind,
  getAllowedPortalTabs,
  humanizeIdentifier,
  JOB_STATUSES,
  JOB_STATUS_LABELS,
  resolveActivePortalTab,
  resolveImageSrc,
  toDatetimeLocalValue,
  truncateText,
  type HarbourManagePageProps,
} from "./helpers.ts";
import { HarbourJobsOverflowMenu, renderJobRow } from "./jobs.tsx";
import {
  HarbourBadge,
  HarbourPageHeader,
  HarbourRichEditor,
  ManageDocument,
  RecordThumb,
  renderViewAsSwitcher,
} from "./shell.tsx";
import {
  brandLinkStyles,
  dialogFooterStyles,
  emptyStateStyles,
  fadedFlatRowStyles,
  flatRowStyles,
  formCardStyles,
  formGridStyles,
  formStackStyles,
  harbourTableStyles,
  inlineFormStyles,
  inlineOneFieldBarStyles,
  inlineTwoFieldBarStyles,
  listCardStyles,
  rowActionsStyles,
  sectionHeadingStyles,
  SELECT_STYLE,
  tableCardStyles,
  topRightBarStyles,
} from "./styles.ts";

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
                <HarbourEntityPicker
                  id="pjob-entity"
                  name="entity_id"
                  entities={scopedEntities}
                  selectedId={editingJob?.entity_id}
                  required
                  searchPlaceholder="Search companies..."
                  ariaLabel="Company"
                  resolveLogoSrc={resolveImageSrc}
                />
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
                  <HarbourEntityPicker
                    id="paff-target"
                    name={
                      policy.kind === "person"
                        ? "related_entity_id"
                        : "entity_id"
                    }
                    entities={linkableTargets}
                    required
                    showKind
                    searchPlaceholder={
                      policy.kind === "person"
                        ? "Search companies, groups, or schools..."
                        : "Search people..."
                    }
                    ariaLabel={
                      policy.kind === "person"
                        ? "Company, Group, or School"
                        : "Person"
                    }
                    resolveLogoSrc={resolveImageSrc}
                  />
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
