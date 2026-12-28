import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { PdsSession } from "@harrhy/atproto";
import { createFourmStore } from "../src/orbs/fourm/store/index.ts";
import { createArtbinRouter } from "../src/routers/artbin/index.tsx";
import { createFourmRouter } from "../src/routers/fourm/index.ts";
import { resetRateLimits } from "../src/shared/rate-limit.ts";

const JACK_DID = "did:plc:jackowner";
const FRIEND_DID = "did:plc:newfriend123";
const SECOND_FRIEND_DID = "did:plc:secondfriend456";

function makeSession(did: string, handle: string): PdsSession {
  return {
    did,
    handle,
    accessJwt: "",
    refreshJwt: "",
    pdsUrl: "https://bsky.social",
    isLocal: false,
    authMode: "oauth",
  };
}

test("4orm E2E invitation lifecycle: create invite -> preview -> sign in -> redeem -> lineage, posting, Artbin access & abuse rejection", async () => {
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

  const sessions: Record<string, PdsSession> = {
    jack: makeSession(JACK_DID, "jack.harrhy.xyz"),
    friend: makeSession(FRIEND_DID, "friend.bsky.social"),
    second: makeSession(SECOND_FRIEND_DID, "second.bsky.social"),
  };

  const router = createFourmRouter(store, {
    readSession: async (req) => {
      const key = req.headers.get("X-Test-Actor");
      return key ? (sessions[key] ?? null) : null;
    },
    getAuthOrigin: () => "https://auth.harrhy.xyz",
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

  // 2. Before redeeming, invited friend is NOT a 4orm member (403 on /settings)
  const preSettingsRes = await router.fetch(
    new Request("https://4orm.harrhy.xyz/settings", {
      headers: { "X-Test-Actor": "friend" },
    }),
  );
  assert.equal(preSettingsRes.status, 403);

  // 3. Unauthenticated GET /register?code=<code> previews inviter & points to /login?next=...
  const anonRegRes = await router.fetch(
    new Request(`https://4orm.harrhy.xyz/register?code=${inviteCode}`),
  );
  assert.equal(anonRegRes.status, 200);
  const anonRegHtml = await anonRegRes.text();
  assert.match(anonRegHtml, /invited by .*Jack/i);
  assert.match(
    anonRegHtml,
    new RegExp(`/login\\?next=%2Fregister%3Fcode%3D${inviteCode}`),
  );

  // 4. Signed-in friend visits GET /register?code=<code> -> sees claim form with suggested username
  const authedRegRes = await router.fetch(
    new Request(`https://4orm.harrhy.xyz/register?code=${inviteCode}`, {
      headers: { "X-Test-Actor": "friend" },
    }),
  );
  assert.equal(authedRegRes.status, 200);
  const authedRegHtml = await authedRegRes.text();
  assert.match(authedRegHtml, /@friend\.bsky\.social/);
  assert.match(authedRegHtml, /value="friend"/);

  // 5. Duplicate username ("jack") is rejected without consuming the invite
  const dupRes = await router.fetch(
    new Request("https://4orm.harrhy.xyz/register", {
      method: "POST",
      headers: {
        "X-Test-Actor": "friend",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        code: inviteCode,
        username: "jack",
        display_name: "Imposter",
      }).toString(),
    }),
  );
  assert.equal(dupRes.status, 409);

  // 6. Friend redeems invite with valid username -> 303 to /u/newfriend
  const redeemRes = await router.fetch(
    new Request("https://4orm.harrhy.xyz/register", {
      method: "POST",
      headers: {
        "X-Test-Actor": "friend",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        code: inviteCode,
        username: "newfriend",
        display_name: "New Friend",
      }).toString(),
    }),
  );
  assert.equal(redeemRes.status, 303);
  assert.equal(redeemRes.headers.get("Location"), "/u/newfriend");

  // 7. New member now has full 4orm membership: /settings 200, /u/newfriend 200, lineage tracks inviter
  const postSettingsRes = await router.fetch(
    new Request("https://4orm.harrhy.xyz/settings", {
      headers: { "X-Test-Actor": "friend" },
    }),
  );
  assert.equal(postSettingsRes.status, 200);

  const lineageRes = await router.fetch(
    new Request("https://4orm.harrhy.xyz/lineage"),
  );
  assert.equal(lineageRes.status, 200);
  const lineageHtml = await lineageRes.text();
  assert.match(lineageHtml, /newfriend/);

  // And new member now passes the Artbin 4orm-member gate!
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
    readSession: async () => sessions.friend!,
    getAuthOrigin: () => "https://auth.harrhy.xyz",
    operatorDid: JACK_DID,
    isMember: async (did) => Boolean(store.resolveMemberByDid(did)),
  });
  const artbinRes = await artbin.fetch(
    new Request("https://artbin.harrhy.xyz/", {
      headers: { Accept: "text/html" },
    }),
  );
  assert.equal(artbinRes.status, 200);

  // 8. Replaying the exhausted 1-use invite by a second user fails (400)
  const replayRes = await router.fetch(
    new Request("https://4orm.harrhy.xyz/register", {
      method: "POST",
      headers: {
        "X-Test-Actor": "second",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        code: inviteCode,
        username: "secondfriend",
      }).toString(),
    }),
  );
  assert.equal(replayRes.status, 400);
  assert.match(await replayRes.text(), /already been used/i);

  // 9. Already-a-member visiting GET /register redirects to their profile
  const alreadyMemberRes = await router.fetch(
    new Request("https://4orm.harrhy.xyz/register", {
      headers: { "X-Test-Actor": "friend" },
    }),
  );
  assert.equal(alreadyMemberRes.status, 303);
  assert.equal(alreadyMemberRes.headers.get("Location"), "/u/newfriend");

  // 10. Disabled invite cannot be redeemed
  const disabledInvite = store.createInvite(JACK_DID, 5);
  store.updateInvite(JACK_DID, disabledInvite.id, "disable");
  const disabledRes = await router.fetch(
    new Request("https://4orm.harrhy.xyz/register", {
      method: "POST",
      headers: {
        "X-Test-Actor": "second",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        code: disabledInvite.code,
        username: "secondfriend",
      }).toString(),
    }),
  );
  assert.equal(disabledRes.status, 400);
  assert.match(await disabledRes.text(), /disabled/i);
});
