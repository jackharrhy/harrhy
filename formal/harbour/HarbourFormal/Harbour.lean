import HarbourFormal.NormalForm

/-!
# Silicon Harbour Normalized Database Schema (BCNF / 4NF) — Canonical Definition

Single canonical source of truth for `HarbourOrb` (16 tables, 19 foreign keys):
1. Every table is machine-verified in **BCNF** (and **3NF** via `bcnf_implies_3nf`).
2. Every foreign key is machine-verified to target a **superkey**.
3. Carries SQLite column types & nullability so `HarbourFormal/Codegen.lean`
   emits `apps/hub/src/orbs/harbour-schema.gen.ts` directly from these definitions.
-/

namespace HarbourFormal

inductive SqlType where
  | text
  | integer
  | real
  deriving DecidableEq, Repr, BEq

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
  -- partner_policies (3-state career-fair flood lever, uniform across orgs)
  | partner_org_id | flood_mode | updated_at | updated_by
  -- audit_log (Zanzibar-scopable append-only review & mutation trail)
  | audit_id | actor_did | action | scope_org_id | reason | before_json | after_json | created_at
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
  | .audit_id => "audit_id"
  | .actor_did => "actor_did"
  | .action => "action"
  | .scope_org_id => "scope_org_id"
  | .reason => "reason"
  | .before_json => "before_json"
  | .after_json => "after_json"
  | .created_at => "created_at"
  | .legacy_org_is_technl => "legacy_org_is_technl"

def Attr.sqlType : Attr → SqlType
  | .org_created_at | .verified_at | .posted_at | .expires_at | .archived_at
  | .starts_at | .ends_at | .published_at | .enabled | .last_run_at
  | .last_seen_at | .updated_at | .created_at => .integer
  | _ => .text

def Attr.notNull : Attr → Bool
  | .org_website | .org_description | .org_logo_r2_key | .verified_at | .verified_by
  | .person_bio | .person_website | .project_url | .project_description
  | .job_url | .workplace_type | .department | .pdf_r2_key | .expires_at | .archived_at
  | .event_location | .event_url | .cover_r2_key | .ends_at
  | .news_url | .last_run_at | .last_status | .last_error | .content_hash
  | .scope_org_id | .reason | .before_json | .after_json => false
  | _ => true

/-- Canonical table specification combining ordered columns (for Drizzle codegen)
    and the formal `RelSchema` (for BCNF/3NF/FK proofs). -/
structure TableSpec where
  name : String
  tsIdent : String
  columns : List Attr
  pk : List Attr
  uniqueCols : List Attr := []
  nullableOverrides : List Attr := []

def mkSet (xs : List Attr) : Finset Attr := xs.toFinset

def TableSpec.toRelSchema (spec : TableSpec) : RelSchema Attr :=
  let cols := mkSet spec.columns
  let pkFd : FD Attr := { lhs := mkSet spec.pk, rhs := cols }
  let uniqFds : List (FD Attr) := spec.uniqueCols.map fun u => { lhs := mkSet [u], rhs := cols }
  { name := spec.name, attrs := cols, fds := pkFd :: uniqFds }

def harbourTableSpecs : List TableSpec :=
  [ { name := "organizations"
      tsIdent := "harbourOrganizations"
      columns := [.org_id, .org_slug, .org_name, .org_kind, .org_website, .org_description, .org_logo_r2_key, .org_created_at]
      pk := [.org_id]
      uniqueCols := [.org_slug] }
  , { name := "organization_affiliations"
      tsIdent := "harbourOrganizationAffiliations"
      columns := [.org_id, .parent_org_id, .affiliation_kind, .verified_at, .verified_by]
      pk := [.org_id, .parent_org_id, .affiliation_kind] }
  , { name := "people"
      tsIdent := "harbourPeople"
      columns := [.person_id, .person_slug, .person_name, .person_bio, .person_website]
      pk := [.person_id]
      uniqueCols := [.person_slug] }
  , { name := "projects"
      tsIdent := "harbourProjects"
      columns := [.project_id, .project_slug, .project_name, .project_url, .project_description, .org_id, .person_id]
      pk := [.project_id]
      uniqueCols := [.project_slug]
      nullableOverrides := [.org_id, .person_id] }
  , { name := "jobs"
      tsIdent := "harbourJobs"
      columns := [.job_id, .org_id, .job_title, .job_url, .workplace_type, .department, .pdf_r2_key, .job_status, .posted_at, .expires_at, .archived_at]
      pk := [.job_id] }
  , { name := "events"
      tsIdent := "harbourEvents"
      columns := [.event_id, .event_slug, .organizer_org_id, .event_title, .event_location, .event_url, .cover_r2_key, .starts_at, .ends_at, .event_status]
      pk := [.event_id]
      uniqueCols := [.event_slug]
      nullableOverrides := [.organizer_org_id] }
  , { name := "news_items"
      tsIdent := "harbourNewsItems"
      columns := [.news_id, .news_slug, .org_id, .news_title, .news_url, .news_kind, .published_at, .news_status]
      pk := [.news_id]
      uniqueCols := [.news_slug]
      nullableOverrides := [.org_id] }
  , { name := "tags"
      tsIdent := "harbourTags"
      columns := [.tag_slug, .tag_label]
      pk := [.tag_slug] }
  , { name := "org_tags"
      tsIdent := "harbourOrgTags"
      columns := [.org_id, .tag_slug]
      pk := [.org_id, .tag_slug] }
  , { name := "job_tags"
      tsIdent := "harbourJobTags"
      columns := [.job_id, .tag_slug]
      pk := [.job_id, .tag_slug] }
  , { name := "event_tags"
      tsIdent := "harbourEventTags"
      columns := [.event_id, .tag_slug]
      pk := [.event_id, .tag_slug] }
  , { name := "news_tags"
      tsIdent := "harbourNewsTags"
      columns := [.news_id, .tag_slug]
      pk := [.news_id, .tag_slug] }
  , { name := "import_sources"
      tsIdent := "harbourImportSources"
      columns := [.source_id, .adapter, .org_id, .config_json, .enabled, .last_run_at, .last_status, .last_error]
      pk := [.source_id]
      nullableOverrides := [.org_id] }
  , { name := "imported_records"
      tsIdent := "harbourImportedRecords"
      columns := [.source_id, .external_id, .entity_kind, .entity_id, .import_state, .content_hash, .last_seen_at]
      pk := [.source_id, .external_id] }
  , { name := "partner_policies"
      tsIdent := "harbourPartnerPolicies"
      columns := [.partner_org_id, .flood_mode, .updated_at, .updated_by]
      pk := [.partner_org_id] }
  , { name := "audit_log"
      tsIdent := "harbourAuditLog"
      columns := [.audit_id, .actor_did, .action, .entity_kind, .entity_id, .scope_org_id, .reason, .before_json, .after_json, .created_at]
      pk := [.audit_id] }
  ]

/-- All 16 normalized tables of `HarbourOrb`. -/
def harbourTables : List (RelSchema Attr) :=
  harbourTableSpecs.map TableSpec.toRelSchema

/-- Every foreign-key constraint across `HarbourOrb` (19 FKs). -/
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
  , { fromTable := "audit_log", fromCols := mkSet [.scope_org_id], toTable := "organizations", toCols := mkSet [.org_id] }
  ]

/-- Machine-checked proof: all 16 Harbour tables satisfy Boyce-Codd Normal Form. -/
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
