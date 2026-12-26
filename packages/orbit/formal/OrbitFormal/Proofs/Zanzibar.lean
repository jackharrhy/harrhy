import OrbitFormal.Semantics.Zanzibar

/-!
# Universal (`∀ model`, `∀ tuples`) Mini-Zanzibar Kernel Proofs

Every theorem in this module is 100% generic over arbitrary Zanzibar `ModelSpec`s
and arbitrary `List Tuple` graphs — zero application-specific coupling.
-/

namespace OrbitFormal.Proofs.Zanzibar

open OrbitFormal
open OrbitFormal.Semantics.Zanzibar

/-- Universal monotonicity: adding tuples to ANY Zanzibar graph never revokes an existing permission. -/
theorem derives_monotone {model : ModelSpec} {t1 t2 : List Tuple}
    (hsub : ∀ t, t ∈ t1 → t ∈ t2) :
    (∀ objType objId rel subjType subjId,
      Derives model t1 objType objId rel subjType subjId →
      Derives model t2 objType objId rel subjType subjId) ∧
    (∀ objType objId rel subjType subjId rw,
      DerivesRw model t1 objType objId rel subjType subjId rw →
      DerivesRw model t2 objType objId rel subjType subjId rw) := by
  refine ⟨?_, ?_⟩
  · intro objType objId rel subjType subjId h
    exact (Derives.rec
      (motive_1 := fun oT oI r sT sI _ => Derives model t2 oT oI r sT sI)
      (motive_2 := fun oT oI r sT sI rw _ => DerivesRw model t2 oT oI r sT sI rw)
      (fun hlk _ ih => Derives.step hlk ih)
      (fun hmem => DerivesRw.directExact (hsub _ hmem))
      (fun hmem _ ih => DerivesRw.directUserset (hsub _ hmem) ih)
      (fun _ ih => DerivesRw.computed ih)
      (fun hmem _ ih => DerivesRw.tupleToUserset (hsub _ hmem) ih)
      (fun hmem _ ih => DerivesRw.union hmem ih)
      h)
  · intro objType objId rel subjType subjId rw h
    exact (DerivesRw.rec
      (motive_1 := fun oT oI r sT sI _ => Derives model t2 oT oI r sT sI)
      (motive_2 := fun oT oI r sT sI rw _ => DerivesRw model t2 oT oI r sT sI rw)
      (fun hlk _ ih => Derives.step hlk ih)
      (fun hmem => DerivesRw.directExact (hsub _ hmem))
      (fun hmem _ ih => DerivesRw.directUserset (hsub _ hmem) ih)
      (fun _ ih => DerivesRw.computed ih)
      (fun hmem _ ih => DerivesRw.tupleToUserset (hsub _ hmem) ih)
      (fun hmem _ ih => DerivesRw.union hmem ih)
      h)

-- ---------------------------------------------------------------------------
-- Evaluator Soundness (`evalRebac = true → Derives`)
-- ---------------------------------------------------------------------------

mutual
  private theorem evalRw_sound {fuel : Nat} {model : ModelSpec} {tuples : List Tuple}
      (ih : ∀ oT oI r sT sI, evalRebac fuel model tuples oT oI r sT sI = true →
            Derives model tuples oT oI r sT sI)
      (oT oI r sT sI : String) :
      (rw : Rewrite) → evalRw fuel model tuples oT oI r sT sI rw = true →
      DerivesRw model tuples oT oI r sT sI rw
    | .direct, h => by
      simp only [evalRw, List.any_eq_true] at h
      rcases h with ⟨⟨tObjT, tObjI, tRel, tSubjT, tSubjI, tSubjRel⟩, hmem, ht⟩
      by_cases head : ((tObjT == oT && tObjI == oI) && tRel == r) = true
      · simp only [head, ↓reduceIte] at ht
        simp only [Bool.and_eq_true, beq_iff_eq] at head
        rcases head with ⟨⟨hoT, hoI⟩, hr⟩
        subst hoT; subst hoI; subst hr
        cases tSubjRel with
        | none =>
          simp only [Bool.and_eq_true, beq_iff_eq] at ht
          rcases ht with ⟨hsT, hsI⟩
          subst hsT; subst hsI
          exact DerivesRw.directExact hmem
        | some uRel =>
          simp only at ht
          exact DerivesRw.directUserset hmem (ih tSubjT tSubjI uRel sT sI ht)
      · simp [head] at ht
    | .computed targetRel, h =>
      DerivesRw.computed (ih oT oI targetRel sT sI (by simpa [evalRw] using h))
    | .tupleToUserset tuplesetRel computedRel, h => by
      simp only [evalRw, List.any_eq_true] at h
      rcases h with ⟨⟨tObjT, tObjI, tRel, tSubjT, tSubjI, tSubjRel⟩, hmem, ht⟩
      cases tSubjRel with
      | some uRel => simp [Option.isNone] at ht
      | none =>
        simp only [Option.isNone, Bool.and_true, Bool.and_eq_true, beq_iff_eq] at ht
        rcases ht with ⟨⟨⟨hoT, hoI⟩, hr⟩, heval⟩
        subst hoT; subst hoI; subst hr
        exact DerivesRw.tupleToUserset hmem (ih tSubjT tSubjI computedRel sT sI heval)
    | .union rules, h =>
      let ⟨rw', hmem, hrw'⟩ := evalRwList_sound ih oT oI r sT sI rules (by simpa [evalRw] using h)
      DerivesRw.union hmem hrw'
  termination_by rw => sizeOf rw

  private theorem evalRwList_sound {fuel : Nat} {model : ModelSpec} {tuples : List Tuple}
      (ih : ∀ oT oI r sT sI, evalRebac fuel model tuples oT oI r sT sI = true →
            Derives model tuples oT oI r sT sI)
      (oT oI r sT sI : String) :
      (rs : List Rewrite) → evalRwList fuel model tuples oT oI r sT sI rs = true →
      ∃ rw ∈ rs, DerivesRw model tuples oT oI r sT sI rw
    | [], h => by simp [evalRwList] at h
    | rw :: rs, h => by
      simp only [evalRwList, Bool.or_eq_true] at h
      rcases h with hrw | hrs
      · exact ⟨rw, List.mem_cons_self .., evalRw_sound ih oT oI r sT sI rw hrw⟩
      · rcases evalRwList_sound ih oT oI r sT sI rs hrs with ⟨rw', hmem, hd⟩
        exact ⟨rw', List.mem_cons_of_mem rw hmem, hd⟩
  termination_by rs => sizeOf rs
end

/-- Universal soundness of the executable fuel-bounded evaluator: whenever `evalRebac`
    (or `check`) returns `true` for ANY fuel bound, `Derives` holds mathematically. -/
theorem evalRebac_sound (fuel : Nat) (model : ModelSpec) (tuples : List Tuple) :
    ∀ oT oI r sT sI,
      evalRebac fuel model tuples oT oI r sT sI = true →
      Derives model tuples oT oI r sT sI := by
  induction fuel with
  | zero =>
    intro oT oI r sT sI h
    simp [evalRebac] at h
  | succ fuel' ih =>
    intro oT oI r sT sI h
    simp only [evalRebac] at h
    cases hlk : lookupRewrite model oT r with
    | none => simp [hlk] at h
    | some rw =>
      simp only [hlk] at h
      exact Derives.step hlk (evalRw_sound ih oT oI r sT sI rw h)

theorem check_sound (store : Store) (actor : Subject) (rel : String) (obj : ObjectRef)
    (h : check store actor rel obj = true) :
    Derives store.model store.tuples obj.objType obj.objId rel actor.subjType actor.subjId :=
  evalRebac_sound store.fuel store.model store.tuples obj.objType obj.objId rel actor.subjType actor.subjId h

theorem check_eq_false_of_not_derives (store : Store) (actor : Subject) (rel : String) (obj : ObjectRef)
    (h : ¬ Derives store.model store.tuples obj.objType obj.objId rel actor.subjType actor.subjId) :
    check store actor rel obj = false := by
  cases hc : check store actor rel obj with
  | false => rfl
  | true => exact absurd (check_sound store actor rel obj hc) h

-- ---------------------------------------------------------------------------
-- Model Lookup Lemmas & Universal Bilateral Parent-Tuple Non-Escalation
-- ---------------------------------------------------------------------------

private theorem list_find?_mem {α : Type} (p : α → Bool) {x : α} :
    ∀ (xs : List α), xs.find? p = some x → x ∈ xs ∧ p x = true
  | [], h => by cases h
  | y :: ys, h => by
    simp only [List.find?] at h
    cases hpy : p y with
    | true =>
      simp [hpy] at h
      subst h
      exact ⟨List.mem_cons_self .., hpy⟩
    | false =>
      simp [hpy] at h
      rcases list_find?_mem p ys h with ⟨hm, hp⟩
      exact ⟨List.mem_cons_of_mem y hm, hp⟩

theorem lookupRewrite_mem {model : ModelSpec} {oT rel : String} {rw : Rewrite}
    (h : lookupRewrite model oT rel = some rw) :
    ∃ rule ∈ model, rule.objType = oT ∧ rule.rel = rel ∧ rule.rewrite = rw := by
  unfold lookupRewrite at h
  cases hfind : model.find? (fun r => r.objType == oT && r.rel == rel) with
  | none => simp [hfind] at h
  | some rule =>
    simp only [hfind, Option.some.injEq] at h
    rcases list_find?_mem _ model hfind with ⟨hmem, hp⟩
    simp only [Bool.and_eq_true, beq_iff_eq] at hp
    exact ⟨rule, hmem, hp.1, hp.2, h⟩

mutual
  def rwHasParent : Rewrite → Bool
    | .direct => false
    | .computed _ => false
    | .tupleToUserset tRel _ => tRel == "parent"
    | .union rs => rwListHasParent rs
  termination_by rw => sizeOf rw

  def rwListHasParent : List Rewrite → Bool
    | [] => false
    | r :: rs => rwHasParent r || rwListHasParent rs
  termination_by rs => sizeOf rs
end

theorem rwListHasParent_of_mem :
    ∀ {rs : List Rewrite} {rw : Rewrite}, rw ∈ rs → rwHasParent rw = true → rwListHasParent rs = true
  | [], _, hmem, _ => by simp at hmem
  | r :: rs, rw, hmem, hrw => by
    simp only [rwListHasParent, Bool.or_eq_true]
    rcases List.mem_cons.mp hmem with rfl | htail
    · exact Or.inl hrw
    · exact Or.inr (rwListHasParent_of_mem htail hrw)

/-- Universal parent-grant derivation preservation over ANY `model : ModelSpec`:
    if `"parent"` is a pure tupleset link (not a computed/defined relation) and the actor
    already derives every relation on `entity:<childId>` whose rewrite references `"parent"`,
    adding `parentTuple childId parentId` grants the actor zero new derivations anywhere in the graph. -/
theorem authorized_parent_grant_preserves_derives
    (model : ModelSpec) (tuples : List Tuple) (childId parentId actorT actorI : String)
    (hNoParentRule : ∀ oT rw, lookupRewrite model oT "parent" ≠ some rw)
    (hParentClosed : ∀ oT rel rw,
      lookupRewrite model oT rel = some rw →
      rwHasParent rw = true →
      oT = "entity" ∧ Derives model tuples "entity" childId rel actorT actorI) :
    ∀ oT oI rel,
      Derives model (parentTuple childId parentId :: tuples) oT oI rel actorT actorI →
      Derives model tuples oT oI rel actorT actorI := by
  intro oT oI rel h
  exact (Derives.rec
    (motive_1 := fun oT oI rel sT sI _ =>
      sT = actorT → sI = actorI →
      Derives model tuples oT oI rel actorT actorI)
    (motive_2 := fun oT oI rel sT sI rw _ =>
      sT = actorT → sI = actorI →
      DerivesRw model tuples oT oI rel actorT actorI rw ∨
      (oT = "entity" ∧ oI = childId ∧ (rel = "parent" ∨ rwHasParent rw = true)))
    (fun {oT oI rel sT sI rw} hlk _ ih hsT hsI => by
      rcases ih hsT hsI with hrw' | ⟨hoT, hoI, hpar | hrwPar⟩
      · exact Derives.step hlk hrw'
      · subst hpar; exact absurd hlk (hNoParentRule oT rw)
      · rcases hParentClosed oT rel rw hlk hrwPar with ⟨_, hDer⟩
        subst hoT; subst hoI; exact hDer)
    (fun {oT oI rel sT sI} hmem hsT hsI => by
      subst hsT; subst hsI
      rcases List.mem_cons.mp hmem with heq | hmem'
      · simp [parentTuple] at heq
        rcases heq with ⟨hoT, hoI, hrel, _, _⟩
        exact Or.inr ⟨hoT, hoI, Or.inl hrel⟩
      · exact Or.inl (DerivesRw.directExact hmem'))
    (fun {oT oI rel uType uId uRel sT sI} hmem _ ih hsT hsI => by
      rcases List.mem_cons.mp hmem with heq | hmem'
      · simp [parentTuple] at heq
      · have hd := ih hsT hsI
        subst hsT; subst hsI
        exact Or.inl (DerivesRw.directUserset hmem' hd))
    (fun _ ih hsT hsI => Or.inl (DerivesRw.computed (ih hsT hsI)))
    (fun {oT oI rel tuplesetRel computedRel pType pId sT sI} hmem _ ih hsT hsI => by
      rcases List.mem_cons.mp hmem with heq | hmem'
      · simp [parentTuple] at heq
        rcases heq with ⟨hoT, hoI, htRel, _, _⟩
        subst htRel
        exact Or.inr ⟨hoT, hoI, Or.inr (by simp [rwHasParent])⟩
      · have hd := ih hsT hsI
        subst hsT; subst hsI
        exact Or.inl (DerivesRw.tupleToUserset hmem' hd))
    (fun {oT oI rel sT sI rules rw} hmem_rw _ ih hsT hsI => by
      rcases ih hsT hsI with hrw' | ⟨hoT, hoI, hpar | hrwPar⟩
      · exact Or.inl (DerivesRw.union hmem_rw hrw')
      · exact Or.inr ⟨hoT, hoI, Or.inl hpar⟩
      · exact Or.inr ⟨hoT, hoI, Or.inr (by simp [rwHasParent, rwListHasParent_of_mem hmem_rw hrwPar])⟩)
    h) rfl rfl

/-- Direct unilateral hijack block: an actor lacking `system#manage_entities` (and `superadmin`)
    and lacking `entity:E2#manage_entities` can NEVER pass `canGrantParentTuple` with child `E2`. -/
theorem cannot_reparent_foreign_entity
    (store : Store) (actor : Subject) (E2 childKind parentId parentKind : String)
    (hNoSys : hasSystemManageEntities store actor = false)
    (hNoE2 : check store actor "manage_entities" { objType := "entity", objId := E2 } = false) :
    canGrantParentTuple store actor E2 childKind parentId parentKind = false := by
  simp [canGrantParentTuple, hNoSys, hNoE2]

/-- Single-entity admin isolation: an actor holding `manage_entities` ONLY on `E1`
    (and lacking `system#manage_entities`) cannot pass `canGrantParentTuple` for ANY
    `(childId, parentId)` pair, because distinct endpoints force at least one endpoint `≠ E1`. -/
theorem single_entity_admin_cannot_mint_parent
    (store : Store) (actor : Subject) (E1 : String)
    (hNoSys : hasSystemManageEntities store actor = false)
    (hOnlyE1 : ∀ e, e ≠ E1 → check store actor "manage_entities" { objType := "entity", objId := e } = false)
    (childId childKind parentId parentKind : String) :
    canGrantParentTuple store actor childId childKind parentId parentKind = false ∧
    stepGrantParentTuple store actor childId childKind parentId parentKind = none := by
  have hFalse : canGrantParentTuple store actor childId childKind parentId parentKind = false := by
    by_cases hc : childId = E1
    · subst hc
      by_cases hp : parentId = childId
      · subst hp; simp [canGrantParentTuple]
      · have hpFalse := hOnlyE1 parentId hp
        simp [canGrantParentTuple, hNoSys, hpFalse]
    · have hcFalse := hOnlyE1 childId hc
      simp [canGrantParentTuple, hNoSys, hcFalse]
  exact ⟨hFalse, by simp [stepGrantParentTuple, hFalse]⟩

/-- Universal non-escalation theorem (`no_unilateral_parent_escalation`) over ANY parent-hierarchy `Store`:
    An actor lacking `system#manage_entities` and lacking `entity:E2#manage_entities` can NEVER
    mint an `entity#parent` tuple via `stepGrantParentTuple` that flips
    `check(store, actor, r, entity:E2)` from `false` to `true` for any unrelated `E2 ≠ E1`. -/
theorem no_unilateral_parent_escalation
    (store store' : Store) (actor : Subject)
    (E1 E2 r childId childKind parentId parentKind : String)
    (_hNe : E2 ≠ E1)
    (hNoParentRule : ∀ oT rw, lookupRewrite store.model oT "parent" ≠ some rw)
    (hSuperImpliesSysManage :
      Derives store.model store.tuples "system" store.systemId "superadmin" actor.subjType actor.subjId →
      Derives store.model store.tuples "system" store.systemId "manage_entities" actor.subjType actor.subjId)
    (hParentClosed : ∀ cId,
      Derives store.model store.tuples "entity" cId "manage_entities" actor.subjType actor.subjId →
      ∀ oT rel rw, lookupRewrite store.model oT rel = some rw → rwHasParent rw = true →
        oT = "entity" ∧ Derives store.model store.tuples "entity" cId rel actor.subjType actor.subjId)
    (hNoSysManage : ¬ Derives store.model store.tuples
      "system" store.systemId "manage_entities" actor.subjType actor.subjId)
    (_hNoE2Manage : ¬ Derives store.model store.tuples
      "entity" E2 "manage_entities" actor.subjType actor.subjId)
    (hNotBefore : ¬ Derives store.model store.tuples
      "entity" E2 r actor.subjType actor.subjId)
    (hStep : stepGrantParentTuple store actor childId childKind parentId parentKind = some store') :
    check store actor r { objType := "entity", objId := E2 } = false ∧
    check store' actor r { objType := "entity", objId := E2 } = false := by
  have hBeforeFalse : check store actor r { objType := "entity", objId := E2 } = false :=
    check_eq_false_of_not_derives _ _ _ _ hNotBefore
  have hNoSuper : ¬ Derives store.model store.tuples
      "system" store.systemId "superadmin" actor.subjType actor.subjId :=
    fun hSup => hNoSysManage (hSuperImpliesSysManage hSup)
  have hSysFalse : hasSystemManageEntities store actor = false := by
    have h1 : check store actor "manage_entities" { objType := "system", objId := store.systemId } = false :=
      check_eq_false_of_not_derives _ _ _ _ hNoSysManage
    have h2 : check store actor "superadmin" { objType := "system", objId := store.systemId } = false :=
      check_eq_false_of_not_derives _ _ _ _ hNoSuper
    simp [hasSystemManageEntities, h1, h2]
  unfold stepGrantParentTuple at hStep
  cases hCan : canGrantParentTuple store actor childId childKind parentId parentKind with
  | false => simp [hCan] at hStep
  | true =>
    simp only [hCan, ↓reduceIte, Option.some.injEq] at hStep
    unfold canGrantParentTuple at hCan
    simp only [hSysFalse, Bool.false_or, Bool.and_eq_true] at hCan
    have hChildCheck : check store actor "manage_entities" { objType := "entity", objId := childId } = true :=
      hCan.1.2.1
    have hChildManage : Derives store.model store.tuples
        "entity" childId "manage_entities" actor.subjType actor.subjId :=
      check_sound store actor "manage_entities" { objType := "entity", objId := childId } hChildCheck
    have hNotAfter : ¬ Derives store'.model store'.tuples "entity" E2 r actor.subjType actor.subjId := by
      subst hStep
      simp only [Store.grant]
      intro hDerAfter
      exact hNotBefore
        (authorized_parent_grant_preserves_derives store.model store.tuples childId parentId
          actor.subjType actor.subjId hNoParentRule (hParentClosed childId hChildManage)
          "entity" E2 r hDerAfter)
    exact ⟨hBeforeFalse, check_eq_false_of_not_derives store' actor r { objType := "entity", objId := E2 } hNotAfter⟩

end OrbitFormal.Proofs.Zanzibar
