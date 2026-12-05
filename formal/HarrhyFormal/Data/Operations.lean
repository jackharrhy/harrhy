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
  [ -- Entities & Relations (4)
    { name := "upsertEntity", group := "Entities"
      description := "Create or update a directory entity (company, group, education, partner, person, or project)"
      guardObjType := "entity", guardRel := "manage_entities"
      kind := .upsert "entities" "entity_id"
      scopeCol := some "entity_id"
      invalidates := ["entities", "directory"]
      writes := [upsert "entities", ins "orbit_tuples"] }
  , { name := "deleteEntity", group := "Entities"
      description := "Delete a directory entity"
      guardObjType := "system", guardRel := "manage_entities"
      kind := .delete "entities" "entity_id"
      invalidates := ["entities", "directory"]
      writes := [del "entities", del "orbit_tuples"] }
  , { name := "setEntityRelation", group := "Entities"
      description := "Link two directory entities (e.g. member, alumni, sponsor, founder, built_by, parent)"
      guardObjType := "entity", guardRel := "manage_entities"
      kind := .custom
      scopeCol := some "related_entity_id"
      invalidates := ["entities", "directory"]
      writes := [upsert "entity_relations", ins "orbit_tuples"] }
  , { name := "removeEntityRelation", group := "Entities"
      description := "Remove a directory entity relation edge"
      guardObjType := "entity", guardRel := "manage_entities"
      kind := .custom
      scopeCol := some "related_entity_id"
      invalidates := ["entities", "directory"]
      writes := [del "entity_relations", del "orbit_tuples"] }

    -- Jobs (3)
  , { name := "upsertJob", group := "Jobs"
      description := "Create or update a job posting (including manual R2 PDF intake)"
      guardObjType := "entity", guardRel := "moderator"
      kind := .upsert "jobs" "job_id" ["job_status"]
      scopeCol := some "entity_id"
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
      guardObjType := "system", guardRel := "manage_jobs"
      kind := .delete "jobs" "job_id"
      invalidates := ["jobs"]
      writes := [del "jobs", del "orbit_tuples"] }

    -- Events & News (4)
  , { name := "upsertEvent", group := "Events & News"
      description := "Create or update a community event"
      guardObjType := "entity", guardRel := "manage_events"
      kind := .upsert "events" "event_id"
      scopeCol := some "organizer_entity_id"
      invalidates := ["events"]
      writes := [upsert "events"] }
  , { name := "deleteEvent", group := "Events & News"
      description := "Delete an event"
      guardObjType := "system", guardRel := "manage_events"
      kind := .delete "events" "event_id"
      invalidates := ["events"]
      writes := [del "events"] }
  , { name := "upsertNewsItem", group := "Events & News"
      description := "Create or update a news item"
      guardObjType := "entity", guardRel := "manage_news"
      kind := .upsert "news_items" "news_id"
      scopeCol := some "entity_id"
      invalidates := ["news"]
      writes := [upsert "news_items"] }
  , { name := "deleteNewsItem", group := "Events & News"
      description := "Delete a news item"
      guardObjType := "system", guardRel := "manage_news"
      kind := .delete "news_items" "news_id"
      invalidates := ["news"]
      writes := [del "news_items"] }

    -- Taxonomy (2)
  , { name := "upsertTag", group := "Taxonomy"
      description := "Create or update a canonical tag"
      guardObjType := "system", guardRel := "manage_entities"
      kind := .upsert "tags" "tag_slug"
      invalidates := ["tags"]
      writes := [upsert "tags"] }
  , { name := "setEntityTags", group := "Taxonomy"
      description := "Replace tags for an entity, job, event, or news item"
      guardObjType := "entity", guardRel := "moderator"
      kind := .custom
      scopeCol := some "entity_id"
      invalidates := ["tags"]
      writes :=
        [ { tableName := "entity_tags", effects := [.insert, .delete] }
        , { tableName := "job_tags", effects := [.insert, .delete] }
        , { tableName := "event_tags", effects := [.insert, .delete] }
        , { tableName := "news_tags", effects := [.insert, .delete] }
        ] }

    -- Ingestion (2)
  , { name := "upsertImportSource", group := "Ingestion"
      description := "Create or update an automated scraper/importer source config"
      guardObjType := "system", guardRel := "manage_imports"
      kind := .upsert "import_sources" "source_id"
      invalidates := ["imports"]
      writes := [upsert "import_sources"] }
  , { name := "recordImportRun", group := "Ingestion"
      description := "Apply an importer batch respecting HarbourJob no-resurrection and flood_mode"
      guardObjType := "system", guardRel := "manage_imports"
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

    -- Governance & ReBAC (5)
  , { name := "setPartnerPolicy", group := "Governance & ReBAC"
      description := "Set a partner entity's 3-state career-fair flood lever (normal/throttle/paused)"
      guardObjType := "entity", guardRel := "admin"
      kind := .upsert "partner_policies" "partner_entity_id"
      scopeCol := some "partner_entity_id"
      invalidates := ["policies"]
      writes := [upsert "partner_policies"] }
  , { name := "grantRole", group := "Governance & ReBAC"
      description := "Delegate a Zanzibar role tuple (entity#admin can grant entity#moderator)"
      guardObjType := "entity", guardRel := "can_grant_moderator"
      kind := .custom
      scopeCol := some "entity_id"
      invalidates := ["roles"]
      writes := [ins "orbit_tuples"] }
  , { name := "revokeRole", group := "Governance & ReBAC"
      description := "Revoke a Zanzibar role tuple"
      guardObjType := "entity", guardRel := "can_grant_moderator"
      kind := .custom
      scopeCol := some "entity_id"
      invalidates := ["roles"]
      writes := [del "orbit_tuples"] }
  , { name := "grantCapability", group := "Governance & ReBAC"
      description := "Grant a site-wide capability (e.g. manage_events) to a partner userset or DID"
      guardObjType := "system", guardRel := "superadmin"
      kind := .custom
      invalidates := ["roles"]
      writes := [ins "orbit_tuples"] }
  , { name := "revokeCapability", group := "Governance & ReBAC"
      description := "Revoke a site-wide capability from a partner userset or DID"
      guardObjType := "system", guardRel := "superadmin"
      kind := .custom
      invalidates := ["roles"]
      writes := [del "orbit_tuples"] }
  ]

/-- Canonical `SiteOrb` (TeaCMS) Mutation Catalog (11 Operations).
    Covers 100% of `siteTableSpecs` + `orbit_tuples` while keeping `orbit_audit_log` append-only. -/
def teacmsMutations : List MutationSpec :=
  [ -- Pages (4)
    { name := "savePage", group := "Pages"
      description := "Create or update a site page with TeaCMSPage visibility transition and ATProto sync"
      guardObjType := "site", guardRel := "editor"
      kind := .custom
      scopeCol := some "site_id"
      invalidates := ["pages"]
      writes := [upsert "site_pages"] }
  , { name := "movePage", group := "Pages"
      description := "Move or rename a site page route key and path"
      guardObjType := "site", guardRel := "editor"
      kind := .custom
      scopeCol := some "site_id"
      invalidates := ["pages"]
      writes := [upsert "site_pages", del "site_pages"] }
  , { name := "deletePage", group := "Pages"
      description := "Delete a site page and mirror deletion for private ATProto Spaces"
      guardObjType := "site", guardRel := "editor"
      kind := .custom
      scopeCol := some "site_id"
      invalidates := ["pages"]
      writes := [del "site_pages"] }
  , { name := "clearPages", group := "Pages"
      description := "Delete all pages in the site"
      guardObjType := "site", guardRel := "owner"
      kind := .custom
      scopeCol := some "site_id"
      invalidates := ["pages"]
      writes := [del "site_pages"] }

    -- Assets (4)
  , { name := "registerAsset", group := "Assets"
      description := "Register or update an uploaded R2 site asset"
      guardObjType := "site", guardRel := "editor"
      kind := .custom
      scopeCol := some "site_id"
      invalidates := ["assets"]
      writes := [upsert "site_assets"] }
  , { name := "deleteAsset", group := "Assets"
      description := "Delete a site asset row and its R2 object"
      guardObjType := "site", guardRel := "editor"
      kind := .custom
      scopeCol := some "site_id"
      invalidates := ["assets"]
      writes := [del "site_assets"] }
  , { name := "renameAsset", group := "Assets"
      description := "Rename a site asset in R2 and rewrite page/chrome references"
      guardObjType := "site", guardRel := "editor"
      kind := .custom
      scopeCol := some "site_id"
      invalidates := ["assets", "pages", "settings"]
      writes :=
        [ upsert "site_assets"
        , del "site_assets"
        , { tableName := "site_pages", effects := [.update] }
        , { tableName := "site_settings", effects := [.update] }
        ] }
  , { name := "clearAssets", group := "Assets"
      description := "Clear all registered assets in the site"
      guardObjType := "site", guardRel := "owner"
      kind := .custom
      scopeCol := some "site_id"
      invalidates := ["assets"]
      writes := [del "site_assets"] }

    -- Settings & Membership (3)
  , { name := "setSetting", group := "Settings"
      description := "Set a site configuration or theme setting (quota_bytes restricted to operator)"
      guardObjType := "site", guardRel := "owner"
      kind := .custom
      scopeCol := some "site_id"
      invalidates := ["settings"]
      writes := [upsert "site_settings"] }
  , { name := "upsertMember", group := "Members"
      description := "Add or update a site member and sync Zanzibar ReBAC tuples"
      guardObjType := "site", guardRel := "owner"
      kind := .custom
      scopeCol := some "site_id"
      invalidates := ["members"]
      writes := [upsert "site_members", ins "orbit_tuples", del "orbit_tuples"] }
  , { name := "removeMember", group := "Members"
      description := "Remove a site member and revoke their Zanzibar ReBAC tuples"
      guardObjType := "site", guardRel := "owner"
      kind := .custom
      scopeCol := some "site_id"
      invalidates := ["members"]
      writes := [del "site_members", del "orbit_tuples"] }
  ]

end HarrhyFormal.Data.Operations
