import HarrhyFormal.Core.StateMachine

/-!
# Telemetry Gear Shift, Auto-Brake & R2 Archival Watermark State Machine

Proves:
- `auto_brake_forces_shed`: from ANY gear (`sneeze | cruise | eco | shed`),
  an `auto_brake` event always lands in `shed`.
- `prune_never_deletes_unarchived`: for any hot event list and archival watermark,
  `pruneHotEvents` strictly preserves every event with `rowid > lastArchivedRowid`.
-/

namespace HarrhyFormal.Machines.TelemetryGear

open HarrhyFormal.StateMachine

def machine : MachineSpec :=
  { name := "Telemetry Gear Shift & Auto-Brake"
    tsPrefix := "TelemetryGear"
    ownerOrb := "do:TelemetryOrbObject"
    governsTable := "source_policies"
    initialState := "cruise"
    states := ["sneeze", "cruise", "eco", "shed"]
    events := ["set_sneeze", "set_cruise", "set_eco", "set_shed", "auto_brake"]
    transitions :=
      [ { fromState := "sneeze", event := "set_cruise", toState := "cruise" }
      , { fromState := "sneeze", event := "set_eco", toState := "eco" }
      , { fromState := "sneeze", event := "set_shed", toState := "shed" }
      , { fromState := "sneeze", event := "auto_brake", toState := "shed" }
      , { fromState := "cruise", event := "set_sneeze", toState := "sneeze" }
      , { fromState := "cruise", event := "set_eco", toState := "eco" }
      , { fromState := "cruise", event := "set_shed", toState := "shed" }
      , { fromState := "cruise", event := "auto_brake", toState := "shed" }
      , { fromState := "eco", event := "set_sneeze", toState := "sneeze" }
      , { fromState := "eco", event := "set_cruise", toState := "cruise" }
      , { fromState := "eco", event := "set_shed", toState := "shed" }
      , { fromState := "eco", event := "auto_brake", toState := "shed" }
      , { fromState := "shed", event := "set_sneeze", toState := "sneeze" }
      , { fromState := "shed", event := "set_cruise", toState := "cruise" }
      , { fromState := "shed", event := "set_eco", toState := "eco" }
      , { fromState := "shed", event := "auto_brake", toState := "shed" }
      ]
    invariants :=
      [ "`auto_brake` from any gear always transitions to `shed`"
      , "Hot SQLite pruning never deletes any event with `rowid > last_archived_rowid`"
      ] }

theorem telemetry_gear_machine_valid : isValid machine = true := by decide

theorem auto_brake_always_lands_shed :
    machine.states.all (fun s => step machine s "auto_brake" == some "shed") = true := by decide

/-- Abstract hot-buffer event with monotonic `rowid` and timestamp `ts`. -/
structure HotEvent where
  rowid : Nat
  ts : Nat
  deriving DecidableEq

def pruneHotEvents (cutoffTs lastArchivedRowid : Nat) (events : List HotEvent) : List HotEvent :=
  events.filter fun ev => !(ev.ts < cutoffTs && ev.rowid ≤ lastArchivedRowid)

/-- Universal proof (for ALL event lists, cutoffs, and watermarks!):
    unarchived events (`ev.rowid > lastArchivedRowid`) are NEVER pruned. -/
theorem prune_never_deletes_unarchived (cutoffTs lastArchivedRowid : Nat)
    (events : List HotEvent) (ev : HotEvent)
    (hmem : ev ∈ events) (hunarch : lastArchivedRowid < ev.rowid) :
    ev ∈ pruneHotEvents cutoffTs lastArchivedRowid events := by
  simp only [pruneHotEvents, List.mem_filter]
  refine ⟨hmem, ?_⟩
  have hnotle : ¬ (ev.rowid ≤ lastArchivedRowid) := Nat.not_le.mpr hunarch
  simp [hnotle]

def emitTS : String := emitTypeScript "TelemetryGear" machine

end HarrhyFormal.Machines.TelemetryGear
