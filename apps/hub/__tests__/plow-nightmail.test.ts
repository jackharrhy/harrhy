import assert from "node:assert/strict";
import test from "node:test";
import {
  campaignBodyToBlockHtml,
  createNightmailMailer,
  NightmailError,
} from "../src/plow/nightmail.ts";

interface Call {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
  headers: Headers;
}

function fakeNightmail(handler: (call: Call) => Response) {
  const calls: Call[] = [];
  const fetchFn = async (url: string, init?: RequestInit) => {
    const call: Call = {
      method: init?.method ?? "GET",
      path: new URL(url).pathname + new URL(url).search,
      body: init?.body
        ? (JSON.parse(String(init.body)) as Record<string, unknown>)
        : null,
      headers: new Headers(init?.headers),
    };
    calls.push(call);
    return handler(call);
  };
  const mailer = createNightmailMailer({
    apiKey: "nm_test",
    listId: "list_plow",
    from: "plow@jackharrhy.dev",
    fromName: "Where the Plow",
    fetchFn,
  });
  return { calls, mailer };
}

test("confirmation emails are transactional, idempotent, and authenticated", async () => {
  const { calls, mailer } = fakeNightmail(() =>
    Response.json({ id: "em_1", status: "queued" }, { status: 202 }),
  );
  const res = await mailer.sendConfirmation({
    to: "fan@example.com",
    name: "Fan",
    confirmUrl: "https://plow.example/confirm?token=abc",
    unsubscribeUrl: "https://plow.example/unsubscribe?token=def",
    idempotencyKey: "plow-confirm-1",
  });
  assert.equal(res.id, "em_1");
  const [call] = calls;
  assert.equal(call!.path, "/v1/emails/send");
  assert.equal(call!.headers.get("Authorization"), "Bearer nm_test");
  assert.equal(call!.headers.get("Idempotency-Key"), "plow-confirm-1");
  assert.equal(call!.body!.kind, "transactional");
  assert.match(String(call!.body!.text), /confirm\?token=abc/);
});

test("addToList creates the contact, falls back on 409, and records consent evidence", async () => {
  const { calls, mailer } = fakeNightmail((call) => {
    if (call.path === "/v1/contacts" && call.method === "POST") {
      return Response.json(
        { error: { code: "CONTACT_EXISTS", message: "exists" } },
        { status: 409 },
      );
    }
    if (call.path.startsWith("/v1/contacts?email="))
      return Response.json({ data: [{ id: "ct_9" }], nextCursor: null });
    return Response.json({ ok: true });
  });
  const { contactId } = await mailer.addToList({
    email: "fan@example.com",
    name: null,
    source: "Where the Plow double opt-in",
    evidence: "Confirmed via emailed link",
    occurredAt: Date.UTC(2026, 11, 22),
    properties: { plow_alerts: true },
  });
  assert.equal(contactId, "ct_9");
  assert.deepEqual(
    calls.map((c) => `${c.method} ${c.path}`),
    [
      "POST /v1/contacts",
      "GET /v1/contacts?email=fan%40example.com&limit=1",
      "POST /v1/lists/list_plow/members",
      "POST /v1/contacts/ct_9/consent",
    ],
  );
  assert.deepEqual(calls[2]!.body, { contactIds: ["ct_9"] });
  assert.equal(calls[3]!.body!.status, "subscribed");
  assert.equal(calls[3]!.body!.occurredAt, "2026-12-22T00:00:00.000Z");
});

test("sendCampaign creates then sends with the returned revision and consent", async () => {
  const { calls, mailer } = fakeNightmail((call) =>
    call.path === "/v1/campaigns"
      ? Response.json(
          { id: "cp_1", revision: 3, state: "draft" },
          { status: 201 },
        )
      : Response.json({ queued: true }),
  );
  await mailer.sendCampaign({
    name: "Where the Plow: Hi",
    subject: "Hi",
    html: "<p>Hi</p>",
    consentSource: "Double opt-in on plow.jackharrhy.dev",
  });
  assert.deepEqual(calls[0]!.body!.audience, { listId: "list_plow" });
  assert.deepEqual(calls[1]!.body, {
    revision: 3,
    consent: {
      confirmed: true,
      source: "Double opt-in on plow.jackharrhy.dev",
    },
  });
});

test("errors surface Nightmail's code and status", async () => {
  const { mailer } = fakeNightmail(() =>
    Response.json(
      { error: { code: "DOMAIN_UNVERIFIED", message: "Verify your domain" } },
      { status: 422 },
    ),
  );
  await assert.rejects(
    mailer.sendCampaign({
      name: "x",
      subject: "x",
      html: "<p>x</p>",
      consentSource: null,
    }),
    (err: unknown) =>
      err instanceof NightmailError &&
      err.status === 422 &&
      err.code === "DOMAIN_UNVERIFIED",
  );
});

test("campaign bodies become escaped block HTML paragraphs", () => {
  assert.equal(
    campaignBodyToBlockHtml("Hello <b>you</b>\nline two\n\nSecond & last"),
    "<p>Hello &lt;b&gt;you&lt;/b&gt;<br>line two</p>\n<p>Second &amp; last</p>",
  );
});
