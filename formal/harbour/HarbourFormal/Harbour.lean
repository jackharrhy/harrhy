import HarbourFormal.NormalForm

/-!
# Silicon Harbour Normalized Database Schema (BCNF / 4NF)

Defines every relation, functional dependency, and foreign key of `HarbourOrb`
and machine-verifies:
1. Every table is in **BCNF** (and hence **3NF** via `bcnf_implies_3nf`).
2. Every foreign key targets a **superkey** of its referenced table.
3. The legacy denormalized `jobs` table (`org_name`, `org_is_technl`) **violates BCNF**,
   while decomposing it into `(jobs, organizations)` is a **lossless join**.
-/

namespace HarbourFormal

inductive Attr where
  -- organizations
  | org_id | org_slug | org_name | org_kind | org_website | org_description | org_logo_r2_key | org_created_at
  -- organization_affiliations (TechNL, Genesis, and any future partner)
  | parent_org_id | affiliation_kind | verified_at | verified_by
  -- people
  | person_id | person_slug | person_name | person_bio | person_website
  -- projects
  | project_id | project_slug | project_name | project_url | project_description
  -- jobs
  | job_id | job_title | job_url | workplace_type | department | pdf_r2_key | job_status | posted_at | expires_at | archived_at
  -- events
  | event_id | event_slug | organizer_org_id | event_title | event_location | event_url | cover_r2_key | starts_at | ends_at | event_status
  -- news_items
  | news_id | news_slug | news_title | news_url | news_kind | published_at | news_status
  -- tags
  | tag_slug | tag_label
  -- import_sources (4NF ingestion config)
  | source_id | adapter | config_json | enabled | last_run_at | last_status | last_error
  -- imported_records (4NF provenance & blocklist)
  | external_id | entity_kind | entity_id | import_state | content_hash | last_seen_at
  -- partner_policies (3-state career-fair flood lever, uniform across partners)
  | partner_org_id | flood_mode | updated_at | updated_by
  -- legacy-only denormalized column (used only in counterexample proof!)
  | legacy_org_is_technl
  deriving DecidableEq, Repr, BEq

def Attr.name : Attr → String
  | .org_id => "org_id"
  | .org_slug => "org_slug"
  | .org_name => "org_name"
  | .org_kind => "org_kind"
  | .org_website => "org_website"
  | .org_description => "org_description"
  | .org_logo_r2_key => "org_logo_r2_key"
  | .org_created_at => "org_created_at"
  | .parent_org_id => "parent_org_id"
  | .affiliation_kind => "affiliation_kind"
  | .verified_at => "verified_at"
  | .verified_by => "verified_by"
  | .person_id => "person_id"
  | .person_slug => "person_slug"
  | .person_name => "person_name"
  | .person_bio => "person_bio"
  | .person_website => "person_website"
  | .project_id => "project_id"
  | .project_slug => "project_slug"
  | .project_name => "project_name"
  | .project_url => "project_url"
  | .project_description => "project_description"
  | .job_id => "job_id"
  | .job_title => "job_title"
  | .job_url => "job_url"
  | .workplace_type => "workplace_type"
  | .department => "department"
  | .pdf_r2_key => "pdf_r2_key"
  | .job_status => "job_status"
  | .posted_at => "posted_at"
  | .expires_at => "expires_at"
  | .archived_at => "archived_at"
  | .event_id => "event_id"
  | .event_slug => "event_slug"
  | .organizer_org_id => "organizer_org_id"
  | .event_title => "event_title"
  | .event_location => "event_location"
  | .event_url => "event_url"
  | .cover_r2_key => "cover_r2_key"
  | .starts_at => "starts_at"
  | .ends_at => "ends_at"
  | .event_status => "event_status"
  | .news_id => "news_id"
  | .news_slug => "news_slug"
  | .news_title => "news_title"
  | .news_url => "news_url"
  | .news_kind => "news_kind"
  | .published_at => "published_at"
  | .news_status => "news_status"
  | .tag_slug => "tag_slug"
  | .tag_label => "tag_label"
  | .source_id => "source_id"
  | .adapter => "adapter"
  | .config_json => "config_json"
  | .enabled => "enabled"
  | .last_run_at => "last_run_at"
  | .last_status => "last_status"
  | .last_error => "last_error"
  | .external_id => "external_id"
  | .entity_kind => "entity_kind"
  | .entity_id => "entity_id"
  | .import_state => "import_state"
  | .content_hash => "content_hash"
  | .last_seen_at => "last_seen_at"
  | .partner_org_id => "partner_org_id"
  | .flood_mode => "flood_mode"
  | .updated_at => "updated_at"
  | .updated_by => "updated_by"
  | .legacy_org_is_technl => "legacy_org_is_technl"

private def mkSet (xs : List Attr) : Finset Attr := xs.toFinset

def organizationsTable : RelSchema Attr :=
  let cols := mkSet [.org_id, .org_slug, .org_name, .org_kind, .org_website, .org_description, .org_logo_r2_key, .org_created_at]
  { name := "organizations"
    attrs := cols
    fds := [
      { lhs := mkSet [.org_id], rhs := cols },
      { lhs := mkSet [.org_slug], rhs := cols }
    ] }

def organizationAffiliationsTable : RelSchema Attr :=
  let cols := mkSet [.org_id, .parent_org_id, .affiliation_kind, .verified_at, .verified_by]
  { name := "organization_affiliations"
    attrs := cols
    fds := [
      { lhs := mkSet [.org_id, .parent_org_id, .affiliation_kind], rhs := cols }
    ] }

def peopleTable : RelSchema Attr :=
  let cols := mkSet [.person_id, .person_slug, .person_name, .person_bio, .person_website]
  { name := "people"
    attrs := cols
    fds := [
      { lhs := mkSet [.person_id], rhs := cols },
      { lhs := mkSet [.person_slug], rhs := cols }
    ] }

def projectsTable : RelSchema Attr :=
  let cols := mkSet [.project_id, .project_slug, .project_name, .project_url, .project_description, .org_id, .person_id]
  { name := "projects"
    attrs := cols
    fds := [
      { lhs := mkSet [.project_id], rhs := cols },
      { lhs := mkSet [.project_slug], rhs := cols }
    ] }

def jobsTable : RelSchema Attr :=
  let cols := mkSet [.job_id, .org_id, .job_title, .job_url, .workplace_type, .department, .pdf_r2_key, .job_status, .posted_at, .expires_at, .archived_at]
  { name := "jobs"
    attrs := cols
    fds := [
      { lhs := mkSet [.job_id], rhs := cols }
    ] }

def eventsTable : RelSchema Attr :=
  let cols := mkSet [.event_id, .event_slug, .organizer_org_id, .event_title, .event_location, .event_url, .cover_r2_key, .starts_at, .ends_at, .event_status]
  { name := "events"
    attrs := cols
    fds := [
      { lhs := mkSet [.event_id], rhs := cols },
      { lhs := mkSet [.event_slug], rhs := cols }
    ] }

def newsItemsTable : RelSchema Attr :=
  let cols := mkSet [.news_id, .news_slug, .org_id, .news_title, .news_url, .news_kind, .published_at, .news_status]
  { name := "news_items"
    attrs := cols
    fds := [
      { lhs := mkSet [.news_id], rhs := cols },
      { lhs := mkSet [.news_slug], rhs := cols }
    ] }

def tagsTable : RelSchema Attr :=
  let cols := mkSet [.tag_slug, .tag_label]
  { name := "tags"
    attrs := cols
    fds := [
      { lhs := mkSet [.tag_slug], rhs := cols }
    ] }

def orgTagsTable : RelSchema Attr :=
  let cols := mkSet [.org_id, .tag_slug]
  { name := "org_tags"
    attrs := cols
    fds := [{ lhs := cols, rhs := cols }] }

def jobTagsTable : RelSchema Attr :=
  let cols := mkSet [.job_id, .tag_slug]
  { name := "job_tags"
    attrs := cols
    fds := [{ lhs := cols, rhs := cols }] }

def eventTagsTable : RelSchema Attr :=
  let cols := mkSet [.event_id, .tag_slug]
  { name := "event_tags"
    attrs := cols
    fds := [{ lhs := cols, rhs := cols }] }

def newsTagsTable : RelSchema Attr :=
  let cols := mkSet [.news_id, .tag_slug]
  { name := "news_tags"
    attrs := cols
    fds := [{ lhs := cols, rhs := cols }] }

def importSourcesTable : RelSchema Attr :=
  let cols := mkSet [.source_id, .adapter, .org_id, .config_json, .enabled, .last_run_at, .last_status, .last_error]
  { name := "import_sources"
    attrs := cols
    fds := [
      { lhs := mkSet [.source_id], rhs := cols }
    ] }

def importedRecordsTable : RelSchema Attr :=
  let cols := mkSet [.source_id, .external_id, .entity_kind, .entity_id, .import_state, .content_hash, .last_seen_at]
  { name := "imported_records"
    attrs := cols
    fds := [
      { lhs := mkSet [.source_id, .external_id], rhs := cols }
    ] }

def partnerPoliciesTable : RelSchema Attr :=
  let cols := mkSet [.partner_org_id, .flood_mode, .updated_at, .updated_by]
  { name := "partner_policies"
    attrs := cols
    fds := [
      { lhs := mkSet [.partner_org_id], rhs := cols }
    ] }

/-- All 15 normalized tables of `HarbourOrb`. -/
def harbourTables : List (RelSchema Attr) :=
  [ organizationsTable
  , organizationAffiliationsTable
  , peopleTable
  , projectsTable
  , jobsTable
  , eventsTable
  , newsItemsTable
  , tagsTable
  , orgTagsTable
  , jobTagsTable
  , eventTagsTable
  , newsTagsTable
  , importSourcesTable
  , importedRecordsTable
  , partnerPoliciesTable
  ]

/-- Every foreign-key constraint across `HarbourOrb`. -/
def harbourForeignKeys : List (ForeignKey Attr) :=
  [ { fromTable := "organization_affiliations", fromCols := mkSet [.org_id], toTable := "organizations", toCols := mkSet [.org_id] }
  , { fromTable := "organization_affiliations", fromCols := mkSet [.parent_org_id], toTable := "organizations", toCols := mkSet [.org_id] }
  , { fromTable := "projects", fromCols := mkSet [.org_id], toTable := "organizations", toCols := mkSet [.org_id] }
  , { fromTable := "projects", fromCols := mkSet [.person_id], toTable := "people", toCols := mkSet [.person_id] }
  , { fromTable := "jobs", fromCols := mkSet [.org_id], toTable := "organizations", toCols := mkSet [.org_id] }
  , { fromTable := "events", fromCols := mkSet [.organizer_org_id], toTable := "organizations", toCols := mkSet [.org_id] }
  , { fromTable := "news_items", fromCols := mkSet [.org_id], toTable := "organizations", toCols := mkSet [.org_id] }
  , { fromTable := "org_tags", fromCols := mkSet [.org_id], toTable := "organizations", toCols := mkSet [.org_id] }
  , { fromTable := "org_tags", fromCols := mkSet [.tag_slug], toTable := "tags", toCols := mkSet [.tag_slug] }
  , { fromTable := "job_tags", fromCols := mkSet [.job_id], toTable := "jobs", toCols := mkSet [.job_id] }
  , { fromTable := "job_tags", fromCols := mkSet [.tag_slug], toTable := "tags", toCols := mkSet [.tag_slug] }
  , { fromTable := "event_tags", fromCols := mkSet [.event_id], toTable := "events", toCols := mkSet [.event_id] }
  , { fromTable := "event_tags", fromCols := mkSet [.tag_slug], toTable := "tags", toCols := mkSet [.tag_slug] }
  , { fromTable := "news_tags", fromCols := mkSet [.news_id], toTable := "news_items", toCols := mkSet [.news_id] }
  , { fromTable := "news_tags", fromCols := mkSet [.tag_slug], toTable := "tags", toCols := mkSet [.tag_slug] }
  , { fromTable := "import_sources", fromCols := mkSet [.org_id], toTable := "organizations", toCols := mkSet [.org_id] }
  , { fromTable := "imported_records", fromCols := mkSet [.source_id], toTable := "import_sources", toCols := mkSet [.source_id] }
  , { fromTable := "partner_policies", fromCols := mkSet [.partner_org_id], toTable := "organizations", toCols := mkSet [.org_id] }
  ]

/-- Machine-checked proof: all 15 Harbour tables satisfy Boyce-Codd Normal Form. -/
theorem harbour_all_bcnf : harbourTables.all isBCNF = true := by
  decide

/-- Derived directly from `harbour_all_bcnf` + our general `bcnf_implies_3nf` theorem. -/
theorem harbour_all_3nf : harbourTables.all is3NF = true := by
  rw [List.all_eq_true]
  intro S hS
  have hb := (List.all_eq_true.mp harbour_all_bcnf) S hS
  exact bcnf_implies_3nf S hb

/-- Machine-checked proof: every Harbour foreign key references a valid superkey. -/
theorem harbour_all_fks_valid : harbourForeignKeys.all (fkValid harbourTables) = true := by
  decide

/-!
## Counterexample: Why Denormalized `jobs` (`org_name`, `legacy_org_is_technl`) Fails BCNF

If `jobs` embeds `org_name` or `legacy_org_is_technl`, then `org_id → {org_name, legacy_org_is_technl}`
is a non-trivial FD whose LHS (`org_id`) is NOT a superkey of `jobs` (an org has many jobs).
Lean rejects it directly, and verifies that decomposing into `(jobs, orgSlice)` is lossless.
-/

def legacyDenormalizedJobs : RelSchema Attr :=
  let cols := mkSet [.job_id, .org_id, .org_name, .legacy_org_is_technl, .job_title]
  { name := "legacy_jobs"
    attrs := cols
    fds := [
      { lhs := mkSet [.job_id], rhs := cols },
      { lhs := mkSet [.org_id], rhs := mkSet [.org_name, .legacy_org_is_technl] }
    ] }

theorem legacy_jobs_violates_bcnf : isBCNF legacyDenormalizedJobs = false := by
  decide

def normalizedJobsProjection : RelSchema Attr :=
  let cols := mkSet [.job_id, .org_id, .job_title]
  { name := "jobs_proj", attrs := cols, fds := [{ lhs := mkSet [.job_id], rhs := cols }] }

def normalizedOrgProjection : RelSchema Attr :=
  let cols := mkSet [.org_id, .org_name, .legacy_org_is_technl]
  { name := "org_proj", attrs := cols, fds := [{ lhs := mkSet [.org_id], rhs := cols }] }

theorem legacy_jobs_decomposition_is_lossless :
    isLosslessDecomposition legacyDenormalizedJobs normalizedJobsProjection normalizedOrgProjection = true := by
  decide

theorem legacy_jobs_decomposition_both_bcnf :
    isBCNF normalizedJobsProjection = true ∧ isBCNF normalizedOrgProjection = true := by
  decide

end HarbourFormal
