import { DurableObject } from "cloudflare:workers";
import type {
  DurableSqlStorage,
  OrbInvokePrincipal,
  OrbManifest,
} from "@harrhy/orbit";
import { getOperatorDid, type HubEnv } from "../../env.ts";
import { runHubOrbOperationLog } from "../../logging.ts";
import type { AwsBillingSnapshot } from "./client.ts";
import { createAwsStore, type AwsStore } from "./store.ts";

const ALARM_INTERVAL_MS = 6 * 60 * 60 * 1000;
const RETRY_ALARM_INTERVAL_MS = 15 * 60 * 1000;
const DEFAULT_AWS_ORB_ROLE_ARN = "arn:aws:iam::047260868862:role/jack-aws-orb";

function resolveInfraSpendUrl(env: HubEnv): string | null {
  const raw = env as unknown as Record<string, string | undefined>;
  const base =
    raw.INFRA_INGEST_URL?.trim() ||
    raw.TELEMETRY_ENDPOINT?.trim() ||
    env.TELEMETRY_OTLP_URL?.trim();
  if (!base) return null;
  try {
    return new URL("/v1/cloud/spend", base).toString();
  } catch {
    return null;
  }
}

function accountIdFromRoleArn(roleArn: string): string {
  const match = /arn:aws:iam::(\d{12}):/.exec(roleArn);
  return match?.[1] ?? "total";
}

async function pushCloudSpendToInfra(
  env: HubEnv,
  roleArn: string,
  billing: AwsBillingSnapshot,
  delta24hUsd: number,
): Promise<void> {
  const url = resolveInfraSpendUrl(env);
  const token = env.TELEMETRY_TOKEN?.trim();
  if (!url || !token) return;

  const payload = {
    provider: "aws" as const,
    accountId: accountIdFromRoleArn(roleArn),
    accountLabel: "AWS Organization",
    date: new Date(billing.fetchedAtMs).toISOString().slice(0, 10),
    dailyUsd: Math.max(0, delta24hUsd),
    monthToDateUsd: billing.totalUsd,
    currency: "USD",
    byService: billing.byService,
    recordedAtMs: billing.fetchedAtMs,
  };

  await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(5000),
  });
}

/**
 * Operator-only singleton Data Orb for AWS:
 * authenticates via auth.harrhy.xyz OIDC (sts:AssumeRoleWithWebIdentity, zero
 * static AWS keys) and polls CloudWatch AWS/Billing EstimatedCharges + canary.
 */
export class AwsOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<AwsStore>;
  private readonly roleArn: string;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    const sql = ctx.storage.sql as unknown as DurableSqlStorage;
    const signingJwk = env.OIDC_SIGNING_JWK?.trim();
    this.roleArn = env.AWS_ORB_ROLE_ARN?.trim() || DEFAULT_AWS_ORB_ROLE_ARN;
    this.storePromise = createAwsStore(sql, {
      fetchFn: (input, init) => fetch(input, init),
      oidcAuth: signingJwk ? { signingJwk, roleArn: this.roleArn } : null,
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
    let nextAlarmMs = ALARM_INTERVAL_MS;
    try {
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
          if (res.billing && res.billing.readings.length > 0) {
            this.ctx.waitUntil(
              pushCloudSpendToInfra(
                this.env,
                this.roleArn,
                res.billing,
                res.spike?.delta24hUsd ?? 0,
              ).catch(() => {}),
            );
          }
        },
      );
    } catch {
      nextAlarmMs = RETRY_ALARM_INTERVAL_MS;
    } finally {
      await this.ctx.storage.setAlarm(Date.now() + nextAlarmMs);
    }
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
