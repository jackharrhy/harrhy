import assert from "node:assert/strict";
import test from "node:test";
import { CLOUD_INVENTORY } from "../src/cloud-inventory.gen.ts";
import {
  evaluateCloudSpendSpike,
  parseCloudSpendSample,
  shouldSendSpendAlertEmail,
  type CloudSpendSample,
} from "../src/cloud.ts";

test("CLOUD_INVENTORY reflects Cloudflare zones, aws.harrhy.xyz CNAME, and AWS accounts/stacks", () => {
  assert.equal(CLOUD_INVENTORY.cloudflare.zones.length, 16);
  assert.ok(CLOUD_INVENTORY.cloudflare.zones.includes("harrhy.xyz"));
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
