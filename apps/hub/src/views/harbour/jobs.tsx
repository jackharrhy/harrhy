import { Button, Input } from "@harrhy/ui/native";
import type { Handle } from "remix/component";
import type {
  EnrichedHarbourEntity,
  EnrichedHarbourJob,
} from "../../orbs/harbour/store/index.ts";
import {
  searchableSelectIconStyles,
  searchableSelectListStyles,
  searchableSelectMonogramStyles,
  searchableSelectOptionStyles,
  searchableSelectPanelStyles,
  searchableSelectSearchInputStyles,
  searchableSelectSearchWrapStyles,
  searchableSelectStyles,
  searchableSelectTriggerStyles,
} from "@harrhy/ui/combobox";
import {
  buildQueryUrl,
  entityDetailHref,
  formatShortDate,
  normalizeExternalHref,
  resolveImageSrc,
} from "./helpers.ts";
import {
  HarbourRichText,
  HarbourShell,
  OrgLogo,
  WorkplaceBadge,
} from "./shell.tsx";
import {
  cardStrongStyles,
  chipActiveStyles,
  chipLinkStyles,
  companyHeaderStyles,
  dividerRowStyles,
  footerLinkStyles,
  jobRowLinkStyles,
  jobsCompanyPickerStyles,
  pageTitleStyles,
  searchBarStyles,
  tagPillStyles,
  truncateLineStyles,
} from "./styles.ts";

export interface HarbourJobsPageProps {
  jobs: readonly EnrichedHarbourJob[];
  entities: readonly EnrichedHarbourEntity[];
  companiesWithJobs?: readonly EnrichedHarbourEntity[];
  filters: {
    q?: string;
    affiliation?: string;
    entity?: string;
    companySlugs?: readonly string[];
    tag?: string;
    sort?: "grouped" | "newest";
    workplace?: string;
    showNonTechnical?: boolean;
    selectedWorkplaces?: readonly string[];
  };
}

const ALL_WORKPLACE_KEYS = ["remote", "hybrid", "onsite", "unknown"] as const;
const WORKPLACE_FILTERS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "remote", label: "Remote" },
  { value: "hybrid", label: "Hybrid" },
  { value: "onsite", label: "Onsite" },
  { value: "unknown", label: "Unspecified" },
];

export function HarbourJobsPage(handle: Handle<HarbourJobsPageProps>) {
  return () => {
    const props = handle.props;
    const entityById = new Map(props.entities.map((e) => [e.entity_id, e]));
    const grouped = new Map<
      string,
      {
        entitySlug: string;
        entityKind: string;
        entityName: string;
        entityLogo: string | null;
        entityWebsite: string | null;
        jobs: EnrichedHarbourJob[];
      }
    >();

    for (const job of props.jobs) {
      const entity = entityById.get(job.entity_id);
      const key = job.entity_id;
      let bucket = grouped.get(key);
      if (!bucket) {
        bucket = {
          entitySlug: job.entity_slug || entity?.entity_slug || "",
          entityKind: entity?.entity_kind || "company",
          entityName: job.entity_name || entity?.entity_name || "Employer",
          entityLogo:
            job.entity_logo_r2_key ?? entity?.entity_logo_r2_key ?? null,
          entityWebsite: entity?.entity_website ?? null,
          jobs: [],
        };
        grouped.set(key, bucket);
      }
      bucket.jobs.push(job);
    }

    const companyGroups = Array.from(grouped.values()).toSorted((a, b) =>
      a.entityName.localeCompare(b.entityName),
    );
    const sortMode = props.filters.sort === "newest" ? "newest" : "grouped";
    const showNonTechnical = Boolean(props.filters.showNonTechnical);
    const selectedCompanySlugs = props.filters.companySlugs?.length
      ? [...props.filters.companySlugs]
      : props.filters.entity
        ? [props.filters.entity]
        : [];
    const selectedCompanySet = new Set(selectedCompanySlugs);
    const selectedWorkplaces = props.filters.selectedWorkplaces?.length
      ? [...props.filters.selectedWorkplaces]
      : [...ALL_WORKPLACE_KEYS];
    const selectedWorkplaceSet = new Set(selectedWorkplaces);
    const workplaceParam =
      selectedWorkplaces.length === ALL_WORKPLACE_KEYS.length
        ? undefined
        : selectedWorkplaces.join("|");
    const sortedNewestJobs =
      sortMode === "newest"
        ? [...props.jobs].toSorted(
            (a, b) => (b.posted_at ?? 0) - (a.posted_at ?? 0),
          )
        : [];
    const companyOptions =
      props.companiesWithJobs ??
      companyGroups.map((g) => ({
        entity_slug: g.entitySlug,
        entity_name: g.entityName,
        entity_logo_r2_key: g.entityLogo,
      }));
    const selectedCompanies = selectedCompanySlugs
      .map((slug) => companyOptions.find((c) => c.entity_slug === slug))
      .filter((c): c is (typeof companyOptions)[number] => Boolean(c));

    const rssHref = buildQueryUrl("/rss/jobs.xml", {
      affiliation: props.filters.affiliation,
      entity: selectedCompanySlugs[0],
      tag: props.filters.tag,
    });

    const jobFilterUrl = (overrides: Record<string, string | undefined>) =>
      buildQueryUrl("/jobs", {
        q: props.filters.q,
        company:
          selectedCompanySlugs.length > 0
            ? selectedCompanySlugs.join("|")
            : undefined,
        affiliation: props.filters.affiliation,
        tag: props.filters.tag,
        sort: sortMode === "newest" ? "newest" : undefined,
        technical: showNonTechnical ? "false" : undefined,
        workplace: workplaceParam,
        ...overrides,
      });

    const toggleCompanyHref = (slug: string) => {
      const next = selectedCompanySet.has(slug)
        ? selectedCompanySlugs.filter((s) => s !== slug)
        : [...selectedCompanySlugs, slug];
      return jobFilterUrl({
        company: next.length > 0 ? next.join("|") : undefined,
      });
    };

    const toggleWorkplaceHref = (wp: string) => {
      const isOn = selectedWorkplaceSet.has(wp);
      if (isOn && selectedWorkplaces.length <= 1) {
        return jobFilterUrl({ workplace: undefined });
      }
      const next = isOn
        ? selectedWorkplaces.filter((w) => w !== wp)
        : [...selectedWorkplaces, wp];
      return jobFilterUrl({
        workplace:
          next.length === ALL_WORKPLACE_KEYS.length
            ? undefined
            : next.join("|"),
      });
    };

    const hasActiveFilter = Boolean(
      props.filters.q ||
      props.filters.affiliation ||
      props.filters.tag ||
      selectedCompanySlugs.length > 0 ||
      workplaceParam ||
      showNonTechnical,
    );

    return (
      <HarbourShell
        title="Tech Jobs in St. John's, NL | Silicon Harbour"
        active="jobs"
      >
        <div style="display:flex;flex-direction:column;gap:1.75rem">
          <div style="display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:1rem">
            <div>
              <h1 mix={[pageTitleStyles]}>Jobs</h1>
              <p style="margin:0.35rem 0 0;color:var(--hui-muted);font-size:0.95rem">
                Tech job opportunities in the community ({props.jobs.length}{" "}
                open position{props.jobs.length === 1 ? "" : "s"} across{" "}
                {companyGroups.length} compan
                {companyGroups.length === 1 ? "y" : "ies"})
              </p>
            </div>
            <div style="display:flex;align-items:center;gap:1rem">
              <a
                href="/jobs/submit"
                mix={[chipLinkStyles, chipActiveStyles]}
                style="font-size:0.875rem;padding:0.4rem 0.85rem"
              >
                Post a Job
              </a>
              <a
                href={rssHref}
                mix={[footerLinkStyles]}
                style="font-size:0.875rem"
              >
                RSS feed
              </a>
            </div>
          </div>

          {/* Filters: Search, Company multi-select with logos, Sort, Technical toggle, Workplace multi-select */}
          <div style="display:flex;flex-direction:column;gap:0.75rem">
            <form method="get" action="/jobs" mix={[searchBarStyles]}>
              {props.filters.affiliation ? (
                <input
                  type="hidden"
                  name="affiliation"
                  value={props.filters.affiliation}
                />
              ) : null}
              {props.filters.tag ? (
                <input type="hidden" name="tag" value={props.filters.tag} />
              ) : null}
              {selectedCompanySlugs.length > 0 ? (
                <input
                  type="hidden"
                  name="company"
                  value={selectedCompanySlugs.join("|")}
                />
              ) : null}
              {showNonTechnical ? (
                <input type="hidden" name="technical" value="false" />
              ) : null}
              {workplaceParam ? (
                <input type="hidden" name="workplace" value={workplaceParam} />
              ) : null}
              <Input
                name="q"
                value={props.filters.q ?? ""}
                placeholder="Search jobs..."
                style="flex:1 1 16rem"
              />
              <details
                data-hui-combobox=""
                mix={[searchableSelectStyles, jobsCompanyPickerStyles]}
              >
                <summary
                  aria-label="Filter by company"
                  mix={[searchableSelectTriggerStyles]}
                >
                  <span style="display:inline-flex;align-items:center;gap:0.4rem;min-width:0;flex:1;overflow:hidden">
                    {selectedCompanies.length === 1 ? (
                      (() => {
                        const c = selectedCompanies[0]!;
                        const logo = resolveImageSrc(c.entity_logo_r2_key);
                        return (
                          <>
                            {logo ? (
                              <img
                                src={logo}
                                alt=""
                                mix={[searchableSelectIconStyles]}
                              />
                            ) : (
                              <span mix={[searchableSelectMonogramStyles]}>
                                {c.entity_name.charAt(0).toUpperCase()}
                              </span>
                            )}
                            <span mix={[truncateLineStyles]}>
                              {c.entity_name}
                            </span>
                          </>
                        );
                      })()
                    ) : selectedCompanies.length > 1 ? (
                      <>
                        <span style="display:inline-flex;gap:0.2rem;flex-shrink:0">
                          {selectedCompanies.slice(0, 3).map((c) => {
                            const logo = resolveImageSrc(c.entity_logo_r2_key);
                            return logo ? (
                              <img
                                key={c.entity_slug}
                                src={logo}
                                alt=""
                                mix={[searchableSelectIconStyles]}
                              />
                            ) : (
                              <span
                                key={c.entity_slug}
                                mix={[searchableSelectMonogramStyles]}
                              >
                                {c.entity_name.charAt(0).toUpperCase()}
                              </span>
                            );
                          })}
                        </span>
                        <span mix={[truncateLineStyles]}>
                          {selectedCompanies.length} companies
                        </span>
                      </>
                    ) : (
                      <span style="color:var(--hui-muted)">All companies</span>
                    )}
                  </span>
                  <span
                    aria-hidden="true"
                    style="flex-shrink:0;font-size:0.7rem;color:var(--hui-muted)"
                  >
                    ▾
                  </span>
                </summary>
                <div mix={[searchableSelectPanelStyles]}>
                  <div mix={[searchableSelectSearchWrapStyles]}>
                    <input
                      type="search"
                      placeholder="Filter companies..."
                      aria-label="Filter companies"
                      data-hui-combobox-search=""
                      mix={[searchableSelectSearchInputStyles]}
                    />
                  </div>
                  <div role="listbox" mix={[searchableSelectListStyles]}>
                    <a
                      href={jobFilterUrl({ company: undefined })}
                      rel="nofollow"
                      role="option"
                      aria-selected={
                        selectedCompanySlugs.length === 0 ? "true" : "false"
                      }
                      data-active={
                        selectedCompanySlugs.length === 0 ? "1" : "0"
                      }
                      data-hui-combobox-option=""
                      data-value=""
                      data-label="All companies"
                      mix={[searchableSelectOptionStyles]}
                    >
                      <span style="flex:1;min-width:0">All companies</span>
                      {selectedCompanySlugs.length === 0 ? (
                        <span
                          aria-hidden="true"
                          style="color:var(--hui-accent);font-size:0.8rem"
                        >
                          ✓
                        </span>
                      ) : null}
                    </a>
                    {companyOptions.map((c) => {
                      const isSelected = selectedCompanySet.has(c.entity_slug);
                      const logoSrc = resolveImageSrc(c.entity_logo_r2_key);
                      return (
                        <a
                          key={c.entity_slug}
                          href={toggleCompanyHref(c.entity_slug)}
                          rel="nofollow"
                          role="option"
                          aria-selected={isSelected ? "true" : "false"}
                          data-active={isSelected ? "1" : "0"}
                          data-hui-combobox-option=""
                          data-value={c.entity_slug}
                          data-label={c.entity_name}
                          mix={[searchableSelectOptionStyles]}
                        >
                          {logoSrc ? (
                            <img
                              src={logoSrc}
                              alt=""
                              loading="lazy"
                              mix={[searchableSelectIconStyles]}
                            />
                          ) : (
                            <span mix={[searchableSelectMonogramStyles]}>
                              {c.entity_name.charAt(0).toUpperCase()}
                            </span>
                          )}
                          <span
                            mix={[truncateLineStyles]}
                            style="flex:1;min-width:0"
                          >
                            {c.entity_name}
                          </span>
                          {isSelected ? (
                            <span
                              aria-hidden="true"
                              style="color:var(--hui-accent);font-size:0.8rem"
                            >
                              ✓
                            </span>
                          ) : null}
                        </a>
                      );
                    })}
                    <div
                      data-hui-combobox-empty=""
                      hidden
                      style="padding:0.55rem 0.65rem;font-size:0.8125rem;color:var(--hui-muted)"
                    >
                      No matching companies.
                    </div>
                  </div>
                </div>
              </details>
              <select
                name="sort"
                aria-label="Sort jobs"
                data-hui-autosubmit=""
                data-harbour-autosubmit=""
                style="height:var(--hui-control-height);padding:0 0.75rem;font-size:0.875rem;border:1px solid var(--hui-control-border);background:var(--hui-surface);color:var(--hui-ink);min-width:11rem"
              >
                <option value="" selected={sortMode === "grouped"}>
                  Grouped by company
                </option>
                <option value="newest" selected={sortMode === "newest"}>
                  Newest first
                </option>
              </select>
              <Button type="submit" variant="primary">
                Filter
              </Button>
              {hasActiveFilter ? (
                <a href="/jobs" rel="nofollow" mix={[chipLinkStyles]}>
                  Clear
                </a>
              ) : null}
            </form>

            <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:0.75rem">
              <a
                href={jobFilterUrl({
                  technical: showNonTechnical ? undefined : "false",
                })}
                rel="nofollow"
                style="display:inline-flex;align-items:center;gap:0.5rem;font-size:0.875rem;color:var(--hui-ink);text-decoration:none;cursor:pointer;user-select:none"
              >
                <span
                  aria-hidden="true"
                  style={`width:1rem;height:1rem;display:inline-flex;align-items:center;justify-content:center;border:1px solid ${showNonTechnical ? "var(--hui-accent)" : "var(--hui-control-border)"};background:${showNonTechnical ? "var(--hui-accent)" : "var(--hui-surface)"};color:${showNonTechnical ? "var(--hui-on-accent)" : "transparent"};font-size:0.7rem;line-height:1`}
                >
                  ✓
                </span>
                <span>Show non-technical roles</span>
              </a>

              <div style="display:flex;flex-wrap:wrap;align-items:center;gap:0.4rem">
                <span style="font-size:0.8125rem;color:var(--hui-muted)">
                  Workplace:
                </span>
                {WORKPLACE_FILTERS.map((wf) => {
                  const isSelected = selectedWorkplaceSet.has(wf.value);
                  return (
                    <a
                      key={wf.value}
                      href={toggleWorkplaceHref(wf.value)}
                      rel="nofollow"
                      mix={[
                        chipLinkStyles,
                        isSelected ? chipActiveStyles : undefined,
                      ]}
                    >
                      {wf.label}
                    </a>
                  );
                })}
              </div>
            </div>

            {hasActiveFilter || sortMode === "newest" ? (
              <p style="margin:0;font-size:0.875rem;color:var(--hui-muted)">
                {props.jobs.length} result
                {props.jobs.length === 1 ? "" : "s"}
                {props.filters.q ? ` for "${props.filters.q}"` : ""}
              </p>
            ) : null}
          </div>

          {/* Company-grouped or newest-first Job Cards */}
          {sortMode === "newest" && sortedNewestJobs.length > 0 ? (
            <div mix={[cardStrongStyles]}>
              {sortedNewestJobs.map((job, idx) => {
                const entity = entityById.get(job.entity_id);
                const companyName =
                  job.entity_name || entity?.entity_name || "Employer";
                const logoSrc = resolveImageSrc(
                  job.entity_logo_r2_key ?? entity?.entity_logo_r2_key ?? null,
                );
                const jobHref = normalizeExternalHref(job.job_url);
                return (
                  <a
                    key={job.job_id}
                    href={jobHref || `/jobs/${encodeURIComponent(job.job_id)}`}
                    target={jobHref ? "_blank" : undefined}
                    rel={jobHref ? "noopener noreferrer" : undefined}
                    mix={[
                      jobRowLinkStyles,
                      idx > 0 ? dividerRowStyles : undefined,
                    ]}
                  >
                    <div style="display:flex;flex-direction:column;gap:0.25rem;min-width:0">
                      <span style="display:inline-flex;align-items:center;gap:0.5rem;font-size:0.875rem;color:var(--hui-ink)">
                        {logoSrc ? (
                          <img
                            src={logoSrc}
                            alt=""
                            loading="lazy"
                            style="width:1.5rem;height:1.5rem;object-fit:contain;flex-shrink:0"
                          />
                        ) : null}
                        <span>{companyName}</span>
                      </span>
                      <h3 style="margin:0;font-weight:500;font-size:1rem">
                        {job.job_title}
                      </h3>
                      <div style="display:flex;flex-wrap:wrap;gap:0.75rem;font-size:0.875rem;color:var(--hui-muted)">
                        {job.job_location ? (
                          <span>{job.job_location}</span>
                        ) : null}
                        {job.department ? <span>{job.department}</span> : null}
                        <span>Posted {formatShortDate(job.posted_at)}</span>
                      </div>
                    </div>
                    <div style="display:flex;flex-wrap:wrap;gap:0.4rem">
                      {job.tags.includes("non-technical") ? (
                        <span mix={[tagPillStyles]}>Non-technical</span>
                      ) : null}
                      <WorkplaceBadge workplaceType={job.workplace_type} />
                      {job.tags
                        .filter((t) => t !== "non-technical")
                        .map((t) => (
                          <span key={t} mix={[tagPillStyles]}>
                            {t}
                          </span>
                        ))}
                    </div>
                  </a>
                );
              })}
            </div>
          ) : companyGroups.length > 0 ? (
            <div style="display:flex;flex-direction:column;gap:1.5rem">
              {companyGroups.map((group) => {
                const companyHref = group.entitySlug
                  ? entityDetailHref({
                      entity_kind: group.entityKind,
                      entity_slug: group.entitySlug,
                    })
                  : "/directory/companies";
                const websiteHref = normalizeExternalHref(group.entityWebsite);
                return (
                  <div
                    key={group.entitySlug || group.entityName}
                    mix={[cardStrongStyles]}
                  >
                    <div mix={[companyHeaderStyles]}>
                      <a
                        href={companyHref}
                        style="text-decoration:none;flex-shrink:0"
                      >
                        <OrgLogo
                          name={group.entityName}
                          logo={group.entityLogo}
                          bordered
                        />
                      </a>
                      <div style="flex:1;min-width:0">
                        <a
                          href={companyHref}
                          style="font-weight:600;font-size:1rem;color:var(--hui-ink);text-decoration:none"
                        >
                          {group.entityName}
                        </a>
                        <div style="font-size:0.875rem;color:var(--hui-muted)">
                          {group.jobs.length} open position
                          {group.jobs.length === 1 ? "" : "s"}
                        </div>
                      </div>
                      {websiteHref ? (
                        <a
                          href={websiteHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          mix={[footerLinkStyles]}
                          style="font-size:0.875rem"
                        >
                          Website
                        </a>
                      ) : null}
                    </div>

                    <div>
                      {group.jobs.map((job, idx) => {
                        const jobHref = normalizeExternalHref(job.job_url);
                        return (
                          <a
                            key={job.job_id}
                            href={
                              jobHref ||
                              `/jobs/${encodeURIComponent(job.job_id)}`
                            }
                            target={jobHref ? "_blank" : undefined}
                            rel={jobHref ? "noopener noreferrer" : undefined}
                            mix={[
                              jobRowLinkStyles,
                              idx > 0 ? dividerRowStyles : undefined,
                            ]}
                          >
                            <div style="display:flex;flex-direction:column;gap:0.2rem;min-width:0">
                              <h3 style="margin:0;font-weight:500;font-size:0.95rem">
                                {job.job_title}
                              </h3>
                              <div style="display:flex;flex-wrap:wrap;gap:0.75rem;font-size:0.875rem;color:var(--hui-muted)">
                                {job.job_location ? (
                                  <span>{job.job_location}</span>
                                ) : null}
                                {job.department ? (
                                  <span>{job.department}</span>
                                ) : null}
                                <span>
                                  Posted {formatShortDate(job.posted_at)}
                                </span>
                              </div>
                            </div>
                            <div style="display:flex;flex-wrap:wrap;gap:0.4rem">
                              {job.tags.includes("non-technical") ? (
                                <span mix={[tagPillStyles]}>Non-technical</span>
                              ) : null}
                              <WorkplaceBadge
                                workplaceType={job.workplace_type}
                              />
                              {job.tags
                                .filter((t) => t !== "non-technical")
                                .map((t) => (
                                  <span key={t} mix={[tagPillStyles]}>
                                    {t}
                                  </span>
                                ))}
                            </div>
                          </a>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p style="margin:0;color:var(--hui-muted)">
              No jobs match these filters.
            </p>
          )}
        </div>
      </HarbourShell>
    );
  };
}

export interface HarbourJobDetailPageProps {
  job: EnrichedHarbourJob;
  company?: EnrichedHarbourEntity | null;
}

export function HarbourJobDetailPage(
  handle: Handle<HarbourJobDetailPageProps>,
) {
  return () => {
    const { job, company } = handle.props;
    const companyName = job.entity_name || company?.entity_name || "Employer";
    const companySlug = job.entity_slug || company?.entity_slug || "";
    const companyHref = companySlug
      ? entityDetailHref({
          entity_kind: company?.entity_kind || "company",
          entity_slug: companySlug,
        })
      : "/directory/companies";
    const externalApplyHref = normalizeExternalHref(job.job_url);
    const rawApply = job.apply_instructions?.trim() ?? "";
    const isEmailApply = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawApply);

    return (
      <HarbourShell
        title={`${job.job_title} at ${companyName} | Silicon Harbour`}
        active="jobs"
      >
        <div style="display:flex;flex-direction:column;gap:1.5rem;max-width:46rem">
          <a
            href="/jobs"
            mix={[footerLinkStyles]}
            style="font-size:0.875rem;align-self:flex-start"
          >
            ← Back to Jobs
          </a>

          <div mix={[cardStrongStyles]} style="padding:1.5rem">
            <div style="display:flex;flex-wrap:wrap;align-items:center;gap:1rem;margin-bottom:1.25rem">
              <a href={companyHref} style="text-decoration:none;flex-shrink:0">
                <OrgLogo
                  name={companyName}
                  logo={
                    job.entity_logo_r2_key ??
                    company?.entity_logo_r2_key ??
                    null
                  }
                  bordered
                />
              </a>
              <div style="flex:1;min-width:0">
                <h1 style="margin:0;font-size:1.5rem;line-height:1.25;font-weight:700">
                  {job.job_title}
                </h1>
                <div style="margin-top:0.25rem;display:flex;flex-wrap:wrap;align-items:center;gap:0.6rem;font-size:0.9rem;color:var(--hui-muted)">
                  <a
                    href={companyHref}
                    style="color:var(--hui-accent);text-decoration:none;font-weight:500"
                  >
                    {companyName}
                  </a>
                  {job.job_location ? <span>- {job.job_location}</span> : null}
                  {job.department ? <span>- {job.department}</span> : null}
                  <span>- Posted {formatShortDate(job.posted_at)}</span>
                </div>
              </div>
            </div>

            <div style="display:flex;flex-wrap:wrap;gap:0.45rem;margin-bottom:1.25rem">
              <WorkplaceBadge workplaceType={job.workplace_type} />
              {job.affiliations.map((aff) => (
                <span key={aff} mix={[tagPillStyles]}>
                  {aff} member
                </span>
              ))}
              {job.tags.map((t) => (
                <span key={t} mix={[tagPillStyles]}>
                  {t}
                </span>
              ))}
            </div>

            {job.job_description ? (
              <div style="margin-bottom:1.5rem">
                <HarbourRichText raw={job.job_description} />
              </div>
            ) : null}

            <div style="display:flex;flex-direction:column;gap:0.75rem;padding-top:1rem;border-top:1px solid var(--hui-border)">
              {externalApplyHref ? (
                <div>
                  <a
                    href={externalApplyHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    mix={[chipLinkStyles, chipActiveStyles]}
                    style="display:inline-flex;padding:0.55rem 1.1rem;font-size:0.925rem"
                  >
                    Apply on {companyName} →
                  </a>
                </div>
              ) : null}
              {rawApply ? (
                <div style="display:flex;flex-direction:column;gap:0.35rem">
                  <div style="font-size:0.8rem;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;color:var(--hui-muted)">
                    How to Apply
                  </div>
                  {isEmailApply ? (
                    <a
                      href={`mailto:${rawApply}?subject=${encodeURIComponent(job.job_title)}`}
                      style="color:var(--hui-accent);font-weight:500"
                    >
                      Email {rawApply}
                    </a>
                  ) : (
                    <p style="margin:0;white-space:pre-wrap;font-size:0.925rem;line-height:1.55">
                      {rawApply}
                    </p>
                  )}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </HarbourShell>
    );
  };
}
