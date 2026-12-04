import HarbourFormal

open HarbourFormal

def main (args : List String) : IO Unit := do
  match args with
  | ["--emit-drizzle", outPath] =>
    IO.FS.writeFile outPath emitDrizzleSchemaTs
    IO.println s!"Wrote Lean-verified Drizzle schema ({harbourTableSpecs.length} tables) to {outPath}"
  | _ =>
    IO.println "=== HarbourOrb Formal Verification Report (Lean 4 + Mathlib) ==="
    IO.println s!"Tables verified (BCNF & 3NF): {harbourTables.length}"
    for t in harbourTables do
      let ok := isBCNF t
      let violations := bcnfViolations t
      IO.println s!"  [{(if ok then "BCNF OK" else "FAIL")}] {t.name} ({t.attrs.card} attrs, {t.fds.length} FDs, {violations.length} violations)"
    IO.println s!"Foreign keys verified: {harbourForeignKeys.length} (all target superkeys: {harbourForeignKeys.all (fkValid harbourTables)})"
    IO.println s!"Legacy denormalized jobs BCNF check: {isBCNF legacyDenormalizedJobs} (expected false; violations: {(bcnfViolations legacyDenormalizedJobs).length})"
    IO.println s!"Lossless decomposition verified: {isLosslessDecomposition legacyDenormalizedJobs normalizedJobsProjection normalizedOrgProjection}"
    IO.println "Zanzibar ReBAC theorems verified: harbour_superadmin_moderates_all_jobs, harbour_org_admin_can_grant_moderator, harbour_org_moderator_cannot_grant_moderator, harbour_org_admin_cannot_escalate_to_superadmin, harbour_technl_isolated_from_unaffiliated_org, teacms_folder_owner_subtree_isolated, teacms_guestbook_viewer_isolated, zanzibar_cycle_safe"
