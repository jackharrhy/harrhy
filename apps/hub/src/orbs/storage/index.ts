import { DurableObject } from "cloudflare:workers";
import type { HubEnv } from "../../env.ts";
import { runStorageAuditJob } from "../../storage/audit.ts";
import { armAlarm, defineSchedule, runSchedule } from "../schedule.ts";

const STORAGE_SCHEDULE = defineSchedule({
  className: "StorageOrbObject",
  jobs: {
    audit: async ({ env }) => {
      await runStorageAuditJob(env, () => {});
    },
  },
});

/**
 * Zero-table singleton Data Orb that runs the daily R2 bucket ownership &
 * referential integrity audit across Hub VPS buckets and emits wide events
 * (`orb.storage.audit`) to Infra telemetry.
 */
export class StorageOrbObject extends DurableObject<HubEnv> {
  async start(): Promise<void> {
    await armAlarm(this.ctx.storage);
  }

  override async alarm(): Promise<void> {
    await runSchedule(STORAGE_SCHEDULE, {
      ctx: this.ctx,
      env: this.env,
      store: null,
    });
  }
}
