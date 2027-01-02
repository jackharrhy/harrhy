import OrbitFormal.Semantics.Topology
import HarrhyFormal.Data.Topology
import HarrhyFormal.Data.Machines

/-!
# Distributed System Topology Proofs (Transitive Loop Freedom & Orb Ownership)
-/

namespace HarrhyFormal.Proofs.System

open OrbitFormal.Semantics.Topology
open HarrhyFormal.Data.Topology
open HarrhyFormal.Data.Machines

/-- Every runtime edge connects valid, distinct declared nodes. -/
theorem system_edges_valid : edgesValid harrhyNodes harrhyEdges = true := by decide

/-- Transitive proof: over traced edges, neither `infra` nor `do:InfraOrbObject` can reach
    `hub` or `edge` in ANY number of hops. -/
theorem system_no_telemetry_loop :
    noTelemetryFeedbackLoop harrhyNodes harrhyEdges
      ["infra", "do:InfraOrbObject"] ["hub", "edge"] = true := by
  decide

/-- Ownership-checked proof: every cross-SQLite reference originates from a table
    explicitly owned by `fromOrb` with an existing `fromCol`, targeting a declared node. -/
theorem system_cross_db_refs_valid :
    crossDbRefsValid harrhyNodes orbTableOwnership harrhyCrossDbRefs = true := by decide

/-- Every formal state machine is owned by a declared system node. -/
theorem all_machines_have_valid_owner_orb :
    allMachines.all (fun m => hasNode harrhyNodes m.ownerOrb) = true := by decide

/-- Every hub + infra R2 bucket maps to a declared `.storage` topology node. -/
theorem system_hub_buckets_valid :
    allBuckets.all (fun b =>
      harrhyNodes.any (fun n => n.id == b.nodeId && n.tier == .storage)) = true := by decide

/-- Every `BucketPrefixSpec` has a unique ID. -/
theorem system_bucket_prefixes_unique :
    bucketPrefixIdsUnique bucketPrefixSpecs = true := by decide

/-- Every `BucketPrefixSpec` targets declared buckets, valid prefix boundaries, acyclic strict
    parent refinements, and owned Orb tables/columns. -/
theorem system_bucket_prefixes_valid :
    bucketPrefixesValid harrhyNodes orbTableOwnership allBuckets bucketPrefixSpecs = true := by decide

/-- No two distinct `BucketPrefixSpec` entries in the same bucket overlap unless one explicitly
    refines the other via `parentRuleId`. -/
theorem system_bucket_prefixes_disjoint :
    bucketPrefixesDisjoint bucketPrefixSpecs = true := by decide

/-- Every declared Hub and Infra bucket is covered by at least one `BucketPrefixSpec`. -/
theorem system_all_buckets_covered :
    allBucketsCovered allBuckets bucketPrefixSpecs = true := by decide

/-- Every storage-targeting `CrossDbRef` is backed by a declared `BucketPrefixSpec`. -/
theorem system_storage_refs_covered :
    allStorageCrossDbRefsCovered harrhyNodes harrhyCrossDbRefs bucketPrefixSpecs = true := by decide

/-- Every `BucketPrefixSpec` write contract is sound: valid ReBAC model/relation bindings,
    uniform & prefix-valid `KeyTransform`s, consistent `BlobKeyShape`, and aligned `publicUrlPrefix`. -/
theorem system_bucket_write_contracts_valid :
    bucketWriteContractsValid HarrhyFormal.Data.Orbs.allRebacModels bucketPrefixSpecs = true := by decide

end HarrhyFormal.Proofs.System
