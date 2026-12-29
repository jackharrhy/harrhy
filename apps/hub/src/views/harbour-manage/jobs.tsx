import { Button, ButtonLink, Field, Input, Text } from "@harrhy/ui/native";
import { StudioEditorDialog } from "@harrhy/ui/studio";
import type { Handle } from "remix/component";
import {
  transitionHarbourJob,
  type HarbourJobState,
} from "../../orbs/harbour-job.machine.gen.ts";
import type {
  EnrichedHarbourJob,
  HarbourManageSnapshot,
} from "../../orbs/harbour/store/index.ts";
import { HarbourEntityPicker } from "../harbour/entity-picker.tsx";
import {
  formatShortDate,
  JOB_STATUSES,
  JOB_STATUS_LABELS,
  jobStatusBadgeTone,
  MODERATION_ACTIONS,
  paginateItems,
  resolveImageSrc,
  workplaceBadgeTone,
  type HarbourHrefBuilder,
} from "./helpers.ts";
import { HarbourRichEditor } from "../../client/harbour-manage/prose-editor.tsx";
import {
  HarbourBadge,
  HarbourPageHeader,
  HarbourPagination,
  RecordThumb,
} from "./shell.tsx";
import {
  dialogFooterStyles,
  emptyStateStyles,
  flatRowStyles,
  formGridStyles,
  formStackStyles,
  inlineFormStyles,
  listCardStyles,
  overflowMenuBtnStyles,
  overflowMenuItemStyles,
  overflowMenuPanelStyles,
  overflowMenuWrapStyles,
  rowActionsStyles,
} from "./styles.ts";

export function HarbourJobsOverflowMenu(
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
            download="siliconharbour-jobs.csv"
            data-rmx-reload=""
            mix={overflowMenuItemStyles}
          >
            <span>Export Job Postings</span>
            <span style="color:var(--hui-muted);font-size:0.72rem">CSV</span>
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

export function JobRow(
  handle: Handle<{
    job: EnrichedHarbourJob;
    actionPath: string;
    returnTo?: string;
    tab: "jobs" | "overview";
    statusFilter?: HarbourJobState;
    searchQuery?: string;
    page?: number;
    editHref?: string;
    showStatusBadge: boolean;
    formatAffLabel: (slug: string) => string;
  }>,
) {
  return () => {
    const {
      job,
      actionPath,
      returnTo,
      tab,
      statusFilter,
      searchQuery,
      page,
      editHref,
      showStatusBadge,
      formatAffLabel,
    } = handle.props;
    const status = job.job_status as HarbourJobState;
    const availableActions = MODERATION_ACTIONS.filter((a) =>
      Boolean(transitionHarbourJob(status, a.event)),
    );

    return (
      <div data-vt-row="1" mix={flatRowStyles}>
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
            <>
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
                {searchQuery && (
                  <input type="hidden" name="q" value={searchQuery} />
                )}
                {page && page > 1 && (
                  <input type="hidden" name="page" value={String(page)} />
                )}
                <input type="hidden" name="job_id" value={job.job_id} />
                <input type="hidden" name="event" value={action.event} />
                <Button type="submit" variant={action.variant}>
                  {action.label}
                </Button>
              </form>
              {action.event === "approve" &&
                !job.tags.includes("non-technical") && (
                  <form
                    key="approve-non-tech"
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
                    {searchQuery && (
                      <input type="hidden" name="q" value={searchQuery} />
                    )}
                    {page && page > 1 && (
                      <input type="hidden" name="page" value={String(page)} />
                    )}
                    <input type="hidden" name="job_id" value={job.job_id} />
                    <input type="hidden" name="event" value="approve" />
                    <input type="hidden" name="add_tag" value="non-technical" />
                    <Button type="submit" variant="secondary">
                      Approve (Non-Tech)
                    </Button>
                  </form>
                )}
            </>
          ))}
          {editHref && (
            <ButtonLink href={editHref} data-vt-hero="1" variant="quiet">
              Edit
            </ButtonLink>
          )}
        </div>
      </div>
    );
  };
}

export function JobEditorDialog(
  handle: Handle<{
    snapshot: HarbourManageSnapshot;
    jobStatusFilter: HarbourJobState;
    searchQuery?: string;
    editId?: string;
    isNew?: boolean;
    actionPath: string;
    buildHref: HarbourHrefBuilder;
  }>,
) {
  return () => {
    const {
      snapshot,
      jobStatusFilter,
      searchQuery,
      editId,
      isNew,
      actionPath,
      buildHref,
    } = handle.props;

    const editingJob = editId
      ? snapshot.jobs.find((j) => j.job_id === editId)
      : undefined;
    if ((!editingJob && !isNew) || snapshot.entities.length === 0) return null;

    const closeJobsHref = buildHref({
      tab: "jobs",
      status: jobStatusFilter,
      q: searchQuery,
    });

    return (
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
            <Field id="job-entity" label="Company">
              <HarbourEntityPicker
                id="job-entity"
                name="entity_id"
                entities={snapshot.entities}
                selectedId={editingJob?.entity_id}
                required
                showKind
                searchPlaceholder="Search directory..."
                ariaLabel="Company"
                resolveLogoSrc={resolveImageSrc}
              />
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
  };
}

export function JobsTab(
  handle: Handle<{
    snapshot: HarbourManageSnapshot;
    jobStatusFilter: HarbourJobState;
    searchQuery?: string;
    page?: number;
    basePath: string;
    actionPath: string;
    extraQueryParams?: Record<string, string>;
    buildHref: HarbourHrefBuilder;
    formatAffLabel: (slug: string) => string;
  }>,
) {
  return () => {
    const {
      snapshot,
      jobStatusFilter,
      searchQuery,
      page = 1,
      basePath,
      actionPath,
      extraQueryParams,
      buildHref,
      formatAffLabel,
    } = handle.props;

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
    const paged = paginateItems(filteredJobs, page, 50);

    return (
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
            paged.items.map((job) => (
              <JobRow
                key={job.job_id}
                job={job}
                actionPath={actionPath}
                tab="jobs"
                statusFilter={jobStatusFilter}
                searchQuery={searchQuery}
                page={paged.page}
                editHref={buildHref({
                  tab: "jobs",
                  status: jobStatusFilter,
                  q: searchQuery,
                  page: paged.page > 1 ? String(paged.page) : undefined,
                  edit: job.job_id,
                })}
                showStatusBadge={true}
                formatAffLabel={formatAffLabel}
              />
            ))
          )}
        </div>

        <HarbourPagination
          page={paged.page}
          totalPages={paged.totalPages}
          totalItems={paged.totalItems}
          startIndex={paged.startIndex}
          endIndex={paged.endIndex}
          hrefForPage={(p) =>
            buildHref({
              tab: "jobs",
              status: jobStatusFilter,
              q: searchQuery,
              page: String(p),
            })
          }
        />
      </>
    );
  };
}
