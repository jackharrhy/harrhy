import HarrhyFormal.Data.Types

/-!
# Where the Plow Data Definitions (`PlowSourceOrb` × N + singleton `PlowOrb`)

- `PlowSourceOrb` (one DO per upstream AVL feed): alarm-driven poller, vehicle registry,
  hot position window, source health, and the R2 daily-archive index.
- `PlowOrb` (singleton): merged live vehicle board streamed to browsers, double opt-in
  subscribers, Nightmail campaigns, plus Orbit ReBAC tuples and audit log.
-/

namespace HarrhyFormal.Data.Plow

def vehiclesSpec : TableSpec :=
  { name := "plow_vehicles"
    tsIdent := "plowVehicles"
    columns :=
      [ { name := "vehicle_id", sqlType := .text }
      , { name := "description", sqlType := .text }
      , { name := "vehicle_type", sqlType := .text }
      , { name := "first_seen_at", sqlType := .integer }
      , { name := "last_seen_at", sqlType := .integer }
      ]
    pk := ["vehicle_id"] }

def positionsSpec : TableSpec :=
  { name := "plow_positions"
    tsIdent := "plowPositions"
    columns :=
      [ { name := "vehicle_id", sqlType := .text }
      , { name := "observed_at", sqlType := .integer }
      , { name := "lng", sqlType := .real }
      , { name := "lat", sqlType := .real }
      , { name := "bearing", sqlType := .integer, notNull := false }
      , { name := "speed", sqlType := .real, notNull := false }
      ]
    pk := ["vehicle_id", "observed_at"]
    indexes :=
      [ { name := "idx_plow_positions_observed", columns := ["observed_at"] }
      , { name := "idx_plow_positions_lat_lng", columns := ["lat", "lng"] }
      ] }

def sourceStateSpec : TableSpec :=
  { name := "plow_source_state"
    tsIdent := "plowSourceState"
    columns :=
      [ { name := "source_id", sqlType := .text }
      , { name := "health_state", sqlType := .text, tsType := some "PlowSourceHealthState" }
      , { name := "consecutive_failures", sqlType := .integer, defaultVal := some "0" }
      , { name := "last_polled_at", sqlType := .integer, notNull := false }
      , { name := "last_success_at", sqlType := .integer, notNull := false }
      , { name := "last_vehicle_count", sqlType := .integer, defaultVal := some "0" }
      , { name := "last_error", sqlType := .text, notNull := false }
      ]
    pk := ["source_id"] }

def archivesSpec : TableSpec :=
  { name := "plow_archives"
    tsIdent := "plowArchives"
    columns :=
      [ { name := "archive_day", sqlType := .text }
      , { name := "r2_key", sqlType := .text }
      , { name := "position_count", sqlType := .integer }
      , { name := "archived_at", sqlType := .integer }
      ]
    pk := ["archive_day"]
    uniqueCols := ["r2_key"] }

/-- Tables owned by every `PlowSourceOrb` instance. -/
def sourceTableSpecs : List TableSpec :=
  [vehiclesSpec, positionsSpec, sourceStateSpec, archivesSpec]

def sourceRelations : List TableRelSpec :=
  [ { fromTable := "plow_positions", fromCol := "vehicle_id", toTable := "plow_vehicles", toCol := "vehicle_id", label := "reported" } ]

def liveVehiclesSpec : TableSpec :=
  { name := "plow_live_vehicles"
    tsIdent := "plowLiveVehicles"
    columns :=
      [ { name := "source_id", sqlType := .text }
      , { name := "vehicle_id", sqlType := .text }
      , { name := "description", sqlType := .text }
      , { name := "vehicle_type", sqlType := .text }
      , { name := "lng", sqlType := .real }
      , { name := "lat", sqlType := .real }
      , { name := "bearing", sqlType := .integer, notNull := false }
      , { name := "speed", sqlType := .real, notNull := false }
      , { name := "observed_at", sqlType := .integer }
      , { name := "received_at", sqlType := .integer }
      ]
    pk := ["source_id", "vehicle_id"] }

def subscribersSpec : TableSpec :=
  { name := "plow_subscribers"
    tsIdent := "plowSubscribers"
    columns :=
      [ { name := "subscriber_id", sqlType := .text }
      , { name := "email", sqlType := .text }
      , { name := "display_name", sqlType := .text, notNull := false }
      , { name := "subscriber_state", sqlType := .text, tsType := some "PlowSubscriberState" }
      , { name := "wants_plow_alerts", sqlType := .integer, defaultVal := some "1" }
      , { name := "wants_projects", sqlType := .integer, defaultVal := some "0" }
      , { name := "wants_siliconharbour", sqlType := .integer, defaultVal := some "0" }
      , { name := "note", sqlType := .text, notNull := false }
      , { name := "signup_source", sqlType := .text }
      , { name := "confirm_token_hash", sqlType := .text, notNull := false }
      , { name := "unsubscribe_token_hash", sqlType := .text }
      , { name := "consent_evidence", sqlType := .text, notNull := false }
      , { name := "nightmail_contact_id", sqlType := .text, notNull := false }
      , { name := "created_at", sqlType := .integer }
      , { name := "confirmed_at", sqlType := .integer, notNull := false }
      , { name := "unsubscribed_at", sqlType := .integer, notNull := false }
      ]
    pk := ["subscriber_id"]
    uniqueCols := ["email"]
    indexes :=
      [ { name := "idx_plow_subscribers_confirm", columns := ["confirm_token_hash"] }
      , { name := "idx_plow_subscribers_unsubscribe", columns := ["unsubscribe_token_hash"] }
      ] }

def campaignsSpec : TableSpec :=
  { name := "plow_campaigns"
    tsIdent := "plowCampaigns"
    columns :=
      [ { name := "campaign_id", sqlType := .text }
      , { name := "campaign_subject", sqlType := .text }
      , { name := "campaign_body", sqlType := .text }
      , { name := "campaign_state", sqlType := .text, tsType := some "PlowCampaignState" }
      , { name := "nightmail_campaign_id", sqlType := .text, notNull := false }
      , { name := "recipient_count", sqlType := .integer, notNull := false }
      , { name := "last_error", sqlType := .text, notNull := false }
      , { name := "created_at", sqlType := .integer }
      , { name := "sent_at", sqlType := .integer, notNull := false }
      ]
    pk := ["campaign_id"] }

/-- Domain tables owned by the singleton `PlowOrb` (Orbit ReBAC tables are added by ownership). -/
def tableSpecs : List TableSpec :=
  [liveVehiclesSpec, subscribersSpec, campaignsSpec]

def relations : List TableRelSpec := []

-- ── PlowCameraOrb: highway & webcam registry, R2 frame archive, plow sightings ──

def camerasSpec : TableSpec :=
  { name := "plow_cameras"
    tsIdent := "plowCameras"
    columns :=
      [ { name := "camera_id", sqlType := .text }
      , { name := "provider", sqlType := .text }
      , { name := "camera_name", sqlType := .text }
      , { name := "roadway", sqlType := .text, notNull := false }
      , { name := "view_note", sqlType := .text, notNull := false }
      , { name := "lng", sqlType := .real }
      , { name := "lat", sqlType := .real }
      , { name := "image_url", sqlType := .text, notNull := false }
      , { name := "feed_url", sqlType := .text, notNull := false }
      , { name := "archive_enabled", sqlType := .integer, defaultVal := some "1" }
      , { name := "camera_state", sqlType := .text, tsType := some "PlowCameraState" }
      , { name := "consecutive_failures", sqlType := .integer, defaultVal := some "0" }
      , { name := "last_modified", sqlType := .text, notNull := false }
      , { name := "last_frame_at", sqlType := .integer, notNull := false }
      , { name := "updated_at", sqlType := .integer }
      ]
    pk := ["camera_id"] }

def cameraFramesSpec : TableSpec :=
  { name := "plow_camera_frames"
    tsIdent := "plowCameraFrames"
    columns :=
      [ { name := "camera_id", sqlType := .text }
      , { name := "captured_at", sqlType := .integer }
      , { name := "r2_key", sqlType := .text }
      , { name := "byte_size", sqlType := .integer }
      , { name := "plow_count", sqlType := .integer, defaultVal := some "0" }
      ]
    pk := ["camera_id", "captured_at"]
    uniqueCols := ["r2_key"]
    indexes := [{ name := "idx_plow_camera_frames_captured", columns := ["captured_at"] }] }

def cameraSightingsSpec : TableSpec :=
  { name := "plow_camera_sightings"
    tsIdent := "plowCameraSightings"
    columns :=
      [ { name := "camera_id", sqlType := .text }
      , { name := "captured_at", sqlType := .integer }
      , { name := "source_id", sqlType := .text }
      , { name := "vehicle_id", sqlType := .text }
      , { name := "description", sqlType := .text }
      , { name := "vehicle_type", sqlType := .text }
      , { name := "distance_m", sqlType := .integer }
      ]
    pk := ["camera_id", "captured_at", "source_id", "vehicle_id"]
    indexes := [{ name := "idx_plow_camera_sightings_captured", columns := ["captured_at"] }] }

/-- Tables owned by the singleton `PlowCameraOrb`. -/
def cameraTableSpecs : List TableSpec :=
  [camerasSpec, cameraFramesSpec, cameraSightingsSpec]

def cameraRelations : List TableRelSpec :=
  [ { fromTable := "plow_camera_frames", fromCol := "camera_id", toTable := "plow_cameras", toCol := "camera_id", label := "captured" }
  , { fromTable := "plow_camera_sightings", fromCol := "camera_id", toTable := "plow_cameras", toCol := "camera_id", label := "spotted" }
  ]

-- ── PlowWeatherOrb: ECCC radar frames (R2), weather warnings, station observations ──

def weatherFramesSpec : TableSpec :=
  { name := "plow_weather_frames"
    tsIdent := "plowWeatherFrames"
    columns :=
      [ { name := "kind", sqlType := .text }
      , { name := "frame_at", sqlType := .integer }
      , { name := "r2_key", sqlType := .text }
      , { name := "byte_size", sqlType := .integer }
      ]
    pk := ["kind", "frame_at"]
    uniqueCols := ["r2_key"]
    indexes := [{ name := "idx_plow_weather_frames_at", columns := ["frame_at"] }] }

def weatherAlertsSpec : TableSpec :=
  { name := "plow_weather_alerts"
    tsIdent := "plowWeatherAlerts"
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
    indexes := [{ name := "idx_plow_weather_alerts_seen", columns := ["last_seen_at"] }] }

def weatherObsSpec : TableSpec :=
  { name := "plow_weather_obs"
    tsIdent := "plowWeatherObs"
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
    indexes := [{ name := "idx_plow_weather_obs_at", columns := ["observed_at"] }] }

/-- Tables owned by the singleton `PlowWeatherOrb`. -/
def weatherTableSpecs : List TableSpec :=
  [weatherFramesSpec, weatherAlertsSpec, weatherObsSpec]

def weatherRelations : List TableRelSpec := []

-- ── PlowStreetsOrb: St. John's street segments, plow passes, snow-removal notices ──

def streetSegmentsSpec : TableSpec :=
  { name := "plow_street_segments"
    tsIdent := "plowStreetSegments"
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
  { name := "plow_street_passes"
    tsIdent := "plowStreetPasses"
    columns :=
      [ { name := "segment_id", sqlType := .integer }
      , { name := "plowed_at", sqlType := .integer }
      , { name := "vehicle_id", sqlType := .text }
      ]
    pk := ["segment_id", "plowed_at"]
    indexes := [{ name := "idx_plow_street_passes_at", columns := ["plowed_at"] }] }

def snowRemovalNoticesSpec : TableSpec :=
  { name := "plow_snow_removal_notices"
    tsIdent := "plowSnowRemovalNotices"
    columns :=
      [ { name := "notice_id", sqlType := .integer }
      , { name := "starts_at", sqlType := .integer }
      , { name := "ends_at", sqlType := .integer }
      , { name := "posted_at", sqlType := .integer }
      ]
    pk := ["notice_id"]
    indexes := [{ name := "idx_plow_snow_removal_notices_ends", columns := ["ends_at"] }] }

def snowRemovalStreetsSpec : TableSpec :=
  { name := "plow_snow_removal_streets"
    tsIdent := "plowSnowRemovalStreets"
    columns :=
      [ { name := "notice_id", sqlType := .integer }
      , { name := "seq", sqlType := .integer }
      , { name := "street_name", sqlType := .text }
      , { name := "from_street", sqlType := .text, notNull := false }
      , { name := "to_street", sqlType := .text, notNull := false }
      , { name := "geometry", sqlType := .text }
      ]
    pk := ["notice_id", "seq"] }

/-- Tables owned by the singleton `PlowStreetsOrb`. -/
def streetsTableSpecs : List TableSpec :=
  [streetSegmentsSpec, streetPassesSpec, snowRemovalNoticesSpec, snowRemovalStreetsSpec]

def streetsRelations : List TableRelSpec :=
  [ { fromTable := "plow_street_passes", fromCol := "segment_id", toTable := "plow_street_segments", toCol := "segment_id", label := "plowed" }
  , { fromTable := "plow_snow_removal_streets", fromCol := "notice_id", toTable := "plow_snow_removal_notices", toCol := "notice_id", label := "lists" }
  ]

-- ── PlowPowerOrb: Newfoundland Power outages, affected areas, and their history ──

def powerOutagesSpec : TableSpec :=
  { name := "plow_power_outages"
    tsIdent := "plowPowerOutages"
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
      [ { name := "idx_plow_power_outages_started", columns := ["started_at"] }
      , { name := "idx_plow_power_outages_ended", columns := ["ended_at"] } ] }

def powerAreasSpec : TableSpec :=
  { name := "plow_power_areas"
    tsIdent := "plowPowerAreas"
    columns :=
      [ { name := "area_key", sqlType := .text }
      , { name := "object_id", sqlType := .integer, notNull := false }
      , { name := "geometry", sqlType := .text }
      , { name := "synced_at", sqlType := .integer }
      ]
    pk := ["area_key"]
    indexes := [{ name := "idx_plow_power_areas_object", columns := ["object_id"] }] }

def powerAreaOutagesSpec : TableSpec :=
  { name := "plow_power_area_outages"
    tsIdent := "plowPowerAreaOutages"
    columns :=
      [ { name := "area_key", sqlType := .text }
      , { name := "started_at", sqlType := .integer }
      , { name := "last_seen_at", sqlType := .integer }
      , { name := "ended_at", sqlType := .integer, notNull := false }
      ]
    pk := ["area_key", "started_at"]
    indexes :=
      [ { name := "idx_plow_power_area_outages_started", columns := ["started_at"] }
      , { name := "idx_plow_power_area_outages_ended", columns := ["ended_at"] } ] }

def powerPollsSpec : TableSpec :=
  { name := "plow_power_polls"
    tsIdent := "plowPowerPolls"
    columns :=
      [ { name := "polled_at", sqlType := .integer }
      , { name := "outage_count", sqlType := .integer }
      , { name := "customers_out", sqlType := .integer }
      , { name := "areas_out", sqlType := .integer }
      ]
    pk := ["polled_at"] }

/-- Tables owned by the singleton `PlowPowerOrb`. -/
def powerTableSpecs : List TableSpec :=
  [powerOutagesSpec, powerAreasSpec, powerAreaOutagesSpec, powerPollsSpec]

def powerRelations : List TableRelSpec :=
  [ { fromTable := "plow_power_area_outages", fromCol := "area_key", toTable := "plow_power_areas", toCol := "area_key", label := "was out" } ]

def schoolClosuresSpec : TableSpec :=
  { name := "plow_school_closures"
    tsIdent := "plowSchoolClosures"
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
      [ { name := "idx_plow_school_closures_started", columns := ["started_at"] }
      , { name := "idx_plow_school_closures_ended", columns := ["ended_at"] } ] }

def townNoticesSpec : TableSpec :=
  { name := "plow_town_notices"
    tsIdent := "plowTownNotices"
    columns :=
      [ { name := "url", sqlType := .text }
      , { name := "source", sqlType := .text }
      , { name := "title", sqlType := .text }
      , { name := "published_at", sqlType := .integer }
      , { name := "storm", sqlType := .integer }
      , { name := "first_seen_at", sqlType := .integer }
      ]
    pk := ["url"]
    indexes := [{ name := "idx_plow_town_notices_published", columns := ["published_at"] }] }

/-- Tables owned by the singleton `PlowClosuresOrb`. -/
def closuresTableSpecs : List TableSpec :=
  [schoolClosuresSpec, townNoticesSpec]

def closuresRelations : List TableRelSpec := []

def busRoutesSpec : TableSpec :=
  { name := "plow_bus_routes"
    tsIdent := "plowBusRoutes"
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
  { name := "plow_bus_positions"
    tsIdent := "plowBusPositions"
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
    indexes := [{ name := "idx_plow_bus_positions_observed", columns := ["observed_at"] }] }

def busPollsSpec : TableSpec :=
  { name := "plow_bus_polls"
    tsIdent := "plowBusPolls"
    columns :=
      [ { name := "polled_at", sqlType := .integer }
      , { name := "buses", sqlType := .integer }
      , { name := "late", sqlType := .integer }
      , { name := "early", sqlType := .integer }
      , { name := "mins_late_total", sqlType := .integer }
      ]
    pk := ["polled_at"] }

def busArchivesSpec : TableSpec :=
  { name := "plow_bus_archives"
    tsIdent := "plowBusArchives"
    columns :=
      [ { name := "archive_day", sqlType := .text }
      , { name := "r2_key", sqlType := .text }
      , { name := "position_count", sqlType := .integer }
      , { name := "archived_at", sqlType := .integer }
      ]
    pk := ["archive_day"]
    uniqueCols := ["r2_key"] }

/-- Tables owned by the singleton `PlowTransitOrb`. -/
def transitTableSpecs : List TableSpec :=
  [busRoutesSpec, busPositionsSpec, busPollsSpec, busArchivesSpec]

def transitRelations : List TableRelSpec := []

/-- Canonical Where the Plow ReBAC model (single owner by default; delegable mail duties). -/
def plowModel : ModelSpec :=
  [ { objType := "system", rel := "superadmin", rewrite := .direct }
  , { objType := "system", rel := "manage_subscribers"
      rewrite := .union [.direct, .computed "superadmin"] }
  , { objType := "system", rel := "send_campaigns"
      rewrite := .union [.direct, .computed "superadmin"] }
  , { objType := "system", rel := "ingest_live", rewrite := .direct }
  ]

end HarrhyFormal.Data.Plow
