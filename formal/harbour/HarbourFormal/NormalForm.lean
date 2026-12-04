import Mathlib.Data.Finset.Basic
import Mathlib.Data.Finset.Powerset

/-!
# Relational Database Normal Forms in Lean 4 + Mathlib

Formalizes functional dependencies, Armstrong's axioms, executable attribute closure
with soundness proof, superkeys, candidate keys, 3NF, BCNF, Heath's lossless-join
criterion, and foreign-key integrity over `Finset`.
-/

namespace HarbourFormal

structure FD (α : Type) where
  lhs : Finset α
  rhs : Finset α
  deriving DecidableEq

structure RelSchema (α : Type) where
  name : String
  attrs : Finset α
  fds : List (FD α)

structure ForeignKey (α : Type) where
  fromTable : String
  fromCols : Finset α
  toTable : String
  toCols : Finset α

/-- Armstrong's Axioms for functional dependency implication (`F ⊢ X → Y`). -/
inductive FDImplies [DecidableEq α] (F : List (FD α)) : Finset α → Finset α → Prop
  | refl {X Y : Finset α} (h : Y ⊆ X) : FDImplies F X Y
  | aug {X Y Z : Finset α} (h : FDImplies F X Y) : FDImplies F (X ∪ Z) (Y ∪ Z)
  | trans {X Y Z : Finset α} (h1 : FDImplies F X Y) (h2 : FDImplies F Y Z) : FDImplies F X Z
  | mem {fd : FD α} (h : fd ∈ F) : FDImplies F fd.lhs fd.rhs

/-- Single closure expansion pass: union the RHS of every FD whose LHS is already covered. -/
def closureStep [DecidableEq α] (F : List (FD α)) (X : Finset α) : Finset α :=
  F.foldl (fun acc fd => if fd.lhs ⊆ acc then acc ∪ fd.rhs else acc) X

/-- Fixed-point attribute closure `X⁺` bounded by `|F| + 1` iterations. -/
def closureAux [DecidableEq α] (F : List (FD α)) : Nat → Finset α → Finset α
  | 0, X => X
  | n + 1, X =>
    let next := closureStep F X
    if next = X then X else closureAux F n next

def closure [DecidableEq α] (F : List (FD α)) (X : Finset α) : Finset α :=
  closureAux F (F.length + 1) X

private theorem foldl_subset [DecidableEq α] (fs : List (FD α)) (init : Finset α) :
    init ⊆ fs.foldl (fun acc fd => if fd.lhs ⊆ acc then acc ∪ fd.rhs else acc) init := by
  induction fs generalizing init with
  | nil => exact Finset.Subset.refl init
  | cons fd rest ih =>
    simp only [List.foldl_cons]
    split
    · exact Finset.Subset.trans Finset.subset_union_left (ih (init ∪ fd.rhs))
    · exact ih init

theorem subset_closureStep [DecidableEq α] (F : List (FD α)) (X : Finset α) :
    X ⊆ closureStep F X :=
  foldl_subset F X

theorem subset_closureAux [DecidableEq α] (F : List (FD α)) (n : Nat) (X : Finset α) :
    X ⊆ closureAux F n X := by
  induction n generalizing X with
  | zero => exact Finset.Subset.refl X
  | succ k ih =>
    simp only [closureAux]
    split
    · exact Finset.Subset.refl X
    · exact Finset.Subset.trans (subset_closureStep F X) (ih (closureStep F X))

/-- Every attribute set is a subset of its closure (`X ⊆ X⁺`). -/
theorem subset_closure [DecidableEq α] (F : List (FD α)) (X : Finset α) :
    X ⊆ closure F X :=
  subset_closureAux F (F.length + 1) X

private theorem fdImplies_union_rhs [DecidableEq α] {F : List (FD α)} {acc : Finset α}
    {fd : FD α} (hmem : fd ∈ F) (hsub : fd.lhs ⊆ acc) :
    FDImplies F acc (acc ∪ fd.rhs) := by
  have h1 : FDImplies F acc fd.lhs := FDImplies.refl hsub
  have h2 : FDImplies F acc fd.rhs := FDImplies.trans h1 (FDImplies.mem hmem)
  have h3 : FDImplies F (acc ∪ acc) (fd.rhs ∪ acc) := FDImplies.aug h2
  rw [Finset.union_idempotent, Finset.union_comm] at h3
  exact h3

private theorem foldl_sound [DecidableEq α] (F : List (FD α)) :
    ∀ (fs : List (FD α)), (∀ fd ∈ fs, fd ∈ F) →
    ∀ (init : Finset α),
      FDImplies F init (fs.foldl (fun acc fd => if fd.lhs ⊆ acc then acc ∪ fd.rhs else acc) init)
  | [], _, init => FDImplies.refl (Finset.Subset.refl init)
  | fd :: rest, hsub, init => by
    simp only [List.foldl_cons]
    have hfd : fd ∈ F := hsub fd (List.mem_cons_self ..)
    have hrest : ∀ f ∈ rest, f ∈ F := fun f hf => hsub f (List.mem_cons_of_mem _ hf)
    split
    · rename_i hcov
      exact FDImplies.trans (fdImplies_union_rhs hfd hcov) (foldl_sound F rest hrest (init ∪ fd.rhs))
    · exact foldl_sound F rest hrest init

theorem closureStep_sound [DecidableEq α] (F : List (FD α)) (X : Finset α) :
    FDImplies F X (closureStep F X) :=
  foldl_sound F F (fun _ h => h) X

theorem closureAux_sound [DecidableEq α] (F : List (FD α)) (n : Nat) (X : Finset α) :
    FDImplies F X (closureAux F n X) := by
  induction n generalizing X with
  | zero => exact FDImplies.refl (Finset.Subset.refl X)
  | succ k ih =>
    simp only [closureAux]
    split
    · exact FDImplies.refl (Finset.Subset.refl X)
    · exact FDImplies.trans (closureStep_sound F X) (ih (closureStep F X))

/-- Soundness of attribute closure: `F ⊢ X → X⁺`. -/
theorem closure_sound [DecidableEq α] (F : List (FD α)) (X : Finset α) :
    FDImplies F X (closure F X) :=
  closureAux_sound F (F.length + 1) X

/-- Any subset of `X⁺` is implied by `X` under Armstrong's axioms. -/
theorem fdImplies_of_subset_closure [DecidableEq α] {F : List (FD α)} {X Y : Finset α}
    (h : Y ⊆ closure F X) : FDImplies F X Y :=
  FDImplies.trans (closure_sound F X) (FDImplies.refl h)

/-- An FD `X → Y` is trivial when `Y ⊆ X`. -/
def isTrivialFD [DecidableEq α] (fd : FD α) : Bool :=
  decide (fd.rhs ⊆ fd.lhs)

/-- `K` is a superkey of `S` when `K ⊆ S.attrs` and `S.attrs ⊆ K⁺`. -/
def isSuperkey [DecidableEq α] (S : RelSchema α) (K : Finset α) : Bool :=
  decide (K ⊆ S.attrs ∧ S.attrs ⊆ closure S.fds K)

/-- `K` is a candidate key when it is a minimal superkey. -/
def isCandidateKey [DecidableEq α] (S : RelSchema α) (K : Finset α) : Bool :=
  isSuperkey S K &&
  decide (∀ K' ∈ K.powerset, K' ≠ K → isSuperkey S K' = false)

/-- An attribute `a` is prime if it belongs to some candidate key of `S`. -/
def isPrimeAttr [DecidableEq α] (S : RelSchema α) (a : α) : Bool :=
  decide (∃ K ∈ S.attrs.powerset, isCandidateKey S K = true ∧ a ∈ K)

/-- Boyce-Codd Normal Form: every non-trivial FD has a superkey LHS. -/
def isBCNF [DecidableEq α] (S : RelSchema α) : Bool :=
  S.fds.all fun fd => isTrivialFD fd || isSuperkey S fd.lhs

/-- Third Normal Form: every non-trivial FD has a superkey LHS or all non-trivial RHS attrs prime. -/
def is3NF [DecidableEq α] (S : RelSchema α) : Bool :=
  S.fds.all fun fd =>
    isTrivialFD fd || isSuperkey S fd.lhs ||
    decide (∀ a ∈ fd.rhs, a ∈ fd.lhs ∨ isPrimeAttr S a = true)

/-- Fundamental theorem: every BCNF relation schema is automatically in 3NF. -/
theorem bcnf_implies_3nf [DecidableEq α] (S : RelSchema α) (h : isBCNF S = true) :
    is3NF S = true := by
  simp only [isBCNF, is3NF, List.all_eq_true] at h ⊢
  intro fd hmem
  have hfd := h fd hmem
  simp only [Bool.or_eq_true] at hfd ⊢
  exact Or.inl hfd

/-- Returns all functional dependencies in `S` that violate BCNF. -/
def bcnfViolations [DecidableEq α] (S : RelSchema α) : List (FD α) :=
  S.fds.filter fun fd => !(isTrivialFD fd || isSuperkey S fd.lhs)

/-- Heath's Theorem check: decomposition `(R1, R2)` of `S` is lossless if `R1 ∪ R2 = S`
    and `R1 ∩ R2` is a superkey of `R1` or `R2`. -/
def isLosslessDecomposition [DecidableEq α] (S R1 R2 : RelSchema α) : Bool :=
  decide (R1.attrs ∪ R2.attrs = S.attrs) &&
  (isSuperkey R1 (R1.attrs ∩ R2.attrs) || isSuperkey R2 (R1.attrs ∩ R2.attrs))

/-- Every foreign key must reference existing columns in `fromTable` and a superkey in `toTable`. -/
def fkValid [DecidableEq α] (tables : List (RelSchema α)) (fk : ForeignKey α) : Bool :=
  match tables.find? (·.name == fk.fromTable), tables.find? (·.name == fk.toTable) with
  | some src, some dst =>
    decide (fk.fromCols ⊆ src.attrs ∧ fk.toCols ⊆ dst.attrs) &&
    isSuperkey dst fk.toCols
  | _, _ => false

end HarbourFormal
