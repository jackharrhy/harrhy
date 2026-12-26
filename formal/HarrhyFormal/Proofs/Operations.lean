import HarrhyFormal.Semantics.Operations
import HarrhyFormal.Proofs.Zanzibar
import HarrhyFormal.Data.Harbour
import HarrhyFormal.Data.TeaCMS
import HarrhyFormal.Data.Orbit
import HarrhyFormal.Data.Plow
import HarrhyFormal.Data.Operations

/-!
# Machine-Checked Proofs for the `HarbourOrb` Mutation Catalog
-/

namespace HarrhyFormal.Proofs.Operations

open HarrhyFormal.Data
open HarrhyFormal.Data.Operations
open HarrhyFormal.Semantics.Operations

private def harbourOwnedTables : List TableSpec :=
  Data.Harbour.tableSpecs ++ Data.Orbit.tableSpecs

private def appendOnlyTables : List String :=
  ["audit_log", "orbit_audit_log"]

theorem harbour_ops_unique_names :
    uniqueOpNames harbourMutations = true := by decide

theorem harbour_ops_all_guards_valid :
    allGuardsValid Data.Harbour.harbourModel harbourMutations = true := by decide

theorem harbour_ops_all_writes_owned :
    allWritesOwned harbourOwnedTables harbourMutations = true := by decide

theorem harbour_ops_cover_all_mutable_tables :
    allMutableTablesCovered harbourOwnedTables appendOnlyTables harbourMutations = true := by decide

theorem harbour_audit_log_append_only :
    tableIsAppendOnly "audit_log" harbourMutations = true ∧
    tableIsAppendOnly "orbit_audit_log" harbourMutations = true := by decide

theorem harbour_ops_all_audited :
    allMutationsAudited harbourMutations = true := by decide

theorem harbour_ops_kinds_valid :
    allOpKindsValid harbourOwnedTables harbourMutations = true := by decide

/-- Adversarial proof: `upsertJob` (and any future `upsert` on `jobs`) CANNOT modify
    `jobs.job_status` on existing rows, closing the state-machine bypass attack vector. -/
theorem harbour_state_machine_cols_locked :
    stateMachineColsLocked [("jobs", "job_status")] harbourMutations = true := by decide

theorem harbour_no_direct_protected_table_crud :
    noDirectProtectedTableCrud ["orbit_tuples", "audit_log", "orbit_audit_log"] harbourMutations = true := by decide

theorem harbour_all_non_system_guards_scoped :
    allNonSystemGuardsScoped harbourMutations = true := by decide

-- ---------------------------------------------------------------------------
-- TeaCMS (`SiteOrb`) Mutation Catalog Proofs
-- ---------------------------------------------------------------------------

private def teacmsOwnedTables : List TableSpec :=
  Data.TeaCMS.siteTableSpecs ++ Data.Orbit.tableSpecs

theorem teacms_ops_unique_names :
    uniqueOpNames teacmsMutations = true := by decide

theorem teacms_ops_all_guards_valid :
    allGuardsValid Data.TeaCMS.teacmsModel teacmsMutations = true := by decide

theorem teacms_ops_all_writes_owned :
    allWritesOwned teacmsOwnedTables teacmsMutations = true := by decide

theorem teacms_ops_cover_all_mutable_tables :
    allMutableTablesCovered teacmsOwnedTables appendOnlyTables teacmsMutations = true := by decide

theorem teacms_audit_log_append_only :
    tableIsAppendOnly "orbit_audit_log" teacmsMutations = true := by decide

theorem teacms_ops_all_audited :
    allMutationsAudited teacmsMutations = true := by decide

theorem teacms_no_direct_protected_table_crud :
    noDirectProtectedTableCrud ["orbit_tuples", "orbit_audit_log"] teacmsMutations = true := by decide

theorem teacms_all_non_system_guards_scoped :
    allNonSystemGuardsScoped teacmsMutations = true := by decide

-- ---------------------------------------------------------------------------
-- Where the Plow (`PlowOrb`) Mutation Catalog Proofs
-- ---------------------------------------------------------------------------

private def plowOwnedTables : List TableSpec :=
  Data.Plow.tableSpecs ++ Data.Orbit.tableSpecs

theorem plow_ops_unique_names :
    uniqueOpNames plowMutations = true := by decide

theorem plow_ops_all_guards_valid :
    allGuardsValid Data.Plow.plowModel plowMutations = true := by decide

theorem plow_ops_all_writes_owned :
    allWritesOwned plowOwnedTables plowMutations = true := by decide

theorem plow_ops_cover_all_mutable_tables :
    allMutableTablesCovered plowOwnedTables appendOnlyTables plowMutations = true := by decide

theorem plow_audit_log_append_only :
    tableIsAppendOnly "orbit_audit_log" plowMutations = true := by decide

/-- Every mutation is audited except the high-frequency machine-to-machine live ingest. -/
theorem plow_ops_audited_except_live_ingest :
    (plowMutations.filter (fun op => op.name != "ingestLiveSnapshot")).all (·.audits) = true := by decide

theorem plow_ops_kinds_valid :
    allOpKindsValid plowOwnedTables plowMutations = true := by decide

/-- `draftCampaign` can never flip `campaign_state` (only the verified machine via `sendCampaign`). -/
theorem plow_campaign_state_locked :
    stateMachineColsLocked [("plow_campaigns", "campaign_state")] plowMutations = true := by decide

theorem plow_no_direct_protected_table_crud :
    noDirectProtectedTableCrud ["orbit_tuples", "orbit_audit_log"] plowMutations = true := by decide

theorem plow_all_non_system_guards_scoped :
    allNonSystemGuardsScoped plowMutations = true := by decide

-- ---------------------------------------------------------------------------
-- Row-Level Cross-Tenant Isolation & Reparenting Proofs (`stepUpsert` / `stepDelete`)
-- ---------------------------------------------------------------------------

section RowLevelIsolation

open HarrhyFormal.Semantics.Zanzibar
open HarrhyFormal.Proofs.Zanzibar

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

end RowLevelIsolation

end HarrhyFormal.Proofs.Operations
