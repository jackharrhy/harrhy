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

/-! ## Bucket Prefix Ownership Proofs -/

def orbOwnsCol
    (nodes : List TopologyNode)
    (ownership : List (String × List TableSpec))
    (orbNodeId tableName colName : String) : Bool :=
  hasNode nodes orbNodeId &&
  match ownership.find? (·.1 == orbNodeId) with
  | some (_, ownedTables) =>
    match ownedTables.find? (·.name == tableName) with
    | some tbl => tbl.columns.any (·.name == colName)
    | none => false
  | none => false

def hasBucket (buckets : List BucketSpec) (name : String) : Bool :=
  buckets.any (·.bucketName == name)

def isStringPrefix (p s : String) : Bool :=
  p.toList.isPrefixOf s.toList

def validPrefixBoundary (p : String) : Bool :=
  match p.toList.reverse with
  | [] => true
  | '/' :: _ => true
  | _ => false

def bucketPrefixIdsUnique (specs : List BucketPrefixSpec) : Bool :=
  let ids := specs.map (·.id)
  ids.eraseDups.length == ids.length

/-- Transitive parent-chain check with fuel (prevents cycles). -/
def chainsToParent (specs : List BucketPrefixSpec) : Nat → String → String → Bool
  | 0, _, _ => false
  | fuel + 1, curId, targetId =>
    match specs.find? (·.id == curId) with
    | none => false
    | some cur =>
      match cur.parentRuleId with
      | none => false
      | some pid =>
        if pid == targetId then true
        else chainsToParent specs fuel pid targetId

/-- Every `BucketPrefixSpec` references declared buckets, valid owned Orb/table/columns,
    valid prefix boundaries, and acyclic strictly-refining parent links. -/
def bucketPrefixesValid
    (nodes : List TopologyNode)
    (ownership : List (String × List TableSpec))
    (buckets : List BucketSpec)
    (specs : List BucketPrefixSpec) : Bool :=
  specs.all fun s =>
    hasBucket buckets s.bucketName &&
    validPrefixBoundary s.keyPrefix &&
    (match s.parentRuleId with
     | none => true
     | some pid =>
       pid != s.id &&
       !chainsToParent specs (specs.length + 1) pid s.id &&
       match specs.find? (·.id == pid) with
       | some parent =>
         parent.bucketName == s.bucketName &&
         isStringPrefix parent.keyPrefix s.keyPrefix &&
         parent.keyPrefix.length < s.keyPrefix.length
       | none => false) &&
    (match s.ownership with
     | .tracked sources _ segRef =>
       !sources.isEmpty &&
       sources.all (fun src => orbOwnsCol nodes ownership src.orbNodeId src.tableName src.colName) &&
       match segRef with
       | none => true
       | some sr => orbOwnsCol nodes ownership sr.orbNodeId sr.tableName sr.colName
     | .timeSeriesArchive sources coldOpt =>
       !sources.isEmpty &&
       sources.all (fun src => orbOwnsCol nodes ownership src.orbNodeId src.tableName src.colName) &&
       match coldOpt with
       | none => true
       | some cb => hasBucket buckets cb
     | .staticAssets => true) &&
    s.contentRules.all fun cr =>
      !cr.columns.isEmpty &&
      cr.columns.all fun col => orbOwnsCol nodes ownership cr.orbNodeId cr.tableName col

/-- Within each bucket, no two distinct rules may have overlapping prefixes unless
    one strictly refines the other via an explicit `parentRuleId` chain. -/
def bucketPrefixesDisjoint (specs : List BucketPrefixSpec) : Bool :=
  specs.all fun a =>
    specs.all fun b =>
      if a.id == b.id || a.bucketName != b.bucketName then true
      else if isStringPrefix a.keyPrefix b.keyPrefix then
        a.keyPrefix.length < b.keyPrefix.length && chainsToParent specs (specs.length + 1) b.id a.id
      else true

/-- Every declared bucket has at least one `BucketPrefixSpec`. -/
def allBucketsCovered (buckets : List BucketSpec) (specs : List BucketPrefixSpec) : Bool :=
  buckets.all fun b => specs.any (·.bucketName == b.bucketName)

def specSources (s : BucketPrefixSpec) : List BlobColumnSource :=
  match s.ownership with
  | .tracked sources _ _ => sources
  | .timeSeriesArchive sources _ => sources
  | .staticAssets => []

/-- Every `CrossDbRef` targeting a `.storage` node is backed by a `BucketPrefixSpec`
    (either as a tracked/archive column source or a content-URL rule). -/
def allStorageCrossDbRefsCovered
    (nodes : List TopologyNode)
    (refs : List CrossDbRef)
    (specs : List BucketPrefixSpec) : Bool :=
  let storageNodeIds := (nodes.filter (·.tier == .storage)).map (·.id)
  let storageRefs := refs.filter fun r => storageNodeIds.contains r.toNodeId
  storageRefs.all fun r =>
    specs.any fun s =>
      (specSources s).any (fun src =>
        src.orbNodeId == r.fromOrb && src.tableName == r.fromTable && src.colName == r.fromCol) ||
      s.contentRules.any (fun cr =>
        cr.orbNodeId == r.fromOrb && cr.tableName == r.fromTable && cr.columns.contains r.fromCol)

end OrbitFormal.Semantics.Topology
