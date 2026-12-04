import HarrhyFormal.Core.StateMachine

/-!
# `@harrhy/orbit` Watch / Channel Delivery State Machine

Models the exact coalescing delivery & retirement protocol of `packages/orbit/src/watch.ts`:
- `idle`: ready for next wake
- `delivering`: async sink read/push in flight
- `dirty_delivering`: coalesced wake arrived while delivery in flight (re-runs once on ack)
- `closed`: explicitly closed (suppresses all future deliveries)
- `retired`: bad ack retired the sink permanently
-/

namespace HarrhyFormal.Machines.OrbitWatch

open HarrhyFormal.StateMachine

def machine : MachineSpec :=
  { name := "Orbit Watch Delivery & Coalescing Protocol"
    tsPrefix := "OrbitWatch"
    ownerOrb := "do:SiteOrbObject"
    governsTable := "packages/orbit/src/watch.ts (in-memory Cap'n Web stream)"
    initialState := "idle"
    states := ["idle", "delivering", "dirty_delivering", "closed", "retired"]
    events := ["wake", "ack_ok", "ack_err", "close"]
    transitions :=
      [ { fromState := "idle", event := "wake", toState := "delivering" }
      , { fromState := "idle", event := "close", toState := "closed" }
      , { fromState := "delivering", event := "wake", toState := "dirty_delivering" }
      , { fromState := "delivering", event := "ack_ok", toState := "idle" }
      , { fromState := "delivering", event := "ack_err", toState := "retired" }
      , { fromState := "delivering", event := "close", toState := "closed" }
      , { fromState := "dirty_delivering", event := "wake", toState := "dirty_delivering" }
      , { fromState := "dirty_delivering", event := "ack_ok", toState := "delivering" }
      , { fromState := "dirty_delivering", event := "ack_err", toState := "retired" }
      , { fromState := "dirty_delivering", event := "close", toState := "closed" }
      ]
    invariants :=
      [ "`closed` is absorbing: a closed watch can never deliver another frame"
      , "`retired` is absorbing: a bad ack retires the callback permanently"
      , "Multiple wakes while `delivering` coalesce into a single `dirty_delivering` state"
      ] }

theorem orbit_watch_machine_valid : isValid machine = true := by decide

theorem closed_is_absorbing : isAbsorbing machine "closed" = true := by decide

theorem retired_is_absorbing : isAbsorbing machine "retired" = true := by decide

theorem closed_never_delivers :
    isReachableFrom machine "closed" "delivering" = false ∧
    isReachableFrom machine "retired" "delivering" = false := by decide

def emitTS : String := emitTypeScript "OrbitWatch" machine

end HarrhyFormal.Machines.OrbitWatch
