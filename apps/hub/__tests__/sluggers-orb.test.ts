import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createNodeSqlStorage, OrbAuthError } from "@harrhy/orbit";
import { createSluggersDirectoryStore } from "../src/orbs/sluggers/directory-store.ts";
import {
  historicalSluggersExportSchema,
  type HistoricalSluggersExport,
} from "../src/orbs/sluggers/importer.ts";
import { createSluggersStore } from "../src/orbs/sluggers/store.ts";

const FIXTURE_EXPORT: HistoricalSluggersExport =
  historicalSluggersExportSchema.parse({
    league_slug: "lil-slug-crew",
    league_name: "Lil' Slug Crew",
    visibility: "public",
    users: [
      { id: 1, name: "Jack", role: "admin" },
      { id: 2, name: "Michael", role: "user" },
    ],
    seasons: [
      {
        id: 1,
        state: "playing",
        current_drafting_user_id: null,
        draft_timer_started_at: null,
        draft_timer_paused_at: null,
        draft_timer_duration: 120,
      },
    ],
    users_seasons: [
      { user_id: 1, season_id: 1, drafting_turn: 1 },
      { user_id: 2, season_id: 1, drafting_turn: 2 },
    ],
    conferences: [{ id: 1, name: "East", color: "#2563eb", season_id: 1 }],
    teams: [
      {
        id: 1,
        name: "Shamrocks",
        color: "#16a34a",
        user_id: 1,
        abbreviation: "SHM",
        captain_id: 10,
        conference_id: 1,
      },
      {
        id: 2,
        name: "Guards",
        color: "#dc2626",
        user_id: 2,
        abbreviation: "GRD",
        captain_id: 11,
        conference_id: 1,
      },
    ],
    stats: [
      {
        character: "Mario",
        character_class: "Balanced",
        captain: true,
        throwing_arm: "Right",
        batting_stance: "Right",
        ability: "Enlarge",
        weight: 5,
        hitting_trajectory: "Medium",
        slap_hit_contact_size: 7,
        charge_hit_contact_size: 6,
        slap_hit_power: 7,
        charge_hit_power: 7,
        bunting: 6,
        speed: 7,
        throwing_speed: 6,
        fielding: 7,
        curveball_speed: 6,
        fastball_speed: 7,
        curve: 6,
        stamina: 6,
        pitching_css: 6,
        batting_css: 7,
        fielding_css: 6,
        speed_css: 7,
      },
      // Custom Mii character tuned by Michael
      {
        character: "Mii (Michael Custom)",
        character_class: "Power",
        captain: false,
        throwing_arm: "Left",
        batting_stance: "Left",
        ability: "Super Jump",
        weight: 6,
        hitting_trajectory: "High",
        slap_hit_contact_size: 5,
        charge_hit_contact_size: 8,
        slap_hit_power: 6,
        charge_hit_power: 9,
        bunting: 4,
        speed: 6,
        throwing_speed: 8,
        fielding: 5,
        curveball_speed: 5,
        fastball_speed: 8,
        curve: 4,
        stamina: 7,
        pitching_css: 7,
        batting_css: 9,
        fielding_css: 5,
        speed_css: 6,
      },
    ],
    chemistry: [
      {
        character1: "Mario",
        character2: "Mii (Michael Custom)",
        relationship: "positive",
      },
    ],
    players: [
      {
        id: 10,
        name: "Mario",
        team_id: 1,
        stats_character: "Mario",
        sort_position: 1,
      },
      {
        id: 11,
        name: "Michael Mii",
        team_id: 2,
        stats_character: "Mii (Michael Custom)",
        sort_position: 2,
      },
    ],
    team_lineup: [
      {
        player_id: 10,
        fielding_position: "SS",
        batting_order: 1,
        is_starred: true,
      },
      {
        player_id: 11,
        fielding_position: "P",
        batting_order: 1,
        is_starred: false,
      },
    ],
    match_days: [
      {
        id: 1,
        name: "Opening Day",
        date: "2026-06-01T18:00:00Z",
        order_in_season: 1,
        season_id: 1,
      },
    ],
    match_locations: [{ id: 1, name: "Mario Stadium" }],
    matches: [
      {
        id: 100,
        match_day_id: 1,
        order_in_day: 1,
        team_a_id: 1,
        team_b_id: 2,
        location_id: 1,
        state: "finished",
        scheduled_date: "2026-06-01T18:00:00Z",
        team_a_score: 5,
        team_b_score: 3,
      },
      {
        id: 101,
        match_day_id: 1,
        order_in_day: 2,
        team_a_id: 2,
        team_b_id: 1,
        location_id: 1,
        state: "upcoming",
        scheduled_date: "2026-06-08T18:00:00Z",
        team_a_score: null,
        team_b_score: null,
      },
    ],
    // Frozen match appearance keeps Mario at P even though current team_lineup has SS
    match_batting_orders: [
      {
        match_id: 100,
        team_id: 1,
        player_id: 10,
        batting_order: 1,
        fielding_position: "P",
        is_starred: true,
      },
    ],
    // Unknown stats stay null (never coerced to 0)
    match_player_stats: [
      {
        match_id: 100,
        player_id: 10,
        team_id: 1,
        plate_appearances: 4,
        hits: 2,
        home_runs: 1,
        outs: 2,
        rbi: 3,
        innings_pitched_whole: null,
        innings_pitched_partial: null,
        strikeouts: null,
        earned_runs: null,
        putouts: 1,
        assists: 0,
        double_plays: 0,
        triple_plays: 0,
        errors: 0,
      },
    ],
    events: [
      {
        id: 1,
        event_type: "draft",
        season_id: 1,
        created_at: "2026-05-20T18:00:00Z",
      },
    ],
    event_draft: [{ event_id: 1, player_id: 10, team_id: 1, pick_number: 1 }],
    trades: [],
    trade_players: [],
  });

test("SluggersOrb imports historical archive idempotently, preserves custom Mii stats & frozen match lineups, and enforces ReBAC", async () => {
  const store = await createSluggersStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { operatorDid: "did:plc:jack" },
  );

  // Anonymous & non-operator cannot mutate
  await assert.rejects(
    () => store.invoke("importHistoricalArchive", FIXTURE_EXPORT, null),
    OrbAuthError,
  );
  await assert.rejects(
    () =>
      store.invoke("importHistoricalArchive", FIXTURE_EXPORT, {
        did: "did:plc:stranger",
        handle: "stranger",
      }),
    OrbAuthError,
  );

  // Operator import succeeds and is idempotent
  const report1 = (await store.invoke(
    "importHistoricalArchive",
    FIXTURE_EXPORT,
    { did: "did:plc:jack", handle: "harrhy" },
  )) as {
    counts: { players: number; stats: number };
    missingStatsCharacters: string[];
  };
  assert.equal(report1.counts.players, 2);
  assert.equal(report1.counts.stats, 2);
  assert.deepEqual(report1.missingStatsCharacters, []);

  const report2 = store.importHistoricalArchive(FIXTURE_EXPORT);
  assert.equal(report2.counts.players, 2);

  // Public read queries succeed without auth
  const summary = await store.invoke("summary", {}, null);
  assert.equal((summary as { counts: { teams: number } }).counts.teams, 2);

  const archive = store.readArchive();
  // Custom Mii character stats preserved
  const miiStat = archive.stats.find(
    (s) => s.character === "Mii (Michael Custom)",
  );
  assert.ok(miiStat);
  assert.equal(miiStat.charge_hit_power, 9);

  // Frozen match batting order stays distinct from current team_lineup
  assert.equal(archive.teamLineup[0]?.fielding_position, "SS");
  assert.equal(archive.matchBattingOrders[0]?.fielding_position, "P");

  // Unknown stats remain null, explicit 0 stays 0
  assert.equal(archive.matchPlayerStats[0]?.innings_pitched_whole, null);
  assert.equal(archive.matchPlayerStats[0]?.assists, 0);

  // Standings computed only from finished matches
  assert.equal(archive.standings[0]?.name, "Shamrocks");
  assert.equal(archive.standings[0]?.wins, 1);
  assert.equal(archive.standings[0]?.gamesPlayed, 1);
});

test("SluggersOrb isolates separate per-league DO stores cleanly", async () => {
  const leagueA = await createSluggersStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { leagueSlug: "league-a" },
  );
  const leagueB = await createSluggersStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { leagueSlug: "league-b" },
  );

  leagueA.importHistoricalArchive({
    ...FIXTURE_EXPORT,
    league_slug: "league-a",
    league_name: "League A",
  });
  leagueB.importHistoricalArchive({
    ...FIXTURE_EXPORT,
    league_slug: "league-b",
    league_name: "League B",
    teams: [
      {
        id: 1,
        season_id: 1,
        name: "Shamrocks",
        color: "#000000",
        user_id: 1,
        abbreviation: "SHM",
        captain_id: null,
        conference_id: null,
        final_rank: null,
        looking_for: null,
        willing_to_trade: null,
      },
    ],
    players: FIXTURE_EXPORT.players.filter((p) => p.team_id === 1),
    team_lineup: [],
    match_batting_orders: [],
    match_player_stats: [],
    matches: [],
    trades: [],
    trade_players: [],
    events: [],
    event_draft: [],
    event_season_state_change: [],
    event_match_state_change: [],
    event_trade: [],
  });

  assert.equal(leagueA.summary().leagueName, "League A");
  assert.equal(leagueA.summary().counts.teams, 2);
  assert.equal(leagueB.summary().leagueName, "League B");
  assert.equal(leagueB.summary().counts.teams, 1);
});

test("Real newport historical export imports cleanly when SLUGGERS_EXPORT_PATH is provided", async (t) => {
  const exportPath = process.env.SLUGGERS_EXPORT_PATH;
  if (!exportPath) {
    t.skip("Set SLUGGERS_EXPORT_PATH to verify against a real Postgres export");
    return;
  }
  const rawJson = JSON.parse(await readFile(exportPath, "utf8"));
  const store = await createSluggersStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { leagueSlug: "lil-slug-crew" },
  );
  const report = store.importHistoricalArchive(rawJson);
  assert.equal(report.missingStatsCharacters.length, 0);
  assert.ok(report.counts.players >= 100);
  assert.ok(report.counts.stats >= 90);
  assert.ok(report.counts.matches >= 50);
  assert.ok(report.counts.matchBattingOrders >= 500);
});

test("SluggersDirectoryOrb enforces operator-only league creation, commissioner self-service invites, and strict cross-league isolation", async () => {
  const dir = await createSluggersDirectoryStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { operatorDid: "did:plc:jack" },
  );

  // Non-operator cannot create a league
  assert.throws(
    () =>
      dir.createLeague(
        { slug: "rogue-league", name: "Rogue", visibility: "private" },
        "did:plc:michael",
      ),
    OrbAuthError,
  );

  // Reserved slugs are rejected
  assert.throws(() =>
    dir.createLeague(
      { slug: "invite", name: "Bad", visibility: "public" },
      "did:plc:jack",
    ),
  );

  // Operator creates two private leagues and assigns Michael as commissioner of league-a only
  dir.createLeague(
    {
      slug: "league-a",
      name: "League A",
      visibility: "private",
      commissionerDid: "did:plc:michael",
      commissionerHandle: "michael",
    },
    "did:plc:jack",
  );
  dir.createLeague(
    { slug: "league-b", name: "League B", visibility: "private" },
    "did:plc:jack",
  );

  // Michael (commissioner of league-a) can mint invites for league-a without operator help
  const inviteA = dir.createInvite(
    { leagueSlug: "league-a", role: "manager" },
    "did:plc:michael",
  );
  assert.equal(inviteA.league_slug, "league-a");

  // Michael CANNOT mint invites for league-b
  assert.throws(
    () =>
      dir.createInvite(
        { leagueSlug: "league-b", role: "manager" },
        "did:plc:michael",
      ),
    OrbAuthError,
  );

  // Existing auth.harrhy.xyz user (e.g. a 4orm user) claims league-a invite
  const claimed = dir.claimInvite(inviteA.code, "did:plc:luther", "luther");
  assert.equal(claimed.league.slug, "league-a");
  assert.equal(claimed.membership.role, "manager");

  // Luther can view league-a, CANNOT view private league-b, and CANNOT mint invites
  assert.equal(dir.canViewLeague("league-a", "did:plc:luther"), true);
  assert.equal(dir.canViewLeague("league-b", "did:plc:luther"), false);
  assert.equal(dir.getRole("league-b", "did:plc:luther"), null);
  assert.throws(
    () =>
      dir.createInvite(
        { leagueSlug: "league-a", role: "viewer" },
        "did:plc:luther",
      ),
    OrbAuthError,
  );
});

test("SluggersOrb full lifecycle + adversarial ReBAC, draft, trade double-spend, frozen lineups & private-league gating", async () => {
  const OP = { did: "did:plc:jack", handle: "harrhy" };
  const APP_ADMIN = { did: "did:plc:michael", handle: "michael" };
  const ALICE = { did: "did:plc:alice", handle: "alice" };
  const BOB = { did: "did:plc:bob", handle: "bob" };
  const OUTSIDER = { did: "did:plc:mallory", handle: "mallory" };

  // 1. Directory app_admin delegation & non-escalation
  const dir = await createSluggersDirectoryStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { operatorDid: OP.did },
  );
  // Non-operator cannot grant app_admin
  assert.throws(
    () => dir.grantSluggersAppAdmin(OUTSIDER.did, APP_ADMIN.did),
    OrbAuthError,
  );
  dir.grantSluggersAppAdmin(APP_ADMIN.did, OP.did);
  assert.equal(dir.isAppAdmin(APP_ADMIN.did), true);
  assert.deepEqual(dir.listSluggersAppAdmins(), [APP_ADMIN.did]);
  // Delegated app_admin can create leagues, CANNOT grant app_admin to others
  const lg = dir.createLeague(
    { slug: "private-cup", name: "Private Cup", visibility: "private" },
    APP_ADMIN.did,
  );
  assert.equal(lg.slug, "private-cup");
  assert.throws(
    () => dir.grantSluggersAppAdmin(OUTSIDER.did, APP_ADMIN.did),
    OrbAuthError,
  );

  // 2. Per-league SluggersOrb with private visibility
  const store = await createSluggersStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { leagueSlug: "private-cup", operatorDid: OP.did },
  );
  store.updateLeagueMeta({
    slug: "private-cup",
    name: "Private Cup",
    visibility: "private",
  });
  await store.invoke("syncAppAdmins", { dids: [APP_ADMIN.did] }, OP);

  // Private league blocks anonymous & non-member archive/summary reads
  await assert.rejects(() => store.invoke("summary", {}, null), OrbAuthError);
  await assert.rejects(
    () => store.invoke("archive", {}, OUTSIDER),
    OrbAuthError,
  );
  // Delegated app_admin CAN read & manage the private league
  const adminSummary = (await store.invoke("summary", {}, APP_ADMIN)) as {
    leagueSlug: string;
  };
  assert.equal(adminSummary.leagueSlug, "private-cup");

  // 3. Setup season 1, 2 managers, 2 teams, 20 free-agent players
  const s1 = (await store.invoke(
    "createSeason",
    { draft_timer_duration: 90 },
    APP_ADMIN,
  )) as { id: number; state: string };
  assert.equal(s1.id, 1);
  assert.equal(s1.state, "pre-season");

  const uAlice = (await store.invoke(
    "upsertLeagueUser",
    { name: "Alice", role: "manager", did: ALICE.did },
    APP_ADMIN,
  )) as { id: number };
  const uBob = (await store.invoke(
    "upsertLeagueUser",
    { name: "Bob", role: "manager", did: BOB.did },
    APP_ADMIN,
  )) as { id: number };

  const teamA = (await store.invoke(
    "upsertTeam",
    {
      season_id: 1,
      name: "Alice Aces",
      abbreviation: "ALC",
      user_id: uAlice.id,
      color: "#112233",
    },
    APP_ADMIN,
  )) as { id: number };
  const teamB = (await store.invoke(
    "upsertTeam",
    {
      season_id: 1,
      name: "Bob Bombers",
      abbreviation: "BOB",
      user_id: uBob.id,
      color: "#332211",
    },
    APP_ADMIN,
  )) as { id: number };

  const playerIds: number[] = [];
  for (let i = 1; i <= 20; i++) {
    const p = (await store.invoke(
      "upsertPlayer",
      {
        season_id: 1,
        name: `Slugger ${i}`,
        team_id: null,
        sort_position: i,
      },
      APP_ADMIN,
    )) as { id: number };
    playerIds.push(p.id);
  }

  // Manager cannot propose trades in pre-season
  await assert.rejects(() =>
    store.invoke(
      "proposeTrade",
      {
        season_id: 1,
        from_team_id: teamA.id,
        to_team_id: null,
        players: [
          {
            player_id: playerIds[0]!,
            from_team_id: null,
            to_team_id: teamA.id,
          },
        ],
      },
      ALICE,
    ),
  );

  // 4. Snake draft order + turn enforcement + undo + pause_to_preseason guard
  await store.invoke(
    "setDraftOrder",
    {
      season_id: 1,
      order: [
        { user_id: uAlice.id, drafting_turn: 1 },
        { user_id: uBob.id, drafting_turn: 2 },
      ],
    },
    APP_ADMIN,
  );
  await store.invoke(
    "transitionSeasonState",
    { season_id: 1, event: "start_draft" },
    APP_ADMIN,
  );

  // Out-of-turn Bob is rejected on pick #1
  await assert.rejects(
    () =>
      store.invoke(
        "makeDraftPick",
        { season_id: 1, player_id: playerIds[0]! },
        BOB,
      ),
    OrbAuthError,
  );
  // Pick #1: Alice -> next is Bob
  const pick1 = (await store.invoke(
    "makeDraftPick",
    { season_id: 1, player_id: playerIds[0]! },
    ALICE,
  )) as { pick_number: number; next_drafting_user_id: number };
  assert.equal(pick1.pick_number, 1);
  assert.equal(pick1.next_drafting_user_id, uBob.id);

  // Already-drafted player rejected
  await assert.rejects(() =>
    store.invoke(
      "makeDraftPick",
      { season_id: 1, player_id: playerIds[0]! },
      BOB,
    ),
  );

  // pause_to_preseason rejected while picks exist unless confirm_reset_draft: true
  await assert.rejects(() =>
    store.invoke(
      "transitionSeasonState",
      { season_id: 1, event: "pause_to_preseason" },
      APP_ADMIN,
    ),
  );

  // Pick #2: Bob -> snake round 2 reverses, so next is STILL Bob!
  const pick2 = (await store.invoke(
    "makeDraftPick",
    { season_id: 1, player_id: playerIds[1]! },
    BOB,
  )) as { pick_number: number; next_drafting_user_id: number };
  assert.equal(pick2.pick_number, 2);
  assert.equal(pick2.next_drafting_user_id, uBob.id);

  // Undo pick #2 restores Bob's turn and frees playerIds[1]
  const undone = (await store.invoke(
    "undoLastDraftPick",
    { season_id: 1 },
    APP_ADMIN,
  )) as { undone_pick_number: number; restored_drafting_user_id: number };
  assert.equal(undone.undone_pick_number, 2);
  assert.equal(undone.restored_drafting_user_id, uBob.id);

  // Draft 17 more players (total 18: 9 for Team A, 9 for Team B; 2 remain FAs)
  for (let i = 1; i < 18; i++) {
    const cur = store.readArchive().seasons[0]!.current_drafting_user_id;
    const actor = cur === uAlice.id ? ALICE : BOB;
    await store.invoke(
      "makeDraftPick",
      { season_id: 1, player_id: playerIds[i]! },
      actor,
    );
  }

  // Transition to playing
  await store.invoke(
    "transitionSeasonState",
    { season_id: 1, event: "start_playing" },
    APP_ADMIN,
  );
  // Draft pick rejected during playing
  await assert.rejects(() =>
    store.invoke(
      "makeDraftPick",
      { season_id: 1, player_id: playerIds[18]! },
      ALICE,
    ),
  );

  // 5. Team profile & cross-team ReBAC isolation
  const teamAPlayers = store
    .readArchive()
    .players.filter((p) => p.team_id === teamA.id);
  const teamBPlayers = store
    .readArchive()
    .players.filter((p) => p.team_id === teamB.id);
  assert.equal(teamAPlayers.length, 9);
  assert.equal(teamBPlayers.length, 9);

  // Alice can edit Team A, CANNOT edit Team B
  await store.invoke(
    "updateTeamProfile",
    {
      team_id: teamA.id,
      name: "Alice All-Stars",
      color: "#2244aa",
      captain_id: teamAPlayers[0]!.id,
    },
    ALICE,
  );
  await assert.rejects(
    () =>
      store.invoke(
        "updateTeamProfile",
        { team_id: teamB.id, name: "Hijacked" },
        ALICE,
      ),
    OrbAuthError,
  );
  // Bad hex color rejected
  await assert.rejects(() =>
    store.invoke(
      "updateTeamProfile",
      { team_id: teamA.id, color: "not-a-hex" },
      ALICE,
    ),
  );
  // Cross-team player injection into Team A's lineup rejected
  await assert.rejects(() =>
    store.invoke(
      "setTeamLineup",
      {
        team_id: teamA.id,
        entries: [
          {
            player_id: teamBPlayers[0]!.id,
            batting_order: 1,
            fielding_position: "P",
            is_starred: false,
          },
        ],
      },
      ALICE,
    ),
  );

  // Set full 9-man lineups for both teams
  const POS = ["P", "C", "1B", "2B", "3B", "SS", "LF", "CF", "RF"] as const;
  await store.invoke(
    "setTeamLineup",
    {
      team_id: teamA.id,
      entries: teamAPlayers.map((p, idx) => ({
        player_id: p.id,
        batting_order: idx + 1,
        fielding_position: POS[idx]!,
        is_starred: idx === 0,
      })),
    },
    ALICE,
  );

  // 6. Match lifecycle: reject bad video_url, reject start_match when Team B has no lineup
  await assert.rejects(() =>
    store.invoke(
      "upsertMatch",
      {
        season_id: 1,
        team_a_id: teamA.id,
        team_b_id: teamB.id,
        video_url: "javascript:alert(1)",
      },
      APP_ADMIN,
    ),
  );
  const match = (await store.invoke(
    "upsertMatch",
    {
      season_id: 1,
      team_a_id: teamA.id,
      team_b_id: teamB.id,
      video_url: "https://youtu.be/dQw4w9WgXcQ",
    },
    APP_ADMIN,
  )) as { id: number; state: string };
  assert.equal(match.state, "upcoming");

  // start_match rejects because Team B has < 9 lineup
  await assert.rejects(() =>
    store.invoke(
      "transitionMatchState",
      { match_id: match.id, event: "start_match" },
      APP_ADMIN,
    ),
  );
  // Box score rejected while upcoming
  await assert.rejects(() =>
    store.invoke(
      "recordMatchBoxScore",
      {
        match_id: match.id,
        stats: [{ player_id: teamAPlayers[0]!.id, team_id: teamA.id, hits: 2 }],
      },
      APP_ADMIN,
    ),
  );

  // Set Team B's 9-man lineup, then start match -> freezes 18 batting order rows
  await store.invoke(
    "setTeamLineup",
    {
      team_id: teamB.id,
      entries: teamBPlayers.map((p, idx) => ({
        player_id: p.id,
        batting_order: idx + 1,
        fielding_position: POS[idx]!,
        is_starred: false,
      })),
    },
    BOB,
  );
  await store.invoke(
    "transitionMatchState",
    { match_id: match.id, event: "start_match" },
    APP_ADMIN,
  );
  assert.equal(store.readArchive().matchBattingOrders.length, 18);

  // Record box score while live, then finish match -> recomputes season_player_stats
  await store.invoke(
    "recordMatchBoxScore",
    {
      match_id: match.id,
      stats: [
        {
          player_id: teamAPlayers[0]!.id,
          team_id: teamA.id,
          plate_appearances: 4,
          hits: 3,
          home_runs: 1,
          rbi: 2,
        },
      ],
    },
    APP_ADMIN,
  );
  await store.invoke(
    "transitionMatchState",
    {
      match_id: match.id,
      event: "finish_match",
      team_a_score: 6,
      team_b_score: 3,
    },
    APP_ADMIN,
  );
  const sStats = store
    .readArchive()
    .seasonPlayerStats.find((s) => s.player_id === teamAPlayers[0]!.id);
  assert.equal(sStats?.hits, 3);
  assert.equal(sStats?.home_runs, 1);

  // 7. Trade double-spend protection & frozen lineup immutability
  const t1 = (await store.invoke(
    "proposeTrade",
    {
      season_id: 1,
      from_team_id: teamA.id,
      to_team_id: teamB.id,
      players: [
        {
          player_id: teamAPlayers[0]!.id,
          from_team_id: teamA.id,
          to_team_id: teamB.id,
        },
        {
          player_id: teamBPlayers[0]!.id,
          from_team_id: teamB.id,
          to_team_id: teamA.id,
        },
      ],
    },
    ALICE,
  )) as { id: number; status: string };
  const t2 = (await store.invoke(
    "proposeTrade",
    {
      season_id: 1,
      from_team_id: teamA.id,
      to_team_id: teamB.id,
      players: [
        {
          player_id: teamAPlayers[0]!.id,
          from_team_id: teamA.id,
          to_team_id: teamB.id,
        },
        {
          player_id: teamBPlayers[1]!.id,
          from_team_id: teamB.id,
          to_team_id: teamA.id,
        },
      ],
    },
    ALICE,
  )) as { id: number; status: string };

  // Proposer Alice CANNOT self-accept
  await assert.rejects(
    () =>
      store.invoke(
        "respondTrade",
        { trade_id: t1.id, action: "accept" },
        ALICE,
      ),
    OrbAuthError,
  );
  // Recipient Bob accepts t1 -> moves players, clears captain & lineup, auto-cancels t2!
  await store.invoke(
    "respondTrade",
    { trade_id: t1.id, action: "accept" },
    BOB,
  );
  // Double-accept t1 rejected (terminal state)
  await assert.rejects(() =>
    store.invoke("respondTrade", { trade_id: t1.id, action: "accept" }, BOB),
  );
  const archAfterTrade = store.readArchive();
  assert.equal(
    archAfterTrade.trades.find((t) => t.id === t2.id)?.status,
    "cancelled",
  );
  // Captain cleared on Team A when teamAPlayers[0] was traded away
  assert.equal(
    archAfterTrade.teams.find((t) => t.id === teamA.id)?.captain_id,
    null,
  );
  // Frozen match batting order for finished match #1 was NOT mutated by the trade!
  assert.equal(
    archAfterTrade.matchBattingOrders.find(
      (b) => b.match_id === match.id && b.player_id === teamAPlayers[0]!.id,
    )?.team_id,
    teamA.id,
  );

  // 8. Finish season -> blocks further team edits & match reopens
  await store.invoke(
    "transitionSeasonState",
    { season_id: 1, event: "finish_season" },
    APP_ADMIN,
  );
  await assert.rejects(() =>
    store.invoke(
      "updateTeamProfile",
      { team_id: teamA.id, name: "Too Late" },
      ALICE,
    ),
  );
  await assert.rejects(() =>
    store.invoke(
      "transitionMatchState",
      { match_id: match.id, event: "reopen_live" },
      APP_ADMIN,
    ),
  );
});

test("SluggersOrb chess pre-move queue: multi-turn cascade, stolen-pick skip, empty drain, and strict privacy", async () => {
  const OP = { did: "did:plc:jack", handle: "harrhy" };
  const ALICE = { did: "did:plc:alice", handle: "alice" };
  const BOB = { did: "did:plc:bob", handle: "bob" };

  const store = await createSluggersStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { leagueSlug: "premove-cup", operatorDid: OP.did },
  );
  await store.invoke("createSeason", { draft_timer_duration: 120 }, OP);
  const uAlice = (await store.invoke(
    "upsertLeagueUser",
    { name: "Alice", role: "manager", did: ALICE.did },
    OP,
  )) as { id: number };
  const uBob = (await store.invoke(
    "upsertLeagueUser",
    { name: "Bob", role: "manager", did: BOB.did },
    OP,
  )) as { id: number };
  const teamA = (await store.invoke(
    "upsertTeam",
    {
      season_id: 1,
      name: "Alice Aces",
      abbreviation: "ALC",
      user_id: uAlice.id,
    },
    OP,
  )) as { id: number };
  const teamB = (await store.invoke(
    "upsertTeam",
    {
      season_id: 1,
      name: "Bob Bombers",
      abbreviation: "BOB",
      user_id: uBob.id,
    },
    OP,
  )) as { id: number };
  const pids: number[] = [];
  for (let i = 1; i <= 10; i++) {
    const p = (await store.invoke(
      "upsertPlayer",
      { season_id: 1, name: `P${i}`, team_id: null, sort_position: i },
      OP,
    )) as { id: number };
    pids.push(p.id);
  }
  await store.invoke(
    "setDraftOrder",
    {
      season_id: 1,
      order: [
        { user_id: uAlice.id, drafting_turn: 1 },
        { user_id: uBob.id, drafting_turn: 2 },
      ],
    },
    OP,
  );
  await store.invoke(
    "transitionSeasonState",
    { season_id: 1, event: "start_draft" },
    OP,
  );

  // Privacy: unauthenticated rejected; Alice & Bob only see their own queues
  await assert.rejects(
    () => store.invoke("getMyPreMoves", { season_id: 1 }, null),
    OrbAuthError,
  );
  await store.invoke(
    "setDraftPreMoves",
    { season_id: 1, player_ids: [pids[1]!, pids[2]!, pids[4]!] },
    BOB,
  );
  await store.invoke(
    "setDraftPreMoves",
    { season_id: 1, player_ids: [pids[3]!] },
    ALICE,
  );
  assert.deepEqual(
    await store.invoke("getMyPreMoves", { season_id: 1 }, ALICE),
    [pids[3]!],
  );
  assert.deepEqual(await store.invoke("getMyPreMoves", { season_id: 1 }, BOB), [
    pids[1]!,
    pids[2]!,
    pids[4]!,
  ]);

  // Case 1: Stolen pick + multi-turn snake cascade!
  // Alice drafts pids[1] (Bob's #1 pre-move!) on Pick #1:
  //   - Pick #2 (Bob): skips stolen pids[1], auto-drafts pids[2]!
  //   - Pick #3 (Bob, snake round 2!): auto-drafts pids[4]!
  //   - Pick #4 (Alice, snake round 2): auto-drafts pids[3]!
  //   - Lands cleanly on Pick #5 (Alice on the clock, both queues empty)!
  const res1 = (await store.invoke(
    "makeDraftPick",
    { season_id: 1, player_id: pids[1]! },
    ALICE,
  )) as {
    pick_number: number;
    next_drafting_user_id: number;
    auto_picks: Array<{
      pick_number: number;
      player_id: number;
      team_id: number;
    }>;
  };
  assert.equal(res1.pick_number, 1);
  assert.equal(res1.auto_picks.length, 3);
  assert.deepEqual(res1.auto_picks, [
    { pick_number: 2, player_id: pids[2]!, team_id: teamB.id },
    { pick_number: 3, player_id: pids[4]!, team_id: teamB.id },
    { pick_number: 4, player_id: pids[3]!, team_id: teamA.id },
  ]);
  assert.equal(res1.next_drafting_user_id, uAlice.id);
  assert.deepEqual(
    await store.invoke("getMyPreMoves", { season_id: 1 }, BOB),
    [],
  );
  assert.deepEqual(
    await store.invoke("getMyPreMoves", { season_id: 1 }, ALICE),
    [],
  );

  // Case 2: Bob queues ONLY [pids[5]], Alice steals pids[5] on Pick #5 ->
  // Bob's queue cleanly empties and Bob lands on the clock for Pick #6 with no bug!
  await store.invoke(
    "setDraftPreMoves",
    { season_id: 1, player_ids: [pids[5]!] },
    BOB,
  );
  const res5 = (await store.invoke(
    "makeDraftPick",
    { season_id: 1, player_id: pids[5]! },
    ALICE,
  )) as {
    pick_number: number;
    next_drafting_user_id: number;
    auto_picks: unknown[];
  };
  assert.equal(res5.pick_number, 5);
  assert.equal(res5.auto_picks.length, 0);
  assert.equal(res5.next_drafting_user_id, uBob.id);
  assert.deepEqual(
    await store.invoke("getMyPreMoves", { season_id: 1 }, BOB),
    [],
  );
});
