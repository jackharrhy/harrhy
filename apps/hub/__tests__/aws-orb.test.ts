import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createNodeSqlStorage, OrbAuthError } from "@harrhy/orbit";
import {
  fetchAwsBillingSnapshot,
  parseGetMetricStatisticsXml,
  parseListMetricsXml,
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

const LIST_METRICS_XML = `
<ListMetricsResponse>
  <ListMetricsResult>
    <Metrics>
      <member>
        <Namespace>AWS/Billing</Namespace>
        <MetricName>EstimatedCharges</MetricName>
        <Dimensions>
          <member><Name>Currency</Name><Value>USD</Value></member>
        </Dimensions>
      </member>
      <member>
        <Namespace>AWS/Billing</Namespace>
        <MetricName>EstimatedCharges</MetricName>
        <Dimensions>
          <member><Name>Currency</Name><Value>USD</Value></member>
          <member><Name>ServiceName</Name><Value>AWSLambda</Value></member>
        </Dimensions>
      </member>
      <member>
        <Namespace>AWS/Billing</Namespace>
        <MetricName>EstimatedCharges</MetricName>
        <Dimensions>
          <member><Name>Currency</Name><Value>USD</Value></member>
          <member><Name>LinkedAccount</Name><Value>714000190305</Value></member>
        </Dimensions>
      </member>
    </Metrics>
  </ListMetricsResult>
</ListMetricsResponse>
`;

function statsXml(max: number, ts = "2026-12-29T12:00:00Z"): string {
  return `<GetMetricStatisticsResponse><GetMetricStatisticsResult><Datapoints><member><Timestamp>${ts}</Timestamp><Maximum>${max}</Maximum></member></Datapoints></GetMetricStatisticsResult></GetMetricStatisticsResponse>`;
}

test("AwsOrb XML parsers and free-tier CloudWatch billing fetch only call ListMetrics + GetMetricStatistics", async () => {
  const dims = parseListMetricsXml(LIST_METRICS_XML);
  assert.equal(dims.length, 3);
  assert.equal(dims[1]?.serviceName, "AWSLambda");
  assert.equal(dims[2]?.linkedAccount, "714000190305");

  const pt = parseGetMetricStatisticsXml(statsXml(3.42));
  assert.deepEqual(pt, { maximum: 3.42, timestamp: "2026-12-29T12:00:00Z" });

  const actionsCalled: string[] = [];
  const snap = await fetchAwsBillingSnapshot(
    { accessKeyId: "AKIA_TEST", secretAccessKey: "SECRET_TEST" },
    async (_input, init) => {
      const body = String(init?.body ?? "");
      const params = new URLSearchParams(body);
      const action = params.get("Action") ?? "";
      actionsCalled.push(action);
      // Verify SigV4 header is present
      const headers = new Headers(init?.headers);
      assert.match(
        headers.get("Authorization") ?? "",
        /^AWS4-HMAC-SHA256 Credential=AKIA_TEST\/\d{8}\/us-east-1\/monitoring\/aws4_request/,
      );
      if (action === "ListMetrics") {
        return new Response(LIST_METRICS_XML, { status: 200 });
      }
      assert.equal(action, "GetMetricStatistics");
      if (body.includes("AWSLambda")) return new Response(statsXml(0.12));
      if (body.includes("714000190305")) return new Response(statsXml(0.5));
      return new Response(statsXml(0.5));
    },
    new Date("2026-12-29T15:00:00Z"),
  );

  assert.deepEqual(actionsCalled, [
    "ListMetrics",
    "GetMetricStatistics",
    "GetMetricStatistics",
    "GetMetricStatistics",
  ]);
  assert.equal(snap.totalUsd, 0.5);
  assert.equal(snap.byService.AWSLambda, 0.12);
  assert.equal(snap.byAccount["714000190305"], 0.5);
});

test("AwsOrb store deduplicates unchanged readings, enforces operator-only ReBAC, and detects spikes with month rollover", async () => {
  assert.equal(evaluateAwsBillingSpike(1.0, 0.5, 0.5).triggered, false);
  assert.equal(evaluateAwsBillingSpike(7.5, 1.0, 1.0).triggered, true);
  // Month rollover: prev was $18, new month starts at $0.20 -> no false spike
  assert.equal(evaluateAwsBillingSpike(0.2, 18.0, 18.0).triggered, false);
  // Crossing $25 MTD threshold
  assert.equal(evaluateAwsBillingSpike(25.5, 24.0, 24.0).triggered, true);

  let currentTotal = 0.5;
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
      const body = String(init?.body ?? "");
      if (body.includes("Action=ListMetrics")) {
        return new Response(LIST_METRICS_XML, { status: 200 });
      }
      return new Response(statsXml(currentTotal), { status: 200 });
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

test("OIDC issuer strips private JWK fields, signs RS256 JWT, and AwsOrb exchanges via STS AssumeRoleWithWebIdentity", async () => {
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
  const raw = new DatabaseSync(":memory:");
  const store = await createAwsStore(createNodeSqlStorage(raw), {
    operatorDid: "did:plc:jack",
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
        const body = new URLSearchParams(String(init?.body ?? ""));
        assert.equal(body.get("Action"), "AssumeRoleWithWebIdentity");
        assert.equal(
          body.get("RoleArn"),
          "arn:aws:iam::047260868862:role/jack-aws-orb",
        );
        assert.ok(body.get("WebIdentityToken")?.split(".").length === 3);
        return new Response(
          `<AssumeRoleWithWebIdentityResponse><AssumeRoleWithWebIdentityResult><Credentials><AccessKeyId>ASIA_TEMP</AccessKeyId><SecretAccessKey>TEMP_SECRET</SecretAccessKey><SessionToken>TEMP_TOKEN_123</SessionToken></Credentials></AssumeRoleWithWebIdentityResult></AssumeRoleWithWebIdentityResponse>`,
          { status: 200 },
        );
      }
      const headers = new Headers(init?.headers);
      if (headers.get("X-Amz-Security-Token") === "TEMP_TOKEN_123") {
        sawSessionTokenHeader = true;
      }
      const body = String(init?.body ?? "");
      if (body.includes("Action=ListMetrics")) {
        return new Response(LIST_METRICS_XML, { status: 200 });
      }
      return new Response(statsXml(0.25), { status: 200 });
    },
  });

  const res = await store.poll();
  assert.equal(sawStsCall, true);
  assert.equal(sawSessionTokenHeader, true);
  assert.equal(res.billing?.totalUsd, 0.25);
});
