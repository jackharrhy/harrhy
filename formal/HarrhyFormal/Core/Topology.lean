import HarrhyFormal.Core.NormalForm

/-!
# Distributed System Topology & Cross-SQLite Reference Formalization

Models the runtime topology of `harrhy` (Edge, Apps, Durable Object Orbs,
R2 Storage, External services) and logical foreign-key references that cross
separate Durable Object SQLite database boundaries.
-/

namespace HarrhyFormal.Topology

open HarrhyFormal

inductive NodeTier where
  | edge
  | app
  | orb
  | storage
  | external
  deriving DecidableEq, Repr, BEq

def NodeTier.label : NodeTier → String
  | .edge => "edge"
  | .app => "app"
  | .orb => "orb"
  | .storage => "storage"
  | .external => "external"

structure ServiceNode where
  id : String
  label : String
  tier : NodeTier
  sqliteScope : Option String := none
  deriving DecidableEq, Repr, BEq

structure ServiceEdge where
  fromId : String
  toId : String
  protocol : String
  label : String
  deriving DecidableEq, Repr, BEq

/-- A logical reference from a column in one DO SQLite table to another Orb,
    R2 bucket, or external identity system (e.g. ATProto PDS DID). -/
structure CrossDbRef where
  fromOrb : String
  fromTable : String
  fromCol : String
  toNodeId : String
  toDetail : String
  note : String
  deriving DecidableEq, Repr, BEq

def hasNode (nodes : List ServiceNode) (id : String) : Bool :=
  nodes.any (·.id == id)

/-- Every topology edge must connect distinct, declared nodes. -/
def edgesValid (nodes : List ServiceNode) (edges : List ServiceEdge) : Bool :=
  edges.all fun e => e.fromId != e.toId && hasNode nodes e.fromId && hasNode nodes e.toId

/-- Telemetry must never call back into Hub or Edge (prevents OTLP feedback loops). -/
def noTelemetryFeedbackLoop (edges : List ServiceEdge) : Bool :=
  edges.all fun e =>
    !((e.fromId == "telemetry" || e.fromId == "do:TelemetryOrbObject") &&
      (e.toId == "hub" || e.toId == "edge"))

/-- Every cross-SQLite reference must point from an existing BCNF-verified table/column
    and from/to valid declared system nodes. -/
def crossDbRefsValid (allTables : List (RelSchema String)) (nodes : List ServiceNode)
    (refs : List CrossDbRef) : Bool :=
  refs.all fun r =>
    hasNode nodes r.fromOrb &&
    hasNode nodes r.toNodeId &&
    match allTables.find? (·.name == r.fromTable) with
    | some tbl => decide (r.fromCol ∈ tbl.attrs)
    | none => false

end HarrhyFormal.Topology
