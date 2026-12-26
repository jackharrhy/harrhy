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
    , renderDomainSection "TeaCMS & Hub Plugins (`packages/teacms`, `apps/hub`)" Data.TeaCMS.allTableSpecs Data.TeaCMS.relations
    , renderDomainSection "Telemetry (`apps/infra`)" Data.Telemetry.tableSpecs Data.Telemetry.relations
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

/-- Node ids as a type, so a logged `peer.service` can only name a real node. -/
def emitTopologyIdsTs : String :=
  let ids := harrhyNodes.map fun n => s!"  \"{n.id}\","
  String.intercalate "\n"
    ([ "// AUTO-GENERATED by `mise run formal` from `formal/HarrhyFormal/Data/Topology.lean`."
     , "// Do not hand-edit."
     , ""
     , "export const TOPOLOGY_NODE_IDS = [" ] ++ ids ++
     [ "] as const;"
     , ""
     , "export type TopologyNodeId = (typeof TOPOLOGY_NODE_IDS)[number];"
     , "" ])

private def tsStr (s : String) : String := "\"" ++ s ++ "\""

private def tsList (xs : List String) : String :=
  "[" ++ String.intercalate ", " (xs.map tsStr) ++ "]"

/-- `-7387` → `"-73.87"`. -/
private def e2 (n : Int) : String :=
  let a := n.natAbs
  let frac := toString (a % 100)
  (if n < 0 then "-" else "") ++ toString (a / 100) ++ "." ++ (if frac.length < 2 then "0" ++ frac else frac)

/-- Systemd unit for a workerd service (`hub` or `infra`) on `bowring`. -/
def emitWorkerdUnit (app label : String) (port : Nat) : String :=
  String.intercalate "\n"
    [ "# AUTO-GENERATED by `mise run formal` from `formal/HarrhyFormal/Data/Hosts.lean`."
    , "# Do not hand-edit."
    , ""
    , "[Unit]"
    , s!"Description={label} (workerd)"
    , "After=network-online.target"
    , "Wants=network-online.target"
    , ""
    , "[Service]"
    , "Type=simple"
    , "User=jack"
    , s!"WorkingDirectory=/srv/harrhy/{app}/current"
    , s!"RuntimeDirectory=harrhy-{app}"
    , "RuntimeDirectoryMode=0700"
    , s!"ExecStart=/usr/local/bin/harrhy-run {app} {port}"
    , "TimeoutStopSec=3s"
    , "Restart=on-failure"
    , "RestartSec=2"
    , "NoNewPrivileges=true"
    , "ProtectSystem=strict"
    , s!"ReadWritePaths={Hosts.dataRoot}/{app}"
    , ""
    , "[Install]"
    , "WantedBy=multi-user.target"
    , "" ]

/-- R2 bucket placement table for `apps/hub` (VPS default vs remote VersityGW S3). -/
def emitHubBucketsTs : String :=
  let rows := Hosts.hubBuckets.map fun b =>
    s!"  \{ binding: {tsStr b.binding}, bucketName: {tsStr b.bucketName}, nodeId: {tsStr b.nodeId}, tier: {tsStr b.tier.label} },"
  let remoteEntries := (Hosts.hubBuckets.filter (·.tier == .remote)).map fun b =>
    s!"  {b.binding}: {tsStr b.bucketName},"
  let bindingFields := Hosts.hubBuckets.map fun b =>
    let opt := if b.nodeId == "r2:site_media" then "" else "?"
    s!"  {b.binding}{opt}: R2Bucket;"
  String.intercalate "\n"
    ([ "// AUTO-GENERATED by `mise run formal` from `formal/HarrhyFormal/Data/Hosts.lean`."
     , "// Do not hand-edit."
     , ""
     , "export type BucketTier = \"vps\" | \"remote\";"
     , ""
     , "/** Every hub R2 bucket binding; `HubEnv` extends this. */"
     , "export interface HubBucketBindings {" ] ++ bindingFields ++
     [ "}"
     , ""
     , "export interface HubBucketSpec {"
     , "  readonly binding: string;"
     , "  readonly bucketName: string;"
     , "  readonly nodeId: string;"
     , "  readonly tier: BucketTier;"
     , "}"
     , ""
     , "export const HUB_BUCKETS: readonly HubBucketSpec[] = [" ] ++ rows ++
     [ "];"
     , ""
     , "export const REMOTE_BACKED_BUCKETS = {" ] ++ remoteEntries ++
     [ "} as const satisfies Readonly<Record<string, string>>;"
     , ""
     , "export type RemoteBackedBucketBinding = keyof typeof REMOTE_BACKED_BUCKETS;"
     , ""
     , s!"export const REMOTE_DEFAULT_S3_ENDPOINT = \"http://{Hosts.newportAddr}:{Hosts.remoteS3Port}\";"
     , "" ])

/-- Hosts for infra's host panel and for attributing Caddy traffic. -/
def emitHostsTs : String :=
  let host (h : HostSpec) : String :=
    String.intercalate "\n"
      [ "  {"
      , s!"    nodeId: {tsStr h.nodeId},"
      , s!"    name: {tsStr h.name},"
      , s!"    provider: {tsStr h.provider},"
      , s!"    location: {tsStr h.location},"
      , s!"    role: {tsStr h.role},"
      , s!"    tailnetAddr: {match h.tailnetAddr with | some a => tsStr a | none => "null"},"
      , s!"    units: {tsList h.units},"
      , s!"    proxiedHosts: {tsList h.proxiedHosts},"
      , s!"    coords: {match h.coordsE2 with | some (la, ln) => s!"[{e2 la}, {e2 ln}]" | none => "null"},"
      , "  }," ]
  String.intercalate "\n"
    ([ "// AUTO-GENERATED by `mise run formal` from `formal/HarrhyFormal/Data/Hosts.lean`."
     , "// Do not hand-edit."
     , ""
     , "export interface HostSpec {"
     , "  readonly nodeId: string;"
     , "  readonly name: string;"
     , "  readonly provider: string;"
     , "  readonly location: string;"
     , "  readonly role: string;"
     , "  readonly tailnetAddr: string | null;"
     , "  readonly units: readonly string[];"
     , "  readonly proxiedHosts: readonly string[];"
     , "  readonly coords: readonly [lat: number, lng: number] | null;"
     , "}"
     , ""
     , "export const HOSTS: readonly HostSpec[] = [" ] ++ Hosts.allHosts.map host ++
     [ "];"
     , ""
     , s!"export const EDGE_HOST = {tsStr Hosts.edgeHost.name};"
     , "" ])

private def capStr (s : String) : String := "\"" ++ (s.replace "\\" "\\\\" |>.replace "\"" "\\\"") ++ "\""

/-- Peer binding name in hostd, e.g. `PEER_NEWPORT`. -/
def peerBinding (h : HostSpec) : String := "PEER_" ++ h.name.toUpper

open Hosts in
/-- workerd config for hostd on a given host: the only process with host access,
    and only through the bindings generated from Lean. -/
def emitHostdCapnpFor (host : HostSpec) (peers : List HostSpec) (withCaddy : Bool) (withData : Bool) : String :=
  let peerJson := String.intercalate ","
    (peers.map fun h =>
      s!"\{\"name\":\"{h.name}\",\"addr\":\"{h.tailnetAddr.getD ""}\",\"binding\":\"{peerBinding h}\"}")
  let units := String.intercalate "," (host.units.map fun u => s!"\"{u}.service\"")
  let hostJson := s!"\{\"name\":\"{host.name}\",\"units\":[{units}],\"peers\":[{peerJson}],\"dataRoot\":\"{dataRoot}\"}"
  let caddyService := if withCaddy then [s!"    (name = \"caddy-admin\", external = (address = \"{caddyAdminAddr}\", http = ())),"] else []
  let dataService := if withData then [s!"    (name = \"data\", disk = (path = \"{dataRoot}\")),"] else []
  let caddyBinding := if withCaddy then ["    (name = \"CADDY_ADMIN\", service = \"caddy-admin\"),"] else []
  let dataBinding := if withData then ["    (name = \"DATA\", service = \"data\"),"] else []
  let peerServices := peers.map fun h =>
    s!"    (name = \"peer-{h.name}\", external = (address = \"{h.tailnetAddr.getD ""}:80\", http = ())),"
  let peerBindings := peers.map fun h =>
    s!"    (name = \"{peerBinding h}\", service = \"peer-{h.name}\"),"
  String.intercalate "\n" ([
    "# AUTO-GENERATED by `mise run formal` from `formal/HarrhyFormal/Data/Hosts.lean`. Do not hand-edit."
    , "using Workerd = import \"/workerd/workerd.capnp\";"
    , ""
    , "const config :Workerd.Config = ("
    , "  services = ["
    , "    (name = \"hostd\", worker = .hostdWorker),"
    , s!"    (name = \"node-exporter\", external = (address = \"{nodeExporterAddr}\", http = ())),"
    ] ++ caddyService ++ [
      s!"    (name = \"tailscaled\", external = (address = \"unix:{tailscaledSocket}\", http = ())),"
    ] ++ dataService ++ [
      s!"    (name = \"state\", disk = (path = \"{hostdStateDir}\", writable = true)),"
    ] ++ peerServices ++ [
      "  ],"
    , s!"  sockets = [(name = \"http\", address = \"{hostdAddr}\", http = (), service = \"hostd\")],"
    , ");"
    , ""
    , "const hostdWorker :Workerd.Worker = ("
    , "  modules = [(name = \"worker.js\", esModule = embed \"dist/worker.js\")],"
    , "  compatibilityDate = \"2026-11-01\","
    , "  bindings = ["
    , "    (name = \"NODE_EXPORTER\", service = \"node-exporter\"),"
    ] ++ caddyBinding ++ [
      "    (name = \"TAILSCALED\", service = \"tailscaled\"),"
    ] ++ dataBinding ++ [
      "    (name = \"HOSTD\", durableObjectNamespace = \"Hostd\"),"
    , "    (name = \"TELEMETRY_TOKEN\", fromEnvironment = \"TELEMETRY_TOKEN\"),"
    , s!"    (name = \"INFRA_URL\", text = {capStr infraHostUrl}),"
    , s!"    (name = \"HOST\", json = {capStr hostJson}),"
    ] ++ peerBindings ++ [
      "  ],"
    , "  durableObjectNamespaces = [(className = \"Hostd\", uniqueKey = \"harrhy-hostd\", enableSql = true)],"
    , "  durableObjectStorage = (localDisk = \"state\"),"
    , ");"
    , "" ])

def emitHostdCapnp : String :=
  emitHostdCapnpFor Hosts.edgeHost Hosts.edgePeers true true

def emitNewportHostdCapnp : String :=
  emitHostdCapnpFor Hosts.newport [] false false

/-- hostd's systemd unit. Hardened: it reads the host only through its bindings. -/
def emitHostdUnitFor (capnpName : String) (withCaddy : Bool) : String :=
  let stateName := (Hosts.hostdStateDir.splitOn "/").getLast!
  let afterCaddy := if withCaddy then " caddy.service" else ""
  String.intercalate "\n"
    [ "# AUTO-GENERATED by `mise run formal` from `formal/HarrhyFormal/Data/Hosts.lean`."
    , "[Unit]"
    , "Description=harrhy hostd (host stats on workerd, reports to infra)"
    , s!"After=network-online.target tailscaled.service{afterCaddy} prometheus-node-exporter.service"
    , "Wants=network-online.target prometheus-node-exporter.service"
    , ""
    , "[Service]"
    , "Type=simple"
    , "User=jack"
    , s!"# TELEMETRY_TOKEN, read by {capnpName}'s fromEnvironment binding."
    , "EnvironmentFile=/etc/harrhy/infra.env"
    , s!"StateDirectory={stateName}"
    , "WorkingDirectory=/srv/harrhy/hostd"
    , s!"ExecStart=/usr/local/bin/workerd serve --experimental /srv/harrhy/hostd/{capnpName} config"
    , "# Any request arms hostd's alarm loop."
    , s!"ExecStartPost=/bin/sh -c 'for i in $(seq 20); do curl -sf -o /dev/null http://{Hosts.hostdAddr}/ && exit 0; sleep 0.5; done; exit 1'"
    , "Restart=always"
    , "RestartSec=10"
    , "NoNewPrivileges=true"
    , "ProtectSystem=strict"
    , "ProtectHome=read-only"
    , ""
    , "[Install]"
    , "WantedBy=multi-user.target"
    , "" ]

def emitHostdUnit : String :=
  emitHostdUnitFor "hostd.gen.capnp" true

def emitNewportHostdUnit : String :=
  emitHostdUnitFor "hostd-newport.gen.capnp" false

/-- node_exporter's flags: loopback only, systemd state for a host's units,
    and include real `/mnt/*` data disks (Ubuntu's default excludes `/mnt`). -/
def emitNodeExporterDefaultsFor (host : HostSpec) : String :=
  let units := String.intercalate "|" host.units
  String.intercalate "\n"
    [ "# AUTO-GENERATED by `mise run formal` from `formal/HarrhyFormal/Data/Hosts.lean`."
    , s!"# Installed as /etc/default/prometheus-node-exporter on {host.name}."
    , s!"ARGS=\"--web.listen-address={Hosts.nodeExporterAddr} --collector.filesystem.mount-points-exclude=^/(dev|proc|sys|run|var/lib/docker|var/lib/containers|snap)($|/) --collector.systemd --collector.systemd.enable-start-time-metrics --collector.systemd.enable-restarts-metrics --collector.systemd.unit-include=({units})\\.service\""
    , "" ]

def emitNodeExporterDefaults : String :=
  emitNodeExporterDefaultsFor Hosts.edgeHost

def emitNewportNodeExporterDefaults : String :=
  emitNodeExporterDefaultsFor Hosts.newport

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
