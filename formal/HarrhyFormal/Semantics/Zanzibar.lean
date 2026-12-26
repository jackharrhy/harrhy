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

/-- Typed ReBAC subject principal (defaults to ATProto DID subject type `"did"`). -/
structure Subject where
  subjType : String := "did"
  subjId : String
  deriving DecidableEq, Repr, BEq

/-- Typed ReBAC target object reference (`objectType:objectId`). -/
structure ObjectRef where
  objType : String
  objId : String
  deriving DecidableEq, Repr, BEq

/-- Executable Zanzibar ReBAC store pairing `model`, `tuples`, `systemId`, and recursion `fuel`. -/
structure Store where
  model : ModelSpec
  tuples : List Tuple
  systemId : String := "harbour"
  fuel : Nat := 16
  deriving Repr, BEq

/-- Executable Zanzibar permission check (`check(store, actor, rel, obj)`). -/
def check (store : Store) (actor : Subject) (rel : String) (obj : ObjectRef) : Bool :=
  evalRebac store.fuel store.model store.tuples obj.objType obj.objId rel actor.subjType actor.subjId

/-- Pure tuple insertion returning an updated `Store`. -/
def Store.grant (store : Store) (t : Tuple) : Store :=
  { store with tuples := t :: store.tuples }

/-- Pure tuple revocation removing all occurrences of `t` from `store.tuples`. -/
def Store.revoke (store : Store) (t : Tuple) : Store :=
  { store with tuples := store.tuples.filter fun x => decide (x ≠ t) }

/-- Canonical `entity#parent` tuple linking child `entityId` to parent `relatedEntityId`. -/
def parentTuple (entityId relatedEntityId : String) : Tuple :=
  { objType := "entity"
    objId := entityId
    rel := "parent"
    subjType := "entity"
    subjId := relatedEntityId
    subjRel := none }

/-- System-level entity management check (`system#manage_entities` or `system#superadmin`). -/
def hasSystemManageEntities (store : Store) (actor : Subject) : Bool :=
  check store actor "manage_entities" { objType := "system", objId := store.systemId } ||
  check store actor "superadmin" { objType := "system", objId := store.systemId }

/-- Meta-authorization predicate for minting `entity:<entityId>#parent@entity:<relatedEntityId>`
    (mirrors `setEntityRelation` in `apps/hub/src/orbs/harbour/store/mutations.ts`).
    Requires:
    1. Distinct endpoints (`entityId != relatedEntityId`),
    2. Either `system#manage_entities` (including `superadmin`) OR `entity#manage_entities`
       on BOTH `entityId` AND `relatedEntityId`, AND
    3. Umbrella/system eligibility: child kind is `"company"` and parent kind is either
       `"umbrella"` or (`"company"` when actor holds `system#manage_entities`). -/
def canGrantParentTuple (store : Store) (actor : Subject)
    (entityId entityKind relatedEntityId relatedEntityKind : String) : Bool :=
  let sysManage := hasSystemManageEntities store actor
  let bothAuthorized :=
    sysManage ||
    (check store actor "manage_entities" { objType := "entity", objId := entityId } &&
     check store actor "manage_entities" { objType := "entity", objId := relatedEntityId })
  let kindEligible :=
    entityKind == "company" &&
    (relatedEntityKind == "umbrella" || (relatedEntityKind == "company" && sysManage))
  (entityId != relatedEntityId) && bothAuthorized && kindEligible

/-- Meta-authorized transition minting `parentTuple entityId relatedEntityId` iff
    `canGrantParentTuple` succeeds. -/
def stepGrantParentTuple (store : Store) (actor : Subject)
    (entityId entityKind relatedEntityId relatedEntityKind : String) : Option Store :=
  if canGrantParentTuple store actor entityId entityKind relatedEntityId relatedEntityKind then
    some (store.grant (parentTuple entityId relatedEntityId))
  else
    none

end HarrhyFormal.Semantics.Zanzibar
