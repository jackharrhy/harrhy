import { z } from "@harrhy/orbit";

const boolToInt = z
  .union([z.boolean(), z.number().int()])
  .transform((v) => (v === true || v === 1 ? 1 : 0));

const nullableStr = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((v) => (v == null ? null : v));

const nullableInt = z
  .union([z.number().int(), z.null(), z.undefined()])
  .transform((v) => (v == null ? null : v));

export const historicalSluggersExportSchema = z.object({
  exported_at: z.string().optional(),
  league_slug: z.string().min(1).optional(),
  league_name: z.string().min(1).optional(),
  visibility: z.enum(["public", "private"]).optional(),
  emoji: nullableStr.optional().transform((v) => v ?? null),
  theme: nullableStr.optional().transform((v) => v ?? null),
  users: z
    .array(
      z.object({
        id: z.number().int(),
        name: z.string(),
        role: z.string().default("user"),
        did: nullableStr.optional().transform((v) => v ?? null),
      }),
    )
    .default([]),
  seasons: z
    .array(
      z.object({
        id: z.number().int(),
        state: z.string(),
        started_at: nullableStr.optional().transform((v) => v ?? null),
        ended_at: nullableStr.optional().transform((v) => v ?? null),
        current_drafting_user_id: nullableInt,
        draft_timer_started_at: nullableStr,
        draft_timer_paused_at: nullableStr,
        draft_timer_duration: z.number().int(),
      }),
    )
    .default([]),
  users_seasons: z
    .array(
      z.object({
        user_id: z.number().int(),
        season_id: z.number().int(),
        drafting_turn: z.number().int(),
      }),
    )
    .default([]),
  conferences: z
    .array(
      z.object({
        id: z.number().int(),
        name: z.string(),
        color: nullableStr,
        season_id: z.number().int(),
      }),
    )
    .default([]),
  teams: z
    .array(
      z.object({
        id: z.number().int(),
        season_id: nullableInt.optional().transform((v) => v ?? null),
        name: z.string(),
        color: nullableStr,
        user_id: z.number().int(),
        abbreviation: z.string(),
        captain_id: nullableInt,
        conference_id: nullableInt,
        final_rank: nullableInt.optional().transform((v) => v ?? null),
        looking_for: nullableStr.optional().transform((v) => v ?? null),
        willing_to_trade: nullableStr.optional().transform((v) => v ?? null),
      }),
    )
    .default([]),
  stats: z
    .array(
      z.object({
        character: z.string(),
        character_class: z.string(),
        captain: boolToInt,
        throwing_arm: z.string(),
        batting_stance: z.string(),
        ability: z.string(),
        weight: z.number().int(),
        hitting_trajectory: z.string(),
        slap_hit_contact_size: z.number().int(),
        charge_hit_contact_size: z.number().int(),
        slap_hit_power: z.number().int(),
        charge_hit_power: z.number().int(),
        bunting: z.number().int(),
        speed: z.number().int(),
        throwing_speed: z.number().int(),
        fielding: z.number().int(),
        curveball_speed: z.number().int(),
        fastball_speed: z.number().int(),
        curve: z.number().int(),
        stamina: z.number().int(),
        pitching_css: z.number().int(),
        batting_css: z.number().int(),
        fielding_css: z.number().int(),
        speed_css: z.number().int(),
      }),
    )
    .default([]),
  chemistry: z
    .array(
      z.object({
        character1: z.string(),
        character2: z.string(),
        relationship: z.string(),
      }),
    )
    .default([]),
  players: z
    .array(
      z.object({
        id: z.number().int(),
        season_id: nullableInt.optional().transform((v) => v ?? null),
        name: z.string(),
        team_id: nullableInt,
        stats_character: nullableStr,
        sort_position: z.number().int(),
        image_url: nullableStr.optional().transform((v) => v ?? null),
      }),
    )
    .default([]),
  team_lineup: z
    .array(
      z.object({
        player_id: z.number().int(),
        fielding_position: nullableStr,
        batting_order: nullableInt,
        is_starred: boolToInt,
      }),
    )
    .default([]),
  match_days: z
    .array(
      z.object({
        id: z.number().int(),
        name: nullableStr,
        date: nullableStr,
        order_in_season: nullableInt,
        season_id: z.number().int(),
      }),
    )
    .default([]),
  match_locations: z
    .array(
      z.object({
        id: z.number().int(),
        name: z.string(),
      }),
    )
    .default([]),
  matches: z
    .array(
      z.object({
        id: z.number().int(),
        season_id: nullableInt.optional().transform((v) => v ?? null),
        match_day_id: nullableInt,
        order_in_day: nullableInt,
        stage: nullableStr.optional().transform((v) => v ?? null),
        label: nullableStr.optional().transform((v) => v ?? null),
        team_a_id: z.number().int(),
        team_b_id: z.number().int(),
        location_id: nullableInt,
        state: z.string(),
        scheduled_date: nullableStr,
        team_a_score: nullableInt,
        team_b_score: nullableInt,
        video_url: nullableStr.optional().transform((v) => v ?? null),
      }),
    )
    .default([]),
  match_batting_orders: z
    .array(
      z.object({
        match_id: z.number().int(),
        team_id: z.number().int(),
        player_id: z.number().int(),
        batting_order: z.number().int(),
        fielding_position: nullableStr,
        is_starred: boolToInt,
      }),
    )
    .default([]),
  match_player_stats: z
    .array(
      z.object({
        match_id: z.number().int(),
        player_id: z.number().int(),
        team_id: z.number().int(),
        plate_appearances: nullableInt,
        hits: nullableInt,
        home_runs: nullableInt,
        outs: nullableInt,
        rbi: nullableInt,
        innings_pitched_whole: nullableInt,
        innings_pitched_partial: nullableInt,
        strikeouts: nullableInt,
        earned_runs: nullableInt,
        putouts: nullableInt,
        assists: nullableInt,
        double_plays: nullableInt,
        triple_plays: nullableInt,
        errors: nullableInt,
      }),
    )
    .default([]),
  season_player_stats: z
    .array(
      z.object({
        season_id: z.number().int(),
        player_id: z.number().int(),
        team_id: nullableInt.optional().transform((v) => v ?? null),
        games_played: nullableInt.optional().transform((v) => v ?? null),
        plate_appearances: nullableInt.optional().transform((v) => v ?? null),
        runs: nullableInt.optional().transform((v) => v ?? null),
        hits: nullableInt.optional().transform((v) => v ?? null),
        home_runs: nullableInt.optional().transform((v) => v ?? null),
        outs: nullableInt.optional().transform((v) => v ?? null),
        rbi: nullableInt.optional().transform((v) => v ?? null),
        steals: nullableInt.optional().transform((v) => v ?? null),
        innings_pitched_whole: nullableInt
          .optional()
          .transform((v) => v ?? null),
        innings_pitched_partial: nullableInt
          .optional()
          .transform((v) => v ?? null),
        games_pitched: nullableInt.optional().transform((v) => v ?? null),
        strikeouts: nullableInt.optional().transform((v) => v ?? null),
        walks: nullableInt.optional().transform((v) => v ?? null),
        earned_runs: nullableInt.optional().transform((v) => v ?? null),
        putouts: nullableInt.optional().transform((v) => v ?? null),
        assists: nullableInt.optional().transform((v) => v ?? null),
        double_plays: nullableInt.optional().transform((v) => v ?? null),
        triple_plays: nullableInt.optional().transform((v) => v ?? null),
        buddy_jump_outs: nullableInt.optional().transform((v) => v ?? null),
        errors: nullableInt.optional().transform((v) => v ?? null),
        hit_by_obstacles: nullableInt.optional().transform((v) => v ?? null),
        mvps: nullableInt.optional().transform((v) => v ?? null),
      }),
    )
    .default([]),
  events: z
    .array(
      z.object({
        id: z.number().int(),
        event_type: z.string(),
        season_id: z.number().int(),
        actor_user_id: nullableInt.optional().transform((v) => v ?? null),
        payload_json: nullableStr.optional().transform((v) => v ?? null),
        created_at: z.string(),
      }),
    )
    .default([]),
  event_draft: z
    .array(
      z.object({
        event_id: z.number().int(),
        player_id: z.number().int(),
        team_id: z.number().int(),
        pick_number: z.number().int(),
      }),
    )
    .default([]),
  event_season_state_change: z
    .array(
      z.object({
        event_id: z.number().int(),
        from_state: nullableStr,
        to_state: z.string(),
      }),
    )
    .default([]),
  event_match_state_change: z
    .array(
      z.object({
        event_id: z.number().int(),
        match_id: nullableInt,
        from_state: nullableStr,
        to_state: z.string(),
      }),
    )
    .default([]),
  event_trade: z
    .array(
      z.object({
        event_id: z.number().int(),
        trade_id: z.number().int(),
        action: z.string(),
      }),
    )
    .default([]),
  trades: z
    .array(
      z.object({
        id: z.number().int(),
        season_id: nullableInt.optional().transform((v) => v ?? null),
        week: nullableInt.optional().transform((v) => v ?? null),
        from_user_id: z.number().int(),
        to_user_id: nullableInt.optional().transform((v) => v ?? null),
        status: z.string(),
        note: nullableStr.optional().transform((v) => v ?? null),
        created_at: nullableStr.optional().transform((v) => v ?? null),
        updated_at: nullableStr.optional().transform((v) => v ?? null),
      }),
    )
    .default([]),
  trade_players: z
    .array(
      z.object({
        trade_id: z.number().int(),
        player_id: z.number().int(),
        from_team_id: nullableInt.optional().transform((v) => v ?? null),
        to_team_id: nullableInt.optional().transform((v) => v ?? null),
      }),
    )
    .default([]),
});

export type HistoricalSluggersExport = z.infer<
  typeof historicalSluggersExportSchema
>;

export interface SluggersImportReport {
  readonly leagueSlug: string;
  readonly leagueName: string;
  readonly importedAt: number;
  readonly counts: {
    readonly users: number;
    readonly seasons: number;
    readonly conferences: number;
    readonly teams: number;
    readonly stats: number;
    readonly chemistry: number;
    readonly players: number;
    readonly teamLineup: number;
    readonly matchDays: number;
    readonly matchLocations: number;
    readonly matches: number;
    readonly matchBattingOrders: number;
    readonly matchPlayerStats: number;
    readonly seasonPlayerStats: number;
    readonly events: number;
    readonly trades: number;
    readonly tradePlayers: number;
  };
  readonly missingStatsCharacters: readonly string[];
}
