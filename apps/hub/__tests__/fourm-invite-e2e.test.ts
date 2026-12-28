import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { readSessionFromRequest, type PdsSession } from "@harrhy/atproto";
import { createFourmStore } from "../src/orbs/fourm/store/index.ts";
import { createArtbinRouter } from "../src/routers/artbin/index.tsx";
import { createFourmRouter } from "../src/routers/fourm/index.ts";
import { resetRateLimits } from "../src/shared/rate-limit.ts";

const JACK_DID = "did:plc:jackowner";
const SECRET = "fourm-invite-e2e-test-secret-0123456789";

function makeSession(did: string, handle: string): PdsSession {
  return {
    did,
    handle,
    accessJwt: "",
    refreshJwt: "",
    pdsUrl: "https://pds.harrhy.xyz",
    isLocal: true,
    authMode: "password",
  };
}

test("4orm E2E invitation lifecycle: creates private PDS account invisibly (no Bluesky/ATProto UX), signs in, grants Artbin, and blocks abuse", async () => {
  resetRateLimits();
  const db = new DatabaseSync(":memory:");
  const store = await createFourmStore(db, { operatorDid: JACK_DID });

  store.importSnapshot(
    {
      users: [
        {
          id: 1,
          did: JACK_DID,
          username: "jack",
          display_name: "Jack",
          content: "hi",
          content_format: "markdown",
          avatar_media_id: null,
          custom_css: "",
          custom_html: "",
          layout: "classic",
          guestbook_css: "",
          guestbook_html: "",
          counter_css: "",
          counter_html: "",
          in_webring: 1,
          status_emoji: "",
          status_text: "",
          status_updated_at: null,
          status_css: "",
          status_html: "",
          player_css: "",
          player_html: "",
          forum_signature: "",
          is_admin: 1,
          has_accepted_trust: 1,
          notifications_enabled: 1,
          watch_all_threads: 0,
          is_disabled: 0,
          invited_by_user_id: null,
          invite_id: null,
          created_at: "2026-01-01 00:00:00",
          updated_at: "2026-01-01 00:00:00",
        },
      ],
    },
    true,
  );

  const createdPdsAccounts: Array<{
    username: string;
    email: string;
    did: string;
  }> = [];

  const router = createFourmRouter(store, {
    readSession: async (req) => {
      if (req.headers.get("X-Test-Actor") === "jack") {
        return makeSession(JACK_DID, "jack.harrhy.xyz");
      }
      return readSessionFromRequest(req, SECRET);
    },
    getSessionSecret: () => SECRET,
    getAuthOrigin: () => "https://auth.harrhy.xyz",
    createInvitedAccount: async ({ username, email }) => {
      const did = `did:plc:pds_${username}`;
      createdPdsAccounts.push({ username, email, did });
      return makeSession(did, `${username}.harrhy.xyz`);
    },
  });

  // 1. Existing member (jack) creates a 1-use invite via POST /settings/invites
  const createRes = await router.fetch(
    new Request("https://4orm.harrhy.xyz/settings/invites", {
      method: "POST",
      headers: {
        "X-Test-Actor": "jack",
        "HX-Request": "true",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ max_uses: "1" }).toString(),
    }),
  );
  assert.equal(createRes.status, 200);
  const createHtml = await createRes.text();
  const linkMatch = /\/register\?code=([a-f0-9]{12})/.exec(createHtml);
  assert.ok(
    linkMatch,
    "Invites settings must render a shareable /register?code= link",
  );
  const inviteCode = linkMatch[1]!;

  // 2. Unauthenticated GET /register?code=<code> shows normal username/email/password form with ZERO Bluesky/ATProto jargon
  const regPageRes = await router.fetch(
    new Request(`https://4orm.harrhy.xyz/register?code=${inviteCode}`),
  );
  assert.equal(regPageRes.status, 200);
  const regPageHtml = await regPageRes.text();
  assert.match(regPageHtml, /invited by .*Jack/i);
  assert.match(regPageHtml, /name="email"/);
  assert.match(regPageHtml, /name="password"/);
  assert.match(regPageHtml, /name="username"/);
  assert.doesNotMatch(regPageHtml, /bluesky|atproto/i);
  assert.match(regPageHtml, /already have an account/i);

  // 3. Duplicate username ("jack") fails BEFORE creating any PDS account or burning the invite
  const dupRes = await router.fetch(
    new Request("https://4orm.harrhy.xyz/register", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code: inviteCode,
        username: "jack",
        email: "friend@example.com",
        password: "supersecretpassword",
      }).toString(),
    }),
  );
  assert.equal(dupRes.status, 409);
  assert.equal(createdPdsAccounts.length, 0);

  // 4. Invited friend submits username + email + password -> silently creates private PDS account, redeems invite, sets __Host-harrhy_session, redirects to /u/newfriend
  const redeemRes = await router.fetch(
    new Request("https://4orm.harrhy.xyz/register", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code: inviteCode,
        username: "newfriend",
        display_name: "New Friend",
        email: "friend@example.com",
        password: "supersecretpassword",
      }).toString(),
    }),
  );
  assert.equal(redeemRes.status, 303);
  assert.equal(redeemRes.headers.get("Location"), "/u/newfriend");
  assert.equal(createdPdsAccounts.length, 1);
  assert.equal(createdPdsAccounts[0]!.username, "newfriend");

  const setCookie = redeemRes.headers.get("Set-Cookie") ?? "";
  assert.match(setCookie, /^__Host-harrhy_session=/);
  const cookiePair = setCookie.split(";")[0]!;

  // 5. Using the issued cookie, new member is immediately signed into 4orm (/settings -> 200) and appears in /lineage
  const settingsRes = await router.fetch(
    new Request("https://4orm.harrhy.xyz/settings", {
      headers: { Cookie: cookiePair },
    }),
  );
  assert.equal(settingsRes.status, 200);

  const lineageHtml = await (
    await router.fetch(new Request("https://4orm.harrhy.xyz/lineage"))
  ).text();
  assert.match(lineageHtml, /newfriend/);

  // And new member passes the Artbin 4orm-member gate!
  const artbinClient = {
    isOperator: async () => false,
    stats: async () => ({
      totalFiles: 0,
      totalFolders: 0,
      totalBytes: 0,
      kindCounts: {},
    }),
    listTags: async () => [],
    listFolders: async () => [],
    listFiles: async () => ({
      items: [],
      total: 0,
      limit: 48,
      offset: 0,
      hasMore: false,
    }),
  } as unknown as Parameters<typeof createArtbinRouter>[0];

  const artbin = createArtbinRouter(artbinClient, {
    readSession: (req) => readSessionFromRequest(req, SECRET),
    getAuthOrigin: () => "https://auth.harrhy.xyz",
    operatorDid: JACK_DID,
    isMember: async (did) => Boolean(store.resolveMemberByDid(did)),
  });
  const artbinRes = await artbin.fetch(
    new Request("https://artbin.harrhy.xyz/", {
      headers: { Accept: "text/html", Cookie: cookiePair },
    }),
  );
  assert.equal(artbinRes.status, 200);

  // 6. Replaying the exhausted 1-use invite fails (400) without creating another PDS account
  const replayRes = await router.fetch(
    new Request("https://4orm.harrhy.xyz/register", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code: inviteCode,
        username: "secondfriend",
        email: "second@example.com",
        password: "supersecretpassword",
      }).toString(),
    }),
  );
  assert.equal(replayRes.status, 400);
  assert.equal(createdPdsAccounts.length, 1);

  // 7. Disabled invite fails (400) without touching PDS
  const disabledInvite = store.createInvite(JACK_DID, 5);
  store.updateInvite(JACK_DID, disabledInvite.id, "disable");
  const disabledRes = await router.fetch(
    new Request("https://4orm.harrhy.xyz/register", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code: disabledInvite.code,
        username: "secondfriend",
        email: "second@example.com",
        password: "supersecretpassword",
      }).toString(),
    }),
  );
  assert.equal(disabledRes.status, 400);
  assert.equal(createdPdsAccounts.length, 1);
});
