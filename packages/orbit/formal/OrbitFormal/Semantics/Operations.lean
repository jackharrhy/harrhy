import OrbitFormal.Types
import OrbitFormal.Semantics.Zanzibar

/-!
# Mutation Catalog Semantics (Coverage, Append-Only Audit, Zanzibar Guard Validity & Row Isolation)
-/

namespace OrbitFormal.Semantics.Operations

open OrbitFormal
open OrbitFormal.Semantics.Zanzibar

/-- Every mutation's `(guardObjType, guardRel)` must exist in the Zanzibar `model`. -/
def allGuardsValid (model : ModelSpec) (ops : List MutationSpec) : Bool :=
  ops.all fun op => (lookupRewrite model op.guardObjType op.guardRel).isSome

/-- Every table written by a mutation must be an owned table of the Orb. -/
def allWritesOwned (ownedTables : List TableSpec) (ops : List MutationSpec) : Bool :=
  let names := ownedTables.map (·.name)
  ops.all fun op => op.writes.all fun w => names.contains w.tableName

/-- Every non-append-only table must be written by at least one mutation (no orphan tables).
    Derived directly from `TableSpec.appendOnly`. -/
def allMutableTablesCovered (ownedTables : List TableSpec) (ops : List MutationSpec) : Bool :=
  let written := ops.flatMap fun op => op.writes.map (·.tableName)
  ownedTables.all fun t =>
    t.appendOnly || written.contains t.name

/-- Every table marked `appendOnly := true` in `ownedTables` is universally protected:
    no mutation may `update`/`delete` it in `writes`, nor target it with `.upsert`/`.delete` `OpKind`. -/
def allAppendOnlyTablesRespected (ownedTables : List TableSpec) (ops : List MutationSpec) : Bool :=
  let appendOnlyNames := (ownedTables.filter (·.appendOnly)).map (·.name)
  ops.all fun op =>
    (op.writes.all fun w =>
      !appendOnlyNames.contains w.tableName ||
      (!w.effects.contains .update && !w.effects.contains .delete)) &&
    (match op.kind with
     | .upsert tableName _ _ => !appendOnlyNames.contains tableName
     | .delete tableName _ => !appendOnlyNames.contains tableName
     | .custom => true)

/-- Every `(tableName, colName)` declared in `MachineSpec.governs` must exist in `ownedTables`
    with `col.enumValues == machine.states`. -/
def machinesGovernValidColumns (ownedTables : List TableSpec) (machines : List MachineSpec) : Bool :=
  machines.all fun m =>
    m.governs.all fun (tblName, colName) =>
      match ownedTables.find? (·.name == tblName) with
      | none => false
      | some tbl =>
        match tbl.columns.find? (·.name == colName) with
        | none => false
        | some col => col.enumValues == m.states

/-- Every mutation in the catalog must emit an audit log entry. -/
def allMutationsAudited (ops : List MutationSpec) : Bool :=
  ops.all (·.audits)

/-- Operation names must be unique. -/
def uniqueOpNames (ops : List MutationSpec) : Bool :=
  let names := ops.map (·.name)
  names.eraseDups.length == names.length

private def findTable (tables : List TableSpec) (name : String) : Option TableSpec :=
  tables.find? fun t => t.name == name

/-- Every `upsert` / `delete` op must reference a real owned table, its single-column PK,
    valid `lockedCols`, `scopeCol`, and `ownerTuple`, and matching `writes` effects. -/
def allOpKindsValid (ownedTables : List TableSpec) (ops : List MutationSpec) : Bool :=
  ops.all fun op =>
    match op.kind with
    | .custom => op.ownerTuple.isNone
    | .upsert tableName pkCol lockedCols =>
      match findTable ownedTables tableName with
      | none => false
      | some tbl =>
        let colNames := tbl.columns.map (·.name)
        let scopeOk := match op.scopeCol with
          | none => true
          | some sc => colNames.contains sc
        let ownerOk := match op.ownerTuple with
          | none => true
          | some ot =>
            colNames.contains ot.subjectCol &&
            op.writes.any fun w =>
              w.tableName == "orbit_tuples" &&
              w.effects.contains .insert &&
              w.effects.contains .delete
        let writesOk := op.writes.any fun w =>
          w.tableName == tableName && w.effects.contains .insert && w.effects.contains .update
        tbl.pk == [pkCol] &&
        lockedCols.all (colNames.contains ·) &&
        scopeOk &&
        ownerOk &&
        writesOk
    | .delete tableName pkCol =>
      match findTable ownedTables tableName with
      | none => false
      | some tbl =>
        let colNames := tbl.columns.map (·.name)
        let ownerOk := match op.ownerTuple with
          | none => true
          | some ot =>
            colNames.contains ot.subjectCol &&
            op.writes.any fun w =>
              w.tableName == "orbit_tuples" && w.effects.contains .delete
        let writesOk := op.writes.any fun w =>
          w.tableName == tableName && w.effects.contains .delete
        tbl.pk == [pkCol] && ownerOk && writesOk

/-- Adversarial hardening invariant: no `upsert` operation may leave a state-machine-governed
    column unlocked (prevents bypassing state machines via direct upsert). -/
def stateMachineColsLocked (governedCols : List (String × String)) (ops : List MutationSpec) : Bool :=
  ops.all fun op =>
    match op.kind with
    | .upsert tableName _ lockedCols =>
      governedCols.all fun (govTable, govCol) =>
        tableName != govTable || lockedCols.contains govCol
    | _ => true

/-- No generic `upsert`/`delete` operation may directly target privilege or audit tables. -/
def noDirectProtectedTableCrud (protectedTables : List String) (ops : List MutationSpec) : Bool :=
  ops.all fun op =>
    match op.kind with
    | .upsert tableName _ _ => !protectedTables.contains tableName
    | .delete tableName _ => !protectedTables.contains tableName
    | .custom => true

/-- Every non-system guard must declare an explicit `scopeCol`
    so the runtime never falls back to an implicit scope ID. -/
def allNonSystemGuardsScoped (ops : List MutationSpec) : Bool :=
  ops.all fun op =>
    op.guardObjType == "system" || op.scopeCol.isSome

-- ---------------------------------------------------------------------------
-- Row-Level `stepUpsert` & `stepDelete` Transition Semantics
-- ---------------------------------------------------------------------------

/-- Minimal persisted row state for row-level authorization and transition semantics. -/
structure RowRecord where
  pk : String
  scope : Option String
  rev : Nat := 0
  deriving DecidableEq, Repr, BEq

abbrev RowStore := List RowRecord

def RowStore.lookup (db : RowStore) (pk : String) : Option RowRecord :=
  db.find? fun r => r.pk == pk

def RowStore.put (db : RowStore) (row : RowRecord) : RowStore :=
  row :: db.filter fun r => r.pk != row.pk

def RowStore.erase (db : RowStore) (pk : String) : RowStore :=
  db.filter fun r => r.pk != pk

/-- System-level fallback check (`system#<op.guardRel>` or `system#superadmin`). -/
def checkOpSystemFallback (store : Store) (actor : Subject) (op : MutationSpec) : Bool :=
  check store actor op.guardRel { objType := "system", objId := store.systemId } ||
  check store actor "superadmin" { objType := "system", objId := store.systemId }

/-- Row-level authorization guard for `stepUpsert`:
    - On update of an existing row (`existingScope = some s1` or `db.lookup pk = some r`),
      authorization MUST check the persisted scope (`s1`), never only caller-supplied `inputScope`.
    - On reparenting (`existingScope = some s1`, `inputScope = some s2`, `s1 ≠ s2`),
      authorization MUST check BOTH `s1` and `s2`. -/
def authorizeUpsert (store : Store) (db : RowStore) (actor : Subject) (op : MutationSpec)
    (pk : String) (existingScope : Option String) (inputScope : Option String) : Bool :=
  if op.guardObjType == "system" then
    check store actor op.guardRel { objType := "system", objId := store.systemId }
  else
    let dbRow := db.lookup pk
    let dbScopeOk := match dbRow with
      | none => true
      | some r =>
        match r.scope with
        | none => checkOpSystemFallback store actor op
        | some sDb => check store actor op.guardRel { objType := op.guardObjType, objId := sDb }
    match existingScope with
    | some s1 =>
      let existingOk :=
        check store actor op.guardRel { objType := op.guardObjType, objId := s1 } && dbScopeOk
      let reparentOk := match inputScope with
        | none => true
        | some s2 =>
          if s2 == s1 then true
          else check store actor op.guardRel { objType := op.guardObjType, objId := s2 }
      existingOk && reparentOk
    | none =>
      match dbRow with
      | some _ =>
        let targetOk := match inputScope with
          | none => true
          | some s2 => check store actor op.guardRel { objType := op.guardObjType, objId := s2 }
        dbScopeOk && targetOk
      | none =>
        match inputScope with
        | none => checkOpSystemFallback store actor op
        | some s2 =>
          check store actor op.guardRel { objType := op.guardObjType, objId := s2 } ||
          checkOpSystemFallback store actor op

/-- Row-level authorization guard for `stepDelete`. -/
def authorizeDelete (store : Store) (db : RowStore) (actor : Subject) (op : MutationSpec)
    (pk : String) (existingScope : Option String) (inputScope : Option String) : Bool :=
  if op.guardObjType == "system" then
    check store actor op.guardRel { objType := "system", objId := store.systemId }
  else
    let dbRow := db.lookup pk
    let dbScopeOk := match dbRow with
      | none => true
      | some r =>
        match r.scope with
        | none => checkOpSystemFallback store actor op
        | some sDb => check store actor op.guardRel { objType := op.guardObjType, objId := sDb }
    match existingScope with
    | some s1 =>
      let existingOk :=
        check store actor op.guardRel { objType := op.guardObjType, objId := s1 } && dbScopeOk
      let reparentOk := match inputScope with
        | none => true
        | some s2 =>
          if s2 == s1 then true
          else check store actor op.guardRel { objType := op.guardObjType, objId := s2 }
      existingOk && reparentOk
    | none =>
      match dbRow with
      | some _ =>
        let targetOk := match inputScope with
          | none => true
          | some s2 => check store actor op.guardRel { objType := op.guardObjType, objId := s2 }
        dbScopeOk && targetOk
      | none =>
        match inputScope with
        | none => checkOpSystemFallback store actor op
        | some s2 => check store actor op.guardRel { objType := op.guardObjType, objId := s2 }

/-- Row-level `upsert` transition over `(store, db, actor, op, pk, existingScope, inputScope)`. -/
def stepUpsert (store : Store) (db : RowStore) (actor : Subject) (op : MutationSpec)
    (pk : String) (existingScope : Option String) (inputScope : Option String) : Option RowStore :=
  if authorizeUpsert store db actor op pk existingScope inputScope then
    let prev := db.lookup pk
    let prevRev := match prev with | some r => r.rev | none => 0
    let priorScope := match existingScope with
      | some s => some s
      | none => prev.bind (·.scope)
    let nextScope := match inputScope with
      | some s2 => some s2
      | none => priorScope
    some (db.put { pk := pk, scope := nextScope, rev := prevRev + 1 })
  else
    none

/-- Row-level `delete` transition over `(store, db, actor, op, pk, existingScope, inputScope)`. -/
def stepDelete (store : Store) (db : RowStore) (actor : Subject) (op : MutationSpec)
    (pk : String) (existingScope : Option String) (inputScope : Option String) : Option RowStore :=
  if authorizeDelete store db actor op pk existingScope inputScope then
    some (db.erase pk)
  else
    none

-- ---------------------------------------------------------------------------
-- Declarative `ownerTuple` Maintenance & `ReadPolicy` Enforcement Semantics
-- ---------------------------------------------------------------------------

/-- Canonical Zanzibar owner tuple `spec.objType:<pk>#<spec.rel>@<spec.subjectType>:<subjId>`. -/
def ownerTupleOf (spec : OwnerTupleSpec) (pk subjId : String) : Tuple :=
  { objType := spec.objType
    objId := pk
    rel := spec.rel
    subjType := spec.subjectType
    subjId := subjId
    subjRel := none }

/-- Automatic `ownerTuple` maintenance during `upsert`:
    revokes `obj#rel@oldSubject` whenever `oldSubject ≠ newSubject`, then grants `obj#rel@newSubject`. -/
def maintainOwnerTuple (store : Store) (spec : OwnerTupleSpec) (pk : String)
    (oldSubject newSubject : Option String) : Store :=
  let afterRevoke := match oldSubject with
    | some oldS =>
      if decide (newSubject ≠ some oldS) then
        store.revoke (ownerTupleOf spec pk oldS)
      else
        store
    | none => store
  match newSubject with
  | some newS => afterRevoke.grant (ownerTupleOf spec pk newS)
  | none => afterRevoke

/-- Automatic `ownerTuple` cleanup during `delete`: revokes `obj#rel@oldSubject`. -/
def revokeOwnerTuple (store : Store) (spec : OwnerTupleSpec) (pk : String)
    (oldSubject : Option String) : Store :=
  match oldSubject with
  | some oldS => store.revoke (ownerTupleOf spec pk oldS)
  | none => store

/-- Combined row + ReBAC tuple transition for `upsert` with automatic `op.ownerTuple` maintenance. -/
def stepUpsertTuples (store : Store) (db : RowStore) (actor : Subject) (op : MutationSpec)
    (pk : String) (existingScope : Option String) (inputScope : Option String) :
    Option (RowStore × Store) :=
  match stepUpsert store db actor op pk existingScope inputScope with
  | none => none
  | some db' =>
    let prevScope := match existingScope with
      | some s => some s
      | none => (db.lookup pk).bind (·.scope)
    let nextScope := match inputScope with
      | some s2 => some s2
      | none => prevScope
    let store' := match op.ownerTuple with
      | none => store
      | some spec => maintainOwnerTuple store spec pk prevScope nextScope
    some (db', store')

/-- Combined row + ReBAC tuple transition for `delete` with automatic `op.ownerTuple` revocation. -/
def stepDeleteTuples (store : Store) (db : RowStore) (actor : Subject) (op : MutationSpec)
    (pk : String) (existingScope : Option String) (inputScope : Option String := none) :
    Option (RowStore × Store) :=
  match stepDelete store db actor op pk existingScope inputScope with
  | none => none
  | some db' =>
    let prevScope := match existingScope with
      | some s => some s
      | none => (db.lookup pk).bind (·.scope)
    let store' := match op.ownerTuple with
      | none => store
      | some spec => revokeOwnerTuple store spec pk prevScope
    some (db', store')

/-- Normalized caller principal evaluated by `checkReadPolicy` in `OrbRuntime`. -/
structure ReadPrincipal where
  did : Option String := none
  isOperator : Bool := false
  deriving DecidableEq, Repr, BEq

/-- Every declared `ViewPolicySpec` list must have unique names and valid Zanzibar capability targets. -/
def allReadPoliciesValid (model : Option ModelSpec) (specs : List ViewPolicySpec) : Bool :=
  let names := specs.map (·.name)
  names.eraseDups.length == names.length &&
  specs.all fun vp =>
    match vp.policy with
    | .«public» | .authenticated | .operator => true
    | .capability objType rel _ =>
      match model with
      | none => false
      | some m => (lookupRewrite m objType rel).isSome

/-- Centralized read/view authorization evaluator. -/
def checkReadPolicy (store : Store) (principal : ReadPrincipal) (policy : ReadPolicy) : Bool :=
  match policy with
  | .«public» => true
  | .authenticated =>
    match principal.did with
    | some d => d != ""
    | none => false
  | .operator =>
    match principal.did with
    | some d => d != "" && principal.isOperator
    | none => false
  | .capability objType rel objIdOpt =>
    match principal.did with
    | none => false
    | some d =>
      if d == "" then
        false
      else
        let targetId := objIdOpt.getD store.systemId
        check store { subjType := "did", subjId := d } rel { objType := objType, objId := targetId }

end OrbitFormal.Semantics.Operations
