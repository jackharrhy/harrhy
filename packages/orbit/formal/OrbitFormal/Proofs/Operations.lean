import OrbitFormal.Semantics.Operations
import OrbitFormal.Proofs.Zanzibar

/-!
# Universal (`∀ store`, `∀ db`, `∀ op`) Operation, Owner-Tuple & Read-Policy Proofs

Zero application-specific names or catalogs: every theorem below holds for
all Orbit runtime operations, row stores, owner-tuple specs, and read policies.
-/

namespace OrbitFormal.Proofs.Operations

open OrbitFormal
open OrbitFormal.Semantics.Zanzibar
open OrbitFormal.Semantics.Operations
open OrbitFormal.Proofs.Zanzibar

-- ---------------------------------------------------------------------------
-- Row-Level Cross-Tenant Isolation & Reparenting Proofs (`stepUpsert` / `stepDelete`)
-- ---------------------------------------------------------------------------

/-- Universal no-cross-tenant-overwrite theorem (`upsert_preserves_foreign_scope`):
    An actor lacking `op.guardRel` on `existingScope` (`s1`) can NEVER mutate or reparent
    a row owned by `s1`, regardless of what `inputScope` they supply. -/
theorem upsert_preserves_foreign_scope
    (store : Store) (db : RowStore) (actor : Subject) (op : MutationSpec)
    (pk s1 : String) (inputScope : Option String)
    (hScoped : op.guardObjType ≠ "system")
    (hLack : check store actor op.guardRel { objType := op.guardObjType, objId := s1 } = false) :
    stepUpsert store db actor op pk (some s1) inputScope = none := by
  have hne : (op.guardObjType == "system") = false := beq_eq_false_iff_ne.mpr hScoped
  simp [stepUpsert, authorizeUpsert, hne, hLack]

/-- Inductive `Derives` form of `upsert_preserves_foreign_scope` (holds for EVERY fuel bound). -/
theorem upsert_preserves_foreign_scope_derives
    (store : Store) (db : RowStore) (actor : Subject) (op : MutationSpec)
    (pk s1 : String) (inputScope : Option String)
    (hScoped : op.guardObjType ≠ "system")
    (hLack : ¬ Derives store.model store.tuples op.guardObjType s1 op.guardRel actor.subjType actor.subjId) :
    stepUpsert store db actor op pk (some s1) inputScope = none :=
  upsert_preserves_foreign_scope store db actor op pk s1 inputScope hScoped
    (check_eq_false_of_not_derives store actor op.guardRel { objType := op.guardObjType, objId := s1 } hLack)

/-- Persisted-row preservation: if `db` holds a row for `pk` owned by `s1` and `actor` lacks
    `op.guardRel` on `s1`, `stepUpsert` rejects EVERY `(existingScope, inputScope)` pair and
    leaves the foreign row in `db` untouched. -/
theorem upsert_preserves_foreign_db_row
    (store : Store) (db : RowStore) (actor : Subject) (op : MutationSpec)
    (pk s1 : String) (row : RowRecord) (existingScope inputScope : Option String)
    (hScoped : op.guardObjType ≠ "system")
    (hRow : db.lookup pk = some row)
    (hRowScope : row.scope = some s1)
    (hLack : check store actor op.guardRel { objType := op.guardObjType, objId := s1 } = false) :
    stepUpsert store db actor op pk existingScope inputScope = none ∧
    ((stepUpsert store db actor op pk existingScope inputScope).getD db).lookup pk = some row := by
  have hne : (op.guardObjType == "system") = false := beq_eq_false_iff_ne.mpr hScoped
  have hNone : stepUpsert store db actor op pk existingScope inputScope = none := by
    cases existingScope <;>
      simp [stepUpsert, authorizeUpsert, hne, hRow, hRowScope, hLack]
  exact ⟨hNone, by simp [hNone, hRow]⟩

/-- Reparenting authorization theorem: whenever `stepUpsert` reparents an existing row from
    `s1` to a distinct `s2` (`s1 ≠ s2`), `actor` MUST hold `op.guardRel` on BOTH `s1` AND `s2`. -/
theorem upsert_reparent_requires_both_scopes
    (store : Store) (db db' : RowStore) (actor : Subject) (op : MutationSpec)
    (pk s1 s2 : String)
    (hScoped : op.guardObjType ≠ "system")
    (hDistinct : s1 ≠ s2)
    (hStep : stepUpsert store db actor op pk (some s1) (some s2) = some db') :
    check store actor op.guardRel { objType := op.guardObjType, objId := s1 } = true ∧
    check store actor op.guardRel { objType := op.guardObjType, objId := s2 } = true := by
  have hne : (op.guardObjType == "system") = false := beq_eq_false_iff_ne.mpr hScoped
  have hneScope : (s2 == s1) = false := beq_eq_false_iff_ne.mpr (fun h => hDistinct h.symm)
  unfold stepUpsert at hStep
  cases hAuth : authorizeUpsert store db actor op pk (some s1) (some s2) with
  | false => simp [hAuth] at hStep
  | true =>
    unfold authorizeUpsert at hAuth
    simp only [hne, Bool.false_eq_true, ↓reduceIte, hneScope, Bool.and_eq_true] at hAuth
    exact ⟨hAuth.1.1, hAuth.2⟩

/-- Universal no-cross-tenant-delete theorem: an actor lacking `op.guardRel` on `existingScope` (`s1`)
    can NEVER delete a row owned by `s1`, regardless of what `inputScope` they supply. -/
theorem delete_preserves_foreign_scope
    (store : Store) (db : RowStore) (actor : Subject) (op : MutationSpec)
    (pk s1 : String) (inputScope : Option String)
    (hScoped : op.guardObjType ≠ "system")
    (hLack : check store actor op.guardRel { objType := op.guardObjType, objId := s1 } = false) :
    stepDelete store db actor op pk (some s1) inputScope = none := by
  have hne : (op.guardObjType == "system") = false := beq_eq_false_iff_ne.mpr hScoped
  simp [stepDelete, authorizeDelete, hne, hLack]

-- ---------------------------------------------------------------------------
-- Declarative `ownerTuple` Reparent & Delete Revocation Proofs
-- ---------------------------------------------------------------------------

private theorem ownerTupleOf_ne_of_subj_ne
    (spec : OwnerTupleSpec) (pk s1 s2 : String) (hne : s1 ≠ s2) :
    ownerTupleOf spec pk s1 ≠ ownerTupleOf spec pk s2 := by
  intro heq
  have hSubj : (ownerTupleOf spec pk s1).subjId = (ownerTupleOf spec pk s2).subjId :=
    congrArg Tuple.subjId heq
  exact hne hSubj

private theorem not_mem_revoke (store : Store) (t : Tuple) :
    t ∉ (store.revoke t).tuples := by
  simp [Store.revoke]

/-- `maintainOwnerTuple` reparent revocation lemma: whenever `oldSubject ≠ newSubject`,
    `ownerTupleOf spec pk oldSubject` is strictly absent from the resulting tuple store,
    and `ownerTupleOf spec pk newSubject` is present. -/
theorem maintain_reparent_revokes_old_owner_tuple
    (store : Store) (spec : OwnerTupleSpec) (pk oldSubject newSubject : String)
    (hNe : oldSubject ≠ newSubject) :
    ownerTupleOf spec pk oldSubject ∉
      (maintainOwnerTuple store spec pk (some oldSubject) (some newSubject)).tuples ∧
    ownerTupleOf spec pk newSubject ∈
      (maintainOwnerTuple store spec pk (some oldSubject) (some newSubject)).tuples := by
  have hOptNe : (some newSubject : Option String) ≠ some oldSubject := by
    intro h
    cases h
    exact hNe rfl
  have hDec : decide ((some newSubject : Option String) ≠ some oldSubject) = true :=
    decide_eq_true hOptNe
  have hTupleNe : ownerTupleOf spec pk oldSubject ≠ ownerTupleOf spec pk newSubject :=
    ownerTupleOf_ne_of_subj_ne spec pk oldSubject newSubject hNe
  constructor
  · simp only [maintainOwnerTuple, hDec, ↓reduceIte, Store.grant, List.mem_cons, not_or]
    exact ⟨hTupleNe, not_mem_revoke store (ownerTupleOf spec pk oldSubject)⟩
  · simp [maintainOwnerTuple, Store.grant]

/-- Universal reparent revocation theorem (`reparent_revokes_old_owner_tuple`):
    Whenever `stepUpsertTuples` reparents a row with `op.ownerTuple = some spec` from
    `oldSubject` to a distinct `newSubject` (`oldSubject ≠ newSubject`), the old owner tuple
    `spec.objType:<pk>#<spec.rel>@<spec.subjectType>:<oldSubject>` is NEVER in `store'.tuples`,
    and the new owner tuple is granted. -/
theorem reparent_revokes_old_owner_tuple
    (store store' : Store) (db db' : RowStore) (actor : Subject)
    (op : MutationSpec) (spec : OwnerTupleSpec) (pk oldSubject newSubject : String)
    (hOwner : op.ownerTuple = some spec)
    (hNe : oldSubject ≠ newSubject)
    (hStep : stepUpsertTuples store db actor op pk (some oldSubject) (some newSubject) = some (db', store')) :
    ownerTupleOf spec pk oldSubject ∉ store'.tuples ∧
    ownerTupleOf spec pk newSubject ∈ store'.tuples := by
  unfold stepUpsertTuples at hStep
  cases hUp : stepUpsert store db actor op pk (some oldSubject) (some newSubject) with
  | none => simp [hUp] at hStep
  | some nextDb =>
    simp only [hUp, hOwner, Option.some.injEq, Prod.mk.injEq] at hStep
    rcases hStep with ⟨_, rfl⟩
    exact maintain_reparent_revokes_old_owner_tuple store spec pk oldSubject newSubject hNe

/-- Universal delete revocation theorem (`delete_revokes_owner_tuple`):
    Whenever `stepDeleteTuples` deletes a row owned by `oldSubject` under an operation with
    `op.ownerTuple = some spec`, `ownerTupleOf spec pk oldSubject` is NEVER in `store'.tuples`. -/
theorem delete_revokes_owner_tuple
    (store store' : Store) (db db' : RowStore) (actor : Subject)
    (op : MutationSpec) (spec : OwnerTupleSpec) (pk oldSubject : String)
    (inputScope : Option String)
    (hOwner : op.ownerTuple = some spec)
    (hStep : stepDeleteTuples store db actor op pk (some oldSubject) inputScope = some (db', store')) :
    ownerTupleOf spec pk oldSubject ∉ store'.tuples := by
  unfold stepDeleteTuples at hStep
  cases hDel : stepDelete store db actor op pk (some oldSubject) inputScope with
  | none => simp [hDel] at hStep
  | some nextDb =>
    simp only [hDel, hOwner, revokeOwnerTuple, Option.some.injEq, Prod.mk.injEq] at hStep
    rcases hStep with ⟨_, rfl⟩
    exact not_mem_revoke store (ownerTupleOf spec pk oldSubject)

-- ---------------------------------------------------------------------------
-- Universal Fail-Closed Read-Policy Proofs
-- ---------------------------------------------------------------------------

theorem read_policy_anonymous_only_public
    (store : Store) (isOp : Bool) (policy : ReadPolicy) :
    checkReadPolicy store { did := none, isOperator := isOp } policy = true ↔ policy = .«public» := by
  cases policy <;> simp [checkReadPolicy]

theorem read_policy_empty_did_only_public
    (store : Store) (isOp : Bool) (policy : ReadPolicy) :
    checkReadPolicy store { did := some "", isOperator := isOp } policy = true ↔ policy = .«public» := by
  cases policy <;> simp [checkReadPolicy]

theorem read_policy_non_operator_denied
    (store : Store) (didOpt : Option String) :
    checkReadPolicy store { did := didOpt, isOperator := false } .operator = false := by
  cases didOpt <;> simp [checkReadPolicy]

theorem read_policy_unprivileged_capability_denied
    (store : Store) (principal : ReadPrincipal)
    (objType rel : String) (objIdOpt : Option String)
    (hLack : ∀ d, principal.did = some d →
      check store { subjType := "did", subjId := d } rel
        { objType := objType, objId := objIdOpt.getD store.systemId } = false) :
    checkReadPolicy store principal (.capability objType rel objIdOpt) = false := by
  cases hDid : principal.did with
  | none => simp [checkReadPolicy, hDid]
  | some d =>
    by_cases hEmpty : d == ""
    · simp [checkReadPolicy, hDid, hEmpty]
    · simp [checkReadPolicy, hDid, hEmpty, hLack d hDid]

/-- Universal fail-closed read-policy theorem (`read_policy_fail_closed`):
    1. An anonymous principal (`{ did := none, .. }`) can ONLY pass `.public`,
    2. A non-operator principal (`isOperator = false`) can NEVER pass `.operator`, and
    3. A principal lacking `Derives` for `objType:(objIdOpt.getD store.systemId)#rel`
       can NEVER pass `.capability objType rel objIdOpt`. -/
theorem read_policy_fail_closed
    (store : Store) (isOp : Bool) (policy : ReadPolicy)
    (didOpt : Option String) (principal : ReadPrincipal)
    (objType rel : String) (objIdOpt : Option String)
    (hNotDerives : ∀ d, principal.did = some d →
      ¬ Derives store.model store.tuples objType (objIdOpt.getD store.systemId) rel "did" d) :
    (checkReadPolicy store { did := none, isOperator := isOp } policy = true ↔ policy = .«public») ∧
    checkReadPolicy store { did := didOpt, isOperator := false } .operator = false ∧
    checkReadPolicy store principal (.capability objType rel objIdOpt) = false := by
  refine ⟨read_policy_anonymous_only_public store isOp policy,
          read_policy_non_operator_denied store didOpt, ?_⟩
  apply read_policy_unprivileged_capability_denied
  intro d hd
  exact check_eq_false_of_not_derives store { subjType := "did", subjId := d } rel
    { objType := objType, objId := objIdOpt.getD store.systemId } (hNotDerives d hd)

end OrbitFormal.Proofs.Operations
