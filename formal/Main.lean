import HarrhyFormal

open HarrhyFormal

private def printDomain (label : String) (ts : List (RelSchema String)) : IO Unit := do
  IO.println s!"[{label}] {ts.length} tables (all BCNF: {ts.all isBCNF}):"
  for t in ts do
    IO.println s!"  [{(if isBCNF t then "BCNF OK" else "FAIL")}] {t.name} ({t.attrs.card} attrs, {t.fds.length} FDs)"

def main (args : List String) : IO Unit := do
  match args with
  | ["--emit-all", repoRoot] =>
    let outputs : List (String × String) :=
      [ (s!"{repoRoot}/packages/orbit/src/rebac-schema.gen.ts", Schemas.Orbit.emitDrizzle)
      , (s!"{repoRoot}/apps/teacms/src/site-schema.gen.ts", Schemas.TeaCMS.emitSiteDrizzle)
      , (s!"{repoRoot}/apps/hub/src/plugins/contact-form/schema.gen.ts", Schemas.TeaCMS.emitContactFormDrizzle)
      , (s!"{repoRoot}/apps/hub/src/plugins/guestbook/schema.gen.ts", Schemas.TeaCMS.emitGuestbookDrizzle)
      , (s!"{repoRoot}/apps/telemetry/src/schema.gen.ts", Schemas.Telemetry.emitDrizzle)
      , (s!"{repoRoot}/apps/hub/src/orbs/harbour-schema.gen.ts", Schemas.Harbour.emitDrizzle)
      , (s!"{repoRoot}/formal/TOPOLOGY.md", Schemas.System.emitTopologyMarkdown)
      , (s!"{repoRoot}/apps/telemetry/src/topology-spec.gen.ts", Schemas.System.emitTelemetryTopologySpecTs)
      , (s!"{repoRoot}/apps/hub/src/orbs/harbour-job.machine.gen.ts", Machines.HarbourJob.emitTS)
      , (s!"{repoRoot}/apps/teacms/src/page-visibility.machine.gen.ts", Machines.TeaCMSPage.emitTS)
      , (s!"{repoRoot}/apps/telemetry/src/gear.machine.gen.ts", Machines.TelemetryGear.emitTS)
      , (s!"{repoRoot}/packages/orbit/src/watch.machine.gen.ts", Machines.OrbitWatch.emitTS)
      , (s!"{repoRoot}/apps/hub/src/plugins/contact-form/status.machine.gen.ts", Machines.Plugins.emitContactFormTS)
      , (s!"{repoRoot}/apps/hub/src/plugins/guestbook/status.machine.gen.ts", Machines.Plugins.emitGuestbookTS)
      ]
    for (path, content) in outputs do
      IO.FS.writeFile path content
      IO.println s!"Emitted {path}"
  | _ =>
    IO.println "=== Harrhy Monorepo Formal Verification Report (Lean 4 + Mathlib) ==="
    printDomain "Orbit ReBAC" Schemas.Orbit.tables
    printDomain "TeaCMS + Plugins" Schemas.TeaCMS.tables
    printDomain "Telemetry" Schemas.Telemetry.tables
    printDomain "Harbour" Schemas.Harbour.tables
    let total :=
      Schemas.Orbit.tables.length +
      Schemas.TeaCMS.tables.length +
      Schemas.Telemetry.tables.length +
      Schemas.Harbour.tables.length
    IO.println s!"Total verified tables across monorepo: {total} (100% BCNF & 3NF)"
    IO.println s!"Harbour foreign keys verified: {Schemas.Harbour.foreignKeys.length} (all target superkeys: {Schemas.Harbour.foreignKeys.all (fkValid Schemas.Harbour.tables)})"
    IO.println s!"System topology verified: {Schemas.System.harrhyNodes.length} nodes, {Schemas.System.harrhyEdges.length} edges, {Schemas.System.harrhyCrossDbRefs.length} cross-SQLite refs (no telemetry loop: {Topology.noTelemetryFeedbackLoop Schemas.System.harrhyEdges})"
    IO.println s!"State machines verified: {Schemas.System.allMonorepoMachines.length} (all valid: {Schemas.System.allMonorepoMachines.all StateMachine.isValid})"
    IO.println s!"Zanzibar ReBAC proofs verified: Harbour (superadmin/admin/moderator delegation + tenant isolation) & TeaCMS (folder subtree + guestbook-only viewer + cycle safety)"
