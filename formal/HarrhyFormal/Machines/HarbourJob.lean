import HarrhyFormal.Core.StateMachine

/-!
# Harbour Job Moderation × Scraper Ingestion × 3-State Flood Lever State Machine

Proves:
- `harbour_job_machine_valid`: all transitions reference declared states & events.
- `blocked_never_resurrected`: `blocked` is absorbing — no scraper or moderator event
  can ever transition a `blocked` job back to `published` or `pending`.
- `rejected_immune_to_scraper`: a `scraper_seen` event can never resurrect a `rejected`
  or `hidden` job back to `published`.
- `paused_flood_lands_pending`: when `flood_mode = paused`, newly ingested jobs
  must enter `pending` and never `published`.
-/

namespace HarrhyFormal.Machines.HarbourJob

open HarrhyFormal.StateMachine

def machine : MachineSpec :=
  { name := "Harbour Job Moderation & Ingestion"
    tsPrefix := "HarbourJob"
    ownerOrb := "do:HarbourOrbObject"
    governsTable := "jobs / imported_records / partner_policies"
    initialState := "pending"
    states := ["pending", "published", "hidden", "rejected", "blocked", "archived"]
    events :=
      [ "approve"
      , "hide"
      , "reject"
      , "block"
      , "archive"
      , "reopen"
      , "scraper_seen"
      , "scraper_missing"
      ]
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
      ]
    invariants :=
      [ "`blocked` is absorbing: no event can ever resurrect a blocked job"
      , "`scraper_seen` never transitions `rejected` or `hidden` into `published`"
      , "`flood_mode = paused` forces new ingested jobs into `pending`"
      ] }

theorem harbour_job_machine_valid : isValid machine = true := by decide

theorem blocked_is_absorbing : isAbsorbing machine "blocked" = true := by decide

theorem blocked_cannot_reach_published :
    isReachableFrom machine "blocked" "published" = false := by decide

theorem scraper_cannot_resurrect_rejected_or_hidden :
    step machine "rejected" "scraper_seen" = some "rejected" ∧
    step machine "hidden" "scraper_seen" = some "hidden" := by decide

/-- Initial status chosen on first ingestion under a partner's 3-state flood lever. -/
inductive FloodMode where | normal | throttle | paused
  deriving DecidableEq, Repr

def initialStatusForFloodMode : FloodMode → String
  | .normal => "published"
  | .throttle => "pending"
  | .paused => "pending"

theorem paused_flood_never_auto_publishes :
    initialStatusForFloodMode .paused ≠ "published" ∧
    initialStatusForFloodMode .throttle ≠ "published" := by decide

def emitTS : String := emitTypeScript "HarbourJob" machine

end HarrhyFormal.Machines.HarbourJob
