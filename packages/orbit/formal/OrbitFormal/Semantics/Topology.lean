import OrbitFormal.Types

/-!
# Distributed Topology Semantics (Transitive Reachability & Orb Ownership)

1. `noTelemetryFeedbackLoop` checks **transitive reachability** across arbitrary hop counts.
2. `crossDbRefsValid` verifies **explicit Orb → Table ownership**, not just global table existence.
-/

namespace OrbitFormal.Semantics.Topology

open OrbitFormal

def hasNode (nodes : List TopologyNode) (id : String) : Bool :=
  nodes.any (·.id == id)

def edgesValid (nodes : List TopologyNode) (edges : List TopologyEdge) : Bool :=
  edges.all fun e => e.fromId != e.toId && hasNode nodes e.fromId && hasNode nodes e.toId

/-- Deduplicated transitive reachability over the directed service graph. -/
def reachesAux (edges : List TopologyEdge) : Nat → List String → String → Bool
  | 0, _, _ => false
  | fuel + 1, visited, target =>
    if visited.contains target then
      true
    else
      let next := visited.flatMap fun u =>
        (edges.filter (·.fromId == u)).map (·.toId)
      let added := next.filter fun v => !visited.contains v
      if added.isEmpty then false
      else reachesAux edges fuel (visited ++ added.eraseDups) target

def reaches (nodes : List TopologyNode) (edges : List TopologyEdge) (src dst : String) : Bool :=
  let firstHops := (edges.filter (·.fromId == src)).map (·.toId)
  reachesAux edges (nodes.length + 1) firstHops.eraseDups dst

/-- Edges that carry no telemetry back (`inspect` calls do not emit traced events). -/
def tracedEdges (edges : List TopologyEdge) : List TopologyEdge :=
  edges.filter (·.protocol != "inspect")

/-- Transitive zero-feedback-loop check: over traced edges, no collector node in `collectorIds`
    can reach any entry node in `entryIds` in ANY number of hops. -/
def noTelemetryFeedbackLoop
    (nodes : List TopologyNode)
    (edges : List TopologyEdge)
    (collectorIds entryIds : List String) : Bool :=
  let traced := tracedEdges edges
  collectorIds.all fun src =>
    entryIds.all fun dst =>
      !reaches nodes traced src dst

/-- Ownership-aware cross-SQLite reference check:
    - `fromOrb` must own `fromTable` in `ownership`.
    - `fromCol` must exist in `fromTable`.
    - `toNodeId` must be a declared system node. -/
def crossDbRefsValid
    (nodes : List TopologyNode)
    (ownership : List (String × List TableSpec))
    (refs : List CrossDbRef) : Bool :=
  refs.all fun r =>
    hasNode nodes r.fromOrb &&
    hasNode nodes r.toNodeId &&
    match ownership.find? (·.1 == r.fromOrb) with
    | some (_, ownedTables) =>
      match ownedTables.find? (·.name == r.fromTable) with
      | some tbl => tbl.columns.any (·.name == r.fromCol)
      | none => false
    | none => false

end OrbitFormal.Semantics.Topology
