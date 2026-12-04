/-!
# Shared Data Types for `HarrhyFormal` (Pure Definitions — Zero Proofs, Zero Emitters)
-/

namespace HarrhyFormal.Data

inductive SqlType where
  | text
  | integer
  | real
  deriving DecidableEq, Repr, BEq

structure ColumnSpec where
  name : String
  sqlType : SqlType
  notNull : Bool := true
  defaultVal : Option String := none
  tsType : Option String := none
  deriving DecidableEq, Repr, BEq

structure IndexSpec where
  name : String
  columns : List String
  deriving DecidableEq, Repr, BEq

structure FD where
  lhs : List String
  rhs : List String
  deriving DecidableEq, Repr, BEq

/-- Canonical SQLite table specification. `nonKeyFds` lets domain authors declare
    real non-key functional dependencies so `isBCNF` is a genuine check, not a tautology. -/
structure TableSpec where
  name : String
  tsIdent : String
  columns : List ColumnSpec
  pk : List String
  uniqueCols : List String := []
  nonKeyFds : List FD := []
  indexes : List IndexSpec := []
  deriving DecidableEq, Repr, BEq

inductive Cardinality where
  | oneToMany
  | oneToOne
  | manyToMany
  deriving DecidableEq, Repr, BEq

/-- Typed intra-Orb foreign key (enforced) or logical rollup relationship.
    Drives BOTH formal validation (`fkValid`: column existence + `SqlType` equality + superkey target)
    AND Mermaid ER diagram generation (zero hardcoded ER strings). -/
structure TableRelSpec where
  fromTable : String
  fromCol : String
  toTable : String
  toCol : String
  label : String
  cardinality : Cardinality := .oneToMany
  enforcedFk : Bool := true
  deriving DecidableEq, Repr, BEq

/-- Mini-Zanzibar ReBAC tuple & rewrite AST (emitted to TS & verified universally in Lean). -/
structure Tuple where
  objType : String
  objId : String
  rel : String
  subjType : String
  subjId : String
  subjRel : Option String := none
  deriving DecidableEq, Repr, BEq

inductive Rewrite where
  | direct
  | computed (rel : String)
  | tupleToUserset (tuplesetRel : String) (computedRel : String)
  | union (rules : List Rewrite)
  deriving Repr, BEq

structure RelationRule where
  objType : String
  rel : String
  rewrite : Rewrite
  deriving Repr, BEq

abbrev ModelSpec := List RelationRule

/-- Finite state machine specification (only for machines actually wired into `src/`). -/
structure Transition where
  fromState : String
  event : String
  toState : String
  deriving DecidableEq, Repr, BEq

structure MachineSpec where
  name : String
  tsPrefix : String
  ownerOrb : String
  governsTable : String
  initialState : String
  states : List String
  events : List String
  transitions : List Transition
  deriving DecidableEq, Repr, BEq

/-- Distributed runtime topology & cross-SQLite boundary reference specs. -/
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

structure CrossDbRef where
  fromOrb : String
  fromTable : String
  fromCol : String
  toNodeId : String
  toDetail : String
  note : String
  deriving DecidableEq, Repr, BEq

end HarrhyFormal.Data
