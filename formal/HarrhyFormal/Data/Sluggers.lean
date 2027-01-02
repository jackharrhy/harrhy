import OrbitFormal.Types
import HarrhyFormal.Data.Machines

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
      , { name := "state", sqlType := .text, enumValues := Data.Machines.sluggersSeasonMachine.states }
      , { name := "started_at", sqlType := .text, notNull := false }
      , { name := "ended_at", sqlType := .text, notNull := false }
      , { name := "current_drafting_user_id", sqlType := .integer, notNull := false }
      , { name := "draft_timer_started_at", sqlType := .text, notNull := false }
      , { name := "draft_timer_paused_at", sqlType := .text, notNull := false }
      , { name := "draft_timer_duration", sqlType := .integer }
      ]
    pk := ["id"]
    indexes := [{ name := "idx_sluggers_seasons_drafting_user", columns := ["current_drafting_user_id"] }] }

def sluggersUsersSeasonsSpec : TableSpec :=
  { name := "sluggers_users_seasons"
    tsIdent := "sluggersUsersSeasons"
    columns :=
      [ { name := "user_id", sqlType := .integer }
      , { name := "season_id", sqlType := .integer }
      , { name := "drafting_turn", sqlType := .integer }
      ]
    pk := ["user_id", "season_id"]
    indexes := [{ name := "idx_sluggers_users_seasons_season", columns := ["season_id"] }] }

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
    indexes := [{ name := "idx_sluggers_conferences_season", columns := ["season_id"] }] }

def sluggersTeamsSpec : TableSpec :=
  { name := "sluggers_teams"
    tsIdent := "sluggersTeams"
    columns :=
      [ { name := "id", sqlType := .integer }
      , { name := "season_id", sqlType := .integer }
      , { name := "name", sqlType := .text }
      , { name := "color", sqlType := .text, notNull := false }
      , { name := "user_id", sqlType := .integer }
      , { name := "abbreviation", sqlType := .text }
      , { name := "captain_id", sqlType := .integer, notNull := false }
      , { name := "conference_id", sqlType := .integer, notNull := false }
      , { name := "final_rank", sqlType := .integer, notNull := false }
      , { name := "looking_for", sqlType := .text, notNull := false }
      , { name := "willing_to_trade", sqlType := .text, notNull := false }
      ]
    pk := ["id"]
    indexes :=
      [ { name := "idx_sluggers_teams_season", columns := ["season_id"] }
      , { name := "idx_sluggers_teams_user", columns := ["user_id"] }
      , { name := "idx_sluggers_teams_captain", columns := ["captain_id"] }
      , { name := "idx_sluggers_teams_conference", columns := ["conference_id"] }
      ] }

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
      , { name := "season_id", sqlType := .integer }
      , { name := "name", sqlType := .text }
      , { name := "team_id", sqlType := .integer, notNull := false }
      , { name := "stats_character", sqlType := .text, notNull := false }
      , { name := "sort_position", sqlType := .integer }
      , { name := "image_url", sqlType := .text, notNull := false }
      ]
    pk := ["id"]
    indexes :=
      [ { name := "idx_sluggers_players_season", columns := ["season_id"] }
      , { name := "idx_sluggers_players_team", columns := ["team_id"] }
      ] }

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
    indexes := [{ name := "idx_sluggers_match_days_season", columns := ["season_id"] }] }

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
      , { name := "season_id", sqlType := .integer }
      , { name := "match_day_id", sqlType := .integer, notNull := false }
      , { name := "order_in_day", sqlType := .integer, notNull := false }
      , { name := "stage", sqlType := .text, notNull := false }
      , { name := "label", sqlType := .text, notNull := false }
      , { name := "team_a_id", sqlType := .integer }
      , { name := "team_b_id", sqlType := .integer }
      , { name := "location_id", sqlType := .integer, notNull := false }
      , { name := "state", sqlType := .text, enumValues := Data.Machines.sluggersMatchMachine.states }
      , { name := "scheduled_date", sqlType := .text, notNull := false }
      , { name := "team_a_score", sqlType := .integer, notNull := false }
      , { name := "team_b_score", sqlType := .integer, notNull := false }
      , { name := "video_url", sqlType := .text, notNull := false }
      ]
    pk := ["id"]
    indexes :=
      [ { name := "idx_sluggers_matches_season", columns := ["season_id"] }
      , { name := "idx_sluggers_matches_match_day", columns := ["match_day_id"] }
      , { name := "idx_sluggers_matches_team_a", columns := ["team_a_id"] }
      , { name := "idx_sluggers_matches_team_b", columns := ["team_b_id"] }
      , { name := "idx_sluggers_matches_location", columns := ["location_id"] }
      ] }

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
    indexes :=
      [ { name := "idx_sluggers_batting_orders_team", columns := ["team_id"] }
      , { name := "idx_sluggers_batting_orders_player", columns := ["player_id"] }
      ] }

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
    indexes :=
      [ { name := "idx_sluggers_match_stats_player", columns := ["player_id"] }
      , { name := "idx_sluggers_match_stats_team", columns := ["team_id"] }
      ] }

def sluggersEventsSpec : TableSpec :=
  { name := "sluggers_events"
    tsIdent := "sluggersEvents"
    columns :=
      [ { name := "id", sqlType := .integer }
      , { name := "season_id", sqlType := .integer }
      , { name := "event_type", sqlType := .text, enumValues := ["season_state_change", "draft", "match_state_change", "trade", "trade_preferences_update", "lineup_update", "roster_edit"] }
      , { name := "actor_user_id", sqlType := .integer, notNull := false }
      , { name := "payload_json", sqlType := .text, defaultVal := some "\"{}\"" }
      , { name := "created_at", sqlType := .text }
      ]
    pk := ["id"]
    indexes :=
      [ { name := "idx_sluggers_events_season", columns := ["season_id", "id"] }
      , { name := "idx_sluggers_events_actor", columns := ["actor_user_id"] }
      ] }

def sluggersTradesSpec : TableSpec :=
  { name := "sluggers_trades"
    tsIdent := "sluggersTrades"
    columns :=
      [ { name := "id", sqlType := .integer }
      , { name := "season_id", sqlType := .integer }
      , { name := "week", sqlType := .integer, notNull := false }
      , { name := "from_user_id", sqlType := .integer }
      , { name := "to_user_id", sqlType := .integer, notNull := false }
      , { name := "status", sqlType := .text, enumValues := Data.Machines.sluggersTradeMachine.states }
      , { name := "note", sqlType := .text, notNull := false }
      , { name := "created_at", sqlType := .text, notNull := false }
      , { name := "updated_at", sqlType := .text, notNull := false }
      ]
    pk := ["id"]
    indexes :=
      [ { name := "idx_sluggers_trades_season", columns := ["season_id"] }
      , { name := "idx_sluggers_trades_from_user", columns := ["from_user_id"] }
      , { name := "idx_sluggers_trades_to_user", columns := ["to_user_id"] }
      ] }

def sluggersTradePlayersSpec : TableSpec :=
  { name := "sluggers_trade_players"
    tsIdent := "sluggersTradePlayers"
    columns :=
      [ { name := "trade_id", sqlType := .integer }
      , { name := "player_id", sqlType := .integer }
      , { name := "from_team_id", sqlType := .integer, notNull := false }
      , { name := "to_team_id", sqlType := .integer, notNull := false }
      ]
    pk := ["trade_id", "player_id"]
    indexes :=
      [ { name := "idx_sluggers_trade_players_player", columns := ["player_id"] }
      , { name := "idx_sluggers_trade_players_from_team", columns := ["from_team_id"] }
      , { name := "idx_sluggers_trade_players_to_team", columns := ["to_team_id"] }
      ] }

def sluggersDraftPreMovesSpec : TableSpec :=
  { name := "sluggers_draft_pre_moves"
    tsIdent := "sluggersDraftPreMoves"
    columns :=
      [ { name := "season_id", sqlType := .integer }
      , { name := "user_id", sqlType := .integer }
      , { name := "player_id", sqlType := .integer }
      , { name := "position", sqlType := .integer }
      ]
    pk := ["season_id", "user_id", "player_id"]
    indexes :=
      [ { name := "idx_sluggers_pre_moves_order", columns := ["season_id", "user_id", "position"] }
      , { name := "idx_sluggers_pre_moves_user", columns := ["user_id"] }
      , { name := "idx_sluggers_pre_moves_player", columns := ["player_id"] }
      ] }

def sluggersSeasonPlayerStatsSpec : TableSpec :=
  { name := "sluggers_season_player_stats"
    tsIdent := "sluggersSeasonPlayerStats"
    columns :=
      [ { name := "season_id", sqlType := .integer }
      , { name := "player_id", sqlType := .integer }
      , { name := "team_id", sqlType := .integer, notNull := false }
      , { name := "games_played", sqlType := .integer, notNull := false }
      , { name := "plate_appearances", sqlType := .integer, notNull := false }
      , { name := "runs", sqlType := .integer, notNull := false }
      , { name := "hits", sqlType := .integer, notNull := false }
      , { name := "home_runs", sqlType := .integer, notNull := false }
      , { name := "outs", sqlType := .integer, notNull := false }
      , { name := "rbi", sqlType := .integer, notNull := false }
      , { name := "steals", sqlType := .integer, notNull := false }
      , { name := "innings_pitched_whole", sqlType := .integer, notNull := false }
      , { name := "innings_pitched_partial", sqlType := .integer, notNull := false }
      , { name := "games_pitched", sqlType := .integer, notNull := false }
      , { name := "strikeouts", sqlType := .integer, notNull := false }
      , { name := "walks", sqlType := .integer, notNull := false }
      , { name := "earned_runs", sqlType := .integer, notNull := false }
      , { name := "putouts", sqlType := .integer, notNull := false }
      , { name := "assists", sqlType := .integer, notNull := false }
      , { name := "double_plays", sqlType := .integer, notNull := false }
      , { name := "triple_plays", sqlType := .integer, notNull := false }
      , { name := "buddy_jump_outs", sqlType := .integer, notNull := false }
      , { name := "errors", sqlType := .integer, notNull := false }
      , { name := "hit_by_obstacles", sqlType := .integer, notNull := false }
      , { name := "mvps", sqlType := .integer, notNull := false }
      ]
    pk := ["season_id", "player_id"]
    indexes :=
      [ { name := "idx_sluggers_season_stats_player", columns := ["player_id"] }
      , { name := "idx_sluggers_season_stats_team", columns := ["team_id"] }
      ] }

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
  , sluggersSeasonPlayerStatsSpec
  , sluggersEventsSpec
  , sluggersTradesSpec
  , sluggersTradePlayersSpec
  , sluggersDraftPreMovesSpec
  ]

def relations : List TableRelSpec :=
  [ { fromTable := "sluggers_seasons", fromCol := "current_drafting_user_id", toTable := "sluggers_users", toCol := "id", label := "drafting", onDelete := some "set null" }
  , { fromTable := "sluggers_users_seasons", fromCol := "user_id", toTable := "sluggers_users", toCol := "id", label := "participates", onDelete := some "cascade" }
  , { fromTable := "sluggers_users_seasons", fromCol := "season_id", toTable := "sluggers_seasons", toCol := "id", label := "in_season", onDelete := some "cascade" }
  , { fromTable := "sluggers_conferences", fromCol := "season_id", toTable := "sluggers_seasons", toCol := "id", label := "in_season", onDelete := some "cascade" }
  , { fromTable := "sluggers_teams", fromCol := "season_id", toTable := "sluggers_seasons", toCol := "id", label := "in_season", onDelete := some "cascade" }
  , { fromTable := "sluggers_teams", fromCol := "user_id", toTable := "sluggers_users", toCol := "id", label := "managed_by", onDelete := some "restrict" }
  , { fromTable := "sluggers_teams", fromCol := "captain_id", toTable := "sluggers_players", toCol := "id", label := "captained_by", onDelete := some "set null" }
  , { fromTable := "sluggers_teams", fromCol := "conference_id", toTable := "sluggers_conferences", toCol := "id", label := "in_conference", onDelete := some "set null" }
  , { fromTable := "sluggers_players", fromCol := "season_id", toTable := "sluggers_seasons", toCol := "id", label := "in_season", onDelete := some "cascade" }
  , { fromTable := "sluggers_players", fromCol := "team_id", toTable := "sluggers_teams", toCol := "id", label := "rostered_on", onDelete := some "set null" }
  , { fromTable := "sluggers_players", fromCol := "stats_character", toTable := "sluggers_stats", toCol := "character", label := "uses_stats", enforcedFk := false }
  , { fromTable := "sluggers_team_lineup", fromCol := "player_id", toTable := "sluggers_players", toCol := "id", label := "starts", cardinality := .oneToOne, onDelete := some "cascade" }
  , { fromTable := "sluggers_match_days", fromCol := "season_id", toTable := "sluggers_seasons", toCol := "id", label := "in_season", onDelete := some "cascade" }
  , { fromTable := "sluggers_matches", fromCol := "season_id", toTable := "sluggers_seasons", toCol := "id", label := "in_season", onDelete := some "cascade" }
  , { fromTable := "sluggers_matches", fromCol := "match_day_id", toTable := "sluggers_match_days", toCol := "id", label := "scheduled_on", onDelete := some "set null" }
  , { fromTable := "sluggers_matches", fromCol := "team_a_id", toTable := "sluggers_teams", toCol := "id", label := "home_team", onDelete := some "restrict" }
  , { fromTable := "sluggers_matches", fromCol := "team_b_id", toTable := "sluggers_teams", toCol := "id", label := "away_team", onDelete := some "restrict" }
  , { fromTable := "sluggers_matches", fromCol := "location_id", toTable := "sluggers_match_locations", toCol := "id", label := "played_at", onDelete := some "set null" }
  , { fromTable := "sluggers_match_batting_orders", fromCol := "match_id", toTable := "sluggers_matches", toCol := "id", label := "lineup_for", onDelete := some "cascade" }
  , { fromTable := "sluggers_match_batting_orders", fromCol := "team_id", toTable := "sluggers_teams", toCol := "id", label := "for_team", onDelete := some "cascade" }
  , { fromTable := "sluggers_match_batting_orders", fromCol := "player_id", toTable := "sluggers_players", toCol := "id", label := "bats", onDelete := some "cascade" }
  , { fromTable := "sluggers_match_player_stats", fromCol := "match_id", toTable := "sluggers_matches", toCol := "id", label := "box_for", onDelete := some "cascade" }
  , { fromTable := "sluggers_match_player_stats", fromCol := "player_id", toTable := "sluggers_players", toCol := "id", label := "recorded_for", onDelete := some "cascade" }
  , { fromTable := "sluggers_match_player_stats", fromCol := "team_id", toTable := "sluggers_teams", toCol := "id", label := "for_team", onDelete := some "cascade" }
  , { fromTable := "sluggers_season_player_stats", fromCol := "season_id", toTable := "sluggers_seasons", toCol := "id", label := "rollup_for", onDelete := some "cascade" }
  , { fromTable := "sluggers_season_player_stats", fromCol := "player_id", toTable := "sluggers_players", toCol := "id", label := "totals_for", onDelete := some "cascade" }
  , { fromTable := "sluggers_season_player_stats", fromCol := "team_id", toTable := "sluggers_teams", toCol := "id", label := "for_team", onDelete := some "set null" }
  , { fromTable := "sluggers_events", fromCol := "season_id", toTable := "sluggers_seasons", toCol := "id", label := "in_season", onDelete := some "cascade" }
  , { fromTable := "sluggers_events", fromCol := "actor_user_id", toTable := "sluggers_users", toCol := "id", label := "triggered_by", onDelete := some "set null" }
  , { fromTable := "sluggers_trades", fromCol := "season_id", toTable := "sluggers_seasons", toCol := "id", label := "in_season", onDelete := some "cascade" }
  , { fromTable := "sluggers_trades", fromCol := "from_user_id", toTable := "sluggers_users", toCol := "id", label := "proposed_by", onDelete := some "restrict" }
  , { fromTable := "sluggers_trades", fromCol := "to_user_id", toTable := "sluggers_users", toCol := "id", label := "proposed_to", onDelete := some "set null" }
  , { fromTable := "sluggers_trade_players", fromCol := "trade_id", toTable := "sluggers_trades", toCol := "id", label := "part_of", onDelete := some "cascade" }
  , { fromTable := "sluggers_trade_players", fromCol := "player_id", toTable := "sluggers_players", toCol := "id", label := "moves", onDelete := some "cascade" }
  , { fromTable := "sluggers_trade_players", fromCol := "from_team_id", toTable := "sluggers_teams", toCol := "id", label := "from_team", onDelete := some "set null" }
  , { fromTable := "sluggers_trade_players", fromCol := "to_team_id", toTable := "sluggers_teams", toCol := "id", label := "to_team", onDelete := some "set null" }
  , { fromTable := "sluggers_draft_pre_moves", fromCol := "season_id", toTable := "sluggers_seasons", toCol := "id", label := "pre_moves_in", onDelete := some "cascade" }
  , { fromTable := "sluggers_draft_pre_moves", fromCol := "user_id", toTable := "sluggers_users", toCol := "id", label := "queued_by", onDelete := some "cascade" }
  , { fromTable := "sluggers_draft_pre_moves", fromCol := "player_id", toTable := "sluggers_players", toCol := "id", label := "targets_player", onDelete := some "cascade" }
  ]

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
    indexes := [{ name := "idx_sluggers_memberships_league", columns := ["league_slug"] }] }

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
    indexes := [{ name := "idx_sluggers_invites_league", columns := ["league_slug"] }] }

/-- Tables owned by the singleton `SluggersDirectoryOrb`. -/
def directoryTableSpecs : List TableSpec :=
  [ sluggersLeaguesSpec
  , sluggersMembershipsSpec
  , sluggersInvitesSpec
  ]

def directoryRelations : List TableRelSpec :=
  [ { fromTable := "sluggers_memberships", fromCol := "league_slug", toTable := "sluggers_leagues", toCol := "slug", label := "member_of", onDelete := some "cascade" }
  , { fromTable := "sluggers_invites", fromCol := "league_slug", toTable := "sluggers_leagues", toCol := "slug", label := "invites_to", onDelete := some "cascade" }
  ]

/-- Unified Sluggers Zanzibar ReBAC model:
    `system:sluggers#operator` > `system:sluggers#app_admin` > `system:sluggers#create_league`
    > `league:<slug>#commissioner` > `league:<slug>#manager` > `league:<slug>#viewer`
    and `team:<id>#edit_lineup` = `team#manager` ∪ `team#league -> commissioner`. -/
def sluggersModel : ModelSpec :=
  [ { objType := "system", rel := "operator", rewrite := .direct }
  , { objType := "system", rel := "app_admin"
      rewrite := .union [.direct, .computed "operator"] }
  , { objType := "system", rel := "create_league"
      rewrite := .union [.direct, .computed "app_admin"] }
  , { objType := "league", rel := "system", rewrite := .direct }
  , { objType := "league", rel := "commissioner"
      rewrite := .union [.direct, .tupleToUserset "system" "app_admin"] }
  , { objType := "league", rel := "manager"
      rewrite := .union [.direct, .computed "commissioner"] }
  , { objType := "league", rel := "viewer"
      rewrite := .union [.direct, .computed "manager"] }
  , { objType := "team", rel := "league", rewrite := .direct }
  , { objType := "team", rel := "manager", rewrite := .direct }
  , { objType := "team", rel := "edit_lineup"
      rewrite := .union [.computed "manager", .tupleToUserset "league" "commissioner"] }
  ]

end HarrhyFormal.Data.Sluggers
