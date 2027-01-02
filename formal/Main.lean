import Lean.Data.Json
import HarrhyFormal

open Lean
open OrbitFormal
open OrbitFormal.Codegen.Ir
open HarrhyFormal

private instance : ToJson Data.Harbour.EntityAccessPolicy where
  toJson p := Json.mkObj
    [ ("kind", toJson p.slug), ("label", toJson p.label)
    , ("editSelf", toJson p.editSelf), ("directPublish", toJson p.directPublish)
    , ("manageJobs", toJson p.manageJobs), ("manageEvents", toJson p.manageEvents)
    , ("manageNews", toJson p.manageNews), ("manageAffiliations", toJson p.manageAffiliations)
    , ("manageCompanies", toJson p.manageCompanies), ("reviewMemberJobs", toJson p.reviewMemberJobs)
    , ("manageTeam", toJson p.manageTeam) ]

def harrhyIrBundle : OrbitIrBundle :=
  { schemas := Data.Orbs.allSchemas
    orbs := Data.Orbs.allOrbs
    rebacModels := Data.Orbs.allRebacModels
    extraRebacFields :=
      [ ("entityKinds", toJson (Data.Harbour.allEntityKinds.map (·.slug)))
      , ("entityAccessPolicies", toJson Data.Harbour.entityAccessPolicies) ]
    machines := Data.Machines.allMachines
    operations := Data.Operations.allMutationCatalogs
    readPolicies := Data.Operations.allReadPolicyCatalogs
    nodes := Data.Topology.harrhyNodes
    edges := Data.Topology.harrhyEdges
    crossDbRefs := Data.Topology.harrhyCrossDbRefs
    buckets := Data.Topology.hubBuckets
    infraBuckets := Data.Topology.infraBuckets
    bucketPrefixes := Data.Topology.bucketPrefixSpecs
    remoteDefaultS3Endpoint := Data.Topology.remoteDefaultS3Endpoint
    rebacScenarios := Data.Drt.allRebacScenarios
    drtStore :=
      { model := Data.Drt.harbourScenario.model
        tuples := Data.Drt.harbourScenario.tuples
        systemId := "harbour" }
    rowTransitions := Data.Drt.rowTransitionCases
    parentMints := Data.Drt.parentMintCases }

private def printVerificationReport : IO Unit := do
  let totalTables := Data.Orbs.allTables.length
  let totalRels := Data.Orbs.allRelations.length
  let totalOps := (Data.Operations.allMutationCatalogs.map (·.mutations.length)).foldl (· + ·) 0
  IO.println "=== Harrhy Formal Verification Report (Pure Lean 4 Core — OrbitFormal + HarrhyFormal) ==="
  IO.println s!"Tables verified (non-vacuous BCNF): {totalTables}"
  IO.println s!"Intra-Orb relationships verified (SqlType + superkey FKs): {totalRels}"
  IO.println s!"Orbs declared: {Data.Orbs.allOrbs.length} ({Data.Orbs.scheduledOrbs.length} scheduled, {Data.Orbs.watchdogOrbs.length} watchdog-armed)"
  IO.println s!"System topology verified: {Data.Topology.harrhyNodes.length} nodes, {Data.Topology.harrhyEdges.length} edges, {Data.Topology.harrhyCrossDbRefs.length} cross-DB refs, {Data.Topology.allBuckets.length} R2 buckets, {Data.Topology.bucketPrefixSpecs.length} bucket prefix ownership specs"
  IO.println s!"Zanzibar ReBAC models verified: {Data.Orbs.allRebacModels.length} ({Data.Harbour.entityAccessPolicies.length} entity-kind policies; ∀ tuples monotonicity, non-escalation & isolation)"
  IO.println s!"Domain state machines verified: {Data.Machines.allMachines.length} (plus universal prune_never_deletes_unarchived)"
  IO.println s!"Mutation catalogs verified: {Data.Operations.allMutationCatalogs.length} ({totalOps} total operations; 100% table write coverage, valid guards, append-only audit logs)"

def main (args : List String) : IO Unit := do
  printVerificationReport
  match args with
  | ["--emit-ir", outPath] =>
    IO.FS.writeFile outPath (emitIrBundle harrhyIrBundle)
    IO.println s!"Emitted {outPath}"
  | [] => pure ()
  | _ =>
    throw <| IO.userError s!"Usage: harrhy-formal [--emit-ir <path>]"
