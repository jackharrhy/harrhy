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

/-- Every hub R2 bucket maps to a declared `.storage` topology node. -/
theorem system_hub_buckets_valid :
    hubBuckets.all (fun b =>
      harrhyNodes.any (fun n => n.id == b.nodeId && n.tier == .storage)) = true := by decide

end HarrhyFormal.Proofs.System
