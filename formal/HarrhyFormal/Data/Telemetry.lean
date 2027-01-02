import OrbitFormal.Types
import HarrhyFormal.Data.Machines

/-!
# `TelemetryOrb` Data Definitions (7 Tables + Typed Intra-Orb Relationships)
-/

namespace HarrhyFormal.Data.Telemetry

open OrbitFormal

def telemetryEventsSpec : TableSpec :=
  { name := "telemetry_events"
    tsIdent := "telemetryEvents"
    columns :=
      [ { name := "id", sqlType := .text }
      , { name := "ts", sqlType := .integer }
      , { name := "start_ms", sqlType := .integer, defaultVal := some "0" }
      , { name := "received_at", sqlType := .integer }
      , { name := "severity", sqlType := .text }
      , { name := "service", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "environment", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "event_kind", sqlType := .text, defaultVal := some "\"event\"" }
      , { name := "operation", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "outcome", sqlType := .text, defaultVal := some "\"ok\"" }
      , { name := "trace_id", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "span_id", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "parent_span_id", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "peer_service", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "span_kind", sqlType := .text, defaultVal := some "\"server\"" }
      , { name := "request_id", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "duration_ms", sqlType := .real, notNull := false }
      , { name := "site_id", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "actor_did", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "http_method", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "http_route", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "http_status", sqlType := .integer, notNull := false }
      , { name := "error_type", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "error_message", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "geo_country", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "geo_city", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "geo_colo", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "geo_lat", sqlType := .real, notNull := false }
      , { name := "geo_lng", sqlType := .real, notNull := false }
      , { name := "referer_host", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "ua_browser", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "ua_os", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "ua_device", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "is_bot", sqlType := .integer, defaultVal := some "0" }
      , { name := "visitor_hash", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "viewport_bucket", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "lcp_ms", sqlType := .real, notNull := false }
      , { name := "inp_ms", sqlType := .real, notNull := false }
      , { name := "cls", sqlType := .real, notNull := false }
      , { name := "archived", sqlType := .integer, defaultVal := some "0" }
      , { name := "raw_json", sqlType := .text }
      ]
    pk := ["id"]
    indexes :=
      [ { name := "idx_telemetry_ts", columns := ["ts", "received_at"] }
      , { name := "idx_telemetry_ts_outcome", columns := ["ts", "outcome"] }
      , { name := "idx_telemetry_site_ts", columns := ["site_id", "ts"] }
      , { name := "idx_telemetry_outcome_ts", columns := ["outcome", "ts"] }
      , { name := "idx_telemetry_kind_ts", columns := ["event_kind", "ts"] }
      , { name := "idx_telemetry_bot_ts", columns := ["is_bot", "ts"] }
      , { name := "idx_telemetry_status_ts", columns := ["http_status", "ts"] }
      , { name := "idx_telemetry_trace", columns := ["trace_id", "ts"] }
      , { name := "idx_telemetry_service_outcome", columns := ["service", "outcome", "ts"] }
      , { name := "idx_telemetry_error_group", columns := ["outcome", "service", "operation", "error_type", "ts"] }
      ] }

def telemetryArchivesSpec : TableSpec :=
  { name := "telemetry_archives"
    tsIdent := "telemetryArchives"
    columns :=
      [ { name := "key", sqlType := .text }
      , { name := "event_count", sqlType := .integer }
      , { name := "byte_size", sqlType := .integer }
      , { name := "created_at", sqlType := .integer }
      ]
    pk := ["key"]
    indexes := [{ name := "idx_telemetry_archives_created", columns := ["created_at"] }] }

def telemetryMetaSpec : TableSpec :=
  { name := "telemetry_meta"
    tsIdent := "telemetryMeta"
    columns :=
      [ { name := "key", sqlType := .text }
      , { name := "value", sqlType := .text }
      ]
    pk := ["key"] }

def sourcePoliciesSpec : TableSpec :=
  { name := "source_policies"
    tsIdent := "sourcePolicies"
    columns :=
      [ { name := "service", sqlType := .text }
      , { name := "gear", sqlType := .text, defaultVal := some "\"sneeze\"", enumValues := Data.Machines.telemetryGearMachine.states }
      , { name := "sample_asset_rate", sqlType := .real, defaultVal := some "0.05" }
      , { name := "slow_ms", sqlType := .integer, defaultVal := some "250" }
      , { name := "auto_brake", sqlType := .integer, defaultVal := some "1" }
      , { name := "version", sqlType := .integer, defaultVal := some "1" }
      , { name := "updated_at", sqlType := .integer, defaultVal := some "0" }
      ]
    pk := ["service"] }

/-- One reading from a host's stats agent (memory, load, disk, units, peers,
    Caddy traffic), kept as JSON. Pruned to a week. -/
def hostSamplesSpec : TableSpec :=
  { name := "host_samples"
    tsIdent := "hostSamples"
    columns :=
      [ { name := "host", sqlType := .text }
      , { name := "ts", sqlType := .integer }
      , { name := "sample_json", sqlType := .text }
      ]
    pk := ["host", "ts"] }

/-- Where an IP address is, from the local DB-IP Lite database; a miss is kept
    too (null coords) so it isn't looked up again. Pruned with the hot events,
    since an IP identifies a caller. -/
def ipGeoSpec : TableSpec :=
  { name := "ip_geo"
    tsIdent := "ipGeo"
    columns :=
      [ { name := "ip", sqlType := .text }
      , { name := "country", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "city", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "lat", sqlType := .real, notNull := false }
      , { name := "lng", sqlType := .real, notNull := false }
      , { name := "looked_up_at", sqlType := .integer }
      ]
    pk := ["ip"] }

def analyticsHourlySpec : TableSpec :=
  { name := "analytics_hourly"
    tsIdent := "analyticsHourly"
    columns :=
      [ { name := "bucket_key", sqlType := .text }
      , { name := "hour_ts", sqlType := .integer }
      , { name := "site_id", sqlType := .text }
      , { name := "path", sqlType := .text }
      , { name := "country", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "referer_host", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "browser", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "os", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "device", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "viewport_bucket", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "views", sqlType := .integer, defaultVal := some "0" }
      , { name := "errors", sqlType := .integer, defaultVal := some "0" }
      , { name := "duration_sum_ms", sqlType := .real, defaultVal := some "0" }
      , { name := "lcp_sum_ms", sqlType := .real, defaultVal := some "0" }
      , { name := "lcp_count", sqlType := .integer, defaultVal := some "0" }
      , { name := "inp_sum_ms", sqlType := .real, defaultVal := some "0" }
      , { name := "inp_count", sqlType := .integer, defaultVal := some "0" }
      , { name := "cls_sum", sqlType := .real, defaultVal := some "0" }
      , { name := "cls_count", sqlType := .integer, defaultVal := some "0" }
      ]
    pk := ["bucket_key"]
    indexes := [{ name := "idx_analytics_hourly_site_hour", columns := ["site_id", "hour_ts"] }] }

def analyticsDailyVisitorsSpec : TableSpec :=
  { name := "analytics_daily_visitors"
    tsIdent := "analyticsDailyVisitors"
    columns :=
      [ { name := "day_utc", sqlType := .text }
      , { name := "site_id", sqlType := .text }
      , { name := "visitor_hash", sqlType := .text }
      ]
    pk := ["day_utc", "site_id", "visitor_hash"] }

def analyticsDailyTotalsSpec : TableSpec :=
  { name := "analytics_daily_totals"
    tsIdent := "analyticsDailyTotals"
    columns :=
      [ { name := "day_utc", sqlType := .text }
      , { name := "site_id", sqlType := .text }
      , { name := "views", sqlType := .integer, defaultVal := some "0" }
      , { name := "unique_visitors", sqlType := .integer, defaultVal := some "0" }
      ]
    pk := ["day_utc", "site_id"] }

def errorIssuesSpec : TableSpec :=
  { name := "error_issues"
    tsIdent := "errorIssues"
    columns :=
      [ { name := "fingerprint", sqlType := .text }
      , { name := "status", sqlType := .text, defaultVal := some "\"open\"", enumValues := Data.Machines.errorIssueMachine.states }
      , { name := "service", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "event_kind", sqlType := .text, defaultVal := some "\"event\"" }
      , { name := "operation", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "error_type", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "normalized_message", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "sample_message", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "sample_traces_json", sqlType := .text, defaultVal := some "\"[]\"" }
      , { name := "occurrence_count", sqlType := .integer, defaultVal := some "1" }
      , { name := "regression_count", sqlType := .integer, defaultVal := some "0" }
      , { name := "first_seen_at", sqlType := .integer }
      , { name := "last_seen_at", sqlType := .integer }
      , { name := "resolved_at", sqlType := .integer, notNull := false }
      , { name := "resolved_commit", sqlType := .text, notNull := false }
      , { name := "updated_at", sqlType := .integer }
      ]
    pk := ["fingerprint"]
    indexes :=
      [ { name := "idx_error_issues_status_seen", columns := ["status", "last_seen_at"] }
      , { name := "idx_error_issues_service_status", columns := ["service", "status", "last_seen_at"] }
      ] }

def errorIssueNotesSpec : TableSpec :=
  { name := "error_issue_notes"
    tsIdent := "errorIssueNotes"
    columns :=
      [ { name := "id", sqlType := .text }
      , { name := "fingerprint", sqlType := .text }
      , { name := "kind", sqlType := .text, defaultVal := some "\"note\"" }
      , { name := "body", sqlType := .text }
      , { name := "commit_sha", sqlType := .text, notNull := false }
      , { name := "author_did", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "created_at", sqlType := .integer }
      ]
    pk := ["id"]
    indexes :=
      [ { name := "idx_error_issue_notes_fp", columns := ["fingerprint", "created_at"] } ] }

def tableSpecs : List TableSpec :=
  [ telemetryEventsSpec
  , telemetryArchivesSpec
  , telemetryMetaSpec
  , sourcePoliciesSpec
  , hostSamplesSpec
  , ipGeoSpec
  , analyticsHourlySpec
  , analyticsDailyVisitorsSpec
  , analyticsDailyTotalsSpec
  , errorIssuesSpec
  , errorIssueNotesSpec
  ]

/-- Typed intra-Orb relationships (type-checked & column-checked in `Proofs/NormalForm.lean`
    and rendered directly into `TOPOLOGY.md`). -/
def relations : List TableRelSpec :=
  [ { fromTable := "telemetry_events", fromCol := "service"
      toTable := "source_policies", toCol := "service"
      label := "governed_by_policy", cardinality := .oneToMany, enforcedFk := false }
  , { fromTable := "telemetry_events", fromCol := "site_id"
      toTable := "analytics_hourly", toCol := "site_id"
      label := "rolls_up_hourly", cardinality := .manyToMany, enforcedFk := false }
  , { fromTable := "telemetry_events", fromCol := "visitor_hash"
      toTable := "analytics_daily_visitors", toCol := "visitor_hash"
      label := "dedupes_daily_visitor", cardinality := .manyToMany, enforcedFk := false }
  , { fromTable := "analytics_daily_visitors", fromCol := "site_id"
      toTable := "analytics_daily_totals", toCol := "site_id"
      label := "increments_daily_uniques", cardinality := .manyToMany, enforcedFk := false }
  , { fromTable := "error_issue_notes", fromCol := "fingerprint"
      toTable := "error_issues", toCol := "fingerprint"
      label := "annotates_issue", cardinality := .oneToMany, enforcedFk := true, onDelete := some "cascade" }
  ]

end HarrhyFormal.Data.Telemetry
