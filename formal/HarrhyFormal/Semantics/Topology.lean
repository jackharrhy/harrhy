import HarrhyFormal.Data.Types

/-!
# Distributed Topology Semantics (Transitive Reachability & Orb Ownership)

Fixes both gaps found in the audit:
1. `noTelemetryFeedbackLoop` checks **transitive reachability** (catches 2-hop, 3-hop, N-hop cycles!).
2. `crossDbRefsValid` verifies **explicit Orb → Table ownership**, not just global table existence.
-/

namespace HarrhyFormal.Semantics.Topology

open HarrhyFormal.Data

def hasNode (nodes : List ServiceNode) (id : String) : Bool :=
  nodes.any (·.id == id)

def edgesValid (nodes : List ServiceNode) (edges : List ServiceEdge) : Bool :=
  edges.all fun e => e.fromId != e.toId && hasNode nodes e.fromId && hasNode nodes e.toId

/-- Deduplicated transitive reachability over the directed service graph. -/
def reachesAux (edges : List ServiceEdge) : Nat → List String → String → Bool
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

def reaches (nodes : List ServiceNode) (edges : List ServiceEdge) (src dst : String) : Bool :=
  let firstHops := (edges.filter (·.fromId == src)).map (·.toId)
  reachesAux edges (nodes.length + 1) firstHops.eraseDups dst

/-- Edges that carry no telemetry back: the hub serves `inspect` calls without
    emitting events, so they can't feed the collector. -/
def tracedEdges (edges : List ServiceEdge) : List ServiceEdge :=
  edges.filter (·.protocol != "inspect")

/-- Transitive zero-feedback-loop check: over traced edges, neither `infra` nor
    `do:InfraOrbObject` can reach `hub` or `edge` in ANY number of hops. -/
def noTelemetryFeedbackLoop (nodes : List ServiceNode) (edges : List ServiceEdge) : Bool :=
  let traced := tracedEdges edges
  !reaches nodes traced "infra" "hub" &&
  !reaches nodes traced "infra" "edge" &&
  !reaches nodes traced "do:InfraOrbObject" "hub" &&
  !reaches nodes traced "do:InfraOrbObject" "edge"

/-- Ownership-aware cross-SQLite reference check:
    - `fromOrb` must own `fromTable` in `ownership`.
    - `fromCol` must exist in `fromTable`.
    - `toNodeId` must be a declared system node. -/
def crossDbRefsValid
    (nodes : List ServiceNode)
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

end HarrhyFormal.Semantics.Topology
