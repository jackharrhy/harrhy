interface DraftUser {
  readonly id: number;
  readonly name: string;
}

export interface DraftOrderEntry {
  readonly user_id: number;
  readonly user_name: string;
  readonly drafting_turn: number;
}

export interface DraftTeam {
  readonly id: number;
  readonly name: string;
  readonly abbreviation: string;
  readonly color: string | null;
  readonly user_id: number;
  readonly captain_id: number | null;
}

export interface DraftPlayer {
  readonly id: number;
  readonly name: string;
  readonly team_id: number | null;
  readonly stats_character: string | null;
  readonly sort_position: number;
  readonly image_url: string | null;
}

export interface DraftCharacterStats {
  readonly character_class: string;
  readonly captain: number;
  readonly throwing_arm: string;
  readonly batting_stance: string;
  readonly ability: string;
  readonly hitting_trajectory: string;
  readonly batting_css: number;
  readonly pitching_css: number;
  readonly fielding_css: number;
  readonly speed_css: number;
  readonly slap_hit_contact_size: number;
  readonly charge_hit_contact_size: number;
  readonly slap_hit_power: number;
  readonly charge_hit_power: number;
  readonly speed: number;
  readonly fielding: number;
  readonly fastball_speed: number;
  readonly curveball_speed: number;
  readonly stamina: number;
}

export interface DraftChemistryPair {
  readonly character1: string;
  readonly character2: string;
  readonly relationship: string;
}

export interface DraftPickItem {
  readonly id: number;
  readonly pick_number: number;
  readonly player_id: number;
  readonly team_id: number;
  readonly created_at: string;
}

export interface UserDraftPresence {
  readonly userId: number;
  readonly userName: string;
  readonly color: string | null;
  readonly hoverPlayerId: number | null;
  readonly selectPlayerId: number | null;
  readonly updatedAt: number;
}

export interface SluggersDraftState {
  readonly basePath: string;
  readonly season: {
    readonly id: number;
    readonly state: string;
    readonly current_drafting_user_id: number | null;
    readonly draft_timer_started_at: string | null;
    readonly draft_timer_paused_at: string | null;
    readonly draft_timer_duration: number;
  };
  readonly actorUserId: number | null;
  readonly isCommissioner: boolean;
  readonly serverNow: number;
  readonly users: readonly DraftUser[];
  readonly draftOrder: readonly DraftOrderEntry[];
  readonly teams: readonly DraftTeam[];
  readonly players: readonly DraftPlayer[];
  readonly starredPlayerIds: readonly number[];
  readonly statsByChar: Readonly<Record<string, DraftCharacterStats>>;
  readonly chemistry: readonly DraftChemistryPair[];
  readonly picks: readonly DraftPickItem[];
  readonly presence: readonly UserDraftPresence[];
  /** Strictly private to the signed-in manager; never includes other users' queues. */
  readonly myPreMoves: readonly number[];
}

export function headshotUrl(imgUrl: string | null | undefined): string | null {
  if (!imgUrl) return null;
  const clean = imgUrl.replace(/^\/+/, "");
  if (clean.startsWith("http://") || clean.startsWith("https://")) return clean;
  if (clean.startsWith("images/players/sideview/right/")) {
    return `/${clean.replace("images/players/sideview/right/", "images/players/headshots/")}`;
  }
  if (clean.startsWith("images/")) return `/${clean}`;
  return `/images/players/headshots/${clean}`;
}

export function playerInitials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0])
      .join("")
      .toUpperCase() || "?"
  );
}

export function computeSnakeQueue(
  order: readonly DraftOrderEntry[],
  picksMade: number,
  currentDraftingUserId: number | null,
  limit = 12,
): ReadonlyArray<
  DraftOrderEntry & { readonly pickNumber: number; readonly isCurrent: boolean }
> {
  if (order.length === 0) return [];
  const round0 = Math.floor(picksMade / order.length);
  const curRound = round0 % 2 === 0 ? [...order] : [...order].toReversed();
  const curIdx = curRound.findIndex((x) => x.user_id === currentDraftingUserId);
  const remCur = curIdx >= 0 ? curRound.slice(curIdx) : curRound;
  const nextRound =
    (round0 + 1) % 2 === 0 ? [...order] : [...order].toReversed();
  return [...remCur, ...nextRound].slice(0, limit).map((entry, idx) => ({
    ...entry,
    pickNumber: picksMade + idx + 1,
    isCurrent: idx === 0 && entry.user_id === currentDraftingUserId,
  }));
}

export function computeChemistryWithTeam(
  statsCharacter: string | null,
  teamPlayers: readonly DraftPlayer[],
  chemistry: readonly DraftChemistryPair[],
): {
  readonly positive: readonly string[];
  readonly negative: readonly string[];
} {
  const positive: string[] = [];
  const negative: string[] = [];
  if (!statsCharacter) return { positive, negative };
  for (const mate of teamPlayers) {
    if (!mate.stats_character) continue;
    const rel = chemistry.find(
      (c) =>
        (c.character1 === statsCharacter &&
          c.character2 === mate.stats_character) ||
        (c.character2 === statsCharacter &&
          c.character1 === mate.stats_character),
    );
    if (!rel) continue;
    if (rel.relationship === "positive") positive.push(mate.name);
    else if (rel.relationship === "negative") negative.push(mate.name);
  }
  return { positive, negative };
}
