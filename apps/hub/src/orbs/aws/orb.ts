import { DurableObject } from "cloudflare:workers";
import type {
  DurableSqlStorage,
  OrbInvokePrincipal,
  OrbManifest,
} from "@harrhy/orbit";
import { getOperatorDid, type HubEnv } from "../../env.ts";
import { runHubOrbOperationLog } from "../../logging.ts";
import { createAwsStore, type AwsStore } from "./store.ts";

const ALARM_INTERVAL_MS = 6 * 60 * 60 * 1000;

/**
 * Operator-only singleton Data Orb for AWS:
 * polls CloudWatch AWS/Billing EstimatedCharges (free tier ListMetrics +
 * GetMetricStatistics) and the aws.harrhy.xyz Lambda canary on a 6h alarm.
 */
export class AwsOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<AwsStore>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    const sql = ctx.storage.sql as unknown as DurableSqlStorage;
    const accessKeyId = env.AWS_ORB_ACCESS_KEY_ID?.trim();
    const secretAccessKey = env.AWS_ORB_SECRET_ACCESS_KEY?.trim();
    this.storePromise = createAwsStore(sql, {
      fetchFn: (input, init) => fetch(input, init),
      credentials:
        accessKeyId && secretAccessKey
          ? { accessKeyId, secretAccessKey }
          : null,
      nightmailApiKey: env.NIGHTMAIL_API_KEY ?? null,
      operatorDid: getOperatorDid(env),
    });
  }

  async start(): Promise<void> {
    const existing = await this.ctx.storage.getAlarm();
    if (existing === null) {
      await this.ctx.storage.setAlarm(Date.now() + 30_000);
    }
  }

  async alarm(): Promise<void> {
    await runHubOrbOperationLog(
      this.env,
      (p) => this.ctx.waitUntil(p),
      {
        orb: "do:AwsOrbObject" as Parameters<
          typeof runHubOrbOperationLog
        >[2]["orb"],
        op: "alarm",
        "orb.transport": "alarm",
        "site.id": "aws",
      },
      async (log) => {
        const store = await this.storePromise;
        const res = await store.poll();
        log.set({
          "aws.canary_ok": res.canary.ok,
          "aws.canary_latency_ms": res.canary.latencyMs,
          ...(res.billing
            ? {
                "aws.mtd_usd": res.billing.totalUsd,
                "aws.metrics_discovered": res.billing.metricsDiscovered,
              }
            : {}),
          ...(res.spike?.triggered
            ? {
                "aws.spend_spike": true,
                "aws.spend_spike_reason": res.spike.reason ?? "",
                "aws.alert_email_sent": res.emailSent,
              }
            : {}),
        });
        if (res.spike?.triggered) {
          throw new Error(res.spike.reason ?? "AWS spend spike detected");
        }
      },
    ).finally(async () => {
      await this.ctx.storage.setAlarm(Date.now() + ALARM_INTERVAL_MS);
    });
  }

  async snapshot() {
    return (await this.storePromise).snapshot();
  }

  async pollNow() {
    return (await this.storePromise).poll();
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
