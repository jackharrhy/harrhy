import OrbitFormal.Types

/-!
# Roads Data Definitions (`RoadsOrb`)

511 NL winter road conditions and road events polled into SQLite with
state-change / appearance-span deduplication.
-/

namespace HarrhyFormal.Data.Roads

open OrbitFormal

def roadConditionsSpec : TableSpec :=
  { name := "road_conditions"
    tsIdent := "roadConditions"
    columns :=
      [ { name := "segment_id", sqlType := .integer }
      , { name := "first_seen_at", sqlType := .integer }
      , { name := "last_seen_at", sqlType := .integer }
      , { name := "gone_at", sqlType := .integer, notNull := false }
      , { name := "content_hash", sqlType := .text }
      , { name := "roadway", sqlType := .text }
      , { name := "location", sqlType := .text }
      , { name := "area", sqlType := .text, notNull := false }
      , { name := "condition", sqlType := .text }
      , { name := "level", sqlType := .text }
      , { name := "secondary_json", sqlType := .text }
      , { name := "visibility", sqlType := .text, notNull := false }
      , { name := "updated_at", sqlType := .integer, notNull := false }
      , { name := "coordinates_json", sqlType := .text }
      ]
    pk := ["segment_id", "first_seen_at"]
    indexes :=
      [ { name := "idx_road_conditions_gone", columns := ["gone_at"] }
      , { name := "idx_road_conditions_seen", columns := ["last_seen_at"] } ] }

def roadEventsSpec : TableSpec :=
  { name := "road_events"
    tsIdent := "roadEvents"
    columns :=
      [ { name := "event_id", sqlType := .integer }
      , { name := "first_seen_at", sqlType := .integer }
      , { name := "last_seen_at", sqlType := .integer }
      , { name := "gone_at", sqlType := .integer, notNull := false }
      , { name := "content_hash", sqlType := .text }
      , { name := "kind", sqlType := .text }
      , { name := "subtype", sqlType := .text, notNull := false }
      , { name := "roadway", sqlType := .text }
      , { name := "description", sqlType := .text }
      , { name := "comment", sqlType := .text, notNull := false }
      , { name := "severity", sqlType := .text, notNull := false }
      , { name := "closure", sqlType := .integer }
      , { name := "starts_at", sqlType := .integer, notNull := false }
      , { name := "ends_at", sqlType := .integer, notNull := false }
      , { name := "updated_at", sqlType := .integer, notNull := false }
      , { name := "lng", sqlType := .real }
      , { name := "lat", sqlType := .real }
      ]
    pk := ["event_id", "first_seen_at"]
    indexes :=
      [ { name := "idx_road_events_gone", columns := ["gone_at"] }
      , { name := "idx_road_events_seen", columns := ["last_seen_at"] } ] }

/-- Tables owned by the singleton `RoadsOrb`. -/
def roadsTableSpecs : List TableSpec :=
  [roadConditionsSpec, roadEventsSpec]

def roadsRelations : List TableRelSpec := []

end HarrhyFormal.Data.Roads
