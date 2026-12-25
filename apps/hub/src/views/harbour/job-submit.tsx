import { Button, Input, Textarea } from "@harrhy/ui/native";
import type { Handle } from "remix/component";
import {
  HarbourSearchableSelect,
  type HarbourSelectOption,
} from "../../client/harbour-islands.tsx";
import type { EnrichedHarbourEntity } from "../../orbs/harbour/store/index.ts";
import { resolveImageSrc } from "./helpers.ts";
import { HarbourShell } from "./shell.tsx";
import {
  cardStrongStyles,
  chipActiveStyles,
  chipLinkStyles,
  footerLinkStyles,
  pageTitleStyles,
} from "./styles.ts";

export interface HarbourJobSubmitPageProps {
  companies: readonly EnrichedHarbourEntity[];
  via?: string;
  submitted?: boolean;
  submittedTitle?: string;
  error?: string | null;
  values?: Record<string, string>;
}

export function HarbourJobSubmitPage(
  handle: Handle<HarbourJobSubmitPageProps>,
) {
  return () => {
    const props = handle.props;
    const v = props.values ?? {};
    const companiesSorted = [...props.companies].toSorted((a, b) =>
      a.entity_name.localeCompare(b.entity_name),
    );
    const companyOptions: HarbourSelectOption[] = companiesSorted.map(
      (company) => ({
        value: company.entity_id,
        label: company.entity_name,
        iconSrc: resolveImageSrc(company.entity_logo_r2_key),
      }),
    );

    return (
      <HarbourShell title="Post a Job | Silicon Harbour" active="jobs">
        <div style="display:flex;flex-direction:column;gap:1.5rem;max-width:44rem">
          <div>
            <a
              href="/jobs"
              mix={[footerLinkStyles]}
              style="font-size:0.875rem;display:inline-block;margin-bottom:0.5rem"
            >
              ← Back to Jobs
            </a>
            <h1 mix={[pageTitleStyles]}>Post a Job</h1>
            <p style="margin:0.4rem 0 0;color:var(--hui-muted);font-size:0.95rem;line-height:1.55">
              Submit a job posting to Silicon Harbour. Don’t have an external
              job page? Leave the application URL blank and include a
              description and email/apply instructions, and we'll host a
              dedicated posting page for you. All submissions are reviewed by a
              moderator before going live.
            </p>
          </div>

          {props.submitted ? (
            <div
              mix={[cardStrongStyles]}
              style="padding:1.5rem;display:flex;flex-direction:column;gap:0.75rem"
            >
              <h2 style="margin:0;font-size:1.15rem;font-weight:600">
                Job submitted for review
              </h2>
              <p style="margin:0;color:var(--hui-muted);font-size:0.925rem;line-height:1.55">
                {props.submittedTitle ? (
                  <>
                    <strong>{props.submittedTitle}</strong> has been added to
                    the moderation queue.
                  </>
                ) : (
                  "Your job posting has been added to the moderation queue."
                )}{" "}
                Once approved, it will appear on Silicon Harbour and connected
                community job boards.
              </p>
              <div style="display:flex;gap:0.75rem;margin-top:0.25rem">
                <a
                  href="/jobs"
                  mix={[chipLinkStyles, chipActiveStyles]}
                  style="padding:0.45rem 0.9rem"
                >
                  Browse Jobs
                </a>
                <a
                  href={
                    props.via
                      ? `/jobs/submit?via=${encodeURIComponent(props.via)}`
                      : "/jobs/submit"
                  }
                  mix={[chipLinkStyles]}
                  style="padding:0.45rem 0.9rem"
                >
                  Submit another job
                </a>
              </div>
            </div>
          ) : (
            <form
              method="post"
              action="/jobs/submit"
              mix={[cardStrongStyles]}
              style="padding:1.5rem;display:flex;flex-direction:column;gap:1.1rem"
            >
              {props.via ? (
                <input type="hidden" name="via" value={props.via} />
              ) : null}
              {/* Honeypot */}
              <div
                aria-hidden="true"
                style="position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden"
              >
                <label>
                  Leave blank
                  <input
                    type="text"
                    name="website_confirm"
                    tabIndex={-1}
                    autoComplete="off"
                  />
                </label>
              </div>

              {props.error ? (
                <div style="padding:0.75rem 1rem;border:1px solid #c94a4a;background:#fef2f2;color:#991b1b;font-size:0.875rem">
                  {props.error}
                </div>
              ) : null}

              <div style="display:flex;flex-direction:column;gap:0.35rem">
                <span
                  id="submit-entity-label"
                  style="font-size:0.85rem;font-weight:600"
                >
                  Company
                </span>
                <HarbourSearchableSelect
                  id="submit-entity-id"
                  name="entity_id"
                  options={companyOptions}
                  value={v.entity_id ?? null}
                  emptyLabel="None (enter a new company below)"
                  placeholder="Select an existing company"
                  searchPlaceholder="Search companies..."
                  emptySearchHint="No matching companies. Enter a new company name below."
                  fallbackMonogram
                  ariaLabelledBy="submit-entity-label"
                />
              </div>

              <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(14rem,1fr));gap:0.85rem">
                <div style="display:flex;flex-direction:column;gap:0.35rem">
                  <label
                    for="submit-company-name"
                    style="font-size:0.85rem;font-weight:600"
                  >
                    Or new company name
                  </label>
                  <Input
                    id="submit-company-name"
                    name="company_name"
                    value={v.company_name ?? ""}
                    placeholder="If not listed above"
                  />
                </div>
                <div style="display:flex;flex-direction:column;gap:0.35rem">
                  <label
                    for="submit-company-website"
                    style="font-size:0.85rem;font-weight:600"
                  >
                    Company website (optional)
                  </label>
                  <Input
                    id="submit-company-website"
                    name="company_website"
                    value={v.company_website ?? ""}
                    placeholder="https://example.com"
                  />
                </div>
              </div>

              <div style="display:flex;flex-direction:column;gap:0.35rem">
                <label
                  for="submit-job-title"
                  style="font-size:0.85rem;font-weight:600"
                >
                  Job Title *
                </label>
                <Input
                  id="submit-job-title"
                  name="job_title"
                  required
                  value={v.job_title ?? ""}
                  placeholder="e.g. Senior Full-Stack Developer"
                />
              </div>

              <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(12rem,1fr));gap:0.85rem">
                <div style="display:flex;flex-direction:column;gap:0.35rem">
                  <label
                    for="submit-location"
                    style="font-size:0.85rem;font-weight:600"
                  >
                    Location
                  </label>
                  <Input
                    id="submit-location"
                    name="job_location"
                    value={v.job_location ?? ""}
                    placeholder="St. John's, NL"
                  />
                </div>
                <div style="display:flex;flex-direction:column;gap:0.35rem">
                  <label
                    for="submit-workplace"
                    style="font-size:0.85rem;font-weight:600"
                  >
                    Workplace
                  </label>
                  <select
                    id="submit-workplace"
                    name="workplace_type"
                    style="width:100%;height:var(--hui-control-height);padding:0 0.75rem;font-size:0.9rem;border:1px solid var(--hui-control-border);border-radius:0;background:var(--hui-surface);color:var(--hui-ink)"
                  >
                    <option value="" selected={!v.workplace_type}>
                      Unspecified
                    </option>
                    <option
                      value="onsite"
                      selected={v.workplace_type === "onsite"}
                    >
                      On-site
                    </option>
                    <option
                      value="hybrid"
                      selected={v.workplace_type === "hybrid"}
                    >
                      Hybrid
                    </option>
                    <option
                      value="remote"
                      selected={v.workplace_type === "remote"}
                    >
                      Remote
                    </option>
                  </select>
                </div>
                <div style="display:flex;flex-direction:column;gap:0.35rem">
                  <label
                    for="submit-department"
                    style="font-size:0.85rem;font-weight:600"
                  >
                    Department (optional)
                  </label>
                  <Input
                    id="submit-department"
                    name="department"
                    value={v.department ?? ""}
                    placeholder="e.g. Engineering, Sales"
                  />
                </div>
              </div>

              <label style="display:inline-flex;align-items:center;gap:0.5rem;font-size:0.875rem;cursor:pointer">
                <input
                  type="checkbox"
                  name="is_non_technical"
                  value="1"
                  checked={v.is_non_technical === "1"}
                />
                <span>
                  This is a non-technical role (e.g. Sales, Marketing,
                  Operations, HR)
                </span>
              </label>

              <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(14rem,1fr));gap:0.85rem">
                <div style="display:flex;flex-direction:column;gap:0.35rem">
                  <label
                    for="submit-job-url"
                    style="font-size:0.85rem;font-weight:600"
                  >
                    Application URL (optional)
                  </label>
                  <Input
                    id="submit-job-url"
                    name="job_url"
                    value={v.job_url ?? ""}
                    placeholder="https://company.com/careers/role"
                  />
                </div>
                <div style="display:flex;flex-direction:column;gap:0.35rem">
                  <label
                    for="submit-apply"
                    style="font-size:0.85rem;font-weight:600"
                  >
                    Apply email or instructions (if no URL)
                  </label>
                  <Input
                    id="submit-apply"
                    name="apply_instructions"
                    value={v.apply_instructions ?? ""}
                    placeholder="careers@company.com"
                  />
                </div>
              </div>

              <div style="display:flex;flex-direction:column;gap:0.35rem">
                <label
                  for="submit-description"
                  style="font-size:0.85rem;font-weight:600"
                >
                  Job Description (Markdown supported)
                </label>
                <Textarea
                  id="submit-description"
                  name="job_description"
                  rows={7}
                  value={v.job_description ?? ""}
                  placeholder="Role overview, responsibilities, qualifications, compensation..."
                  style="resize:vertical"
                />
              </div>

              <div style="display:flex;flex-direction:column;gap:0.35rem">
                <label
                  for="submit-contact"
                  style="font-size:0.85rem;font-weight:600"
                >
                  Your contact email (optional, only visible to moderators)
                </label>
                <Input
                  id="submit-contact"
                  name="submitter_contact"
                  value={v.submitter_contact ?? ""}
                  placeholder="you@company.com"
                />
              </div>

              <div style="display:flex;justify-content:flex-end;gap:0.75rem;padding-top:0.25rem">
                <Button type="submit" variant="primary">
                  Submit Job for Review
                </Button>
              </div>
            </form>
          )}
        </div>
      </HarbourShell>
    );
  };
}
