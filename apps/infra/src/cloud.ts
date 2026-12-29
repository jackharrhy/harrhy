import {
  CLOUD_INVENTORY,
  type CloudflareDnsRecordSpec,
} from "./cloud-inventory.gen.ts";
import type { TelemetryEnv } from "./env.ts";
import type { TelemetryEventRow } from "./otlp.ts";

export interface CloudSpendSample {
  readonly provider: "aws" | "cloudflare" | "other";
  readonly accountId: string;
  readonly accountLabel?: string;
  /** UTC date string YYYY-MM-DD for this daily spend reading. */
  readonly date: string;
  readonly dailyUsd: number;
  readonly monthToDateUsd: number;
  readonly forecastMonthUsd?: number;
  readonly currency: string;
  readonly byService?: Record<string, number>;
  readonly recordedAtMs?: number;
}

export function parseCloudSpendSample(
  raw: unknown,
): { ok: true; data: CloudSpendSample } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "Expected JSON object" };
  }
  const r = raw as Record<string, unknown>;
  const provider = r.provider;
  if (provider !== "aws" && provider !== "cloudflare" && provider !== "other") {
    return { ok: false, error: "provider must be aws, cloudflare, or other" };
  }
  const accountId = typeof r.accountId === "string" ? r.accountId.trim() : "";
  if (!accountId || accountId.length > 64) {
    return { ok: false, error: "accountId must be a non-empty string (<=64)" };
  }
  const date = typeof r.date === "string" ? r.date.trim() : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return { ok: false, error: "date must be YYYY-MM-DD" };
  }
  const dailyUsd = r.dailyUsd;
  const monthToDateUsd = r.monthToDateUsd;
  if (
    typeof dailyUsd !== "number" ||
    !Number.isFinite(dailyUsd) ||
    dailyUsd < 0 ||
    dailyUsd > 1_000_000
  ) {
    return {
      ok: false,
      error: "dailyUsd must be a non-negative finite number",
    };
  }
  if (
    typeof monthToDateUsd !== "number" ||
    !Number.isFinite(monthToDateUsd) ||
    monthToDateUsd < 0 ||
    monthToDateUsd > 1_000_000
  ) {
    return {
      ok: false,
      error: "monthToDateUsd must be a non-negative finite number",
    };
  }
  let forecastMonthUsd: number | undefined;
  if (r.forecastMonthUsd !== undefined) {
    if (
      typeof r.forecastMonthUsd !== "number" ||
      !Number.isFinite(r.forecastMonthUsd) ||
      r.forecastMonthUsd < 0 ||
      r.forecastMonthUsd > 1_000_000
    ) {
      return { ok: false, error: "forecastMonthUsd must be a valid number" };
    }
    forecastMonthUsd = r.forecastMonthUsd;
  }
  const accountLabel =
    typeof r.accountLabel === "string" && r.accountLabel.trim()
      ? r.accountLabel.trim().slice(0, 120)
      : undefined;
  const currency =
    typeof r.currency === "string" && r.currency.trim().length >= 3
      ? r.currency.trim().slice(0, 8).toUpperCase()
      : "USD";
  let byService: Record<string, number> | undefined;
  if (r.byService !== undefined) {
    if (!r.byService || typeof r.byService !== "object") {
      return { ok: false, error: "byService must be a map of service -> USD" };
    }
    byService = {};
    for (const [k, v] of Object.entries(
      r.byService as Record<string, unknown>,
    )) {
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0) {
        return { ok: false, error: `byService[${k}] must be >= 0` };
      }
      byService[k.slice(0, 120)] = v;
    }
  }
  const recordedAtMs =
    typeof r.recordedAtMs === "number" &&
    Number.isInteger(r.recordedAtMs) &&
    r.recordedAtMs > 0
      ? r.recordedAtMs
      : undefined;

  return {
    ok: true,
    data: {
      provider,
      accountId,
      ...(accountLabel ? { accountLabel } : {}),
      date,
      dailyUsd,
      monthToDateUsd,
      ...(forecastMonthUsd !== undefined ? { forecastMonthUsd } : {}),
      currency,
      ...(byService ? { byService } : {}),
      ...(recordedAtMs !== undefined ? { recordedAtMs } : {}),
    },
  };
}

export function makeCloudErrorEvent(input: {
  ts: number;
  siteId: string;
  operation: string;
  peerService: string;
  errorType: string;
  errorMessage: string;
  durationMs?: number | null;
  httpMethod?: string;
  httpRoute?: string;
  httpStatus?: number | null;
  raw?: unknown;
}): TelemetryEventRow {
  return {
    id: crypto.randomUUID(),
    ts: input.ts,
    start_ms: input.ts,
    received_at: input.ts,
    severity: "ERROR",
    service: "cloud",
    environment: "production",
    event_kind: "job",
    operation: input.operation,
    outcome: "error",
    trace_id: crypto.randomUUID().replace(/-/g, ""),
    span_id: crypto.randomUUID().replace(/-/g, "").slice(0, 16),
    parent_span_id: "",
    peer_service: input.peerService,
    span_kind: "internal",
    request_id: "",
    duration_ms: input.durationMs ?? null,
    site_id: input.siteId,
    actor_did: "",
    http_method: input.httpMethod ?? "",
    http_route: input.httpRoute ?? "",
    http_status: input.httpStatus ?? null,
    error_type: input.errorType,
    error_message: input.errorMessage,
    geo_country: "",
    geo_city: "",
    geo_colo: "",
    geo_lat: null,
    geo_lng: null,
    referer_host: "",
    ua_browser: "",
    ua_os: "",
    ua_device: "",
    is_bot: 0,
    visitor_hash: "",
    viewport_bucket: "",
    lcp_ms: null,
    inp_ms: null,
    cls: null,
    archived: 0,
    raw_json: JSON.stringify(input.raw ?? {}),
  };
}

export interface CloudSpendSpike {
  readonly triggered: boolean;
  readonly reason: string | null;
  readonly dailyDeltaUsd: number;
  readonly baselineDailyUsd: number;
}

export interface CloudSpendState {
  readonly samples: CloudSpendSample[];
  readonly lastAlertAtByKey: Record<string, number>;
  readonly lastSpike?: {
    readonly key: string;
    readonly date: string;
    readonly reason: string;
    readonly dailyUsd: number;
    readonly monthToDateUsd: number;
    readonly alertedAtMs: number;
    readonly emailSent: boolean;
  };
}

interface AwsCanaryCheckResult {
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

export interface DnsDriftItem {
  readonly key: string;
  readonly zone: string;
  readonly name: string;
  readonly type: string;
  readonly expected: string;
  readonly actual: readonly string[];
  readonly status: "ok" | "drift" | "missing" | "error";
  readonly error?: string;
}

export interface CloudLiveCheckResult {
  readonly checkedAtMs: number;
  readonly canary: AwsCanaryCheckResult;
  readonly dnsCheckedCount: number;
  readonly dnsDriftCount: number;
  readonly dnsItems: readonly DnsDriftItem[];
}

export interface CloudSnapshot {
  readonly checks: CloudLiveCheckResult | null;
  readonly spend: CloudSpendState;
}

const ALERT_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const ABSOLUTE_DAILY_SPIKE_USD = 5;
const RELATIVE_SPIKE_MIN_USD = 2;
const RELATIVE_SPIKE_MULTIPLIER = 2;
const MONTHLY_THRESHOLD_USD = 25;

export function cloudSpendKey(
  sample: Pick<CloudSpendSample, "provider" | "accountId">,
): string {
  return `${sample.provider}:${sample.accountId}`;
}

export function evaluateCloudSpendSpike(
  incoming: CloudSpendSample,
  history: readonly CloudSpendSample[],
): CloudSpendSpike {
  const sameAccount = history
    .filter(
      (s) =>
        s.provider === incoming.provider &&
        s.accountId === incoming.accountId &&
        s.date < incoming.date,
    )
    .toSorted((a, b) => b.date.localeCompare(a.date));

  const prev = sameAccount[0];
  const prevDaily = prev?.dailyUsd ?? 0;
  const dailyDeltaUsd = incoming.dailyUsd - prevDaily;

  const trailing = sameAccount.slice(0, 7);
  const baselineDailyUsd =
    trailing.length > 0
      ? trailing.reduce((sum, s) => sum + s.dailyUsd, 0) / trailing.length
      : 0;

  if (
    incoming.dailyUsd >= ABSOLUTE_DAILY_SPIKE_USD &&
    dailyDeltaUsd >= ABSOLUTE_DAILY_SPIKE_USD
  ) {
    return {
      triggered: true,
      reason: `Daily spend jumped by $${dailyDeltaUsd.toFixed(2)} to $${incoming.dailyUsd.toFixed(2)}/day`,
      dailyDeltaUsd,
      baselineDailyUsd,
    };
  }

  if (
    incoming.dailyUsd >= RELATIVE_SPIKE_MIN_USD &&
    baselineDailyUsd > 0 &&
    incoming.dailyUsd >= baselineDailyUsd * RELATIVE_SPIKE_MULTIPLIER
  ) {
    return {
      triggered: true,
      reason: `Daily spend ($${incoming.dailyUsd.toFixed(2)}) is ${(incoming.dailyUsd / baselineDailyUsd).toFixed(1)}x the 7d average ($${baselineDailyUsd.toFixed(2)})`,
      dailyDeltaUsd,
      baselineDailyUsd,
    };
  }

  if (
    incoming.monthToDateUsd >= MONTHLY_THRESHOLD_USD &&
    (prev?.monthToDateUsd ?? 0) < MONTHLY_THRESHOLD_USD
  ) {
    return {
      triggered: true,
      reason: `Month-to-date spend crossed $${MONTHLY_THRESHOLD_USD} (now $${incoming.monthToDateUsd.toFixed(2)})`,
      dailyDeltaUsd,
      baselineDailyUsd,
    };
  }

  return {
    triggered: false,
    reason: null,
    dailyDeltaUsd,
    baselineDailyUsd,
  };
}

export function shouldSendSpendAlertEmail(
  lastAlertAtMs: number | undefined,
  nowMs: number,
): boolean {
  if (!lastAlertAtMs) return true;
  return nowMs - lastAlertAtMs >= ALERT_COOLDOWN_MS;
}

export async function sendCloudSpendAlertEmail(
  env: TelemetryEnv,
  sample: CloudSpendSample,
  spike: CloudSpendSpike,
): Promise<{ sent: boolean; reason?: string }> {
  const apiKey = env.NIGHTMAIL_API_KEY?.trim();
  if (!apiKey) {
    return { sent: false, reason: "NIGHTMAIL_API_KEY not configured" };
  }
  const to = env.ALERT_EMAIL_TO?.trim() || "jack@harrhy.xyz";
  const from = env.ALERT_EMAIL_FROM?.trim() || "infra@harrhy.xyz";
  const baseUrl = (
    env.NIGHTMAIL_BASE_URL?.trim() || "https://nightmail.dev"
  ).replace(/\/+$/, "");

  const topServices = Object.entries(sample.byService ?? {})
    .toSorted((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([svc, cost]) => `- ${svc}: $${cost.toFixed(2)}`)
    .join("\n");

  const label = sample.accountLabel || sample.accountId;
  const subject = `[infra] Cloud spend spike on ${sample.provider.toUpperCase()} (${label}): $${sample.dailyUsd.toFixed(2)}/day`;
  const text = [
    `Cloud spend alert from infra.harrhy.xyz`,
    ``,
    `Provider: ${sample.provider.toUpperCase()} (${label})`,
    `Date: ${sample.date}`,
    `Daily spend: $${sample.dailyUsd.toFixed(2)} ${sample.currency}`,
    `Month-to-date: $${sample.monthToDateUsd.toFixed(2)} ${sample.currency}`,
    sample.forecastMonthUsd !== undefined
      ? `Forecast: $${sample.forecastMonthUsd.toFixed(2)} ${sample.currency}`
      : null,
    `Trigger: ${spike.reason ?? "spend spike"}`,
    topServices ? `\nTop services:\n${topServices}` : null,
    ``,
    `Inspect: https://infra.harrhy.xyz/cloud`,
  ]
    .filter((line) => line !== null)
    .join("\n");

  try {
    const res = await fetch(`${baseUrl}/v1/emails`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from, to, subject, text }),
    });
    if (!res.ok) {
      return { sent: false, reason: `HTTP ${res.status}` };
    }
    return { sent: true };
  } catch (err) {
    return {
      sent: false,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}

function normalizeDnsValue(type: string, raw: string): string {
  const trimmed = raw.trim();
  if (type === "TXT") {
    return trimmed.replace(/^"+|"+$/g, "").replace(/"\s+"/g, "");
  }
  return trimmed.toLowerCase().replace(/\.$/, "");
}

function expectedDnsValue(record: CloudflareDnsRecordSpec): string {
  if (record.type === "MX" && record.priority !== undefined) {
    return `${record.priority} ${normalizeDnsValue("MX", record.content)}`;
  }
  return normalizeDnsValue(record.type, record.content);
}

async function queryDohRecord(
  name: string,
  type: string,
): Promise<{ answers: string[]; error?: string }> {
  const url = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${encodeURIComponent(type)}`;
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/dns-json" },
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) {
      return { answers: [], error: `DoH HTTP ${res.status}` };
    }
    const body = (await res.json()) as {
      Answer?: Array<{ data?: string }>;
    };
    const answers = (body.Answer ?? [])
      .map((a) => a.data)
      .filter((d): d is string => typeof d === "string" && d.length > 0)
      .map((d) => normalizeDnsValue(type, d));
    return { answers };
  } catch (err) {
    return {
      answers: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function checkAwsCanary(
  url = CLOUD_INVENTORY.aws.canaryUrl,
): Promise<AwsCanaryCheckResult> {
  const start = Date.now();
  try {
    const res = await fetch(url, {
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

/**
 * Checks declarative Cloudflare CNAME/MX/TXT records (skipping wildcard `*`
 * and `var.*` Terraform placeholders) against live Cloudflare DoH to catch drift.
 */
export async function runCloudLiveChecks(opts?: {
  zone?: string;
}): Promise<CloudLiveCheckResult> {
  const canaryPromise = checkAwsCanary();

  const checkable = CLOUD_INVENTORY.cloudflare.records.filter((r) => {
    if (opts?.zone && r.zone !== opts.zone) return false;
    if (r.name.includes("*")) return false;
    if (r.content.startsWith("var.")) return false;
    return r.type === "CNAME" || r.type === "MX" || r.type === "TXT";
  });

  // Deduplicate DoH lookups by (name, type)
  const lookupCache = new Map<
    string,
    Promise<{ answers: string[]; error?: string }>
  >();
  for (const r of checkable) {
    const key = `${r.name}\0${r.type}`;
    if (!lookupCache.has(key)) {
      lookupCache.set(key, queryDohRecord(r.name, r.type));
    }
  }

  const [canary, resolvedEntries] = await Promise.all([
    canaryPromise,
    Promise.all(
      Array.from(lookupCache.entries()).map(
        async ([k, p]) => [k, await p] as const,
      ),
    ),
  ]);
  const answersByKey = new Map(resolvedEntries);

  const dnsItems: DnsDriftItem[] = checkable.map((r) => {
    const expected = expectedDnsValue(r);
    const lookup = answersByKey.get(`${r.name}\0${r.type}`);
    if (!lookup || lookup.error) {
      return {
        key: r.key,
        zone: r.zone,
        name: r.name,
        type: r.type,
        expected,
        actual: [],
        status: "error",
        error: lookup?.error ?? "lookup failed",
      };
    }
    const matched = lookup.answers.some((ans) => ans === expected);
    if (matched) {
      return {
        key: r.key,
        zone: r.zone,
        name: r.name,
        type: r.type,
        expected,
        actual: lookup.answers,
        status: "ok",
      };
    }
    return {
      key: r.key,
      zone: r.zone,
      name: r.name,
      type: r.type,
      expected,
      actual: lookup.answers,
      status: lookup.answers.length === 0 ? "missing" : "drift",
    };
  });

  const dnsDriftCount = dnsItems.filter((i) => i.status !== "ok").length;
  return {
    checkedAtMs: Date.now(),
    canary,
    dnsCheckedCount: dnsItems.length,
    dnsDriftCount,
    dnsItems,
  };
}
