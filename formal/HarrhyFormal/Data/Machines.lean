import HarrhyFormal.Data.Types

/-!
# Verified State Machine Definitions (Only High-Value Domain Lifecycles)

Pruned trivial/contradictory machines (`Plugins`, `OrbitWatch`).
Only state machines with real safety invariants live here:
1. `harbourJobMachine` — moderation × scraper no-resurrection × 3-state flood lever
2. `teacmsPageMachine` — public/private ATProto mirror isolation
3. `telemetryGearMachine` — gear shift & auto-brake (aligned to `"sneeze"` default)
-/

namespace HarrhyFormal.Data.Machines

def harbourJobMachine : MachineSpec :=
  { name := "Harbour Job Moderation & Ingestion"
    tsPrefix := "HarbourJob"
    ownerOrb := "do:HarbourOrbObject"
    governsTable := "jobs / imported_records / partner_policies"
    initialState := "pending"
    states := ["pending", "published", "hidden", "rejected", "blocked", "archived"]
    events :=
      [ "approve", "hide", "reject", "block", "archive", "reopen", "scraper_seen", "scraper_missing" ]
    transitions :=
      [ { fromState := "pending", event := "approve", toState := "published" }
      , { fromState := "pending", event := "hide", toState := "hidden" }
      , { fromState := "pending", event := "reject", toState := "rejected" }
      , { fromState := "pending", event := "block", toState := "blocked" }
      , { fromState := "pending", event := "scraper_seen", toState := "pending" }
      , { fromState := "published", event := "hide", toState := "hidden" }
      , { fromState := "published", event := "reject", toState := "rejected" }
      , { fromState := "published", event := "block", toState := "blocked" }
      , { fromState := "published", event := "archive", toState := "archived" }
      , { fromState := "published", event := "scraper_seen", toState := "published" }
      , { fromState := "published", event := "scraper_missing", toState := "archived" }
      , { fromState := "hidden", event := "approve", toState := "published" }
      , { fromState := "hidden", event := "reject", toState := "rejected" }
      , { fromState := "hidden", event := "block", toState := "blocked" }
      , { fromState := "hidden", event := "scraper_seen", toState := "hidden" }
      , { fromState := "rejected", event := "reopen", toState := "pending" }
      , { fromState := "rejected", event := "block", toState := "blocked" }
      , { fromState := "rejected", event := "scraper_seen", toState := "rejected" }
      , { fromState := "archived", event := "reopen", toState := "pending" }
      , { fromState := "archived", event := "scraper_seen", toState := "published" }
      ] }

def teacmsPageMachine : MachineSpec :=
  { name := "TeaCMS Page Visibility & ATProto Mirror"
    tsPrefix := "TeaCMSPage"
    ownerOrb := "do:SiteOrbObject"
    governsTable := "site_pages"
    initialState := "draft_private"
    states := ["draft_private", "published_public", "deleted"]
    events := ["save_private", "publish_public", "unpublish_to_private", "save_public", "delete"]
    transitions :=
      [ { fromState := "draft_private", event := "save_private", toState := "draft_private" }
      , { fromState := "draft_private", event := "publish_public", toState := "published_public" }
      , { fromState := "draft_private", event := "delete", toState := "deleted" }
      , { fromState := "published_public", event := "save_public", toState := "published_public" }
      , { fromState := "published_public", event := "unpublish_to_private", toState := "draft_private" }
      , { fromState := "published_public", event := "delete", toState := "deleted" }
      ] }

def telemetryGearMachine : MachineSpec :=
  { name := "Telemetry Gear Shift & Auto-Brake"
    tsPrefix := "TelemetryGear"
    ownerOrb := "do:TelemetryOrbObject"
    governsTable := "source_policies"
    initialState := "sneeze"
    states := ["sneeze", "cruise", "eco", "shed"]
    events := ["set_sneeze", "set_cruise", "set_eco", "set_shed", "auto_brake"]
    transitions :=
      [ { fromState := "sneeze", event := "set_sneeze", toState := "sneeze" }
      , { fromState := "sneeze", event := "set_cruise", toState := "cruise" }
      , { fromState := "sneeze", event := "set_eco", toState := "eco" }
      , { fromState := "sneeze", event := "set_shed", toState := "shed" }
      , { fromState := "sneeze", event := "auto_brake", toState := "shed" }
      , { fromState := "cruise", event := "set_sneeze", toState := "sneeze" }
      , { fromState := "cruise", event := "set_cruise", toState := "cruise" }
      , { fromState := "cruise", event := "set_eco", toState := "eco" }
      , { fromState := "cruise", event := "set_shed", toState := "shed" }
      , { fromState := "cruise", event := "auto_brake", toState := "shed" }
      , { fromState := "eco", event := "set_sneeze", toState := "sneeze" }
      , { fromState := "eco", event := "set_cruise", toState := "cruise" }
      , { fromState := "eco", event := "set_eco", toState := "eco" }
      , { fromState := "eco", event := "set_shed", toState := "shed" }
      , { fromState := "eco", event := "auto_brake", toState := "shed" }
      , { fromState := "shed", event := "set_sneeze", toState := "sneeze" }
      , { fromState := "shed", event := "set_cruise", toState := "cruise" }
      , { fromState := "shed", event := "set_eco", toState := "eco" }
      , { fromState := "shed", event := "set_shed", toState := "shed" }
      , { fromState := "shed", event := "auto_brake", toState := "shed" }
      ] }

def allMachines : List MachineSpec :=
  [harbourJobMachine, teacmsPageMachine, telemetryGearMachine]

end HarrhyFormal.Data.Machines
