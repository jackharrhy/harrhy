import OrbitFormal.Types

/-!
# Streets Data Definitions (`StreetsOrb`)

St. John's street segments, plow passes, and the City's snow-removal notices. Not tied to Where the Plow: any app can use
this Orb.
-/

namespace HarrhyFormal.Data.Streets

open OrbitFormal

-- ── StreetsOrb: St. John's street segments, plow passes, snow-removal notices ──

def streetSegmentsSpec : TableSpec :=
  { name := "street_segments"
    tsIdent := "streetSegments"
    columns :=
      [ { name := "segment_id", sqlType := .integer }
      , { name := "street_name", sqlType := .text }
      , { name := "from_street", sqlType := .text, notNull := false }
      , { name := "to_street", sqlType := .text, notNull := false }
      , { name := "priority", sqlType := .integer, notNull := false }
      , { name := "geometry", sqlType := .text }
      , { name := "synced_at", sqlType := .integer }
      ]
    pk := ["segment_id"] }

def streetPassesSpec : TableSpec :=
  { name := "street_passes"
    tsIdent := "streetPasses"
    columns :=
      [ { name := "segment_id", sqlType := .integer }
      , { name := "plowed_at", sqlType := .integer }
      , { name := "vehicle_id", sqlType := .text }
      ]
    pk := ["segment_id", "plowed_at"]
    indexes := [{ name := "idx_street_passes_at", columns := ["plowed_at"] }] }

def snowRemovalNoticesSpec : TableSpec :=
  { name := "snow_removal_notices"
    tsIdent := "snowRemovalNotices"
    columns :=
      [ { name := "notice_id", sqlType := .integer }
      , { name := "starts_at", sqlType := .integer }
      , { name := "ends_at", sqlType := .integer }
      , { name := "posted_at", sqlType := .integer }
      ]
    pk := ["notice_id"]
    indexes := [{ name := "idx_snow_removal_notices_ends", columns := ["ends_at"] }] }

def snowRemovalStreetsSpec : TableSpec :=
  { name := "snow_removal_streets"
    tsIdent := "snowRemovalStreets"
    columns :=
      [ { name := "notice_id", sqlType := .integer }
      , { name := "seq", sqlType := .integer }
      , { name := "street_name", sqlType := .text }
      , { name := "from_street", sqlType := .text, notNull := false }
      , { name := "to_street", sqlType := .text, notNull := false }
      , { name := "geometry", sqlType := .text }
      ]
    pk := ["notice_id", "seq"] }

/-- Tables owned by the singleton `StreetsOrb`. -/
def streetsTableSpecs : List TableSpec :=
  [streetSegmentsSpec, streetPassesSpec, snowRemovalNoticesSpec, snowRemovalStreetsSpec]

def streetsRelations : List TableRelSpec :=
  [ { fromTable := "street_passes", fromCol := "segment_id", toTable := "street_segments", toCol := "segment_id", label := "plowed", onDelete := some "restrict" }
  , { fromTable := "snow_removal_streets", fromCol := "notice_id", toTable := "snow_removal_notices", toCol := "notice_id", label := "lists", onDelete := some "cascade" }
  ]

end HarrhyFormal.Data.Streets
