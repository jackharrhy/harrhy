import { desc, eq } from "drizzle-orm";
import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";
import {
  createOperatorAuthorize,
  defineOrb,
  orbMethod,
  orbQuery,
  OrbRuntime,
  z,
  type OrbInvokePrincipal,
  type OrbManifest,
  type OrbStorageInput,
} from "@harrhy/orbit";
import type { FeedFetch } from "../../shared/feed-fetch.ts";
import { signOidcJwt } from "../../shared/oidc-issuer.ts";
import {
  assumeAwsRoleWithWebIdentity,
  checkAwsCanary,
  fetchAwsBillingSnapshot,
  type AwsBillingSnapshot,
  type AwsCanaryCheck,
  type AwsCredentials,
} from "./client.ts";

const awsBillingReadings = sqliteTable("aws_billing_readings", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  month: text("month").notNull(),
  account_id: text("account_id").notNull(),
  service_name: text("service_name").notNull(),
  currency: text("currency").notNull(),
  estimated_usd: real("estimated_usd").notNull(),
  first_seen_at: integer("first_seen_at").notNull(),
  last_seen_at: integer("last_seen_at").notNull(),
});

const awsCanaryChecks = sqliteTable("aws_canary_checks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  checked_at: integer("checked_at").notNull(),
  ok: integer("ok").notNull(),
  status: integer("status"),
  latency_ms: integer("latency_ms").notNull(),
  region: text("region"),
  cold_start: integer("cold_start"),
  error: text("error"),
});

const awsSpendAlerts = sqliteTable("aws_spend_alerts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  alerted_at: integer("alerted_at").notNull(),
  month: text("month").notNull(),
  total_usd: real("total_usd").notNull(),
  delta_24h_usd: real("delta_24h_usd").notNull(),
  reason: text("reason").notNull(),
  email_sent: integer("email_sent").notNull(),
});

export type AwsBillingReadingRow = typeof awsBillingReadings.$inferSelect;

const awsSchema = {
  awsBillingReadings,
  awsCanaryChecks,
  awsSpendAlerts,
};

export interface AwsBillingSpikeResult {
  readonly triggered: boolean;
  readonly reason: string | null;
  readonly delta24hUsd: number;
}

export interface AwsOrbSnapshot {
  readonly configured: boolean;
  readonly month: string;
  readonly totalUsd: number | null;
  readonly delta24hUsd: number;
  readonly byAccount: Record<string, number>;
  readonly byService: Record<string, number>;
  readonly lastBillingAt: number | null;
  readonly lastCanary: {
    readonly checkedAt: number;
    readonly ok: boolean;
    readonly status: number | null;
    readonly latencyMs: number;
    readonly region: string | null;
    readonly error: string | null;
  } | null;
  readonly lastAlert: {
    readonly alertedAt: number;
    readonly reason: string;
    readonly totalUsd: number;
    readonly emailSent: boolean;
  } | null;
}

interface AwsOidcAuthConfig {
  readonly signingJwk: string;
  readonly roleArn: string;
  readonly issuer?: string;
  readonly subject?: string;
}

export interface AwsStoreOptions {
  readonly fetchFn: FeedFetch;
  readonly oidcAuth?: AwsOidcAuthConfig | null;
  readonly credentials?: AwsCredentials | null;
  readonly nightmailApiKey?: string | null;
  readonly alertEmailTo?: string | null;
  readonly alertEmailFrom?: string | null;
  readonly canaryUrl?: string;
  readonly now?: () => number;
  readonly operatorDid?: string | null;
}

const ALERT_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const SPIKE_DELTA_USD = 5;
const MONTHLY_THRESHOLD_USD = 25;

export function evaluateAwsBillingSpike(
  currentTotalUsd: number,
  prev24hTotalUsd: number | null,
  prevTotalUsd: number | null,
): AwsBillingSpikeResult {
  const baseline = prev24hTotalUsd ?? prevTotalUsd ?? 0;
  // Handle UTC month boundary reset (current < baseline)
  const delta24hUsd =
    currentTotalUsd >= baseline ? currentTotalUsd - baseline : currentTotalUsd;

  if (delta24hUsd >= SPIKE_DELTA_USD) {
    return {
      triggered: true,
      reason: `AWS estimated charges jumped +$${delta24hUsd.toFixed(2)} in 24h (now $${currentTotalUsd.toFixed(2)} MTD)`,
      delta24hUsd,
    };
  }
  if (
    currentTotalUsd >= MONTHLY_THRESHOLD_USD &&
    (prevTotalUsd ?? 0) < MONTHLY_THRESHOLD_USD
  ) {
    return {
      triggered: true,
      reason: `AWS month-to-date charges crossed $${MONTHLY_THRESHOLD_USD} (now $${currentTotalUsd.toFixed(2)})`,
      delta24hUsd,
    };
  }
  return { triggered: false, reason: null, delta24hUsd };
}

export async function createAwsStore(
  storage: OrbStorageInput,
  options: AwsStoreOptions,
) {
  const clock = options.now ?? Date.now;
  const awsOrb = defineOrb({
    id: "harrhy.aws",
    schema: awsSchema,
    views: {},
    queries: {
      snapshot: orbQuery(z.object({}), () => snapshot(), {
        description:
          "Read latest AWS CloudWatch EstimatedCharges, canary status, and recent spend alerts",
      }),
      readings: orbQuery(
        z.object({
          limit: z.number().int().positive().max(500).optional(),
        }),
        (_ctx, input) => listReadings(input.limit ?? 100),
        { description: "Read historical AWS billing readings" },
      ),
    },
    methods: {
      pollNow: orbMethod(z.object({}), async () => poll(), {
        description:
          "Poll AWS canary and CloudWatch AWS/Billing EstimatedCharges immediately",
      }),
    },
  });

  const runtime = new OrbRuntime(storage, awsOrb, {
    pollIntervalMs: 0,
    authorize:
      options.operatorDid !== undefined
        ? createOperatorAuthorize(options.operatorDid)
        : undefined,
  });
  await runtime.ensureMigrated();
  const db = runtime.db;

  function listReadings(limit: number): AwsBillingReadingRow[] {
    return db
      .select()
      .from(awsBillingReadings)
      .orderBy(desc(awsBillingReadings.last_seen_at))
      .limit(limit)
      .all();
  }

  function snapshot(): AwsOrbSnapshot {
    const now = clock();
    const currentMonth = new Date(now).toISOString().slice(0, 7);
    const monthRows = db
      .select()
      .from(awsBillingReadings)
      .where(eq(awsBillingReadings.month, currentMonth))
      .orderBy(desc(awsBillingReadings.last_seen_at))
      .all();

    let totalUsd: number | null = null;
    let lastBillingAt: number | null = null;
    const byAccount: Record<string, number> = {};
    const byService: Record<string, number> = {};

    for (const r of monthRows) {
      if (lastBillingAt === null || r.last_seen_at > lastBillingAt) {
        lastBillingAt = r.last_seen_at;
      }
      if (r.account_id === "total" && r.service_name === "total") {
        if (totalUsd === null) totalUsd = r.estimated_usd;
      } else if (r.account_id !== "total" && r.service_name === "total") {
        if (!(r.account_id in byAccount)) {
          byAccount[r.account_id] = r.estimated_usd;
        }
      } else if (r.account_id === "total" && r.service_name !== "total") {
        if (!(r.service_name in byService)) {
          byService[r.service_name] = r.estimated_usd;
        }
      }
    }

    const totalSeries = monthRows.filter(
      (r) => r.account_id === "total" && r.service_name === "total",
    );
    const cutoff24h = now - 24 * 60 * 60 * 1000;
    const prev24h = totalSeries.find((r) => r.last_seen_at <= cutoff24h);
    const delta24hUsd =
      totalUsd !== null && prev24h
        ? Math.max(0, totalUsd - prev24h.estimated_usd)
        : 0;

    const canaryRow = db
      .select()
      .from(awsCanaryChecks)
      .orderBy(desc(awsCanaryChecks.checked_at))
      .limit(1)
      .get();

    const alertRow = db
      .select()
      .from(awsSpendAlerts)
      .orderBy(desc(awsSpendAlerts.alerted_at))
      .limit(1)
      .get();

    return {
      configured: Boolean(
        (options.oidcAuth?.signingJwk && options.oidcAuth?.roleArn) ||
        (options.credentials?.accessKeyId &&
          options.credentials?.secretAccessKey),
      ),
      month: currentMonth,
      totalUsd,
      delta24hUsd,
      byAccount,
      byService,
      lastBillingAt,
      lastCanary: canaryRow
        ? {
            checkedAt: canaryRow.checked_at,
            ok: canaryRow.ok === 1,
            status: canaryRow.status,
            latencyMs: canaryRow.latency_ms,
            region: canaryRow.region,
            error: canaryRow.error,
          }
        : null,
      lastAlert: alertRow
        ? {
            alertedAt: alertRow.alerted_at,
            reason: alertRow.reason,
            totalUsd: alertRow.total_usd,
            emailSent: alertRow.email_sent === 1,
          }
        : null,
    };
  }

  async function sendAlertEmail(
    reason: string,
    totalUsd: number,
    billing: AwsBillingSnapshot,
  ): Promise<boolean> {
    const apiKey = options.nightmailApiKey?.trim();
    if (!apiKey) return false;
    const to = options.alertEmailTo?.trim() || "jack@harrhy.xyz";
    const from = options.alertEmailFrom?.trim() || "infra@harrhy.xyz";
    const services = Object.entries(billing.byService)
      .toSorted((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([k, v]) => `- ${k}: $${v.toFixed(2)}`)
      .join("\n");
    const emailBody = [
      "AWS billing spike detected by AwsOrb",
      "",
      reason,
      `Month-to-date total: $${totalUsd.toFixed(2)} USD`,
      services ? `\nBy service:\n${services}` : "",
      "",
      "Inspect: https://infra.harrhy.xyz/cloud?tab=spend",
    ].join("\n");
    try {
      const res = await options.fetchFn("https://nightmail.dev/v1/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from,
          to,
          subject: `[infra] AWS spend alert: $${totalUsd.toFixed(2)} MTD`,
          text: emailBody,
        }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async function poll(): Promise<{
    canary: AwsCanaryCheck;
    billing: AwsBillingSnapshot | null;
    spike: AwsBillingSpikeResult | null;
    emailSent: boolean;
  }> {
    const now = clock();
    const canary = await checkAwsCanary(options.canaryUrl, options.fetchFn);
    db.insert(awsCanaryChecks)
      .values({
        checked_at: now,
        ok: canary.ok ? 1 : 0,
        status: canary.status,
        latency_ms: canary.latencyMs,
        region: canary.region ?? null,
        cold_start:
          canary.coldStart === undefined ? null : canary.coldStart ? 1 : 0,
        error: canary.error ?? null,
      })
      .run();

    let billing: AwsBillingSnapshot | null = null;
    let spike: AwsBillingSpikeResult | null = null;
    let emailSent = false;

    let creds: AwsCredentials | null = null;
    if (options.oidcAuth?.signingJwk && options.oidcAuth?.roleArn) {
      const jwt = await signOidcJwt(options.oidcAuth.signingJwk, {
        iss: options.oidcAuth.issuer ?? "https://auth.harrhy.xyz",
        sub: options.oidcAuth.subject ?? "orb:aws",
        aud: "sts.amazonaws.com",
        ttlSeconds: 300,
        nowSec: Math.floor(now / 1000),
      });
      creds = await assumeAwsRoleWithWebIdentity(
        {
          roleArn: options.oidcAuth.roleArn,
          webIdentityToken: jwt,
          roleSessionName: "harrhy-aws-orb",
          durationSeconds: 900,
        },
        options.fetchFn,
      );
    } else if (
      options.credentials?.accessKeyId &&
      options.credentials?.secretAccessKey
    ) {
      creds = options.credentials;
    }

    if (creds) {
      const prevSnap = snapshot();
      const currentMonth = new Date(now).toISOString().slice(0, 7);
      const prev24hCutoff = now - 24 * 60 * 60 * 1000;
      const prev24hRow = db
        .select()
        .from(awsBillingReadings)
        .where(eq(awsBillingReadings.month, currentMonth))
        .orderBy(desc(awsBillingReadings.last_seen_at))
        .all()
        .find(
          (r) =>
            r.account_id === "total" &&
            r.service_name === "total" &&
            r.last_seen_at <= prev24hCutoff,
        );

      billing = await fetchAwsBillingSnapshot(
        creds,
        options.fetchFn,
        new Date(now),
      );

      // Deduplicate unchanged readings for the same (month, account, service)
      const upsertReading = (
        accountId: string,
        serviceName: string,
        currency: string,
        estimatedUsd: number,
      ) => {
        const latest = db
          .select()
          .from(awsBillingReadings)
          .where(eq(awsBillingReadings.month, currentMonth))
          .orderBy(desc(awsBillingReadings.last_seen_at))
          .all()
          .find(
            (r) => r.account_id === accountId && r.service_name === serviceName,
          );
        if (latest && Math.abs(latest.estimated_usd - estimatedUsd) < 0.005) {
          db.update(awsBillingReadings)
            .set({ last_seen_at: now })
            .where(eq(awsBillingReadings.id, latest.id))
            .run();
        } else {
          db.insert(awsBillingReadings)
            .values({
              month: currentMonth,
              account_id: accountId,
              service_name: serviceName,
              currency,
              estimated_usd: estimatedUsd,
              first_seen_at: now,
              last_seen_at: now,
            })
            .run();
        }
      };

      if (billing.readings.length > 0 && billing.totalUsd !== null) {
        upsertReading("total", "total", "USD", billing.totalUsd);
        for (const r of billing.readings) {
          upsertReading(
            r.linkedAccount,
            r.serviceName,
            r.currency,
            r.estimatedUsd,
          );
        }

        spike = evaluateAwsBillingSpike(
          billing.totalUsd,
          prev24hRow?.estimated_usd ?? null,
          prevSnap.totalUsd,
        );

        if (spike.triggered && spike.reason) {
          const lastAlert = db
            .select()
            .from(awsSpendAlerts)
            .orderBy(desc(awsSpendAlerts.alerted_at))
            .limit(1)
            .get();
          const cooldownOk =
            !lastAlert || now - lastAlert.alerted_at >= ALERT_COOLDOWN_MS;
          if (cooldownOk) {
            emailSent = await sendAlertEmail(
              spike.reason,
              billing.totalUsd,
              billing,
            );
          }
          db.insert(awsSpendAlerts)
            .values({
              alerted_at: now,
              month: currentMonth,
              total_usd: billing.totalUsd,
              delta_24h_usd: spike.delta24hUsd,
              reason: spike.reason,
              email_sent: emailSent ? 1 : 0,
            })
            .run();
        }
      }
    }

    return { canary, billing, spike, emailSent };
  }

  return {
    poll,
    snapshot,
    listReadings,
    describe(): OrbManifest {
      return runtime.describe();
    },
    invoke(
      op: string,
      input: unknown,
      principal: OrbInvokePrincipal | null,
    ): Promise<unknown> {
      return runtime.invoke(op, input, principal);
    },
  };
}

export type AwsStore = Awaited<ReturnType<typeof createAwsStore>>;
