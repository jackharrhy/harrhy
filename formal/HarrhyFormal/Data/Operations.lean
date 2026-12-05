import HarrhyFormal.Data.Types

/-!
# Canonical `HarbourOrb` Mutation Catalog (20 Operations)

Replaces 200+ scattered legacy functions with 20 orthogonal, Zanzibar-guarded,
audited mutations covering 100% of `HarbourOrb`'s 16 tables + `orbit_tuples`
while keeping `audit_log` strictly append-only.
-/

namespace HarrhyFormal.Data.Operations

inductive WriteEffect where
  | insert
  | update
  | delete
  deriving DecidableEq, Repr, BEq

structure TableWrite where
  tableName : String
  effects : List WriteEffect
  deriving DecidableEq, Repr, BEq

inductive OpKind where
  | upsert (tableName : String) (pkCol : String) (lockedCols : List String := [])
  | delete (tableName : String) (pkCol : String)
  | custom
  deriving DecidableEq, Repr, BEq

structure MutationSpec where
  name : String
  group : String
  description : String
  guardObjType : String
  guardRel : String
  writes : List TableWrite
  kind : OpKind := .custom
  scopeCol : Option String := none
  invalidates : List String := []
  audits : Bool := true
  deriving DecidableEq, Repr, BEq

private def upsert (t : String) : TableWrite :=
  { tableName := t, effects := [.insert, .update] }

private def del (t : String) : TableWrite :=
  { tableName := t, effects := [.delete] }

private def ins (t : String) : TableWrite :=
  { tableName := t, effects := [.insert] }

def harbourMutations : List MutationSpec :=
  [ -- Organizations & Affiliations (4)
    { name := "upsertOrganization", group := "Organizations"
      description := "Create or update an organization (company, group, education, or partner)"
      guardObjType := "org", guardRel := "admin"
      kind := .upsert "organizations" "org_id"
      scopeCol := some "org_id"
      invalidates := ["organizations", "directory"]
      writes := [upsert "organizations"] }
  , { name := "deleteOrganization", group := "Organizations"
      description := "Delete an organization"
      guardObjType := "system", guardRel := "superadmin"
      kind := .delete "organizations" "org_id"
      invalidates := ["organizations", "directory"]
      writes := [del "organizations"] }
  , { name := "setAffiliation", group := "Organizations"
      description := "Link a member organization to a parent organization (e.g. TechNL, Genesis)"
      guardObjType := "org", guardRel := "admin"
      kind := .custom
      scopeCol := some "parent_org_id"
      invalidates := ["organizations", "directory"]
      writes := [upsert "organization_affiliations", ins "orbit_tuples"] }
  , { name := "removeAffiliation", group := "Organizations"
      description := "Remove an organization affiliation edge"
      guardObjType := "org", guardRel := "admin"
      kind := .custom
      scopeCol := some "parent_org_id"
      invalidates := ["organizations", "directory"]
      writes := [del "organization_affiliations", del "orbit_tuples"] }

    -- Directory Entities (4)
  , { name := "upsertPerson", group := "Directory"
      description := "Create or update a community person profile"
      guardObjType := "system", guardRel := "superadmin"
      kind := .upsert "people" "person_id"
      invalidates := ["people", "directory"]
      writes := [upsert "people"] }
  , { name := "deletePerson", group := "Directory"
      description := "Delete a community person profile"
      guardObjType := "system", guardRel := "superadmin"
      kind := .delete "people" "person_id"
      invalidates := ["people", "directory"]
      writes := [del "people"] }
  , { name := "upsertProject", group := "Directory"
      description := "Create or update a project or product showcase item"
      guardObjType := "org", guardRel := "moderator"
      kind := .upsert "projects" "project_id"
      scopeCol := some "org_id"
      invalidates := ["projects", "directory"]
      writes := [upsert "projects"] }
  , { name := "deleteProject", group := "Directory"
      description := "Delete a project"
      guardObjType := "system", guardRel := "superadmin"
      kind := .delete "projects" "project_id"
      invalidates := ["projects", "directory"]
      writes := [del "projects"] }

    -- Jobs (3)
  , { name := "upsertJob", group := "Jobs"
      description := "Create or update a job posting (including manual R2 PDF intake)"
      guardObjType := "org", guardRel := "moderator"
      kind := .upsert "jobs" "job_id" ["job_status"]
      scopeCol := some "org_id"
      invalidates := ["jobs"]
      writes := [upsert "jobs", ins "orbit_tuples"] }
  , { name := "moderateJob", group := "Jobs"
      description := "Transition a job status via the verified HarbourJob state machine"
      guardObjType := "job", guardRel := "moderate"
      kind := .custom
      scopeCol := some "job_id"
      invalidates := ["jobs"]
      writes := [{ tableName := "jobs", effects := [.update] }] }
  , { name := "deleteJob", group := "Jobs"
      description := "Permanently delete a job posting"
      guardObjType := "system", guardRel := "superadmin"
      kind := .delete "jobs" "job_id"
      invalidates := ["jobs"]
      writes := [del "jobs", del "orbit_tuples"] }

    -- Events & News (4)
  , { name := "upsertEvent", group := "Events & News"
      description := "Create or update a community event"
      guardObjType := "org", guardRel := "moderator"
      kind := .upsert "events" "event_id"
      scopeCol := some "organizer_org_id"
      invalidates := ["events"]
      writes := [upsert "events"] }
  , { name := "deleteEvent", group := "Events & News"
      description := "Delete an event"
      guardObjType := "system", guardRel := "superadmin"
      kind := .delete "events" "event_id"
      invalidates := ["events"]
      writes := [del "events"] }
  , { name := "upsertNewsItem", group := "Events & News"
      description := "Create or update a news item"
      guardObjType := "org", guardRel := "moderator"
      kind := .upsert "news_items" "news_id"
      scopeCol := some "org_id"
      invalidates := ["news"]
      writes := [upsert "news_items"] }
  , { name := "deleteNewsItem", group := "Events & News"
      description := "Delete a news item"
      guardObjType := "system", guardRel := "superadmin"
      kind := .delete "news_items" "news_id"
      invalidates := ["news"]
      writes := [del "news_items"] }

    -- Taxonomy (2)
  , { name := "upsertTag", group := "Taxonomy"
      description := "Create or update a canonical tag"
      guardObjType := "system", guardRel := "superadmin"
      kind := .upsert "tags" "tag_slug"
      invalidates := ["tags"]
      writes := [upsert "tags"] }
  , { name := "setEntityTags", group := "Taxonomy"
      description := "Replace tags for an organization, job, event, or news item"
      guardObjType := "org", guardRel := "moderator"
      kind := .custom
      scopeCol := some "org_id"
      invalidates := ["tags"]
      writes :=
        [ { tableName := "org_tags", effects := [.insert, .delete] }
        , { tableName := "job_tags", effects := [.insert, .delete] }
        , { tableName := "event_tags", effects := [.insert, .delete] }
        , { tableName := "news_tags", effects := [.insert, .delete] }
        ] }

    -- Ingestion (2)
  , { name := "upsertImportSource", group := "Ingestion"
      description := "Create or update an automated scraper/importer source config"
      guardObjType := "system", guardRel := "superadmin"
      kind := .upsert "import_sources" "source_id"
      invalidates := ["imports"]
      writes := [upsert "import_sources"] }
  , { name := "recordImportRun", group := "Ingestion"
      description := "Apply an importer batch respecting HarbourJob no-resurrection and flood_mode"
      guardObjType := "system", guardRel := "superadmin"
      kind := .custom
      invalidates := ["imports", "jobs", "events", "news"]
      writes :=
        [ { tableName := "import_sources", effects := [.update] }
        , upsert "imported_records"
        , upsert "jobs"
        , upsert "events"
        , upsert "news_items"
        , ins "orbit_tuples"
        ] }

    -- Governance & ReBAC (3)
  , { name := "setPartnerPolicy", group := "Governance & ReBAC"
      description := "Set an organization's 3-state career-fair flood lever (normal/throttle/paused)"
      guardObjType := "org", guardRel := "admin"
      kind := .upsert "partner_policies" "partner_org_id"
      scopeCol := some "partner_org_id"
      invalidates := ["policies"]
      writes := [upsert "partner_policies"] }
  , { name := "grantRole", group := "Governance & ReBAC"
      description := "Delegate a Zanzibar role tuple (org#admin can grant org#moderator)"
      guardObjType := "org", guardRel := "can_grant_moderator"
      kind := .custom
      scopeCol := some "object_id"
      invalidates := ["roles"]
      writes := [ins "orbit_tuples"] }
  , { name := "revokeRole", group := "Governance & ReBAC"
      description := "Revoke a Zanzibar role tuple"
      guardObjType := "org", guardRel := "can_grant_moderator"
      kind := .custom
      scopeCol := some "object_id"
      invalidates := ["roles"]
      writes := [del "orbit_tuples"] }
  ]

end HarrhyFormal.Data.Operations
