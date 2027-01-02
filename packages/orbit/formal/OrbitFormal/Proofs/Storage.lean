import OrbitFormal.Semantics.Topology

/-!
# Universal Storage Contract Proofs

Proves universally (for ALL `KeyTransform`s, ALL prefixes, and ALL object keys)
that `applyKeyTransformChars` is a left inverse of `invertKeyTransformChars`
whenever the transform is valid for the rule's prefix and the key belongs to that prefix.
-/

namespace OrbitFormal.Proofs.Storage

open OrbitFormal
open OrbitFormal.Semantics.Topology

private theorem list_isPrefixOf_append {α : Type} [BEq α] [LawfulBEq α]
    (a b : List α) : a.isPrefixOf (a ++ b) = true := by
  induction a with
  | nil => rfl
  | cons x xs ih =>
    simp [ih]

private theorem list_isPrefixOf_trans {α : Type} [BEq α] [LawfulBEq α]
    {a b c : List α} (hab : a.isPrefixOf b = true) (hbc : b.isPrefixOf c = true) :
    a.isPrefixOf c = true := by
  induction a generalizing b c with
  | nil => rfl
  | cons x xs ih =>
    cases b with
    | nil => simp [List.isPrefixOf] at hab
    | cons y ys =>
      cases c with
      | nil => simp [List.isPrefixOf] at hbc
      | cons z zs =>
        simp only [List.isPrefixOf, Bool.and_eq_true, beq_iff_eq] at hab hbc ⊢
        exact ⟨hab.1.trans hbc.1, ih hab.2 hbc.2⟩

private theorem list_prefix_append_drop {α : Type} [BEq α] [LawfulBEq α]
    {a b : List α} (h : a.isPrefixOf b = true) :
    a ++ b.drop a.length = b := by
  induction a generalizing b with
  | nil => simp
  | cons x xs ih =>
    cases b with
    | nil => simp [List.isPrefixOf] at h
    | cons y ys =>
      simp only [List.isPrefixOf, Bool.and_eq_true, beq_iff_eq] at h
      simp [h.1, ih h.2]

/-- Universal round-trip theorem: for any valid `KeyTransform` on `keyPrefix` and any
    R2 key `k` inside `keyPrefix`, inverting `k` to its DB column value and re-applying
    the transform recovers `k` identically. -/
theorem apply_invert_key_transform
    (t : KeyTransform) (keyPrefix : String) (k : List Char)
    (hValid : keyTransformValidForPrefix keyPrefix t = true)
    (hInPrefix : keyPrefix.toList.isPrefixOf k = true) :
    applyKeyTransformChars t (invertKeyTransformChars t k) = k := by
  cases t with
  | identity =>
    rfl
  | rewritePrefix fromP toP =>
    simp only [keyTransformValidForPrefix, isStringPrefix, Bool.and_eq_true] at hValid
    have hToInK : toP.toList.isPrefixOf k = true :=
      list_isPrefixOf_trans hValid.2 hInPrefix
    simp only [invertKeyTransformChars, hToInK, ↓reduceIte]
    have hFromPrefix : fromP.toList.isPrefixOf (fromP.toList ++ k.drop toP.toList.length) = true :=
      list_isPrefixOf_append fromP.toList (k.drop toP.toList.length)
    simp only [applyKeyTransformChars, hFromPrefix, ↓reduceIte]
    rw [List.drop_left]
    exact list_prefix_append_drop hToInK

/-- Reverse universal round-trip theorem: for any `rewritePrefix fromP toP` and any
    DB column value `v` starting with `fromP`, applying `KeyTransform` and then
    inverting recovers `v` identically. -/
theorem invert_apply_key_transform
    (fromP toP : String) (v : List Char)
    (hInFrom : fromP.toList.isPrefixOf v = true) :
    invertKeyTransformChars (.rewritePrefix fromP toP)
      (applyKeyTransformChars (.rewritePrefix fromP toP) v) = v := by
  simp only [applyKeyTransformChars, hInFrom, ↓reduceIte]
  have hToPrefix : toP.toList.isPrefixOf (toP.toList ++ v.drop fromP.toList.length) = true :=
    list_isPrefixOf_append toP.toList (v.drop fromP.toList.length)
  simp only [invertKeyTransformChars, hToPrefix, ↓reduceIte]
  rw [List.drop_left]
  exact list_prefix_append_drop hInFrom

end OrbitFormal.Proofs.Storage
