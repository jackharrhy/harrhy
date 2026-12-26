import OrbitFormal.Semantics.NormalForm
import OrbitFormal.Orbit

/-!
# Normal Form Universal Meta-Theorems & Orbit Core Table Proofs (Pure Lean 4 Core)
-/

namespace OrbitFormal.Proofs.NormalForm

open OrbitFormal
open OrbitFormal.Semantics.NormalForm

private theorem sub_refl (X : List String) : Sub X X :=
  fun _ h => h

private theorem sub_trans {X Y Z : List String} (h1 : Sub X Y) (h2 : Sub Y Z) : Sub X Z :=
  fun x hx => h2 x (h1 x hx)

private theorem sub_union_left (X Y : List String) : Sub X (listUnion X Y) := by
  intro x hx
  simp only [listUnion, List.mem_append]
  exact Or.inl hx

private theorem listSub_sound {xs ys : List String} (h : listSub xs ys = true) : Sub xs ys := by
  intro x hx
  simp only [listSub, List.all_eq_true, List.contains_eq_mem, decide_eq_true_eq] at h
  exact h x hx

private theorem sub_union_of_append (X Y : List String) : Sub (listUnion X Y) (Y ++ X) := by
  intro x hx
  simp only [listUnion, List.mem_append, List.mem_filter] at hx ⊢
  cases hx with
  | inl h => exact Or.inr h
  | inr h => exact Or.inl h.1

private theorem foldl_sub (fs : List FD) (init : List String) :
    Sub init (fs.foldl (fun acc fd => if listSub fd.lhs acc then listUnion acc fd.rhs else acc) init) := by
  induction fs generalizing init with
  | nil => exact sub_refl init
  | cons fd rest ih =>
    simp only [List.foldl_cons]
    split
    · exact sub_trans (sub_union_left init fd.rhs) (ih (listUnion init fd.rhs))
    · exact ih init

theorem subset_closureStep (F : List FD) (X : List String) :
    Sub X (closureStep F X) :=
  foldl_sub F X

theorem subset_closureAux (F : List FD) (n : Nat) (X : List String) :
    Sub X (closureAux F n X) := by
  induction n generalizing X with
  | zero => exact sub_refl X
  | succ k ih =>
    simp only [closureAux]
    split
    · exact sub_refl X
    · exact sub_trans (subset_closureStep F X) (ih (closureStep F X))

/-- Universal theorem: every attribute set is a subset of its closure (`X ⊆ X⁺`). -/
theorem subset_closure (F : List FD) (X : List String) :
    Sub X (closure F X) :=
  subset_closureAux F (F.length + 1) X

private theorem fdImplies_union_rhs {F : List FD} {acc : List String} {fd : FD}
    (hmem : fd ∈ F) (hcov : listSub fd.lhs acc = true) :
    FDImplies F acc (listUnion acc fd.rhs) := by
  have h1 : FDImplies F acc fd.lhs := FDImplies.refl (listSub_sound hcov)
  have h2 : FDImplies F acc fd.rhs := FDImplies.trans h1 (FDImplies.mem hmem)
  have h3 : FDImplies F (acc ++ acc) (fd.rhs ++ acc) := FDImplies.aug h2
  have hdup : FDImplies F acc (acc ++ acc) := FDImplies.refl (fun x hx => by
    simp only [List.mem_append] at hx
    exact hx.elim id id)
  exact FDImplies.trans (FDImplies.trans hdup h3) (FDImplies.refl (sub_union_of_append acc fd.rhs))

private theorem foldl_sound (F : List FD) :
    ∀ (fs : List FD), (∀ fd ∈ fs, fd ∈ F) →
    ∀ (init : List String),
      FDImplies F init (fs.foldl (fun acc fd => if listSub fd.lhs acc then listUnion acc fd.rhs else acc) init)
  | [], _, init => FDImplies.refl (sub_refl init)
  | fd :: rest, hsub, init => by
    simp only [List.foldl_cons]
    have hfd : fd ∈ F := hsub fd (List.mem_cons_self ..)
    have hrest : ∀ f ∈ rest, f ∈ F := fun f hf => hsub f (List.mem_cons_of_mem _ hf)
    split
    · rename_i hcov
      exact FDImplies.trans (fdImplies_union_rhs hfd hcov) (foldl_sound F rest hrest (listUnion init fd.rhs))
    · exact foldl_sound F rest hrest init

/-- Universal soundness of attribute closure w.r.t. Armstrong's axioms (`F ⊢ X → X⁺`). -/
theorem closure_sound (F : List FD) (X : List String) :
    FDImplies F X (closure F X) := by
  have hstep : ∀ n (Y : List String), FDImplies F Y (closureAux F n Y) := by
    intro n
    induction n with
    | zero => intro Y; exact FDImplies.refl (sub_refl Y)
    | succ k ih =>
      intro Y
      simp only [closureAux]
      split
      · exact FDImplies.refl (sub_refl Y)
      · exact FDImplies.trans (foldl_sound F F (fun _ h => h) Y) (ih (closureStep F Y))
  exact hstep (F.length + 1) X

theorem fdImplies_of_subset_closure {F : List FD} {X Y : List String}
    (h : Sub Y (closure F X)) : FDImplies F X Y :=
  FDImplies.trans (closure_sound F X) (FDImplies.refl h)

/-- Core `orbit_tuples` and `orbit_audit_log` tables satisfy non-vacuous BCNF. -/
theorem orbit_tables_bcnf : Orbit.tableSpecs.all isBCNF = true := by decide

/-- Core `orbit_audit_log` ↔ `orbit_tuples` relationship is type-checked and valid. -/
theorem orbit_rels_valid : Orbit.relations.all (tableRelValid Orbit.tableSpecs) = true := by decide

end OrbitFormal.Proofs.NormalForm
