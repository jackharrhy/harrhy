import OrbitFormal.Types

/-!
# Transit Data Definitions (`TransitOrb`)

Metrobus routes, live bus positions, poll health and daily R2 archives. Not tied to Where the Plow: any app can use
this Orb.
-/

namespace HarrhyFormal.Data.Transit

open OrbitFormal

def busRoutesSpec : TableSpec :=
  { name := "bus_routes"
    tsIdent := "busRoutes"
    columns :=
      [ { name := "route_id", sqlType := .text }
      , { name := "short_name", sqlType := .text }
      , { name := "long_name", sqlType := .text }
      , { name := "color", sqlType := .text, notNull := false }
      , { name := "url", sqlType := .text, notNull := false }
      , { name := "shape", sqlType := .text }
      , { name := "synced_at", sqlType := .integer }
      ]
    pk := ["route_id"] }

def busPositionsSpec : TableSpec :=
  { name := "bus_positions"
    tsIdent := "busPositions"
    columns :=
      [ { name := "vehicle_id", sqlType := .text }
      , { name := "observed_at", sqlType := .integer }
      , { name := "route_id", sqlType := .text, notNull := false }
      , { name := "lng", sqlType := .real }
      , { name := "lat", sqlType := .real }
      , { name := "heading", sqlType := .integer, notNull := false }
      , { name := "speed", sqlType := .integer, notNull := false }
      , { name := "mins_off", sqlType := .integer, notNull := false }
      ]
    pk := ["vehicle_id", "observed_at"]
    indexes := [{ name := "idx_bus_positions_observed", columns := ["observed_at"] }] }

def busPollsSpec : TableSpec :=
  { name := "bus_polls"
    tsIdent := "busPolls"
    columns :=
      [ { name := "polled_at", sqlType := .integer }
      , { name := "buses", sqlType := .integer }
      , { name := "late", sqlType := .integer }
      , { name := "early", sqlType := .integer }
      , { name := "mins_late_total", sqlType := .integer }
      ]
    pk := ["polled_at"] }

def busArchivesSpec : TableSpec :=
  { name := "bus_archives"
    tsIdent := "busArchives"
    columns :=
      [ { name := "archive_day", sqlType := .text }
      , { name := "r2_key", sqlType := .text }
      , { name := "position_count", sqlType := .integer }
      , { name := "archived_at", sqlType := .integer }
      ]
    pk := ["archive_day"]
    uniqueCols := ["r2_key"] }

def busBulletinsSpec : TableSpec :=
  { name := "bus_bulletins"
    tsIdent := "busBulletins"
    columns :=
      [ { name := "bulletin_id", sqlType := .text }
      , { name := "first_seen_at", sqlType := .integer }
      , { name := "last_seen_at", sqlType := .integer }
      , { name := "gone_at", sqlType := .integer, notNull := false }
      , { name := "content_hash", sqlType := .text }
      , { name := "title", sqlType := .text }
      , { name := "updated_at", sqlType := .text, notNull := false }
      , { name := "body", sqlType := .text }
      , { name := "url", sqlType := .text }
      ]
    pk := ["bulletin_id", "first_seen_at"]
    indexes := [{ name := "idx_bus_bulletins_gone", columns := ["gone_at"] }] }

/-- Tables owned by the singleton `TransitOrb`. -/
def transitTableSpecs : List TableSpec :=
  [busRoutesSpec, busPositionsSpec, busPollsSpec, busArchivesSpec, busBulletinsSpec]

def transitRelations : List TableRelSpec := []

end HarrhyFormal.Data.Transit
