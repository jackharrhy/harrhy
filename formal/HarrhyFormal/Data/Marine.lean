import OrbitFormal.Types

/-!
# Marine Data Definitions (`MarineOrb`)

CHS IWLS harbour tides and SmartAtlantic ERDDAP ocean buoys, with hot SQLite
observations and daily gzipped NDJSON archives in R2.
-/

namespace HarrhyFormal.Data.Marine

open OrbitFormal

def tideStationsSpec : TableSpec :=
  { name := "tide_stations"
    tsIdent := "tideStations"
    columns :=
      [ { name := "station_code", sqlType := .text }
      , { name := "station_id", sqlType := .text }
      , { name := "name", sqlType := .text }
      , { name := "lat", sqlType := .real }
      , { name := "lon", sqlType := .real }
      , { name := "latest_meters", sqlType := .real, notNull := false }
      , { name := "latest_at", sqlType := .text, notNull := false }
      , { name := "trend", sqlType := .text }
      , { name := "extremes_json", sqlType := .text }
      , { name := "updated_at", sqlType := .integer }
      ]
    pk := ["station_code"] }

def tideObsSpec : TableSpec :=
  { name := "tide_obs"
    tsIdent := "tideObs"
    columns :=
      [ { name := "station_code", sqlType := .text }
      , { name := "observed_at", sqlType := .integer }
      , { name := "meters", sqlType := .real }
      ]
    pk := ["station_code", "observed_at"]
    indexes := [{ name := "idx_tide_obs_at", columns := ["observed_at"] }] }

def buoysSpec : TableSpec :=
  { name := "buoys"
    tsIdent := "buoys"
    columns :=
      [ { name := "buoy_id", sqlType := .text }
      , { name := "name", sqlType := .text }
      , { name := "lat", sqlType := .real }
      , { name := "lon", sqlType := .real }
      , { name := "observed_at", sqlType := .text }
      , { name := "wave_ht_sig_m", sqlType := .real, notNull := false }
      , { name := "wave_ht_max_m", sqlType := .real, notNull := false }
      , { name := "wave_dir_deg", sqlType := .real, notNull := false }
      , { name := "curr_spd_ms", sqlType := .real, notNull := false }
      , { name := "curr_dir_deg", sqlType := .real, notNull := false }
      , { name := "wind_spd_ms", sqlType := .real, notNull := false }
      , { name := "wind_dir_deg", sqlType := .real, notNull := false }
      , { name := "surface_temp_c", sqlType := .real, notNull := false }
      , { name := "air_temp_c", sqlType := .real, notNull := false }
      , { name := "url", sqlType := .text }
      , { name := "updated_at", sqlType := .integer }
      ]
    pk := ["buoy_id"] }

def buoyObsSpec : TableSpec :=
  { name := "buoy_obs"
    tsIdent := "buoyObs"
    columns :=
      [ { name := "buoy_id", sqlType := .text }
      , { name := "observed_at", sqlType := .integer }
      , { name := "wave_ht_sig_m", sqlType := .real, notNull := false }
      , { name := "wave_ht_max_m", sqlType := .real, notNull := false }
      , { name := "wave_dir_deg", sqlType := .real, notNull := false }
      , { name := "curr_spd_ms", sqlType := .real, notNull := false }
      , { name := "curr_dir_deg", sqlType := .real, notNull := false }
      , { name := "wind_spd_ms", sqlType := .real, notNull := false }
      , { name := "wind_dir_deg", sqlType := .real, notNull := false }
      , { name := "surface_temp_c", sqlType := .real, notNull := false }
      , { name := "air_temp_c", sqlType := .real, notNull := false }
      ]
    pk := ["buoy_id", "observed_at"]
    indexes := [{ name := "idx_buoy_obs_at", columns := ["observed_at"] }] }

def marineArchivesSpec : TableSpec :=
  { name := "marine_archives"
    tsIdent := "marineArchives"
    columns :=
      [ { name := "stream", sqlType := .text }
      , { name := "archive_day", sqlType := .text }
      , { name := "r2_key", sqlType := .text }
      , { name := "row_count", sqlType := .integer }
      , { name := "archived_at", sqlType := .integer }
      ]
    pk := ["stream", "archive_day"]
    uniqueCols := ["r2_key"] }

/-- Tables owned by the singleton `MarineOrb`. -/
def marineTableSpecs : List TableSpec :=
  [tideStationsSpec, tideObsSpec, buoysSpec, buoyObsSpec, marineArchivesSpec]

def marineRelations : List TableRelSpec :=
  [ { fromTable := "tide_obs", fromCol := "station_code"
      toTable := "tide_stations", toCol := "station_code"
      label := "observed_at_station", cardinality := .oneToMany, enforcedFk := true, onDelete := some "cascade" }
  , { fromTable := "buoy_obs", fromCol := "buoy_id"
      toTable := "buoys", toCol := "buoy_id"
      label := "observed_at_buoy", cardinality := .oneToMany, enforcedFk := true, onDelete := some "cascade" }
  ]

end HarrhyFormal.Data.Marine
