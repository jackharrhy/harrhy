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

end HarrhyFormal.Semantics.Operations
