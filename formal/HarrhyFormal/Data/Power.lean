import OrbitFormal.Types

/-!
# Power Data Definitions (`PowerOrb`)

Newfoundland Power outages, affected areas, and their history. Not tied to Where the Plow: any app can use
this Orb.
-/

namespace HarrhyFormal.Data.Power

open OrbitFormal

-- ── PowerOrb: Newfoundland Power outages, affected areas, and their history ──

def powerOutagesSpec : TableSpec :=
  { name := "power_outages"
    tsIdent := "powerOutages"
    columns :=
      [ { name := "outage_id", sqlType := .integer }
      , { name := "outage_kind", sqlType := .text }
      , { name := "started_at", sqlType := .integer }
      , { name := "customers", sqlType := .integer }
      , { name := "peak_customers", sqlType := .integer }
      , { name := "cause", sqlType := .text, notNull := false }
      , { name := "area_names", sqlType := .text, notNull := false }
      , { name := "region", sqlType := .text, notNull := false }
      , { name := "lng", sqlType := .real }
      , { name := "lat", sqlType := .real }
      , { name := "restore_at", sqlType := .integer, notNull := false }
      , { name := "crew_status", sqlType := .text, notNull := false }
      , { name := "remarks", sqlType := .text, notNull := false }
      , { name := "first_seen_at", sqlType := .integer }
      , { name := "last_seen_at", sqlType := .integer }
      , { name := "ended_at", sqlType := .integer, notNull := false }
      ]
    pk := ["outage_id"]
    indexes :=
      [ { name := "idx_power_outages_started", columns := ["started_at"] }
      , { name := "idx_power_outages_ended", columns := ["ended_at"] } ] }

def powerAreasSpec : TableSpec :=
  { name := "power_areas"
    tsIdent := "powerAreas"
    columns :=
      [ { name := "area_key", sqlType := .text }
      , { name := "object_id", sqlType := .integer, notNull := false }
      , { name := "geometry", sqlType := .text }
      , { name := "synced_at", sqlType := .integer }
      ]
    pk := ["area_key"]
    indexes := [{ name := "idx_power_areas_object", columns := ["object_id"] }] }

def powerAreaOutagesSpec : TableSpec :=
  { name := "power_area_outages"
    tsIdent := "powerAreaOutages"
    columns :=
      [ { name := "area_key", sqlType := .text }
      , { name := "started_at", sqlType := .integer }
      , { name := "last_seen_at", sqlType := .integer }
      , { name := "ended_at", sqlType := .integer, notNull := false }
      ]
    pk := ["area_key", "started_at"]
    indexes :=
      [ { name := "idx_power_area_outages_started", columns := ["started_at"] }
      , { name := "idx_power_area_outages_ended", columns := ["ended_at"] } ] }

def powerPollsSpec : TableSpec :=
  { name := "power_polls"
    tsIdent := "powerPolls"
    columns :=
      [ { name := "polled_at", sqlType := .integer }
      , { name := "outage_count", sqlType := .integer }
      , { name := "customers_out", sqlType := .integer }
      , { name := "areas_out", sqlType := .integer }
      ]
    pk := ["polled_at"] }

/-- Tables owned by the singleton `PowerOrb`. -/
def powerTableSpecs : List TableSpec :=
  [powerOutagesSpec, powerAreasSpec, powerAreaOutagesSpec, powerPollsSpec]

def powerRelations : List TableRelSpec :=
  [ { fromTable := "power_area_outages", fromCol := "area_key", toTable := "power_areas", toCol := "area_key", label := "was out", onDelete := some "cascade" } ]

end HarrhyFormal.Data.Power
