import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createNodeSqlStorage, OrbAuthError } from "@harrhy/orbit";
import {
  fetchAwsBillingSnapshot,
  parseGetMetricStatisticsJson,
  parseListMetricsJson,
} from "../src/orbs/aws/client.ts";
import {
  createAwsStore,
  evaluateAwsBillingSpike,
} from "../src/orbs/aws/store.ts";
import {
  buildJwksDocument,
  buildOidcDiscovery,
  signOidcJwt,
} from "../src/shared/oidc-issuer.ts";

const LIST_METRICS_PAGE_1 = {
  ListMetricsResponse: {
    ListMetricsResult: {
      Metrics: [
        {
          Namespace: "AWS/Billing",
          MetricName: "EstimatedCharges",
          Dimensions: [{ Name: "Currency", Value: "USD" }],
        },
        {
          Namespace: "AWS/Billing",
          MetricName: "EstimatedCharges",
          Dimensions: [
            { Name: "Currency", Value: "USD" },
            { Name: "ServiceName", Value: "AWSLambda" },
          ],
        },
        // Cross-product (LinkedAccount + ServiceName) must be skipped before GetMetricStatistics
        {
          Namespace: "AWS/Billing",
          MetricName: "EstimatedCharges",
          Dimensions: [
            { Name: "Currency", Value: "USD" },
            { Name: "LinkedAccount", Value: "714000190305" },
            { Name: "ServiceName", Value: "AWSLambda" },
          ],
        },
      ],
      NextToken: "page-2-token",
    },
  },
};

const LIST_METRICS_PAGE_2 = {
  ListMetricsResponse: {
    ListMetricsResult: {
      Metrics: [
        {
          Namespace: "AWS/Billing",
          MetricName: "EstimatedCharges",
          Dimensions: [
            { Name: "Currency", Value: "USD" },
            { Name: "LinkedAccount", Value: "714000190305" },
          ],
        },
      ],
      NextToken: null,
    },
  },
};

function statsJson(
  max: number,
  ts: number | string = "2026-12-29T12:00:00Z",
): unknown {
  return {
    GetMetricStatisticsResponse: {
      GetMetricStatisticsResult: {
        Datapoints: [{ Timestamp: ts, Maximum: max }],
      },
    },
  };
}

function emptyStatsJson(): unknown {
  return {
    GetMetricStatisticsResponse: {
      GetMetricStatisticsResult: {
        Datapoints: [],
      },
    },
  };
}

test("AwsOrb JSON parsers, NextToken pagination, cross-product filtering, and SigV4 via aws4fetch", async () => {
  const page1 = parseListMetricsJson(LIST_METRICS_PAGE_1);
  assert.equal(page1.metrics.length, 3);
  assert.equal(page1.nextToken, "page-2-token");
  assert.equal(page1.metrics[1]?.serviceName, "AWSLambda");

  const pt = parseGetMetricStatisticsJson(statsJson(3.42, 1798545600));
  assert.deepEqual(pt, {
    maximum: 3.42,
    timestamp: "2026-12-29T12:00:00.000Z",
  });

  const actionsCalled: string[] = [];
  const snap = await fetchAwsBillingSnapshot(
    { accessKeyId: "AKIA_TEST", secretAccessKey: "SECRET_TEST" },
    async (_input, init) => {
      const body = String(init?.body ?? "");
      const params = new URLSearchParams(body);
      const action = params.get("Action") ?? "";
      actionsCalled.push(action);

      const headers = new Headers(init?.headers);
      assert.equal(headers.get("Accept"), "application/json");
      assert.match(
        headers.get("Authorization") ?? "",
        /^AWS4-HMAC-SHA256 Credential=AKIA_TEST\/\d{8}\/us-east-1\/monitoring\/aws4_request/,
      );
      if (action === "ListMetrics") {
        const token = params.get("NextToken");
        return Response.json(
          token === "page-2-token" ? LIST_METRICS_PAGE_2 : LIST_METRICS_PAGE_1,
        );
      }
      assert.equal(action, "GetMetricStatistics");
      // Cross-product (both LinkedAccount and ServiceName) must never be queried
      assert.ok(!(body.includes("714000190305") && body.includes("AWSLambda")));
      if (body.includes("AWSLambda")) return Response.json(statsJson(0.12));
      if (body.includes("714000190305")) return Response.json(statsJson(0.5));
      return Response.json(statsJson(0.5));
    },
    new Date("2026-12-29T15:00:00Z"),
  );

  assert.deepEqual(actionsCalled, [
    "ListMetrics",
    "ListMetrics",
    "GetMetricStatistics",
    "GetMetricStatistics",
    "GetMetricStatistics",
  ]);
  assert.equal(snap.metricsDiscovered, 4);
  assert.equal(snap.totalUsd, 0.5);
  assert.equal(snap.byService.AWSLambda, 0.12);
  assert.equal(snap.byAccount["714000190305"], 0.5);
});

test("AwsOrb clamps StartTime and ignores prior-month datapoints on UTC month rollover (Dec 31 -> Jan 1)", async () => {
  const seenStartTimes: string[] = [];
  const snap = await fetchAwsBillingSnapshot(
    { accessKeyId: "AKIA_TEST", secretAccessKey: "SECRET_TEST" },
    async (_input, init) => {
      const params = new URLSearchParams(String(init?.body ?? ""));
      const action = params.get("Action") ?? "";
      if (action === "ListMetrics") {
        return Response.json({
          ListMetricsResponse: {
            ListMetricsResult: {
              Metrics: [
                {
                  Dimensions: [{ Name: "Currency", Value: "USD" }],
                },
              ],
            },
          },
        });
      }
      seenStartTimes.push(params.get("StartTime") ?? "");
      // CloudWatch returns a Dec 31 datapoint + no Jan 1 datapoint yet
      return Response.json({
        GetMetricStatisticsResponse: {
          GetMetricStatisticsResult: {
            Datapoints: [{ Timestamp: "2026-12-31T22:00:00Z", Maximum: 42.5 }],
          },
        },
      });
    },
    new Date("2027-01-01T03:00:00Z"),
  );

  assert.deepEqual(seenStartTimes, ["2027-01-01T00:00:00.000Z"]);
  assert.equal(snap.readings.length, 0);
  assert.equal(snap.totalUsd, null);
  assert.equal(snap.sampleTimestamp, null);
});

test("AwsOrb rollover sequence: empty -> Dec-31-only -> genuine Jan $0 -> Jan increase", async () => {
  type MockMode = "empty" | "dec-only" | "jan-zero" | "jan-increase";
  let mode: MockMode = "empty";
  let nowMs = Date.parse("2027-01-01T02:00:00Z");

  const raw = new DatabaseSync(":memory:");
  const store = await createAwsStore(createNodeSqlStorage(raw), {
    operatorDid: "did:plc:jack",
    credentials: { accessKeyId: "AKIA_TEST", secretAccessKey: "SECRET_TEST" },
    now: () => nowMs,
    fetchFn: async (input, init) => {
      if (input.includes("aws.harrhy.xyz")) {
        return Response.json({ ok: true, region: "us-east-1" });
      }
      const params = new URLSearchParams(String(init?.body ?? ""));
      if (params.get("Action") === "ListMetrics") {
        return Response.json({
          ListMetricsResponse: {
            ListMetricsResult: {
              Metrics: [{ Dimensions: [{ Name: "Currency", Value: "USD" }] }],
            },
          },
        });
      }
      if (mode === "empty") return Response.json(emptyStatsJson());
      if (mode === "dec-only") {
        return Response.json(statsJson(18.0, "2026-12-31T23:30:00Z"));
      }
      if (mode === "jan-zero") {
        return Response.json(statsJson(0.0, "2027-01-01T06:00:00Z"));
      }
      return Response.json(statsJson(1.25, "2027-01-02T06:00:00Z"));
    },
  });

  // 1. Empty CloudWatch response at Jan 1 02:00 UTC -> totalUsd stays null, no rows written, no spike
  const r1 = await store.poll();
  assert.equal(r1.billing?.totalUsd, null);
  assert.equal(r1.billing?.sampleTimestamp, null);
  assert.equal(r1.spike, null);
  assert.equal(store.snapshot().totalUsd, null);
  assert.equal(store.listReadings(10).length, 0);

  // 2. Dec-31-only $18 datapoint -> filtered out, totalUsd stays null, no rows written
  mode = "dec-only";
  nowMs = Date.parse("2027-01-01T04:00:00Z");
  const r2 = await store.poll();
  assert.equal(r2.billing?.totalUsd, null);
  assert.equal(r2.billing?.sampleTimestamp, null);
  assert.equal(r2.spike, null);
  assert.equal(store.snapshot().totalUsd, null);
  assert.equal(store.listReadings(10).length, 0);

  // 3. Genuine January $0 datapoint -> persisted as 0 (distinct from null) with provider timestamp
  mode = "jan-zero";
  nowMs = Date.parse("2027-01-01T08:00:00Z");
  const r3 = await store.poll();
  assert.equal(r3.billing?.totalUsd, 0);
  assert.equal(r3.billing?.sampleTimestamp, "2027-01-01T06:00:00Z");
  assert.equal(r3.spike?.triggered, false);
  assert.equal(store.snapshot().totalUsd, 0);
  assert.equal(store.snapshot().month, "2027-01");

  // 4. Subsequent January increase ($0 -> $1.25) -> tracked cleanly without false spike
  mode = "jan-increase";
  nowMs = Date.parse("2027-01-02T08:00:00Z");
  const r4 = await store.poll();
  assert.equal(r4.billing?.totalUsd, 1.25);
  assert.equal(r4.billing?.sampleTimestamp, "2027-01-02T06:00:00Z");
  assert.equal(r4.spike?.triggered, false);
  assert.equal(store.snapshot().totalUsd, 1.25);
});

test("AwsOrb store deduplicates unchanged readings, skips $0 lag overwrites, enforces operator-only ReBAC, and detects spikes", async () => {
  assert.equal(evaluateAwsBillingSpike(1.0, 0.5, 0.5).triggered, false);
  assert.equal(evaluateAwsBillingSpike(7.5, 1.0, 1.0).triggered, true);
  // Month rollover: prev was $18, new month starts at $0.20 -> no false spike
  assert.equal(evaluateAwsBillingSpike(0.2, 18.0, 18.0).triggered, false);
  // Crossing $25 MTD threshold
  assert.equal(evaluateAwsBillingSpike(25.5, 24.0, 24.0).triggered, true);

  let currentTotal: number | null = 0.5;
  let emailsSent = 0;
  let nowMs = Date.parse("2026-12-29T12:00:00Z");

  const raw = new DatabaseSync(":memory:");
  const store = await createAwsStore(createNodeSqlStorage(raw), {
    operatorDid: "did:plc:jack",
    credentials: { accessKeyId: "AKIA_TEST", secretAccessKey: "SECRET_TEST" },
    nightmailApiKey: "nm_test_key",
    now: () => nowMs,
    fetchFn: async (input, init) => {
      const url = input;
      if (url.includes("aws.harrhy.xyz")) {
        return Response.json({
          ok: true,
          region: "us-east-1",
          functionName: "jack-hello-world",
          coldStart: false,
          invocations: 2,
          timestamp: new Date(nowMs).toISOString(),
        });
      }
      if (url.includes("nightmail.dev")) {
        emailsSent += 1;
        return new Response("{}", { status: 200 });
      }
      const params = new URLSearchParams(String(init?.body ?? ""));
      if (params.get("Action") === "ListMetrics") {
        return Response.json({
          ListMetricsResponse: {
            ListMetricsResult: {
              Metrics:
                LIST_METRICS_PAGE_1.ListMetricsResponse.ListMetricsResult
                  .Metrics,
            },
          },
        });
      }
      if (currentTotal === null) {
        return Response.json(emptyStatsJson());
      }
      return Response.json(
        statsJson(currentTotal, new Date(nowMs).toISOString()),
      );
    },
  });

  // Anonymous & non-operator callers are rejected by ReBAC
  await assert.rejects(() => store.invoke("snapshot", {}, null), OrbAuthError);
  await assert.rejects(
    () =>
      store.invoke("snapshot", {}, { did: "did:plc:stranger", handle: "x" }),
    OrbAuthError,
  );

  // First poll + identical second poll deduplicates unchanged readings
  await store.poll();
  const countAfter1 = store.listReadings(100).length;
  nowMs += 6 * 60 * 60 * 1000;
  await store.poll();
  assert.equal(store.listReadings(100).length, countAfter1);
  assert.equal(emailsSent, 0);

  // CloudWatch returning 0 datapoints must NOT overwrite existing $0.50 with $0.00
  currentTotal = null;
  nowMs += 6 * 60 * 60 * 1000;
  await store.poll();
  assert.equal(store.snapshot().totalUsd, 0.5);
  assert.equal(store.listReadings(100).length, countAfter1);

  // Sudden +$8 jump triggers spike + Nightmail email
  currentTotal = 8.5;
  nowMs += 6 * 60 * 60 * 1000;
  const res = await store.poll();
  assert.equal(res.spike?.triggered, true);
  assert.equal(res.emailSent, true);
  assert.equal(emailsSent, 1);

  // Operator invoke succeeds
  const snap = (await store.invoke(
    "snapshot",
    {},
    {
      did: "did:plc:jack",
      handle: "jack.harrhy.xyz",
    },
  )) as { totalUsd: number };
  assert.equal(snap.totalUsd, 8.5);
});

test("OIDC issuer strips private JWK fields, signs RS256 JWT, and AwsOrb exchanges via STS AssumeRoleWithWebIdentity JSON", async () => {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const privJwk = await crypto.subtle.exportKey("jwk", keyPair.privateKey);
  const privJson = JSON.stringify({ ...privJwk, kid: "test-oidc-1" });

  const discovery = buildOidcDiscovery("https://auth.harrhy.xyz");
  assert.equal(discovery.issuer, "https://auth.harrhy.xyz");
  assert.equal(
    discovery.jwks_uri,
    "https://auth.harrhy.xyz/.well-known/jwks.json",
  );

  const jwks = buildJwksDocument(privJson);
  assert.equal(jwks.keys.length, 1);
  assert.equal(jwks.keys[0]?.kid, "test-oidc-1");
  assert.equal(
    "d" in (jwks.keys[0] as unknown as Record<string, unknown>),
    false,
  );

  const jwt = await signOidcJwt(privJson, {
    iss: "https://auth.harrhy.xyz",
    sub: "orb:aws",
    aud: "sts.amazonaws.com",
  });
  assert.equal(jwt.split(".").length, 3);

  let sawStsCall = false;
  let sawSessionTokenHeader = false;
  const nowMs = Date.parse("2026-12-29T12:00:00Z");
  const raw = new DatabaseSync(":memory:");
  const store = await createAwsStore(createNodeSqlStorage(raw), {
    operatorDid: "did:plc:jack",
    now: () => nowMs,
    oidcAuth: {
      signingJwk: privJson,
      roleArn: "arn:aws:iam::047260868862:role/jack-aws-orb",
    },
    fetchFn: async (input, init) => {
      if (input.includes("aws.harrhy.xyz")) {
        return Response.json({ ok: true, region: "us-east-1" });
      }
      if (input.includes("sts.us-east-1.amazonaws.com")) {
        sawStsCall = true;
        const headers = new Headers(init?.headers);
        assert.equal(headers.get("Accept"), "application/json");
        const body = new URLSearchParams(String(init?.body ?? ""));
        assert.equal(body.get("Action"), "AssumeRoleWithWebIdentity");
        assert.equal(
          body.get("RoleArn"),
          "arn:aws:iam::047260868862:role/jack-aws-orb",
        );
        assert.ok(body.get("WebIdentityToken")?.split(".").length === 3);
        return Response.json({
          AssumeRoleWithWebIdentityResponse: {
            AssumeRoleWithWebIdentityResult: {
              Credentials: {
                AccessKeyId: "ASIA_TEMP",
                SecretAccessKey: "TEMP_SECRET",
                SessionToken: "TEMP_TOKEN_123",
              },
            },
          },
        });
      }
      const headers = new Headers(init?.headers);
      if (headers.get("X-Amz-Security-Token") === "TEMP_TOKEN_123") {
        sawSessionTokenHeader = true;
      }
      const params = new URLSearchParams(String(init?.body ?? ""));
      if (params.get("Action") === "ListMetrics") {
        return Response.json({
          ListMetricsResponse: {
            ListMetricsResult: {
              Metrics:
                LIST_METRICS_PAGE_2.ListMetricsResponse.ListMetricsResult
                  .Metrics,
            },
          },
        });
      }
      return Response.json(statsJson(0.25, "2026-12-29T12:00:00Z"));
    },
  });

  const res = await store.poll();
  assert.equal(sawStsCall, true);
  assert.equal(sawSessionTokenHeader, true);
  assert.equal(res.billing?.totalUsd, 0.25);
});
