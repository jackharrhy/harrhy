import type { Log } from "@harrhy/logger";
import type { HubEnv } from "../env.ts";
import { peer, runHubOrbOperationLog } from "../logging.ts";
import { FeedHttpError } from "../shared/feed-fetch.ts";
import type { TopologyNodeId } from "../topology-ids.gen.ts";
import { ORB_CATALOG, type OrbNodeId } from "@harrhy/spec/catalog";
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

const MAX_FAILURE_BACKOFF_MS = 60 * 60_000;

function computeFailureBackoffMs(
  everyMs: number,
  failures: number,
  err: unknown,
): number {
  // Floor at min(everyMs, 60s) so fast-ticking Orbs never hammer slow jobs on failure.
  const base = Math.min(everyMs, 60_000);
  const exp = Math.min(
    Math.max(everyMs, MAX_FAILURE_BACKOFF_MS),
    base * 2 ** Math.min(Math.max(0, failures - 1), 6),
  );
  if (err instanceof FeedHttpError && err.retryAfterMs !== null) {
    return Math.max(err.retryAfterMs, base);
  }
  return exp;
}

/**
 * One alarm tick: runs every due job in declared order, isolating failures so
 * one upstream hiccup doesn't stall the rest, then re-arms at the fastest
 * job's cadence. Failed jobs honor HTTP `Retry-After` (429/503) and back off
 * exponentially via `<job>_retry_after` so slow jobs aren't retried at `tickMs`.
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
  const entry = ORB_CATALOG.find((o) => o.className === schedule.className)!;
  try {
    await runHubOrbOperationLog(
      env,
      (p) => ctx.waitUntil(p),
      { orb: entry.nodeId as OrbNodeId, op: "tick" },
      async (log) => {
        const ran: string[] = [];
        for (const [name, everyMs] of Object.entries(cadence.jobs)) {
          const job = name as OrbJobName<C>;
          const now = Date.now();
          const retryAfter = await ctx.storage.get<number>(
            `${job}_retry_after`,
          );
          if (retryAfter !== undefined && now < retryAfter) continue;
          const last = await lastJobRun(ctx.storage, job);
          const due =
            last === null ||
            now - last + slackMs(everyMs) >= everyMs ||
            schedule.forceDue?.(job, store) === true;
          if (!due) continue;
          const calls = entry.jobs.find((j) => j.name === job)?.calls;
          try {
            // Each job is its own span, naming the upstream it polls.
            await runHubOrbOperationLog(
              env,
              (p) => ctx.waitUntil(p),
              {
                orb: entry.nodeId as OrbNodeId,
                op: job,
                ...(calls ? peer(calls as TopologyNodeId) : {}),
              },
              (jobLog) =>
                Promise.resolve(
                  schedule.jobs[job]({
                    store,
                    log: jobLog,
                    storage: ctx.storage,
                    env,
                  }),
                ),
            );
            await ctx.storage.put(`${job}_at`, now);
            if (retryAfter !== undefined) {
              await ctx.storage.delete([
                `${job}_retry_after`,
                `${job}_failures`,
              ]);
            }
            ran.push(job);
          } catch (err) {
            const failures =
              ((await ctx.storage.get<number>(`${job}_failures`)) ?? 0) + 1;
            const waitMs = computeFailureBackoffMs(everyMs, failures, err);
            await ctx.storage.put(`${job}_failures`, failures);
            await ctx.storage.put(`${job}_retry_after`, now + waitMs);
            log.warn(`${entry.telemetryId}.${job}`, {
              error: String(err),
              failures,
              retry_after_ms: waitMs,
            });
          }
        }
        log.set({ "orb.jobs_run": ran.join(",") });
      },
    );
  } finally {
    await ctx.storage.setAlarm(Date.now() + cadence.tickMs);
  }
}
