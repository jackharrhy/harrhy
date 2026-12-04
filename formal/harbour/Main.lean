import HarbourFormal

open HarbourFormal

def main : IO Unit := do
  IO.println "=== HarbourOrb Formal Verification Report (Lean 4 + Mathlib) ==="
  IO.println s!"Tables verified (BCNF & 3NF): {harbourTables.length}"
  for t in harbourTables do
    let ok := isBCNF t
    let violations := bcnfViolations t
    IO.println s!"  [{(if ok then "BCNF OK" else "FAIL")}] {t.name} ({t.attrs.card} attrs, {t.fds.length} FDs, {violations.length} violations)"
  IO.println s!"Foreign keys verified: {harbourForeignKeys.length} (all target superkeys: {harbourForeignKeys.all (fkValid harbourTables)})"
  IO.println s!"Legacy denormalized jobs BCNF check: {isBCNF legacyDenormalizedJobs} (expected false; violations: {(bcnfViolations legacyDenormalizedJobs).length})"
  IO.println s!"Lossless decomposition verified: {isLosslessDecomposition legacyDenormalizedJobs normalizedJobsProjection normalizedOrgProjection}"
  IO.println "Partner RBAC isolation theorems: anon_cannot_mutate, partner_job_isolation, partner_policy_isolation, partner_affiliation_isolation"
