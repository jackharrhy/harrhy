import HarrhyFormal

open HarrhyFormal

def main (args : List String) : IO Unit := do
  match args with
  | ["--emit-all", repoRoot] =>
    let outputs : List (String × String) :=
      [ (s!"{repoRoot}/packages/orbit/src/rebac-schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "Orbit" "orbitRebacSchema" Data.Orbit.tableSpecs (exportIndividual := true))
      , (s!"{repoRoot}/packages/orbit/src/rebac-models.gen.ts",
          Codegen.Zanzibar.emitRebacModelsTs)
      , (s!"{repoRoot}/apps/teacms/src/site-schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "TeaCMS" "siteSchema" Data.TeaCMS.siteTableSpecs
            (exportIndividual := true)
            (extraImports := ["import type { OrbRole } from \"@harrhy/orbit\";"]))
      , (s!"{repoRoot}/apps/hub/src/plugins/contact-form/schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "TeaCMS" "contactFormSchema" [Data.TeaCMS.contactSubmissionsSpec] (exportIndividual := true))
      , (s!"{repoRoot}/apps/hub/src/plugins/guestbook/schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "TeaCMS" "guestbookSchema" [Data.TeaCMS.guestbookEntriesSpec] (exportIndividual := true))
      , (s!"{repoRoot}/apps/hub/src/plugins/ref/schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "TeaCMS" "refSchema" Data.TeaCMS.refTableSpecs (exportIndividual := true))
      , (s!"{repoRoot}/apps/telemetry/src/schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "Telemetry" "telemetrySchema" Data.Telemetry.tableSpecs (exportIndividual := true))
      , (s!"{repoRoot}/apps/hub/src/orbs/harbour-schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "Harbour" "harbourSchema" Data.Harbour.tableSpecs (exportIndividual := false))
      , (s!"{repoRoot}/apps/hub/src/orbs/plow-schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "Plow" "plowSchema" Data.Plow.tableSpecs
            (exportIndividual := true)
            (extraImports :=
              [ "import type { PlowSubscriberState } from \"./plow-subscriber.machine.gen.ts\";"
              , "import type { PlowCampaignState } from \"./plow-campaign.machine.gen.ts\";" ]))
      , (s!"{repoRoot}/apps/hub/src/orbs/plow-source-schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "Plow" "plowSourceSchema" Data.Plow.sourceTableSpecs
            (exportIndividual := true)
            (extraImports :=
              [ "import type { PlowSourceHealthState } from \"./plow-source-health.machine.gen.ts\";" ]))
      , (s!"{repoRoot}/apps/hub/src/orbs/plow-camera-schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "Plow" "plowCameraSchema" Data.Plow.cameraTableSpecs
            (exportIndividual := true)
            (extraImports :=
              [ "import type { PlowCameraState } from \"./plow-camera.machine.gen.ts\";" ]))
      , (s!"{repoRoot}/apps/hub/src/orbs/plow-weather-schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "Plow" "plowWeatherSchema" Data.Plow.weatherTableSpecs
            (exportIndividual := true))
      , (s!"{repoRoot}/apps/hub/src/orbs/plow-streets-schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "Plow" "plowStreetsSchema" Data.Plow.streetsTableSpecs
            (exportIndividual := true))
      , (s!"{repoRoot}/apps/hub/src/orbs/plow-power-schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "Plow" "plowPowerSchema" Data.Plow.powerTableSpecs
            (exportIndividual := true))
      , (s!"{repoRoot}/apps/hub/src/orbs/plow-closures-schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "Plow" "plowClosuresSchema" Data.Plow.closuresTableSpecs
            (exportIndividual := true))
      , (s!"{repoRoot}/apps/hub/src/orbs/plow-transit-schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "Plow" "plowTransitSchema" Data.Plow.transitTableSpecs
            (exportIndividual := true))
      , (s!"{repoRoot}/apps/hub/src/orbs/fire-schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "Fire" "fireSchema" Data.Fire.tableSpecs
            (exportIndividual := true))
      , (s!"{repoRoot}/apps/hub/src/orbs/plow-camera.machine.gen.ts",
          Codegen.StateMachine.emitTypeScript Data.Machines.plowCameraMachine)
      , (s!"{repoRoot}/apps/hub/src/orbs/plow-ops.gen.ts",
          Codegen.Operations.emitPlowOpsTs)
      , (s!"{repoRoot}/apps/hub/src/orbs/plow-source-health.machine.gen.ts",
          Codegen.StateMachine.emitTypeScript Data.Machines.plowSourceHealthMachine)
      , (s!"{repoRoot}/apps/hub/src/orbs/plow-subscriber.machine.gen.ts",
          Codegen.StateMachine.emitTypeScript Data.Machines.plowSubscriberMachine)
      , (s!"{repoRoot}/apps/hub/src/orbs/plow-campaign.machine.gen.ts",
          Codegen.StateMachine.emitTypeScript Data.Machines.plowCampaignMachine)
      , (s!"{repoRoot}/formal/TOPOLOGY.md",
          Codegen.Topology.emitTopologyMarkdown)
      , (s!"{repoRoot}/apps/telemetry/src/topology-spec.gen.ts",
          Codegen.Topology.emitTelemetryTopologySpecTs)
      , (s!"{repoRoot}/apps/hub/src/orbs/harbour-job.machine.gen.ts",
          Codegen.StateMachine.emitTypeScript Data.Machines.harbourJobMachine)
      , (s!"{repoRoot}/apps/teacms/src/page-visibility.machine.gen.ts",
          Codegen.StateMachine.emitTypeScript Data.Machines.teacmsPageMachine)
      , (s!"{repoRoot}/apps/telemetry/src/gear.machine.gen.ts",
          Codegen.StateMachine.emitTypeScript Data.Machines.telemetryGearMachine)
      , (s!"{repoRoot}/apps/hub/src/orbs/harbour-ops.gen.ts",
          Codegen.Operations.emitHarbourOpsTs)
      , (s!"{repoRoot}/apps/teacms/src/site-ops.gen.ts",
          Codegen.Operations.emitTeaCmsOpsTs)
      , (s!"{repoRoot}/packages/orbit/src/drt-vectors.gen.ts",
          Codegen.Drt.emitDrtVectorsTs)
      , (s!"{repoRoot}/apps/hub/src/orbs/harbour-diagrams.gen.ts",
          Codegen.Topology.emitHarbourDiagramsTs)
      , (s!"{repoRoot}/apps/hub/src/orbs/fourm-schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "Fourm" "fourmSchema" Data.Fourm.tableSpecs (exportIndividual := true))
      , (s!"{repoRoot}/apps/hub/src/orbs/lists-schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "Lists" "listsSchema" Data.Lists.tableSpecs (exportIndividual := true))
      ]
    for (path, content) in outputs do
      IO.FS.writeFile path content
      IO.println s!"Emitted {path}"
  | _ =>
    let totalTables :=
      Data.Orbit.tableSpecs.length +
      Data.TeaCMS.allTableSpecs.length +
      Data.Telemetry.tableSpecs.length +
      Data.Harbour.tableSpecs.length +
      Data.Plow.tableSpecs.length +
      Data.Plow.sourceTableSpecs.length +
      Data.Plow.cameraTableSpecs.length +
      Data.Plow.weatherTableSpecs.length +
      Data.Plow.streetsTableSpecs.length +
      Data.Plow.powerTableSpecs.length +
      Data.Plow.closuresTableSpecs.length +
      Data.Plow.transitTableSpecs.length +
      Data.Fourm.tableSpecs.length +
      Data.Fire.tableSpecs.length
    let totalRels :=
      Data.Orbit.relations.length +
      Data.TeaCMS.relations.length +
      Data.Telemetry.relations.length +
      Data.Harbour.relations.length +
      Data.Plow.relations.length +
      Data.Plow.sourceRelations.length +
      Data.Plow.cameraRelations.length +
      Data.Plow.weatherRelations.length +
      Data.Plow.streetsRelations.length +
      Data.Plow.powerRelations.length +
      Data.Plow.closuresRelations.length +
      Data.Plow.transitRelations.length +
      Data.Fourm.relations.length +
      Data.Fire.relations.length
    IO.println "=== Harrhy Formal Verification Report (Pure Lean 4 Core — Zero Mathlib) ==="
    IO.println s!"Tables verified (non-vacuous BCNF): {totalTables}"
    IO.println s!"Intra-Orb relationships verified (SqlType + superkey FKs): {totalRels}"
    IO.println s!"System topology verified: {Data.Topology.harrhyNodes.length} nodes, {Data.Topology.harrhyEdges.length} edges, {Data.Topology.harrhyCrossDbRefs.length} ownership-checked cross-DB refs (transitive zero-telemetry-loop)"
    IO.println s!"Universal Zanzibar ReBAC proofs (∀ tuples): derives_monotone, harbour_no_superadmin_escalation, harbour_can_grant_moderator_iff_admin, teacms_plugin_viewer_cannot_edit_site"
    IO.println s!"Domain state machines verified: {Data.Machines.allMachines.length} (plus universal prune_never_deletes_unarchived)"
    IO.println s!"HarbourOrb mutations verified: {Data.Operations.harbourMutations.length} (100% table write coverage, valid Zanzibar guards, append-only audit_log)"
    IO.println s!"PlowOrb mutations verified: {Data.Operations.plowMutations.length} (100% table write coverage, valid Zanzibar guards, locked campaign_state, append-only orbit_audit_log)"
