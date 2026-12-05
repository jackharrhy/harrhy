import HarrhyFormal.Data.Types
import HarrhyFormal.Data.Operations
import HarrhyFormal.Semantics.Zanzibar

/-!
# Mutation Catalog Semantics (Coverage, Append-Only Audit, Zanzibar Guard Validity)
-/

namespace HarrhyFormal.Semantics.Operations

open HarrhyFormal.Data
open HarrhyFormal.Data.Operations
open HarrhyFormal.Semantics.Zanzibar

/-- Every mutation's `(guardObjType, guardRel)` must exist in the Zanzibar `model`. -/
def allGuardsValid (model : ModelSpec) (ops : List MutationSpec) : Bool :=
  ops.all fun op => (lookupRewrite model op.guardObjType op.guardRel).isSome

/-- Every table written by a mutation must be an owned table of the Orb. -/
def allWritesOwned (ownedTables : List TableSpec) (ops : List MutationSpec) : Bool :=
  let names := ownedTables.map (·.name)
  ops.all fun op => op.writes.all fun w => names.contains w.tableName

/-- Every non-append-only table must be written by at least one mutation (no orphan tables). -/
def allMutableTablesCovered (ownedTables : List TableSpec) (appendOnlyNames : List String)
    (ops : List MutationSpec) : Bool :=
  let written := ops.flatMap fun op => op.writes.map (·.tableName)
  ownedTables.all fun t =>
    appendOnlyNames.contains t.name || written.contains t.name

/-- No mutation may directly `update` or `delete` an append-only table (such as `audit_log`). -/
def tableIsAppendOnly (tableName : String) (ops : List MutationSpec) : Bool :=
  ops.all fun op =>
    op.writes.all fun w =>
      w.tableName != tableName ||
      (!w.effects.contains .update && !w.effects.contains .delete)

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
    valid `lockedCols` and `scopeCol`, and matching `writes` effects. -/
def allOpKindsValid (ownedTables : List TableSpec) (ops : List MutationSpec) : Bool :=
  ops.all fun op =>
    match op.kind with
    | .custom => true
    | .upsert tableName pkCol lockedCols =>
      match findTable ownedTables tableName with
      | none => false
      | some tbl =>
        let colNames := tbl.columns.map (·.name)
        let scopeOk := match op.scopeCol with
          | none => true
          | some sc => colNames.contains sc
        let writesOk := op.writes.any fun w =>
          w.tableName == tableName && w.effects.contains .insert && w.effects.contains .update
        tbl.pk == [pkCol] &&
        lockedCols.all (colNames.contains ·) &&
        scopeOk &&
        writesOk
    | .delete tableName pkCol =>
      match findTable ownedTables tableName with
      | none => false
      | some tbl =>
        let writesOk := op.writes.any fun w =>
          w.tableName == tableName && w.effects.contains .delete
        tbl.pk == [pkCol] && writesOk

/-- Adversarial hardening invariant: no `upsert` operation may leave a state-machine-governed
    column unlocked (prevents bypassing state machines like `HarbourJob` via direct upsert). -/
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

/-- Every non-system guard (`org`, `job`, etc.) must declare an explicit `scopeCol`
    so the runtime never falls back to an implicit scope ID. -/
def allNonSystemGuardsScoped (ops : List MutationSpec) : Bool :=
  ops.all fun op =>
    op.guardObjType == "system" || op.scopeCol.isSome

end HarrhyFormal.Semantics.Operations
