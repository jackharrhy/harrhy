import HarrhyFormal

open HarrhyFormal

private def printVerificationReport : IO Unit := do
  let totalTables := Data.Orbs.allTables.length
  let totalRels := Data.Orbs.allRelations.length
  let totalOps := (Data.Operations.allMutationCatalogs.map (·.mutations.length)).foldl (· + ·) 0
  IO.println "=== Harrhy Formal Verification Report (Pure Lean 4 Core — Zero Mathlib) ==="
  IO.println s!"Tables verified (non-vacuous BCNF): {totalTables}"
  IO.println s!"Intra-Orb relationships verified (SqlType + superkey FKs): {totalRels}"
  IO.println s!"Orbs declared: {Data.Orbs.allOrbs.length} ({Data.Orbs.scheduledOrbs.length} scheduled, {Data.Orbs.watchdogOrbs.length} watchdog-armed)"
  IO.println s!"System topology verified: {Data.Topology.harrhyNodes.length} nodes, {Data.Topology.harrhyEdges.length} edges, {Data.Topology.harrhyCrossDbRefs.length} cross-DB refs, {Data.Topology.hubBuckets.length} hub R2 buckets"
  IO.println s!"Zanzibar ReBAC models verified: {Data.Orbs.allRebacModels.length} ({Data.Harbour.entityAccessPolicies.length} entity-kind policies; ∀ tuples monotonicity, non-escalation & isolation)"
  IO.println s!"Domain state machines verified: {Data.Machines.allMachines.length} (plus universal prune_never_deletes_unarchived)"
  IO.println s!"Mutation catalogs verified: {Data.Operations.allMutationCatalogs.length} ({totalOps} total operations; 100% table write coverage, valid guards, append-only audit logs)"

def main (args : List String) : IO Unit := do
  printVerificationReport
  match args with
  | ["--emit-ir", outPath] =>
    IO.FS.writeFile outPath Codegen.Ir.emitIrJsonString
    IO.println s!"Emitted {outPath}"
  | [] => pure ()
  | _ =>
    throw <| IO.userError s!"Usage: harrhy-formal [--emit-ir <path>]"
