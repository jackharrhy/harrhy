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
  readonly metricsDiscovered: number;
  readonly totalUsd: number;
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

const enc = new TextEncoder();

function toHex(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

async function sha256Hex(data: string): Promise<string> {
  return toHex(await crypto.subtle.digest("SHA-256", enc.encode(data)));
}

async function hmacSha256(
  key: ArrayBuffer | Uint8Array,
  data: string,
): Promise<ArrayBuffer> {
  const rawKey = key instanceof Uint8Array ? new Uint8Array(key) : key;
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    rawKey,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return crypto.subtle.sign("HMAC", cryptoKey, enc.encode(data));
}

async function deriveSigningKey(
  secretAccessKey: string,
  dateStamp: string,
  region: string,
  service: string,
): Promise<ArrayBuffer> {
  const kDate = await hmacSha256(
    enc.encode(`AWS4${secretAccessKey}`),
    dateStamp,
  );
  const kRegion = await hmacSha256(kDate, region);
  const kService = await hmacSha256(kRegion, service);
  return hmacSha256(kService, "aws4_request");
}

function formatAmzDate(now: Date): { amzDate: string; dateStamp: string } {
  const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

/**
 * Signs and executes a CloudWatch Query API POST request in us-east-1 using
 * WebCrypto SubtleCrypto SigV4 (zero AWS SDK dependencies).
 */
async function signedCloudWatchQuery(
  creds: AwsCredentials,
  params: URLSearchParams,
  fetchFn: FeedFetch = fetch,
  now = new Date(),
): Promise<string> {
  const body = params.toString();
  const { amzDate, dateStamp } = formatAmzDate(now);
  const payloadHash = await sha256Hex(body);
  const contentType = "application/x-www-form-urlencoded; charset=utf-8";

  const canonicalHeaders =
    `content-type:${contentType}\n` +
    `host:${CLOUDWATCH_HOST}\n` +
    `x-amz-date:${amzDate}\n` +
    (creds.sessionToken ? `x-amz-security-token:${creds.sessionToken}\n` : "");
  const signedHeaders = creds.sessionToken
    ? "content-type;host;x-amz-date;x-amz-security-token"
    : "content-type;host;x-amz-date";

  const canonicalRequest = [
    "POST",
    "/",
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${REGION}/${SERVICE}/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join("\n");

  const signingKey = await deriveSigningKey(
    creds.secretAccessKey,
    dateStamp,
    REGION,
    SERVICE,
  );
  const signature = toHex(await hmacSha256(signingKey, stringToSign));
  const authorization =
    `AWS4-HMAC-SHA256 Credential=${creds.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const res = await fetchFn(CLOUDWATCH_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": contentType,
      "X-Amz-Date": amzDate,
      ...(creds.sessionToken
        ? { "X-Amz-Security-Token": creds.sessionToken }
        : {}),
      Authorization: authorization,
    },
    body,
    signal: AbortSignal.timeout(8000),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(
      `CloudWatch ${params.get("Action") ?? "query"} failed (${res.status}): ${text.slice(0, 300)}`,
    );
  }
  return text;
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
    },
    body: params.toString(),
    signal: AbortSignal.timeout(8000),
  });
  const xml = await res.text();
  if (!res.ok) {
    throw new Error(
      `STS AssumeRoleWithWebIdentity failed (${res.status}): ${xml.slice(0, 300)}`,
    );
  }
  const accessKeyId = xml.match(/<AccessKeyId>([^<]+)<\/AccessKeyId>/)?.[1];
  const secretAccessKey = xml.match(
    /<SecretAccessKey>([^<]+)<\/SecretAccessKey>/,
  )?.[1];
  const sessionToken = xml.match(/<SessionToken>([^<]+)<\/SessionToken>/)?.[1];
  if (!accessKeyId || !secretAccessKey || !sessionToken) {
    throw new Error(
      "STS AssumeRoleWithWebIdentity returned incomplete credentials",
    );
  }
  return { accessKeyId, secretAccessKey, sessionToken };
}

export function parseListMetricsXml(xml: string): AwsBillingMetricDim[] {
  const out: AwsBillingMetricDim[] = [];
  const metricsBlock = xml.match(/<Metrics>([\s\S]*?)<\/Metrics>/)?.[1] ?? "";
  const memberRe = /<member>([\s\S]*?)<\/member>/g;
  // Extract top-level Metric members by matching <Dimensions> blocks inside <Metrics>
  const dimBlockRe = /<Dimensions>([\s\S]*?)<\/Dimensions>/g;
  let dm: RegExpExecArray | null;
  while ((dm = dimBlockRe.exec(metricsBlock)) !== null) {
    const dims = new Map<string, string>();
    let m: RegExpExecArray | null;
    memberRe.lastIndex = 0;
    while ((m = memberRe.exec(dm[1]!)) !== null) {
      const name = m[1]!.match(/<Name>([^<]+)<\/Name>/)?.[1]?.trim();
      const value = m[1]!.match(/<Value>([^<]+)<\/Value>/)?.[1]?.trim();
      if (name && value) dims.set(name, value);
    }
    const currency = dims.get("Currency");
    if (!currency) continue;
    out.push({
      currency,
      ...(dims.get("LinkedAccount")
        ? { linkedAccount: dims.get("LinkedAccount") }
        : {}),
      ...(dims.get("ServiceName")
        ? { serviceName: dims.get("ServiceName") }
        : {}),
    });
  }
  return out;
}

export function parseGetMetricStatisticsXml(
  xml: string,
): { maximum: number; timestamp: string } | null {
  const dpBlock = xml.match(/<Datapoints>([\s\S]*?)<\/Datapoints>/)?.[1] ?? "";
  const memberRe = /<member>([\s\S]*?)<\/member>/g;
  let latest: { maximum: number; timestamp: string } | null = null;
  let m: RegExpExecArray | null;
  while ((m = memberRe.exec(dpBlock)) !== null) {
    const maxRaw = m[1]!.match(/<Maximum>([^<]+)<\/Maximum>/)?.[1]?.trim();
    const ts = m[1]!.match(/<Timestamp>([^<]+)<\/Timestamp>/)?.[1]?.trim();
    if (!maxRaw || !ts) continue;
    const maximum = Number(maxRaw);
    if (!Number.isFinite(maximum)) continue;
    if (!latest || ts > latest.timestamp) {
      latest = { maximum, timestamp: ts };
    }
  }
  return latest;
}

/**
 * Discovers all active AWS/Billing EstimatedCharges dimensions via free ListMetrics,
 * then queries each via free GetMetricStatistics (never paid GetMetricData or Cost Explorer).
 */
export async function fetchAwsBillingSnapshot(
  creds: AwsCredentials,
  fetchFn: FeedFetch = fetch,
  now = new Date(),
): Promise<AwsBillingSnapshot> {
  const listParams = new URLSearchParams({
    Action: "ListMetrics",
    Version: "2010-08-01",
    Namespace: "AWS/Billing",
    MetricName: "EstimatedCharges",
  });
  const listXml = await signedCloudWatchQuery(creds, listParams, fetchFn, now);
  const discovered = parseListMetricsXml(listXml);

  const endTime = now.toISOString();
  const startTime = new Date(now.getTime() - 12 * 60 * 60 * 1000).toISOString();

  const readings: AwsBillingReading[] = [];
  let totalUsd = 0;
  let hasAggregateTotal = false;
  const byAccount: Record<string, number> = {};
  const byService: Record<string, number> = {};

  for (const dim of discovered) {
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

    const statsXml = await signedCloudWatchQuery(
      creds,
      statsParams,
      fetchFn,
      now,
    );
    const point = parseGetMetricStatisticsXml(statsXml);
    if (!point) continue;

    const linkedAccount = dim.linkedAccount ?? "total";
    const serviceName = dim.serviceName ?? "total";
    readings.push({
      currency: dim.currency,
      linkedAccount,
      serviceName,
      estimatedUsd: point.maximum,
      timestamp: point.timestamp,
    });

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
    const accountSum = Object.values(byAccount).reduce((a, b) => a + b, 0);
    const serviceSum = Object.values(byService).reduce((a, b) => a + b, 0);
    totalUsd = accountSum > 0 ? accountSum : serviceSum;
  }

  return {
    fetchedAtMs: now.getTime(),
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
