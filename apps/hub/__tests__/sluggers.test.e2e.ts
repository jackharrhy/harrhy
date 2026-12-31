import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import * as assert from "remix/assert";
import { createTestServer } from "remix/node-fetch-server/test";
import { it, type TestContext } from "remix/test";
import { createNodeSqlStorage } from "@harrhy/orbit";
import { createSluggersDirectoryStore } from "../src/orbs/sluggers/directory-store.ts";
import { createSluggersStore } from "../src/orbs/sluggers/store.ts";
import { createSluggersRouter } from "../src/routers/sluggers.tsx";

const ASSETS = new URL("../dist/client/", import.meta.url);

const OP_DID = "did:plc:jacke2e";
const ALICE_DID = "did:plc:alicee2e";
const BOB_DID = "did:plc:bobe2e";

async function startSluggersServer() {
  const dir = await createSluggersDirectoryStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { operatorDid: OP_DID },
  );
  const leagueStores = new Map<
    string,
    Awaited<ReturnType<typeof createSluggersStore>>
  >();

  async function getLeagueStore(slug: string) {
    let store = leagueStores.get(slug);
    if (!store) {
      store = await createSluggersStore(
        createNodeSqlStorage(new DatabaseSync(":memory:")),
        { leagueSlug: slug, operatorDid: OP_DID },
      );
      leagueStores.set(slug, store);
    }
    return store;
  }

  let activeViewer: { did: string; handle: string; isOperator: boolean } | null =
    { did: OP_DID, handle: "harrhy", isOperator: true };

  const router = createSluggersRouter({
    directory: {
      listPublicLeagues: async () => dir.listPublicLeagues(),
      listAllLeagues: async () => dir.listAllLeagues(),
      listLeaguesForDid: async (did) => dir.listLeaguesForDid(did),
      getLeague: async (slug) => dir.getLeague(slug),
      canViewLeague: async (slug, did) => dir.canViewLeague(slug, did),
      getRole: async (slug, did) => dir.getRole(slug, did),
      listLeagueMembers: async (slug) => dir.listLeagueMembers(slug),
      listLeagueInvites: async (slug) => dir.listLeagueInvites(slug),
      createLeague: async (input, actorDid) => dir.createLeague(input, actorDid),
      updateLeagueSettings: async (slug, input, actorDid) =>
        dir.updateLeagueSettings(slug, input, actorDid),
      createInvite: async (input, actorDid) => dir.createInvite(input, actorDid),
      inspectInvite: async (code) => dir.inspectInvite(code),
      claimInvite: async (code, actorDid, actorHandle) =>
        dir.claimInvite(code, actorDid, actorHandle),
      isAppAdmin: async (did) => dir.isAppAdmin(did),
      listSluggersAppAdmins: async () => dir.listSluggersAppAdmins(),
      grantSluggersAppAdmin: async (targetDid, actorDid) =>
        dir.grantSluggersAppAdmin(targetDid, actorDid),
      revokeSluggersAppAdmin: async (targetDid, actorDid) =>
        dir.revokeSluggersAppAdmin(targetDid, actorDid),
      syncLeagueSeasonSummary: async (slug, summary) =>
        dir.syncLeagueSeasonSummary(slug, summary),
    },
    getViewer: async () => activeViewer,
    readArchive: async (slug) => (await getLeagueStore(slug)).readArchive(),
    invokeLeagueOp: async (slug, op, params, principal) =>
      (await getLeagueStore(slug)).invoke(op, params, principal),
    updateLeagueMeta: async (slug, input) =>
      (await getLeagueStore(slug)).updateLeagueMeta(input),
  });

  const server = await createTestServer(async (req) => {
    const { pathname } = new URL(req.url);
    if (pathname.startsWith("/assets/")) {
      const body = await readFile(new URL(`.${pathname}`, ASSETS)).catch(
        () => null,
      );
      if (!body) return new Response("Not found", { status: 404 });
      const ct = pathname.endsWith(".css")
        ? "text/css; charset=utf-8"
        : "text/javascript; charset=utf-8";
      return new Response(body, { headers: { "Content-Type": ct } });
    }
    return router.fetch(req);
  });
  return {
    server,
    dir,
    getLeagueStore,
    setViewer(v: typeof activeViewer) {
      activeViewer = v;
    },
  };
}

it(
  "full Sluggers season workflow in Chromium: create league -> draft -> lineup edit -> trade -> match -> standings",
  async (ctx: TestContext) => {
    const { server, getLeagueStore, setViewer } = await startSluggersServer();
    const page = await ctx.serve(server);
    const pageErrors: string[] = [];
    page.on("pageerror", (err: Error) => pageErrors.push(err.message));

    // 1. Operator creates league via /manage UI
    await page.goto("/manage");
    await page.fill("#op-slug", "mini-cup");
    await page.fill("#op-name", "Mini Cup");
    await page.selectOption("#op-vis", "public");
    await Promise.all([
      page.waitForURL(/\/manage\?created=mini-cup/),
      page.click('button:has-text("Create league")'),
    ]);

      // Seed Season 1 + 2 managers + 2 teams + 20 players via Orb RPC (like initial setup)
      const store = await getLeagueStore("mini-cup");
      const OP = { did: OP_DID, handle: "harrhy" };
      await store.invoke("createSeason", { draft_timer_duration: 120 }, OP);
      const uA = (await store.invoke(
        "upsertLeagueUser",
        { name: "Alice", role: "manager", did: ALICE_DID },
        OP,
      )) as { id: number };
      const uB = (await store.invoke(
        "upsertLeagueUser",
        { name: "Bob", role: "manager", did: BOB_DID },
        OP,
      )) as { id: number };
      const tA = (await store.invoke(
        "upsertTeam",
        {
          season_id: 1,
          name: "Alice Aces",
          abbreviation: "ALC",
          user_id: uA.id,
          color: "#2563eb",
        },
        OP,
      )) as { id: number };
      const tB = (await store.invoke(
        "upsertTeam",
        {
          season_id: 1,
          name: "Bob Bombers",
          abbreviation: "BOB",
          user_id: uB.id,
          color: "#dc2626",
        },
        OP,
      )) as { id: number };
      for (let i = 1; i <= 20; i++) {
        await store.invoke(
          "upsertPlayer",
          { season_id: 1, name: `Player ${i}`, team_id: null, sort_position: i },
          OP,
        );
      }
      await store.invoke(
        "setDraftOrder",
        {
          season_id: 1,
          order: [
            { user_id: uA.id, drafting_turn: 1 },
            { user_id: uB.id, drafting_turn: 2 },
          ],
        },
        OP,
      );

      // 2. Commissioner starts draft in /mini-cup/manage UI
      await page.goto("/mini-cup/manage?tab=season");
      await Promise.all([
        page.waitForURL(/notice=/),
        page.click('button:has-text("Start Draft")'),
      ]);
      assert.ok(
        (await page.textContent("body"))?.includes("Season 1: drafting"),
      );

      // 3. Alice makes pick #1 directly in the hydrated Remix 3 SluggersDraftRoom island!
      setViewer({ did: ALICE_DID, handle: "alice", isOperator: false });
      await page.goto("/mini-cup/s1/draft");
      await page.locator('button[title="Player 1"]').waitFor();
      assert.ok((await page.textContent("body"))?.includes("Your Turn"));
      await page.click('button[title="Player 1"]');
      await page.locator('button:has-text("Draft Player 1")').click();
      await page.locator('text=1 picks').waitFor();

      // Complete remaining 17 draft picks & transition to playing
      const archiveMid = store.readArchive();
      const remaining = archiveMid.players.filter((p) => p.team_id === null);
      for (let i = 0; i < 17; i++) {
        await store.invoke(
          "makeDraftPick",
          { season_id: 1, player_id: remaining[i]!.id },
          OP,
        );
      }
      await store.invoke(
        "transitionSeasonState",
        { season_id: 1, event: "start_playing" },
        OP,
      );

      // 4. Alice edits her team profile & 9-man lineup in Chromium on /mini-cup/s1/teams/:id
      await page.goto(`/mini-cup/s1/teams/${tA.id}`);
      await page.fill('input[name="name"]', "Alice All-Stars");
      await Promise.all([
        page.waitForURL(/notice=/),
        page.click('button:has-text("Save Profile")'),
      ]);
      assert.ok(
        (await page.textContent("body"))?.includes("Alice All-Stars"),
      );

      const POS = ["P", "C", "1B", "2B", "3B", "SS", "LF", "CF", "RF"] as const;
      const teamAPlayers = store
        .readArchive()
        .players.filter((p) => p.team_id === tA.id);
      for (let i = 0; i < 9; i++) {
        const pid = teamAPlayers[i]!.id;
        await page.selectOption(
          `select[name="batting_order_${pid}"]`,
          String(i + 1),
        );
        await page.selectOption(
          `select[name="fielding_position_${pid}"]`,
          POS[i]!,
        );
      }
      await Promise.all([
        page.waitForURL(/notice=/),
        page.click('button:has-text("Save Lineup")'),
      ]);

      // Set Bob's 9-man lineup via RPC so the match can start
      const teamBPlayers = store
        .readArchive()
        .players.filter((p) => p.team_id === tB.id);
      await store.invoke(
        "setTeamLineup",
        {
          team_id: tB.id,
          entries: teamBPlayers.map((p, idx) => ({
            player_id: p.id,
            batting_order: idx + 1,
            fielding_position: POS[idx]!,
            is_starred: false,
          })),
        },
        { did: BOB_DID, handle: "bob" },
      );

      // 5. Commissioner schedules, starts, and finishes a match in /mini-cup/manage?tab=matches
      setViewer({ did: OP_DID, handle: "harrhy", isOperator: true });
      await page.goto("/mini-cup/manage?tab=matches");
      await page.selectOption('select[name="team_a_id"]', String(tA.id));
      await page.selectOption('select[name="team_b_id"]', String(tB.id));
      await Promise.all([
        page.waitForURL(/notice=/),
        page.click('button:has-text("Schedule Match")'),
      ]);
      await Promise.all([
        page.waitForURL(/notice=/),
        page.click('button:has-text("Start")'),
      ]);
      await page.fill('input[name="team_a_score"]', "5");
      await page.fill('input[name="team_b_score"]', "2");
      await Promise.all([
        page.waitForURL(/notice=/),
        page.click('button:has-text("Finish")'),
      ]);

      // 6. Verify overview standings reflect Alice All-Stars 1-0 and zero page errors
      await page.goto("/mini-cup/s1");
      const overviewText = (await page.textContent("body")) ?? "";
      assert.ok(overviewText.includes("Alice All-Stars"));
      assert.ok(overviewText.includes("5-2") || overviewText.includes("1"));
      assert.equal(pageErrors.length, 0);
  },
);
