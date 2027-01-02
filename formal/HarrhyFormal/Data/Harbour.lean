import OrbitFormal.Types
import HarrhyFormal.Data.Machines

/-!
# `HarbourOrb` Data Definitions (14 Tables, 17 Enforced FKs, Zanzibar ReBAC Model)
-/

namespace HarrhyFormal.Data.Harbour

open OrbitFormal

def tableSpecs : List TableSpec :=
  [ { name := "entities"
      tsIdent := "harbourEntities"
      columns :=
        [ { name := "entity_id", sqlType := .text }
        , { name := "entity_slug", sqlType := .text }
        , { name := "entity_name", sqlType := .text }
        , { name := "entity_kind", sqlType := .text }
        , { name := "entity_website", sqlType := .text, notNull := false }
        , { name := "entity_description", sqlType := .text, notNull := false }
        , { name := "entity_logo_r2_key", sqlType := .text, notNull := false }
        , { name := "entity_created_at", sqlType := .integer }
        ]
      pk := ["entity_id"]
      uniqueCols := ["entity_slug"] }
  , { name := "entity_relations"
      tsIdent := "harbourEntityRelations"
      columns :=
        [ { name := "entity_id", sqlType := .text }
        , { name := "related_entity_id", sqlType := .text }
        , { name := "relation_kind", sqlType := .text }
        , { name := "verified_at", sqlType := .integer, notNull := false }
        , { name := "verified_by", sqlType := .text, notNull := false }
        , { name := "evidence_json", sqlType := .text, notNull := false }
        ]
      pk := ["entity_id", "related_entity_id", "relation_kind"]
      indexes := [{ name := "idx_harbour_entity_relations_related", columns := ["related_entity_id"] }] }
  , { name := "jobs"
      tsIdent := "harbourJobs"
      columns :=
        [ { name := "job_id", sqlType := .text }
        , { name := "entity_id", sqlType := .text }
        , { name := "job_title", sqlType := .text }
        , { name := "job_url", sqlType := .text, notNull := false }
        , { name := "job_description", sqlType := .text, notNull := false }
        , { name := "job_location", sqlType := .text, notNull := false }
        , { name := "apply_instructions", sqlType := .text, notNull := false }
        , { name := "workplace_type", sqlType := .text, notNull := false }
        , { name := "department", sqlType := .text, notNull := false }
        , { name := "pdf_r2_key", sqlType := .text, notNull := false }
        , { name := "job_status", sqlType := .text, enumValues := Data.Machines.harbourJobMachine.states }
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
        , { name := "organizer_entity_id", sqlType := .text, notNull := false }
        , { name := "organizer_name", sqlType := .text, notNull := false }
        , { name := "event_title", sqlType := .text }
        , { name := "event_description", sqlType := .text, notNull := false }
        , { name := "event_location", sqlType := .text, notNull := false }
        , { name := "event_url", sqlType := .text, notNull := false }
        , { name := "cover_r2_key", sqlType := .text, notNull := false }
        , { name := "icon_r2_key", sqlType := .text, notNull := false }
        , { name := "recurrence_rule", sqlType := .text, notNull := false }
        , { name := "starts_at", sqlType := .integer }
        , { name := "ends_at", sqlType := .integer, notNull := false }
        , { name := "event_status", sqlType := .text }
        ]
      pk := ["event_id"]
      uniqueCols := ["event_slug"]
      indexes := [{ name := "idx_harbour_events_organizer", columns := ["organizer_entity_id"] }] }
  , { name := "news_items"
      tsIdent := "harbourNewsItems"
      columns :=
        [ { name := "news_id", sqlType := .text }
        , { name := "news_slug", sqlType := .text }
        , { name := "entity_id", sqlType := .text, notNull := false }
        , { name := "news_title", sqlType := .text }
        , { name := "news_excerpt", sqlType := .text, notNull := false }
        , { name := "news_url", sqlType := .text, notNull := false }
        , { name := "cover_r2_key", sqlType := .text, notNull := false }
        , { name := "news_kind", sqlType := .text }
        , { name := "published_at", sqlType := .integer }
        , { name := "news_status", sqlType := .text }
        ]
      pk := ["news_id"]
      uniqueCols := ["news_slug"]
      indexes := [{ name := "idx_harbour_news_items_entity", columns := ["entity_id"] }] }
  , { name := "tags"
      tsIdent := "harbourTags"
      columns :=
        [ { name := "tag_slug", sqlType := .text }
        , { name := "tag_label", sqlType := .text }
        ]
      pk := ["tag_slug"] }
  , { name := "entity_tags"
      tsIdent := "harbourEntityTags"
      columns := [{ name := "entity_id", sqlType := .text }, { name := "tag_slug", sqlType := .text }]
      pk := ["entity_id", "tag_slug"]
      indexes := [{ name := "idx_harbour_entity_tags_tag", columns := ["tag_slug"] }] }
  , { name := "job_tags"
      tsIdent := "harbourJobTags"
      columns := [{ name := "job_id", sqlType := .text }, { name := "tag_slug", sqlType := .text }]
      pk := ["job_id", "tag_slug"]
      indexes := [{ name := "idx_harbour_job_tags_tag", columns := ["tag_slug"] }] }
  , { name := "event_tags"
      tsIdent := "harbourEventTags"
      columns := [{ name := "event_id", sqlType := .text }, { name := "tag_slug", sqlType := .text }]
      pk := ["event_id", "tag_slug"]
      indexes := [{ name := "idx_harbour_event_tags_tag", columns := ["tag_slug"] }] }
  , { name := "news_tags"
      tsIdent := "harbourNewsTags"
      columns := [{ name := "news_id", sqlType := .text }, { name := "tag_slug", sqlType := .text }]
      pk := ["news_id", "tag_slug"]
      indexes := [{ name := "idx_harbour_news_tags_tag", columns := ["tag_slug"] }] }
  , { name := "import_sources"
      tsIdent := "harbourImportSources"
      columns :=
        [ { name := "source_id", sqlType := .text }
        , { name := "adapter", sqlType := .text }
        , { name := "entity_id", sqlType := .text, notNull := false }
        , { name := "config_json", sqlType := .text }
        , { name := "enabled", sqlType := .integer }
        , { name := "last_run_at", sqlType := .integer, notNull := false }
        , { name := "last_status", sqlType := .text, notNull := false }
        , { name := "last_error", sqlType := .text, notNull := false }
        ]
      pk := ["source_id"]
      indexes := [{ name := "idx_harbour_import_sources_entity", columns := ["entity_id"] }] }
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
  , { name := "audit_log"
      tsIdent := "harbourAuditLog"
      appendOnly := true
      columns :=
        [ { name := "audit_id", sqlType := .text }
        , { name := "actor_did", sqlType := .text }
        , { name := "action", sqlType := .text }
        , { name := "entity_kind", sqlType := .text }
        , { name := "entity_id", sqlType := .text }
        , { name := "scope_entity_id", sqlType := .text, notNull := false }
        , { name := "reason", sqlType := .text, notNull := false }
        , { name := "before_json", sqlType := .text, notNull := false }
        , { name := "after_json", sqlType := .text, notNull := false }
        , { name := "created_at", sqlType := .integer }
        ]
      pk := ["audit_id"]
      indexes := [{ name := "idx_harbour_audit_log_scope_entity", columns := ["scope_entity_id"] }] }
  ]

/-- All 16 enforced intra-Orb foreign keys (drives BOTH formal FK proofs AND Mermaid ER diagrams). -/
def relations : List TableRelSpec :=
  [ { fromTable := "entity_relations", fromCol := "entity_id", toTable := "entities", toCol := "entity_id", label := "subject", onDelete := some "cascade" }
  , { fromTable := "entity_relations", fromCol := "related_entity_id", toTable := "entities", toCol := "entity_id", label := "related", onDelete := some "cascade" }
  -- `jobs.entity_id` can hold `pending-company:<slug>` for unapproved public submissions.
  , { fromTable := "jobs", fromCol := "entity_id", toTable := "entities", toCol := "entity_id", label := "posts", enforcedFk := false }
  , { fromTable := "events", fromCol := "organizer_entity_id", toTable := "entities", toCol := "entity_id", label := "organizes", onDelete := some "set null" }
  , { fromTable := "news_items", fromCol := "entity_id", toTable := "entities", toCol := "entity_id", label := "publishes", onDelete := some "set null" }
  , { fromTable := "entity_tags", fromCol := "entity_id", toTable := "entities", toCol := "entity_id", label := "tagged", onDelete := some "cascade" }
  , { fromTable := "entity_tags", fromCol := "tag_slug", toTable := "tags", toCol := "tag_slug", label := "in", onDelete := some "cascade" }
  , { fromTable := "job_tags", fromCol := "job_id", toTable := "jobs", toCol := "job_id", label := "tagged", onDelete := some "cascade" }
  , { fromTable := "job_tags", fromCol := "tag_slug", toTable := "tags", toCol := "tag_slug", label := "in", onDelete := some "cascade" }
  , { fromTable := "event_tags", fromCol := "event_id", toTable := "events", toCol := "event_id", label := "tagged", onDelete := some "cascade" }
  , { fromTable := "event_tags", fromCol := "tag_slug", toTable := "tags", toCol := "tag_slug", label := "in", onDelete := some "cascade" }
  , { fromTable := "news_tags", fromCol := "news_id", toTable := "news_items", toCol := "news_id", label := "tagged", onDelete := some "cascade" }
  , { fromTable := "news_tags", fromCol := "tag_slug", toTable := "tags", toCol := "tag_slug", label := "in", onDelete := some "cascade" }
  , { fromTable := "import_sources", fromCol := "entity_id", toTable := "entities", toCol := "entity_id", label := "scraped_by", onDelete := some "set null" }
  , { fromTable := "imported_records", fromCol := "source_id", toTable := "import_sources", toCol := "source_id", label := "tracks", onDelete := some "cascade" }
  , { fromTable := "audit_log", fromCol := "scope_entity_id", toTable := "entities", toCol := "entity_id", label := "scoped_to", onDelete := some "set null" }
  ]

/-- Canonical Harbour ReBAC model (emitted directly to `packages/orbit/src/rebac-models.gen.ts`). -/
def harbourModel : ModelSpec :=
  [ { objType := "system", rel := "superadmin", rewrite := .direct }
  , { objType := "system", rel := "manage_entities"
      rewrite := .union [.direct, .computed "superadmin"] }
  , { objType := "system", rel := "manage_jobs"
      rewrite := .union [.direct, .computed "superadmin"] }
  , { objType := "system", rel := "manage_events"
      rewrite := .union [.direct, .computed "superadmin"] }
  , { objType := "system", rel := "manage_news"
      rewrite := .union [.direct, .computed "superadmin"] }
  , { objType := "system", rel := "manage_imports"
      rewrite := .union [.direct, .computed "superadmin"] }
  , { objType := "system", rel := "read_analytics"
      rewrite := .union [.direct, .computed "superadmin"] }
  , { objType := "entity", rel := "admin"
      rewrite := .union [.direct, .tupleToUserset "system" "superadmin"] }
  , { objType := "entity", rel := "can_grant_moderator"
      rewrite := .computed "admin" }
  , { objType := "entity", rel := "moderator"
      rewrite := .union [.direct, .computed "admin", .tupleToUserset "parent" "moderator"] }
  , { objType := "entity", rel := "manage_entities"
      rewrite := .union [.computed "admin", .tupleToUserset "parent" "admin", .tupleToUserset "system" "manage_entities"] }
  , { objType := "entity", rel := "manage_events"
      rewrite := .union [.computed "moderator", .tupleToUserset "system" "manage_events"] }
  , { objType := "entity", rel := "manage_news"
      rewrite := .union [.computed "moderator", .tupleToUserset "system" "manage_news"] }
  , { objType := "entity", rel := "manage_imports"
      rewrite := .union [.computed "admin", .tupleToUserset "system" "manage_imports"] }
  , { objType := "job", rel := "moderate"
      rewrite := .union [.tupleToUserset "entity" "moderator", .tupleToUserset "system" "manage_jobs"] }
  , { objType := "audit", rel := "read"
      rewrite := .union [.tupleToUserset "scope_entity" "moderator", .tupleToUserset "system" "superadmin"] }
  ]

/-- Canonical Silicon Harbour entity kinds. -/
inductive EntityKind where
  | person
  | group
  | company
  | education
  | umbrella
  deriving Repr, DecidableEq, BEq

def EntityKind.slug : EntityKind → String
  | .person => "person"
  | .group => "group"
  | .company => "company"
  | .education => "education"
  | .umbrella => "umbrella"

def allEntityKinds : List EntityKind :=
  [.person, .group, .company, .education, .umbrella]

/-- Fixed capability profile implied by granting a user access to an entity of a given kind. -/
structure EntityAccessPolicy where
  kind : EntityKind
  slug : String
  label : String
  editSelf : Bool
  directPublish : Bool
  manageJobs : Bool
  manageEvents : Bool
  manageNews : Bool
  manageAffiliations : Bool
  manageCompanies : Bool
  reviewMemberJobs : Bool
  manageTeam : Bool
  deriving Repr, DecidableEq

/-- Canonical entity-kind access matrix (single source of truth for runtime enforcement and UI). -/
def entityAccessPolicies : List EntityAccessPolicy :=
  [ { kind := .person, slug := "person", label := "Person"
    , editSelf := true, directPublish := true
    , manageJobs := false, manageEvents := true, manageNews := false
    , manageAffiliations := true, manageCompanies := false
    , reviewMemberJobs := false, manageTeam := false }
  , { kind := .group, slug := "group", label := "Group"
    , editSelf := true, directPublish := true
    , manageJobs := false, manageEvents := true, manageNews := false
    , manageAffiliations := false, manageCompanies := false
    , reviewMemberJobs := false, manageTeam := true }
  , { kind := .company, slug := "company", label := "Company"
    , editSelf := true, directPublish := true
    , manageJobs := true, manageEvents := true, manageNews := false
    , manageAffiliations := true, manageCompanies := true
    , reviewMemberJobs := true, manageTeam := true }
  , { kind := .education, slug := "education", label := "Education"
    , editSelf := true, directPublish := true
    , manageJobs := true, manageEvents := true, manageNews := false
    , manageAffiliations := true, manageCompanies := false
    , reviewMemberJobs := false, manageTeam := true }
  , { kind := .umbrella, slug := "umbrella", label := "Umbrella"
    , editSelf := true, directPublish := true
    , manageJobs := true, manageEvents := true, manageNews := false
    , manageAffiliations := true, manageCompanies := true
    , reviewMemberJobs := true, manageTeam := true }
  ]

end HarrhyFormal.Data.Harbour
