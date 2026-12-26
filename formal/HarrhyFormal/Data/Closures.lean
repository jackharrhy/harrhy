import OrbitFormal.Types

/-!
# Closures Data Definitions (`ClosuresOrb`)

School closures and town notices. Not tied to Where the Plow: any app can use
this Orb.
-/

namespace HarrhyFormal.Data.Closures

open OrbitFormal

def schoolClosuresSpec : TableSpec :=
  { name := "school_closures"
    tsIdent := "schoolClosures"
    columns :=
      [ { name := "school_name", sqlType := .text }
      , { name := "town", sqlType := .text }
      , { name := "started_at", sqlType := .integer }
      , { name := "status", sqlType := .text }
      , { name := "notes", sqlType := .text, notNull := false }
      , { name := "region", sqlType := .text, notNull := false }
      , { name := "last_seen_at", sqlType := .integer }
      , { name := "ended_at", sqlType := .integer, notNull := false }
      ]
    pk := ["school_name", "town", "started_at"]
    indexes :=
      [ { name := "idx_school_closures_started", columns := ["started_at"] }
      , { name := "idx_school_closures_ended", columns := ["ended_at"] } ] }

def townNoticesSpec : TableSpec :=
  { name := "town_notices"
    tsIdent := "townNotices"
    columns :=
      [ { name := "url", sqlType := .text }
      , { name := "source", sqlType := .text }
      , { name := "title", sqlType := .text }
      , { name := "published_at", sqlType := .integer }
      , { name := "storm", sqlType := .integer }
      , { name := "first_seen_at", sqlType := .integer }
      ]
    pk := ["url"]
    indexes := [{ name := "idx_town_notices_published", columns := ["published_at"] }] }

/-- Tables owned by the singleton `ClosuresOrb`. -/
def closuresTableSpecs : List TableSpec :=
  [schoolClosuresSpec, townNoticesSpec]

def closuresRelations : List TableRelSpec := []

end HarrhyFormal.Data.Closures
