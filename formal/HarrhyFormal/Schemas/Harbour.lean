import HarrhyFormal.Core.DrizzleCodegen
import HarrhyFormal.Core.Zanzibar

/-!
# `HarbourOrb` Canonical Schema (16 BCNF Tables, 19 FKs) & Zanzibar ReBAC Proofs
-/

namespace HarrhyFormal.Schemas.Harbour

open HarrhyFormal
open HarrhyFormal.Zanzibar

def tableSpecs : List TableSpec :=
  [ { name := "organizations"
      tsIdent := "harbourOrganizations"
      columns :=
        [ { name := "org_id", sqlType := .text }
        , { name := "org_slug", sqlType := .text }
        , { name := "org_name", sqlType := .text }
        , { name := "org_kind", sqlType := .text }
        , { name := "org_website", sqlType := .text, notNull := false }
        , { name := "org_description", sqlType := .text, notNull := false }
        , { name := "org_logo_r2_key", sqlType := .text, notNull := false }
        , { name := "org_created_at", sqlType := .integer }
        ]
      pk := ["org_id"]
      uniqueCols := ["org_slug"] }
  , { name := "organization_affiliations"
      tsIdent := "harbourOrganizationAffiliations"
      columns :=
        [ { name := "org_id", sqlType := .text }
        , { name := "parent_org_id", sqlType := .text }
        , { name := "affiliation_kind", sqlType := .text }
        , { name := "verified_at", sqlType := .integer, notNull := false }
        , { name := "verified_by", sqlType := .text, notNull := false }
        ]
      pk := ["org_id", "parent_org_id", "affiliation_kind"] }
  , { name := "people"
      tsIdent := "harbourPeople"
      columns :=
        [ { name := "person_id", sqlType := .text }
        , { name := "person_slug", sqlType := .text }
        , { name := "person_name", sqlType := .text }
        , { name := "person_bio", sqlType := .text, notNull := false }
        , { name := "person_website", sqlType := .text, notNull := false }
        ]
      pk := ["person_id"]
      uniqueCols := ["person_slug"] }
  , { name := "projects"
      tsIdent := "harbourProjects"
      columns :=
        [ { name := "project_id", sqlType := .text }
        , { name := "project_slug", sqlType := .text }
        , { name := "project_name", sqlType := .text }
        , { name := "project_url", sqlType := .text, notNull := false }
        , { name := "project_description", sqlType := .text, notNull := false }
        , { name := "org_id", sqlType := .text, notNull := false }
        , { name := "person_id", sqlType := .text, notNull := false }
        ]
      pk := ["project_id"]
      uniqueCols := ["project_slug"] }
  , { name := "jobs"
      tsIdent := "harbourJobs"
      columns :=
        [ { name := "job_id", sqlType := .text }
        , { name := "org_id", sqlType := .text }
        , { name := "job_title", sqlType := .text }
        , { name := "job_url", sqlType := .text, notNull := false }
        , { name := "workplace_type", sqlType := .text, notNull := false }
        , { name := "department", sqlType := .text, notNull := false }
        , { name := "pdf_r2_key", sqlType := .text, notNull := false }
        , { name := "job_status", sqlType := .text }
        , { name := "posted_at", sqlType := .integer }
        , { name := "expires_at", sqlType := .integer, notNull := false }
        , { name := "archived_at", sqlType := .integer, notNull := false }
        ]
      pk := ["job_id"] }
  , { name := "events"
      tsIdent := "harbourEvents"
      columns :=
        [ { name := "event_id", sqlType := .text }
        , { name := "event_slug", sqlType := .text }
        , { name := "organizer_org_id", sqlType := .text, notNull := false }
        , { name := "event_title", sqlType := .text }
        , { name := "event_location", sqlType := .text, notNull := false }
        , { name := "event_url", sqlType := .text, notNull := false }
        , { name := "cover_r2_key", sqlType := .text, notNull := false }
        , { name := "starts_at", sqlType := .integer }
        , { name := "ends_at", sqlType := .integer, notNull := false }
        , { name := "event_status", sqlType := .text }
        ]
      pk := ["event_id"]
      uniqueCols := ["event_slug"] }
  , { name := "news_items"
      tsIdent := "harbourNewsItems"
      columns :=
        [ { name := "news_id", sqlType := .text }
        , { name := "news_slug", sqlType := .text }
        , { name := "org_id", sqlType := .text, notNull := false }
        , { name := "news_title", sqlType := .text }
        , { name := "news_url", sqlType := .text, notNull := false }
        , { name := "news_kind", sqlType := .text }
        , { name := "published_at", sqlType := .integer }
        , { name := "news_status", sqlType := .text }
        ]
      pk := ["news_id"]
      uniqueCols := ["news_slug"] }
  , { name := "tags"
      tsIdent := "harbourTags"
      columns :=
        [ { name := "tag_slug", sqlType := .text }
        , { name := "tag_label", sqlType := .text }
        ]
      pk := ["tag_slug"] }
  , { name := "org_tags"
      tsIdent := "harbourOrgTags"
      columns := [{ name := "org_id", sqlType := .text }, { name := "tag_slug", sqlType := .text }]
      pk := ["org_id", "tag_slug"] }
  , { name := "job_tags"
      tsIdent := "harbourJobTags"
      columns := [{ name := "job_id", sqlType := .text }, { name := "tag_slug", sqlType := .text }]
      pk := ["job_id", "tag_slug"] }
  , { name := "event_tags"
      tsIdent := "harbourEventTags"
      columns := [{ name := "event_id", sqlType := .text }, { name := "tag_slug", sqlType := .text }]
      pk := ["event_id", "tag_slug"] }
  , { name := "news_tags"
      tsIdent := "harbourNewsTags"
      columns := [{ name := "news_id", sqlType := .text }, { name := "tag_slug", sqlType := .text }]
      pk := ["news_id", "tag_slug"] }
  , { name := "import_sources"
      tsIdent := "harbourImportSources"
      columns :=
        [ { name := "source_id", sqlType := .text }
        , { name := "adapter", sqlType := .text }
        , { name := "org_id", sqlType := .text, notNull := false }
        , { name := "config_json", sqlType := .text }
        , { name := "enabled", sqlType := .integer }
        , { name := "last_run_at", sqlType := .integer, notNull := false }
        , { name := "last_status", sqlType := .text, notNull := false }
        , { name := "last_error", sqlType := .text, notNull := false }
        ]
      pk := ["source_id"] }
  , { name := "imported_records"
      tsIdent := "harbourImportedRecords"
      columns :=
        [ { name := "source_id", sqlType := .text }
        , { name := "external_id", sqlType := .text }
        , { name := "entity_kind", sqlType := .text }
        , { name := "entity_id", sqlType := .text }
        , { name := "import_state", sqlType := .text }
        , { name := "content_hash", sqlType := .text, notNull := false }
        , { name := "last_seen_at", sqlType := .integer }
        ]
      pk := ["source_id", "external_id"] }
  , { name := "partner_policies"
      tsIdent := "harbourPartnerPolicies"
      columns :=
        [ { name := "partner_org_id", sqlType := .text }
        , { name := "flood_mode", sqlType := .text }
        , { name := "updated_at", sqlType := .integer }
        , { name := "updated_by", sqlType := .text }
        ]
      pk := ["partner_org_id"] }
  , { name := "audit_log"
      tsIdent := "harbourAuditLog"
      columns :=
        [ { name := "audit_id", sqlType := .text }
        , { name := "actor_did", sqlType := .text }
        , { name := "action", sqlType := .text }
        , { name := "entity_kind", sqlType := .text }
        , { name := "entity_id", sqlType := .text }
        , { name := "scope_org_id", sqlType := .text, notNull := false }
        , { name := "reason", sqlType := .text, notNull := false }
        , { name := "before_json", sqlType := .text, notNull := false }
        , { name := "after_json", sqlType := .text, notNull := false }
        , { name := "created_at", sqlType := .integer }
        ]
      pk := ["audit_id"] }
  ]

def tables : List (RelSchema String) := tableSpecs.map TableSpec.toRelSchema

def foreignKeys : List (ForeignKey String) :=
  [ { fromTable := "organization_affiliations", fromCols := mkStrSet ["org_id"], toTable := "organizations", toCols := mkStrSet ["org_id"] }
  , { fromTable := "organization_affiliations", fromCols := mkStrSet ["parent_org_id"], toTable := "organizations", toCols := mkStrSet ["org_id"] }
  , { fromTable := "projects", fromCols := mkStrSet ["org_id"], toTable := "organizations", toCols := mkStrSet ["org_id"] }
  , { fromTable := "projects", fromCols := mkStrSet ["person_id"], toTable := "people", toCols := mkStrSet ["person_id"] }
  , { fromTable := "jobs", fromCols := mkStrSet ["org_id"], toTable := "organizations", toCols := mkStrSet ["org_id"] }
  , { fromTable := "events", fromCols := mkStrSet ["organizer_org_id"], toTable := "organizations", toCols := mkStrSet ["org_id"] }
  , { fromTable := "news_items", fromCols := mkStrSet ["org_id"], toTable := "organizations", toCols := mkStrSet ["org_id"] }
  , { fromTable := "org_tags", fromCols := mkStrSet ["org_id"], toTable := "organizations", toCols := mkStrSet ["org_id"] }
  , { fromTable := "org_tags", fromCols := mkStrSet ["tag_slug"], toTable := "tags", toCols := mkStrSet ["tag_slug"] }
  , { fromTable := "job_tags", fromCols := mkStrSet ["job_id"], toTable := "jobs", toCols := mkStrSet ["job_id"] }
  , { fromTable := "job_tags", fromCols := mkStrSet ["tag_slug"], toTable := "tags", toCols := mkStrSet ["tag_slug"] }
  , { fromTable := "event_tags", fromCols := mkStrSet ["event_id"], toTable := "events", toCols := mkStrSet ["event_id"] }
  , { fromTable := "event_tags", fromCols := mkStrSet ["tag_slug"], toTable := "tags", toCols := mkStrSet ["tag_slug"] }
  , { fromTable := "news_tags", fromCols := mkStrSet ["news_id"], toTable := "news_items", toCols := mkStrSet ["news_id"] }
  , { fromTable := "news_tags", fromCols := mkStrSet ["tag_slug"], toTable := "tags", toCols := mkStrSet ["tag_slug"] }
  , { fromTable := "import_sources", fromCols := mkStrSet ["org_id"], toTable := "organizations", toCols := mkStrSet ["org_id"] }
  , { fromTable := "imported_records", fromCols := mkStrSet ["source_id"], toTable := "import_sources", toCols := mkStrSet ["source_id"] }
  , { fromTable := "partner_policies", fromCols := mkStrSet ["partner_org_id"], toTable := "organizations", toCols := mkStrSet ["org_id"] }
  , { fromTable := "audit_log", fromCols := mkStrSet ["scope_org_id"], toTable := "organizations", toCols := mkStrSet ["org_id"] }
  ]

theorem harbour_all_bcnf : tables.all isBCNF = true := by decide

theorem harbour_all_3nf : tables.all is3NF = true := by
  rw [List.all_eq_true]
  intro S hS
  exact bcnf_implies_3nf S ((List.all_eq_true.mp harbour_all_bcnf) S hS)

theorem harbour_all_fks_valid : foreignKeys.all (fkValid tables) = true := by decide

def legacyDenormalizedJobs : RelSchema String :=
  let cols := mkStrSet ["job_id", "org_id", "org_name", "legacy_org_is_technl", "job_title"]
  { name := "legacy_jobs"
    attrs := cols
    fds :=
      [ { lhs := mkStrSet ["job_id"], rhs := cols }
      , { lhs := mkStrSet ["org_id"], rhs := mkStrSet ["org_name", "legacy_org_is_technl"] }
      ] }

theorem legacy_jobs_violates_bcnf : isBCNF legacyDenormalizedJobs = false := by decide

def normalizedJobsProjection : RelSchema String :=
  let cols := mkStrSet ["job_id", "org_id", "job_title"]
  { name := "jobs_proj", attrs := cols, fds := [{ lhs := mkStrSet ["job_id"], rhs := cols }] }

def normalizedOrgProjection : RelSchema String :=
  let cols := mkStrSet ["org_id", "org_name", "legacy_org_is_technl"]
  { name := "org_proj", attrs := cols, fds := [{ lhs := mkStrSet ["org_id"], rhs := cols }] }

theorem legacy_jobs_decomposition_is_lossless :
    isLosslessDecomposition legacyDenormalizedJobs normalizedJobsProjection normalizedOrgProjection = true := by
  decide

def emitDrizzle : String :=
  emitDrizzleModule "Harbour" "harbourSchema" tableSpecs (exportIndividual := false)

/-!
## Harbour Zanzibar ReBAC Model & Delegation / Isolation Proofs
-/

def harbourModel : Model
  | "system", "superadmin" => some .direct
  | "org", "admin" => some (.anyOf [.direct, .tupleToUserset "system" "superadmin"])
  | "org", "can_grant_moderator" => some (.computed "admin")
  | "org", "moderator" =>
    some (.anyOf [.direct, .computed "admin", .tupleToUserset "parent" "moderator"])
  | "job", "moderate" => some (.tupleToUserset "org" "moderator")
  | "audit", "read" =>
    some (.anyOf [.tupleToUserset "scope_org" "moderator", .tupleToUserset "system" "superadmin"])
  | _, _ => none

def sampleHarbourTuples : List Tuple :=
  [ { objType := "system", objId := "harbour", rel := "superadmin", subjType := "did", subjId := "did:plc:jack" }
  , { objType := "org", objId := "technl", rel := "system", subjType := "system", subjId := "harbour" }
  , { objType := "org", objId := "colab", rel := "system", subjType := "system", subjId := "harbour" }
  , { objType := "org", objId := "unaffiliated", rel := "system", subjType := "system", subjId := "harbour" }
  , { objType := "org", objId := "technl", rel := "admin", subjType := "did", subjId := "did:plc:alice" }
  , { objType := "org", objId := "technl", rel := "moderator", subjType := "did", subjId := "did:plc:bob" }
  , { objType := "org", objId := "colab", rel := "parent", subjType := "org", subjId := "technl" }
  , { objType := "job", objId := "job-colab-1", rel := "org", subjType := "org", subjId := "colab" }
  , { objType := "job", objId := "job-other-1", rel := "org", subjType := "org", subjId := "unaffiliated" }
  , { objType := "audit", objId := "audit-colab-1", rel := "scope_org", subjType := "org", subjId := "colab" }
  , { objType := "audit", objId := "audit-colab-1", rel := "system", subjType := "system", subjId := "harbour" }
  , { objType := "audit", objId := "audit-other-1", rel := "scope_org", subjType := "org", subjId := "unaffiliated" }
  , { objType := "audit", objId := "audit-other-1", rel := "system", subjType := "system", subjId := "harbour" }
  ]

theorem harbour_superadmin_moderates_all_jobs :
    check harbourModel sampleHarbourTuples "job" "job-colab-1" "moderate" "did" "did:plc:jack" = true ∧
    check harbourModel sampleHarbourTuples "job" "job-other-1" "moderate" "did" "did:plc:jack" = true := by
  decide

theorem harbour_org_admin_can_grant_moderator :
    check harbourModel sampleHarbourTuples "org" "technl" "can_grant_moderator" "did" "did:plc:alice" = true := by
  decide

theorem harbour_org_moderator_cannot_grant_moderator :
    check harbourModel sampleHarbourTuples "org" "technl" "can_grant_moderator" "did" "did:plc:bob" = false := by
  decide

theorem harbour_org_admin_cannot_escalate_to_superadmin :
    check harbourModel sampleHarbourTuples "system" "harbour" "superadmin" "did" "did:plc:alice" = false := by
  decide

theorem harbour_technl_isolated_from_unaffiliated_org :
    check harbourModel sampleHarbourTuples "job" "job-colab-1" "moderate" "did" "did:plc:alice" = true ∧
    check harbourModel sampleHarbourTuples "job" "job-colab-1" "moderate" "did" "did:plc:bob" = true ∧
    check harbourModel sampleHarbourTuples "audit" "audit-colab-1" "read" "did" "did:plc:bob" = true ∧
    check harbourModel sampleHarbourTuples "job" "job-other-1" "moderate" "did" "did:plc:alice" = false ∧
    check harbourModel sampleHarbourTuples "audit" "audit-other-1" "read" "did" "did:plc:alice" = false ∧
    check harbourModel sampleHarbourTuples "audit" "audit-other-1" "read" "did" "did:plc:bob" = false := by
  decide

end HarrhyFormal.Schemas.Harbour
