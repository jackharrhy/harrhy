import OrbitFormal.Types

/-!
# Ferries Data Definitions (`FerriesOrb`)

511 NL provincial ferry terminal statuses polled into SQLite with
status-change / appearance-span deduplication.
-/

namespace HarrhyFormal.Data.Ferries

open OrbitFormal

def ferryStatusesSpec : TableSpec :=
  { name := "ferry_statuses"
    tsIdent := "ferryStatuses"
    columns :=
      [ { name := "terminal_id", sqlType := .text }
      , { name := "first_seen_at", sqlType := .integer }
      , { name := "last_seen_at", sqlType := .integer }
      , { name := "gone_at", sqlType := .integer, notNull := false }
      , { name := "content_hash", sqlType := .text }
      , { name := "port", sqlType := .text }
      , { name := "service", sqlType := .text }
      , { name := "status", sqlType := .text }
      , { name := "level", sqlType := .text }
      , { name := "details", sqlType := .text, notNull := false }
      , { name := "updated_at", sqlType := .integer, notNull := false }
      , { name := "schedule_url", sqlType := .text, notNull := false }
      , { name := "lng", sqlType := .real }
      , { name := "lat", sqlType := .real }
      ]
    pk := ["terminal_id", "first_seen_at"]
    indexes :=
      [ { name := "idx_ferry_statuses_gone", columns := ["gone_at"] }
      , { name := "idx_ferry_statuses_seen", columns := ["last_seen_at"] } ] }

/-- Tables owned by the singleton `FerriesOrb`. -/
def ferriesTableSpecs : List TableSpec :=
  [ferryStatusesSpec]

def ferriesRelations : List TableRelSpec := []

end HarrhyFormal.Data.Ferries
