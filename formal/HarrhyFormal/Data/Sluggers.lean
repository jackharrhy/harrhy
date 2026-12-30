import OrbitFormal.Types

/-!
# Sluggers League Data Definitions (`SluggersOrb`)

Per-league multi-tenant SQLite schema for `sluggers.harrhy.xyz` (`SluggersOrbObject`,
keyed by `league:<leagueSlug>`). Stores the league's character stat & chemistry
catalogs (supporting custom Mii characters and custom stat tuning per league),
seasons, conferences, teams, lineups, match days, frozen match batting orders &
box-score statistics, trades, and league event history.
-/

namespace HarrhyFormal.Data.Sluggers

open OrbitFormal

def sluggersLeagueMetaSpec : TableSpec :=
  { name := "sluggers_league_meta"
    tsIdent := "sluggersLeagueMeta"
    columns :=
      [ { name := "slug", sqlType := .text }
      , { name := "name", sqlType := .text }
      , { name := "visibility", sqlType := .text }
      , { name := "emoji", sqlType := .text, notNull := false }
      , { name := "theme", sqlType := .text, notNull := false }
      , { name := "imported_at", sqlType := .integer, notNull := false }
      , { name := "updated_at", sqlType := .integer }
      ]
    pk := ["slug"]
    indexes := [] }

def sluggersUsersSpec : TableSpec :=
  { name := "sluggers_users"
    tsIdent := "sluggersUsers"
    columns :=
      [ { name := "id", sqlType := .integer }
      , { name := "name", sqlType := .text }
      , { name := "role", sqlType := .text }
      , { name := "did", sqlType := .text, notNull := false }
      ]
    pk := ["id"]
    indexes := [] }

def sluggersSeasonsSpec : TableSpec :=
  { name := "sluggers_seasons"
    tsIdent := "sluggersSeasons"
    columns :=
      [ { name := "id", sqlType := .integer }
      , { name := "state", sqlType := .text }
      , { name := "started_at", sqlType := .text, notNull := false }
      , { name := "ended_at", sqlType := .text, notNull := false }
      , { name := "current_drafting_user_id", sqlType := .integer, notNull := false }
      , { name := "draft_timer_started_at", sqlType := .text, notNull := false }
      , { name := "draft_timer_paused_at", sqlType := .text, notNull := false }
      , { name := "draft_timer_duration", sqlType := .integer }
      ]
    pk := ["id"]
    indexes := [] }

def sluggersUsersSeasonsSpec : TableSpec :=
  { name := "sluggers_users_seasons"
    tsIdent := "sluggersUsersSeasons"
    columns :=
      [ { name := "user_id", sqlType := .integer }
      , { name := "season_id", sqlType := .integer }
      , { name := "drafting_turn", sqlType := .integer }
      ]
    pk := ["user_id", "season_id"]
    indexes := [] }

def sluggersConferencesSpec : TableSpec :=
  { name := "sluggers_conferences"
    tsIdent := "sluggersConferences"
    columns :=
      [ { name := "id", sqlType := .integer }
      , { name := "name", sqlType := .text }
      , { name := "color", sqlType := .text, notNull := false }
      , { name := "season_id", sqlType := .integer }
      ]
    pk := ["id"]
    indexes := [] }

def sluggersTeamsSpec : TableSpec :=
  { name := "sluggers_teams"
    tsIdent := "sluggersTeams"
    columns :=
      [ { name := "id", sqlType := .integer }
      , { name := "name", sqlType := .text }
      , { name := "color", sqlType := .text, notNull := false }
      , { name := "user_id", sqlType := .integer }
      , { name := "abbreviation", sqlType := .text }
      , { name := "captain_id", sqlType := .integer, notNull := false }
      , { name := "conference_id", sqlType := .integer, notNull := false }
      , { name := "looking_for", sqlType := .text, notNull := false }
      , { name := "willing_to_trade", sqlType := .text, notNull := false }
      ]
    pk := ["id"]
    indexes := [] }

def sluggersStatsSpec : TableSpec :=
  { name := "sluggers_stats"
    tsIdent := "sluggersStats"
    columns :=
      [ { name := "character", sqlType := .text }
      , { name := "character_class", sqlType := .text }
      , { name := "captain", sqlType := .integer }
      , { name := "throwing_arm", sqlType := .text }
      , { name := "batting_stance", sqlType := .text }
      , { name := "ability", sqlType := .text }
      , { name := "weight", sqlType := .integer }
      , { name := "hitting_trajectory", sqlType := .text }
      , { name := "slap_hit_contact_size", sqlType := .integer }
      , { name := "charge_hit_contact_size", sqlType := .integer }
      , { name := "slap_hit_power", sqlType := .integer }
      , { name := "charge_hit_power", sqlType := .integer }
      , { name := "bunting", sqlType := .integer }
      , { name := "speed", sqlType := .integer }
      , { name := "throwing_speed", sqlType := .integer }
      , { name := "fielding", sqlType := .integer }
      , { name := "curveball_speed", sqlType := .integer }
      , { name := "fastball_speed", sqlType := .integer }
      , { name := "curve", sqlType := .integer }
      , { name := "stamina", sqlType := .integer }
      , { name := "pitching_css", sqlType := .integer }
      , { name := "batting_css", sqlType := .integer }
      , { name := "fielding_css", sqlType := .integer }
      , { name := "speed_css", sqlType := .integer }
      ]
    pk := ["character"]
    indexes := [] }

def sluggersChemistrySpec : TableSpec :=
  { name := "sluggers_chemistry"
    tsIdent := "sluggersChemistry"
    columns :=
      [ { name := "character1", sqlType := .text }
      , { name := "character2", sqlType := .text }
      , { name := "relationship", sqlType := .text }
      ]
    pk := ["character1", "character2"]
    indexes := [] }

def sluggersPlayersSpec : TableSpec :=
  { name := "sluggers_players"
    tsIdent := "sluggersPlayers"
    columns :=
      [ { name := "id", sqlType := .integer }
      , { name := "name", sqlType := .text }
      , { name := "team_id", sqlType := .integer, notNull := false }
      , { name := "stats_character", sqlType := .text, notNull := false }
      , { name := "sort_position", sqlType := .integer }
      , { name := "image_url", sqlType := .text, notNull := false }
      ]
    pk := ["id"]
    indexes := [] }

def sluggersTeamLineupSpec : TableSpec :=
  { name := "sluggers_team_lineup"
    tsIdent := "sluggersTeamLineup"
    columns :=
      [ { name := "player_id", sqlType := .integer }
      , { name := "fielding_position", sqlType := .text, notNull := false }
      , { name := "batting_order", sqlType := .integer, notNull := false }
      , { name := "is_starred", sqlType := .integer }
      ]
    pk := ["player_id"]
    indexes := [] }

def sluggersMatchDaysSpec : TableSpec :=
  { name := "sluggers_match_days"
    tsIdent := "sluggersMatchDays"
    columns :=
      [ { name := "id", sqlType := .integer }
      , { name := "name", sqlType := .text, notNull := false }
      , { name := "date", sqlType := .text, notNull := false }
      , { name := "order_in_season", sqlType := .integer, notNull := false }
      , { name := "season_id", sqlType := .integer }
      ]
    pk := ["id"]
    indexes := [] }

def sluggersMatchLocationsSpec : TableSpec :=
  { name := "sluggers_match_locations"
    tsIdent := "sluggersMatchLocations"
    columns :=
      [ { name := "id", sqlType := .integer }
      , { name := "name", sqlType := .text }
      ]
    pk := ["id"]
    indexes := [] }

def sluggersMatchesSpec : TableSpec :=
  { name := "sluggers_matches"
    tsIdent := "sluggersMatches"
    columns :=
      [ { name := "id", sqlType := .integer }
      , { name := "match_day_id", sqlType := .integer, notNull := false }
      , { name := "order_in_day", sqlType := .integer, notNull := false }
      , { name := "team_a_id", sqlType := .integer }
      , { name := "team_b_id", sqlType := .integer }
      , { name := "location_id", sqlType := .integer, notNull := false }
      , { name := "state", sqlType := .text }
      , { name := "scheduled_date", sqlType := .text, notNull := false }
      , { name := "team_a_score", sqlType := .integer, notNull := false }
      , { name := "team_b_score", sqlType := .integer, notNull := false }
      , { name := "video_url", sqlType := .text, notNull := false }
      ]
    pk := ["id"]
    indexes := [] }

def sluggersMatchBattingOrdersSpec : TableSpec :=
  { name := "sluggers_match_batting_orders"
    tsIdent := "sluggersMatchBattingOrders"
    columns :=
      [ { name := "match_id", sqlType := .integer }
      , { name := "team_id", sqlType := .integer }
      , { name := "player_id", sqlType := .integer }
      , { name := "batting_order", sqlType := .integer }
      , { name := "fielding_position", sqlType := .text, notNull := false }
      , { name := "is_starred", sqlType := .integer }
      ]
    pk := ["match_id", "team_id", "player_id"]
    indexes := [] }

def sluggersMatchPlayerStatsSpec : TableSpec :=
  { name := "sluggers_match_player_stats"
    tsIdent := "sluggersMatchPlayerStats"
    columns :=
      [ { name := "match_id", sqlType := .integer }
      , { name := "player_id", sqlType := .integer }
      , { name := "team_id", sqlType := .integer }
      , { name := "plate_appearances", sqlType := .integer, notNull := false }
      , { name := "hits", sqlType := .integer, notNull := false }
      , { name := "home_runs", sqlType := .integer, notNull := false }
      , { name := "outs", sqlType := .integer, notNull := false }
      , { name := "rbi", sqlType := .integer, notNull := false }
      , { name := "innings_pitched_whole", sqlType := .integer, notNull := false }
      , { name := "innings_pitched_partial", sqlType := .integer, notNull := false }
      , { name := "strikeouts", sqlType := .integer, notNull := false }
      , { name := "earned_runs", sqlType := .integer, notNull := false }
      , { name := "putouts", sqlType := .integer, notNull := false }
      , { name := "assists", sqlType := .integer, notNull := false }
      , { name := "double_plays", sqlType := .integer, notNull := false }
      , { name := "triple_plays", sqlType := .integer, notNull := false }
      , { name := "errors", sqlType := .integer, notNull := false }
      ]
    pk := ["match_id", "player_id"]
    indexes := [] }

def sluggersEventsSpec : TableSpec :=
  { name := "sluggers_events"
    tsIdent := "sluggersEvents"
    columns :=
      [ { name := "id", sqlType := .integer }
      , { name := "event_type", sqlType := .text }
      , { name := "season_id", sqlType := .integer }
      , { name := "created_at", sqlType := .text }
      ]
    pk := ["id"]
    indexes := [] }

def sluggersEventDraftSpec : TableSpec :=
  { name := "sluggers_event_draft"
    tsIdent := "sluggersEventDraft"
    columns :=
      [ { name := "event_id", sqlType := .integer }
      , { name := "player_id", sqlType := .integer }
      , { name := "team_id", sqlType := .integer }
      , { name := "pick_number", sqlType := .integer }
      ]
    pk := ["event_id"]
    indexes := [] }

def sluggersEventSeasonStateChangeSpec : TableSpec :=
  { name := "sluggers_event_season_state_change"
    tsIdent := "sluggersEventSeasonStateChange"
    columns :=
      [ { name := "event_id", sqlType := .integer }
      , { name := "from_state", sqlType := .text, notNull := false }
      , { name := "to_state", sqlType := .text }
      ]
    pk := ["event_id"]
    indexes := [] }

def sluggersEventMatchStateChangeSpec : TableSpec :=
  { name := "sluggers_event_match_state_change"
    tsIdent := "sluggersEventMatchStateChange"
    columns :=
      [ { name := "event_id", sqlType := .integer }
      , { name := "match_id", sqlType := .integer }
      , { name := "from_state", sqlType := .text, notNull := false }
      , { name := "to_state", sqlType := .text }
      ]
    pk := ["event_id"]
    indexes := [] }

def sluggersEventTradeSpec : TableSpec :=
  { name := "sluggers_event_trade"
    tsIdent := "sluggersEventTrade"
    columns :=
      [ { name := "event_id", sqlType := .integer }
      , { name := "trade_id", sqlType := .integer }
      , { name := "action", sqlType := .text }
      ]
    pk := ["event_id"]
    indexes := [] }

def sluggersTradesSpec : TableSpec :=
  { name := "sluggers_trades"
    tsIdent := "sluggersTrades"
    columns :=
      [ { name := "id", sqlType := .integer }
      , { name := "from_user_id", sqlType := .integer }
      , { name := "to_user_id", sqlType := .integer }
      , { name := "status", sqlType := .text }
      , { name := "created_at", sqlType := .text }
      , { name := "updated_at", sqlType := .text }
      ]
    pk := ["id"]
    indexes := [] }

def sluggersTradePlayersSpec : TableSpec :=
  { name := "sluggers_trade_players"
    tsIdent := "sluggersTradePlayers"
    columns :=
      [ { name := "trade_id", sqlType := .integer }
      , { name := "player_id", sqlType := .integer }
      , { name := "from_team_id", sqlType := .integer }
      , { name := "to_team_id", sqlType := .integer }
      ]
    pk := ["trade_id", "player_id"]
    indexes := [] }

/-- Tables owned by each per-league `SluggersOrb`. -/
def tableSpecs : List TableSpec :=
  [ sluggersLeagueMetaSpec
  , sluggersUsersSpec
  , sluggersSeasonsSpec
  , sluggersUsersSeasonsSpec
  , sluggersConferencesSpec
  , sluggersTeamsSpec
  , sluggersStatsSpec
  , sluggersChemistrySpec
  , sluggersPlayersSpec
  , sluggersTeamLineupSpec
  , sluggersMatchDaysSpec
  , sluggersMatchLocationsSpec
  , sluggersMatchesSpec
  , sluggersMatchBattingOrdersSpec
  , sluggersMatchPlayerStatsSpec
  , sluggersEventsSpec
  , sluggersEventDraftSpec
  , sluggersEventSeasonStateChangeSpec
  , sluggersEventMatchStateChangeSpec
  , sluggersEventTradeSpec
  , sluggersTradesSpec
  , sluggersTradePlayersSpec
  ]

def relations : List TableRelSpec := []

def sluggersLeaguesSpec : TableSpec :=
  { name := "sluggers_leagues"
    tsIdent := "sluggersLeagues"
    columns :=
      [ { name := "slug", sqlType := .text }
      , { name := "name", sqlType := .text }
      , { name := "description", sqlType := .text }
      , { name := "visibility", sqlType := .text }
      , { name := "emoji", sqlType := .text, notNull := false }
      , { name := "theme", sqlType := .text, notNull := false }
      , { name := "latest_season_number", sqlType := .integer, notNull := false }
      , { name := "latest_season_state", sqlType := .text, notNull := false }
      , { name := "latest_season_started_at", sqlType := .text, notNull := false }
      , { name := "latest_season_ended_at", sqlType := .text, notNull := false }
      , { name := "owner_did", sqlType := .text }
      , { name := "teams_count", sqlType := .integer }
      , { name := "matches_count", sqlType := .integer }
      , { name := "created_at", sqlType := .integer }
      , { name := "updated_at", sqlType := .integer }
      ]
    pk := ["slug"]
    indexes := [] }

def sluggersMembershipsSpec : TableSpec :=
  { name := "sluggers_memberships"
    tsIdent := "sluggersMemberships"
    columns :=
      [ { name := "did", sqlType := .text }
      , { name := "league_slug", sqlType := .text }
      , { name := "role", sqlType := .text }
      , { name := "handle", sqlType := .text, notNull := false }
      , { name := "joined_at", sqlType := .integer }
      ]
    pk := ["did", "league_slug"]
    indexes := [] }

def sluggersInvitesSpec : TableSpec :=
  { name := "sluggers_invites"
    tsIdent := "sluggersInvites"
    columns :=
      [ { name := "code", sqlType := .text }
      , { name := "league_slug", sqlType := .text }
      , { name := "role", sqlType := .text }
      , { name := "created_by_did", sqlType := .text }
      , { name := "created_at", sqlType := .integer }
      , { name := "expires_at", sqlType := .integer }
      , { name := "claimed_by_did", sqlType := .text, notNull := false }
      , { name := "claimed_at", sqlType := .integer, notNull := false }
      ]
    pk := ["code"]
    indexes := [] }

/-- Tables owned by the singleton `SluggersDirectoryOrb`. -/
def directoryTableSpecs : List TableSpec :=
  [ sluggersLeaguesSpec
  , sluggersMembershipsSpec
  , sluggersInvitesSpec
  ]

def directoryRelations : List TableRelSpec := []

/-- Per-league Zanzibar ReBAC model: commissioner > manager > viewer, scoped strictly to one league DO. -/
def sluggersModel : ModelSpec :=
  [ { objType := "league", rel := "commissioner", rewrite := .direct }
  , { objType := "league", rel := "manager"
      rewrite := .union [.direct, .computed "commissioner"] }
  , { objType := "league", rel := "viewer"
      rewrite := .union [.direct, .computed "manager"] }
  , { objType := "team", rel := "manager", rewrite := .direct }
  , { objType := "team", rel := "edit_lineup"
      rewrite := .union [.computed "manager", .tupleToUserset "league" "commissioner"] }
  ]

end HarrhyFormal.Data.Sluggers
