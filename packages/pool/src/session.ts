import { chooseBotPlacement, chooseBotShot } from "./bot.ts";
import {
  initializePoolPhysics,
  PoolPhysics,
  type PoolPhysicsInitOptions,
} from "./engine-core.ts";
import {
  BALL_RADIUS,
  createShotResult,
  TABLE_HALF_LENGTH,
  TABLE_HALF_WIDTH,
  type PoolSound,
} from "./physics.ts";

const MAX_PENDING_SOUNDS = 96;
const CUE_X_LIMIT = TABLE_HALF_WIDTH - BALL_RADIUS;
const CUE_Z_LIMIT = TABLE_HALF_LENGTH - BALL_RADIUS;
const CUE_PRESENCE_TTL_MS = 1200;
import { createMatch, resolveShot, startMatch } from "./rules.ts";

/** A single ephemeral table. The host supplies player IDs and drives the clock. */
export async function createPoolSession(options?: PoolPhysicsInitOptions) {
  await initializePoolPhysics(options);
  const physics = new PoolPhysics();
  let match = createMatch();
  let turnToken = 0;
  let shotTick = 0;
  let result = createShotResult();
  let pendingSounds: PoolSound[] = [];
  type Cue = {
    id: string;
    yaw: number;
    power: number;
    placement?: { x: number; z: number } | null;
    at?: number;
  };
  let cue: Cue | undefined;
  let strike:
    | { id: string; yaw: number; power: number; turnToken: number }
    | undefined;
  let disposed = false;

  function canPlay(
    id: string,
    token: number,
    phase: "aiming" | "ball-in-hand",
  ) {
    return (
      !disposed &&
      match.phase === phase &&
      match.players[match.turn] === id &&
      token === turnToken
    );
  }

  const session = {
    get turn() {
      return match.phase === "waiting" || match.phase === "finished"
        ? null
        : match.players[match.turn];
    },
    get waitingPlayer() {
      return match.phase === "waiting" ? match.players[0] : null;
    },
    get phase() {
      return match.phase;
    },
    hasSeat(id: string) {
      return match.players.includes(id);
    },
    rematch(id: string, token: number) {
      const [a, b] = match.players;
      if (
        disposed ||
        !a ||
        !b ||
        token !== turnToken ||
        match.phase !== "finished" ||
        !match.players.includes(id)
      )
        return false;
      startMatch(match, [a, b]);
      physics.reset();
      result = createShotResult();
      pendingSounds.length = 0;
      cue = strike = undefined;
      turnToken++;
      return true;
    },
    aim(
      id: string,
      token: number,
      yaw: number,
      power: number,
      placement?: { x: number; z: number } | null,
      at?: number,
    ) {
      if (
        disposed ||
        match.players[match.turn] !== id ||
        token !== turnToken ||
        !Number.isFinite(yaw) ||
        !Number.isFinite(power) ||
        power < 0 ||
        power > 1 ||
        (at !== undefined && !Number.isFinite(at))
      )
        return false;
      if (match.phase === "aiming") {
        if (placement != null) return false;
        cue = { id, yaw, power, ...(at !== undefined ? { at } : {}) };
        return true;
      }
      if (match.phase === "ball-in-hand") {
        if (
          !placement ||
          !Number.isFinite(placement.x) ||
          !Number.isFinite(placement.z) ||
          Math.abs(placement.x) > CUE_X_LIMIT + 1e-6 ||
          Math.abs(placement.z) > CUE_Z_LIMIT + 1e-6
        )
          return false;
        cue = {
          id,
          yaw,
          power,
          placement: {
            x: Math.max(-CUE_X_LIMIT, Math.min(CUE_X_LIMIT, placement.x)),
            z: Math.max(-CUE_Z_LIMIT, Math.min(CUE_Z_LIMIT, placement.z)),
          },
          ...(at !== undefined ? { at } : {}),
        };
        return true;
      }
      return false;
    },
    stampCue(now: number) {
      if (cue && cue.at === undefined && Number.isFinite(now))
        cue = { ...cue, at: now };
    },
    expireCue(now: number, maxAgeMs = CUE_PRESENCE_TTL_MS) {
      if (!cue) return false;
      const stale = cue.at !== undefined && now - cue.at > maxAgeMs;
      const inactive =
        cue.id !== match.players[match.turn] ||
        (match.phase !== "aiming" && match.phase !== "ball-in-hand");
      if (!stale && !inactive) return false;
      cue = undefined;
      return true;
    },
    clearAim(id: string) {
      if (cue?.id !== id) return false;
      cue = undefined;
      return true;
    },
    drainStrike() {
      const value = strike;
      strike = undefined;
      return value;
    },
    join(id: string): boolean {
      if (disposed || !id || match.players.includes(id)) return false;
      const [first, second] = match.players;
      if (first && second) return false;
      if (first) startMatch(match, [first, id]);
      else match.players[0] = id;
      turnToken++;
      return true;
    },
    leave(id: string): boolean {
      if (disposed || !match.players.includes(id)) return false;
      const remaining = match.players.find((player) => player && player !== id);
      cue = strike = undefined;
      match = createMatch();
      match.players[0] = remaining ?? null;
      physics.reset();
      pendingSounds.length = 0;
      result = createShotResult();
      turnToken++;
      return true;
    },
    shot(id: string, token: number, yaw: number, power: number): boolean {
      if (
        !canPlay(id, token, "aiming") ||
        !Number.isFinite(yaw) ||
        !Number.isFinite(power) ||
        power <= 0 ||
        power > 1
      )
        return false;
      result = createShotResult();
      cue = undefined;
      strike = { id, yaw, power, turnToken };
      shotTick = 0;
      physics.strike(yaw, power);
      match.phase = "rolling";
      match.message = "Balls rolling.";
      turnToken++;
      return true;
    },
    place(id: string, token: number, x: number, z: number): boolean {
      if (!canPlay(id, token, "ball-in-hand") || !physics.placeCue(x, z))
        return false;
      cue = undefined;
      match.phase = "aiming";
      match.message = "Cue ball placed. Take your shot.";
      turnToken++;
      return true;
    },
    aimBot(id: string, at?: number) {
      if (canPlay(id, turnToken, "ball-in-hand")) {
        const placement = chooseBotPlacement(physics.balls, match, match.turn);
        return session.aim(id, turnToken, 0, 0, placement, at);
      }
      if (!canPlay(id, turnToken, "aiming")) return false;
      const { angle, power } = chooseBotShot(physics.balls, match, match.turn);
      return session.aim(id, turnToken, angle, power, null, at);
    },
    playBot(id: string): boolean {
      if (canPlay(id, turnToken, "ball-in-hand")) {
        const { x, z } = chooseBotPlacement(physics.balls, match, match.turn);
        return session.place(id, turnToken, x, z);
      }
      if (canPlay(id, turnToken, "aiming")) {
        if (cue?.id !== id && !session.aimBot(id)) return false;
        return session.shot(id, turnToken, cue!.yaw, cue!.power);
      }
      return false;
    },
    step(dt: number, now?: number): boolean {
      if (disposed) return false;
      if (now !== undefined) session.expireCue(now);
      const rolling = match.phase === "rolling";
      // The cabinet can still produce contacts after play passes to the next turn.
      if (!rolling && !physics.balls.some((ball) => ball.stage === "return"))
        return false;
      if (rolling) shotTick++;
      const moving = physics.step(dt, result);
      pendingSounds.push(...physics.sounds);
      if (pendingSounds.length > MAX_PENDING_SOUNDS)
        pendingSounds.splice(0, pendingSounds.length - MAX_PENDING_SOUNDS);
      if (!rolling || moving) return false;
      resolveShot(match, physics.balls, result);
      turnToken++;
      return true;
    },
    drainSounds(): PoolSound[] {
      const sounds = pendingSounds;
      pendingSounds = [];
      return sounds;
    },
    snapshot() {
      const { phase, players, winner, message } = match;
      return {
        shotTick: phase === "rolling" ? shotTick : undefined,
        balls: physics.balls
          .filter((ball) => !ball.pocketed)
          .map(({ id, x, y, z, q, vx, vy, vz, stage }) => ({
            vx,
            vy,
            vz,
            stage,
            id,
            x,
            y,
            z,
            q: [...q] as typeof q,
          })),
        cue: cue
          ? {
              ...cue,
              ...(cue.placement ? { placement: { ...cue.placement } } : {}),
            }
          : undefined,
        groups: [...match.groups] as typeof match.groups,
        remaining: {
          solid: physics.balls.filter(
            (b) => b.id >= 1 && b.id <= 7 && !b.pocketed,
          ).length,
          stripe: physics.balls.filter(
            (b) => b.id >= 9 && b.id <= 15 && !b.pocketed,
          ).length,
        },
        seats: players.filter((id): id is string => id !== null),
        turn: session.turn,
        phase,
        winner,
        message,
        turnToken,
      };
    },
    dispose() {
      physics.dispose();
      pendingSounds.length = 0;
      disposed = true;
    },
  };
  return session;
}
