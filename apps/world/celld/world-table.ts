import { tableStand } from "../shared/table-placement.ts";
import { createPoolSession } from "@harrhy/pool/session";
import type { PoolCommand, PoolTable, PoolState } from "../shared/pool-wire.ts";
const botId = "house-bot";
const botThinkMs = 650;
export async function createWorldTable(table: PoolTable) {
  const session = await createPoolSession();
  let readyAt: number | undefined;
  let lastNow: number | undefined;
  const rematchReady = new Set<string>();
  function snapshot(): PoolState {
    const state: PoolState = {
      type: "pool",
      sampledAt: lastNow ?? performance.now(),
      table,
      ...session.snapshot(),
      rematchReady: [...rematchReady],
    };
    if (table.houseBot) {
      // Stand just beyond the long rail, facing the table.
      state.bot = {
        id: botId,
        ...tableStand(table, "pool", 1),
      };
    }
    return state;
  }

  function update(sounds?: PoolState["sounds"]) {
    const state = snapshot();
    state.strike = session.drainStrike();
    if (sounds?.length) state.sounds = sounds;
    return state;
  }
  function command(id: string, action: PoolCommand) {
    let changed = false;
    switch (action.type) {
      case "pool-join": {
        if (action.withBot && !table.houseBot) return;
        if (table.houseBot && action.withBot !== false) {
          if (session.phase !== "waiting") return;
          const waiting = session.waitingPlayer;
          if (waiting === null) {
            if (!session.join(id)) return;
            changed = session.join(botId);
          } else if (waiting === id) {
            changed = session.join(botId);
          } else {
            changed = session.join(id);
          }
        } else changed = session.join(id);
        if (changed) rematchReady.clear();
        break;
      }
      case "pool-bot": {
        if (!table.houseBot) return;
        if (action.enabled) {
          if (session.phase !== "waiting") return;
          const waiting = session.waitingPlayer;
          if (waiting === null) {
            if (!session.join(id)) return;
            changed = session.join(botId);
          } else if (waiting === id) {
            changed = session.join(botId);
          } else return;
        } else {
          if (!session.hasSeat(id) || !session.hasSeat(botId)) return;
          changed = session.leave(botId);
          readyAt = undefined;
        }
        if (changed) rematchReady.clear();
        break;
      }
      case "pool-leave":
        return leave(id);
      case "pool-cue":
        changed = session.aim(
          id,
          action.turnToken,
          action.yaw,
          action.power,
          action.placement,
          lastNow,
        );
        break;
      case "pool-rematch": {
        const snap = session.snapshot();
        if (
          snap.phase !== "finished" ||
          !session.hasSeat(id) ||
          action.turnToken !== snap.turnToken
        )
          return;
        if (snap.seats.includes(botId) || snap.seats.length < 2) {
          rematchReady.clear();
          changed = session.rematch(id, action.turnToken);
        } else if (!rematchReady.has(id)) {
          rematchReady.add(id);
          if (rematchReady.size >= 2) {
            rematchReady.clear();
            changed = session.rematch(id, action.turnToken);
          } else {
            changed = true;
          }
        }
        break;
      }
      case "pool-shot":
        changed = session.shot(id, action.turnToken, action.yaw, action.power);
        break;
      case "pool-place":
        changed = session.place(id, action.turnToken, action.x, action.z);
        break;
    }
    if (changed) return update();
  }

  function leave(id: string) {
    if (!session.leave(id)) return;
    if (table.houseBot) session.leave(botId);
    rematchReady.clear();
    readyAt = undefined;
    return update();
  }
  function stepBot(now: number) {
    if (!table.houseBot) return false;
    if (session.turn !== botId || session.phase === "rolling") {
      readyAt = undefined;
      return false;
    }
    if (readyAt === undefined) {
      readyAt = now + botThinkMs;
      return session.aimBot(botId, now);
    }
    if (now < readyAt) return false;
    readyAt = undefined;
    return session.playBot(botId);
  }

  function tick(now: number, dt: number) {
    lastNow = now;
    session.stampCue(now);
    const expired = session.expireCue(now);
    const settled = session.step(dt);
    const sounds = session.drainSounds();
    const acted = stepBot(now);
    if (
      settled ||
      acted ||
      expired ||
      sounds.length ||
      session.phase === "rolling"
    )
      return update(sounds);
  }

  return {
    kind: "pool" as const,
    table,
    command,
    tick,
    snapshot,
    leave,
    hasSeat: session.hasSeat,
    dispose: session.dispose,
    clearAim(id: string) {
      if (session.clearAim(id)) return update();
    },
  };
}
