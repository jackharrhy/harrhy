import HarrhyFormal.Data.Types

/-!
# `HarbourOrb` Data Definitions (16 Tables, 19 Enforced FKs, Zanzibar ReBAC Model)
-/

namespace HarrhyFormal.Data.Harbour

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
      uniqueCols := ["event_slug"] }
  , { name := "news_items"
      tsIdent := "harbourNewsItems"
      columns :=
        [ { name := "news_id", sqlType := .text }
        , { name := "news_slug", sqlType := .text }
        , { name := "org_id", sqlType := .text, notNull := false }
        , { name := "news_title", sqlType := .text }
        , { name := "news_excerpt", sqlType := .text, notNull := false }
        , { name := "news_url", sqlType := .text, notNull := false }
        , { name := "cover_r2_key", sqlType := .text, notNull := false }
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

/-- All 19 enforced intra-Orb foreign keys (drives BOTH formal FK proofs AND Mermaid ER diagrams). -/
def relations : List TableRelSpec :=
  [ { fromTable := "organization_affiliations", fromCol := "org_id", toTable := "organizations", toCol := "org_id", label := "member" }
  , { fromTable := "organization_affiliations", fromCol := "parent_org_id", toTable := "organizations", toCol := "org_id", label := "parent" }
  , { fromTable := "partner_policies", fromCol := "partner_org_id", toTable := "organizations", toCol := "org_id", label := "governs", cardinality := .oneToOne }
  , { fromTable := "projects", fromCol := "org_id", toTable := "organizations", toCol := "org_id", label := "owns" }
  , { fromTable := "projects", fromCol := "person_id", toTable := "people", toCol := "person_id", label := "creates" }
  , { fromTable := "jobs", fromCol := "org_id", toTable := "organizations", toCol := "org_id", label := "posts" }
  , { fromTable := "events", fromCol := "organizer_org_id", toTable := "organizations", toCol := "org_id", label := "organizes" }
  , { fromTable := "news_items", fromCol := "org_id", toTable := "organizations", toCol := "org_id", label := "publishes" }
  , { fromTable := "org_tags", fromCol := "org_id", toTable := "organizations", toCol := "org_id", label := "tagged" }
  , { fromTable := "org_tags", fromCol := "tag_slug", toTable := "tags", toCol := "tag_slug", label := "in" }
  , { fromTable := "job_tags", fromCol := "job_id", toTable := "jobs", toCol := "job_id", label := "tagged" }
  , { fromTable := "job_tags", fromCol := "tag_slug", toTable := "tags", toCol := "tag_slug", label := "in" }
  , { fromTable := "event_tags", fromCol := "event_id", toTable := "events", toCol := "event_id", label := "tagged" }
  , { fromTable := "event_tags", fromCol := "tag_slug", toTable := "tags", toCol := "tag_slug", label := "in" }
  , { fromTable := "news_tags", fromCol := "news_id", toTable := "news_items", toCol := "news_id", label := "tagged" }
  , { fromTable := "news_tags", fromCol := "tag_slug", toTable := "tags", toCol := "tag_slug", label := "in" }
  , { fromTable := "import_sources", fromCol := "org_id", toTable := "organizations", toCol := "org_id", label := "scraped_by" }
  , { fromTable := "imported_records", fromCol := "source_id", toTable := "import_sources", toCol := "source_id", label := "tracks" }
  , { fromTable := "audit_log", fromCol := "scope_org_id", toTable := "organizations", toCol := "org_id", label := "scoped_to" }
  ]

/-- Canonical Harbour ReBAC model (emitted directly to `packages/orbit/src/rebac-models.gen.ts`). -/
def harbourModel : ModelSpec :=
  [ { objType := "system", rel := "superadmin", rewrite := .direct }
  , { objType := "org", rel := "admin"
      rewrite := .union [.direct, .tupleToUserset "system" "superadmin"] }
  , { objType := "org", rel := "can_grant_moderator"
      rewrite := .computed "admin" }
  , { objType := "org", rel := "moderator"
      rewrite := .union [.direct, .computed "admin", .tupleToUserset "parent" "moderator"] }
  , { objType := "job", rel := "moderate"
      rewrite := .tupleToUserset "org" "moderator" }
  , { objType := "audit", rel := "read"
      rewrite := .union [.tupleToUserset "scope_org" "moderator", .tupleToUserset "system" "superadmin"] }
  ]

end HarrhyFormal.Data.Harbour
