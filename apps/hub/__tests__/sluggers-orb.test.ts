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
        name: "Shamrocks",
        color: "#000000",
        user_id: 1,
        abbreviation: "SHM",
        captain_id: null,
        conference_id: null,
        looking_for: null,
        willing_to_trade: null,
      },
    ],
    matches: [],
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
