import OrbitFormal.Types

/-!
# Cameras Data Definitions (`CameraOrb`)

Highway (NL 511) and NTV webcam registry, the R2 frame archive, and plow sightings matched against the live board. Not tied to Where the Plow: any app can use
this Orb.
-/

namespace HarrhyFormal.Data.Cameras

open OrbitFormal

-- ── CameraOrb: highway & webcam registry, R2 frame archive, plow sightings ──

def camerasSpec : TableSpec :=
  { name := "cameras"
    tsIdent := "cameras"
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
      , { name := "camera_state", sqlType := .text, tsType := some "CameraState" }
      , { name := "consecutive_failures", sqlType := .integer, defaultVal := some "0" }
      , { name := "last_modified", sqlType := .text, notNull := false }
      , { name := "last_frame_at", sqlType := .integer, notNull := false }
      , { name := "updated_at", sqlType := .integer }
      ]
    pk := ["camera_id"] }

def cameraFramesSpec : TableSpec :=
  { name := "camera_frames"
    tsIdent := "cameraFrames"
    columns :=
      [ { name := "camera_id", sqlType := .text }
      , { name := "captured_at", sqlType := .integer }
      , { name := "r2_key", sqlType := .text }
      , { name := "byte_size", sqlType := .integer }
      , { name := "plow_count", sqlType := .integer, defaultVal := some "0" }
      , { name := "content_type", sqlType := .text, defaultVal := some "\"image/jpeg\"" }
      ]
    pk := ["camera_id", "captured_at"]
    uniqueCols := ["r2_key"]
    indexes := [{ name := "idx_camera_frames_captured", columns := ["captured_at"] }] }

def cameraDailyCoverageSpec : TableSpec :=
  { name := "camera_daily_coverage"
    tsIdent := "cameraDailyCoverage"
    columns :=
      [ { name := "camera_id", sqlType := .text }
      , { name := "day_local", sqlType := .text }
      , { name := "frame_count", sqlType := .integer, defaultVal := some "0" }
      , { name := "plow_frame_count", sqlType := .integer, defaultVal := some "0" }
      , { name := "first_at", sqlType := .integer }
      , { name := "last_at", sqlType := .integer }
      ]
    pk := ["camera_id", "day_local"]
    indexes := [{ name := "idx_camera_daily_coverage_day", columns := ["day_local"] }] }

def cameraSightingsSpec : TableSpec :=
  { name := "camera_sightings"
    tsIdent := "cameraSightings"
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
    indexes := [{ name := "idx_camera_sightings_captured", columns := ["captured_at"] }] }

/-- Tables owned by the singleton `CameraOrb`. -/
def cameraTableSpecs : List TableSpec :=
  [camerasSpec, cameraFramesSpec, cameraDailyCoverageSpec, cameraSightingsSpec]

def cameraRelations : List TableRelSpec :=
  [ { fromTable := "camera_frames", fromCol := "camera_id", toTable := "cameras", toCol := "camera_id", label := "captured" }
  , { fromTable := "camera_daily_coverage", fromCol := "camera_id", toTable := "cameras", toCol := "camera_id", label := "coverage" }
  , { fromTable := "camera_sightings", fromCol := "camera_id", toTable := "cameras", toCol := "camera_id", label := "spotted" }
  ]

end HarrhyFormal.Data.Cameras
