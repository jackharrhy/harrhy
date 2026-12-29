import type { HarbourEntityAccessPolicy } from "@harrhy/spec/rebac";
import { Button, ButtonLink, Field, Input, Text } from "@harrhy/ui/native";
import { StudioEditorDialog } from "@harrhy/ui/studio";
import type { Handle } from "remix/component";
import type { HarbourJobState } from "../../../orbs/harbour-job.machine.gen.ts";
import type {
  EnrichedHarbourEntity,
  EnrichedHarbourJob,
} from "../../../orbs/harbour/store/index.ts";
import { HarbourEntityPicker } from "../../harbour/entity-picker.tsx";
import {
  JOB_STATUSES,
  JOB_STATUS_LABELS,
  paginateItems,
  resolveImageSrc,
  type HarbourHrefBuilder,
} from "../helpers.ts";
import { HarbourJobsOverflowMenu, JobRow } from "../jobs.tsx";
import { HarbourRichEditor } from "../../../client/harbour-manage/prose-editor.tsx";
import {
  HarbourPageHeader,
  HarbourPagination,
  RecordThumb,
} from "../shell.tsx";
import {
  dialogFooterStyles,
  emptyStateStyles,
  formGridStyles,
  formStackStyles,
  listCardStyles,
} from "../styles.ts";

export function PortalJobEditorDialog(
  handle: Handle<{
    portalEntity: EnrichedHarbourEntity;
    scopedEntities: readonly EnrichedHarbourEntity[];
    portalJobs: readonly EnrichedHarbourJob[];
    jobStatusFilter: HarbourJobState;
    searchQuery?: string;
    editId?: string;
    isNew?: boolean;
    basePath: string;
    actionPath: string;
    buildHref: HarbourHrefBuilder;
  }>,
) {
  return () => {
    const {
      portalEntity,
      scopedEntities,
      portalJobs,
      jobStatusFilter,
      searchQuery,
      editId,
      isNew,
      basePath,
      actionPath,
      buildHref,
    } = handle.props;

    const editingJob = editId
      ? portalJobs.find((j) => j.job_id === editId)
      : undefined;
    if ((!editingJob && !isNew) || scopedEntities.length === 0) return null;

    const closeJobsHref = buildHref({
      tab: "jobs",
      status: jobStatusFilter,
      q: searchQuery,
    });

    return (
      <StudioEditorDialog
        title={editingJob ? `Edit ${editingJob.job_title}` : "Post a Job"}
        subtitle={
          editingJob ? editingJob.entity_name : portalEntity.entity_name
        }
        heroSlot={
          <RecordThumb
            hero
            src={
              editingJob?.entity_logo_r2_key ?? portalEntity.entity_logo_r2_key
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
  };
}

export function PortalJobsTab(
  handle: Handle<{
    portalEntity: EnrichedHarbourEntity;
    policy: HarbourEntityAccessPolicy;
    scopedEntities: readonly EnrichedHarbourEntity[];
    portalJobs: readonly EnrichedHarbourJob[];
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
      portalEntity,
      policy,
      scopedEntities,
      portalJobs,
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
    const paged = paginateItems(filteredJobs, page, 50);

    return (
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
            paged.items.map((job) => (
              <JobRow
                key={job.job_id}
                job={job}
                actionPath={actionPath}
                returnTo={basePath}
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
