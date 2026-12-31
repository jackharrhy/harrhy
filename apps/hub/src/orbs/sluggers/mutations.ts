import {
  OrbAuthError,
  OrbValidationError,
  z,
  type OrbDatabase,
  type OrbInvokePrincipal,
} from "@harrhy/orbit";
import { orbitTuples, type RebacStore } from "@harrhy/orbit/rebac";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import {
  sluggersChemistry,
  sluggersConferences,
  sluggersDraftPreMoves,
  sluggersEvents,
  sluggersLeagueMeta,
  sluggersMatchBattingOrders,
  sluggersMatchDays,
  sluggersMatches,
  sluggersMatchLocations,
  sluggersMatchPlayerStats,
  sluggersPlayers,
  sluggersSchema,
  sluggersSeasonPlayerStats,
  sluggersSeasons,
  sluggersStats,
  sluggersTeamLineup,
  sluggersTeams,
  sluggersTradePlayers,
  sluggersTrades,
  sluggersUsers,
  sluggersUsersSeasons,
} from "../sluggers-schema.gen.ts";
import {
  transitionSluggersMatch,
  type SluggersMatchEvent,
  type SluggersMatchState,
} from "../sluggers-match.machine.gen.ts";
import {
  transitionSluggersSeason,
  type SluggersSeasonEvent,
  type SluggersSeasonState,
} from "../sluggers-season.machine.gen.ts";
import {
  transitionSluggersTrade,
  type SluggersTradeEvent,
  type SluggersTradeState,
} from "../sluggers-trade.machine.gen.ts";
import { appendSluggersEvent, parseSluggersEventRow } from "./events.ts";

export const SLUGGERS_SYSTEM_ID = "sluggers";

export const FIELDING_POSITIONS = [
  "P",
  "C",
  "1B",
  "2B",
  "3B",
  "SS",
  "LF",
  "CF",
  "RF",
] as const;

export type FieldingPosition = (typeof FIELDING_POSITIONS)[number];

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function failValidation(message: string): never {
  throw new OrbValidationError([{ message }]);
}

function validateHexColor(
  color: string | null | undefined,
): string | null | undefined {
  if (color === undefined) return undefined;
  if (color === null || color.trim() === "") return null;
  const trimmed = color.trim();
  if (!HEX_COLOR_RE.test(trimmed)) {
    failValidation(`Invalid hex color "${trimmed}" — expected #RRGGBB`);
  }
  return trimmed;
}

function validateHttpUrl(
  url: string | null | undefined,
  fieldName = "video_url",
): string | null | undefined {
  if (url === undefined) return undefined;
  if (url === null || url.trim() === "") return null;
  const trimmed = url.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    failValidation(`Invalid ${fieldName}: must be a valid URL`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    failValidation(
      `Invalid ${fieldName}: only http:// and https:// URLs are allowed`,
    );
  }
  return trimmed;
}

function nextId(
  db: OrbDatabase<typeof sluggersSchema>,
  table:
    | typeof sluggersUsers
    | typeof sluggersSeasons
    | typeof sluggersConferences
    | typeof sluggersTeams
    | typeof sluggersPlayers
    | typeof sluggersMatchDays
    | typeof sluggersMatchLocations
    | typeof sluggersMatches
    | typeof sluggersTrades,
): number {
  const row = db
    .select({ maxId: sql<number>`coalesce(max(${table.id}), 0)` })
    .from(table)
    .get();
  return (row?.maxId ?? 0) + 1;
}

// ---------------------------------------------------------------------------
// Input Schemas
// ---------------------------------------------------------------------------

export const updateTeamProfileSchema = z.object({
  team_id: z.number().int().positive(),
  name: z.string().trim().min(1).max(80).optional(),
  abbreviation: z.string().trim().min(1).max(8).optional(),
  color: z.string().nullable().optional(),
  captain_id: z.number().int().positive().nullable().optional(),
  looking_for: z.string().max(400).nullable().optional(),
  willing_to_trade: z.string().max(400).nullable().optional(),
});

export const setTeamLineupSchema = z.object({
  team_id: z.number().int().positive(),
  entries: z
    .array(
      z.object({
        player_id: z.number().int().positive(),
        batting_order: z.number().int().min(1).max(9).nullable(),
        fielding_position: z.enum(FIELDING_POSITIONS).nullable(),
        is_starred: z.boolean().default(false),
      }),
    )
    .max(30),
});

export const makeDraftPickSchema = z.object({
  season_id: z.number().int().positive(),
  player_id: z.number().int().positive(),
  team_id: z.number().int().positive().optional(),
});

export const proposeTradeSchema = z.object({
  season_id: z.number().int().positive(),
  from_team_id: z.number().int().positive(),
  to_team_id: z.number().int().positive().nullable().optional(),
  week: z.number().int().min(0).max(99).nullable().optional(),
  note: z.string().max(400).nullable().optional(),
  players: z
    .array(
      z.object({
        player_id: z.number().int().positive(),
        from_team_id: z.number().int().positive().nullable(),
        to_team_id: z.number().int().positive().nullable(),
      }),
    )
    .min(1)
    .max(20),
});

export const respondTradeSchema = z.object({
  trade_id: z.number().int().positive(),
  action: z.enum(["accept", "deny", "cancel"]),
});

export const createSeasonSchema = z.object({
  id: z.number().int().positive().optional(),
  draft_timer_duration: z.number().int().min(10).max(3600).default(120),
  clone_from_season_id: z.number().int().positive().optional(),
});

export const transitionSeasonStateSchema = z.object({
  season_id: z.number().int().positive(),
  event: z.enum([
    "start_draft",
    "pause_to_preseason",
    "start_playing",
    "finish_season",
    "reopen_playing",
  ]),
  confirm_reset_draft: z.boolean().default(false),
});

export const setDraftOrderSchema = z.object({
  season_id: z.number().int().positive(),
  order: z
    .array(
      z.object({
        user_id: z.number().int().positive(),
        drafting_turn: z.number().int().min(1),
      }),
    )
    .min(1),
});

export const undoLastDraftPickSchema = z.object({
  season_id: z.number().int().positive(),
});

export const controlDraftTimerSchema = z.object({
  season_id: z.number().int().positive(),
  action: z.enum(["pause", "resume", "reset"]),
});

export const toggleDraftStarSchema = z.object({
  player_id: z.number().int().positive(),
});

export const getMyPreMovesSchema = z.object({
  season_id: z.number().int().positive(),
});

export const setDraftPreMovesSchema = z.object({
  season_id: z.number().int().positive(),
  player_ids: z.array(z.number().int().positive()).max(200),
});

export const upsertConferenceSchema = z.object({
  id: z.number().int().positive().optional(),
  season_id: z.number().int().positive(),
  name: z.string().trim().min(1).max(60),
  color: z.string().nullable().optional(),
});

export const deleteConferenceSchema = z.object({
  id: z.number().int().positive(),
});

export const upsertLocationSchema = z.object({
  id: z.number().int().positive().optional(),
  name: z.string().trim().min(1).max(80),
});

export const upsertLeagueUserSchema = z.object({
  id: z.number().int().positive().optional(),
  name: z.string().trim().min(1).max(80),
  role: z
    .enum(["commissioner", "admin", "manager", "user", "viewer"])
    .default("manager"),
  did: z.string().trim().nullable().optional(),
});

export const upsertTeamSchema = z.object({
  id: z.number().int().positive().optional(),
  season_id: z.number().int().positive(),
  name: z.string().trim().min(1).max(80),
  abbreviation: z.string().trim().min(1).max(8),
  user_id: z.number().int().positive(),
  color: z.string().nullable().optional(),
  conference_id: z.number().int().positive().nullable().optional(),
  captain_id: z.number().int().positive().nullable().optional(),
  final_rank: z.number().int().positive().nullable().optional(),
});

export const deleteTeamSchema = z.object({
  id: z.number().int().positive(),
});

export const upsertPlayerSchema = z.object({
  id: z.number().int().positive().optional(),
  season_id: z.number().int().positive(),
  name: z.string().trim().min(1).max(80),
  team_id: z.number().int().positive().nullable().optional(),
  stats_character: z.string().trim().nullable().optional(),
  sort_position: z.number().int().default(0),
  image_url: z.string().trim().nullable().optional(),
});

export const upsertCharacterStatsSchema = z.object({
  character: z.string().trim().min(1).max(80),
  character_class: z.string().trim().min(1).max(40),
  captain: z
    .union([z.boolean(), z.number().int()])
    .transform((v) => (v === true || v === 1 ? 1 : 0)),
  throwing_arm: z.string().trim().min(1).max(20),
  batting_stance: z.string().trim().min(1).max(20),
  ability: z.string().trim().max(80).default(""),
  weight: z.number().int().min(0).max(100),
  hitting_trajectory: z.string().trim().min(1).max(30),
  slap_hit_contact_size: z.number().int().min(0).max(255),
  charge_hit_contact_size: z.number().int().min(0).max(255),
  slap_hit_power: z.number().int().min(0).max(255),
  charge_hit_power: z.number().int().min(0).max(255),
  bunting: z.number().int().min(0).max(255),
  speed: z.number().int().min(0).max(255),
  throwing_speed: z.number().int().min(0).max(255),
  fielding: z.number().int().min(0).max(255),
  curveball_speed: z.number().int().min(0).max(255),
  fastball_speed: z.number().int().min(0).max(255),
  curve: z.number().int().min(0).max(255),
  stamina: z.number().int().min(0).max(255),
  pitching_css: z.number().int().min(0).max(10),
  batting_css: z.number().int().min(0).max(10),
  fielding_css: z.number().int().min(0).max(10),
  speed_css: z.number().int().min(0).max(10),
});

export const setCharacterChemistrySchema = z.object({
  character1: z.string().trim().min(1).max(80),
  character2: z.string().trim().min(1).max(80),
  relationship: z.enum(["positive", "negative", "neutral"]),
});

export const upsertMatchDaySchema = z.object({
  id: z.number().int().positive().optional(),
  season_id: z.number().int().positive(),
  name: z.string().trim().max(80).nullable().optional(),
  date: z.string().trim().max(64).nullable().optional(),
  order_in_season: z.number().int().nullable().optional(),
});

export const upsertMatchSchema = z.object({
  id: z.number().int().positive().optional(),
  season_id: z.number().int().positive(),
  match_day_id: z.number().int().positive().nullable().optional(),
  order_in_day: z.number().int().nullable().optional(),
  stage: z.string().trim().max(40).nullable().optional(),
  label: z.string().trim().max(80).nullable().optional(),
  team_a_id: z.number().int().positive(),
  team_b_id: z.number().int().positive(),
  location_id: z.number().int().positive().nullable().optional(),
  scheduled_date: z.string().trim().max(64).nullable().optional(),
  video_url: z.string().nullable().optional(),
});

export const transitionMatchStateSchema = z.object({
  match_id: z.number().int().positive(),
  event: z.enum([
    "start_match",
    "revert_upcoming",
    "finish_match",
    "reopen_live",
  ]),
  team_a_score: z.number().int().min(0).max(999).optional(),
  team_b_score: z.number().int().min(0).max(999).optional(),
  confirm_discard_stats: z.boolean().default(false),
  allow_atomic_start: z.boolean().default(false),
});

export const recordMatchBoxScoreSchema = z.object({
  match_id: z.number().int().positive(),
  stats: z
    .array(
      z.object({
        player_id: z.number().int().positive(),
        team_id: z.number().int().positive(),
        plate_appearances: z.number().int().min(0).nullable().optional(),
        hits: z.number().int().min(0).nullable().optional(),
        home_runs: z.number().int().min(0).nullable().optional(),
        outs: z.number().int().min(0).nullable().optional(),
        rbi: z.number().int().min(0).nullable().optional(),
        innings_pitched_whole: z.number().int().min(0).nullable().optional(),
        innings_pitched_partial: z
          .number()
          .int()
          .min(0)
          .max(2)
          .nullable()
          .optional(),
        strikeouts: z.number().int().min(0).nullable().optional(),
        earned_runs: z.number().int().min(0).nullable().optional(),
        putouts: z.number().int().min(0).nullable().optional(),
        assists: z.number().int().min(0).nullable().optional(),
        double_plays: z.number().int().min(0).nullable().optional(),
        triple_plays: z.number().int().min(0).nullable().optional(),
        errors: z.number().int().min(0).nullable().optional(),
      }),
    )
    .min(1),
});

export const deleteMatchSchema = z.object({
  match_id: z.number().int().positive(),
});

export const syncAppAdminsSchema = z.object({
  dids: z.array(z.string().trim().min(1)),
});

// ---------------------------------------------------------------------------
// Mutation Controller Factory
// ---------------------------------------------------------------------------

export interface SluggersMutationContext {
  readonly db: OrbDatabase<typeof sluggersSchema>;
  readonly rebac: RebacStore;
  readonly getLeagueSlug: () => string;
  readonly operatorDid: string | null;
  readonly clock: () => number;
}

export function createSluggersMutations(mctx: SluggersMutationContext) {
  const { db, rebac, getLeagueSlug, operatorDid, clock } = mctx;

  function actorDidOf(principal: OrbInvokePrincipal | null): string | null {
    return principal?.did?.trim() || null;
  }

  function isOperator(actorDid: string | null): boolean {
    return Boolean(operatorDid && actorDid && actorDid === operatorDid);
  }

  function requireAuthenticated(principal: OrbInvokePrincipal | null): string {
    const did = actorDidOf(principal);
    if (!did) {
      throw new OrbAuthError("Authentication required");
    }
    return did;
  }

  function requireOperator(principal: OrbInvokePrincipal | null): string {
    const did = requireAuthenticated(principal);
    if (!isOperator(did)) {
      throw new OrbAuthError("Operator privileges required");
    }
    return did;
  }

  function requireCommissioner(principal: OrbInvokePrincipal | null): string {
    const did = requireAuthenticated(principal);
    if (isOperator(did)) return did;
    const slug = getLeagueSlug();
    if (!rebac.check("did", did, "commissioner", "league", slug)) {
      throw new OrbAuthError(
        `League commissioner privileges required for ${slug}`,
      );
    }
    return did;
  }

  function requireTeamEdit(
    principal: OrbInvokePrincipal | null,
    teamId: number,
  ): string {
    const did = requireAuthenticated(principal);
    if (isOperator(did)) return did;
    if (!rebac.check("did", did, "edit_lineup", "team", String(teamId))) {
      throw new OrbAuthError(`You are not authorized to edit team #${teamId}`);
    }
    return did;
  }

  function checkCanViewLeague(principal: OrbInvokePrincipal | null): void {
    const meta = db.select().from(sluggersLeagueMeta).limit(1).get();
    if (!meta || meta.visibility !== "private") return;
    const did = actorDidOf(principal);
    if (!did) {
      throw new OrbAuthError("This league is private — sign in required");
    }
    if (isOperator(did)) return;
    const slug = meta.slug || getLeagueSlug();
    if (!rebac.check("did", did, "viewer", "league", slug)) {
      throw new OrbAuthError(`Access denied to private league ${slug}`);
    }
  }

  function resolveActorUserId(actorDid: string | null): number | null {
    if (!actorDid) return null;
    const user = db
      .select({ id: sluggersUsers.id })
      .from(sluggersUsers)
      .where(eq(sluggersUsers.did, actorDid))
      .get();
    return user?.id ?? null;
  }

  function syncLeagueRebac(appAdminDids?: readonly string[]): void {
    const slug = getLeagueSlug();
    if (operatorDid) {
      rebac.grant(
        {
          objectType: "system",
          objectId: SLUGGERS_SYSTEM_ID,
          relation: "operator",
          subjectType: "did",
          subjectId: operatorDid,
        },
        operatorDid,
      );
    }
    rebac.grant(
      {
        objectType: "league",
        objectId: slug,
        relation: "system",
        subjectType: "system",
        subjectId: SLUGGERS_SYSTEM_ID,
      },
      operatorDid ?? "system",
    );

    if (appAdminDids !== undefined) {
      const existingAdmins = db
        .select({ subject_id: orbitTuples.subject_id })
        .from(orbitTuples)
        .where(
          and(
            eq(orbitTuples.object_type, "system"),
            eq(orbitTuples.object_id, SLUGGERS_SYSTEM_ID),
            eq(orbitTuples.relation, "app_admin"),
          ),
        )
        .all();
      const desired = new Set(
        appAdminDids.map((d) => d.trim()).filter(Boolean),
      );
      for (const t of existingAdmins) {
        if (!desired.has(t.subject_id)) {
          rebac.revoke({
            objectType: "system",
            objectId: SLUGGERS_SYSTEM_ID,
            relation: "app_admin",
            subjectType: "did",
            subjectId: t.subject_id,
          });
        }
      }
      for (const did of desired) {
        rebac.grant(
          {
            objectType: "system",
            objectId: SLUGGERS_SYSTEM_ID,
            relation: "app_admin",
            subjectType: "did",
            subjectId: did,
          },
          operatorDid ?? "system",
        );
      }
    }

    const users = db.select().from(sluggersUsers).all();
    const userById = new Map(users.map((u) => [u.id, u]));

    for (const u of users) {
      if (!u.did) continue;
      const rel =
        u.role === "commissioner" || u.role === "admin"
          ? "commissioner"
          : u.role === "viewer"
            ? "viewer"
            : "manager";
      rebac.grant(
        {
          objectType: "league",
          objectId: slug,
          relation: rel,
          subjectType: "did",
          subjectId: u.did,
        },
        operatorDid ?? "system",
      );
    }

    const teams = db.select().from(sluggersTeams).all();
    for (const team of teams) {
      const teamObjId = String(team.id);
      rebac.grant(
        {
          objectType: "team",
          objectId: teamObjId,
          relation: "league",
          subjectType: "league",
          subjectId: slug,
        },
        operatorDid ?? "system",
      );
      const mgr = userById.get(team.user_id);
      const existingMgrTuples = db
        .select({ subject_id: orbitTuples.subject_id })
        .from(orbitTuples)
        .where(
          and(
            eq(orbitTuples.object_type, "team"),
            eq(orbitTuples.object_id, teamObjId),
            eq(orbitTuples.relation, "manager"),
          ),
        )
        .all();
      for (const t of existingMgrTuples) {
        if (!mgr?.did || t.subject_id !== mgr.did) {
          rebac.revoke({
            objectType: "team",
            objectId: teamObjId,
            relation: "manager",
            subjectType: "did",
            subjectId: t.subject_id,
          });
        }
      }
      if (mgr?.did) {
        rebac.grant(
          {
            objectType: "team",
            objectId: teamObjId,
            relation: "manager",
            subjectType: "did",
            subjectId: mgr.did,
          },
          operatorDid ?? "system",
        );
      }
    }
  }

  function getSeasonOrThrow(seasonId: number) {
    const season = db
      .select()
      .from(sluggersSeasons)
      .where(eq(sluggersSeasons.id, seasonId))
      .get();
    if (!season) {
      failValidation(`Season #${seasonId} not found`);
    }
    return season;
  }

  function getTeamOrThrow(teamId: number) {
    const team = db
      .select()
      .from(sluggersTeams)
      .where(eq(sluggersTeams.id, teamId))
      .get();
    if (!team) {
      failValidation(`Team #${teamId} not found`);
    }
    return team;
  }

  function getDraftEventsForSeason(seasonId: number) {
    const rows = db
      .select()
      .from(sluggersEvents)
      .where(
        and(
          eq(sluggersEvents.season_id, seasonId),
          eq(sluggersEvents.event_type, "draft"),
        ),
      )
      .orderBy(asc(sluggersEvents.id))
      .all();
    return rows
      .map(parseSluggersEventRow)
      .filter(
        (e): e is Extract<NonNullable<typeof e>, { event_type: "draft" }> =>
          e !== null && e.event_type === "draft",
      );
  }

  function computeSnakeDraftUserId(
    seasonId: number,
    pickNumber: number,
  ): number | null {
    const order = db
      .select()
      .from(sluggersUsersSeasons)
      .where(eq(sluggersUsersSeasons.season_id, seasonId))
      .orderBy(asc(sluggersUsersSeasons.drafting_turn))
      .all();
    if (order.length === 0) return null;
    const n = order.length;
    const round0 = Math.floor((pickNumber - 1) / n);
    const offset = (pickNumber - 1) % n;
    const idx = round0 % 2 === 0 ? offset : n - 1 - offset;
    return order[idx]?.user_id ?? null;
  }

  function cancelConflictingPendingTrades(
    seasonId: number,
    movedPlayerIds: readonly number[],
    excludeTradeId: number | null,
    actorUserId: number | null,
  ): number[] {
    if (movedPlayerIds.length === 0) return [];
    const pendingTrades = db
      .select()
      .from(sluggersTrades)
      .where(
        and(
          eq(sluggersTrades.season_id, seasonId),
          eq(sluggersTrades.status, "pending"),
        ),
      )
      .all();
    const movedSet = new Set(movedPlayerIds);
    const cancelledIds: number[] = [];
    const nowIso = new Date(clock()).toISOString();
    for (const tr of pendingTrades) {
      if (excludeTradeId !== null && tr.id === excludeTradeId) continue;
      const tPlayers = db
        .select()
        .from(sluggersTradePlayers)
        .where(eq(sluggersTradePlayers.trade_id, tr.id))
        .all();
      if (tPlayers.some((tp) => movedSet.has(tp.player_id))) {
        db.update(sluggersTrades)
          .set({ status: "cancelled", updated_at: nowIso })
          .where(eq(sluggersTrades.id, tr.id))
          .run();
        appendSluggersEvent(db, {
          season_id: seasonId,
          actor_user_id: actorUserId,
          created_at: nowIso,
          event: {
            event_type: "trade",
            payload: { trade_id: tr.id, action: "cancelled" },
          },
        });
        cancelledIds.push(tr.id);
      }
    }
    return cancelledIds;
  }

  function validateCompleteLineup(teamId: number, seasonId: number) {
    const teamPlayers = db
      .select()
      .from(sluggersPlayers)
      .where(
        and(
          eq(sluggersPlayers.team_id, teamId),
          eq(sluggersPlayers.season_id, seasonId),
        ),
      )
      .all();
    const playerIds = teamPlayers.map((p) => p.id);
    if (playerIds.length < 9) {
      failValidation(
        `Team #${teamId} has only ${playerIds.length} rostered players (needs at least 9 to start a match)`,
      );
    }
    const lineupRows = db
      .select()
      .from(sluggersTeamLineup)
      .where(inArray(sluggersTeamLineup.player_id, playerIds))
      .all();
    const starters = lineupRows.filter(
      (r) => r.batting_order !== null && r.fielding_position !== null,
    );
    if (starters.length !== 9) {
      failValidation(
        `Team #${teamId} needs a complete 9-player starting lineup (currently ${starters.length})`,
      );
    }
    const orders = new Set(starters.map((s) => s.batting_order));
    const positions = new Set(starters.map((s) => s.fielding_position));
    for (let i = 1; i <= 9; i++) {
      if (!orders.has(i)) {
        failValidation(
          `Team #${teamId} lineup is missing batting order slot #${i}`,
        );
      }
    }
    for (const pos of FIELDING_POSITIONS) {
      if (!positions.has(pos)) {
        failValidation(
          `Team #${teamId} lineup is missing fielding position ${pos}`,
        );
      }
    }
    return starters;
  }

  function recomputeSeasonPlayerStats(seasonId: number): void {
    const finishedRegularMatches = db
      .select({ id: sluggersMatches.id })
      .from(sluggersMatches)
      .where(
        and(
          eq(sluggersMatches.season_id, seasonId),
          eq(sluggersMatches.state, "finished"),
        ),
      )
      .all();
    const regularIds = finishedRegularMatches.map((m) => m.id);
    if (regularIds.length === 0) return;

    const allBox = db
      .select()
      .from(sluggersMatchPlayerStats)
      .where(inArray(sluggersMatchPlayerStats.match_id, regularIds))
      .all();
    if (allBox.length === 0) return;

    const byPlayer = new Map<
      number,
      {
        team_id: number | null;
        games_played: number;
        plate_appearances: number;
        hits: number;
        home_runs: number;
        outs: number;
        rbi: number;
        ip_outs: number;
        games_pitched: number;
        strikeouts: number;
        earned_runs: number;
        putouts: number;
        assists: number;
        double_plays: number;
        triple_plays: number;
        errors: number;
      }
    >();

    for (const row of allBox) {
      let acc = byPlayer.get(row.player_id);
      if (!acc) {
        acc = {
          team_id: row.team_id,
          games_played: 0,
          plate_appearances: 0,
          hits: 0,
          home_runs: 0,
          outs: 0,
          rbi: 0,
          ip_outs: 0,
          games_pitched: 0,
          strikeouts: 0,
          earned_runs: 0,
          putouts: 0,
          assists: 0,
          double_plays: 0,
          triple_plays: 0,
          errors: 0,
        };
        byPlayer.set(row.player_id, acc);
      }
      acc.team_id = row.team_id;
      acc.games_played += 1;
      acc.plate_appearances += row.plate_appearances ?? 0;
      acc.hits += row.hits ?? 0;
      acc.home_runs += row.home_runs ?? 0;
      acc.outs += row.outs ?? 0;
      acc.rbi += row.rbi ?? 0;
      const ipOuts =
        (row.innings_pitched_whole ?? 0) * 3 +
        (row.innings_pitched_partial ?? 0);
      if (ipOuts > 0) {
        acc.ip_outs += ipOuts;
        acc.games_pitched += 1;
      }
      acc.strikeouts += row.strikeouts ?? 0;
      acc.earned_runs += row.earned_runs ?? 0;
      acc.putouts += row.putouts ?? 0;
      acc.assists += row.assists ?? 0;
      acc.double_plays += row.double_plays ?? 0;
      acc.triple_plays += row.triple_plays ?? 0;
      acc.errors += row.errors ?? 0;
    }

    for (const [playerId, acc] of byPlayer) {
      const ipWhole = Math.floor(acc.ip_outs / 3);
      const ipPartial = acc.ip_outs % 3;
      db.insert(sluggersSeasonPlayerStats)
        .values({
          season_id: seasonId,
          player_id: playerId,
          team_id: acc.team_id,
          games_played: acc.games_played,
          plate_appearances: acc.plate_appearances,
          hits: acc.hits,
          home_runs: acc.home_runs,
          outs: acc.outs,
          rbi: acc.rbi,
          innings_pitched_whole: ipWhole,
          innings_pitched_partial: ipPartial,
          games_pitched: acc.games_pitched,
          strikeouts: acc.strikeouts,
          earned_runs: acc.earned_runs,
          putouts: acc.putouts,
          assists: acc.assists,
          double_plays: acc.double_plays,
          triple_plays: acc.triple_plays,
          errors: acc.errors,
        })
        .onConflictDoUpdate({
          target: [
            sluggersSeasonPlayerStats.season_id,
            sluggersSeasonPlayerStats.player_id,
          ],
          set: {
            team_id: acc.team_id,
            games_played: acc.games_played,
            plate_appearances: acc.plate_appearances,
            hits: acc.hits,
            home_runs: acc.home_runs,
            outs: acc.outs,
            rbi: acc.rbi,
            innings_pitched_whole: ipWhole,
            innings_pitched_partial: ipPartial,
            games_pitched: acc.games_pitched,
            strikeouts: acc.strikeouts,
            earned_runs: acc.earned_runs,
            putouts: acc.putouts,
            assists: acc.assists,
            double_plays: acc.double_plays,
            triple_plays: acc.triple_plays,
            errors: acc.errors,
          },
        })
        .run();
    }
  }

  // -------------------------------------------------------------------------
  // Manager Operations
  // -------------------------------------------------------------------------

  function updateTeamProfile(
    principal: OrbInvokePrincipal | null,
    raw: z.infer<typeof updateTeamProfileSchema>,
  ) {
    const input = updateTeamProfileSchema.parse(raw);
    const actorDid = requireTeamEdit(principal, input.team_id);
    const team = getTeamOrThrow(input.team_id);
    const season = getSeasonOrThrow(team.season_id);
    if (season.state === "finished") {
      failValidation("Cannot edit team profile after season has finished");
    }
    const color = validateHexColor(input.color);
    if (input.captain_id !== undefined && input.captain_id !== null) {
      const cap = db
        .select()
        .from(sluggersPlayers)
        .where(eq(sluggersPlayers.id, input.captain_id))
        .get();
      if (!cap || cap.team_id !== team.id || cap.season_id !== team.season_id) {
        failValidation(
          `Captain player #${input.captain_id} is not rostered on team #${team.id}`,
        );
      }
    }

    const updateSet: Partial<typeof sluggersTeams.$inferInsert> = {};
    if (input.name !== undefined) updateSet.name = input.name;
    if (input.abbreviation !== undefined)
      updateSet.abbreviation = input.abbreviation;
    if (color !== undefined) updateSet.color = color;
    if (input.captain_id !== undefined) updateSet.captain_id = input.captain_id;
    if (input.looking_for !== undefined)
      updateSet.looking_for = input.looking_for;
    if (input.willing_to_trade !== undefined)
      updateSet.willing_to_trade = input.willing_to_trade;

    if (Object.keys(updateSet).length > 0) {
      db.update(sluggersTeams)
        .set(updateSet)
        .where(eq(sluggersTeams.id, team.id))
        .run();
    }

    if (
      input.looking_for !== undefined ||
      input.willing_to_trade !== undefined
    ) {
      appendSluggersEvent(db, {
        season_id: team.season_id,
        actor_user_id: resolveActorUserId(actorDid),
        created_at: new Date(clock()).toISOString(),
        event: {
          event_type: "trade_preferences_update",
          payload: {
            team_id: team.id,
            looking_for:
              input.looking_for !== undefined
                ? input.looking_for
                : team.looking_for,
            willing_to_trade:
              input.willing_to_trade !== undefined
                ? input.willing_to_trade
                : team.willing_to_trade,
          },
        },
      });
    }

    return getTeamOrThrow(team.id);
  }

  function setTeamLineup(
    principal: OrbInvokePrincipal | null,
    raw: z.infer<typeof setTeamLineupSchema>,
  ) {
    const input = setTeamLineupSchema.parse(raw);
    const actorDid = requireTeamEdit(principal, input.team_id);
    const team = getTeamOrThrow(input.team_id);
    const season = getSeasonOrThrow(team.season_id);
    if (season.state === "finished") {
      failValidation("Cannot edit team lineup after season has finished");
    }

    const roster = db
      .select()
      .from(sluggersPlayers)
      .where(
        and(
          eq(sluggersPlayers.team_id, team.id),
          eq(sluggersPlayers.season_id, team.season_id),
        ),
      )
      .all();
    const rosterIds = new Set(roster.map((p) => p.id));

    const seenPlayers = new Set<number>();
    const seenOrders = new Set<number>();
    const seenPositions = new Set<string>();
    for (const entry of input.entries) {
      if (!rosterIds.has(entry.player_id)) {
        failValidation(
          `Player #${entry.player_id} does not belong to team #${team.id}`,
        );
      }
      if (seenPlayers.has(entry.player_id)) {
        failValidation(`Duplicate player #${entry.player_id} in lineup`);
      }
      seenPlayers.add(entry.player_id);
      if (entry.batting_order !== null) {
        if (seenOrders.has(entry.batting_order)) {
          failValidation(
            `Duplicate batting order slot #${entry.batting_order}`,
          );
        }
        seenOrders.add(entry.batting_order);
      }
      if (entry.fielding_position !== null) {
        if (seenPositions.has(entry.fielding_position)) {
          failValidation(
            `Duplicate fielding position ${entry.fielding_position}`,
          );
        }
        seenPositions.add(entry.fielding_position);
      }
    }

    // Replace lineup for all players on this team
    if (roster.length > 0) {
      db.delete(sluggersTeamLineup)
        .where(
          inArray(
            sluggersTeamLineup.player_id,
            roster.map((p) => p.id),
          ),
        )
        .run();
    }
    for (const entry of input.entries) {
      if (
        entry.batting_order === null &&
        entry.fielding_position === null &&
        !entry.is_starred
      ) {
        continue;
      }
      db.insert(sluggersTeamLineup)
        .values({
          player_id: entry.player_id,
          batting_order: entry.batting_order,
          fielding_position: entry.fielding_position,
          is_starred: entry.is_starred ? 1 : 0,
        })
        .run();
    }

    appendSluggersEvent(db, {
      season_id: team.season_id,
      actor_user_id: resolveActorUserId(actorDid),
      created_at: new Date(clock()).toISOString(),
      event: {
        event_type: "lineup_update",
        payload: { team_id: team.id },
      },
    });

    return { ok: true, team_id: team.id, count: input.entries.length };
  }

  function executeSingleDraftPick(
    seasonId: number,
    teamId: number,
    playerId: number,
    actorUserId: number | null,
    pickNumber: number,
  ) {
    db.update(sluggersPlayers)
      .set({ team_id: teamId })
      .where(eq(sluggersPlayers.id, playerId))
      .run();

    // Prune this drafted player from EVERY manager's private pre-move queue
    db.delete(sluggersDraftPreMoves)
      .where(
        and(
          eq(sluggersDraftPreMoves.season_id, seasonId),
          eq(sluggersDraftPreMoves.player_id, playerId),
        ),
      )
      .run();

    const nextUserId = computeSnakeDraftUserId(seasonId, pickNumber + 1);
    const nowIso = new Date(clock()).toISOString();
    db.update(sluggersSeasons)
      .set({
        current_drafting_user_id: nextUserId,
        draft_timer_started_at: nowIso,
        draft_timer_paused_at: null,
      })
      .where(eq(sluggersSeasons.id, seasonId))
      .run();

    appendSluggersEvent(db, {
      season_id: seasonId,
      actor_user_id: actorUserId,
      created_at: nowIso,
      event: {
        event_type: "draft",
        payload: {
          player_id: playerId,
          team_id: teamId,
          pick_number: pickNumber,
        },
      },
    });

    return {
      pick_number: pickNumber,
      player_id: playerId,
      team_id: teamId,
      next_drafting_user_id: nextUserId,
    };
  }

  function drainPreMoves(
    seasonId: number,
  ): Array<{ pick_number: number; player_id: number; team_id: number }> {
    const autoPicks: Array<{
      pick_number: number;
      player_id: number;
      team_id: number;
    }> = [];
    // Bounded by total players in the season so the cascade always terminates.
    const maxSteps = 250;
    for (let step = 0; step < maxSteps; step++) {
      const season = getSeasonOrThrow(seasonId);
      if (season.state !== "drafting") break;
      const curUserId = season.current_drafting_user_id;
      if (curUserId === null) break;

      const queued = db
        .select()
        .from(sluggersDraftPreMoves)
        .where(
          and(
            eq(sluggersDraftPreMoves.season_id, seasonId),
            eq(sluggersDraftPreMoves.user_id, curUserId),
          ),
        )
        .orderBy(asc(sluggersDraftPreMoves.position))
        .all();
      if (queued.length === 0) break;

      let chosenPlayerId: number | null = null;
      for (const q of queued) {
        const p = db
          .select()
          .from(sluggersPlayers)
          .where(eq(sluggersPlayers.id, q.player_id))
          .get();
        if (!p || p.season_id !== seasonId || p.team_id !== null) {
          // Stale / already-taken pre-move: cleanly prune and check next queued item!
          db.delete(sluggersDraftPreMoves)
            .where(
              and(
                eq(sluggersDraftPreMoves.season_id, seasonId),
                eq(sluggersDraftPreMoves.user_id, curUserId),
                eq(sluggersDraftPreMoves.player_id, q.player_id),
              ),
            )
            .run();
          continue;
        }
        chosenPlayerId = p.id;
        break;
      }

      if (chosenPlayerId === null) break;

      const targetTeam = db
        .select()
        .from(sluggersTeams)
        .where(
          and(
            eq(sluggersTeams.season_id, seasonId),
            eq(sluggersTeams.user_id, curUserId),
          ),
        )
        .get();
      if (!targetTeam) break;

      const pickNumber = getDraftEventsForSeason(seasonId).length + 1;
      const done = executeSingleDraftPick(
        seasonId,
        targetTeam.id,
        chosenPlayerId,
        curUserId,
        pickNumber,
      );
      autoPicks.push({
        pick_number: done.pick_number,
        player_id: done.player_id,
        team_id: done.team_id,
      });
    }
    return autoPicks;
  }

  function makeDraftPick(
    principal: OrbInvokePrincipal | null,
    raw: z.infer<typeof makeDraftPickSchema>,
  ) {
    const input = makeDraftPickSchema.parse(raw);
    const actorDid = requireAuthenticated(principal);
    const season = getSeasonOrThrow(input.season_id);
    if (season.state !== "drafting") {
      failValidation(
        `Draft picks are only allowed during drafting (season is currently ${season.state})`,
      );
    }

    const existingPicks = getDraftEventsForSeason(season.id);
    const pickNumber = existingPicks.length + 1;
    const expectedUserId =
      season.current_drafting_user_id ??
      computeSnakeDraftUserId(season.id, pickNumber);
    if (expectedUserId === null) {
      failValidation("Draft order has not been configured for this season");
    }

    const isCommish =
      isOperator(actorDid) ||
      rebac.check("did", actorDid, "commissioner", "league", getLeagueSlug());
    const actorUserId = resolveActorUserId(actorDid);

    if (!isCommish && actorUserId !== expectedUserId) {
      throw new OrbAuthError("It is not currently your turn to draft");
    }

    const targetTeam = input.team_id
      ? getTeamOrThrow(input.team_id)
      : db
          .select()
          .from(sluggersTeams)
          .where(
            and(
              eq(sluggersTeams.season_id, season.id),
              eq(sluggersTeams.user_id, expectedUserId),
            ),
          )
          .get();

    if (!targetTeam || targetTeam.season_id !== season.id) {
      failValidation("No team found in this season for the drafting manager");
    }
    if (!isCommish && targetTeam.user_id !== expectedUserId) {
      throw new OrbAuthError("You can only draft onto your own team");
    }

    const player = db
      .select()
      .from(sluggersPlayers)
      .where(eq(sluggersPlayers.id, input.player_id))
      .get();
    if (!player || player.season_id !== season.id) {
      failValidation(
        `Player #${input.player_id} not found in season #${season.id}`,
      );
    }
    if (player.team_id !== null) {
      failValidation(`Player "${player.name}" has already been drafted`);
    }

    const picked = executeSingleDraftPick(
      season.id,
      targetTeam.id,
      player.id,
      actorUserId,
      pickNumber,
    );
    const autoPicks = drainPreMoves(season.id);
    const finalSeason = getSeasonOrThrow(season.id);

    return {
      ...picked,
      next_drafting_user_id: finalSeason.current_drafting_user_id,
      auto_picks: autoPicks,
    };
  }

  function getMyPreMoves(
    principal: OrbInvokePrincipal | null,
    raw: z.infer<typeof getMyPreMovesSchema>,
  ): readonly number[] {
    const input = getMyPreMovesSchema.parse(raw);
    const actorDid = requireAuthenticated(principal);
    const actorUserId = resolveActorUserId(actorDid);
    if (actorUserId === null) return [];
    const rows = db
      .select()
      .from(sluggersDraftPreMoves)
      .where(
        and(
          eq(sluggersDraftPreMoves.season_id, input.season_id),
          eq(sluggersDraftPreMoves.user_id, actorUserId),
        ),
      )
      .orderBy(asc(sluggersDraftPreMoves.position))
      .all();
    const out: number[] = [];
    for (const r of rows) {
      const p = db
        .select({ id: sluggersPlayers.id, team_id: sluggersPlayers.team_id })
        .from(sluggersPlayers)
        .where(eq(sluggersPlayers.id, r.player_id))
        .get();
      if (p && p.team_id === null) out.push(p.id);
    }
    return out;
  }

  function setDraftPreMoves(
    principal: OrbInvokePrincipal | null,
    raw: z.infer<typeof setDraftPreMovesSchema>,
  ): { readonly pre_moves: readonly number[] } {
    const input = setDraftPreMovesSchema.parse(raw);
    const actorDid = requireAuthenticated(principal);
    const actorUserId = resolveActorUserId(actorDid);
    if (actorUserId === null) {
      throw new OrbAuthError(
        "Your account is not linked to a manager in this league",
      );
    }
    const season = getSeasonOrThrow(input.season_id);
    if (season.state !== "pre-season" && season.state !== "drafting") {
      failValidation(
        `Pre-moves can only be edited before or during drafting (currently ${season.state})`,
      );
    }

    const seen = new Set<number>();
    const cleanIds: number[] = [];
    for (const pid of input.player_ids) {
      if (seen.has(pid)) continue;
      seen.add(pid);
      const p = db
        .select()
        .from(sluggersPlayers)
        .where(eq(sluggersPlayers.id, pid))
        .get();
      if (!p || p.season_id !== season.id) {
        failValidation(`Player #${pid} not found in season #${season.id}`);
      }
      if (p.team_id !== null) {
        failValidation(`Player "${p.name}" has already been drafted`);
      }
      cleanIds.push(pid);
    }

    db.delete(sluggersDraftPreMoves)
      .where(
        and(
          eq(sluggersDraftPreMoves.season_id, season.id),
          eq(sluggersDraftPreMoves.user_id, actorUserId),
        ),
      )
      .run();

    cleanIds.forEach((pid, idx) => {
      db.insert(sluggersDraftPreMoves)
        .values({
          season_id: season.id,
          user_id: actorUserId,
          player_id: pid,
          position: idx + 1,
        })
        .run();
    });

    return { pre_moves: cleanIds };
  }

  function proposeTrade(
    principal: OrbInvokePrincipal | null,
    raw: z.infer<typeof proposeTradeSchema>,
  ) {
    const input = proposeTradeSchema.parse(raw);
    const actorDid = requireTeamEdit(principal, input.from_team_id);
    const season = getSeasonOrThrow(input.season_id);
    if (season.state !== "playing") {
      failValidation(
        `Trades are only allowed while the season is playing (currently ${season.state})`,
      );
    }

    const fromTeam = getTeamOrThrow(input.from_team_id);
    if (fromTeam.season_id !== season.id) {
      failValidation("Source team is not in this season");
    }
    const toTeam =
      input.to_team_id != null ? getTeamOrThrow(input.to_team_id) : null;
    if (toTeam && toTeam.season_id !== season.id) {
      failValidation("Target team is not in this season");
    }
    if (toTeam && toTeam.id === fromTeam.id) {
      failValidation("Cannot propose a trade with your own team");
    }

    const allowedTeamIds = new Set<number | null>([
      fromTeam.id,
      toTeam ? toTeam.id : null,
    ]);
    const seenPlayerIds = new Set<number>();
    for (const item of input.players) {
      if (seenPlayerIds.has(item.player_id)) {
        failValidation(`Duplicate player #${item.player_id} in trade`);
      }
      seenPlayerIds.add(item.player_id);
      if (
        !allowedTeamIds.has(item.from_team_id) ||
        !allowedTeamIds.has(item.to_team_id)
      ) {
        failValidation(
          `Trade player #${item.player_id} references a team not involved in this trade`,
        );
      }
      if (item.from_team_id === item.to_team_id) {
        failValidation(
          `Trade player #${item.player_id} has identical from_team_id and to_team_id`,
        );
      }
      const player = db
        .select()
        .from(sluggersPlayers)
        .where(eq(sluggersPlayers.id, item.player_id))
        .get();
      if (!player || player.season_id !== season.id) {
        failValidation(
          `Player #${item.player_id} not found in season #${season.id}`,
        );
      }
      if (player.team_id !== item.from_team_id) {
        failValidation(
          `Player "${player.name}" is not currently on the specified source team`,
        );
      }
    }

    const tradeId = nextId(db, sluggersTrades);
    const nowIso = new Date(clock()).toISOString();
    const actorUserId = resolveActorUserId(actorDid);
    const isFreeAgentSwap = toTeam === null;

    db.insert(sluggersTrades)
      .values({
        id: tradeId,
        season_id: season.id,
        week: input.week ?? null,
        from_user_id: fromTeam.user_id,
        to_user_id: toTeam ? toTeam.user_id : null,
        status: isFreeAgentSwap ? "accepted" : "pending",
        note: input.note ?? null,
        created_at: nowIso,
        updated_at: nowIso,
      })
      .run();

    for (const item of input.players) {
      db.insert(sluggersTradePlayers)
        .values({
          trade_id: tradeId,
          player_id: item.player_id,
          from_team_id: item.from_team_id,
          to_team_id: item.to_team_id,
        })
        .run();
    }

    if (isFreeAgentSwap) {
      const movedIds: number[] = [];
      for (const item of input.players) {
        db.update(sluggersPlayers)
          .set({ team_id: item.to_team_id })
          .where(eq(sluggersPlayers.id, item.player_id))
          .run();
        db.delete(sluggersTeamLineup)
          .where(eq(sluggersTeamLineup.player_id, item.player_id))
          .run();
        if (item.from_team_id !== null) {
          db.update(sluggersTeams)
            .set({ captain_id: null })
            .where(
              and(
                eq(sluggersTeams.id, item.from_team_id),
                eq(sluggersTeams.captain_id, item.player_id),
              ),
            )
            .run();
        }
        movedIds.push(item.player_id);
      }
      cancelConflictingPendingTrades(season.id, movedIds, tradeId, actorUserId);
      appendSluggersEvent(db, {
        season_id: season.id,
        actor_user_id: actorUserId,
        created_at: nowIso,
        event: {
          event_type: "trade",
          payload: { trade_id: tradeId, action: "accepted" },
        },
      });
    } else {
      appendSluggersEvent(db, {
        season_id: season.id,
        actor_user_id: actorUserId,
        created_at: nowIso,
        event: {
          event_type: "trade",
          payload: { trade_id: tradeId, action: "proposed" },
        },
      });
    }

    return db
      .select()
      .from(sluggersTrades)
      .where(eq(sluggersTrades.id, tradeId))
      .get()!;
  }

  function respondTrade(
    principal: OrbInvokePrincipal | null,
    raw: z.infer<typeof respondTradeSchema>,
  ) {
    const input = respondTradeSchema.parse(raw);
    const actorDid = requireAuthenticated(principal);
    const trade = db
      .select()
      .from(sluggersTrades)
      .where(eq(sluggersTrades.id, input.trade_id))
      .get();
    if (!trade) {
      failValidation(`Trade #${input.trade_id} not found`);
    }
    const season = getSeasonOrThrow(trade.season_id);
    if (season.state !== "playing") {
      failValidation(
        `Trades cannot be modified while season is ${season.state}`,
      );
    }

    const nextStatus = transitionSluggersTrade(
      trade.status as SluggersTradeState,
      input.action as SluggersTradeEvent,
    );
    if (!nextStatus) {
      failValidation(
        `Cannot ${input.action} trade #${trade.id} from status "${trade.status}"`,
      );
    }

    const isCommish =
      isOperator(actorDid) ||
      rebac.check("did", actorDid, "commissioner", "league", getLeagueSlug());
    const actorUserId = resolveActorUserId(actorDid);

    if (input.action === "accept" || input.action === "deny") {
      if (!isCommish) {
        if (trade.to_user_id === null || actorUserId !== trade.to_user_id) {
          throw new OrbAuthError(
            "Only the trade recipient or a commissioner can accept or deny this trade",
          );
        }
      }
    } else if (input.action === "cancel") {
      if (!isCommish && actorUserId !== trade.from_user_id) {
        throw new OrbAuthError(
          "Only the trade proposer or a commissioner can cancel this trade",
        );
      }
    }

    const nowIso = new Date(clock()).toISOString();

    if (nextStatus === "accepted") {
      const items = db
        .select()
        .from(sluggersTradePlayers)
        .where(eq(sluggersTradePlayers.trade_id, trade.id))
        .all();
      // Re-verify every player's current ownership before mutating
      for (const item of items) {
        const player = db
          .select()
          .from(sluggersPlayers)
          .where(eq(sluggersPlayers.id, item.player_id))
          .get();
        if (!player || player.team_id !== item.from_team_id) {
          failValidation(
            `Trade #${trade.id} is no longer valid: player #${item.player_id} is no longer on team #${item.from_team_id ?? "FA"}`,
          );
        }
      }

      const movedIds: number[] = [];
      for (const item of items) {
        db.update(sluggersPlayers)
          .set({ team_id: item.to_team_id })
          .where(eq(sluggersPlayers.id, item.player_id))
          .run();
        db.delete(sluggersTeamLineup)
          .where(eq(sluggersTeamLineup.player_id, item.player_id))
          .run();
        if (item.from_team_id !== null) {
          db.update(sluggersTeams)
            .set({ captain_id: null })
            .where(
              and(
                eq(sluggersTeams.id, item.from_team_id),
                eq(sluggersTeams.captain_id, item.player_id),
              ),
            )
            .run();
        }
        movedIds.push(item.player_id);
      }

      db.update(sluggersTrades)
        .set({ status: "accepted", updated_at: nowIso })
        .where(eq(sluggersTrades.id, trade.id))
        .run();

      cancelConflictingPendingTrades(
        season.id,
        movedIds,
        trade.id,
        actorUserId,
      );
    } else {
      db.update(sluggersTrades)
        .set({ status: nextStatus, updated_at: nowIso })
        .where(eq(sluggersTrades.id, trade.id))
        .run();
    }

    appendSluggersEvent(db, {
      season_id: season.id,
      actor_user_id: actorUserId,
      created_at: nowIso,
      event: {
        event_type: "trade",
        payload: {
          trade_id: trade.id,
          action: nextStatus === "pending" ? "proposed" : nextStatus,
        },
      },
    });

    return db
      .select()
      .from(sluggersTrades)
      .where(eq(sluggersTrades.id, trade.id))
      .get()!;
  }

  // -------------------------------------------------------------------------
  // Commissioner Operations
  // -------------------------------------------------------------------------

  function createSeason(
    principal: OrbInvokePrincipal | null,
    raw: z.infer<typeof createSeasonSchema>,
  ) {
    const input = createSeasonSchema.parse(raw);
    const actorDid = requireCommissioner(principal);
    const seasonId = input.id ?? nextId(db, sluggersSeasons);
    const existing = db
      .select()
      .from(sluggersSeasons)
      .where(eq(sluggersSeasons.id, seasonId))
      .get();
    if (existing) {
      failValidation(`Season #${seasonId} already exists`);
    }

    db.insert(sluggersSeasons)
      .values({
        id: seasonId,
        state: "pre-season",
        started_at: null,
        ended_at: null,
        current_drafting_user_id: null,
        draft_timer_started_at: null,
        draft_timer_paused_at: null,
        draft_timer_duration: input.draft_timer_duration,
      })
      .run();

    if (input.clone_from_season_id !== undefined) {
      const prevManagers = db
        .select()
        .from(sluggersUsersSeasons)
        .where(eq(sluggersUsersSeasons.season_id, input.clone_from_season_id))
        .orderBy(asc(sluggersUsersSeasons.drafting_turn))
        .all();
      for (const m of prevManagers) {
        db.insert(sluggersUsersSeasons)
          .values({
            user_id: m.user_id,
            season_id: seasonId,
            drafting_turn: m.drafting_turn,
          })
          .run();
      }
      const prevPlayers = db
        .select()
        .from(sluggersPlayers)
        .where(eq(sluggersPlayers.season_id, input.clone_from_season_id))
        .orderBy(asc(sluggersPlayers.sort_position), asc(sluggersPlayers.id))
        .all();
      let pid = nextId(db, sluggersPlayers);
      for (const p of prevPlayers) {
        db.insert(sluggersPlayers)
          .values({
            id: pid++,
            season_id: seasonId,
            name: p.name,
            team_id: null,
            stats_character: p.stats_character,
            sort_position: p.sort_position,
            image_url: p.image_url,
          })
          .run();
      }
    }

    appendSluggersEvent(db, {
      season_id: seasonId,
      actor_user_id: resolveActorUserId(actorDid),
      created_at: new Date(clock()).toISOString(),
      event: {
        event_type: "season_state_change",
        payload: { from_state: null, to_state: "pre-season" },
      },
    });

    return getSeasonOrThrow(seasonId);
  }

  function transitionSeasonState(
    principal: OrbInvokePrincipal | null,
    raw: z.infer<typeof transitionSeasonStateSchema>,
  ) {
    const input = transitionSeasonStateSchema.parse(raw);
    const actorDid = requireCommissioner(principal);
    const season = getSeasonOrThrow(input.season_id);

    const nextState = transitionSluggersSeason(
      season.state as SluggersSeasonState,
      input.event as SluggersSeasonEvent,
    );
    if (!nextState) {
      failValidation(
        `Invalid season transition: ${season.state} --${input.event}--> ?`,
      );
    }

    const nowIso = new Date(clock()).toISOString();
    const updateSet: Partial<typeof sluggersSeasons.$inferInsert> = {
      state: nextState,
    };

    if (input.event === "pause_to_preseason") {
      const picks = getDraftEventsForSeason(season.id);
      if (picks.length > 0) {
        if (!input.confirm_reset_draft) {
          failValidation(
            `Cannot return to pre-season while ${picks.length} draft pick(s) exist (pass confirm_reset_draft: true to reset draft)`,
          );
        }
        const seasonPlayerIds = db
          .select({ id: sluggersPlayers.id })
          .from(sluggersPlayers)
          .where(eq(sluggersPlayers.season_id, season.id))
          .all()
          .map((p) => p.id);
        if (seasonPlayerIds.length > 0) {
          db.delete(sluggersTeamLineup)
            .where(inArray(sluggersTeamLineup.player_id, seasonPlayerIds))
            .run();
        }
        db.update(sluggersTeams)
          .set({ captain_id: null })
          .where(eq(sluggersTeams.season_id, season.id))
          .run();
        db.update(sluggersPlayers)
          .set({ team_id: null })
          .where(eq(sluggersPlayers.season_id, season.id))
          .run();
        db.delete(sluggersEvents)
          .where(
            and(
              eq(sluggersEvents.season_id, season.id),
              eq(sluggersEvents.event_type, "draft"),
            ),
          )
          .run();
      }
      updateSet.current_drafting_user_id = null;
    } else if (input.event === "start_draft") {
      const picks = getDraftEventsForSeason(season.id);
      updateSet.current_drafting_user_id = computeSnakeDraftUserId(
        season.id,
        picks.length + 1,
      );
      updateSet.draft_timer_started_at = nowIso;
      updateSet.draft_timer_paused_at = null;
    } else if (input.event === "start_playing") {
      updateSet.current_drafting_user_id = null;
      if (!season.started_at) updateSet.started_at = nowIso;
    } else if (input.event === "finish_season") {
      updateSet.current_drafting_user_id = null;
      if (!season.ended_at) updateSet.ended_at = nowIso;
    } else if (input.event === "reopen_playing") {
      updateSet.ended_at = null;
    }

    db.update(sluggersSeasons)
      .set(updateSet)
      .where(eq(sluggersSeasons.id, season.id))
      .run();

    appendSluggersEvent(db, {
      season_id: season.id,
      actor_user_id: resolveActorUserId(actorDid),
      created_at: nowIso,
      event: {
        event_type: "season_state_change",
        payload: { from_state: season.state, to_state: nextState },
      },
    });

    return getSeasonOrThrow(season.id);
  }

  function setDraftOrder(
    principal: OrbInvokePrincipal | null,
    raw: z.infer<typeof setDraftOrderSchema>,
  ) {
    const input = setDraftOrderSchema.parse(raw);
    requireCommissioner(principal);
    const season = getSeasonOrThrow(input.season_id);
    if (season.state === "finished" || season.state === "playing") {
      failValidation(`Cannot set draft order while season is ${season.state}`);
    }

    db.delete(sluggersUsersSeasons)
      .where(eq(sluggersUsersSeasons.season_id, season.id))
      .run();
    for (const item of input.order) {
      db.insert(sluggersUsersSeasons)
        .values({
          user_id: item.user_id,
          season_id: season.id,
          drafting_turn: item.drafting_turn,
        })
        .run();
    }

    if (season.state === "drafting") {
      const picks = getDraftEventsForSeason(season.id);
      const nextUserId = computeSnakeDraftUserId(season.id, picks.length + 1);
      db.update(sluggersSeasons)
        .set({ current_drafting_user_id: nextUserId })
        .where(eq(sluggersSeasons.id, season.id))
        .run();
    }

    return { ok: true, season_id: season.id, count: input.order.length };
  }

  function undoLastDraftPick(
    principal: OrbInvokePrincipal | null,
    raw: z.infer<typeof undoLastDraftPickSchema>,
  ) {
    const input = undoLastDraftPickSchema.parse(raw);
    requireCommissioner(principal);
    const season = getSeasonOrThrow(input.season_id);
    if (season.state !== "drafting") {
      failValidation(`Cannot undo draft pick while season is ${season.state}`);
    }

    const picks = getDraftEventsForSeason(season.id);
    if (picks.length === 0) {
      failValidation("No draft picks to undo");
    }
    const lastPick = picks.reduce((max, cur) =>
      cur.payload.pick_number > max.payload.pick_number ? cur : max,
    );

    db.delete(sluggersTeamLineup)
      .where(eq(sluggersTeamLineup.player_id, lastPick.payload.player_id))
      .run();
    db.update(sluggersTeams)
      .set({ captain_id: null })
      .where(
        and(
          eq(sluggersTeams.id, lastPick.payload.team_id),
          eq(sluggersTeams.captain_id, lastPick.payload.player_id),
        ),
      )
      .run();
    db.update(sluggersPlayers)
      .set({ team_id: null })
      .where(eq(sluggersPlayers.id, lastPick.payload.player_id))
      .run();
    db.delete(sluggersEvents).where(eq(sluggersEvents.id, lastPick.id)).run();

    const restoredUserId = computeSnakeDraftUserId(
      season.id,
      lastPick.payload.pick_number,
    );
    db.update(sluggersSeasons)
      .set({ current_drafting_user_id: restoredUserId })
      .where(eq(sluggersSeasons.id, season.id))
      .run();

    return {
      undone_pick_number: lastPick.payload.pick_number,
      player_id: lastPick.payload.player_id,
      restored_drafting_user_id: restoredUserId,
    };
  }

  function controlDraftTimer(
    principal: OrbInvokePrincipal | null,
    raw: z.infer<typeof controlDraftTimerSchema>,
  ) {
    const input = controlDraftTimerSchema.parse(raw);
    requireCommissioner(principal);
    const season = getSeasonOrThrow(input.season_id);
    if (season.state !== "drafting") {
      failValidation(
        `Draft timer can only be controlled during drafting (currently ${season.state})`,
      );
    }
    const nowMs = clock();
    const nowIso = new Date(nowMs).toISOString();

    if (input.action === "pause") {
      if (!season.draft_timer_paused_at) {
        db.update(sluggersSeasons)
          .set({ draft_timer_paused_at: nowIso })
          .where(eq(sluggersSeasons.id, season.id))
          .run();
      }
    } else if (input.action === "resume") {
      if (season.draft_timer_paused_at && season.draft_timer_started_at) {
        const pausedMs = nowMs - Date.parse(season.draft_timer_paused_at);
        const shiftedStart = new Date(
          Date.parse(season.draft_timer_started_at) + Math.max(0, pausedMs),
        ).toISOString();
        db.update(sluggersSeasons)
          .set({
            draft_timer_started_at: shiftedStart,
            draft_timer_paused_at: null,
          })
          .where(eq(sluggersSeasons.id, season.id))
          .run();
      } else {
        db.update(sluggersSeasons)
          .set({
            draft_timer_started_at: season.draft_timer_started_at ?? nowIso,
            draft_timer_paused_at: null,
          })
          .where(eq(sluggersSeasons.id, season.id))
          .run();
      }
    } else if (input.action === "reset") {
      db.update(sluggersSeasons)
        .set({
          draft_timer_started_at: nowIso,
          draft_timer_paused_at: null,
        })
        .where(eq(sluggersSeasons.id, season.id))
        .run();
    }

    return getSeasonOrThrow(season.id);
  }

  function toggleDraftStar(
    principal: OrbInvokePrincipal | null,
    raw: z.infer<typeof toggleDraftStarSchema>,
  ) {
    const input = toggleDraftStarSchema.parse(raw);
    const player = db
      .select()
      .from(sluggersPlayers)
      .where(eq(sluggersPlayers.id, input.player_id))
      .get();
    if (!player || player.team_id === null) {
      failValidation(`Drafted player #${input.player_id} not found`);
    }
    requireTeamEdit(principal, player.team_id);
    const season = getSeasonOrThrow(player.season_id);
    if (season.state === "finished") {
      failValidation("Cannot toggle star after season has finished");
    }
    const existing = db
      .select()
      .from(sluggersTeamLineup)
      .where(eq(sluggersTeamLineup.player_id, player.id))
      .get();
    const nextStarred = existing?.is_starred === 1 ? 0 : 1;
    if (existing) {
      db.update(sluggersTeamLineup)
        .set({ is_starred: nextStarred })
        .where(eq(sluggersTeamLineup.player_id, player.id))
        .run();
    } else {
      db.insert(sluggersTeamLineup)
        .values({
          player_id: player.id,
          batting_order: null,
          fielding_position: null,
          is_starred: nextStarred,
        })
        .run();
    }
    return { player_id: player.id, is_starred: nextStarred === 1 };
  }

  function upsertConference(
    principal: OrbInvokePrincipal | null,
    raw: z.infer<typeof upsertConferenceSchema>,
  ) {
    const input = upsertConferenceSchema.parse(raw);
    requireCommissioner(principal);
    const season = getSeasonOrThrow(input.season_id);
    if (season.state === "finished") {
      failValidation("Cannot modify conferences in a finished season");
    }
    const color = validateHexColor(input.color) ?? null;
    const id = input.id ?? nextId(db, sluggersConferences);
    db.insert(sluggersConferences)
      .values({ id, season_id: season.id, name: input.name, color })
      .onConflictDoUpdate({
        target: sluggersConferences.id,
        set: { season_id: season.id, name: input.name, color },
      })
      .run();
    return db
      .select()
      .from(sluggersConferences)
      .where(eq(sluggersConferences.id, id))
      .get()!;
  }

  function deleteConference(
    principal: OrbInvokePrincipal | null,
    raw: z.infer<typeof deleteConferenceSchema>,
  ) {
    const input = deleteConferenceSchema.parse(raw);
    requireCommissioner(principal);
    db.delete(sluggersConferences)
      .where(eq(sluggersConferences.id, input.id))
      .run();
    return { deleted: true, id: input.id };
  }

  function upsertLocation(
    principal: OrbInvokePrincipal | null,
    raw: z.infer<typeof upsertLocationSchema>,
  ) {
    const input = upsertLocationSchema.parse(raw);
    requireCommissioner(principal);
    const id = input.id ?? nextId(db, sluggersMatchLocations);
    db.insert(sluggersMatchLocations)
      .values({ id, name: input.name })
      .onConflictDoUpdate({
        target: sluggersMatchLocations.id,
        set: { name: input.name },
      })
      .run();
    return db
      .select()
      .from(sluggersMatchLocations)
      .where(eq(sluggersMatchLocations.id, id))
      .get()!;
  }

  function upsertLeagueUser(
    principal: OrbInvokePrincipal | null,
    raw: z.infer<typeof upsertLeagueUserSchema>,
  ) {
    const input = upsertLeagueUserSchema.parse(raw);
    requireCommissioner(principal);
    const id = input.id ?? nextId(db, sluggersUsers);
    const did = input.did?.trim() || null;
    db.insert(sluggersUsers)
      .values({ id, name: input.name, role: input.role, did })
      .onConflictDoUpdate({
        target: sluggersUsers.id,
        set: { name: input.name, role: input.role, did },
      })
      .run();
    syncLeagueRebac();
    return db
      .select()
      .from(sluggersUsers)
      .where(eq(sluggersUsers.id, id))
      .get()!;
  }

  function upsertTeam(
    principal: OrbInvokePrincipal | null,
    raw: z.infer<typeof upsertTeamSchema>,
  ) {
    const input = upsertTeamSchema.parse(raw);
    requireCommissioner(principal);
    const season = getSeasonOrThrow(input.season_id);
    if (season.state === "finished") {
      failValidation("Cannot modify teams in a finished season");
    }
    const color = validateHexColor(input.color) ?? null;
    const id = input.id ?? nextId(db, sluggersTeams);
    const existing = db
      .select()
      .from(sluggersTeams)
      .where(eq(sluggersTeams.id, id))
      .get();

    db.insert(sluggersTeams)
      .values({
        id,
        season_id: season.id,
        name: input.name,
        abbreviation: input.abbreviation,
        user_id: input.user_id,
        color,
        conference_id: input.conference_id ?? null,
        captain_id: input.captain_id ?? existing?.captain_id ?? null,
        final_rank: input.final_rank ?? existing?.final_rank ?? null,
        looking_for: existing?.looking_for ?? null,
        willing_to_trade: existing?.willing_to_trade ?? null,
      })
      .onConflictDoUpdate({
        target: sluggersTeams.id,
        set: {
          season_id: season.id,
          name: input.name,
          abbreviation: input.abbreviation,
          user_id: input.user_id,
          color,
          conference_id: input.conference_id ?? null,
          ...(input.captain_id !== undefined
            ? { captain_id: input.captain_id }
            : {}),
          ...(input.final_rank !== undefined
            ? { final_rank: input.final_rank }
            : {}),
        },
      })
      .run();
    syncLeagueRebac();
    return getTeamOrThrow(id);
  }

  function deleteTeam(
    principal: OrbInvokePrincipal | null,
    raw: z.infer<typeof deleteTeamSchema>,
  ) {
    const input = deleteTeamSchema.parse(raw);
    requireCommissioner(principal);
    const team = getTeamOrThrow(input.id);
    const season = getSeasonOrThrow(team.season_id);
    if (season.state === "finished") {
      failValidation("Cannot delete teams in a finished season");
    }
    db.delete(sluggersTeams).where(eq(sluggersTeams.id, input.id)).run();
    return { deleted: true, id: input.id };
  }

  function upsertPlayer(
    principal: OrbInvokePrincipal | null,
    raw: z.infer<typeof upsertPlayerSchema>,
  ) {
    const input = upsertPlayerSchema.parse(raw);
    const actorDid = requireCommissioner(principal);
    const season = getSeasonOrThrow(input.season_id);
    if (season.state === "finished") {
      failValidation("Cannot modify players in a finished season");
    }
    const id = input.id ?? nextId(db, sluggersPlayers);
    const existing = db
      .select()
      .from(sluggersPlayers)
      .where(eq(sluggersPlayers.id, id))
      .get();
    const newTeamId =
      input.team_id !== undefined ? input.team_id : (existing?.team_id ?? null);

    if (newTeamId !== null) {
      const t = getTeamOrThrow(newTeamId);
      if (t.season_id !== season.id) {
        failValidation(`Team #${newTeamId} is not in season #${season.id}`);
      }
    }

    db.insert(sluggersPlayers)
      .values({
        id,
        season_id: season.id,
        name: input.name,
        team_id: newTeamId,
        stats_character: input.stats_character ?? null,
        sort_position: input.sort_position,
        image_url: input.image_url ?? null,
      })
      .onConflictDoUpdate({
        target: sluggersPlayers.id,
        set: {
          season_id: season.id,
          name: input.name,
          team_id: newTeamId,
          stats_character: input.stats_character ?? null,
          sort_position: input.sort_position,
          image_url: input.image_url ?? null,
        },
      })
      .run();

    if (existing && existing.team_id !== newTeamId) {
      db.delete(sluggersTeamLineup)
        .where(eq(sluggersTeamLineup.player_id, id))
        .run();
      if (existing.team_id !== null) {
        db.update(sluggersTeams)
          .set({ captain_id: null })
          .where(
            and(
              eq(sluggersTeams.id, existing.team_id),
              eq(sluggersTeams.captain_id, id),
            ),
          )
          .run();
      }
      const actorUserId = resolveActorUserId(actorDid);
      cancelConflictingPendingTrades(season.id, [id], null, actorUserId);
      appendSluggersEvent(db, {
        season_id: season.id,
        actor_user_id: actorUserId,
        created_at: new Date(clock()).toISOString(),
        event: {
          event_type: "roster_edit",
          payload: {
            player_id: id,
            team_id: newTeamId,
            summary: `${input.name} moved to ${newTeamId ? `team #${newTeamId}` : "Free Agents"}`,
          },
        },
      });
    }

    return db
      .select()
      .from(sluggersPlayers)
      .where(eq(sluggersPlayers.id, id))
      .get()!;
  }

  function upsertCharacterStats(
    principal: OrbInvokePrincipal | null,
    raw: z.infer<typeof upsertCharacterStatsSchema>,
  ) {
    const input = upsertCharacterStatsSchema.parse(raw);
    requireCommissioner(principal);
    db.insert(sluggersStats)
      .values(input)
      .onConflictDoUpdate({
        target: sluggersStats.character,
        set: input,
      })
      .run();
    return db
      .select()
      .from(sluggersStats)
      .where(eq(sluggersStats.character, input.character))
      .get()!;
  }

  function setCharacterChemistry(
    principal: OrbInvokePrincipal | null,
    raw: z.infer<typeof setCharacterChemistrySchema>,
  ) {
    const input = setCharacterChemistrySchema.parse(raw);
    requireCommissioner(principal);
    if (input.character1 === input.character2) {
      failValidation("Cannot set chemistry between a character and themselves");
    }
    const [c1, c2] =
      input.character1 < input.character2
        ? [input.character1, input.character2]
        : [input.character2, input.character1];

    // Remove any legacy reversed pair as well
    db.delete(sluggersChemistry)
      .where(
        and(
          eq(sluggersChemistry.character1, c2),
          eq(sluggersChemistry.character2, c1),
        ),
      )
      .run();

    if (input.relationship === "neutral") {
      db.delete(sluggersChemistry)
        .where(
          and(
            eq(sluggersChemistry.character1, c1),
            eq(sluggersChemistry.character2, c2),
          ),
        )
        .run();
      return {
        character1: c1,
        character2: c2,
        relationship: "neutral" as const,
      };
    }

    db.insert(sluggersChemistry)
      .values({
        character1: c1,
        character2: c2,
        relationship: input.relationship,
      })
      .onConflictDoUpdate({
        target: [sluggersChemistry.character1, sluggersChemistry.character2],
        set: { relationship: input.relationship },
      })
      .run();
    return { character1: c1, character2: c2, relationship: input.relationship };
  }

  function upsertMatchDay(
    principal: OrbInvokePrincipal | null,
    raw: z.infer<typeof upsertMatchDaySchema>,
  ) {
    const input = upsertMatchDaySchema.parse(raw);
    requireCommissioner(principal);
    const season = getSeasonOrThrow(input.season_id);
    if (season.state === "finished") {
      failValidation("Cannot modify match days in a finished season");
    }
    const id = input.id ?? nextId(db, sluggersMatchDays);
    db.insert(sluggersMatchDays)
      .values({
        id,
        season_id: season.id,
        name: input.name ?? null,
        date: input.date ?? null,
        order_in_season: input.order_in_season ?? null,
      })
      .onConflictDoUpdate({
        target: sluggersMatchDays.id,
        set: {
          season_id: season.id,
          name: input.name ?? null,
          date: input.date ?? null,
          order_in_season: input.order_in_season ?? null,
        },
      })
      .run();
    return db
      .select()
      .from(sluggersMatchDays)
      .where(eq(sluggersMatchDays.id, id))
      .get()!;
  }

  function upsertMatch(
    principal: OrbInvokePrincipal | null,
    raw: z.infer<typeof upsertMatchSchema>,
  ) {
    const input = upsertMatchSchema.parse(raw);
    requireCommissioner(principal);
    const season = getSeasonOrThrow(input.season_id);
    if (season.state !== "playing") {
      failValidation(
        `Matches can only be scheduled while season is playing (currently ${season.state})`,
      );
    }
    if (input.team_a_id === input.team_b_id) {
      failValidation("A match must be between two different teams");
    }
    const teamA = getTeamOrThrow(input.team_a_id);
    const teamB = getTeamOrThrow(input.team_b_id);
    if (teamA.season_id !== season.id || teamB.season_id !== season.id) {
      failValidation("Both teams must belong to this season");
    }
    const videoUrl = validateHttpUrl(input.video_url) ?? null;
    const id = input.id ?? nextId(db, sluggersMatches);
    const existing = db
      .select()
      .from(sluggersMatches)
      .where(eq(sluggersMatches.id, id))
      .get();

    db.insert(sluggersMatches)
      .values({
        id,
        season_id: season.id,
        match_day_id: input.match_day_id ?? null,
        order_in_day: input.order_in_day ?? null,
        stage: input.stage ?? "regular",
        label: input.label ?? null,
        team_a_id: input.team_a_id,
        team_b_id: input.team_b_id,
        location_id: input.location_id ?? null,
        state: existing?.state ?? "upcoming",
        scheduled_date: input.scheduled_date ?? null,
        team_a_score: existing?.team_a_score ?? null,
        team_b_score: existing?.team_b_score ?? null,
        video_url: videoUrl,
      })
      .onConflictDoUpdate({
        target: sluggersMatches.id,
        set: {
          season_id: season.id,
          match_day_id: input.match_day_id ?? null,
          order_in_day: input.order_in_day ?? null,
          stage: input.stage ?? "regular",
          label: input.label ?? null,
          team_a_id: input.team_a_id,
          team_b_id: input.team_b_id,
          location_id: input.location_id ?? null,
          scheduled_date: input.scheduled_date ?? null,
          video_url: videoUrl,
        },
      })
      .run();

    return db
      .select()
      .from(sluggersMatches)
      .where(eq(sluggersMatches.id, id))
      .get()!;
  }

  function transitionMatchState(
    principal: OrbInvokePrincipal | null,
    raw: z.infer<typeof transitionMatchStateSchema>,
  ) {
    const input = transitionMatchStateSchema.parse(raw);
    const actorDid = requireCommissioner(principal);
    let match = db
      .select()
      .from(sluggersMatches)
      .where(eq(sluggersMatches.id, input.match_id))
      .get();
    if (!match) {
      failValidation(`Match #${input.match_id} not found`);
    }
    const season = getSeasonOrThrow(match.season_id);
    if (season.state !== "playing") {
      failValidation(
        `Match state cannot change while season is ${season.state}`,
      );
    }

    // Convenience 1-step offline scoring: upcoming -> live -> finished
    if (
      input.event === "finish_match" &&
      match.state === "upcoming" &&
      input.allow_atomic_start
    ) {
      transitionMatchState(principal, {
        match_id: match.id,
        event: "start_match",
        confirm_discard_stats: false,
        allow_atomic_start: false,
      });
      match = db
        .select()
        .from(sluggersMatches)
        .where(eq(sluggersMatches.id, match.id))
        .get()!;
    }

    const nextState = transitionSluggersMatch(
      match.state as SluggersMatchState,
      input.event as SluggersMatchEvent,
    );
    if (!nextState) {
      failValidation(
        `Invalid match transition: ${match.state} --${input.event}--> ?`,
      );
    }

    const nowIso = new Date(clock()).toISOString();
    const actorUserId = resolveActorUserId(actorDid);

    if (input.event === "start_match") {
      const lineupA = validateCompleteLineup(match.team_a_id, match.season_id);
      const lineupB = validateCompleteLineup(match.team_b_id, match.season_id);

      db.delete(sluggersMatchBattingOrders)
        .where(eq(sluggersMatchBattingOrders.match_id, match.id))
        .run();
      for (const row of lineupA) {
        db.insert(sluggersMatchBattingOrders)
          .values({
            match_id: match.id,
            team_id: match.team_a_id,
            player_id: row.player_id,
            batting_order: row.batting_order!,
            fielding_position: row.fielding_position,
            is_starred: row.is_starred,
          })
          .run();
      }
      for (const row of lineupB) {
        db.insert(sluggersMatchBattingOrders)
          .values({
            match_id: match.id,
            team_id: match.team_b_id,
            player_id: row.player_id,
            batting_order: row.batting_order!,
            fielding_position: row.fielding_position,
            is_starred: row.is_starred,
          })
          .run();
      }
      db.update(sluggersMatches)
        .set({ state: "live" })
        .where(eq(sluggersMatches.id, match.id))
        .run();
    } else if (input.event === "revert_upcoming") {
      const boxCount =
        db
          .select({ c: sql<number>`count(*)` })
          .from(sluggersMatchPlayerStats)
          .where(eq(sluggersMatchPlayerStats.match_id, match.id))
          .get()?.c ?? 0;
      if (boxCount > 0 && !input.confirm_discard_stats) {
        failValidation(
          `Match #${match.id} has ${boxCount} box-score row(s); pass confirm_discard_stats: true to revert to upcoming`,
        );
      }
      db.delete(sluggersMatchPlayerStats)
        .where(eq(sluggersMatchPlayerStats.match_id, match.id))
        .run();
      db.delete(sluggersMatchBattingOrders)
        .where(eq(sluggersMatchBattingOrders.match_id, match.id))
        .run();
      db.update(sluggersMatches)
        .set({ state: "upcoming", team_a_score: null, team_b_score: null })
        .where(eq(sluggersMatches.id, match.id))
        .run();
    } else if (input.event === "finish_match") {
      const scoreA = input.team_a_score ?? match.team_a_score;
      const scoreB = input.team_b_score ?? match.team_b_score;
      if (
        scoreA === null ||
        scoreA === undefined ||
        scoreB === null ||
        scoreB === undefined
      ) {
        failValidation(
          "Both team_a_score and team_b_score are required to finish a match",
        );
      }
      db.update(sluggersMatches)
        .set({
          state: "finished",
          team_a_score: scoreA,
          team_b_score: scoreB,
        })
        .where(eq(sluggersMatches.id, match.id))
        .run();
      recomputeSeasonPlayerStats(match.season_id);
    } else if (input.event === "reopen_live") {
      db.update(sluggersMatches)
        .set({ state: "live" })
        .where(eq(sluggersMatches.id, match.id))
        .run();
    }

    appendSluggersEvent(db, {
      season_id: match.season_id,
      actor_user_id: actorUserId,
      created_at: nowIso,
      event: {
        event_type: "match_state_change",
        payload: {
          match_id: match.id,
          from_state: match.state,
          to_state: nextState,
        },
      },
    });

    return db
      .select()
      .from(sluggersMatches)
      .where(eq(sluggersMatches.id, match.id))
      .get()!;
  }

  function recordMatchBoxScore(
    principal: OrbInvokePrincipal | null,
    raw: z.infer<typeof recordMatchBoxScoreSchema>,
  ) {
    const input = recordMatchBoxScoreSchema.parse(raw);
    requireCommissioner(principal);
    const match = db
      .select()
      .from(sluggersMatches)
      .where(eq(sluggersMatches.id, input.match_id))
      .get();
    if (!match) {
      failValidation(`Match #${input.match_id} not found`);
    }
    if (match.state !== "live") {
      failValidation(
        `Box scores can only be recorded while match is live (currently ${match.state})`,
      );
    }
    for (const row of input.stats) {
      if (row.team_id !== match.team_a_id && row.team_id !== match.team_b_id) {
        failValidation(
          `Team #${row.team_id} is not participating in match #${match.id}`,
        );
      }
      db.insert(sluggersMatchPlayerStats)
        .values({
          match_id: match.id,
          player_id: row.player_id,
          team_id: row.team_id,
          plate_appearances: row.plate_appearances ?? null,
          hits: row.hits ?? null,
          home_runs: row.home_runs ?? null,
          outs: row.outs ?? null,
          rbi: row.rbi ?? null,
          innings_pitched_whole: row.innings_pitched_whole ?? null,
          innings_pitched_partial: row.innings_pitched_partial ?? null,
          strikeouts: row.strikeouts ?? null,
          earned_runs: row.earned_runs ?? null,
          putouts: row.putouts ?? null,
          assists: row.assists ?? null,
          double_plays: row.double_plays ?? null,
          triple_plays: row.triple_plays ?? null,
          errors: row.errors ?? null,
        })
        .onConflictDoUpdate({
          target: [
            sluggersMatchPlayerStats.match_id,
            sluggersMatchPlayerStats.player_id,
          ],
          set: {
            team_id: row.team_id,
            plate_appearances: row.plate_appearances ?? null,
            hits: row.hits ?? null,
            home_runs: row.home_runs ?? null,
            outs: row.outs ?? null,
            rbi: row.rbi ?? null,
            innings_pitched_whole: row.innings_pitched_whole ?? null,
            innings_pitched_partial: row.innings_pitched_partial ?? null,
            strikeouts: row.strikeouts ?? null,
            earned_runs: row.earned_runs ?? null,
            putouts: row.putouts ?? null,
            assists: row.assists ?? null,
            double_plays: row.double_plays ?? null,
            triple_plays: row.triple_plays ?? null,
            errors: row.errors ?? null,
          },
        })
        .run();
    }
    return { ok: true, match_id: match.id, recorded: input.stats.length };
  }

  function deleteMatch(
    principal: OrbInvokePrincipal | null,
    raw: z.infer<typeof deleteMatchSchema>,
  ) {
    const input = deleteMatchSchema.parse(raw);
    requireCommissioner(principal);
    const match = db
      .select()
      .from(sluggersMatches)
      .where(eq(sluggersMatches.id, input.match_id))
      .get();
    if (!match) {
      failValidation(`Match #${input.match_id} not found`);
    }
    const season = getSeasonOrThrow(match.season_id);
    if (season.state === "finished") {
      failValidation("Cannot delete matches in a finished season");
    }
    db.delete(sluggersMatches).where(eq(sluggersMatches.id, match.id)).run();
    return { deleted: true, match_id: match.id };
  }

  function syncAppAdmins(
    principal: OrbInvokePrincipal | null,
    raw: z.infer<typeof syncAppAdminsSchema>,
  ) {
    const input = syncAppAdminsSchema.parse(raw);
    requireOperator(principal);
    syncLeagueRebac(input.dids);
    return { ok: true, count: input.dids.length };
  }

  return {
    checkCanViewLeague,
    requireOperator,
    requireCommissioner,
    requireTeamEdit,
    syncLeagueRebac,
    updateTeamProfile,
    setTeamLineup,
    makeDraftPick,
    proposeTrade,
    respondTrade,
    createSeason,
    transitionSeasonState,
    setDraftOrder,
    undoLastDraftPick,
    controlDraftTimer,
    toggleDraftStar,
    getMyPreMoves,
    setDraftPreMoves,
    upsertConference,
    deleteConference,
    upsertLocation,
    upsertLeagueUser,
    upsertTeam,
    deleteTeam,
    upsertPlayer,
    upsertCharacterStats,
    setCharacterChemistry,
    upsertMatchDay,
    upsertMatch,
    transitionMatchState,
    recordMatchBoxScore,
    deleteMatch,
    syncAppAdmins,
  };
}
