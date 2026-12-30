import OrbitFormal.Types

namespace HarrhyFormal.Data.World
open OrbitFormal

/-- Requests and invitations confer no editing permission until accepted.
    Only a room's own owner may change its membership. -/
def worldModel : ModelSpec :=
  [ { objType := "room", rel := "owner", rewrite := .direct }
  , { objType := "room", rel := "requested", rewrite := .direct }
  , { objType := "room", rel := "invited", rewrite := .direct }
  , { objType := "room", rel := "editor", rewrite := .direct }
  , { objType := "room", rel := "edit", rewrite := .union [.computed "owner", .computed "editor"] }
  ]

end HarrhyFormal.Data.World
