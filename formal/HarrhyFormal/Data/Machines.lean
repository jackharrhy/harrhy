import OrbitFormal.Types

/-!
# Verified State Machine Definitions (Only High-Value Domain Lifecycles)

Pruned trivial/contradictory machines (`Plugins`, `OrbitWatch`).
Only state machines with real safety invariants live here:
1. `harbourJobMachine` — moderation × scraper no-resurrection
2. `teacmsPageMachine` — public/private ATProto mirror isolation
3. `telemetryGearMachine` — gear shift & auto-brake (aligned to `"sneeze"` default)
4. `plowSourceHealthMachine` — AVL feed health & poll backoff
5. `plowSubscriberMachine` — double opt-in consent (no silent re-subscribe)
6. `plowCampaignMachine` — campaign delivery (no double send)
-/

namespace HarrhyFormal.Data.Machines

open OrbitFormal

def harbourJobMachine : MachineSpec :=
  { name := "Harbour Job Moderation & Ingestion"
    tsPrefix := "HarbourJob"
    ownerOrb := "do:HarbourOrbObject"
    governs := [("jobs", "job_status")]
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
    governs := []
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
    ownerOrb := "do:InfraOrbObject"
    governs := [("source_policies", "gear")]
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

/-- Upstream AVL feed health (drives poll backoff and the stale-source UI). -/
def plowSourceHealthMachine : MachineSpec :=
  { name := "Plow Source Health & Poll Backoff"
    tsPrefix := "PlowSourceHealth"
    ownerOrb := "do:PlowSourceOrbObject"
    governs := [("plow_source_state", "health_state")]
    initialState := "pending"
    states := ["pending", "healthy", "degraded", "down"]
    events := ["poll_ok", "poll_failed", "give_up"]
    transitions :=
      [ { fromState := "pending", event := "poll_ok", toState := "healthy" }
      , { fromState := "pending", event := "poll_failed", toState := "degraded" }
      , { fromState := "healthy", event := "poll_ok", toState := "healthy" }
      , { fromState := "healthy", event := "poll_failed", toState := "degraded" }
      , { fromState := "degraded", event := "poll_ok", toState := "healthy" }
      , { fromState := "degraded", event := "poll_failed", toState := "degraded" }
      , { fromState := "degraded", event := "give_up", toState := "down" }
      , { fromState := "down", event := "poll_ok", toState := "healthy" }
      , { fromState := "down", event := "poll_failed", toState := "down" }
      ] }

/-- Double opt-in subscriber consent (an unsubscribe can only be undone by re-confirming). -/
def plowSubscriberMachine : MachineSpec :=
  { name := "Plow Subscriber Double Opt-In Consent"
    tsPrefix := "PlowSubscriber"
    ownerOrb := "do:PlowOrbObject"
    governs := [("plow_subscribers", "subscriber_state")]
    initialState := "pending"
    states := ["pending", "confirmed", "unsubscribed"]
    events := ["confirm", "import_consent", "unsubscribe", "resubscribe"]
    transitions :=
      [ { fromState := "pending", event := "confirm", toState := "confirmed" }
      , { fromState := "pending", event := "import_consent", toState := "confirmed" }
      , { fromState := "pending", event := "unsubscribe", toState := "unsubscribed" }
      , { fromState := "pending", event := "resubscribe", toState := "pending" }
      , { fromState := "confirmed", event := "confirm", toState := "confirmed" }
      , { fromState := "confirmed", event := "unsubscribe", toState := "unsubscribed" }
      , { fromState := "unsubscribed", event := "unsubscribe", toState := "unsubscribed" }
      , { fromState := "unsubscribed", event := "resubscribe", toState := "pending" }
      ] }

/-- Nightmail campaign lifecycle (a sent campaign can never be sent again). -/
def plowCampaignMachine : MachineSpec :=
  { name := "Plow Campaign Delivery"
    tsPrefix := "PlowCampaign"
    ownerOrb := "do:PlowOrbObject"
    governs := [("plow_campaigns", "campaign_state")]
    initialState := "draft"
    states := ["draft", "sending", "sent", "failed"]
    events := ["edit", "send", "delivered", "fail", "retry"]
    transitions :=
      [ { fromState := "draft", event := "edit", toState := "draft" }
      , { fromState := "draft", event := "send", toState := "sending" }
      , { fromState := "sending", event := "delivered", toState := "sent" }
      , { fromState := "sending", event := "fail", toState := "failed" }
      , { fromState := "failed", event := "retry", toState := "draft" }
      ] }

/-- Camera image health: an image that stops changing is stale, not deleted (#23). -/
def cameraMachine : MachineSpec :=
  { name := "Plow Camera Health"
    tsPrefix := "Camera"
    ownerOrb := "do:CameraOrbObject"
    governs := [("cameras", "camera_state")]
    initialState := "pending"
    states := ["pending", "live", "stale", "offline"]
    events := ["frame", "unchanged", "failed", "give_up"]
    transitions :=
      [ { fromState := "pending", event := "frame", toState := "live" }
      , { fromState := "pending", event := "unchanged", toState := "live" }
      , { fromState := "pending", event := "failed", toState := "stale" }
      , { fromState := "live", event := "frame", toState := "live" }
      , { fromState := "live", event := "unchanged", toState := "live" }
      , { fromState := "live", event := "failed", toState := "stale" }
      , { fromState := "stale", event := "frame", toState := "live" }
      , { fromState := "stale", event := "unchanged", toState := "stale" }
      , { fromState := "stale", event := "failed", toState := "stale" }
      , { fromState := "stale", event := "give_up", toState := "offline" }
      , { fromState := "offline", event := "frame", toState := "live" }
      , { fromState := "offline", event := "unchanged", toState := "offline" }
      , { fromState := "offline", event := "failed", toState := "offline" }
      ] }

/-- Error issue triage & auto-regression lifecycle (`ignored` never auto-regresses). -/
def errorIssueMachine : MachineSpec :=
  { name := "Infra Error Issue Triage & Regression"
    tsPrefix := "ErrorIssue"
    ownerOrb := "do:InfraOrbObject"
    governs := [("error_issues", "status")]
    initialState := "open"
    states := ["open", "acknowledged", "resolved", "ignored"]
    events :=
      [ "acknowledge", "resolve", "ignore", "reopen", "error_seen", "error_seen_after_grace" ]
    transitions :=
      [ { fromState := "open", event := "acknowledge", toState := "acknowledged" }
      , { fromState := "open", event := "resolve", toState := "resolved" }
      , { fromState := "open", event := "ignore", toState := "ignored" }
      , { fromState := "open", event := "reopen", toState := "open" }
      , { fromState := "open", event := "error_seen", toState := "open" }
      , { fromState := "open", event := "error_seen_after_grace", toState := "open" }
      , { fromState := "acknowledged", event := "acknowledge", toState := "acknowledged" }
      , { fromState := "acknowledged", event := "resolve", toState := "resolved" }
      , { fromState := "acknowledged", event := "ignore", toState := "ignored" }
      , { fromState := "acknowledged", event := "reopen", toState := "open" }
      , { fromState := "acknowledged", event := "error_seen", toState := "acknowledged" }
      , { fromState := "acknowledged", event := "error_seen_after_grace", toState := "acknowledged" }
      , { fromState := "resolved", event := "acknowledge", toState := "acknowledged" }
      , { fromState := "resolved", event := "resolve", toState := "resolved" }
      , { fromState := "resolved", event := "ignore", toState := "ignored" }
      , { fromState := "resolved", event := "reopen", toState := "open" }
      , { fromState := "resolved", event := "error_seen", toState := "resolved" }
      , { fromState := "resolved", event := "error_seen_after_grace", toState := "open" }
      , { fromState := "ignored", event := "acknowledge", toState := "acknowledged" }
      , { fromState := "ignored", event := "resolve", toState := "resolved" }
      , { fromState := "ignored", event := "ignore", toState := "ignored" }
      , { fromState := "ignored", event := "reopen", toState := "open" }
      , { fromState := "ignored", event := "error_seen", toState := "ignored" }
      , { fromState := "ignored", event := "error_seen_after_grace", toState := "ignored" }
      ] }

/-- Sluggers season lifecycle (`pre-season` -> `drafting` -> `playing` -> `finished`). -/
def sluggersSeasonMachine : MachineSpec :=
  { name := "Sluggers Season Lifecycle"
    tsPrefix := "SluggersSeason"
    ownerOrb := "do:SluggersOrbObject"
    governs := [("sluggers_seasons", "state")]
    initialState := "pre-season"
    states := ["pre-season", "drafting", "playing", "finished"]
    events := ["start_draft", "pause_to_preseason", "start_playing", "finish_season", "reopen_playing"]
    transitions :=
      [ { fromState := "pre-season", event := "start_draft", toState := "drafting" }
      , { fromState := "drafting", event := "pause_to_preseason", toState := "pre-season" }
      , { fromState := "drafting", event := "start_playing", toState := "playing" }
      , { fromState := "pre-season", event := "start_playing", toState := "playing" }
      , { fromState := "playing", event := "finish_season", toState := "finished" }
      , { fromState := "finished", event := "reopen_playing", toState := "playing" }
      ] }

/-- Sluggers match lifecycle (`upcoming` -> `live` -> `finished`, with Commissioner reopen/revert). -/
def sluggersMatchMachine : MachineSpec :=
  { name := "Sluggers Match Lifecycle"
    tsPrefix := "SluggersMatch"
    ownerOrb := "do:SluggersOrbObject"
    governs := [("sluggers_matches", "state")]
    initialState := "upcoming"
    states := ["upcoming", "live", "finished"]
    events := ["start_match", "revert_upcoming", "finish_match", "reopen_live"]
    transitions :=
      [ { fromState := "upcoming", event := "start_match", toState := "live" }
      , { fromState := "live", event := "revert_upcoming", toState := "upcoming" }
      , { fromState := "live", event := "finish_match", toState := "finished" }
      , { fromState := "finished", event := "reopen_live", toState := "live" }
      ] }

/-- Sluggers trade proposal lifecycle (`pending` -> `accepted` | `denied` | `cancelled`). -/
def sluggersTradeMachine : MachineSpec :=
  { name := "Sluggers Trade Proposal Lifecycle"
    tsPrefix := "SluggersTrade"
    ownerOrb := "do:SluggersOrbObject"
    governs := [("sluggers_trades", "status")]
    initialState := "pending"
    states := ["pending", "accepted", "denied", "cancelled"]
    events := ["accept", "deny", "cancel"]
    transitions :=
      [ { fromState := "pending", event := "accept", toState := "accepted" }
      , { fromState := "pending", event := "deny", toState := "denied" }
      , { fromState := "pending", event := "cancel", toState := "cancelled" }
      ] }

def allMachines : List MachineSpec :=
  [ harbourJobMachine, teacmsPageMachine, telemetryGearMachine
  , plowSourceHealthMachine, plowSubscriberMachine, plowCampaignMachine
  , cameraMachine, errorIssueMachine
  , sluggersSeasonMachine, sluggersMatchMachine, sluggersTradeMachine ]

end HarrhyFormal.Data.Machines
