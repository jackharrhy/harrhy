import type {
  DraftCharacterStats,
  SluggersDraftState,
  UserDraftPresence,
} from "../../client/sluggers/types.ts";
import type { SluggersLeagueArchive } from "../../orbs/sluggers/store.ts";

export function buildDraftBootPayload(args: {
  readonly archive: SluggersLeagueArchive;
  readonly basePath: string;
  readonly actorUserId: number | null;
  readonly isCommissioner: boolean;
  readonly presence?: readonly UserDraftPresence[];
  readonly myPreMoves?: readonly number[];
}): SluggersDraftState | null {
  const season = args.archive.seasons[0];
  if (!season) return null;
  const userById = new Map(args.archive.users.map((u) => [u.id, u.name]));
  const draftOrder = args.archive.usersSeasons
    .filter((us) => us.season_id === season.id)
    .toSorted((a, b) => a.drafting_turn - b.drafting_turn)
    .map((us) => ({
      user_id: us.user_id,
      user_name: userById.get(us.user_id) ?? `User #${us.user_id}`,
      drafting_turn: us.drafting_turn,
    }));

  const picks = args.archive.typedEvents
    .filter(
      (ev): ev is Extract<typeof ev, { event_type: "draft" }> =>
        ev.event_type === "draft",
    )
    .map((ev) => ({
      id: ev.id,
      pick_number: ev.payload.pick_number,
      player_id: ev.payload.player_id,
      team_id: ev.payload.team_id,
      created_at: ev.created_at,
    }))
    .toSorted((a, b) => b.pick_number - a.pick_number);

  const statsByChar: Record<string, DraftCharacterStats> = {};
  for (const s of args.archive.stats) {
    statsByChar[s.character] = {
      character_class: s.character_class,
      captain: s.captain,
      throwing_arm: s.throwing_arm,
      batting_stance: s.batting_stance,
      ability: s.ability,
      hitting_trajectory: s.hitting_trajectory,
      batting_css: s.batting_css,
      pitching_css: s.pitching_css,
      fielding_css: s.fielding_css,
      speed_css: s.speed_css,
      slap_hit_contact_size: s.slap_hit_contact_size,
      charge_hit_contact_size: s.charge_hit_contact_size,
      slap_hit_power: s.slap_hit_power,
      charge_hit_power: s.charge_hit_power,
      speed: s.speed,
      fielding: s.fielding,
      fastball_speed: s.fastball_speed,
      curveball_speed: s.curveball_speed,
      stamina: s.stamina,
    };
  }

  return {
    basePath: args.basePath,
    season: {
      id: season.id,
      state: season.state,
      current_drafting_user_id: season.current_drafting_user_id,
      draft_timer_started_at: season.draft_timer_started_at,
      draft_timer_paused_at: season.draft_timer_paused_at,
      draft_timer_duration: season.draft_timer_duration,
    },
    actorUserId: args.actorUserId,
    isCommissioner: args.isCommissioner,
    serverNow: Date.now(),
    users: args.archive.users.map((u) => ({ id: u.id, name: u.name })),
    draftOrder,
    teams: args.archive.teams.map((t) => ({
      id: t.id,
      name: t.name,
      abbreviation: t.abbreviation,
      color: t.color,
      user_id: t.user_id,
      captain_id: t.captain_id,
    })),
    players: args.archive.players.map((p) => ({
      id: p.id,
      name: p.name,
      team_id: p.team_id,
      stats_character: p.stats_character,
      sort_position: p.sort_position,
      image_url: p.image_url,
    })),
    starredPlayerIds: args.archive.teamLineup
      .filter((l) => l.is_starred === 1)
      .map((l) => l.player_id),
    statsByChar,
    chemistry: args.archive.chemistry.map((c) => ({
      character1: c.character1,
      character2: c.character2,
      relationship: c.relationship,
    })),
    picks,
    presence: args.presence ?? [],
    myPreMoves: args.myPreMoves ?? [],
  };
}
