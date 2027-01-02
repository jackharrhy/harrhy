import OrbitFormal.Types
import HarrhyFormal.Data.Machines

/-!
# Where the Plow Data Definitions (`PlowSourceOrb` × N + singleton `PlowOrb`)

- `PlowSourceOrb` (one DO per upstream AVL feed): alarm-driven poller, vehicle registry,
  hot position window, source health, and the R2 daily-archive index.
- `PlowOrb` (singleton): merged live vehicle board streamed to browsers, double opt-in
  subscribers, Nightmail campaigns, plus Orbit ReBAC tuples and audit log.
-/

namespace HarrhyFormal.Data.Plow

open OrbitFormal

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
      , { name := "health_state", sqlType := .text, enumValues := Data.Machines.plowSourceHealthMachine.states }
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
  [ { fromTable := "plow_positions", fromCol := "vehicle_id", toTable := "plow_vehicles", toCol := "vehicle_id", label := "reported", onDelete := some "cascade" } ]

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
      , { name := "subscriber_state", sqlType := .text, enumValues := Data.Machines.plowSubscriberMachine.states }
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
      , { name := "campaign_state", sqlType := .text, enumValues := Data.Machines.plowCampaignMachine.states }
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
