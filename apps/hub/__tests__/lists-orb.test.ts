import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { PdsSession } from "@harrhy/atproto";
import { createNodeSqlStorage, OrbAuthError } from "@harrhy/orbit";
import { resolveHostTarget } from "../src/env.ts";
import {
  campaignBodyToBlockHtml,
  createListsNightmailMailer,
  createListsOutboxMailer,
  NightmailError,
} from "../src/orbs/lists/nightmail.ts";
import { createListsStore } from "../src/orbs/lists/store.ts";
import { createListsRouter } from "../src/routers/lists/index.ts";

const JACK = "did:plc:jackowner";
const HARBOUR_EDITOR = "did:plc:harboureditor";
const STRANGER = "did:plc:stranger";
const ADMIN_SECRET = "orbit-pds-admin-secret-xyz";

async function setupListsTest(options?: {
  session?: PdsSession | null;
  plowNightmailListId?: string | null;
}) {
  let currentSession: PdsSession | null = options?.session ?? null;
  let now = Date.UTC(2026, 11, 25, 12, 0, 0);
  const outbox = createListsOutboxMailer(() => now);
  const store = await createListsStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    {
      operatorDid: JACK,
      plowNightmailListId: options?.plowNightmailListId ?? "nm_list_plow",
      mailer: outbox,
      now: () => now,
    },
  );

  const router = createListsRouter(
    store,
    {
      getSession: async () => currentSession,
      getSessionSecret: () => "test-session-secret",
      getAuthOrigin: () => "https://auth.harrhy.xyz",
    },
    {
      adminPassword: ADMIN_SECRET,
    },
  );

  function fetchLists(path: string, init?: RequestInit): Promise<Response> {
    const url = new URL(path, "https://lists.harrhy.xyz");
    return router.fetch(new Request(url, init));
  }

  return {
    store,
    outbox,
    fetch: fetchLists,
    setSession(next: PdsSession | null) {
      currentSession = next;
    },
    advance(ms: number) {
      now += ms;
    },
  };
}

function extractToken(emailBody: string, path: string): string {
  const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(emailBody);
  assert.ok(match, `Expected ${path}?token=... in email body:\n${emailBody}`);
  return match[1]!;
}

test("resolveHostTarget routes lists.harrhy.xyz and lists.localhost to lists app", () => {
  assert.deepEqual(resolveHostTarget(new URL("https://lists.harrhy.xyz/")), {
    app: "lists",
  });
  assert.deepEqual(resolveHostTarget(new URL("http://lists.localhost:4200/")), {
    app: "lists",
  });
});

test("1. Auto-seeds canonical lists (plow, siliconharbour, projects), supports upsertList, and renders GET / + GET /plow", async () => {
  const { store, fetch, setSession } = await setupListsTest({
    plowNightmailListId: "nm_plow_123",
  });

  const seeded = store.listLists();
  assert.deepEqual(
    seeded.map((l) => l.list_id),
    ["plow", "siliconharbour", "projects"],
  );

  const plow = store.getList("plow")!;
  assert.equal(plow.name, "Where the Plow");
  assert.equal(plow.from_email, "plow@harrhy.xyz");
  assert.equal(plow.from_name, "Where the Plow");
  assert.equal(plow.nightmail_list_id, "nm_plow_123");
  assert.equal(
    plow.default_consent_source,
    "Double opt-in signup on plow.harrhy.xyz / lists.harrhy.xyz",
  );
  assert.equal(plow.public_signup, 1);

  const harbour = store.getList("siliconharbour")!;
  assert.equal(harbour.from_email, "newsletter@siliconharbour.dev");
  assert.equal(harbour.from_name, "Silicon Harbour");

  const projects = store.getList("projects")!;
  assert.equal(projects.from_email, "lists@harrhy.xyz");
  assert.equal(projects.from_name, "Jack Harrhy");

  // Non-superadmin cannot upsertList
  await assert.rejects(
    () =>
      store.upsertList(STRANGER, {
        listId: "secret",
        name: "Secret",
        fromEmail: "secret@harrhy.xyz",
        fromName: "Secret",
      }),
    OrbAuthError,
  );

  // Superadmin creates a private list and updates an existing list
  const privateList = await store.upsertList(JACK, {
    listId: "internal-ops",
    name: "Internal Ops",
    description: "Private operational alerts.",
    fromEmail: "ops@harrhy.xyz",
    fromName: "Harrhy Ops",
    publicSignup: false,
  });
  assert.equal(privateList.public_signup, 0);
  assert.equal(store.listLists({ publicOnly: true }).length, 3);
  assert.equal(store.listLists().length, 4);

  // GET / directory renders public lists (and omits private lists)
  const dirRes = await fetch("/");
  assert.equal(dirRes.status, 200);
  const dirHtml = await dirRes.text();
  assert.match(dirHtml, /Where the Plow/);
  assert.match(dirHtml, /Silicon Harbour/);
  assert.match(dirHtml, /Jack&#x27;s Projects|Jack's Projects/);
  assert.doesNotMatch(dirHtml, /Internal Ops/);
  assert.doesNotMatch(dirHtml, /href="\/manage"/);

  // Signed-in operator sees /manage link on GET /
  setSession({ did: JACK, handle: "jack.harrhy.xyz" } as PdsSession);
  const authedDirHtml = await (await fetch("/")).text();
  assert.match(authedDirHtml, /href="\/manage"/);

  // GET /plow renders subscribe form; GET /internal-ops returns 404
  const plowRes = await fetch("/plow");
  assert.equal(plowRes.status, 200);
  const plowHtml = await plowRes.text();
  assert.match(plowHtml, /action="\/plow\/subscribe"/);
  assert.match(plowHtml, /Quick check: what is/);

  const privateRes = await fetch("/internal-ops");
  assert.equal(privateRes.status, 404);
});

test("2. Full double opt-in flow: POST /plow/subscribe -> dev outbox -> GET /confirm -> GET & POST /unsubscribe", async () => {
  const { store, outbox, fetch } = await setupListsTest({
    plowNightmailListId: "nm_plow_live",
  });

  // Honeypot submission returns 200 without sending email
  const botRes = await fetch("/plow/subscribe", {
    method: "POST",
    body: new URLSearchParams({
      email: "bot@spam.example",
      website: "https://spam.example",
    }),
  });
  assert.equal(botRes.status, 200);
  assert.equal(outbox.messages.length, 0);

  // Missing or wrong math challenge is rejected with 400 and sends no mail
  const badMathRes = await fetch("/plow/subscribe", {
    method: "POST",
    body: new URLSearchParams({
      email: "spam@example.com",
      challenge_token: "fake.token",
      challenge_answer: "999",
    }),
  });
  assert.equal(badMathRes.status, 400);
  assert.equal(outbox.messages.length, 0);

  // Real user fetches GET /plow, solves the signed math challenge, and subscribes
  const formHtml = await (await fetch("/plow")).text();
  const promptMatch = formHtml.match(/what is (\d+) \+ (\d+)\?/);
  const tokenMatch = formHtml.match(
    /name="challenge_token"[^>]*value="([^"]+)"/,
  );
  assert.ok(promptMatch && tokenMatch, "Expected math challenge in GET /plow");
  const answer = String(Number(promptMatch[1]) + Number(promptMatch[2]));

  const subRes = await fetch("/plow/subscribe", {
    method: "POST",
    body: new URLSearchParams({
      email: "  Reader@Example.com ",
      name: "Snow Reader",
      challenge_token: tokenMatch[1]!,
      challenge_answer: answer,
    }),
  });
  assert.equal(subRes.status, 200);
  assert.match(await subRes.text(), /Check your email/);

  assert.equal(outbox.messages.length, 1);
  const confirmMail = outbox.messages[0]!;
  assert.equal(confirmMail.kind, "confirmation");
  assert.equal(confirmMail.to, "reader@example.com");
  assert.match(confirmMail.subject ?? "", /Where the Plow/);

  assert.equal(store.getList("plow")!.counts.pending, 1);
  assert.equal(store.getList("plow")!.counts.confirmed, 0);

  const confirmToken = extractToken(confirmMail.body, "/confirm");
  const unsubToken = extractToken(confirmMail.body, "/unsubscribe");

  // Invalid token returns 400
  assert.equal((await fetch("/confirm?token=invalid-short")).status, 400);

  // Valid confirmation transitions pending -> confirmed and syncs to Nightmail list
  const confirmRes = await fetch(`/confirm?token=${confirmToken}`);
  assert.equal(confirmRes.status, 200);
  assert.match(await confirmRes.text(), /Subscription confirmed/);
  assert.equal(store.getList("plow")!.counts.pending, 0);
  assert.equal(store.getList("plow")!.counts.confirmed, 1);
  assert.equal(
    outbox.messages.filter((m) => m.kind === "list_add").length,
    1,
  );

  // Re-clicking confirm link is idempotent and does not re-add to Nightmail
  const reconfirmRes = await fetch(`/confirm?token=${confirmToken}`);
  assert.equal(reconfirmRes.status, 200);
  assert.equal(
    outbox.messages.filter((m) => m.kind === "list_add").length,
    1,
  );

  // GET /unsubscribe renders confirmation button without unsubscribing yet
  const unsubPageRes = await fetch(`/unsubscribe?token=${unsubToken}`);
  assert.equal(unsubPageRes.status, 200);
  assert.match(await unsubPageRes.text(), /Where the Plow/);
  assert.equal(store.getList("plow")!.counts.confirmed, 1);

  // POST /unsubscribe transitions to unsubscribed and removes from Nightmail list
  const unsubPostRes = await fetch("/unsubscribe", {
    method: "POST",
    body: new URLSearchParams({ token: unsubToken }),
  });
  assert.equal(unsubPostRes.status, 200);
  assert.match(await unsubPostRes.text(), /Unsubscribed/);
  assert.equal(store.getList("plow")!.counts.confirmed, 0);
  assert.equal(store.getList("plow")!.counts.unsubscribed, 1);
  assert.equal(outbox.messages.at(-1)!.kind, "list_remove");

  // Old confirmation link cannot resubscribe after unsubscribe
  assert.equal((await fetch(`/confirm?token=${confirmToken}`)).status, 400);
});

test("3. Campaign draft & send via outbox requires confirm_send and records recipient count & audit log", async () => {
  const { store, outbox, fetch } = await setupListsTest({
    session: { did: JACK, handle: "jack.harrhy.xyz" } as PdsSession,
  });

  // Add 2 confirmed subscribers and 1 pending subscriber to siliconharbour
  await store.subscribe("siliconharbour", {
    email: "one@harbour.example",
    name: "One",
    confirmBaseUrl: "https://lists.harrhy.xyz",
    skipConfirmation: true,
  });
  await store.subscribe("siliconharbour", {
    email: "two@harbour.example",
    name: "Two",
    confirmBaseUrl: "https://lists.harrhy.xyz",
    skipConfirmation: true,
  });
  await store.subscribe("siliconharbour", {
    email: "pending@harbour.example",
    confirmBaseUrl: "https://lists.harrhy.xyz",
  });

  // Draft campaign via POST /manage/action
  const draftRes = await fetch("/manage/action", {
    method: "POST",
    body: new URLSearchParams({
      intent: "draft_campaign",
      list_id: "siliconharbour",
      subject: "Harbour Dispatch #1",
      body: "Hello friends!\n\nBig meetup this Thursday.",
    }),
  });
  assert.equal(draftRes.status, 303);

  let snap = store.manageSnapshot(JACK, "siliconharbour");
  assert.equal(snap.campaigns.length, 1);
  const draft = snap.campaigns[0]!;
  assert.equal(draft.state, "draft");

  // Sending without confirm_send fails at both store and HTTP levels
  await assert.rejects(
    () =>
      store.sendCampaign(JACK, {
        campaignId: draft.campaign_id,
        confirmSend: false,
      }),
    /Confirm subscriber consent/,
  );

  const missingCheckRes = await fetch("/manage/action", {
    method: "POST",
    body: new URLSearchParams({
      intent: "send_campaign",
      campaign_id: draft.campaign_id,
    }),
  });
  assert.equal(missingCheckRes.status, 303);
  assert.match(missingCheckRes.headers.get("Location") ?? "", /error=Confirm/);
  assert.equal(
    outbox.messages.filter((m) => m.kind === "campaign").length,
    0,
  );

  // Sending with confirm_send=on delivers via outbox, records recipient_count=2 and audit log
  const sendRes = await fetch("/manage/action", {
    method: "POST",
    body: new URLSearchParams({
      intent: "send_campaign",
      campaign_id: draft.campaign_id,
      consent_source: "Double opt-in on siliconharbour.dev",
      confirm_send: "on",
    }),
  });
  assert.equal(sendRes.status, 303);
  assert.match(
    sendRes.headers.get("Location") ?? "",
    /notice=Campaign\+sent\+to\+2/,
  );

  const campaignMsgs = outbox.messages.filter((m) => m.kind === "campaign");
  assert.equal(campaignMsgs.length, 1);
  assert.equal(campaignMsgs[0]!.subject, "Harbour Dispatch #1");
  assert.equal(
    campaignMsgs[0]!.body,
    "<p>Hello friends!</p>\n<p>Big meetup this Thursday.</p>",
  );

  snap = store.manageSnapshot(JACK, "siliconharbour");
  const sent = snap.campaigns[0]!;
  assert.equal(sent.state, "sent");
  assert.equal(sent.recipient_count, 2);
  assert.ok(sent.sent_at);
  assert.match(sent.nightmail_campaign_id ?? "", /^outbox-campaign-/);
  assert.ok(snap.audit.some((a) => a.action === "send_campaign"));
});

test("4. ReBAC gating on /manage + /api/admin/import bearer auth + idempotent import preserving unsubscribed state", async () => {
  const { store, fetch, setSession } = await setupListsTest({ session: null });

  // Anonymous GET /manage redirects to auth bounce
  const anonRes = await fetch("/manage");
  assert.equal(anonRes.status, 303);
  assert.match(
    anonRes.headers.get("Location") ?? "",
    /https:\/\/auth\.harrhy\.xyz\/bounce\?next=/,
  );

  // Signed-in stranger without permissions gets 403
  setSession({ did: STRANGER, handle: "stranger.harrhy.xyz" } as PdsSession);
  assert.equal((await fetch("/manage")).status, 403);
  assert.equal(
    (
      await fetch("/manage/action", {
        method: "POST",
        body: new URLSearchParams({ intent: "grant" }),
      })
    ).status,
    403,
  );

  // Superadmin grants per-list manage_subscribers on siliconharbour to HARBOUR_EDITOR
  store.grantAccess(JACK, {
    subjectDid: HARBOUR_EDITOR,
    relation: "manage_subscribers",
    listId: "siliconharbour",
  });
  assert.deepEqual(store.capabilities(HARBOUR_EDITOR), {
    isSuperadmin: false,
    canManageAny: true,
    managedListIds: ["siliconharbour"],
    canSendAny: false,
  });

  // HARBOUR_EDITOR can view /manage (loads harbour-client.js) for siliconharbour, but cannot draft campaigns or access plow
  setSession({
    did: HARBOUR_EDITOR,
    handle: "editor.harrhy.xyz",
  } as PdsSession);
  const editorManageRes = await fetch("/manage?tab=subscribers");
  assert.equal(editorManageRes.status, 200);
  const editorHtml = await editorManageRes.text();
  assert.match(editorHtml, /\/assets\/harbour-client\.js/);
  assert.match(editorHtml, /Silicon Harbour/);

  assert.equal((await fetch("/manage?list=plow")).status, 403);
  assert.equal(
    (
      await fetch("/manage/action", {
        method: "POST",
        body: new URLSearchParams({
          intent: "draft_campaign",
          list_id: "siliconharbour",
          subject: "Unauthorized",
          body: "No send_campaigns role",
        }),
      })
    ).status,
    403,
  );

  // Revoke access removes access immediately
  store.revokeAccess(JACK, {
    subjectDid: HARBOUR_EDITOR,
    relation: "manage_subscribers",
    listId: "siliconharbour",
  });
  assert.equal((await fetch("/manage")).status, 403);

  // /api/admin/import rejects missing and invalid bearer tokens
  assert.equal(
    (
      await fetch("/api/admin/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscriptions: [] }),
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await fetch("/api/admin/import", {
        method: "POST",
        headers: {
          Authorization: "Bearer wrong-password",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ subscriptions: [] }),
      })
    ).status,
    401,
  );

  // Pre-existing user subscribes and unsubscribes before migration import
  await store.subscribe("plow", {
    email: "optedout@example.com",
    confirmBaseUrl: "https://lists.harrhy.xyz",
  });
  const unsubTok = extractToken(
    store.devOutbox()!.at(-1)!.body,
    "/unsubscribe",
  );
  await store.unsubscribe(unsubTok);
  assert.equal(store.getList("plow")!.counts.unsubscribed, 1);

  // Valid bearer import creates custom list + imports subscriptions while preserving unsubscribed state
  const importPayload = {
    lists: [
      {
        listId: "dispatches",
        name: "Dispatches",
        description: "Long-form notes",
        fromEmail: "lists@harrhy.xyz",
        fromName: "Jack Harrhy",
      },
    ],
    subscriptions: [
      {
        listId: "plow",
        email: "legacy1@example.com",
        name: "Legacy One",
        state: "confirmed",
        consentSource: "mug-plow-1 welcome form",
      },
      {
        listId: "plow",
        email: "OPTEDOUT@example.com",
        state: "confirmed",
      },
      {
        listId: "dispatches",
        email: "reader@example.com",
        state: "confirmed",
      },
    ],
  };

  const firstImportRes = await fetch("/api/admin/import", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${ADMIN_SECRET}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(importPayload),
  });
  assert.equal(firstImportRes.status, 200);
  assert.deepEqual(await firstImportRes.json(), {
    imported: 2,
    skipped: 1,
    lists: 1,
  });

  // Re-running the exact same import is 100% idempotent (0 newly imported, all 3 skipped)
  const secondImportRes = await fetch("/api/admin/import", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${ADMIN_SECRET}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(importPayload),
  });
  assert.equal(secondImportRes.status, 200);
  assert.deepEqual(await secondImportRes.json(), {
    imported: 0,
    skipped: 3,
    lists: 1,
  });

  // Also verify subscribe(..., { skipConfirmation: true }) respects unsubscribed state
  const skippedSub = await store.subscribe("plow", {
    email: "optedout@example.com",
    confirmBaseUrl: "https://lists.harrhy.xyz",
    skipConfirmation: true,
  });
  assert.equal(skippedSub.state, "unsubscribed");

  const finalSnap = store.manageSnapshot(JACK, "plow");
  const stateByEmail = new Map(
    finalSnap.subscriptions.map((s) => [s.email, s.state]),
  );
  assert.equal(stateByEmail.get("legacy1@example.com"), "confirmed");
  assert.equal(stateByEmail.get("optedout@example.com"), "unsubscribed");

  // Superadmin can render all 6 Studio /manage tabs cleanly
  setSession({ did: JACK, handle: "jack.harrhy.xyz" } as PdsSession);
  for (const tab of [
    "overview",
    "lists",
    "subscribers",
    "campaigns",
    "access",
    "audit",
  ]) {
    const tabRes = await fetch(`/manage?tab=${tab}`);
    assert.equal(tabRes.status, 200, `Expected 200 for /manage?tab=${tab}`);
    const tabHtml = await tabRes.text();
    assert.match(tabHtml, /\/assets\/harbour-client\.js/);
  }
});

test("Nightmail v1 per-list client sends transactional confirmations, handles 409 contact conflicts, and delivers campaigns", async () => {
  const calls: Array<{
    method: string;
    path: string;
    body: Record<string, unknown> | null;
    headers: Headers;
  }> = [];

  const mailer = createListsNightmailMailer({
    apiKey: "nm_live_key",
    fetchFn: async (url, init) => {
      const path = new URL(url).pathname + new URL(url).search;
      const method = init?.method ?? "GET";
      const body = init?.body
        ? (JSON.parse(String(init.body)) as Record<string, unknown>)
        : null;
      calls.push({
        method,
        path,
        body,
        headers: new Headers(init?.headers),
      });

      if (path === "/v1/emails/send") {
        return Response.json({ id: "em_42" }, { status: 202 });
      }
      if (path === "/v1/contacts" && method === "POST") {
        return Response.json(
          { error: { code: "EXISTS", message: "Already exists" } },
          { status: 409 },
        );
      }
      if (path.startsWith("/v1/contacts?email=")) {
        return Response.json({ data: [{ id: "ct_77" }] });
      }
      if (path === "/v1/campaigns" && method === "POST") {
        return Response.json({ id: "cmp_88", revision: 2 }, { status: 201 });
      }
      return Response.json({ ok: true });
    },
  });

  const conf = await mailer.sendConfirmation({
    to: "sub@example.com",
    name: "Sub",
    listName: "Silicon Harbour",
    from: "newsletter@siliconharbour.dev",
    fromName: "Silicon Harbour",
    confirmUrl: "https://lists.harrhy.xyz/confirm?token=tok1",
    unsubscribeUrl: "https://lists.harrhy.xyz/unsubscribe?token=tok2",
    idempotencyKey: "idem-123",
  });
  assert.equal(conf.id, "em_42");
  assert.equal(calls[0]!.headers.get("Idempotency-Key"), "idem-123");
  assert.equal(calls[0]!.body!.from, "newsletter@siliconharbour.dev");

  const added = await mailer.addToList({
    nightmailListId: "list_sh",
    email: "sub@example.com",
    name: "Sub",
    source: "Double opt-in",
    evidence: "Clicked confirm link",
    occurredAt: Date.UTC(2026, 11, 25),
    properties: { list_id: "siliconharbour" },
  });
  assert.equal(added.contactId, "ct_77");

  const sent = await mailer.sendCampaign({
    nightmailListId: "list_sh",
    from: "newsletter@siliconharbour.dev",
    fromName: "Silicon Harbour",
    name: "Silicon Harbour: Issue 1",
    subject: "Issue 1",
    html: campaignBodyToBlockHtml("Hello <world>\n\nParagraph two"),
    consentSource: "Double opt-in on siliconharbour.dev",
  });
  assert.equal(sent.campaignId, "cmp_88");

  await mailer.removeFromList({
    nightmailListId: "list_sh",
    contactId: "ct_77",
    occurredAt: Date.UTC(2026, 11, 25),
  });

  assert.deepEqual(
    calls.map((c) => `${c.method} ${c.path}`),
    [
      "POST /v1/emails/send",
      "POST /v1/contacts",
      "GET /v1/contacts?email=sub%40example.com&limit=1",
      "POST /v1/lists/list_sh/members",
      "POST /v1/contacts/ct_77/consent",
      "POST /v1/campaigns",
      "POST /v1/campaigns/cmp_88/send",
      "DELETE /v1/lists/list_sh/members/ct_77",
    ],
  );

  // Verify NightmailError surfaces HTTP status and code
  const failingMailer = createListsNightmailMailer({
    apiKey: "nm_bad",
    fetchFn: async () =>
      Response.json(
        { error: { code: "QUOTA_EXCEEDED", message: "Over quota" } },
        { status: 429 },
      ),
  });
  await assert.rejects(
    () =>
      failingMailer.sendCampaign({
        nightmailListId: "list_sh",
        from: "lists@harrhy.xyz",
        fromName: "Lists",
        name: "Test",
        subject: "Test",
        html: "<p>Test</p>",
        consentSource: null,
      }),
    (err: unknown) =>
      err instanceof NightmailError &&
      err.status === 429 &&
      err.code === "QUOTA_EXCEEDED",
  );
});
