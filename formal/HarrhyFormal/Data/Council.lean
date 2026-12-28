import OrbitFormal.Types

/-!
# Council Data Definitions (`CouncilOrb`)

St. John's City Council public meetings and agenda metadata polled from eSCRIBE
and retained permanently in SQLite.
-/

namespace HarrhyFormal.Data.Council

open OrbitFormal

def councilMeetingsSpec : TableSpec :=
  { name := "council_meetings"
    tsIdent := "councilMeetings"
    columns :=
      [ { name := "meeting_id", sqlType := .text }
      , { name := "first_seen_at", sqlType := .integer }
      , { name := "last_seen_at", sqlType := .integer }
      , { name := "gone_at", sqlType := .integer, notNull := false }
      , { name := "content_hash", sqlType := .text }
      , { name := "title", sqlType := .text }
      , { name := "meeting_type", sqlType := .text }
      , { name := "start_at", sqlType := .text }
      , { name := "end_at", sqlType := .text, notNull := false }
      , { name := "location", sqlType := .text, notNull := false }
      , { name := "has_agenda", sqlType := .integer }
      , { name := "url", sqlType := .text }
      , { name := "lat", sqlType := .real }
      , { name := "lon", sqlType := .real }
      ]
    pk := ["meeting_id", "first_seen_at"]
    indexes :=
      [ { name := "idx_council_meetings_start", columns := ["start_at"] }
      , { name := "idx_council_meetings_gone", columns := ["gone_at", "start_at"] } ] }

/-- Tables owned by the singleton `CouncilOrb`. -/
def councilTableSpecs : List TableSpec :=
  [councilMeetingsSpec]

def councilRelations : List TableRelSpec := []

end HarrhyFormal.Data.Council
