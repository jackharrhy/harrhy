import assert from "node:assert/strict";
import test from "node:test";
import { CLOUD_INVENTORY } from "../src/cloud-inventory.gen.ts";
import {
  canonicalizeIpv6,
  evaluateCloudSpendSpike,
  mergeCloudLiveChecks,
  parseCloudSpendSample,
  queryDohRecord,
  runCloudLiveChecks,
  shouldSendSpendAlertEmail,
  type CloudLiveCheckResult,
  type CloudSpendSample,
} from "../src/cloud.ts";

test("CLOUD_INVENTORY reflects all Cloudflare zones, bowring_base_records, resolved vars, and expanded Pulumi resources", () => {
  assert.equal(CLOUD_INVENTORY.cloudflare.zones.length, 16);
  assert.ok(CLOUD_INVENTORY.cloudflare.zones.includes("harrhy.xyz"));
  assert.ok(
    CLOUD_INVENTORY.cloudflare.records.length >= 77,
    `Expected >= 77 DNS records, got ${CLOUD_INVENTORY.cloudflare.records.length}`,
  );
  // No unresolved Terraform var.* placeholders
  assert.equal(
    CLOUD_INVENTORY.cloudflare.records.filter((r) =>
      r.content.startsWith("var."),
    ).length,
    0,
  );
  // Verify bowring_base_records apex A/AAAA expansion
  for (const zone of [
    "burger.beauty",
    "notsca.red",
    "stackcoin.world",
    "steve-letter-writ.ing",
    "stickertrade.ca",
  ]) {
    assert.ok(
      CLOUD_INVENTORY.cloudflare.records.some(
        (r) =>
          r.zone === zone &&
          r.name === zone &&
          r.type === "A" &&
          r.content === "51.222.138.167",
      ),
      `Missing apex A record for ${zone}`,
    );
    assert.ok(
      CLOUD_INVENTORY.cloudflare.records.some(
        (r) =>
          r.zone === zone &&
          r.name === zone &&
          r.type === "AAAA" &&
          r.content === "2607:5300:205:200::c7e2",
      ),
      `Missing apex AAAA record for ${zone}`,
    );
  }
  assert.ok(
    CLOUD_INVENTORY.cloudflare.records.some(
      (r) =>
        r.name === "aws.harrhy.xyz" &&
        r.type === "CNAME" &&
        r.content.endsWith(".execute-api.us-east-1.amazonaws.com"),
    ),
  );
  assert.equal(CLOUD_INVENTORY.aws.accounts.length, 3);
  assert.equal(CLOUD_INVENTORY.aws.stacks.length, 2);

  const foundation = CLOUD_INVENTORY.aws.stacks.find(
    (s) => s.dir === "infra/aws/foundation",
  );
  assert.ok(foundation);
  const names = foundation.resources.map((r) => r.name);
  assert.ok(!names.includes("owner-${name}"));
  assert.ok(names.includes("owner-management"));
  assert.ok(names.includes("owner-production"));
  assert.ok(names.includes("owner-sandbox"));
});

test("evaluateCloudSpendSpike flags absolute jumps, 2x baseline spikes, and $25 MTD threshold", () => {
  const baseline: CloudSpendSample[] = [
    {
      provider: "aws",
      accountId: "714000190305",
      date: "2026-12-26",
      dailyUsd: 0.5,
      monthToDateUsd: 10,
      currency: "USD",
    },
    {
      provider: "aws",
      accountId: "714000190305",
      date: "2026-12-27",
      dailyUsd: 0.5,
      monthToDateUsd: 10.5,
      currency: "USD",
    },
    {
      provider: "aws",
      accountId: "714000190305",
      date: "2026-12-28",
      dailyUsd: 0.5,
      monthToDateUsd: 11,
      currency: "USD",
    },
  ];

  // Normal day: no spike
  const normal = evaluateCloudSpendSpike(
    {
      provider: "aws",
      accountId: "714000190305",
      date: "2026-12-29",
      dailyUsd: 0.75,
      monthToDateUsd: 11.75,
      currency: "USD",
    },
    baseline,
  );
  assert.equal(normal.triggered, false);

  // Relative 2x+ jump (>= $2/day)
  const rel = evaluateCloudSpendSpike(
    {
      provider: "aws",
      accountId: "714000190305",
      date: "2026-12-29",
      dailyUsd: 2.5,
      monthToDateUsd: 13.5,
      currency: "USD",
    },
    baseline,
  );
  assert.equal(rel.triggered, true);
  assert.match(rel.reason ?? "", /7d average/);

  // Absolute +$5/day jump on fresh account
  const abs = evaluateCloudSpendSpike(
    {
      provider: "aws",
      accountId: "070786154596",
      date: "2026-12-29",
      dailyUsd: 7.2,
      monthToDateUsd: 7.2,
      currency: "USD",
    },
    [],
  );
  assert.equal(abs.triggered, true);
  assert.match(abs.reason ?? "", /jumped by \$7\.20/);

  // Crossing $25 MTD threshold
  const mtd = evaluateCloudSpendSpike(
    {
      provider: "aws",
      accountId: "714000190305",
      date: "2026-12-29",
      dailyUsd: 0.8,
      monthToDateUsd: 25.4,
      currency: "USD",
    },
    baseline,
  );
  assert.equal(mtd.triggered, true);
  assert.match(mtd.reason ?? "", /crossed \$25/);
});

test("shouldSendSpendAlertEmail enforces 24h cooldown and schema validates payloads", () => {
  const now = 1_800_000_000_000;
  assert.equal(shouldSendSpendAlertEmail(undefined, now), true);
  assert.equal(shouldSendSpendAlertEmail(now - 60_000, now), false);
  assert.equal(shouldSendSpendAlertEmail(now - 24 * 60 * 60 * 1000, now), true);

  const parsed = parseCloudSpendSample({
    provider: "aws",
    accountId: "714000190305",
    date: "2026-12-29",
    dailyUsd: 0.12,
    monthToDateUsd: 1.5,
  });
  assert.equal(parsed.ok, true);
});

test("canonicalizeIpv6 normalizes expanded and compressed IPv6 addresses", () => {
  assert.equal(
    canonicalizeIpv6("2607:5300:0205:0200:0000:0000:0000:c7e2"),
    "2607:5300:205:200::c7e2",
  );
  assert.equal(
    canonicalizeIpv6("2A09:8280:0001:0000:0000:0000:0069:A5B9"),
    "2a09:8280:1::69:a5b9",
  );
});

test("queryDohRecord distinguishes NXDOMAIN vs SERVFAIL and filters Answer by RR type", async () => {
  const nxdomain = await queryDohRecord(
    "missing.harrhy.xyz",
    "A",
    (async () =>
      new Response(JSON.stringify({ Status: 3 }), {
        status: 200,
        headers: { "Content-Type": "application/dns-json" },
      })) as typeof fetch,
  );
  assert.equal(nxdomain.error, undefined);
  assert.deepEqual(nxdomain.answers, []);

  const servfail = await queryDohRecord(
    "broken.harrhy.xyz",
    "A",
    (async () =>
      new Response(JSON.stringify({ Status: 2 }), {
        status: 200,
        headers: { "Content-Type": "application/dns-json" },
      })) as typeof fetch,
  );
  assert.match(servfail.error ?? "", /SERVFAIL/);

  // CNAME-only answer on an A query must not masquerade as a direct A record
  const cnameOnly = await queryDohRecord(
    "alias.harrhy.xyz",
    "A",
    (async () =>
      new Response(
        JSON.stringify({
          Status: 0,
          Answer: [{ type: 5, data: "other.example.com." }],
        }),
        { status: 200 },
      )) as typeof fetch,
  );
  assert.equal(cnameOnly.error, undefined);
  assert.deepEqual(cnameOnly.answers, []);
});

test("runCloudLiveChecks validates A/AAAA/NS, skips proxied records, detects rogue extra RRset entries, and bounds concurrency", async () => {
  let inFlight = 0;
  let maxInFlight = 0;

  const mockFetch = (async (input: string | URL | Request) => {
    const url = new URL(typeof input === "string" ? input : input.toString());
    if (url.hostname === "aws.harrhy.xyz") {
      return new Response(JSON.stringify({ ok: true, region: "us-east-1" }), {
        status: 200,
      });
    }
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((r) => setTimeout(r, 5));
    inFlight--;

    const name = url.searchParams.get("name");
    const type = url.searchParams.get("type");
    if (name === "example.test" && type === "A") {
      return new Response(
        JSON.stringify({
          Status: 0,
          Answer: [{ type: 1, data: "51.222.138.167" }],
        }),
        { status: 200 },
      );
    }
    if (name === "example.test" && type === "AAAA") {
      return new Response(
        JSON.stringify({
          Status: 0,
          Answer: [
            { type: 28, data: "2607:5300:0205:0200:0000:0000:0000:c7e2" },
          ],
        }),
        { status: 200 },
      );
    }
    if (name === "example.test" && type === "MX") {
      // Expected 10 mx1 + rogue extra 20 evil.example!
      return new Response(
        JSON.stringify({
          Status: 0,
          Answer: [
            { type: 15, data: "10 mx1.example.test." },
            { type: 15, data: "20 evil.example." },
          ],
        }),
        { status: 200 },
      );
    }
    if (name === "example.test" && type === "NS") {
      return new Response(
        JSON.stringify({
          Status: 0,
          Answer: [
            { type: 2, data: "ben.ns.cloudflare.com." },
            { type: 2, data: "gina.ns.cloudflare.com." },
          ],
        }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({ Status: 3 }), { status: 200 });
  }) as typeof fetch;

  const res = await runCloudLiveChecks({
    fetchFn: mockFetch,
    zones: ["example.test"],
    records: [
      {
        key: "example.test/@/A",
        zone: "example.test",
        name: "example.test",
        type: "A",
        content: "51.222.138.167",
        ttl: 300,
      },
      {
        key: "example.test/@/AAAA",
        zone: "example.test",
        name: "example.test",
        type: "AAAA",
        content: "2607:5300:205:200::c7e2",
        ttl: 300,
      },
      {
        key: "example.test/proxied/A",
        zone: "example.test",
        name: "proxied.example.test",
        type: "A",
        content: "51.222.138.167",
        ttl: 300,
        proxied: true,
      },
      {
        key: "example.test/@/MX/10",
        zone: "example.test",
        name: "example.test",
        type: "MX",
        content: "mx1.example.test",
        priority: 10,
        ttl: 300,
      },
    ],
  });

  assert.ok(maxInFlight <= 8);
  assert.equal(
    res.dnsItems.some((i) => i.key === "example.test/proxied/A"),
    false,
  );
  assert.equal(
    res.dnsItems.find((i) => i.key === "example.test/@/A")?.status,
    "ok",
  );
  assert.equal(
    res.dnsItems.find((i) => i.key === "example.test/@/AAAA")?.status,
    "ok",
  );
  assert.equal(
    res.dnsItems.find((i) => i.key === "example.test/@/NS")?.status,
    "ok",
  );
  assert.equal(
    res.dnsItems.find((i) => i.key === "example.test/@/MX/10")?.status,
    "drift",
  );
  assert.equal(res.dnsDriftCount, 1);
});

test("mergeCloudLiveChecks preserves other zones when checking a single zone", () => {
  const prev: CloudLiveCheckResult = {
    checkedAtMs: 1000,
    canary: {
      url: "https://aws.harrhy.xyz/?format=json",
      ok: true,
      status: 200,
      latencyMs: 10,
    },
    dnsCheckedCount: 2,
    dnsDriftCount: 1,
    dnsItems: [
      {
        key: "harrhy.xyz/@/A",
        zone: "harrhy.xyz",
        name: "harrhy.xyz",
        type: "A",
        expected: "51.222.138.167",
        actual: [],
        status: "missing",
      },
      {
        key: "tracks.lat/@/A",
        zone: "tracks.lat",
        name: "tracks.lat",
        type: "A",
        expected: "66.241.125.23",
        actual: ["66.241.125.23"],
        status: "ok",
      },
    ],
  };

  const singleZoneNext: CloudLiveCheckResult = {
    checkedAtMs: 2000,
    canary: prev.canary,
    dnsCheckedCount: 1,
    dnsDriftCount: 0,
    dnsItems: [
      {
        key: "harrhy.xyz/@/A",
        zone: "harrhy.xyz",
        name: "harrhy.xyz",
        type: "A",
        expected: "51.222.138.167",
        actual: ["51.222.138.167"],
        status: "ok",
      },
    ],
  };

  const merged = mergeCloudLiveChecks(prev, singleZoneNext, "harrhy.xyz");
  assert.equal(merged.checkedAtMs, 2000);
  assert.equal(merged.dnsCheckedCount, 2);
  assert.equal(merged.dnsDriftCount, 0);
  assert.equal(
    merged.dnsItems.find((i) => i.key === "tracks.lat/@/A")?.status,
    "ok",
  );
  assert.equal(
    merged.dnsItems.find((i) => i.key === "harrhy.xyz/@/A")?.status,
    "ok",
  );
});
