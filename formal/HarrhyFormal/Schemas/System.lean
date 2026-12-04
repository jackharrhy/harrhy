import HarrhyFormal.Core.Topology
import HarrhyFormal.Schemas.Orbit
import HarrhyFormal.Schemas.TeaCMS
import HarrhyFormal.Schemas.Telemetry
import HarrhyFormal.Schemas.Harbour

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

private def renderTableSection (domain : String) (ts : List (RelSchema String)) : String :=
  let rows := ts.map fun t =>
    s!"| `{t.name}` | {t.attrs.card} | {t.fds.length} | BCNF & 3NF |"
  s!"### {domain} ({ts.length} tables)\n\n| Table | Columns | FDs | Verified |\n|---|---:|---:|---|\n{String.intercalate "\n" rows}"

/-- Emits `formal/TOPOLOGY.md` directly from the Lean-verified system model. -/
def emitTopologyMarkdown : String :=
  let edgeLines := harrhyEdges.map fun e =>
    s!"  {mermaidId e.fromId} -->|\"{e.protocol}: {e.label}\"| {mermaidId e.toId}"
  let crossGraphLines := harrhyCrossDbRefs.map fun r =>
    s!"  {mermaidId r.fromOrb} -.->|\"{r.fromTable}.{r.fromCol}\"| {mermaidId r.toNodeId}"
  let crossRows := harrhyCrossDbRefs.map fun r =>
    s!"| `{r.fromOrb}` | `{r.fromTable}.{r.fromCol}` | `{r.toNodeId}` | {r.toDetail} | {r.note} |"
  String.intercalate "\n\n"
    [ "# Harrhy System Topology & Cross-SQLite Reference Map"
    , "> **AUTO-GENERATED** by `mise run formal` from `formal/HarrhyFormal/Schemas/System.lean`. All 31 SQLite tables (BCNF & 3NF), 19 Harbour FKs, 13 runtime edges, 16 cross-DB references, and zero-telemetry-loop invariants are machine-checked in Lean 4 + Mathlib."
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
    , "## 3. All 31 BCNF-Verified SQLite Tables"
    , renderTableSection "Orbit ReBAC (`packages/orbit`)" Orbit.tables
    , renderTableSection "TeaCMS & Hub Plugins (`apps/teacms`, `apps/hub`)" TeaCMS.tables
    , renderTableSection "Telemetry (`apps/telemetry`)" Telemetry.tables
    , renderTableSection "Harbour (`apps/hub`)" Harbour.tables
    ] ++ "\n"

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
