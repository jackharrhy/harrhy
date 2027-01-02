import OrbitFormal.Semantics.NormalForm
import HarrhyFormal.Data.Orbs
import HarrhyFormal.Data.Topology

/-!
# Orb Spec Proofs

Universal over `Orbs.allOrbs`, so a new Orb is covered by being declared:
its tables are BCNF, its relations are well-typed, its identity is unique,
and if it is scheduled its jobs are sane and polite to upstreams.
-/

namespace HarrhyFormal.Proofs.Orbs

open OrbitFormal
open OrbitFormal.Semantics.NormalForm
open HarrhyFormal.Data.Orbs
open HarrhyFormal.Data.Topology

def nodupStrings : List String → Bool
  | [] => true
  | x :: xs => !xs.contains x && nodupStrings xs

set_option maxHeartbeats 1200000 in
/-- Every Orb's tables are in BCNF (including `dbdeslop` snake_case, CHECK, and non-redundant index checks). -/
theorem all_orb_tables_bcnf : allOrbs.all (fun o => o.tables.all isBCNF) = true := by decide

/-- Every intra-Orb relation joins existing, type-matched columns of that Orb's own tables. -/
theorem all_orb_relations_valid :
    allOrbs.all (fun o => o.relations.all (tableRelValid o.tables)) = true := by decide

/-- SQLite index names share a DB-wide namespace per Orb, so every Orb's index names must be unique across all its tables. -/
theorem all_orb_index_names_unique :
    allOrbs.all (fun o => nodupStrings (o.tables.flatMap fun t => t.indexes.map (·.name))) = true := by decide

/-- Every table in `allSchemas` is owned by at least one Orb in `allOrbs`, and vice versa. -/
theorem all_schema_tables_match_orbs :
    let schemaNames := allTables.map (·.name)
    let orbNames := allOrbs.flatMap fun o => o.tables.map (·.name)
    nodupStrings schemaNames &&
    schemaNames.all (orbNames.contains ·) &&
    orbNames.all (schemaNames.contains ·) = true := by decide

/-- Topology node ids are unique. -/
theorem orb_node_ids_unique : nodupStrings (allOrbs.map (·.nodeId)) = true := by decide

/-- A binding always names the same class, and a class always has the same binding. -/
theorem orb_bindings_consistent :
    allOrbs.all (fun a => allOrbs.all (fun b =>
      (a.binding == b.binding) == (a.className == b.className))) = true := by decide

/-- Hub Orbs addressed by a fixed name or key get a generated stub getter. -/
def stubFnMatches (o : OrbSpec) : Bool :=
  match o.instancing, o.stubFn with
  | .custom, none => true
  | .custom, some _ => false
  | _, some _ => true
  | _, none => false

theorem hub_orb_stub_getters : hubOrbs.all stubFnMatches = true := by decide

def jobsValid (o : OrbSpec) : Bool :=
  nodupStrings (o.jobs.map (·.name)) &&
  o.jobs.all fun j =>
    j.everyMs > 0 &&
    j.everyMs ≥ j.minIntervalMs &&
    match j.calls with
    | none => true
    | some ext => harrhyEdges.any (fun e => e.fromId == o.nodeId && e.toId == ext)

/-- Scheduled jobs have unique names, a positive cadence no faster than the
    upstream allows, and every upstream they call is a declared edge. -/
theorem scheduled_jobs_valid : scheduledOrbs.all jobsValid = true := by decide

/-- A scheduled Orb declares at least one job, so its tick is positive. -/
theorem scheduled_orbs_tick : scheduledOrbs.all (fun o => o.tickMs > 0) = true := by decide

/-- The watchdog only arms Orbs that have an alarm to arm. -/
theorem watchdog_orbs_have_alarms :
    watchdogOrbs.all (fun o => o.schedule != .none) = true := by decide

/-- No telemetry id is another's dotted prefix, so `orb.<id>.` names one Orb. -/
def telemetryIdsDistinct : Bool :=
  allOrbs.all fun a => allOrbs.all fun b =>
    a.nodeId == b.nodeId ||
      !(b.telemetryId == a.telemetryId ||
        (a.telemetryId ++ ".").toList.isPrefixOf b.telemetryId.toList)

theorem telemetry_ids_distinct : telemetryIdsDistinct = true := by decide

/-- Plugin Orbs, and only they, name the hub plugin that owns them. -/
theorem plugin_orbs_named :
    allOrbs.all (fun o => (o.className == "PluginOrbObject") == o.pluginId.isSome) = true := by
  decide

end HarrhyFormal.Proofs.Orbs
