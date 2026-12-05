import HarrhyFormal.Data.Types

/-!
# Mini-Zanzibar (ReBAC) Formal Semantics (Inductive `Derives` — Zero Fuel Bounds)

Defines the exact mathematical relation `Derives model tuples objType objId rel subjType subjId`
so we can prove **universal `∀ tuples` security theorems** (monotonicity, non-escalation,
delegation boundaries, cross-tenant isolation) over EVERY possible graph, not just sample fixtures.
-/

namespace HarrhyFormal.Semantics.Zanzibar

open HarrhyFormal.Data

def lookupRewrite (model : ModelSpec) (objType rel : String) : Option Rewrite :=
  match model.find? fun r => r.objType == objType && r.rel == rel with
  | some r => some r.rewrite
  | none => none

mutual
  /-- Mathematical Zanzibar derivation: `subj` holds `rel` on `obj` under `model` & `tuples`. -/
  inductive Derives (model : ModelSpec) (tuples : List Tuple) :
      String → String → String → String → String → Prop
    | step {objType objId rel subjType subjId rw} :
        lookupRewrite model objType rel = some rw →
        DerivesRw model tuples objType objId rel subjType subjId rw →
        Derives model tuples objType objId rel subjType subjId

  inductive DerivesRw (model : ModelSpec) (tuples : List Tuple) :
      String → String → String → String → String → Rewrite → Prop
    | directExact {objType objId rel subjType subjId} :
        { objType, objId, rel, subjType, subjId, subjRel := none } ∈ tuples →
        DerivesRw model tuples objType objId rel subjType subjId .direct
    | directUserset {objType objId rel uType uId uRel subjType subjId} :
        { objType, objId, rel, subjType := uType, subjId := uId, subjRel := some uRel } ∈ tuples →
        Derives model tuples uType uId uRel subjType subjId →
        DerivesRw model tuples objType objId rel subjType subjId .direct
    | computed {objType objId rel targetRel subjType subjId} :
        Derives model tuples objType objId targetRel subjType subjId →
        DerivesRw model tuples objType objId rel subjType subjId (.computed targetRel)
    | tupleToUserset {objType objId rel tuplesetRel computedRel pType pId subjType subjId} :
        { objType, objId, rel := tuplesetRel, subjType := pType, subjId := pId, subjRel := none } ∈ tuples →
        Derives model tuples pType pId computedRel subjType subjId →
        DerivesRw model tuples objType objId rel subjType subjId (.tupleToUserset tuplesetRel computedRel)
    | union {objType objId rel subjType subjId rules rw} :
        rw ∈ rules →
        DerivesRw model tuples objType objId rel subjType subjId rw →
        DerivesRw model tuples objType objId rel subjType subjId (.union rules)
end

mutual
  /-- Executable fuel-bounded Zanzibar evaluator used for Lean → TypeScript DRT vector generation. -/
  def evalRebac (fuel : Nat) (model : ModelSpec) (tuples : List Tuple)
      (objType objId rel subjType subjId : String) : Bool :=
    match fuel with
    | 0 => false
    | fuel' + 1 =>
      match lookupRewrite model objType rel with
      | none => false
      | some rw => evalRw fuel' model tuples objType objId rel subjType subjId rw
  termination_by (fuel, 0)

  def evalRw (fuel : Nat) (model : ModelSpec) (tuples : List Tuple)
      (objType objId rel subjType subjId : String) : Rewrite → Bool
    | .direct =>
      tuples.any fun t =>
        if t.objType == objType && t.objId == objId && t.rel == rel then
          match t.subjRel with
          | none => t.subjType == subjType && t.subjId == subjId
          | some uRel => evalRebac fuel model tuples t.subjType t.subjId uRel subjType subjId
        else false
    | .computed targetRel =>
      evalRebac fuel model tuples objType objId targetRel subjType subjId
    | .tupleToUserset tuplesetRel computedRel =>
      tuples.any fun t =>
        t.objType == objType && t.objId == objId && t.rel == tuplesetRel && t.subjRel.isNone &&
        evalRebac fuel model tuples t.subjType t.subjId computedRel subjType subjId
    | .union rules =>
      evalRwList fuel model tuples objType objId rel subjType subjId rules
  termination_by rw => (fuel, sizeOf rw + 1)

  def evalRwList (fuel : Nat) (model : ModelSpec) (tuples : List Tuple)
      (objType objId rel subjType subjId : String) : List Rewrite → Bool
    | [] => false
    | r :: rs =>
      evalRw fuel model tuples objType objId rel subjType subjId r ||
      evalRwList fuel model tuples objType objId rel subjType subjId rs
  termination_by rs => (fuel, sizeOf rs + 1)
end

end HarrhyFormal.Semantics.Zanzibar
