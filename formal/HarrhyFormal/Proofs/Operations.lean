import HarrhyFormal.Semantics.Operations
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

end HarrhyFormal.Proofs.Operations
