import { DurableObject } from "cloudflare:workers";
import type { DurableSqlStorage } from "@harrhy/orbit";
import { getOperatorDid, type HubEnv } from "../../env.ts";
import { runHubOrbOperationLog } from "../../logging.ts";
import {
  createFourmStore,
  FourmError,
  type FourmStore,
} from "./store/index.ts";

export type FourmRpcResult<T> =
  | { ok: true; value: T }
  | { ok: false; status: number; error: string };

export class FourmOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<FourmStore>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    const sql = ctx.storage.sql as unknown as DurableSqlStorage;
    this.storePromise = createFourmStore(sql, {
      operatorDid: getOperatorDid(env),
    });
  }

  async invoke<K extends keyof FourmStore>(
    method: K,
    args: Parameters<FourmStore[K]>,
    actorDid: string | null = null,
  ): Promise<FourmRpcResult<Awaited<ReturnType<FourmStore[K]>>>> {
    try {
      const value = await runHubOrbOperationLog(
        this.env,
        (p) => this.ctx.waitUntil(p),
        {
          operation: `orb.fourm.${String(method)}`,
          "orb.id": "fourm",
          "orb.transport": "do_rpc",
          "site.id": "fourm",
          ...(actorDid ? { "actor.did": actorDid } : {}),
        },
        async () => {
          const store = await this.storePromise;
          const fn = store[method] as (...a: unknown[]) => unknown;
          return fn(...args);
        },
      );
      return {
        ok: true,
        value: value as Awaited<ReturnType<FourmStore[K]>>,
      };
    } catch (err) {
      if (err instanceof FourmError) {
        return { ok: false, status: err.status, error: err.message };
      }
      return {
        ok: false,
        status: 500,
        error: err instanceof Error ? err.message : "Internal error",
      };
    }
  }
}
