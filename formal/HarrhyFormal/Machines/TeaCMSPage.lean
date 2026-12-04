import HarrhyFormal.Core.StateMachine

/-!
# TeaCMS Page Visibility × ATProto Public/Spaces Mirror State Machine

Models the lifecycle of a TeaCMS page and its mirrored ATProto records:
- `draft_private`: private Space mirror only (ZERO public `published_uri`)
- `published_public`: public PDS mirror only (ZERO private `space_uri`)
- `deleted`: absorbing terminal state (both mirrors cleared)
-/

namespace HarrhyFormal.Machines.TeaCMSPage

open HarrhyFormal.StateMachine

def machine : MachineSpec :=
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
      ]
    invariants :=
      [ "`draft_private` can never retain a live `published_uri` on the public PDS"
      , "`deleted` is absorbing: a deleted page cannot be silently re-published"
      ] }

theorem teacms_page_machine_valid : isValid machine = true := by decide

theorem deleted_is_absorbing : isAbsorbing machine "deleted" = true := by decide

theorem deleted_cannot_reach_public :
    isReachableFrom machine "deleted" "published_public" = false := by decide

/-- Mirror invariant: maps each machine state to `(hasPublicUri, hasSpaceUri)`. -/
def allowedMirrors : String → Bool × Bool
  | "draft_private" => (false, true)
  | "published_public" => (true, false)
  | _ => (false, false)

theorem private_never_has_public_mirror :
    (allowedMirrors "draft_private").1 = false ∧
    (allowedMirrors "deleted").1 = false := by decide

def emitTS : String := emitTypeScript "TeaCMSPage" machine

end HarrhyFormal.Machines.TeaCMSPage
