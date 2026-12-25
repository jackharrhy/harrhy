import HarrhyFormal.Semantics.NormalForm
import HarrhyFormal.Data.Orbit
import HarrhyFormal.Data.TeaCMS
import HarrhyFormal.Data.Telemetry
import HarrhyFormal.Data.Harbour
import HarrhyFormal.Data.Plow
import HarrhyFormal.Data.Fourm
import HarrhyFormal.Data.Fire
import HarrhyFormal.Data.Cameras
import HarrhyFormal.Data.Weather
import HarrhyFormal.Data.Streets
import HarrhyFormal.Data.Power
import HarrhyFormal.Data.Closures
import HarrhyFormal.Data.Transit

/-!
# Normal Form Meta-Theorems & Monorepo Schema Proofs (Pure Lean 4 Core)
-/

namespace HarrhyFormal.Proofs.NormalForm

open HarrhyFormal.Data
open HarrhyFormal.Semantics.NormalForm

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

-- All 31 tables across the monorepo pass non-vacuous BCNF (non-empty PK, unique cols, all FDs)
theorem orbit_tables_bcnf : Data.Orbit.tableSpecs.all isBCNF = true := by decide
theorem teacms_tables_bcnf : Data.TeaCMS.allTableSpecs.all isBCNF = true := by decide
theorem telemetry_tables_bcnf : Data.Telemetry.tableSpecs.all isBCNF = true := by decide
theorem harbour_tables_bcnf : Data.Harbour.tableSpecs.all isBCNF = true := by decide
theorem plow_tables_bcnf : Data.Plow.tableSpecs.all isBCNF = true := by decide
theorem plow_source_tables_bcnf : Data.Plow.sourceTableSpecs.all isBCNF = true := by decide
theorem plow_camera_tables_bcnf : Data.Cameras.cameraTableSpecs.all isBCNF = true := by decide
theorem plow_weather_tables_bcnf : Data.Weather.weatherTableSpecs.all isBCNF = true := by decide
theorem plow_streets_tables_bcnf : Data.Streets.streetsTableSpecs.all isBCNF = true := by decide
theorem plow_power_tables_bcnf : Data.Power.powerTableSpecs.all isBCNF = true := by decide

theorem plow_closures_tables_bcnf : Data.Closures.closuresTableSpecs.all isBCNF = true := by decide

theorem plow_transit_tables_bcnf : Data.Transit.transitTableSpecs.all isBCNF = true := by decide

theorem fourm_tables_bcnf : Data.Fourm.tableSpecs.all isBCNF = true := by decide

theorem fire_tables_bcnf : Data.Fire.tableSpecs.all isBCNF = true := by decide

-- All intra-Orb relationships across all 4 domains pass column existence, SqlType match, and superkey target checks
theorem orbit_rels_valid : Data.Orbit.relations.all (tableRelValid Data.Orbit.tableSpecs) = true := by decide
theorem teacms_rels_valid : Data.TeaCMS.relations.all (tableRelValid Data.TeaCMS.allTableSpecs) = true := by decide
theorem telemetry_rels_valid : Data.Telemetry.relations.all (tableRelValid Data.Telemetry.tableSpecs) = true := by decide
theorem harbour_fks_valid : Data.Harbour.relations.all (tableRelValid Data.Harbour.tableSpecs) = true := by decide
theorem plow_source_rels_valid : Data.Plow.sourceRelations.all (tableRelValid Data.Plow.sourceTableSpecs) = true := by decide
theorem plow_camera_rels_valid : Data.Cameras.cameraRelations.all (tableRelValid Data.Cameras.cameraTableSpecs) = true := by decide
theorem fourm_rels_valid : Data.Fourm.relations.all (tableRelValid Data.Fourm.tableSpecs) = true := by decide

end HarrhyFormal.Proofs.NormalForm
