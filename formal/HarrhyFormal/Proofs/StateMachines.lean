import HarrhyFormal.Semantics.StateMachine
import HarrhyFormal.Data.Machines

/-!
# Verified State Machine & Archival Safety Proofs
-/

namespace HarrhyFormal.Proofs.StateMachines

open HarrhyFormal.Data
open HarrhyFormal.Data.Machines
open HarrhyFormal.Semantics.StateMachine

theorem all_machines_valid : allMachines.all isValid = true := by decide

-- Harbour Job Moderation & Flood Lever
theorem harbour_blocked_is_absorbing : isAbsorbing harbourJobMachine "blocked" = true := by decide
theorem harbour_blocked_cannot_reach_published :
    isReachableFrom harbourJobMachine "blocked" "published" = false := by decide
theorem harbour_scraper_cannot_resurrect_rejected_or_hidden :
    step harbourJobMachine "rejected" "scraper_seen" = some "rejected" ∧
    step harbourJobMachine "hidden" "scraper_seen" = some "hidden" := by decide

-- TeaCMS Page Visibility
theorem teacms_deleted_is_absorbing : isAbsorbing teacmsPageMachine "deleted" = true := by decide
theorem teacms_deleted_cannot_reach_public :
    isReachableFrom teacmsPageMachine "deleted" "published_public" = false := by decide

-- Where the Plow
theorem plow_poll_ok_always_heals :
    plowSourceHealthMachine.states.all (fun s => step plowSourceHealthMachine s "poll_ok" == some "healthy") = true := by
  decide
theorem plow_healthy_never_jumps_to_down :
    step plowSourceHealthMachine "healthy" "give_up" = none ∧
    step plowSourceHealthMachine "pending" "give_up" = none := by decide
theorem plow_unsubscribe_cannot_be_silently_undone :
    step plowSubscriberMachine "unsubscribed" "confirm" = none ∧
    step plowSubscriberMachine "unsubscribed" "import_consent" = none := by decide
theorem plow_sent_campaign_is_absorbing : isAbsorbing plowCampaignMachine "sent" = true := by decide
theorem plow_camera_new_frame_always_live :
    plowCameraMachine.states.all (fun s => step plowCameraMachine s "frame" == some "live") = true := by
  decide
theorem plow_camera_offline_only_after_stale :
    step plowCameraMachine "live" "give_up" = none ∧
    step plowCameraMachine "pending" "give_up" = none := by decide
theorem plow_sent_campaign_cannot_resend :
    isReachableFrom plowCampaignMachine "sent" "sending" = false := by decide

-- Telemetry Gear Shift + Universal Archival Watermark Safety
theorem telemetry_auto_brake_always_lands_shed :
    telemetryGearMachine.states.all (fun s => step telemetryGearMachine s "auto_brake" == some "shed") = true := by
  decide

structure HotEvent where
  rowid : Nat
  ts : Nat
  deriving DecidableEq

/-- Models BOTH pruning branches in `apps/telemetry/src/store.ts` (age cutoff AND overSoftCap),
    both gated by `ev.rowid ≤ lastArchivedRowid`. -/
def pruneHotEvents (cutoffTs lastArchivedRowid : Nat) (overSoftCap : Bool) (events : List HotEvent) : List HotEvent :=
  events.filter fun ev =>
    if overSoftCap then !(ev.rowid ≤ lastArchivedRowid)
    else !(ev.ts < cutoffTs && ev.rowid ≤ lastArchivedRowid)

/-- Universal theorem (for ALL event lists, cutoffs, soft-cap modes, and watermarks!):
    unarchived events (`ev.rowid > lastArchivedRowid`) are NEVER pruned. -/
theorem prune_never_deletes_unarchived (cutoffTs lastArchivedRowid : Nat)
    (overSoftCap : Bool) (events : List HotEvent) (ev : HotEvent)
    (hmem : ev ∈ events) (hunarch : lastArchivedRowid < ev.rowid) :
    ev ∈ pruneHotEvents cutoffTs lastArchivedRowid overSoftCap events := by
  simp only [pruneHotEvents, List.mem_filter]
  refine ⟨hmem, ?_⟩
  have hnotle : ¬ (ev.rowid ≤ lastArchivedRowid) := Nat.not_le.mpr hunarch
  cases overSoftCap <;> simp [hnotle]

end HarrhyFormal.Proofs.StateMachines
