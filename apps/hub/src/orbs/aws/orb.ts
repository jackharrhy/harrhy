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
const DEFAULT_AWS_ORB_ROLE_ARN = "arn:aws:iam::047260868862:role/jack-aws-orb";

/**
 * Operator-only singleton Data Orb for AWS:
 * authenticates via auth.harrhy.xyz OIDC (sts:AssumeRoleWithWebIdentity, zero
 * static AWS keys) and polls CloudWatch AWS/Billing EstimatedCharges + canary.
 */
export class AwsOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<AwsStore>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    const sql = ctx.storage.sql as unknown as DurableSqlStorage;
    const signingJwk = env.OIDC_SIGNING_JWK?.trim();
    const roleArn = env.AWS_ORB_ROLE_ARN?.trim() || DEFAULT_AWS_ORB_ROLE_ARN;
    this.storePromise = createAwsStore(sql, {
      fetchFn: (input, init) => fetch(input, init),
      oidcAuth: signingJwk ? { signingJwk, roleArn } : null,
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
