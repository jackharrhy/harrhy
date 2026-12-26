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

structure OwnerTupleSpec where
  objType : String
  rel : String
  subjectType : String
  subjectCol : String
  deriving DecidableEq, Repr, BEq

inductive ArgRule where
  | nonEmptyString
  | trimmedDid
  | enumValues (values : List String) (optional : Bool := false) (authError : Bool := false)
  deriving DecidableEq, Repr, BEq

inductive ReadPolicy where
  | «public»
  | authenticated
  | operator
  | capability (objType : String) (rel : String) (objId : Option String := none)
  deriving DecidableEq, Repr, BEq

structure ViewPolicySpec where
  name : String
  policy : ReadPolicy
  deriving DecidableEq, Repr, BEq

structure ReadPolicyCatalog where
  id : String
  orbNodeId : String
  systemId : String
  viewPolicies : List ViewPolicySpec
  queryPolicies : List ViewPolicySpec := []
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
  ownerTuple : Option OwnerTupleSpec := none
  argRules : List (String × ArgRule) := []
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
      description := "Create or update a directory entity (company, group, education, person, product, project, or technology)"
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
      ownerTuple := some { objType := "job", rel := "entity", subjectType := "entity", subjectCol := "entity_id" }
      argRules :=
        [ ("job_status", .enumValues ["pending", "published", "hidden", "rejected", "blocked", "archived"] (optional := true)) ]
      invalidates := ["jobs"]
      writes := [upsert "jobs", { tableName := "orbit_tuples", effects := [.insert, .delete] }] }
  , { name := "moderateJob", group := "Jobs"
      description := "Transition a job status via the verified HarbourJob state machine"
      guardObjType := "job", guardRel := "moderate"
      kind := .custom
      scopeCol := some "job_id"
      invalidates := ["jobs"]
      writes :=
        [ { tableName := "jobs", effects := [.update] }
        , { tableName := "imported_records", effects := [.update] }
        ] }
  , { name := "deleteJob", group := "Jobs"
      description := "Permanently delete a job posting"
      guardObjType := "system", guardRel := "manage_jobs"
      kind := .delete "jobs" "job_id"
      ownerTuple := some { objType := "job", rel := "entity", subjectType := "entity", subjectCol := "entity_id" }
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
        [ ins "tags"
        , { tableName := "entity_tags", effects := [.insert, .delete] }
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
      description := "Apply an importer batch respecting HarbourJob no-resurrection"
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

    -- Governance & ReBAC (4)
  , { name := "grantRole", group := "Governance & ReBAC"
      description := "Delegate a Zanzibar role tuple (entity#admin can grant entity#moderator)"
      guardObjType := "entity", guardRel := "can_grant_moderator"
      kind := .custom
      scopeCol := some "entity_id"
      argRules :=
        [ ("entity_id", .nonEmptyString)
        , ("relation", .enumValues ["admin", "moderator"] (authError := true))
        , ("subject_did", .trimmedDid)
        ]
      invalidates := ["roles"]
      writes := [ins "orbit_tuples"] }
  , { name := "revokeRole", group := "Governance & ReBAC"
      description := "Revoke a Zanzibar role tuple"
      guardObjType := "entity", guardRel := "can_grant_moderator"
      kind := .custom
      scopeCol := some "entity_id"
      argRules :=
        [ ("entity_id", .nonEmptyString)
        , ("relation", .enumValues ["admin", "moderator"] (authError := true))
        , ("subject_did", .trimmedDid)
        ]
      invalidates := ["roles"]
      writes := [del "orbit_tuples"] }
  , { name := "grantCapability", group := "Governance & ReBAC"
      description := "Grant a site-wide capability (e.g. manage_events) to an organization userset or DID"
      guardObjType := "system", guardRel := "superadmin"
      kind := .custom
      argRules :=
        [ ("capability", .enumValues ["manage_entities", "manage_jobs", "manage_events", "manage_news", "manage_imports", "read_analytics"])
        , ("subject_type", .enumValues ["did", "entity"])
        , ("subject_id", .nonEmptyString)
        ]
      invalidates := ["roles"]
      writes := [ins "orbit_tuples"] }
  , { name := "revokeCapability", group := "Governance & ReBAC"
      description := "Revoke a site-wide capability from an organization userset or DID"
      guardObjType := "system", guardRel := "superadmin"
      kind := .custom
      argRules :=
        [ ("capability", .enumValues ["manage_entities", "manage_jobs", "manage_events", "manage_news", "manage_imports", "read_analytics"])
        , ("subject_type", .enumValues ["did", "entity"])
        , ("subject_id", .nonEmptyString)
        ]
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

/-- Canonical `PlowOrb` Mutation Catalog (Where the Plow).
    Covers `plow_live_vehicles`, `plow_subscribers`, `plow_campaigns`, and `orbit_tuples`
    while keeping `orbit_audit_log` append-only. Live ingestion is the single unaudited
    machine-to-machine write (it fires every few seconds per source). -/
def plowMutations : List MutationSpec :=
  [ -- Live board (1)
    { name := "ingestLiveSnapshot", group := "Live"
      description := "Replace one source's vehicles on the live board (PlowSourceOrb alarm push)"
      guardObjType := "system", guardRel := "ingest_live"
      kind := .custom
      invalidates := ["live"]
      audits := false
      writes := [upsert "plow_live_vehicles", del "plow_live_vehicles"] }

    -- Subscribers (5)
  , { name := "subscribe", group := "Subscribers"
      description := "Public double opt-in signup: create or re-request a pending subscription"
      guardObjType := "system", guardRel := "manage_subscribers"
      kind := .custom
      invalidates := ["subscribers"]
      writes := [upsert "plow_subscribers"] }
  , { name := "confirmSubscription", group := "Subscribers"
      description := "Public confirmation link: pending subscriber becomes confirmed"
      guardObjType := "system", guardRel := "manage_subscribers"
      kind := .custom
      invalidates := ["subscribers"]
      writes := [{ tableName := "plow_subscribers", effects := [.update] }] }
  , { name := "unsubscribe", group := "Subscribers"
      description := "Public unsubscribe link: subscriber becomes unsubscribed"
      guardObjType := "system", guardRel := "manage_subscribers"
      kind := .custom
      invalidates := ["subscribers"]
      writes := [{ tableName := "plow_subscribers", effects := [.update] }] }
  , { name := "importSubscribers", group := "Subscribers"
      description := "Import subscribers who consented on the legacy where-the-plow signup form"
      guardObjType := "system", guardRel := "manage_subscribers"
      kind := .custom
      invalidates := ["subscribers"]
      writes := [upsert "plow_subscribers"] }
  , { name := "deleteSubscriber", group := "Subscribers"
      description := "Permanently delete a subscriber record"
      guardObjType := "system", guardRel := "manage_subscribers"
      kind := .delete "plow_subscribers" "subscriber_id"
      invalidates := ["subscribers"]
      writes := [del "plow_subscribers"] }

    -- Campaigns (2)
  , { name := "draftCampaign", group := "Campaigns"
      description := "Create or edit a draft email campaign to confirmed subscribers"
      guardObjType := "system", guardRel := "send_campaigns"
      kind := .upsert "plow_campaigns" "campaign_id" ["campaign_state"]
      invalidates := ["campaigns"]
      writes := [upsert "plow_campaigns"] }
  , { name := "sendCampaign", group := "Campaigns"
      description := "Send a draft campaign through Nightmail via the verified PlowCampaign machine"
      guardObjType := "system", guardRel := "send_campaigns"
      kind := .custom
      invalidates := ["campaigns"]
      writes := [{ tableName := "plow_campaigns", effects := [.update] }] }

    -- Access (2)
  , { name := "grantPlowRole", group := "Access"
      description := "Delegate subscriber management or campaign sending to another DID"
      guardObjType := "system", guardRel := "superadmin"
      kind := .custom
      argRules :=
        [ ("did", .trimmedDid)
        , ("relation", .enumValues ["manage_subscribers", "send_campaigns"])
        ]
      invalidates := ["access"]
      writes := [ins "orbit_tuples"] }
  , { name := "revokePlowRole", group := "Access"
      description := "Revoke a delegated Where the Plow role"
      guardObjType := "system", guardRel := "superadmin"
      kind := .custom
      argRules :=
        [ ("did", .trimmedDid)
        , ("relation", .enumValues ["manage_subscribers", "send_campaigns"])
        ]
      invalidates := ["access"]
      writes := [del "orbit_tuples"] }
  ]

def harbourViewPolicies : List ViewPolicySpec :=
  [ { name := "entities", policy := .«public» }
  , { name := "directory", policy := .«public» }
  , { name := "jobs", policy := .«public» }
  , { name := "events", policy := .«public» }
  , { name := "news", policy := .«public» }
  , { name := "tags", policy := .«public» }
  , { name := "imports", policy := .capability "system" "manage_imports" (some "harbour") }
  , { name := "audit", policy := .authenticated }
  , { name := "roles", policy := .capability "system" "superadmin" (some "harbour") }
  ]

def harbourQueryPolicies : List ViewPolicySpec :=
  [ { name := "listEntities", policy := .«public» }
  , { name := "listJobs", policy := .«public» }
  , { name := "listEvents", policy := .«public» }
  , { name := "listNews", policy := .«public» }
  , { name := "listImportSources", policy := .capability "system" "manage_imports" (some "harbour") }
  , { name := "getCapabilities", policy := .authenticated }
  ]

def plowViewPolicies : List ViewPolicySpec :=
  [ { name := "live", policy := .«public» }
  , { name := "vehicles", policy := .«public» }
  , { name := "sources", policy := .«public» }
  , { name := "subscribers", policy := .capability "system" "manage_subscribers" (some "plow") }
  , { name := "campaigns", policy := .capability "system" "manage_subscribers" (some "plow") }
  , { name := "access", policy := .capability "system" "superadmin" (some "plow") }
  ]

def plowQueryPolicies : List ViewPolicySpec :=
  [ { name := "listLiveVehicles", policy := .«public» }
  , { name := "getCapabilities", policy := .authenticated }
  ]

def artbinViewPolicies : List ViewPolicySpec :=
  [ { name := "folders", policy := .«public» }
  , { name := "files", policy := .«public» }
  , { name := "tags", policy := .«public» }
  , { name := "stats", policy := .«public» }
  , { name := "admin", policy := .operator }
  , { name := "moderation", policy := .operator }
  ]

def artbinQueryPolicies : List ViewPolicySpec :=
  [ { name := "listFolders", policy := .«public» }
  , { name := "getFolder", policy := .«public» }
  , { name := "listFiles", policy := .«public» }
  , { name := "listFolderTreeFiles", policy := .«public» }
  , { name := "getFile", policy := .«public» }
  , { name := "listTags", policy := .«public» }
  , { name := "stats", policy := .«public» }
  , { name := "lucky", policy := .«public» }
  ]

def listsViewPolicies : List ViewPolicySpec :=
  [ { name := "lists", policy := .«public» }
  , { name := "subscriptions", policy := .capability "system" "manage_subscribers" (some "lists") }
  , { name := "campaigns", policy := .capability "system" "send_campaigns" (some "lists") }
  , { name := "access", policy := .capability "system" "superadmin" (some "lists") }
  , { name := "audit", policy := .authenticated }
  ]

def listsQueryPolicies : List ViewPolicySpec :=
  [ { name := "listLists", policy := .«public» }
  , { name := "getList", policy := .«public» }
  , { name := "capabilities", policy := .authenticated }
  , { name := "manageSnapshot", policy := .authenticated }
  ]

def siteViewPolicies : List ViewPolicySpec :=
  [ { name := "pages", policy := .authenticated }
  , { name := "assets", policy := .authenticated }
  , { name := "settings", policy := .authenticated }
  , { name := "members", policy := .authenticated }
  ]

def allReadPolicyCatalogs : List ReadPolicyCatalog :=
  [ { id := "harbour"
      orbNodeId := "do:HarbourOrbObject"
      systemId := "harbour"
      viewPolicies := harbourViewPolicies
      queryPolicies := harbourQueryPolicies }
  , { id := "plow"
      orbNodeId := "do:PlowOrbObject"
      systemId := "plow"
      viewPolicies := plowViewPolicies
      queryPolicies := plowQueryPolicies }
  , { id := "artbin"
      orbNodeId := "do:ArtbinOrbObject"
      systemId := "artbin"
      viewPolicies := artbinViewPolicies
      queryPolicies := artbinQueryPolicies }
  , { id := "lists"
      orbNodeId := "do:ListsOrbObject"
      systemId := "lists"
      viewPolicies := listsViewPolicies
      queryPolicies := listsQueryPolicies }
  , { id := "site"
      orbNodeId := "do:SiteOrbObject"
      systemId := "teacms"
      viewPolicies := siteViewPolicies }
  ]

structure MutationCatalog where
  id : String
  orbNodeId : String
  title : String
  summary : String
  mutations : List MutationSpec
  deriving DecidableEq, Repr, BEq

/-- Unified registry of all verified Orb mutation catalogs. -/
def allMutationCatalogs : List MutationCatalog :=
  [ { id := "harbour"
      orbNodeId := "do:HarbourOrbObject"
      title := "HarbourOrb"
      summary := "Every mutable table in `HarbourOrb` is covered, every Zanzibar guard exists in `harbourModel`, every mutation is audited, and `audit_log` is strictly append-only."
      mutations := harbourMutations }
  , { id := "teacms"
      orbNodeId := "do:SiteOrbObject"
      title := "SiteOrb (TeaCMS)"
      summary := "Every mutable table in `SiteOrb` is covered, every Zanzibar guard exists in `teacmsModel`, every mutation is audited, and `orbit_audit_log` is strictly append-only."
      mutations := teacmsMutations }
  , { id := "plow"
      orbNodeId := "do:PlowOrbObject"
      title := "PlowOrb"
      summary := "Every mutable `PlowOrb` table is covered, every guard exists in `plowModel`, `campaign_state` is locked to the verified machine, and every mutation except high-frequency live ingest is audited."
      mutations := plowMutations }
  ]

end HarrhyFormal.Data.Operations
