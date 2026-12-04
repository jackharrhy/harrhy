import HarrhyFormal.Core.Topology
import HarrhyFormal.Core.StateMachine
import HarrhyFormal.Schemas.Orbit
import HarrhyFormal.Schemas.TeaCMS
import HarrhyFormal.Schemas.Telemetry
import HarrhyFormal.Schemas.Harbour
import HarrhyFormal.Machines.HarbourJob
import HarrhyFormal.Machines.TeaCMSPage
import HarrhyFormal.Machines.TelemetryGear
import HarrhyFormal.Machines.OrbitWatch
import HarrhyFormal.Machines.Plugins

/-!
# Harrhy System Topology, Cross-SQLite Logical Foreign Keys & Generators

Machine-verifies the entire distributed architecture across all 31 SQLite tables
and emits:
1. `formal/TOPOLOGY.md` (Mermaid system architecture + cross-SQLite reference maps + table inventory)
2. `apps/telemetry/src/topology-spec.gen.ts` (canonical nodes, tiers, and expected edges for Telemetry)
-/

namespace HarrhyFormal.Schemas.System

open HarrhyFormal
open HarrhyFormal.Topology

def allMonorepoTables : List (RelSchema String) :=
  Orbit.tables ++ TeaCMS.tables ++ Telemetry.tables ++ Harbour.tables

def allMonorepoMachines : List StateMachine.MachineSpec :=
  [ Machines.HarbourJob.machine
  , Machines.TeaCMSPage.machine
  , Machines.TelemetryGear.machine
  , Machines.OrbitWatch.machine
  , Machines.Plugins.contactFormMachine
  , Machines.Plugins.guestbookMachine
  ]

theorem all_machines_valid : allMonorepoMachines.all StateMachine.isValid = true := by decide

def harrhyNodes : List ServiceNode :=
  [ { id := "edge", label := "Cloudflare / Caddy Edge", tier := .edge }
  , { id := "hub", label := "Hub Worker (TeaCMS + Harbour + Auth)", tier := .app }
  , { id := "telemetry", label := "Telemetry Worker (OTLP + Studio)", tier := .app }
  , { id := "do:SiteOrbObject", label := "SiteOrb (TeaCMS)", tier := .orb, sqliteScope := some "per-site DO SQLite" }
  , { id := "do:ContactFormOrbObject", label := "ContactFormOrb", tier := .orb, sqliteScope := some "per-site plugin DO SQLite" }
  , { id := "do:GuestbookOrbObject", label := "GuestbookOrb", tier := .orb, sqliteScope := some "per-site plugin DO SQLite" }
  , { id := "do:HarbourOrbObject", label := "HarbourOrb (Silicon Harbour)", tier := .orb, sqliteScope := some "singleton DO SQLite" }
  , { id := "do:AuthStoreOrbObject", label := "AuthStoreOrb (OAuth + Magic Links)", tier := .orb, sqliteScope := some "singleton DO SQLite" }
  , { id := "do:TelemetryOrbObject", label := "TelemetryOrb", tier := .orb, sqliteScope := some "singleton DO SQLite" }
  , { id := "r2:site_media", label := "R2 Media Buckets (per-site + Harbour PDFs)", tier := .storage }
  , { id := "r2:telemetry_archives", label := "R2 Telemetry NDJSON.gz Archives", tier := .storage }
  , { id := "atproto:pds", label := "ATProto PDS & Spaces (DIDs + Public/Private Records)", tier := .external }
  , { id := "ext:nightmail", label := "nightmail.dev (Magic Links & Newsletters)", tier := .external }
  ]

def harrhyEdges : List ServiceEdge :=
  [ { fromId := "edge", toId := "hub", protocol := "http", label := "SSR, API, RSS, MCP, Cap'n Web WS" }
  , { fromId := "edge", toId := "telemetry", protocol := "http", label := "Studio UI, OTLP /v1/logs, Cap'n Web WS" }
  , { fromId := "hub", toId := "do:SiteOrbObject", protocol := "do_rpc", label := "TeaCMS pages, assets, members" }
  , { fromId := "hub", toId := "do:ContactFormOrbObject", protocol := "do_rpc", label := "Contact submissions" }
  , { fromId := "hub", toId := "do:GuestbookOrbObject", protocol := "do_rpc", label := "Guestbook entries" }
  , { fromId := "hub", toId := "do:HarbourOrbObject", protocol := "do_rpc", label := "Jobs, orgs, events, news, ReBAC, audit" }
  , { fromId := "hub", toId := "do:AuthStoreOrbObject", protocol := "do_rpc", label := "Sessions, invite magic links, DID map" }
  , { fromId := "hub", toId := "r2:site_media", protocol := "r2", label := "Site uploads, logos, job PDFs, covers" }
  , { fromId := "hub", toId := "atproto:pds", protocol := "atproto", label := "OAuth, public blog sync, Spaces mirror" }
  , { fromId := "hub", toId := "ext:nightmail", protocol := "nightmail", label := "Transactional magic-link emails" }
  , { fromId := "hub", toId := "telemetry", protocol := "otlp", label := "Wide-event OTLP logs & spans" }
  , { fromId := "telemetry", toId := "do:TelemetryOrbObject", protocol := "do_rpc", label := "Hot SQLite ingest, rollups, policies" }
  , { fromId := "do:TelemetryOrbObject", toId := "r2:telemetry_archives", protocol := "r2", label := "Hourly gzipped NDJSON archival" }
  ]

def harrhyCrossDbRefs : List CrossDbRef :=
  [ -- Cross-Orb SQLite references
    { fromOrb := "do:TelemetryOrbObject", fromTable := "telemetry_events", fromCol := "site_id"
      toNodeId := "do:SiteOrbObject", toDetail := "DO instance key (siteId)", note := "Links wide events to a TeaCMS site" }
  , { fromOrb := "do:TelemetryOrbObject", fromTable := "analytics_hourly", fromCol := "site_id"
      toNodeId := "do:SiteOrbObject", toDetail := "DO instance key (siteId)", note := "Hourly pageview/vital rollup per site" }
  , { fromOrb := "do:TelemetryOrbObject", fromTable := "analytics_daily_totals", fromCol := "site_id"
      toNodeId := "do:SiteOrbObject", toDetail := "DO instance key (siteId)", note := "Daily unique visitor totals per site" }
    -- ATProto DID identity links across separate SQLite DBs
  , { fromOrb := "do:SiteOrbObject", fromTable := "site_members", fromCol := "did"
      toNodeId := "atproto:pds", toDetail := "ATProto DID (did:plc:...)", note := "Site RBAC member identity" }
  , { fromOrb := "do:SiteOrbObject", fromTable := "site_pages", fromCol := "published_uri"
      toNodeId := "atproto:pds", toDetail := "at:// public record URI", note := "Mirrored public blog entry" }
  , { fromOrb := "do:SiteOrbObject", fromTable := "site_pages", fromCol := "space_uri"
      toNodeId := "atproto:pds", toDetail := "ATProto Space private record URI", note := "Mirrored private draft" }
  , { fromOrb := "do:HarbourOrbObject", fromTable := "orbit_tuples", fromCol := "subject_id"
      toNodeId := "atproto:pds", toDetail := "ATProto DID (when subject_type='did')", note := "Mini-Zanzibar principal identity" }
  , { fromOrb := "do:HarbourOrbObject", fromTable := "audit_log", fromCol := "actor_did"
      toNodeId := "atproto:pds", toDetail := "ATProto DID", note := "Moderation & mutation actor trail" }
  , { fromOrb := "do:HarbourOrbObject", fromTable := "organization_affiliations", fromCol := "verified_by"
      toNodeId := "atproto:pds", toDetail := "ATProto DID", note := "Who verified an org affiliation" }
  , { fromOrb := "do:HarbourOrbObject", fromTable := "partner_policies", fromCol := "updated_by"
      toNodeId := "atproto:pds", toDetail := "ATProto DID", note := "Who toggled a partner flood lever" }
  , { fromOrb := "do:TelemetryOrbObject", fromTable := "telemetry_events", fromCol := "actor_did"
      toNodeId := "atproto:pds", toDetail := "ATProto DID", note := "Request actor correlation in traces" }
    -- R2 Object Storage keys across separate SQLite DBs
  , { fromOrb := "do:SiteOrbObject", fromTable := "site_assets", fromCol := "r2_key"
      toNodeId := "r2:site_media", toDetail := "R2 object key", note := "Uploaded TeaCMS site asset" }
  , { fromOrb := "do:HarbourOrbObject", fromTable := "organizations", fromCol := "org_logo_r2_key"
      toNodeId := "r2:site_media", toDetail := "R2 object key", note := "Organization logo image" }
  , { fromOrb := "do:HarbourOrbObject", fromTable := "jobs", fromCol := "pdf_r2_key"
      toNodeId := "r2:site_media", toDetail := "R2 object key", note := "Manually uploaded job description PDF" }
  , { fromOrb := "do:HarbourOrbObject", fromTable := "events", fromCol := "cover_r2_key"
      toNodeId := "r2:site_media", toDetail := "R2 object key", note := "Event cover image" }
  , { fromOrb := "do:TelemetryOrbObject", fromTable := "telemetry_archives", fromCol := "key"
      toNodeId := "r2:telemetry_archives", toDetail := "R2 NDJSON.gz object key", note := "Archived wide-event batch" }
  ]

/-- Machine-checked proof: all 13 topology edges connect valid, distinct nodes. -/
theorem system_edges_valid : edgesValid harrhyNodes harrhyEdges = true := by decide

/-- Machine-checked proof: every state machine's owning Orb is a declared system node. -/
theorem all_machines_have_valid_owner_orb :
    allMonorepoMachines.all (fun m => hasNode harrhyNodes m.ownerOrb) = true := by decide

/-- Machine-checked proof: Telemetry never calls back into Hub or Edge. -/
theorem system_no_telemetry_loop : noTelemetryFeedbackLoop harrhyEdges = true := by decide

set_option maxRecDepth 4096 in
/-- Machine-checked proof: all 16 cross-SQLite / cross-boundary references point from
    real BCNF-verified columns to declared system nodes. -/
theorem system_cross_db_refs_valid :
    crossDbRefsValid allMonorepoTables harrhyNodes harrhyCrossDbRefs = true := by decide

private def mermaidId (s : String) : String :=
  s.replace ":" "_" |>.replace "-" "_" |>.replace "." "_"

private def renderTierSubgraph (tier : NodeTier) (title : String) : String :=
  let ns := harrhyNodes.filter (·.tier == tier)
  let lines := ns.map fun n => s!"    {mermaidId n.id}[\"{n.label}\"]"
  s!"  subgraph {title}\n{String.intercalate "\n" lines}\n  end"

private def sqlTypeLabel : SqlType → String
  | .text => "TEXT"
  | .integer => "INTEGER"
  | .real => "REAL"

private def renderColumnRow (spec : TableSpec) (col : ColumnSpec) : String :=
  let isPk := spec.pk.contains col.name
  let isUk := spec.uniqueCols.contains col.name
  let flags : List String :=
    (if isPk then ["PK"] else []) ++
    (if isUk then ["UNIQUE"] else []) ++
    (if !isPk && col.notNull then ["NOT NULL"] else [])
  let flagStr := if flags.isEmpty then "nullable" else String.intercalate ", " flags
  let defStr := match col.defaultVal with
    | some v => s!"`{v}`"
    | none => "—"
  let tsStr := match col.tsType with
    | some t => s!" (`{t}`)"
    | none => ""
  s!"| `{col.name}` | `{sqlTypeLabel col.sqlType}`{tsStr} | {flagStr} | {defStr} |"

private def renderTableDetail (spec : TableSpec) : String :=
  let rows := spec.columns.map (renderColumnRow spec)
  let pkLine := String.intercalate ", " (spec.pk.map fun c => s!"`{c}`")
  let idxLine :=
    if spec.indexes.isEmpty then ""
    else
      let idxs := spec.indexes.map fun idx =>
        s!"`{idx.name}` ({String.intercalate ", " idx.columns})"
      s!"  \nIndexes: {String.intercalate "; " idxs}"
  s!"#### `{spec.name}` (PK: {pkLine}){idxLine}\n\n| Column | Type | Constraints | Default |\n|---|---|---|---|\n{String.intercalate "\n" rows}"

private def renderErEntity (spec : TableSpec) : String :=
  let colLines := spec.columns.map fun c =>
    let keyTag :=
      if spec.pk.contains c.name then " PK"
      else if spec.uniqueCols.contains c.name then " UK"
      else ""
    s!"        {sqlTypeLabel c.sqlType} {c.name}{keyTag}"
  s!"    {spec.name.toUpper} \{\n{String.intercalate "\n" colLines}\n    }"

private def renderDomainSection (domain : String) (specs : List TableSpec)
    (extraErEdges : List String := []) : String :=
  let erBody := String.intercalate "\n" (specs.map renderErEntity ++ extraErEdges)
  let details := String.intercalate "\n\n" (specs.map renderTableDetail)
  s!"### {domain} ({specs.length} tables — BCNF & 3NF verified)\n\n```mermaid\nerDiagram\n{erBody}\n```\n\n{details}"

private def renderMachineSection (m : StateMachine.MachineSpec) : String :=
  let invLines := m.invariants.map fun inv => s!"- {inv}"
  s!"### {m.name}\n\n- **Owning Orb:** `{m.ownerOrb}`\n- **Governs:** `{m.governsTable}`\n- **Initial State:** `{m.initialState}`\n\n{StateMachine.emitMermaid m}\n\n**Verified invariants:**\n{String.intercalate "\n" invLines}"

/-- Emits `formal/TOPOLOGY.md` directly from the Lean-verified system model. -/
def emitTopologyMarkdown : String :=
  let edgeLines := harrhyEdges.map fun e =>
    s!"  {mermaidId e.fromId} -->|\"{e.protocol}: {e.label}\"| {mermaidId e.toId}"
  let crossGraphLines := harrhyCrossDbRefs.map fun r =>
    s!"  {mermaidId r.fromOrb} -.->|\"{r.fromTable}.{r.fromCol}\"| {mermaidId r.toNodeId}"
  let crossRows := harrhyCrossDbRefs.map fun r =>
    s!"| `{r.fromOrb}` | `{r.fromTable}.{r.fromCol}` | `{r.toNodeId}` | {r.toDetail} | {r.note} |"
  let orbitErEdges : List String :=
    [ "    ORBIT_TUPLES ||--o{ ORBIT_AUDIT_LOG : \"scopes_audit_visibility\""
    ]
  let teacmsErEdges : List String :=
    [ "    SITE_MEMBERS ||--o{ SITE_PAGES : \"authors_and_edits\""
    , "    SITE_PAGES }o--o{ SITE_ASSETS : \"embeds_r2_assets\""
    ]
  let telemetryErEdges : List String :=
    [ "    SOURCE_POLICIES ||--o{ TELEMETRY_EVENTS : \"governs_service_gear\""
    , "    TELEMETRY_META ||--o{ TELEMETRY_EVENTS : \"tracks_last_archived_rowid\""
    , "    TELEMETRY_EVENTS }o--o{ TELEMETRY_ARCHIVES : \"flushed_to_r2_ndjson_gz\""
    , "    TELEMETRY_EVENTS }o--o{ ANALYTICS_HOURLY : \"rolls_up_pageviews_and_vitals\""
    , "    TELEMETRY_EVENTS }o--o{ ANALYTICS_DAILY_VISITORS : \"dedupes_daily_visitor_hash\""
    , "    ANALYTICS_DAILY_VISITORS }o--|| ANALYTICS_DAILY_TOTALS : \"increments_uniques_per_day_site\""
    ]
  let harbourErEdges : List String :=
    [ "    ORGANIZATIONS ||--o{ ORGANIZATION_AFFILIATIONS : \"member\""
    , "    ORGANIZATIONS ||--o{ ORGANIZATION_AFFILIATIONS : \"parent\""
    , "    ORGANIZATIONS ||--o| PARTNER_POLICIES : \"governs\""
    , "    ORGANIZATIONS ||--o{ JOBS : \"posts\""
    , "    ORGANIZATIONS ||--o{ EVENTS : \"organizes\""
    , "    ORGANIZATIONS ||--o{ NEWS_ITEMS : \"publishes\""
    , "    ORGANIZATIONS ||--o{ PROJECTS : \"owns\""
    , "    PEOPLE ||--o{ PROJECTS : \"creates\""
    , "    ORGANIZATIONS ||--o{ IMPORT_SOURCES : \"scraped_by\""
    , "    IMPORT_SOURCES ||--o{ IMPORTED_RECORDS : \"tracks\""
    , "    ORGANIZATIONS ||--o{ AUDIT_LOG : \"scoped_to\""
    , "    ORGANIZATIONS ||--o{ ORG_TAGS : \"tagged\""
    , "    JOBS ||--o{ JOB_TAGS : \"tagged\""
    , "    EVENTS ||--o{ EVENT_TAGS : \"tagged\""
    , "    NEWS_ITEMS ||--o{ NEWS_TAGS : \"tagged\""
    , "    TAGS ||--o{ ORG_TAGS : \"in\""
    , "    TAGS ||--o{ JOB_TAGS : \"in\""
    , "    TAGS ||--o{ EVENT_TAGS : \"in\""
    , "    TAGS ||--o{ NEWS_TAGS : \"in\""
    ]
  let sections :=
    [ "# Harrhy System Topology & Canonical Schema Catalog"
    , "> **AUTO-GENERATED** by `mise run formal` from `formal/HarrhyFormal/Schemas/System.lean`. All 31 SQLite tables (BCNF & 3NF), 19 Harbour FKs, 13 runtime edges, 16 cross-DB references, 6 business-logic state machines, and zero-telemetry-loop invariants are machine-checked in Lean 4 + Mathlib."
    , "## 1. Runtime Service & Durable Object Topology"
    , "```mermaid\nflowchart LR\n" ++
        String.intercalate "\n"
          [ renderTierSubgraph .edge "Edge"
          , renderTierSubgraph .app "Workers"
          , renderTierSubgraph .orb "Durable_Object_Orbs"
          , renderTierSubgraph .storage "Object_Storage"
          , renderTierSubgraph .external "External"
          ] ++ "\n" ++ String.intercalate "\n" edgeLines ++ "\n```"
    , "## 2. Cross-SQLite & Cross-Boundary Logical Foreign Keys"
    , "Each Durable Object Orb owns its own isolated SQLite database. These are every verified reference that crosses a SQLite boundary (into another Orb, R2, or ATProto PDS):"
    , "```mermaid\nflowchart LR\n" ++ String.intercalate "\n" crossGraphLines ++ "\n```"
    , "| Source Orb | Table.Column | Target Node | Target Reference | Purpose |\n|---|---|---|---|---|\n" ++
        String.intercalate "\n" crossRows
    , "## 3. All 31 BCNF-Verified SQLite Tables (Full Schemas & ER Diagrams)"
    , renderDomainSection "Orbit ReBAC (`packages/orbit`)" Orbit.tableSpecs orbitErEdges
    , renderDomainSection "TeaCMS & Hub Plugins (`apps/teacms`, `apps/hub`)" TeaCMS.allTableSpecs teacmsErEdges
    , renderDomainSection "Telemetry (`apps/telemetry`)" Telemetry.tableSpecs telemetryErEdges
    , renderDomainSection "Harbour (`apps/hub`)" Harbour.tableSpecs harbourErEdges
    , "## 4. All 6 Verified Business-Logic State Machines"
    , "Every state machine across `harrhy` is defined once in Lean 4 (`formal/HarrhyFormal/Machines/`), proved against its safety invariants, and emitted to TypeScript (`*.machine.gen.ts`)."
    ] ++ (allMonorepoMachines.map renderMachineSection)
  String.intercalate "\n\n" sections ++ "\n"

/-- Emits `apps/telemetry/src/topology-spec.gen.ts` for Telemetry's live topology graph. -/
def emitTelemetryTopologySpecTs : String :=
  let nodeLines := harrhyNodes.map fun n =>
    s!"  \{ id: \"{n.id}\", label: \"{n.label}\", tier: \"{n.tier.label}\" },"
  let edgeLines := harrhyEdges.map fun e =>
    s!"  \{ from: \"{e.fromId}\", to: \"{e.toId}\", protocol: \"{e.protocol}\", label: \"{e.label}\" },"
  String.intercalate "\n"
    [ "// AUTO-GENERATED by `mise run formal` from `formal/HarrhyFormal/Schemas/System.lean`."
    , "// Do not hand-edit — edit the Lean 4 canonical system topology and run `mise run formal`."
    , ""
    , "type CanonicalNodeTier = \"edge\" | \"app\" | \"orb\" | \"storage\" | \"external\";"
    , ""
    , "export interface CanonicalTopologyNode {"
    , "  readonly id: string;"
    , "  readonly label: string;"
    , "  readonly tier: CanonicalNodeTier;"
    , "}"
    , ""
    , "export interface CanonicalTopologyEdge {"
    , "  readonly from: string;"
    , "  readonly to: string;"
    , "  readonly protocol: string;"
    , "  readonly label: string;"
    , "}"
    , ""
    , "export const CANONICAL_TOPOLOGY_NODES: readonly CanonicalTopologyNode[] = ["
    ] ++ "\n" ++ String.intercalate "\n" nodeLines ++ "\n];\n\n" ++
    "export const CANONICAL_TOPOLOGY_EDGES: readonly CanonicalTopologyEdge[] = [\n" ++
    String.intercalate "\n" edgeLines ++ "\n];\n"

end HarrhyFormal.Schemas.System
