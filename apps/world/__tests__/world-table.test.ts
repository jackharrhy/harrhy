import assert from "node:assert/strict";
import test from "node:test";
import { createChessTable } from "../celld/chess-table.ts";
import {
  dispatchRoomTableCommand,
  type RoomTable,
} from "../celld/table-command.ts";
import { createWorldTable } from "../celld/world-table.ts";

const east = { id: "east", x: 0, y: 0, z: 0, yaw: 0 };
const west = { ...east, id: "west", houseBot: true };
const dt = 1 / 60;

test("a retained shot resumes without replaying its strike; expiry resets only its table", async (t) => {
  const house = await createWorldTable(west);
  t.after(house.dispose);
  const humans = await createWorldTable(east);
  t.after(humans.dispose);
  assert.equal(
    humans.command("bob", {
      type: "pool-join",
      tableId: "east",
      withBot: true,
    }),
    undefined,
  );
  humans.command("bob", { type: "pool-join", tableId: "east" });
  const joined = house.command("alice", { type: "pool-join", tableId: "west" });
  assert.deepEqual(joined?.seats, ["alice", "house-bot"]);
  const shot = {
    type: "pool-shot",
    tableId: "west",
    turnToken: joined!.turnToken,
    yaw: 0,
    power: 0.1,
  } as const;
  assert.equal(house.command("alice", shot)?.strike?.id, "alice");
  const first = house.tick(17, dt)!;
  // While nobody is connected the hall retains the seat and stops ticking.
  house.clearAim("alice");
  const resumed = house.snapshot();
  assert.deepEqual(resumed.balls, first.balls);
  assert.deepEqual(resumed.seats, joined!.seats);
  assert.equal(resumed.phase, "rolling");
  assert.equal(resumed.strike, undefined);
  assert.equal(house.command("alice", shot), undefined);
  const next = house.tick(5_017, dt)!;
  assert.equal(next.shotTick, first.shotTick! + 1);
  assert.equal(next.strike, undefined);
  assert.deepEqual(house.leave("alice")?.seats, []);
  assert.equal(house.tick(35_017, dt), undefined);
  assert.deepEqual(humans.snapshot().seats, ["bob"]);
});

test("the house bot waits between placement, aim and strike on the hall clock", async (t) => {
  const house = await createWorldTable(west);
  t.after(house.dispose);
  const joined = house.command("alice", {
    type: "pool-join",
    tableId: "west",
  })!;
  house.command("alice", {
    type: "pool-shot",
    tableId: "west",
    turnToken: joined.turnToken,
    yaw: 0,
    power: 0.1,
  });
  let now = 0;
  for (let i = 0; i < 1800; i++) {
    now += 1000 * dt;
    if (house.tick(now, dt)?.phase === "ball-in-hand") break;
  }
  assert.equal(house.snapshot().phase, "ball-in-hand");
  assert.equal(house.tick(now + 649, dt), undefined);
  assert.equal(house.tick(now + 650, dt)?.phase, "aiming");
  assert.equal(house.tick(now + 670, dt)?.cue?.id, "house-bot");
  assert.equal(house.tick(now + 1319, dt), undefined);
  assert.equal(house.tick(now + 1320, dt)?.strike?.id, "house-bot");
  assert.equal(house.tick(now + 1340, dt)?.strike, undefined);
});

async function finishRackByEightBall(
  table: Awaited<ReturnType<typeof createWorldTable>>,
  p1: string,
  p2: string,
) {
  const joined = table.snapshot();
  assert.deepEqual(joined.seats, [p1, p2]);
  table.command(p1, {
    type: "pool-shot",
    tableId: table.table.id,
    turnToken: joined.turnToken,
    yaw: p2 === "house-bot" ? Math.PI / 2 : Math.PI / 2 + 0.04,
    power: 1,
  });
  let now = 0;
  for (let step = 0; step < 30; step++) {
    for (let i = 0; i < 1800; i++) {
      now += 1000 * dt;
      const u = table.tick(now, dt);
      if (u?.phase === "finished") return now;
      if (u && u.phase !== "rolling" && u.turn !== "house-bot") break;
      const cur = table.snapshot();
      if (cur.phase !== "rolling" && cur.turn === "house-bot") {
        now += 650;
        const u2 = table.tick(now, dt);
        if (u2?.phase === "finished") return now;
      } else if (cur.phase !== "rolling" && cur.turn !== "house-bot") {
        break;
      }
    }
    let state = table.snapshot();
    if (state.phase === "finished") return now;
    if (
      state.phase === "ball-in-hand" &&
      state.turn &&
      state.turn !== "house-bot"
    ) {
      const eight = state.balls.find((b) => b.id === 8)!;
      const px = 0.675 - eight.x;
      const pz = 1.31 - eight.z;
      const dist = Math.hypot(px, pz);
      const placed = table.command(state.turn, {
        type: "pool-place",
        tableId: table.table.id,
        turnToken: state.turnToken,
        x: eight.x - (px / dist) * 0.1,
        z: eight.z - (pz / dist) * 0.1,
      });
      if (placed) {
        state = placed;
        table.command(state.turn!, {
          type: "pool-shot",
          tableId: table.table.id,
          turnToken: state.turnToken,
          yaw: Math.atan2(pz, px),
          power: 0.35,
        });
        continue;
      }
    }
    if (state.phase === "aiming" && state.turn && state.turn !== "house-bot") {
      table.command(state.turn, {
        type: "pool-shot",
        tableId: table.table.id,
        turnToken: state.turnToken,
        yaw: 0,
        power: 0.1,
      });
    }
  }
  throw new Error("Rack did not finish within 30 turns");
}

test("2-player rematch requires both humans, while bot rematch resets immediately", async (t) => {
  const humans = await createWorldTable(east);
  t.after(humans.dispose);
  humans.command("alice", { type: "pool-join", tableId: "east" });
  humans.command("bob", { type: "pool-join", tableId: "east" });
  await finishRackByEightBall(humans, "alice", "bob");
  const finished = humans.snapshot();

  const firstVote = humans.command("alice", {
    type: "pool-rematch",
    tableId: "east",
    turnToken: finished.turnToken,
  })!;
  assert.equal(firstVote.phase, "finished");
  assert.deepEqual(firstVote.rematchReady, ["alice"]);
  assert.equal(firstVote.turnToken, finished.turnToken);

  // Duplicate vote is ignored.
  assert.equal(
    humans.command("alice", {
      type: "pool-rematch",
      tableId: "east",
      turnToken: finished.turnToken,
    }),
    undefined,
  );

  // Second player confirms rematch -> rack resets and rematchReady clears.
  const reset = humans.command("bob", {
    type: "pool-rematch",
    tableId: "east",
    turnToken: finished.turnToken,
  })!;
  assert.equal(reset.phase, "aiming");
  assert.deepEqual(reset.rematchReady, []);
  assert.notEqual(reset.turnToken, finished.turnToken);

  // Leave clears rematchReady.
  await finishRackByEightBall(humans, "alice", "bob");
  const finished2 = humans.snapshot();
  humans.command("alice", {
    type: "pool-rematch",
    tableId: "east",
    turnToken: finished2.turnToken,
  });
  assert.deepEqual(humans.snapshot().rematchReady, ["alice"]);
  const left = humans.leave("bob")!;
  assert.equal(left.phase, "waiting");
  assert.deepEqual(left.rematchReady, []);

  // Bot table resets on single rematch click.
  const house = await createWorldTable(west);
  t.after(house.dispose);
  house.command("alice", { type: "pool-join", tableId: "west" });
  await finishRackByEightBall(house, "alice", "house-bot");
  const botFinished = house.snapshot();
  const botReset = house.command("alice", {
    type: "pool-rematch",
    tableId: "west",
    turnToken: botFinished.turnToken,
  })!;
  assert.equal(botReset.phase, "aiming");
  assert.deepEqual(botReset.rematchReady, []);
});

test("ball-in-hand cue placement presence, expiry, bot placement preview, and pool-bot toggle", async (t) => {
  const humans = await createWorldTable(east);
  t.after(humans.dispose);
  assert.equal(
    humans.command("alice", {
      type: "pool-bot",
      tableId: "east",
      enabled: true,
    }),
    undefined,
  );

  const house = await createWorldTable(west);
  t.after(house.dispose);
  assert.equal(
    house.command("alice", {
      type: "pool-bot",
      tableId: "west",
      enabled: true,
    }),
    undefined,
  );
  assert.deepEqual(house.snapshot().seats, []);
  const solo = house.command("alice", {
    type: "pool-join",
    tableId: "west",
    withBot: false,
  })!;
  assert.deepEqual(solo.seats, ["alice"]);
  assert.equal(solo.phase, "waiting");
  assert.equal(
    house.command("bob", {
      type: "pool-bot",
      tableId: "west",
      enabled: true,
    }),
    undefined,
  );
  assert.deepEqual(house.snapshot().seats, ["alice"]);

  const withBot = house.command("alice", {
    type: "pool-bot",
    tableId: "west",
    enabled: true,
  })!;
  assert.deepEqual(withBot.seats, ["alice", "house-bot"]);
  assert.equal(withBot.phase, "aiming");

  const removedBot = house.command("alice", {
    type: "pool-bot",
    tableId: "west",
    enabled: false,
  })!;
  assert.deepEqual(removedBot.seats, ["alice"]);
  assert.equal(removedBot.phase, "waiting");

  // Re-enable bot and verify ball-in-hand cue placement presence + bot preview + TTL expiry.
  const started = house.command("alice", {
    type: "pool-bot",
    tableId: "west",
    enabled: true,
  })!;
  house.command("alice", {
    type: "pool-shot",
    tableId: "west",
    turnToken: started.turnToken,
    yaw: 0,
    power: 0.1,
  });
  let now = 0;
  let botPreviewed = false;
  for (let i = 0; i < 1800; i++) {
    now += 1000 * dt;
    const step = house.tick(now, dt);
    if (step?.phase === "ball-in-hand" && step.cue?.placement) {
      botPreviewed = true;
      break;
    }
  }
  assert.equal(botPreviewed, true);

  // Human ball-in-hand placement presence & expiry on east table.
  humans.command("alice", { type: "pool-join", tableId: "east" });
  const hJoined = humans.command("bob", {
    type: "pool-join",
    tableId: "east",
  })!;
  humans.command("alice", {
    type: "pool-shot",
    tableId: "east",
    turnToken: hJoined.turnToken,
    yaw: 0,
    power: 0.1,
  });
  let hNow = 0;
  for (let i = 0; i < 1800; i++) {
    hNow += 1000 * dt;
    if (humans.tick(hNow, dt)?.phase === "ball-in-hand") break;
  }
  const bih = humans.snapshot();
  const cueUpdate = humans.command("bob", {
    type: "pool-cue",
    tableId: "east",
    turnToken: bih.turnToken,
    yaw: 0,
    power: 0,
    placement: { x: 0.1, z: -0.2 },
  })!;
  assert.deepEqual(cueUpdate.cue?.placement, { x: 0.1, z: -0.2 });
  assert.equal(humans.tick(hNow + 1200, dt), undefined);
  const expired = humans.tick(hNow + 1201, dt)!;
  assert.equal(expired.cue, undefined);
});

test("dispatchRoomTableCommand enforces proximity and single-seat invariants on pool-bot and pool-join", async (t) => {
  const eastTable = await createWorldTable({ ...east, x: 0, y: 0, z: 0 });
  t.after(eastTable.dispose);
  const mossTable = await createWorldTable({
    ...west,
    id: "moss",
    x: 6,
    y: 0,
    z: 0,
  });
  t.after(mossTable.dispose);
  const chessTable = createChessTable({
    id: "chess",
    x: 0,
    y: 0,
    z: 6,
    yaw: 0,
    houseBot: false,
  });
  const tables = new Map<string, RoomTable>([
    ["east", eastTable],
    ["moss", mossTable],
    ["chess", chessTable],
  ]);

  // Remote (> 3m) player cannot join or enable bot at moss.
  assert.equal(
    dispatchRoomTableCommand({
      players: [{ id: "alice", x: 0, y: 0, z: 0 }],
      tables,
      id: "alice",
      value: { type: "pool-bot", tableId: "moss", enabled: true },
    }),
    null,
  );
  assert.equal(
    dispatchRoomTableCommand({
      players: [{ id: "alice", x: 0, y: 0, z: 0 }],
      tables,
      id: "alice",
      value: { type: "pool-join", tableId: "moss", withBot: true },
    }),
    null,
  );
  assert.deepEqual(mossTable.snapshot().seats, []);

  // Player already seated at another pool or chess table cannot join/enable bot at moss even within 3m.
  eastTable.command("bob", { type: "pool-join", tableId: "east" });
  assert.equal(
    dispatchRoomTableCommand({
      players: [{ id: "bob", x: 5.5, y: 0, z: 0 }],
      tables,
      id: "bob",
      value: { type: "pool-bot", tableId: "moss", enabled: true },
    }),
    null,
  );
  chessTable.command("carol", { type: "chess-join", tableId: "chess" });
  assert.equal(
    dispatchRoomTableCommand({
      players: [{ id: "carol", x: 5.5, y: 0, z: 0 }],
      tables,
      id: "carol",
      value: { type: "pool-bot", tableId: "moss", enabled: true },
    }),
    null,
  );
  assert.deepEqual(mossTable.snapshot().seats, []);

  // Nearby unseated player must join via pool-join, then can toggle pool-bot while seated.
  assert.equal(
    dispatchRoomTableCommand({
      players: [{ id: "alice", x: 5.5, y: 0, z: 0 }],
      tables,
      id: "alice",
      value: { type: "pool-bot", tableId: "moss", enabled: true },
    })?.update,
    undefined,
  );
  assert.deepEqual(mossTable.snapshot().seats, []);
  const joined = dispatchRoomTableCommand({
    players: [{ id: "alice", x: 5.5, y: 0, z: 0 }],
    tables,
    id: "alice",
    value: { type: "pool-join", tableId: "moss", withBot: false },
  });
  assert.deepEqual(joined?.update?.seats, ["alice"]);
  const withBot = dispatchRoomTableCommand({
    players: [{ id: "alice", x: 5.5, y: 0, z: 0 }],
    tables,
    id: "alice",
    value: { type: "pool-bot", tableId: "moss", enabled: true },
  });
  assert.deepEqual(withBot?.update?.seats, ["alice", "house-bot"]);
});
