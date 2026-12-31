import OrbitFormal.Types

/-!
# Relational Normal Form Semantics (Pure Lean 4 Core — Zero Mathlib)

List-based finite attribute sets, Armstrong's axioms (`FDImplies`), executable
attribute closure (`closure`), non-vacuous `isBCNF` (checks `pk ≠ []`, column
membership, and all declared `nonKeyFds`), and type-checked `tableRelValid`.
-/

namespace OrbitFormal.Semantics.NormalForm

open OrbitFormal

def listSub (xs ys : List String) : Bool :=
  xs.all (ys.contains ·)

def listUnion (xs ys : List String) : List String :=
  xs ++ ys.filter fun y => !xs.contains y

/-- Prop-level subset for clean universal proofs. -/
def Sub (xs ys : List String) : Prop :=
  ∀ x, x ∈ xs → x ∈ ys

/-- Armstrong's Axioms for functional dependency implication (`F ⊢ X → Y`). -/
inductive FDImplies (F : List FD) : List String → List String → Prop
  | refl {X Y} (h : Sub Y X) : FDImplies F X Y
  | aug {X Y Z} (h : FDImplies F X Y) : FDImplies F (X ++ Z) (Y ++ Z)
  | trans {X Y Z} (h1 : FDImplies F X Y) (h2 : FDImplies F Y Z) : FDImplies F X Z
  | mem {fd} (h : fd ∈ F) : FDImplies F fd.lhs fd.rhs

def closureStep (F : List FD) (X : List String) : List String :=
  F.foldl (fun acc fd => if listSub fd.lhs acc then listUnion acc fd.rhs else acc) X

def closureAux (F : List FD) : Nat → List String → List String
  | 0, X => X
  | n + 1, X =>
    let next := closureStep F X
    if listSub next X then X else closureAux F n next

def closure (F : List FD) (X : List String) : List String :=
  closureAux F (F.length + 1) X

def colNames (spec : TableSpec) : List String :=
  spec.columns.map (·.name)

def allFds (spec : TableSpec) : List FD :=
  let cols := colNames spec
  let pkFd : FD := { lhs := spec.pk, rhs := cols }
  let uniqFds : List FD := spec.uniqueCols.map fun u => { lhs := [u], rhs := cols }
  pkFd :: uniqFds ++ spec.nonKeyFds

def isTrivialFD (fd : FD) : Bool :=
  listSub fd.rhs fd.lhs

def isSuperkey (spec : TableSpec) (K : List String) : Bool :=
  !K.isEmpty &&
  listSub K (colNames spec) &&
  listSub (colNames spec) (closure (allFds spec) K)

/-- Non-vacuous BCNF check:
    1. `pk` is non-empty and all PK / unique columns exist in `columns`.
    2. Column names are unique (no duplicate column definitions).
    3. Every FD (including `nonKeyFds`) is either trivial or has a superkey LHS. -/
def isBCNF (spec : TableSpec) : Bool :=
  let names := colNames spec
  !spec.pk.isEmpty &&
  names.eraseDups.length == names.length &&
  listSub spec.pk names &&
  listSub spec.uniqueCols names &&
  (allFds spec).all fun fd =>
    listSub fd.lhs names &&
    listSub fd.rhs names &&
    (isTrivialFD fd || isSuperkey spec fd.lhs)

/-- Validates an intra-Orb relationship (`TableRelSpec`):
    - Both tables and columns exist.
    - `fromCol` and `toCol` have the **exact same `SqlType`** (`TEXT` vs `INTEGER` caught!).
    - If `enforcedFk = true`, `[toCol]` must be a superkey of `toTable`. -/
def tableRelValid (tables : List TableSpec) (r : TableRelSpec) : Bool :=
  match tables.find? (·.name == r.fromTable), tables.find? (·.name == r.toTable) with
  | some src, some dst =>
    match src.columns.find? (·.name == r.fromCol), dst.columns.find? (·.name == r.toCol) with
    | some srcCol, some dstCol =>
      srcCol.sqlType == dstCol.sqlType &&
      (!r.enforcedFk || isSuperkey dst [r.toCol]) &&
      match r.onDelete with
      | none => true
      | some action => action ∈ ["cascade", "set null", "restrict", "no action", "set default"]
    | _, _ => false
  | _, _ => false

end OrbitFormal.Semantics.NormalForm
