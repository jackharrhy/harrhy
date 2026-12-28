import { DurableObject } from "cloudflare:workers";
import type {
  DurableSqlStorage,
  OrbInvokePrincipal,
  OrbManifest,
} from "@harrhy/orbit";
import { getOperatorDid, type HubEnv } from "../../env.ts";
import { armAlarm, defineSchedule, runSchedule } from "../schedule.ts";
import { createCouncilStore, type CouncilStore } from "./store.ts";

const schedule = defineSchedule<"CouncilOrbObject", CouncilStore>({
  className: "CouncilOrbObject",
  jobs: {
    async poll({ store, log }) {
      log.set({ "council.meetings": (await store.poll()).meetings });
    },
  },
  forceDue: (_job, store) => !store.hasData(),
});

/** Singleton: St. John's City Council public meetings and agenda metadata. */
export class CouncilOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<CouncilStore>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    const sql = ctx.storage.sql as unknown as DurableSqlStorage;
    this.storePromise = createCouncilStore(sql, {
      fetchFn: (input, init) => fetch(input, init),
      operatorDid: getOperatorDid(env),
    });
  }

  async start(): Promise<void> {
    await armAlarm(this.ctx.storage);
  }

  async alarm(): Promise<void> {
    await runSchedule(schedule, {
      ctx: this.ctx,
      env: this.env,
      store: await this.storePromise,
    });
  }

  async meetings(
    daysOrOpts?:
      | number
      | {
          days?: number;
          sinceIso?: string;
          untilIso?: string;
          includeHistory?: boolean;
        },
  ) {
    return (await this.storePromise).meetings(daysOrOpts);
  }

  async describeOrb(): Promise<OrbManifest> {
    return (await this.storePromise).describe();
  }

  async invokeOrb(
    op: string,
    input: unknown,
    principal: OrbInvokePrincipal | null,
  ): Promise<unknown> {
    return (await this.storePromise).invoke(op, input, principal);
  }
}
