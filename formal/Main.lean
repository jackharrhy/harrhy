import HarrhyFormal
import HarrhyFormal.Data.Cameras
import HarrhyFormal.Data.Weather
import HarrhyFormal.Data.Streets
import HarrhyFormal.Data.Power
import HarrhyFormal.Data.Closures
import HarrhyFormal.Data.Transit

open HarrhyFormal

def main (args : List String) : IO Unit := do
  match args with
  | ["--emit-all", repoRoot] =>
    let outputs : List (String × String) :=
      [ (s!"{repoRoot}/packages/orbit/src/rebac-schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "Orbit" "orbitRebacSchema" Data.Orbit.tableSpecs (exportIndividual := true))
      , (s!"{repoRoot}/packages/orbit/src/rebac-models.gen.ts",
          Codegen.Zanzibar.emitRebacModelsTs)
      , (s!"{repoRoot}/packages/teacms/src/site-schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "TeaCMS" "siteSchema" Data.TeaCMS.siteTableSpecs
            (exportIndividual := true)
            (extraImports := ["import type { OrbRole } from \"@harrhy/orbit\";"]))
      , (s!"{repoRoot}/apps/hub/src/plugins/contact-form/schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "TeaCMS" "contactFormSchema" [Data.TeaCMS.contactSubmissionsSpec] (exportIndividual := true))
      , (s!"{repoRoot}/apps/hub/src/plugins/guestbook/schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "TeaCMS" "guestbookSchema" [Data.TeaCMS.guestbookEntriesSpec] (exportIndividual := true))
      , (s!"{repoRoot}/apps/hub/src/plugins/ref/schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "TeaCMS" "refSchema" Data.TeaCMS.refTableSpecs (exportIndividual := true))
      , (s!"{repoRoot}/apps/infra/src/schema.gen.ts",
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
      , (s!"{repoRoot}/apps/hub/src/orbs/camera-schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "Cameras" "cameraSchema" Data.Cameras.cameraTableSpecs
            (exportIndividual := true)
            (extraImports :=
              [ "import type { CameraState } from \"./camera.machine.gen.ts\";" ]))
      , (s!"{repoRoot}/apps/hub/src/orbs/weather-schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "Weather" "weatherSchema" Data.Weather.weatherTableSpecs
            (exportIndividual := true))
      , (s!"{repoRoot}/apps/hub/src/orbs/streets-schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "Streets" "streetsSchema" Data.Streets.streetsTableSpecs
            (exportIndividual := true))
      , (s!"{repoRoot}/apps/hub/src/orbs/power-schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "Power" "powerSchema" Data.Power.powerTableSpecs
            (exportIndividual := true))
      , (s!"{repoRoot}/apps/hub/src/orbs/closures-schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "Plow" "closuresSchema" Data.Closures.closuresTableSpecs
            (exportIndividual := true))
      , (s!"{repoRoot}/apps/hub/src/orbs/transit-schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "Plow" "transitSchema" Data.Transit.transitTableSpecs
            (exportIndividual := true))
      , (s!"{repoRoot}/apps/hub/src/orbs/fire-schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "Fire" "fireSchema" Data.Fire.tableSpecs
            (exportIndividual := true))
      , (s!"{repoRoot}/apps/hub/src/orbs/camera.machine.gen.ts",
          Codegen.StateMachine.emitTypeScript Data.Machines.cameraMachine)
      , (s!"{repoRoot}/apps/hub/src/orbs/plow-ops.gen.ts",
          Codegen.Operations.emitPlowOpsTs)
      , (s!"{repoRoot}/apps/hub/src/orbs/plow-source-health.machine.gen.ts",
          Codegen.StateMachine.emitTypeScript Data.Machines.plowSourceHealthMachine)
      , (s!"{repoRoot}/apps/hub/src/orbs/plow-subscriber.machine.gen.ts",
          Codegen.StateMachine.emitTypeScript Data.Machines.plowSubscriberMachine)
      , (s!"{repoRoot}/apps/hub/src/orbs/plow-campaign.machine.gen.ts",
          Codegen.StateMachine.emitTypeScript Data.Machines.plowCampaignMachine)
      , (s!"{repoRoot}/apps/hub/src/orb-bindings.gen.ts", Codegen.Orbs.emitBindings)
      , (s!"{repoRoot}/apps/hub/src/orb-exports.gen.ts", Codegen.Orbs.emitHubExports)
      , (s!"{repoRoot}/apps/hub/src/buckets.gen.ts", Codegen.Topology.emitHubBucketsTs)
      , (s!"{repoRoot}/apps/hub/src/brand.gen.ts", Codegen.Brand.emitBrandTs)
      , (s!"{repoRoot}/apps/infra/src/brand.gen.ts", Codegen.Brand.emitBrandTs)
      , (s!"{repoRoot}/apps/cli/src/brand.gen.ts", Codegen.Brand.emitBrandTs)
      , (s!"{repoRoot}/apps/hub/src/orbs/orb-specs.gen.ts", Codegen.Orbs.emitSpecs)
      , (s!"{repoRoot}/apps/hub/src/orbs/orb-catalog.gen.ts", Codegen.Orbs.emitCatalog)
      , (s!"{repoRoot}/apps/infra/src/orb-catalog.gen.ts", Codegen.Orbs.emitCatalog)
      , (s!"{repoRoot}/apps/cli/src/orb-catalog.gen.ts", Codegen.Orbs.emitCatalog)
      , (s!"{repoRoot}/formal/TOPOLOGY.md",
          Codegen.Topology.emitTopologyMarkdown)
      , (s!"{repoRoot}/apps/hub/src/topology-ids.gen.ts", Codegen.Topology.emitTopologyIdsTs)
      , (s!"{repoRoot}/apps/infra/src/hosts.gen.ts", Codegen.Topology.emitHostsTs)
      , (s!"{repoRoot}/apps/hostd/hostd.gen.capnp", Codegen.Topology.emitHostdCapnp)
      , (s!"{repoRoot}/apps/hostd/hostd-newport.gen.capnp", Codegen.Topology.emitNewportHostdCapnp)
      , (s!"{repoRoot}/infra/hosts/bowring/systemd/harrhy-hostd.service", Codegen.Topology.emitHostdUnit)
      , (s!"{repoRoot}/infra/hosts/newport/systemd/harrhy-hostd.service", Codegen.Topology.emitNewportHostdUnit)
      , (s!"{repoRoot}/infra/hosts/bowring/systemd/harrhy-hub.service", Codegen.Topology.emitWorkerdUnit "hub" "Harrhy Hub" 4200)
      , (s!"{repoRoot}/infra/hosts/bowring/systemd/harrhy-infra.service", Codegen.Topology.emitWorkerdUnit "infra" "Harrhy Infra" 4220)
      , (s!"{repoRoot}/infra/hosts/bowring/node-exporter.gen.env", Codegen.Topology.emitNodeExporterDefaults)
      , (s!"{repoRoot}/infra/hosts/newport/node-exporter.gen.env", Codegen.Topology.emitNewportNodeExporterDefaults)
      , (s!"{repoRoot}/apps/infra/src/topology-spec.gen.ts",
          Codegen.Topology.emitTelemetryTopologySpecTs)
      , (s!"{repoRoot}/apps/hub/src/orbs/harbour-job.machine.gen.ts",
          Codegen.StateMachine.emitTypeScript Data.Machines.harbourJobMachine)
      , (s!"{repoRoot}/packages/teacms/src/page-visibility.machine.gen.ts",
          Codegen.StateMachine.emitTypeScript Data.Machines.teacmsPageMachine)
      , (s!"{repoRoot}/apps/infra/src/gear.machine.gen.ts",
          Codegen.StateMachine.emitTypeScript Data.Machines.telemetryGearMachine)
      , (s!"{repoRoot}/apps/hub/src/orbs/harbour-ops.gen.ts",
          Codegen.Operations.emitHarbourOpsTs)
      , (s!"{repoRoot}/packages/teacms/src/site-ops.gen.ts",
          Codegen.Operations.emitTeaCmsOpsTs)
      , (s!"{repoRoot}/packages/orbit/src/drt-vectors.gen.ts",
          Codegen.Drt.emitDrtVectorsTs)
      , (s!"{repoRoot}/apps/hub/src/orbs/harbour-diagrams.gen.ts",
          Codegen.Topology.emitHarbourDiagramsTs)
      , (s!"{repoRoot}/apps/hub/src/orbs/fourm-schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "Fourm" "fourmSchema" Data.Fourm.tableSpecs (exportIndividual := true))
      , (s!"{repoRoot}/apps/hub/src/orbs/lists-schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "Lists" "listsSchema" Data.Lists.tableSpecs (exportIndividual := true))
      , (s!"{repoRoot}/apps/hub/src/orbs/artbin-schema.gen.ts",
          Codegen.Drizzle.emitDrizzleModule "Artbin" "artbinSchema" Data.Artbin.tableSpecs (exportIndividual := true))
      ]
    for (path, content) in outputs do
      IO.FS.writeFile path content
      IO.println s!"Emitted {path}"
  | _ =>
    let orbTables := Data.Orbs.allOrbs.foldl
      (fun acc o => acc ++ (o.tables.map (·.name)).filter (fun n => !acc.contains n)) []
    let totalTables := orbTables.length
    let totalRels := (Data.Orbs.allOrbs.map (·.relations.length)).foldl (· + ·) 0
    IO.println "=== Harrhy Formal Verification Report (Pure Lean 4 Core — Zero Mathlib) ==="
    IO.println s!"Tables verified (non-vacuous BCNF): {totalTables}"
    IO.println s!"Intra-Orb relationships verified (SqlType + superkey FKs): {totalRels}"
    IO.println s!"Orbs declared: {Data.Orbs.allOrbs.length} ({Data.Orbs.scheduledOrbs.length} scheduled, {Data.Orbs.watchdogOrbs.length} watchdog-armed); bindings, stubs & job cadences generated"
    IO.println s!"System topology verified: {Data.Topology.harrhyNodes.length} nodes, {Data.Topology.harrhyEdges.length} edges, {Data.Topology.harrhyCrossDbRefs.length} ownership-checked cross-DB refs (transitive zero-telemetry-loop)"
    IO.println s!"Universal Zanzibar ReBAC proofs (∀ tuples): derives_monotone, harbour_no_superadmin_escalation, harbour_can_grant_moderator_iff_admin, teacms_plugin_viewer_cannot_edit_site, no_unilateral_parent_escalation"
    IO.println s!"Row-level transition & cross-tenant isolation proofs: upsert_preserves_foreign_scope, upsert_reparent_requires_both_scopes, delete_preserves_foreign_scope"
    IO.println s!"Domain state machines verified: {Data.Machines.allMachines.length} (plus universal prune_never_deletes_unarchived)"
    IO.println s!"HarbourOrb mutations verified: {Data.Operations.harbourMutations.length} (100% table write coverage, valid Zanzibar guards, append-only audit_log)"
    IO.println s!"PlowOrb mutations verified: {Data.Operations.plowMutations.length} (100% table write coverage, valid Zanzibar guards, locked campaign_state, append-only orbit_audit_log)"
