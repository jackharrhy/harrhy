import HarrhyFormal.Data.Types

/-!
# Finite State Machine Semantics (Pure Lean 4 Core)
-/

namespace HarrhyFormal.Semantics.StateMachine

open HarrhyFormal.Data

def isValid (m : MachineSpec) : Bool :=
  m.states.contains m.initialState &&
  m.states.eraseDups.length == m.states.length &&
  m.events.eraseDups.length == m.events.length &&
  m.transitions.all fun t =>
    m.states.contains t.fromState &&
    m.states.contains t.toState &&
    m.events.contains t.event

def step (m : MachineSpec) (state event : String) : Option String :=
  match m.transitions.find? fun t => t.fromState == state && t.event == event with
  | some t => some t.toState
  | none => none

/-- Deduplicated BFS reachability (bounded by `|states| + 1`). -/
def reachableAux (m : MachineSpec) : Nat → List String → String → Bool
  | 0, _, _ => false
  | fuel + 1, visited, target =>
    if visited.contains target then
      true
    else
      let next := visited.flatMap fun s =>
        (m.transitions.filter (·.fromState == s)).map (·.toState)
      let added := next.filter fun s => !visited.contains s
      if added.isEmpty then false
      else reachableAux m fuel (visited ++ added.eraseDups) target

def isReachableFrom (m : MachineSpec) (start target : String) : Bool :=
  reachableAux m (m.states.length + 1) [start] target

def isAbsorbing (m : MachineSpec) (state : String) : Bool :=
  (m.transitions.filter fun t => t.fromState == state && t.toState != state).isEmpty

end HarrhyFormal.Semantics.StateMachine
