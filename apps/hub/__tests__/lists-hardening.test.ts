import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { sealAuthBounce, sealSession, type PdsSession } from "@harrhy/atproto";
import { createNodeSqlStorage } from "@harrhy/orbit";
import { checkCsrfOrigin, type HubEnv } from "../src/env.ts";
import { createListsOutboxMailer } from "../src/orbs/lists/nightmail.ts";
import { createListsStore, ListsError } from "../src/orbs/lists/store.ts";
import { handleListsRequest } from "../src/routers/lists/index.ts";
import { resetListsSignupRateLimits } from "../src/routers/lists/public.tsx";

const OPERATOR_DID = "did:plc:jackowner";
const STRANGER_DID = "did:plc:stranger";
const SESSION_SECRET = "lists-hardening-session-secret";
const ADMIN_SECRET = "lists-admin-bearer-secret";

async function setupListsHardeningEnv() {
  resetListsSignupRateLimits();
  let now = Date.UTC(2026, 11, 26, 4, 0, 0);
  const outbox = createListsOutboxMailer(() => now);
  const store = await createListsStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    {
      operatorDid: OPERATOR_DID,
      plowNightmailListId: "nm_list_plow",
      mailer: outbox,
      now: () => now,
    },
  );

  const env = {
    NODE_ENV: "production",
    ORBIT_HANDLE_DOMAIN: "harrhy.xyz",
    ORBIT_SESSION_SECRET: SESSION_SECRET,
    ORBIT_HUB_OWNER_DID: OPERATOR_DID,
    ORBIT_PDS_ADMIN_PASSWORD: ADMIN_SECRET,
    LISTS_ORBS: {
      getByName: () => store,
    },
  } as unknown as HubEnv;

  async function dispatch(path: string, init?: RequestInit): Promise<Response> {
    const req = new Request(new URL(path, "https://lists.harrhy.xyz"), init);
    const csrf = checkCsrfOrigin(req);
    if (csrf) return csrf;
    return handleListsRequest(req, env);
  }

  return {
    store,
    outbox,
    env,
    dispatch,
    advance(ms: number) {
      now += ms;
    },
  };
}

function solveChallengeFromHtml(html: string): {
  token: string;
  answer: string;
} {
  const promptMatch = html.match(/what is (\d+) \+ (\d+)\?/);
  const tokenMatch = html.match(/name="challenge_token"[^>]*value="([^"]+)"/);
  assert.ok(promptMatch && tokenMatch, "Expected math challenge in HTML");
  return {
    token: tokenMatch[1]!,
    answer: String(Number(promptMatch[1]) + Number(promptMatch[2])),
  };
}

function extractToken(emailBody: string, path: string): string {
  const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(emailBody);
  assert.ok(match, `Expected ${path}?token=... in email body`);
  return match[1]!;
}

test("Lists auth bounce -> __Host-harrhy_session, 403 sign-out escape hatch, multi-cookie POST /logout, and CSRF guard", async () => {
  const { store, dispatch } = await setupListsHardeningEnv();

  // Reserved slug "logout" cannot be created as a mailing list
  await assert.rejects(
    () =>
      store.upsertList(OPERATOR_DID, {
        listId: "logout",
        name: "Logout",
        fromEmail: "lists@harrhy.xyz",
        fromName: "Lists",
      }),
    ListsError,
  );

  // 1. Anonymous GET /manage bounces to auth.harrhy.xyz
  const anonManage = await dispatch("/manage");
  assert.equal(anonManage.status, 303);
  assert.equal(
    anonManage.headers.get("Location"),
    "https://auth.harrhy.xyz/bounce?next=https%3A%2F%2Flists.harrhy.xyz%2Fmanage",
  );

  // 2. Non-authorized account signs in via /_auth/callback -> gets __Host-harrhy_session and 403 page WITH Sign out button
  const strangerSession: PdsSession = {
    did: STRANGER_DID,
    handle: "stranger.bsky.social",
    accessJwt: "",
    refreshJwt: "",
    pdsUrl: "https://bsky.social",
    isLocal: false,
  };
  const strangerBounce = await sealAuthBounce(
    strangerSession,
    "https://lists.harrhy.xyz",
    SESSION_SECRET,
  );
  const strangerCb = await dispatch(
    `/_auth/callback?token=${encodeURIComponent(strangerBounce)}&next=%2Fmanage`,
  );
  assert.equal(strangerCb.status, 303);
  assert.equal(strangerCb.headers.get("Location"), "/manage");
  const strangerSetCookie = strangerCb.headers.get("Set-Cookie") ?? "";
  assert.match(strangerSetCookie, /^__Host-harrhy_session=/);
  assert.doesNotMatch(strangerSetCookie, /Domain=/i);
  const strangerCookie = strangerSetCookie.split(";")[0]!;

  const forbiddenManage = await dispatch("/manage", {
    headers: { Cookie: strangerCookie },
  });
  assert.equal(forbiddenManage.status, 403);
  const forbiddenHtml = await forbiddenManage.text();
  assert.match(forbiddenHtml, /action="\/logout"/);
  assert.match(forbiddenHtml, /Sign out/);

  // 3. POST /logout clears __Host-harrhy_session, host-only harrhy_session, and legacy Domain=harrhy.xyz
  const crossOriginLogout = await dispatch("/logout", {
    method: "POST",
    headers: {
      Cookie: strangerCookie,
      Origin: "https://alice.4orm.harrhy.xyz",
      "Sec-Fetch-Site": "same-site",
    },
  });
  assert.equal(crossOriginLogout.status, 403);

  const okLogout = await dispatch("/logout", {
    method: "POST",
    headers: {
      Cookie: strangerCookie,
      Origin: "https://lists.harrhy.xyz",
      "Sec-Fetch-Site": "same-origin",
    },
  });
  assert.equal(okLogout.status, 303);
  assert.equal(okLogout.headers.get("Location"), "/");
  const cleared = okLogout.headers.getSetCookie();
  assert.equal(cleared.length, 3);
  assert.ok(cleared.some((c) => c.startsWith("__Host-harrhy_session=;")));
  assert.ok(
    cleared.some(
      (c) => c.startsWith("harrhy_session=;") && !/Domain=/i.test(c),
    ),
  );
  assert.ok(
    cleared.some(
      (c) => c.startsWith("harrhy_session=;") && /Domain=harrhy\.xyz/i.test(c),
    ),
  );

  // 4. Operator signs in with __Host-harrhy_session: /manage renders Sign out button; /manage/action enforces CSRF
  const operatorSealed = await sealSession(
    {
      did: OPERATOR_DID,
      handle: "jack.harrhy.xyz",
      accessJwt: "",
      refreshJwt: "",
      pdsUrl: "https://pds.harrhy.xyz",
      isLocal: true,
    },
    SESSION_SECRET,
  );
  const operatorCookie = `__Host-harrhy_session=${encodeURIComponent(operatorSealed)}`;

  const manageRes = await dispatch("/manage", {
    headers: { Cookie: operatorCookie },
  });
  assert.equal(manageRes.status, 200);
  assert.match(await manageRes.text(), /action="\/logout"/);

  // Cross-origin / same-site POST to /manage/action blocked by checkCsrfOrigin
  const csrfManage = await dispatch("/manage/action", {
    method: "POST",
    headers: {
      Cookie: operatorCookie,
      Origin: "https://4orm.harrhy.xyz",
      "Sec-Fetch-Site": "same-site",
    },
    body: new URLSearchParams({
      intent: "draft_campaign",
      list_id: "plow",
      subject: "CSRF",
      body: "Blocked",
    }),
  });
  assert.equal(csrfManage.status, 403);
  assert.equal(store.manageSnapshot(OPERATOR_DID).campaigns.length, 0);

  // Same-origin POST to /manage/action succeeds with __Host-harrhy_session
  const okManageAction = await dispatch("/manage/action", {
    method: "POST",
    headers: {
      Cookie: operatorCookie,
      Origin: "https://lists.harrhy.xyz",
      "Sec-Fetch-Site": "same-origin",
    },
    body: new URLSearchParams({
      intent: "draft_campaign",
      list_id: "plow",
      subject: "Snow Alert",
      body: "Blizzard incoming tonight.",
    }),
  });
  assert.equal(okManageAction.status, 303);
  assert.equal(store.manageSnapshot(OPERATOR_DID).campaigns.length, 1);
});

test("Lists subscribe works when signed-in, blocks single-token replay & cross-list token reuse, rate-limits IPs, and supports RFC 8058 cross-site POST /unsubscribe", async () => {
  const { store, outbox, dispatch } = await setupListsHardeningEnv();

  const operatorSealed = await sealSession(
    {
      did: OPERATOR_DID,
      handle: "jack.harrhy.xyz",
      accessJwt: "",
      refreshJwt: "",
      pdsUrl: "https://pds.harrhy.xyz",
      isLocal: true,
    },
    SESSION_SECRET,
  );
  const operatorCookie = `__Host-harrhy_session=${encodeURIComponent(operatorSealed)}`;

  // 1. Challenge minted for /plow is rejected on /siliconharbour
  const plowPage1 = await (
    await dispatch("/plow", { headers: { Cookie: operatorCookie } })
  ).text();
  const c1 = solveChallengeFromHtml(plowPage1);

  const wrongListRes = await dispatch("/siliconharbour/subscribe", {
    method: "POST",
    headers: {
      Cookie: operatorCookie,
      Origin: "https://lists.harrhy.xyz",
      "Sec-Fetch-Site": "same-origin",
      "X-Forwarded-For": "198.51.100.10",
    },
    body: new URLSearchParams({
      email: "crosslist@example.com",
      challenge_token: c1.token,
      challenge_answer: c1.answer,
    }),
  });
  assert.equal(wrongListRes.status, 400);
  assert.equal(outbox.messages.length, 0);

  // 2. Using c1 on /plow/subscribe succeeds once (even while signed in with __Host-harrhy_session), then rejects replay!
  const firstSubRes = await dispatch("/plow/subscribe", {
    method: "POST",
    headers: {
      Cookie: operatorCookie,
      Origin: "https://lists.harrhy.xyz",
      "Sec-Fetch-Site": "same-origin",
      "X-Forwarded-For": "198.51.100.10",
    },
    body: new URLSearchParams({
      email: "first@example.com",
      challenge_token: c1.token,
      challenge_answer: c1.answer,
    }),
  });
  assert.equal(firstSubRes.status, 200);
  assert.equal(outbox.messages.length, 1);

  const replaySubRes = await dispatch("/plow/subscribe", {
    method: "POST",
    headers: {
      Origin: "https://lists.harrhy.xyz",
      "X-Forwarded-For": "198.51.100.10",
    },
    body: new URLSearchParams({
      email: "victim2@example.com",
      challenge_token: c1.token,
      challenge_answer: c1.answer,
    }),
  });
  assert.equal(replaySubRes.status, 400);
  assert.equal(
    outbox.messages.length,
    1,
    "Replayed challenge token must not send a second confirmation email",
  );

  // 3. RFC 8058 One-Click Unsubscribe: cross-site POST /unsubscribe?token=... works even with __Host-harrhy_session and empty/List-Unsubscribe body
  const confirmToken = extractToken(outbox.messages[0]!.body, "/confirm");
  const unsubToken = extractToken(outbox.messages[0]!.body, "/unsubscribe");

  const confirmRes = await dispatch(`/confirm?token=${confirmToken}`, {
    headers: {
      Cookie: operatorCookie,
      "Sec-Fetch-Site": "cross-site",
    },
  });
  assert.equal(confirmRes.status, 200);
  assert.equal(store.getList("plow")!.counts.confirmed, 1);

  const rfc8058Unsub = await dispatch(`/unsubscribe?token=${unsubToken}`, {
    method: "POST",
    headers: {
      Cookie: operatorCookie,
      Origin: "https://mail.google.com",
      "Sec-Fetch-Site": "cross-site",
    },
    body: new URLSearchParams({
      "List-Unsubscribe": "One-Click",
      token: "",
    }),
  });
  assert.equal(rfc8058Unsub.status, 200);
  assert.equal(store.getList("plow")!.counts.confirmed, 0);
  assert.equal(store.getList("plow")!.counts.unsubscribed, 1);

  // 4. Per-IP rate limit triggers 429 + Retry-After after 15 attempts from a single IP
  const floodIp = "198.51.100.99";
  for (let i = 0; i < 15; i++) {
    const r = await dispatch("/plow/subscribe", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "X-Forwarded-For": floodIp,
      },
      body: new URLSearchParams({
        email: `flood${i}@example.com`,
        challenge_token: "bad.tok",
        challenge_answer: "0",
      }),
    });
    assert.equal(r.status, 400);
  }
  const rateLimitedJson = await dispatch("/plow/subscribe", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "X-Forwarded-For": floodIp,
    },
    body: new URLSearchParams({ email: "flood16@example.com" }),
  });
  assert.equal(rateLimitedJson.status, 429);
  assert.ok(Number(rateLimitedJson.headers.get("Retry-After")) >= 1);

  resetListsSignupRateLimits();
});

test("Lists preserves unsubscribed state against unconfirmed third-party signups and enforces cooldown", async () => {
  const { store, outbox, dispatch, advance } = await setupListsHardeningEnv();

  // Alice subscribes, confirms, then unsubscribes
  await store.subscribe("projects", {
    email: "alice@example.com",
    confirmBaseUrl: "https://lists.harrhy.xyz",
  });
  const firstConfirm = extractToken(outbox.messages[0]!.body, "/confirm");
  const firstUnsub = extractToken(outbox.messages[0]!.body, "/unsubscribe");
  await store.confirm(firstConfirm);
  await store.unsubscribe(firstUnsub);
  assert.equal(store.getList("projects")!.counts.unsubscribed, 1);
  assert.equal(store.getList("projects")!.counts.pending, 0);

  // Advance past initial cooldown, then an anonymous third party submits alice@example.com
  advance(6 * 60_000);
  const pageHtml = await (await dispatch("/projects")).text();
  const ch = solveChallengeFromHtml(pageHtml);
  const resubAttempt = await dispatch("/projects/subscribe", {
    method: "POST",
    body: new URLSearchParams({
      email: "alice@example.com",
      challenge_token: ch.token,
      challenge_answer: ch.answer,
    }),
  });
  assert.equal(resubAttempt.status, 200);
  assert.equal(
    outbox.messages.filter((m) => m.kind === "confirmation").length,
    2,
  );

  // CRITICAL: Before Alice clicks the new confirm link, her DB state MUST still be "unsubscribed"
  assert.equal(store.getList("projects")!.counts.unsubscribed, 1);
  assert.equal(store.getList("projects")!.counts.pending, 0);

  // Admin import or skipConfirmation:true still respects Alice's unsubscribed opt-out
  const skipped = await store.subscribe("projects", {
    email: "alice@example.com",
    confirmBaseUrl: "https://lists.harrhy.xyz",
    skipConfirmation: true,
  });
  assert.equal(skipped.status, "skipped_unsubscribed");
  assert.equal(skipped.state, "unsubscribed");

  // Back-to-back public subscribe within 5-minute cooldown sends NO extra email even for unsubscribed state
  const pageHtml2 = await (await dispatch("/projects")).text();
  const ch2 = solveChallengeFromHtml(pageHtml2);
  await dispatch("/projects/subscribe", {
    method: "POST",
    body: new URLSearchParams({
      email: "alice@example.com",
      challenge_token: ch2.token,
      challenge_answer: ch2.answer,
    }),
  });
  assert.equal(
    outbox.messages.filter((m) => m.kind === "confirmation").length,
    2,
    "Cooldown must block repeat confirmation emails for unsubscribed rows",
  );

  // Old confirmation token still fails, while clicking the newly issued confirmation token re-subscribes Alice
  assert.equal((await store.confirm(firstConfirm)).status, "invalid");
  const newConfirm = extractToken(outbox.messages.at(-1)!.body, "/confirm");
  const reconfirmed = await store.confirm(newConfirm);
  assert.equal(reconfirmed.status, "confirmed");
  assert.equal(store.getList("projects")!.counts.confirmed, 1);
  assert.equal(store.getList("projects")!.counts.unsubscribed, 0);
});
