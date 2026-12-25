import HarrhyFormal.Data.Topology
import HarrhyFormal.Data.Machines
import HarrhyFormal.Data.Operations
import HarrhyFormal.Codegen.StateMachine
import HarrhyFormal.Data.Cameras
import HarrhyFormal.Data.Weather
import HarrhyFormal.Data.Streets
import HarrhyFormal.Data.Power
import HarrhyFormal.Data.Closures
import HarrhyFormal.Data.Transit

/-!
# System Topology Markdown & Telemetry Spec Codegen (100% Derived — Zero Hardcoded Mermaid)

Every ER edge in `formal/TOPOLOGY.md` is derived directly from typed,
Lean-verified `TableRelSpec` records in `Data/*.lean`.
-/

namespace HarrhyFormal.Codegen.Topology

open HarrhyFormal.Data
open HarrhyFormal.Data.Topology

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

private def renderErRel (r : TableRelSpec) : String :=
  let arrow := match r.cardinality with
    | .oneToMany => "||--o{"
    | .oneToOne => "||--o|"
    | .manyToMany => "}o--o{"
  s!"    {r.toTable.toUpper} {arrow} {r.fromTable.toUpper} : \"{r.label}\""

private def renderDomainSection (domain : String) (specs : List TableSpec)
    (rels : List TableRelSpec) : String :=
  let erBody := String.intercalate "\n" (specs.map renderErEntity ++ rels.map renderErRel)
  let details := String.intercalate "\n\n" (specs.map renderTableDetail)
  s!"### {domain} ({specs.length} tables — BCNF verified)\n\n```mermaid\nerDiagram\n{erBody}\n```\n\n{details}"

private def renderMachineSection (m : MachineSpec) : String :=
  s!"### {m.name}\n\n- **Owning Orb:** `{m.ownerOrb}`\n- **Governs:** `{m.governsTable}`\n- **Initial State:** `{m.initialState}`\n\n{Codegen.StateMachine.emitMermaid m}"

def emitTopologyMarkdown : String :=
  let edgeLines := harrhyEdges.map fun e =>
    s!"  {mermaidId e.fromId} -->|\"{e.protocol}: {e.label}\"| {mermaidId e.toId}"
  let crossGraphLines := harrhyCrossDbRefs.map fun r =>
    s!"  {mermaidId r.fromOrb} -.->|\"{r.fromTable}.{r.fromCol}\"| {mermaidId r.toNodeId}"
  let crossRows := harrhyCrossDbRefs.map fun r =>
    s!"| `{r.fromOrb}` | `{r.fromTable}.{r.fromCol}` | `{r.toNodeId}` | {r.toDetail} | {r.note} |"
  let allTables :=
    Data.Orbit.tableSpecs ++ Data.TeaCMS.allTableSpecs ++ Data.Telemetry.tableSpecs ++
    Data.Harbour.tableSpecs ++ Data.Plow.tableSpecs ++ Data.Plow.sourceTableSpecs ++ Data.Cameras.cameraTableSpecs ++
    Data.Weather.weatherTableSpecs ++ Data.Streets.streetsTableSpecs ++ Data.Power.powerTableSpecs ++ Data.Closures.closuresTableSpecs ++ Data.Transit.transitTableSpecs ++
    Data.Fire.tableSpecs
  let allRels :=
    Data.Orbit.relations ++ Data.TeaCMS.relations ++ Data.Telemetry.relations ++
    Data.Harbour.relations ++ Data.Plow.relations ++ Data.Plow.sourceRelations ++ Data.Cameras.cameraRelations ++
    Data.Weather.weatherRelations ++ Data.Streets.streetsRelations ++ Data.Power.powerRelations ++ Data.Closures.closuresRelations ++ Data.Transit.transitRelations ++
    Data.Fire.relations
  let sections :=
    [ "# Harrhy System Topology & Canonical Schema Catalog"
    , s!"> **AUTO-GENERATED** by `mise run formal` from pure Lean 4 Core (`formal/HarrhyFormal/`). All {allTables.length} SQLite tables (BCNF), {allRels.length} typed intra-Orb relationships (`SqlType`-matched), {harrhyEdges.length} runtime edges, {harrhyCrossDbRefs.length} ownership-checked cross-DB refs, transitive zero-telemetry-loop, universal `∀ tuples` Zanzibar ReBAC proofs, and {Data.Machines.allMachines.length} domain state machines are machine-checked with zero `sorry`s."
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
    , "Each Durable Object Orb owns its own isolated SQLite database. Every reference below is verified against explicit Orb → Table ownership:"
    , "```mermaid\nflowchart LR\n" ++ String.intercalate "\n" crossGraphLines ++ "\n```"
    , "| Source Orb | Table.Column | Target Node | Target Reference | Purpose |\n|---|---|---|---|---|\n" ++
        String.intercalate "\n" crossRows
    , s!"## 3. All {allTables.length} BCNF-Verified SQLite Tables (Full Schemas & Derived ER Diagrams)"
    , renderDomainSection "Orbit ReBAC (`packages/orbit`)" Data.Orbit.tableSpecs Data.Orbit.relations
    , renderDomainSection "TeaCMS & Hub Plugins (`apps/teacms`, `apps/hub`)" Data.TeaCMS.allTableSpecs Data.TeaCMS.relations
    , renderDomainSection "Telemetry (`apps/telemetry`)" Data.Telemetry.tableSpecs Data.Telemetry.relations
    , renderDomainSection "Harbour (`apps/hub`)" Data.Harbour.tableSpecs Data.Harbour.relations
    , renderDomainSection "Where the Plow: PlowOrb (`apps/hub`)" Data.Plow.tableSpecs Data.Plow.relations
    , renderDomainSection "Where the Plow: PlowSourceOrb (`apps/hub`)" Data.Plow.sourceTableSpecs Data.Plow.sourceRelations
    , renderDomainSection "CameraOrb (`apps/hub`)" Data.Cameras.cameraTableSpecs Data.Cameras.cameraRelations
    , renderDomainSection "WeatherOrb (`apps/hub`)" Data.Weather.weatherTableSpecs Data.Weather.weatherRelations
    , renderDomainSection "StreetsOrb (`apps/hub`)" Data.Streets.streetsTableSpecs Data.Streets.streetsRelations
    , renderDomainSection "PowerOrb (`apps/hub`)" Data.Power.powerTableSpecs Data.Power.powerRelations
    , renderDomainSection "FireOrb (`apps/hub`)" Data.Fire.tableSpecs Data.Fire.relations
    , renderDomainSection "ClosuresOrb (`apps/hub`)" Data.Closures.closuresTableSpecs Data.Closures.closuresRelations
    , renderDomainSection "TransitOrb (`apps/hub`)" Data.Transit.transitTableSpecs Data.Transit.transitRelations
    , "## 4. Verified Domain State Machines"
    , "Every high-value lifecycle state machine is declared in `Data/Machines.lean`, proved in `Proofs/StateMachines.lean`, and emitted to TypeScript (`*.machine.gen.ts`)."
    ] ++ (Data.Machines.allMachines.map renderMachineSection) ++
    [ "## 5. Verified `HarbourOrb` Mutation Catalog (" ++ toString Data.Operations.harbourMutations.length ++ " Operations)"
    , "Every mutable table in `HarbourOrb` is covered, every Zanzibar guard exists in `harbourModel`, every mutation is audited, and `audit_log` is strictly append-only."
    , "| Operation | Group | Zanzibar Guard | Tables Written | Audited |\n|---|---|---|---|---|\n" ++
        String.intercalate "\n" (Data.Operations.harbourMutations.map fun op =>
          let tables := String.intercalate ", " (op.writes.map fun w => s!"`{w.tableName}`")
          s!"| `{op.name}` | {op.group} | `{op.guardObjType}#{op.guardRel}` | {tables} | {op.audits} |")
    , "## 6. Verified `PlowOrb` Mutation Catalog (" ++ toString Data.Operations.plowMutations.length ++ " Operations)"
    , "Every mutable `PlowOrb` table is covered, every guard exists in `plowModel`, `campaign_state` is locked to the verified machine, and every mutation except high-frequency live ingest is audited."
    , "| Operation | Group | Zanzibar Guard | Tables Written | Audited |\n|---|---|---|---|---|\n" ++
        String.intercalate "\n" (Data.Operations.plowMutations.map fun op =>
          let tables := String.intercalate ", " (op.writes.map fun w => s!"`{w.tableName}`")
          s!"| `{op.name}` | {op.group} | `{op.guardObjType}#{op.guardRel}` | {tables} | {op.audits} |")
    , "## 7. Verified Silicon Harbour Entity-Kind Access Matrix"
    , "Granting access to an entity implies a fixed capability profile determined by its kind (proven in `Proofs/Zanzibar.lean`; affiliation edges never escalate edit rights)."
    , "| Entity Kind | Edit Self | Direct Publish | Jobs | Events | News | Affiliations | Manage Companies | Review Member Jobs | Team |\n|---|---|---|---|---|---|---|---|---|---|\n" ++
        String.intercalate "\n" (Data.Harbour.entityAccessPolicies.map fun p =>
          let yn (v : Bool) := if v then "Yes" else "No"
          s!"| `{p.slug}` ({p.label}) | {yn p.editSelf} | {yn p.directPublish} | {yn p.manageJobs} | {yn p.manageEvents} | {yn p.manageNews} | {yn p.manageAffiliations} | {yn p.manageCompanies} | {yn p.reviewMemberJobs} | {yn p.manageTeam} |")
    ]
  String.intercalate "\n\n" sections ++ "\n"

def emitTelemetryTopologySpecTs : String :=
  let nodeLines := harrhyNodes.map fun n =>
    s!"  \{ id: \"{n.id}\", label: \"{n.label}\", tier: \"{n.tier.label}\" },"
  let edgeLines := harrhyEdges.map fun e =>
    s!"  \{ from: \"{e.fromId}\", to: \"{e.toId}\", protocol: \"{e.protocol}\", label: \"{e.label}\" },"
  String.intercalate "\n"
    [ "// AUTO-GENERATED by `mise run formal` from `formal/HarrhyFormal/Data/Topology.lean`."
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

private def escapeTsTemplate (s : String) : String :=
  s.replace "\\" "\\\\" |>.replace "`" "\\`" |>.replace "${" "\\${"

def emitHarbourDiagramsTs : String :=
  let erBody := String.intercalate "\n"
    (Data.Harbour.tableSpecs.map renderErEntity ++ Data.Harbour.relations.map renderErRel)
  let erMermaid := s!"erDiagram\n{erBody}"
  let m := Data.Machines.harbourJobMachine
  let smLines :=
    [ s!"    [*] --> {m.initialState}" ] ++
    (m.transitions.map fun t => s!"    {t.fromState} --> {t.toState}: {t.event}")
  let smMermaid := s!"stateDiagram-v2\n{String.intercalate "\n" smLines}"
  String.intercalate "\n"
    [ "// AUTO-GENERATED by `mise run formal` from `formal/HarrhyFormal/`."
    , "// Do not hand-edit — edit Lean specs in `formal/HarrhyFormal/Data/` and run `mise run formal`."
    , ""
    , "export const HARBOUR_FORMAL_STATS = {"
    , s!"  tableCount: {Data.Harbour.tableSpecs.length},"
    , s!"  relationCount: {Data.Harbour.relations.length},"
    , s!"  mutationCount: {Data.Operations.harbourMutations.length},"
    , s!"  jobStateCount: {m.states.length},"
    , s!"  jobTransitionCount: {m.transitions.length},"
    , "} as const;"
    , ""
    , s!"export const HARBOUR_ER_MERMAID = `{escapeTsTemplate erMermaid}`;"
    , ""
    , s!"export const HARBOUR_JOB_MACHINE_MERMAID = `{escapeTsTemplate smMermaid}`;"
    , ""
    ]

end HarrhyFormal.Codegen.Topology
