import OrbitFormal.Types

/-!
# Weather Data Definitions (`WeatherOrb`)

ECCC radar frames (R2), weather warnings and station observations. Not tied to Where the Plow: any app can use
this Orb.
-/

namespace HarrhyFormal.Data.Weather

open OrbitFormal

-- ── WeatherOrb: ECCC radar frames (R2), weather warnings, station observations ──

def weatherFramesSpec : TableSpec :=
  { name := "weather_frames"
    tsIdent := "weatherFrames"
    columns :=
      [ { name := "kind", sqlType := .text }
      , { name := "frame_at", sqlType := .integer }
      , { name := "r2_key", sqlType := .text }
      , { name := "byte_size", sqlType := .integer }
      ]
    pk := ["kind", "frame_at"]
    uniqueCols := ["r2_key"]
    indexes := [{ name := "idx_weather_frames_at", columns := ["frame_at"] }] }

def weatherAlertsSpec : TableSpec :=
  { name := "weather_alerts"
    tsIdent := "weatherAlerts"
    columns :=
      [ { name := "alert_id", sqlType := .text }
      , { name := "alert_type", sqlType := .text }
      , { name := "alert_name", sqlType := .text }
      , { name := "area_name", sqlType := .text }
      , { name := "alert_text", sqlType := .text }
      , { name := "risk_colour", sqlType := .text, notNull := false }
      , { name := "geometry", sqlType := .text }
      , { name := "issued_at", sqlType := .integer }
      , { name := "expires_at", sqlType := .integer }
      , { name := "first_seen_at", sqlType := .integer }
      , { name := "last_seen_at", sqlType := .integer }
      ]
    pk := ["alert_id"]
    indexes := [{ name := "idx_weather_alerts_seen", columns := ["last_seen_at"] }] }

def weatherObsSpec : TableSpec :=
  { name := "weather_obs"
    tsIdent := "weatherObs"
    columns :=
      [ { name := "station_id", sqlType := .text }
      , { name := "observed_at", sqlType := .integer }
      , { name := "station_name", sqlType := .text }
      , { name := "lng", sqlType := .real }
      , { name := "lat", sqlType := .real }
      , { name := "temp_c", sqlType := .real, notNull := false }
      , { name := "wind_kmh", sqlType := .real, notNull := false }
      , { name := "wind_dir", sqlType := .integer, notNull := false }
      , { name := "gust_kmh", sqlType := .real, notNull := false }
      , { name := "visibility_km", sqlType := .real, notNull := false }
      , { name := "snow_depth_cm", sqlType := .real, notNull := false }
      , { name := "precip_1h_mm", sqlType := .real, notNull := false }
      , { name := "precip_24h_mm", sqlType := .real, notNull := false }
      ]
    pk := ["station_id", "observed_at"]
    indexes := [{ name := "idx_weather_obs_at", columns := ["observed_at"] }] }

/-- Tables owned by the singleton `WeatherOrb`. -/
def weatherTableSpecs : List TableSpec :=
  [weatherFramesSpec, weatherAlertsSpec, weatherObsSpec]

def weatherRelations : List TableRelSpec := []

end HarrhyFormal.Data.Weather
