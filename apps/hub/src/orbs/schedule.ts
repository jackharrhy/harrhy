import type { Log } from "@harrhy/logger";
import type { HubEnv } from "../env.ts";
import { runHubOrbOperationLog } from "../logging.ts";
import {
  ORB_SCHEDULES,
  type OrbJobName,
  type ScheduledOrbClass,
} from "./orb-specs.gen.ts";

/**
 * Orb schedules as data. The Lean spec (`Orbs.allOrbs`) owns each job's name
 * and cadence; an Orb supplies only what each job does. Nothing here is a
 * class: an Orb stays a plain `DurableObject` and calls `armAlarm` from
 * `start()` and `runSchedule` from `alarm()`.
 */

interface JobInput<S> {
  readonly store: S;
  readonly log: Log;
  readonly storage: DurableObjectStorage;
  readonly env: HubEnv;
}

type Job<S> = (input: JobInput<S>) => Promise<void> | void;

export interface OrbSchedule<C extends ScheduledOrbClass, S> {
  readonly className: C;
  /** Telemetry id: each tick logs as `orb.<orbId>.poll`. */
  readonly orbId: string;
  /** One handler per job the Lean spec declares; the compiler checks the set matches. */
  readonly jobs: Record<OrbJobName<C>, Job<S>>;
  /** Runs a job early regardless of cadence, e.g. when its data is missing. */
  readonly forceDue?: (job: OrbJobName<C>, store: S) => boolean;
}

export function defineSchedule<C extends ScheduledOrbClass, S>(
  schedule: OrbSchedule<C, S>,
): OrbSchedule<C, S> {
  return schedule;
}

/** Idempotent: arms the alarm if none is set. */
export async function armAlarm(storage: DurableObjectStorage): Promise<void> {
  if ((await storage.getAlarm()) === null) await storage.setAlarm(Date.now());
}

/** When `job` last succeeded, or null if it never has. */
export async function lastJobRun(
  storage: DurableObjectStorage,
  job: string,
): Promise<number | null> {
  return (await storage.get<number>(`${job}_at`)) ?? null;
}

/** Alarms drift a little; a job due within this much of its cadence still runs. */
const slackMs = (everyMs: number) => Math.min(5_000, everyMs / 10);

/**
 * One alarm tick: runs every due job in declared order, isolating failures so
 * one upstream hiccup doesn't stall the rest, then re-arms at the fastest
 * job's cadence. A job's last success is kept as `<job>_at`, so a failed job
 * retries next tick instead of waiting out its cadence.
 */
export async function runSchedule<C extends ScheduledOrbClass, S>(
  schedule: OrbSchedule<C, S>,
  input: {
    readonly ctx: DurableObjectState;
    readonly env: HubEnv;
    readonly store: S;
  },
): Promise<void> {
  const { ctx, env, store } = input;
  const cadence = ORB_SCHEDULES[schedule.className];
  try {
    await runHubOrbOperationLog(
      env,
      (p) => ctx.waitUntil(p),
      { operation: `orb.${schedule.orbId}.poll`, "orb.id": schedule.orbId },
      async (log) => {
        const ran: string[] = [];
        for (const [name, everyMs] of Object.entries(cadence.jobs)) {
          const job = name as OrbJobName<C>;
          const now = Date.now();
          const last = await lastJobRun(ctx.storage, job);
          const due =
            last === null ||
            now - last + slackMs(everyMs) >= everyMs ||
            schedule.forceDue?.(job, store) === true;
          if (!due) continue;
          try {
            await schedule.jobs[job]({ store, log, storage: ctx.storage, env });
            await ctx.storage.put(`${job}_at`, now);
            ran.push(job);
          } catch (err) {
            log.warn(`${schedule.orbId}.${job}`, { error: String(err) });
          }
        }
        log.set({ "orb.jobs_run": ran.join(",") });
      },
    );
  } finally {
    await ctx.storage.setAlarm(Date.now() + cadence.tickMs);
  }
}
