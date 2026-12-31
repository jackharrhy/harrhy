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

const RR_TYPE_CODE: Readonly<Record<string, number>> = {
  A: 1,
  NS: 2,
  CNAME: 5,
  MX: 15,
  TXT: 16,
  AAAA: 28,
};

const CHECKABLE_RECORD_TYPES = new Set(["A", "AAAA", "CNAME", "MX", "TXT"]);
const DOH_CONCURRENCY_LIMIT = 8;

export function canonicalizeIpv6(raw: string): string {
  const input = raw.trim().toLowerCase();
  if (!input.includes(":")) return input;
  const parts = input.split("::");
  if (parts.length > 2) return input;

  const left = parts[0] ? parts[0].split(":") : [];
  const right = parts.length === 2 && parts[1] ? parts[1].split(":") : [];
  const missing = 8 - (left.length + right.length);
  if (parts.length === 1 && left.length !== 8) return input;
  if (parts.length === 2 && missing < 1) return input;

  const groups =
    parts.length === 2
      ? [...left, ...Array<string>(missing).fill("0"), ...right]
      : left;
  if (groups.length !== 8) return input;

  const nums: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return input;
    nums.push(Number.parseInt(g, 16));
  }

  // RFC 5952 longest run of consecutive zero hextets (length >= 2)
  let bestStart = -1;
  let bestLen = 0;
  let curStart = -1;
  let curLen = 0;
  for (let i = 0; i < nums.length; i++) {
    if (nums[i] === 0) {
      if (curStart === -1) curStart = i;
      curLen++;
      if (curLen > bestLen) {
        bestStart = curStart;
        bestLen = curLen;
      }
    } else {
      curStart = -1;
      curLen = 0;
    }
  }

  if (bestLen < 2) {
    return nums.map((n) => n.toString(16)).join(":");
  }
  const head = nums
    .slice(0, bestStart)
    .map((n) => n.toString(16))
    .join(":");
  const tail = nums
    .slice(bestStart + bestLen)
    .map((n) => n.toString(16))
    .join(":");
  return `${head}::${tail}`;
}

function normalizeDnsValue(type: string, raw: string): string {
  const trimmed = raw.trim();
  if (type === "TXT") {
    return trimmed.replace(/^"+|"+$/g, "").replace(/"\s+"/g, "");
  }
  if (type === "AAAA") {
    return canonicalizeIpv6(trimmed);
  }
  return trimmed.toLowerCase().replace(/\.$/, "");
}

function expectedDnsValue(record: CloudflareDnsRecordSpec): string {
  if (record.type === "MX" && record.priority !== undefined) {
    return `${record.priority} ${normalizeDnsValue("MX", record.content)}`;
  }
  return normalizeDnsValue(record.type, record.content);
}

interface DohLookupResult {
  readonly answers: string[];
  readonly rcode?: number;
  readonly error?: string;
}

export async function queryDohRecord(
  name: string,
  type: string,
  fetchFn: typeof fetch = fetch,
): Promise<DohLookupResult> {
  const url = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${encodeURIComponent(type)}`;
  try {
    const res = await fetchFn(url, {
      headers: { Accept: "application/dns-json" },
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) {
      return { answers: [], error: `DoH HTTP ${res.status}` };
    }
    const body = (await res.json()) as {
      Status?: number;
      Answer?: Array<{ type?: number; data?: string }>;
    };
    const rcode = typeof body.Status === "number" ? body.Status : 0;
    if (rcode === 3) {
      // NXDOMAIN -> missing, not an infrastructure error
      return { answers: [], rcode };
    }
    if (rcode !== 0) {
      return {
        answers: [],
        rcode,
        error: `DoH RCODE ${rcode}${rcode === 2 ? " (SERVFAIL)" : ""}`,
      };
    }

    const expectedTypeCode = RR_TYPE_CODE[type];
    const answers = Array.from(
      new Set(
        (body.Answer ?? [])
          .filter(
            (a) =>
              expectedTypeCode === undefined || a.type === expectedTypeCode,
          )
          .map((a) => a.data)
          .filter((d): d is string => typeof d === "string" && d.length > 0)
          .map((d) => normalizeDnsValue(type, d)),
      ),
    ).toSorted();
    return { answers, rcode };
  } catch (err) {
    return {
      answers: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function runWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = Array.from<R>({ length: items.length });
  let nextIdx = 0;
  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (nextIdx < items.length) {
        const idx = nextIdx++;
        results[idx] = await worker(items[idx]!);
      }
    },
  );
  await Promise.all(workers);
  return results;
}

async function checkAwsCanary(
  url = CLOUD_INVENTORY.aws.canaryUrl,
  fetchFn: typeof fetch = fetch,
): Promise<AwsCanaryCheckResult> {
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

export function mergeCloudLiveChecks(
  prev: CloudLiveCheckResult | null | undefined,
  next: CloudLiveCheckResult,
  zone?: string,
): CloudLiveCheckResult {
  if (!zone || !prev) return next;
  const nextKeys = new Set(next.dnsItems.map((i) => i.key));
  const preserved = prev.dnsItems.filter(
    (i) => i.zone !== zone && !nextKeys.has(i.key),
  );
  const mergedItems = [...preserved, ...next.dnsItems].toSorted(
    (a, b) =>
      a.zone.localeCompare(b.zone) ||
      a.name.localeCompare(b.name) ||
      a.type.localeCompare(b.type) ||
      a.key.localeCompare(b.key),
  );
  return {
    checkedAtMs: next.checkedAtMs,
    canary: next.canary,
    dnsCheckedCount: mergedItems.length,
    dnsDriftCount: mergedItems.filter((i) => i.status !== "ok").length,
    dnsItems: mergedItems,
  };
}

/**
 * Checks declarative Cloudflare A/AAAA/CNAME/MX/TXT records (skipping wildcard `*`,
 * proxied edge-rewritten records, and `var.*` placeholders) plus zone NS delegation
 * against live Cloudflare DoH to catch drift.
 */
export async function runCloudLiveChecks(opts?: {
  zone?: string;
  fetchFn?: typeof fetch;
  records?: readonly CloudflareDnsRecordSpec[];
  zones?: readonly string[];
}): Promise<CloudLiveCheckResult> {
  const fetchFn = opts?.fetchFn ?? fetch;
  const allRecords = opts?.records ?? CLOUD_INVENTORY.cloudflare.records;
  const allZones = opts?.zones ?? CLOUD_INVENTORY.cloudflare.zones;
  const canaryPromise = checkAwsCanary(CLOUD_INVENTORY.aws.canaryUrl, fetchFn);

  const checkable = allRecords.filter((r) => {
    if (opts?.zone && r.zone !== opts.zone) return false;
    if (r.name.includes("*")) return false;
    if (r.content.startsWith("var.")) return false;
    if (
      r.proxied &&
      (r.type === "A" || r.type === "AAAA" || r.type === "CNAME")
    ) {
      return false;
    }
    return CHECKABLE_RECORD_TYPES.has(r.type);
  });

  const zonesToCheck = allZones.filter((z) => !opts?.zone || z === opts.zone);

  // Build expected RRsets per (name, type) so rogue extra live records trigger drift
  const expectedSetByQuery = new Map<string, Set<string>>();
  const uniqueQueries = new Map<string, { name: string; type: string }>();
  for (const r of checkable) {
    const queryKey = `${r.name.toLowerCase()}\0${r.type}`;
    let set = expectedSetByQuery.get(queryKey);
    if (!set) {
      set = new Set();
      expectedSetByQuery.set(queryKey, set);
    }
    set.add(expectedDnsValue(r));
    if (!uniqueQueries.has(queryKey)) {
      uniqueQueries.set(queryKey, { name: r.name, type: r.type });
    }
  }
  for (const zone of zonesToCheck) {
    const queryKey = `${zone.toLowerCase()}\0NS`;
    if (!uniqueQueries.has(queryKey)) {
      uniqueQueries.set(queryKey, { name: zone, type: "NS" });
    }
  }

  const queryEntries = Array.from(uniqueQueries.entries());
  const [canary, resolvedEntries] = await Promise.all([
    canaryPromise,
    runWithConcurrency(
      queryEntries,
      DOH_CONCURRENCY_LIMIT,
      async ([k, q]) =>
        [k, await queryDohRecord(q.name, q.type, fetchFn)] as const,
    ),
  ]);
  const answersByKey = new Map(resolvedEntries);

  const recordItems: DnsDriftItem[] = checkable.map((r) => {
    const queryKey = `${r.name.toLowerCase()}\0${r.type}`;
    const expected = expectedDnsValue(r);
    const expectedSet = expectedSetByQuery.get(queryKey) ?? new Set([expected]);
    const lookup = answersByKey.get(queryKey);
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
    const actualSet = new Set(lookup.answers);
    const hasExpected = actualSet.has(expected);
    const hasUnexpectedExtra = lookup.answers.some(
      (ans) => !expectedSet.has(ans),
    );
    if (hasExpected && !hasUnexpectedExtra) {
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

  const nsItems: DnsDriftItem[] = zonesToCheck.map((zone) => {
    const queryKey = `${zone.toLowerCase()}\0NS`;
    const lookup = answersByKey.get(queryKey);
    const expected = "*.ns.cloudflare.com";
    if (!lookup || lookup.error) {
      return {
        key: `${zone}/@/NS`,
        zone,
        name: zone,
        type: "NS",
        expected,
        actual: [],
        status: "error",
        error: lookup?.error ?? "lookup failed",
      };
    }
    if (lookup.answers.length === 0) {
      return {
        key: `${zone}/@/NS`,
        zone,
        name: zone,
        type: "NS",
        expected,
        actual: [],
        status: "missing",
      };
    }
    const allCloudflare = lookup.answers.every((ns) =>
      ns.endsWith(".ns.cloudflare.com"),
    );
    return {
      key: `${zone}/@/NS`,
      zone,
      name: zone,
      type: "NS",
      expected,
      actual: lookup.answers,
      status: allCloudflare ? "ok" : "drift",
    };
  });

  const dnsItems = [...recordItems, ...nsItems].toSorted(
    (a, b) =>
      a.zone.localeCompare(b.zone) ||
      a.name.localeCompare(b.name) ||
      a.type.localeCompare(b.type) ||
      a.key.localeCompare(b.key),
  );

  const dnsDriftCount = dnsItems.filter((i) => i.status !== "ok").length;
  return {
    checkedAtMs: Date.now(),
    canary,
    dnsCheckedCount: dnsItems.length,
    dnsDriftCount,
    dnsItems,
  };
}
