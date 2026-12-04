import HarrhyFormal.Core.StateMachine

/-!
# Hub Plugin State Machines (`ContactFormOrb` & `GuestbookOrb`)

Keeps ONE obvious way to declare every state machine in the monorepo —
even small 3-state plugin moderation lifecycles live in Lean, get verified,
emit TypeScript transition helpers, and render into `formal/TOPOLOGY.md`.
-/

namespace HarrhyFormal.Machines.Plugins

open HarrhyFormal.StateMachine

def contactFormMachine : MachineSpec :=
  { name := "Contact Form Submission Triage"
    tsPrefix := "ContactSubmission"
    ownerOrb := "do:ContactFormOrbObject"
    governsTable := "contact_submissions"
    initialState := "unread"
    states := ["unread", "read", "archived"]
    events := ["mark_read", "mark_unread", "archive", "reopen"]
    transitions :=
      [ { fromState := "unread", event := "mark_read", toState := "read" }
      , { fromState := "unread", event := "archive", toState := "archived" }
      , { fromState := "read", event := "mark_unread", toState := "unread" }
      , { fromState := "read", event := "archive", toState := "archived" }
      , { fromState := "archived", event := "reopen", toState := "unread" }
      ]
    invariants :=
      [ "New submissions always start in `unread`"
      , "Every triage transition stays within `{unread, read, archived}`"
      ] }

def guestbookMachine : MachineSpec :=
  { name := "Guestbook Entry Moderation"
    tsPrefix := "GuestbookEntry"
    ownerOrb := "do:GuestbookOrbObject"
    governsTable := "guestbook_entries"
    initialState := "pending"
    states := ["pending", "approved", "rejected"]
    events := ["approve", "reject"]
    transitions :=
      [ { fromState := "pending", event := "approve", toState := "approved" }
      , { fromState := "pending", event := "reject", toState := "rejected" }
      , { fromState := "approved", event := "reject", toState := "rejected" }
      , { fromState := "rejected", event := "approve", toState := "approved" }
      ]
    invariants :=
      [ "Public signups always enter `pending` (fail-closed moderation)"
      , "An entry can never revert to `pending` once moderated"
      ] }

theorem contact_form_machine_valid : isValid contactFormMachine = true := by decide

theorem guestbook_machine_valid : isValid guestbookMachine = true := by decide

theorem guestbook_never_reverts_to_pending :
    isReachableFrom guestbookMachine "approved" "pending" = false ∧
    isReachableFrom guestbookMachine "rejected" "pending" = false := by decide

def emitContactFormTS : String := emitTypeScript "Plugins" contactFormMachine
def emitGuestbookTS : String := emitTypeScript "Plugins" guestbookMachine

end HarrhyFormal.Machines.Plugins
