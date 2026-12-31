import { AwsClient } from "@harrhy/orbit/aws4fetch";
import { z } from "@harrhy/orbit";
import type { FeedFetch } from "../../shared/feed-fetch.ts";

export interface AwsCredentials {
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly sessionToken?: string;
}

export interface AwsBillingMetricDim {
  readonly currency: string;
  readonly linkedAccount?: string;
  readonly serviceName?: string;
}

interface AwsBillingReading {
  readonly currency: string;
  readonly linkedAccount: string;
  readonly serviceName: string;
  readonly estimatedUsd: number;
  readonly timestamp: string;
}

export interface AwsBillingSnapshot {
  readonly fetchedAtMs: number;
  readonly sampleTimestamp: string | null;
  readonly metricsDiscovered: number;
  readonly totalUsd: number | null;
  readonly byAccount: Record<string, number>;
  readonly byService: Record<string, number>;
  readonly readings: readonly AwsBillingReading[];
}

export interface AwsCanaryCheck {
  readonly url: string;
  readonly ok: boolean;
  readonly status: number | null;
  readonly latencyMs: number;
  readonly region?: string;
  readonly functionName?: string;
  readonly coldStart?: boolean;
  readonly invocations?: number;
  readonly timestamp?: string;
  readonly error?: string;
}

const CLOUDWATCH_HOST = "monitoring.us-east-1.amazonaws.com";
const CLOUDWATCH_ENDPOINT = `https://${CLOUDWATCH_HOST}/`;
const REGION = "us-east-1";
const SERVICE = "monitoring";
const MAX_LIST_METRICS_PAGES = 20;
const STATS_CONCURRENCY = 5;
const LOOKBACK_MS = 24 * 60 * 60 * 1000;

const stsAssumeRoleJsonSchema = z.object({
  AssumeRoleWithWebIdentityResponse: z.object({
    AssumeRoleWithWebIdentityResult: z.object({
      Credentials: z.object({
        AccessKeyId: z.string().min(1),
        SecretAccessKey: z.string().min(1),
        SessionToken: z.string().min(1),
      }),
    }),
  }),
});

const cwListMetricsJsonSchema = z.object({
  ListMetricsResponse: z.object({
    ListMetricsResult: z.object({
      Metrics: z
        .array(
          z.object({
            Dimensions: z
              .array(
                z.object({
                  Name: z.string(),
                  Value: z.string(),
                }),
              )
              .optional()
              .default([]),
          }),
        )
        .optional()
        .default([]),
      NextToken: z.string().nullable().optional(),
    }),
  }),
});

const cwGetMetricStatisticsJsonSchema = z.object({
  GetMetricStatisticsResponse: z.object({
    GetMetricStatisticsResult: z.object({
      Datapoints: z
        .array(
          z.object({
            Timestamp: z.union([z.number(), z.string()]),
            Maximum: z.number().optional(),
          }),
        )
        .optional()
        .default([]),
    }),
  }),
});

function formatAmzDateTime(now: Date): string {
  return now.toISOString().replace(/[:-]|\.\d{3}/g, "");
}

async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = Array.from<R>({ length: items.length });
  let next = 0;
  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (next < items.length) {
        const idx = next++;
        results[idx] = await worker(items[idx]!);
      }
    },
  );
  await Promise.all(workers);
  return results;
}

/**
 * Signs and executes a CloudWatch Query API POST request in us-east-1 using
 * `aws4fetch` (`AwsClient.sign`) and requesting JSON (`Accept: application/json`).
 */
async function signedCloudWatchQueryJson(
  aws: AwsClient,
  params: URLSearchParams,
  fetchFn: FeedFetch = fetch,
  now = new Date(),
): Promise<unknown> {
  const body = params.toString();
  const signed = await aws.sign(CLOUDWATCH_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
      Accept: "application/json",
    },
    body,
    aws: {
      datetime: formatAmzDateTime(now),
    },
  });

  const res = await fetchFn(signed.url, {
    method: signed.method,
    headers: signed.headers,
    body,
    signal: AbortSignal.timeout(8000),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(
      `CloudWatch ${params.get("Action") ?? "query"} failed (${res.status}): ${text.slice(0, 300)}`,
    );
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error(
      `CloudWatch ${params.get("Action") ?? "query"} returned invalid JSON`,
    );
  }
}

/**
 * Exchanges a short-lived auth.harrhy.xyz OIDC JWT for 15-minute temporary AWS
 * STS credentials via AssumeRoleWithWebIdentity (zero static AWS keys).
 */
export async function assumeAwsRoleWithWebIdentity(
  input: {
    roleArn: string;
    webIdentityToken: string;
    roleSessionName?: string;
    durationSeconds?: number;
  },
  fetchFn: FeedFetch = fetch,
): Promise<AwsCredentials> {
  const params = new URLSearchParams({
    Action: "AssumeRoleWithWebIdentity",
    Version: "2011-06-15",
    RoleArn: input.roleArn,
    RoleSessionName: input.roleSessionName ?? "harrhy-aws-orb",
    WebIdentityToken: input.webIdentityToken,
    DurationSeconds: String(input.durationSeconds ?? 900),
  });
  const res = await fetchFn("https://sts.us-east-1.amazonaws.com/", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
      Accept: "application/json",
    },
    body: params.toString(),
    signal: AbortSignal.timeout(8000),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(
      `STS AssumeRoleWithWebIdentity failed (${res.status}): ${text.slice(0, 300)}`,
    );
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("STS AssumeRoleWithWebIdentity returned invalid JSON");
  }
  const parsed = stsAssumeRoleJsonSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      "STS AssumeRoleWithWebIdentity returned incomplete credentials",
    );
  }
  const creds =
    parsed.data.AssumeRoleWithWebIdentityResponse
      .AssumeRoleWithWebIdentityResult.Credentials;
  return {
    accessKeyId: creds.AccessKeyId,
    secretAccessKey: creds.SecretAccessKey,
    sessionToken: creds.SessionToken,
  };
}

export function parseListMetricsJson(raw: unknown): {
  metrics: AwsBillingMetricDim[];
  nextToken: string | null;
} {
  const parsed = cwListMetricsJsonSchema.parse(raw);
  const result = parsed.ListMetricsResponse.ListMetricsResult;
  const metrics: AwsBillingMetricDim[] = [];

  for (const metric of result.Metrics) {
    const dims = new Map<string, string>();
    for (const d of metric.Dimensions) {
      const name = d.Name.trim();
      const value = d.Value.trim();
      if (name && value) dims.set(name, value);
    }
    const currency = dims.get("Currency");
    if (!currency) continue;
    metrics.push({
      currency,
      ...(dims.get("LinkedAccount")
        ? { linkedAccount: dims.get("LinkedAccount") }
        : {}),
      ...(dims.get("ServiceName")
        ? { serviceName: dims.get("ServiceName") }
        : {}),
    });
  }

  const nextToken = result.NextToken?.trim() || null;
  return { metrics, nextToken };
}

function parseDatapointTimestamp(raw: number | string): {
  ms: number;
  iso: string;
} | null {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return null;
    const ms = raw < 1e12 ? Math.round(raw * 1000) : Math.round(raw);
    return { ms, iso: new Date(ms).toISOString() };
  }
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return null;
  return { ms, iso: raw };
}

export function parseGetMetricStatisticsJson(
  raw: unknown,
  minTimestampMs?: number,
): { maximum: number; timestamp: string } | null {
  const parsed = cwGetMetricStatisticsJsonSchema.parse(raw);
  const datapoints =
    parsed.GetMetricStatisticsResponse.GetMetricStatisticsResult.Datapoints;

  let latest: { maximum: number; timestamp: string; ms: number } | null = null;
  for (const dp of datapoints) {
    if (typeof dp.Maximum !== "number" || !Number.isFinite(dp.Maximum)) {
      continue;
    }
    const ts = parseDatapointTimestamp(dp.Timestamp);
    if (!ts) continue;
    if (minTimestampMs !== undefined && ts.ms < minTimestampMs) {
      continue;
    }
    if (!latest || ts.ms > latest.ms) {
      latest = { maximum: dp.Maximum, timestamp: ts.iso, ms: ts.ms };
    }
  }
  return latest
    ? { maximum: latest.maximum, timestamp: latest.timestamp }
    : null;
}

/**
 * Discovers all active AWS/Billing EstimatedCharges dimensions via free ListMetrics
 * (following `NextToken` pagination), filters out `(LinkedAccount, ServiceName)`
 * cross-product metrics, then queries each via free GetMetricStatistics with
 * bounded concurrency (never paid GetMetricData or Cost Explorer).
 */
export async function fetchAwsBillingSnapshot(
  creds: AwsCredentials,
  fetchFn: FeedFetch = fetch,
  now = new Date(),
): Promise<AwsBillingSnapshot> {
  const aws = new AwsClient({
    accessKeyId: creds.accessKeyId,
    secretAccessKey: creds.secretAccessKey,
    sessionToken: creds.sessionToken,
    region: REGION,
    service: SERVICE,
  });

  const discovered: AwsBillingMetricDim[] = [];
  let nextToken: string | null = null;
  for (let page = 0; page < MAX_LIST_METRICS_PAGES; page += 1) {
    const listParams = new URLSearchParams({
      Action: "ListMetrics",
      Version: "2010-08-01",
      Namespace: "AWS/Billing",
      MetricName: "EstimatedCharges",
    });
    if (nextToken) {
      listParams.set("NextToken", nextToken);
    }
    const listJson = await signedCloudWatchQueryJson(
      aws,
      listParams,
      fetchFn,
      now,
    );
    const parsedPage = parseListMetricsJson(listJson);
    discovered.push(...parsedPage.metrics);
    nextToken = parsedPage.nextToken;
    if (!nextToken) break;
  }

  // Filter out (LinkedAccount && ServiceName) cross-product metrics before GetMetricStatistics.
  const targetDims = discovered.filter(
    (dim) => !(dim.linkedAccount && dim.serviceName),
  );

  // Clamp StartTime to start of current UTC month so Dec 31 datapoints never poison Jan 1.
  const startOfUtcMonthMs = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    1,
    0,
    0,
    0,
    0,
  );
  const startMs = Math.max(now.getTime() - LOOKBACK_MS, startOfUtcMonthMs);
  const startTime = new Date(startMs).toISOString();
  const endTime = now.toISOString();

  const queried = await mapLimit(targetDims, STATS_CONCURRENCY, async (dim) => {
    const statsParams = new URLSearchParams({
      Action: "GetMetricStatistics",
      Version: "2010-08-01",
      Namespace: "AWS/Billing",
      MetricName: "EstimatedCharges",
      StartTime: startTime,
      EndTime: endTime,
      Period: "21600",
      "Statistics.member.1": "Maximum",
    });
    let idx = 1;
    const addDim = (name: string, value: string) => {
      statsParams.set(`Dimensions.member.${idx}.Name`, name);
      statsParams.set(`Dimensions.member.${idx}.Value`, value);
      idx += 1;
    };
    addDim("Currency", dim.currency);
    if (dim.linkedAccount) addDim("LinkedAccount", dim.linkedAccount);
    if (dim.serviceName) addDim("ServiceName", dim.serviceName);

    const statsJson = await signedCloudWatchQueryJson(
      aws,
      statsParams,
      fetchFn,
      now,
    );
    const point = parseGetMetricStatisticsJson(statsJson, startOfUtcMonthMs);
    return point ? { dim, point } : null;
  });

  const readings: AwsBillingReading[] = [];
  let totalUsd: number | null = null;
  let sampleTimestamp: string | null = null;
  let sampleTimestampMs = -Infinity;
  let hasAggregateTotal = false;
  const byAccount: Record<string, number> = {};
  const byService: Record<string, number> = {};

  for (const item of queried) {
    if (!item) continue;
    const { dim, point } = item;
    const linkedAccount = dim.linkedAccount ?? "total";
    const serviceName = dim.serviceName ?? "total";
    readings.push({
      currency: dim.currency,
      linkedAccount,
      serviceName,
      estimatedUsd: point.maximum,
      timestamp: point.timestamp,
    });
    const ptMs = Date.parse(point.timestamp);
    if (Number.isFinite(ptMs) && ptMs > sampleTimestampMs) {
      sampleTimestampMs = ptMs;
      sampleTimestamp = point.timestamp;
    }

    if (!dim.linkedAccount && !dim.serviceName) {
      totalUsd = point.maximum;
      hasAggregateTotal = true;
    } else if (dim.linkedAccount && !dim.serviceName) {
      byAccount[dim.linkedAccount] = point.maximum;
    } else if (!dim.linkedAccount && dim.serviceName) {
      byService[dim.serviceName] = point.maximum;
    }
  }

  if (!hasAggregateTotal) {
    const accountValues = Object.values(byAccount);
    const serviceValues = Object.values(byService);
    if (accountValues.length > 0) {
      totalUsd = accountValues.reduce((a, b) => a + b, 0);
    } else if (serviceValues.length > 0) {
      totalUsd = serviceValues.reduce((a, b) => a + b, 0);
    }
  }

  return {
    fetchedAtMs: now.getTime(),
    sampleTimestamp,
    metricsDiscovered: discovered.length,
    totalUsd,
    byAccount,
    byService,
    readings,
  };
}

export async function checkAwsCanary(
  url = "https://aws.harrhy.xyz/?format=json",
  fetchFn: FeedFetch = fetch,
): Promise<AwsCanaryCheck> {
  const start = Date.now();
  try {
    const res = await fetchFn(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(5000),
    });
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      return { url, ok: false, status: res.status, latencyMs };
    }
    const body = (await res.json()) as {
      ok?: boolean;
      region?: string;
      functionName?: string;
      coldStart?: boolean;
      invocations?: number;
      timestamp?: string;
    };
    return {
      url,
      ok: body.ok !== false,
      status: res.status,
      latencyMs,
      region: body.region,
      functionName: body.functionName,
      coldStart: body.coldStart,
      invocations: body.invocations,
      timestamp: body.timestamp,
    };
  } catch (err) {
    return {
      url,
      ok: false,
      status: null,
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
