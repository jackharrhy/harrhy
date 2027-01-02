import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readSessionFromRequest, sealAuthBounce } from "@harrhy/atproto";
import { OrbValidationError } from "@harrhy/orbit";
import { unsafeStorageDbValue } from "@harrhy/orbit/storage";
import { formatMediaSnippet } from "../src/client/fourm/lib/media.ts";
import { checkCsrfOrigin, type HubEnv } from "../src/env.ts";
import { postContent } from "../src/fourm/rendering.ts";
import { getCookieDomain } from "../src/host-routing.ts";
import { createFourmStore } from "../src/orbs/fourm/store/index.ts";
import { createFourmRouter } from "../src/routers/fourm/index.ts";

describe("FourmOrb store", () => {
  it("imports members with ATProto DIDs and supports full 4orm parity operations", async () => {
    const db = new DatabaseSync(":memory:");
    const store = await createFourmStore(db, {
      operatorDid: "did:plc:jackowner",
    });

    const res = store.importSnapshot(
      {
        users: [
          {
            id: 1,
            did: "did:plc:jackowner",
            username: "jack",
            display_name: "Jack",
            content: "hello 4orm",
            content_format: "html",
            avatar_media_id: null,
            custom_css: "",
            custom_html: "",
            layout: "default",
            guestbook_css: "",
            guestbook_html: "",
            counter_css: "",
            counter_html: "",
            in_webring: 1,
            status_emoji: "⚡",
            status_text: "orbified",
            status_updated_at: null,
            status_css: "",
            status_html: "",
            player_css: "",
            player_html: "",
            forum_signature: "sig",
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
        profile_cards: [
          {
            user_id: 1,
            headline: "Jack's Corner",
            content: "<p>hi</p>",
            content_format: "html",
            accent_color: "#00ffff",
            border_style: "outset",
            card_css: "",
            updated_at: "2026-01-01 00:00:00",
          },
        ],
      },
      true,
    );
    assert.equal(res.ok, true);
    assert.equal(res.counts.users, 1);

    const member = store.resolveMemberByDid("did:plc:jackowner");
    assert.equal(member?.username, "jack");

    const home = store.home();
    assert.equal(home.cards.length, 1);
    assert.equal(home.cards[0]?.headline, "Jack's Corner");

    assert.equal(store.counter("jack", true).total_views, 1);
    assert.equal(store.counter("jack", true).total_views, 2);

    const { threadId } = store.createThread("did:plc:jackowner", {
      title: "Welcome to Orbified 4orm",
      content: "[b]First post[/b]",
    });
    store.reply("did:plc:jackowner", threadId, { content: "Second post" });
    const t = store.thread(threadId);
    assert.equal(t.posts.length, 2);
    assert.equal(t.thread.reply_count, 1);

    store.postChatMessage("did:plc:jackowner", "hello chat");
    assert.equal(store.listChatMessages().length, 1);

    store.signGuestbook("did:plc:jackowner", "jack", "nice page!");
    assert.equal(store.guestbook("jack").entries.length, 1);
  });

  it("handles all admin, settings, media, forum edit, chat, push, and export routes", async () => {
    const db = new DatabaseSync(":memory:");
    const store = await createFourmStore(db, {
      operatorDid: "did:plc:admin",
    });
    store.importSnapshot(
      {
        users: [
          {
            id: 1,
            did: "did:plc:admin",
            username: "admin",
            display_name: "Admin",
            content: "",
            content_format: "html",
            avatar_media_id: null,
            custom_css: "",
            custom_html: "",
            layout: "default",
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
          {
            id: 2,
            did: "did:plc:member",
            username: "alice",
            display_name: "Alice",
            content: "",
            content_format: "html",
            avatar_media_id: null,
            custom_css: "",
            custom_html: "",
            layout: "default",
            guestbook_css: "",
            guestbook_html: "",
            counter_css: "",
            counter_html: "",
            in_webring: 0,
            status_emoji: "",
            status_text: "",
            status_updated_at: null,
            status_css: "",
            status_html: "",
            player_css: "",
            player_html: "",
            forum_signature: "",
            is_admin: 0,
            has_accepted_trust: 1,
            notifications_enabled: 0,
            watch_all_threads: 0,
            is_disabled: 0,
            invited_by_user_id: 1,
            invite_id: null,
            created_at: "2026-01-02 00:00:00",
            updated_at: "2026-01-02 00:00:00",
          },
        ],
        profile_cards: [
          {
            user_id: 2,
            headline: "Alice",
            content: "",
            content_format: "html",
            accent_color: "#00ffff",
            border_style: "outset",
            card_css: "",
            updated_at: "2026-01-02 00:00:00",
          },
        ],
      },
      true,
    );

    const storedFiles = new Map<string, Uint8Array>();
    const fakeBucket = {
      async put(key: string, value: ArrayBuffer) {
        storedFiles.set(key, new Uint8Array(value));
      },
      async get(key: string) {
        const bytes = storedFiles.get(key);
        if (!bytes) return null;
        return {
          body: bytes,
          writeHttpMetadata() {},
        };
      },
      async delete(key: string) {
        storedFiles.delete(key);
      },
    } as unknown as HubEnv["FOURM_BUCKET"];

    const router = createFourmRouter(store, {
      readSession: async (req) => {
        const role = req.headers.get("X-Test-Actor");
        if (role === "admin") {
          return { did: "did:plc:admin", handle: "admin.harrhy.xyz" } as never;
        }
        if (role === "member") {
          return { did: "did:plc:member", handle: "alice.harrhy.xyz" } as never;
        }
        return null;
      },
      bucket: fakeBucket,
    });

    const postForm = (
      path: string,
      fields: Record<string, string>,
      actor: "admin" | "member",
      htmx = true,
    ) => {
      const fd = new FormData();
      for (const [k, v] of Object.entries(fields)) fd.set(k, v);
      return router.fetch(
        new Request(`https://4orm.harrhy.xyz${path}`, {
          method: "POST",
          headers: {
            "X-Test-Actor": actor,
            ...(htmx ? { "HX-Request": "true" } : {}),
          },
          body: fd,
        }),
      );
    };

    // Non-admin blocked on admin mutation
    const forbidden = await postForm(
      "/admin/site-banner",
      { banner_enabled: "on", banner_html: "<p>hi</p>", banner_css: "" },
      "member",
      false,
    );
    assert.equal(forbidden.status, 403);

    // Admin site-banner & randomize default card colors
    const bannerRes = await postForm(
      "/admin/site-banner",
      { banner_enabled: "on", banner_html: "<p>welcome</p>", banner_css: "" },
      "admin",
      false,
    );
    assert.equal(bannerRes.status, 303);
    assert.equal(store.getBanner()?.banner_enabled, 1);

    const randRes = await postForm(
      "/admin/cards/randomize-default-colors",
      {},
      "admin",
    );
    assert.equal(randRes.status, 200);
    assert.match(await randRes.text(), /randomized 1 card/);

    // Admin user mutations
    const wrRes = await postForm(
      "/admin/users/2/toggle-webring",
      { in_webring: "on" },
      "admin",
    );
    assert.equal(wrRes.status, 200);
    assert.match(await wrRes.text(), /id="user-row-2"/);

    const renameRes = await postForm(
      "/admin/users/2/rename",
      { new_username: "alice2", new_display_name: "Alice Two" },
      "admin",
    );
    assert.equal(renameRes.status, 200);
    assert.match(await renameRes.text(), /@alice2/);

    const idRes = await postForm("/admin/users/2/identity", {}, "admin");
    assert.equal(idRes.status, 200);
    assert.match(await idRes.text(), /did:plc:member/);

    const disRes = await postForm(
      "/admin/users/2/toggle-disabled",
      {},
      "admin",
    );
    assert.equal(disRes.status, 200);
    assert.match(await disRes.text(), /disabled/);
    await postForm("/admin/users/2/toggle-disabled", {}, "admin");

    const admRes = await postForm("/admin/users/2/toggle-admin", {}, "admin");
    assert.equal(admRes.status, 200);
    assert.match(await admRes.text(), /admin/);
    await postForm("/admin/users/2/toggle-admin", {}, "admin");

    // Settings section forms
    for (const [path, fields] of [
      [
        "/settings/profile",
        {
          display_name: "Alice Renamed",
          content: "<p>bio</p>",
          content_format: "html",
          layout: "default",
        },
      ],
      ["/settings/css", { custom_css: "body { color: red; }" }],
      ["/settings/html", { custom_html: "<!-- hi -->" }],
      ["/settings/guestbook", { guestbook_css: "", guestbook_html: "" }],
      ["/settings/counter", { counter_css: "", counter_html: "" }],
      ["/settings/player", { player_css: "", player_html: "" }],
      ["/settings/signature", { forum_signature: "[b]alice[/b]" }],
      [
        "/settings/notifications",
        { notifications_enabled: "on", watch_all_threads: "on" },
      ],
    ] as const) {
      const r = await postForm(path, fields, "member");
      assert.equal(r.status, 200, `expected 200 for ${path}`);
    }

    const userRes = await postForm(
      "/settings/username",
      { username: "alice_new" },
      "member",
    );
    assert.equal(userRes.status, 200);
    assert.equal(
      store.resolveMemberByDid("did:plc:member")?.username,
      "alice_new",
    );

    // Pages create, edit GET, delete
    const pageCreate = await postForm(
      "/settings/pages",
      {
        slug: "about",
        title: "About Alice",
        content: "<p>hello</p>",
        content_format: "html",
        layout: "default",
      },
      "member",
      false,
    );
    assert.equal(pageCreate.status, 303);
    const pageEdit = await router.fetch(
      new Request("https://4orm.harrhy.xyz/settings/pages/about/edit", {
        headers: { "X-Test-Actor": "member" },
      }),
    );
    assert.equal(pageEdit.status, 200);
    assert.match(await pageEdit.text(), /About Alice/);

    // Media library, upload, quick-upload, playlist CRUD, delete
    const mediaLib = await router.fetch(
      new Request("https://4orm.harrhy.xyz/settings/media", {
        headers: { "X-Test-Actor": "member" },
      }),
    );
    assert.equal(mediaLib.status, 200);

    const quickFd = new FormData();
    quickFd.set(
      "file",
      new File(["audio-bytes"], "song.mp3", { type: "audio/mpeg" }),
    );
    quickFd.set("picker_textarea_id", "create_content");
    quickFd.set("picker_format", "html");
    const quickRes = await router.fetch(
      new Request("https://4orm.harrhy.xyz/api/media/quick-upload", {
        method: "POST",
        headers: { "X-Test-Actor": "member" },
        body: quickFd,
      }),
    );
    assert.equal(quickRes.status, 200);
    assert.match(await quickRes.text(), /media-picker-create_content/);

    const snap = store.settingsSnapshot("did:plc:member");
    const mediaId = snap.media[0]!.id;
    const addTrack = await postForm(
      "/settings/player/add",
      { media_id: String(mediaId) },
      "member",
    );
    assert.equal(addTrack.status, 200);
    const trackId = store.settingsSnapshot("did:plc:member").tracks[0]!.id;
    assert.equal(
      (
        await postForm(
          `/settings/player/${trackId}/move`,
          { direction: "up" },
          "member",
        )
      ).status,
      200,
    );
    assert.equal(
      (await postForm(`/settings/player/${trackId}/remove`, {}, "member"))
        .status,
      200,
    );
    assert.equal(
      (await postForm(`/settings/media/${mediaId}/delete`, {}, "member"))
        .status,
      200,
    );

    // Invites CRUD
    const invCreate = await postForm(
      "/settings/invites",
      { max_uses: "2" },
      "member",
    );
    assert.equal(invCreate.status, 200);
    const inviteId = store.settingsSnapshot("did:plc:member").invites[0]!.id;
    const invDisable = await postForm(
      `/settings/invites/${inviteId}/disable`,
      {},
      "member",
    );
    assert.equal(invDisable.status, 200);

    // Push & notification stubs
    assert.equal(
      (await postForm("/settings/notifications/test", {}, "member")).status,
      200,
    );
    assert.equal(
      (
        await router.fetch(
          new Request("https://4orm.harrhy.xyz/api/push/devices"),
        )
      ).status,
      200,
    );
    assert.equal(
      (
        await router.fetch(
          new Request("https://4orm.harrhy.xyz/api/push/subscribe", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({}),
          }),
        )
      ).status,
      200,
    );

    // Export
    const exportRes = await router.fetch(
      new Request("https://4orm.harrhy.xyz/u/alice_new/export", {
        headers: { "X-Test-Actor": "member" },
      }),
    );
    assert.equal(exportRes.status, 200);
    assert.match(
      exportRes.headers.get("Content-Disposition") ?? "",
      /attachment;/,
    );
    const exported = (await exportRes.json()) as {
      profile: { username: string };
    };
    assert.equal(exported.profile.username, "alice_new");

    // Forum post & thread edit
    const { threadId, postId } = store.createThread("did:plc:member", {
      title: "Hello Forum",
      content: "Original body",
    });
    const editPostGet = await router.fetch(
      new Request(`https://4orm.harrhy.xyz/forum/posts/${postId}/edit`, {
        headers: { "X-Test-Actor": "member" },
      }),
    );
    assert.equal(editPostGet.status, 200);
    assert.match(await editPostGet.text(), /Original body/);

    const editThreadGet = await router.fetch(
      new Request(`https://4orm.harrhy.xyz/forum/${threadId}/edit`, {
        headers: { "X-Test-Actor": "member" },
      }),
    );
    assert.equal(editThreadGet.status, 200);
    assert.match(await editThreadGet.text(), /Hello Forum/);

    const editThreadPost = await postForm(
      `/forum/${threadId}/edit`,
      { title: "Renamed Forum", custom_css: ".x{}", custom_html: "" },
      "member",
      false,
    );
    assert.equal(editThreadPost.status, 303);
    assert.equal(store.thread(threadId).thread.title, "Renamed Forum");

    // Chat stream & presence
    const streamRes = await router.fetch(
      new Request("https://4orm.harrhy.xyz/chat/stream"),
    );
    assert.equal(streamRes.status, 200);
    assert.match(
      streamRes.headers.get("Content-Type") ?? "",
      /text\/event-stream/,
    );
    assert.match(await streamRes.text(), /event: presence/);

    const presenceRes = await router.fetch(
      new Request("https://4orm.harrhy.xyz/chat/presence", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active: true }),
      }),
    );
    assert.equal(presenceRes.status, 200);

    // CLI help page has no dead /cli/download/ links
    const cliRes = await router.fetch(
      new Request("https://4orm.harrhy.xyz/cli"),
    );
    assert.equal(cliRes.status, 200);
    assert.doesNotMatch(await cliRes.text(), /\/cli\/download\//);

    // Admin delete user also removes their R2 media objects
    storedFiles.set("alice_new/leftover.png", new Uint8Array([1, 2, 3]));
    store.registerMedia("did:plc:member", {
      storage_path: "alice_new/leftover.png",
      mime_type: "image/png",
      size_bytes: 3,
      alt_text: "",
    });
    const delRes = await postForm(
      "/admin/users/2/delete",
      { mode: "reparent" },
      "admin",
    );
    assert.equal(delRes.status, 200);
    assert.equal(store.resolveMemberByDid("did:plc:member"), null);
    assert.equal(storedFiles.has("alice_new/leftover.png"), false);
  });

  it("enforces __Host-harrhy_session auth bounce, multi-cookie logout, CSRF origin guard, non-member 403s, and GET next targets", async () => {
    const secret = "fourm-test-session-secret-123456";
    const db = new DatabaseSync(":memory:");
    const store = await createFourmStore(db, {
      operatorDid: "did:plc:operator",
    });
    store.importSnapshot(
      {
        users: [
          {
            id: 1,
            did: "did:plc:operator",
            username: "harrhy",
            display_name: "Jack",
            content: "",
            content_format: "html",
            avatar_media_id: null,
            custom_css: "",
            custom_html: "",
            layout: "default",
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
            is_admin: 0, // operatorDid still grants admin UI + permissions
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

    const env = { NODE_ENV: "production" } as HubEnv;
    const router = createFourmRouter(store, {
      readSession: (req) => readSessionFromRequest(req, secret),
      getSessionSecret: () => secret,
      getCookieDomain: (url) => getCookieDomain(url, env),
      getAuthOrigin: () => "https://auth.harrhy.xyz",
    });

    // operatorDid normalizes is_admin on resolved viewer
    assert.equal(store.resolveMemberByDid("did:plc:operator")?.is_admin, 1);

    // /login honors safe relative ?next= and blocks protocol-relative //evil
    const loginNext = await router.fetch(
      new Request("https://4orm.harrhy.xyz/login?next=/forum"),
    );
    assert.equal(loginNext.status, 303);
    assert.equal(
      loginNext.headers.get("Location"),
      "https://auth.harrhy.xyz/bounce?next=https%3A%2F%2F4orm.harrhy.xyz%2Fforum",
    );

    const loginEvil = await router.fetch(
      new Request("https://4orm.harrhy.xyz/login?next=//evil.example/pwn"),
    );
    assert.equal(loginEvil.status, 303);
    assert.equal(
      loginEvil.headers.get("Location"),
      "https://auth.harrhy.xyz/bounce?next=https%3A%2F%2F4orm.harrhy.xyz%2F",
    );

    // Unauthenticated POSTs to POST-only routes bounce back to a valid GET page (never a 404 POST path)
    for (const [postPath, expectedNext] of [
      [
        "/admin/cards/randomize-default-colors",
        "https://4orm.harrhy.xyz/admin",
      ],
      ["/settings/profile", "https://4orm.harrhy.xyz/settings"],
      ["/settings/media/upload", "https://4orm.harrhy.xyz/settings/media"],
      ["/chat", "https://4orm.harrhy.xyz/chat"],
      [
        "/u/harrhy/guestbook/1/delete",
        "https://4orm.harrhy.xyz/u/harrhy/guestbook",
      ],
    ] as const) {
      const unauthPost = await router.fetch(
        new Request(`https://4orm.harrhy.xyz${postPath}`, { method: "POST" }),
      );
      assert.equal(unauthPost.status, 303);
      assert.equal(
        unauthPost.headers.get("Location"),
        `https://auth.harrhy.xyz/bounce?next=${encodeURIComponent(expectedNext)}`,
      );
    }

    // Unauthenticated HTMX POST returns 200 + HX-Redirect instead of cross-origin 303 CORS failure
    const htmxUnauth = await router.fetch(
      new Request("https://4orm.harrhy.xyz/settings/profile", {
        method: "POST",
        headers: { "HX-Request": "true" },
      }),
    );
    assert.equal(htmxUnauth.status, 200);
    assert.equal(
      htmxUnauth.headers.get("HX-Redirect"),
      "https://auth.harrhy.xyz/bounce?next=https%3A%2F%2F4orm.harrhy.xyz%2Fsettings",
    );

    // Complete auth bounce -> /_auth/callback sets host-only __Host-harrhy_session
    const bounceToken = await sealAuthBounce(
      {
        did: "did:plc:operator",
        handle: "jack.harrhy.xyz",
        accessJwt: "",
        refreshJwt: "",
        pdsUrl: "https://harrhy.xyz",
        isLocal: true,
      },
      "https://4orm.harrhy.xyz",
      secret,
    );
    const cbRes = await router.fetch(
      new Request(
        `https://4orm.harrhy.xyz/_auth/callback?token=${encodeURIComponent(bounceToken)}&next=/settings`,
      ),
    );
    assert.equal(cbRes.status, 303);
    assert.equal(cbRes.headers.get("Location"), "/settings");
    const setCookie = cbRes.headers.get("Set-Cookie") ?? "";
    assert.match(setCookie, /^__Host-harrhy_session=/);
    assert.doesNotMatch(setCookie, /Domain=/i);
    const cookiePair = setCookie.split(";")[0]!;

    // Same-origin POST passes checkCsrfOrigin and succeeds; sibling *.4orm.harrhy.xyz POST is blocked 403
    const validPost = new Request("https://4orm.harrhy.xyz/settings/css", {
      method: "POST",
      headers: {
        Cookie: cookiePair,
        Origin: "https://4orm.harrhy.xyz",
        "HX-Request": "true",
      },
      body: new URLSearchParams({ custom_css: "body { color: navy; }" }),
    });
    assert.equal(checkCsrfOrigin(validPost), null);
    assert.equal((await router.fetch(validPost)).status, 200);

    const subdomainCsrfPost = new Request(
      "https://4orm.harrhy.xyz/admin/cards/randomize-default-colors",
      {
        method: "POST",
        headers: {
          Cookie: cookiePair,
          Origin: "https://evil.4orm.harrhy.xyz",
          "Sec-Fetch-Site": "same-site",
        },
      },
    );
    assert.equal(checkCsrfOrigin(subdomainCsrfPost)?.status, 403);

    // Authenticated ATProto user who is NOT a 4orm member gets 403 (not 401 or infinite redirect loop)
    const strangerToken = await sealAuthBounce(
      {
        did: "did:plc:notamember",
        handle: "stranger.bsky.social",
        accessJwt: "",
        refreshJwt: "",
        pdsUrl: "https://bsky.social",
        isLocal: false,
      },
      "https://4orm.harrhy.xyz",
      secret,
    );
    const strangerCb = await router.fetch(
      new Request(
        `https://4orm.harrhy.xyz/_auth/callback?token=${encodeURIComponent(strangerToken)}&next=/settings`,
      ),
    );
    const strangerCookie = (strangerCb.headers.get("Set-Cookie") ?? "").split(
      ";",
    )[0]!;
    for (const protectedPath of [
      "/settings",
      "/settings/media",
      "/forum/new",
      "/admin",
    ]) {
      const res = await router.fetch(
        new Request(`https://4orm.harrhy.xyz${protectedPath}`, {
          headers: { Cookie: strangerCookie },
        }),
      );
      assert.equal(res.status, 403, `expected 403 on ${protectedPath}`);
    }

    // POST /logout clears __Host-harrhy_session, host-only harrhy_session, and Domain=harrhy.xyz harrhy_session
    const logoutRes = await router.fetch(
      new Request("https://4orm.harrhy.xyz/logout", {
        method: "POST",
        headers: { Cookie: cookiePair, Origin: "https://4orm.harrhy.xyz" },
      }),
    );
    assert.equal(logoutRes.status, 303);
    assert.equal(logoutRes.headers.get("Location"), "/");
    const cleared = logoutRes.headers.getSetCookie();
    assert.equal(cleared.length, 1);
    assert.ok(
      cleared.some(
        (c) =>
          c.startsWith("__Host-harrhy_session=;") && !c.includes("Domain="),
      ),
    );
  });

  it("hardens HTMX swaps, upload types/quota, legacy slugs, case-insensitive lookups, and Orb RPC 4xx errors", async () => {
    const db = new DatabaseSync(":memory:");
    const store = await createFourmStore(db, {
      operatorDid: "did:plc:admin",
    });
    store.importSnapshot(
      {
        users: [
          {
            id: 1,
            did: "did:plc:admin",
            username: "Carlosknowsnot",
            display_name: "Carlos",
            content: "",
            content_format: "html",
            avatar_media_id: null,
            custom_css: "body{}</style><script>1</script>",
            custom_html: "",
            layout: "default",
            guestbook_css: ".gb{}</style><script>1</script>",
            guestbook_html: "",
            counter_css: ".c{}</style><script>1</script>",
            counter_html: "",
            in_webring: 1,
            status_emoji: "🔥",
            status_text: "up",
            status_updated_at: null,
            status_css: ".s{}</style><script>1</script>",
            status_html: "",
            player_css: ".p{}</style><script>1</script>",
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
          {
            id: 2,
            did: "did:plc:lee",
            username: "lee_shai",
            display_name: "Lee",
            content: "",
            content_format: "html",
            avatar_media_id: null,
            custom_css: "",
            custom_html: "",
            layout: "default",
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
            is_admin: 0,
            has_accepted_trust: 1,
            notifications_enabled: 0,
            watch_all_threads: 0,
            is_disabled: 0,
            invited_by_user_id: 1,
            invite_id: null,
            created_at: "2026-01-02 00:00:00",
            updated_at: "2026-01-02 00:00:00",
          },
          {
            id: 3,
            did: "did:plc:disabled",
            username: "oldtimer",
            display_name: "Old Timer",
            content: "",
            content_format: "html",
            avatar_media_id: null,
            custom_css: "",
            custom_html: "",
            layout: "default",
            guestbook_css: "",
            guestbook_html: "",
            counter_css: "",
            counter_html: "",
            in_webring: 0,
            status_emoji: "",
            status_text: "",
            status_updated_at: null,
            status_css: "",
            status_html: "",
            player_css: "",
            player_html: "",
            forum_signature: "",
            is_admin: 0,
            has_accepted_trust: 1,
            notifications_enabled: 0,
            watch_all_threads: 0,
            is_disabled: 0,
            invited_by_user_id: 1,
            invite_id: null,
            created_at: "2026-01-03 00:00:00",
            updated_at: "2026-01-03 00:00:00",
          },
        ],
        pages: [
          {
            id: 1,
            user_id: 1,
            slug: "Mr. GM8 strikes again!",
            title: "Landing Gear",
            content: "<p>v1</p>",
            content_format: "html",
            layout: "simple",
            is_public: 1,
            created_at: "2026-01-01 00:00:00",
            updated_at: "2026-01-01 00:00:00",
          },
          {
            id: 2,
            user_id: 1,
            slug: "🜍",
            title: "Sulfur",
            content: "<p>alch</p>",
            content_format: "html",
            layout: "raw",
            is_public: 1,
            created_at: "2026-01-01 00:00:00",
            updated_at: "2026-01-01 00:00:00",
          },
        ],
        media: [
          {
            id: 1,
            user_id: 1,
            storage_path: unsafeStorageDbValue<"fourm-media">("gump/MingLi.woff"),
            mime_type: "application/font-woff",
            width: null,
            height: null,
            size_bytes: 4,
            alt_text: "",
            created_at: "2026-01-01 00:00:00",
          },
          {
            id: 2,
            user_id: 1,
            storage_path: unsafeStorageDbValue<"fourm-media">("harrhy/legacy.svg"),
            mime_type: "image/svg+xml",
            width: null,
            height: null,
            size_bytes: 11,
            alt_text: "",
            created_at: "2026-01-01 00:00:00",
          },
        ],
      },
      true,
    );

    const files = new Map<string, { bytes: Uint8Array; type?: string }>([
      ["gump/MingLi.woff", { bytes: new Uint8Array([1, 2, 3, 4]) }],
      [
        "harrhy/legacy.svg",
        {
          bytes: new TextEncoder().encode("<svg></svg>"),
          type: "image/svg+xml",
        },
      ],
    ]);
    const bucket = {
      async put(
        key: string,
        val: ArrayBuffer,
        opts?: { httpMetadata?: { contentType?: string } },
      ) {
        files.set(key, {
          bytes: new Uint8Array(val),
          type: opts?.httpMetadata?.contentType,
        });
      },
      async get(key: string) {
        const found = files.get(key);
        if (!found) return null;
        return {
          body: found.bytes,
          writeHttpMetadata(h: Headers) {
            if (found.type) h.set("Content-Type", found.type);
          },
        };
      },
      async delete(key: string) {
        files.delete(key);
      },
    } as unknown as HubEnv["FOURM_BUCKET"];

    const router = createFourmRouter(store, {
      readSession: async (req) => {
        const who = req.headers.get("X-Actor");
        if (who === "carlos") {
          return { did: "did:plc:admin", handle: "carlos.harrhy.xyz" } as never;
        }
        if (who === "lee") {
          return { did: "did:plc:lee", handle: "lee.harrhy.xyz" } as never;
        }
        return null;
      },
      bucket,
    });

    // 1. Subdomain collision & empty-label username prevention
    assert.throws(
      () => store.updateUsername("did:plc:admin", "lee-shai"),
      /Username already taken/,
    );
    assert.throws(
      () => store.updateUsername("did:plc:admin", "___"),
      /at least one letter or number/,
    );
    const htmxTaken = await router.fetch(
      new Request("https://4orm.harrhy.xyz/settings/username", {
        method: "POST",
        headers: { "X-Actor": "carlos", "HX-Request": "true" },
        body: new URLSearchParams({ username: "lee-shai" }),
      }),
    );
    assert.equal(htmxTaken.status, 200);
    assert.match(
      await htmxTaken.text(),
      /<span class="error">Username already taken<\/span>/,
    );

    // 2. Editing legacy space/punctuation/Unicode slugs updates in place without duplicating
    await router.fetch(
      new Request("https://4orm.harrhy.xyz/settings/pages", {
        method: "POST",
        headers: { "X-Actor": "carlos" },
        body: new URLSearchParams({
          slug: "Mr. GM8 strikes again!",
          title: "Landing Gear Updated",
          content: "<p>v2</p>",
          content_format: "html",
          layout: "simple",
          is_public: "1",
        }),
      }),
    );
    await router.fetch(
      new Request("https://4orm.harrhy.xyz/settings/pages", {
        method: "POST",
        headers: { "X-Actor": "carlos" },
        body: new URLSearchParams({
          slug: "🜍",
          title: "Sulfur Updated",
          content: "<p>alch v2</p>",
          content_format: "html",
          layout: "raw",
          is_public: "1",
        }),
      }),
    );
    const pagesAfterSave = store.settingsSnapshot("did:plc:admin").pages;
    assert.equal(pagesAfterSave.length, 2);
    assert.equal(
      store.publicPage("carlosknowsnot", "Mr. GM8 strikes again!", null).page
        .content,
      "<p>v2</p>",
    );
    assert.equal(
      store.publicPage("carlosknowsnot", "🜍", null).page.content,
      "<p>alch v2</p>",
    );

    // 3. RSS feed percent-encodes spaces & Unicode in <link> URLs
    const feedRes = await router.fetch(
      new Request("https://4orm.harrhy.xyz/feed.xml"),
    );
    const feedXml = await feedRes.text();
    assert.match(
      feedXml,
      /<link>https:\/\/4orm\.harrhy\.xyz\/u\/Carlosknowsnot\/page\/Mr\.%20GM8%20strikes%20again!<\/link>/,
    );
    assert.doesNotMatch(feedXml, /<link>[^<]* [^<]*<\/link>/);

    // 4. Case-insensitive /u/carlosknowsnot/guestbook + HTMX sign & delete return clean fragments (no doctype / full-page nesting)
    const gbGet = await router.fetch(
      new Request("https://4orm.harrhy.xyz/u/carlosknowsnot/guestbook"),
    );
    assert.equal(gbGet.status, 200);
    const gbHtml = await gbGet.text();
    assert.ok(!gbHtml.includes("</style><script>"));

    const gbSign = await router.fetch(
      new Request("https://4orm.harrhy.xyz/u/carlosknowsnot/guestbook", {
        method: "POST",
        headers: { "X-Actor": "lee", "HX-Request": "true" },
        body: new URLSearchParams({ message: "hello carlos!" }),
      }),
    );
    assert.equal(gbSign.status, 200);
    const gbSignHtml = await gbSign.text();
    assert.ok(!gbSignHtml.toLowerCase().startsWith("<!doctype"));
    assert.match(gbSignHtml, /hello carlos!/);

    const entryId = store.guestbook("carlosknowsnot").entries[0]!.id;
    const gbDel = await router.fetch(
      new Request(
        `https://4orm.harrhy.xyz/u/carlosknowsnot/guestbook/${entryId}/delete`,
        {
          method: "POST",
          headers: { "X-Actor": "carlos", "HX-Request": "true" },
        },
      ),
    );
    assert.equal(gbDel.status, 200);
    const gbDelHtml = await gbDel.text();
    assert.ok(!gbDelHtml.includes("<html"));
    assert.match(gbDelHtml, /no entries yet/);

    // 5. /guestbooks alias & /u/:username/webring/random work
    assert.equal(
      (await router.fetch(new Request("https://4orm.harrhy.xyz/guestbooks")))
        .status,
      200,
    );
    const wrRand = await router.fetch(
      new Request("https://4orm.harrhy.xyz/u/carlosknowsnot/webring/random"),
    );
    assert.equal(wrRand.status, 303);
    assert.match(
      wrRand.headers.get("Location") ?? "",
      /^https:\/\/[a-z0-9-]+\.4orm\.harrhy\.xyz\/$/,
    );

    // 6. HTMX chat post returns .chat-msg fragment immediately
    const chatPost = await router.fetch(
      new Request("https://4orm.harrhy.xyz/chat", {
        method: "POST",
        headers: { "X-Actor": "lee", "HX-Request": "true" },
        body: new URLSearchParams({ message: "live htmx chat!" }),
      }),
    );
    assert.equal(chatPost.status, 200);
    assert.match(await chatPost.text(), /class="chat-msg"/);

    // 7. Forum HTMX actions use HX-Redirect / empty delete fragment, update reply_count, & quote disabled authors safely
    const { threadId } = store.createThread("did:plc:disabled", {
      title: "Legacy Thread",
      content: "op from soon-disabled user",
    });
    const opPostId = store.thread(threadId).posts[0]!.id;
    store.adminToggleDisabled("did:plc:admin", 3);

    const quoteReply = await router.fetch(
      new Request(`https://4orm.harrhy.xyz/forum/${threadId}/reply`, {
        method: "POST",
        headers: { "X-Actor": "lee", "HX-Request": "true" },
        body: new URLSearchParams({
          content: "quoting disabled author",
          content_format: "bbcode",
          quoted_post_id: String(opPostId),
        }),
      }),
    );
    assert.equal(quoteReply.status, 200);
    assert.equal(
      quoteReply.headers.get("HX-Redirect"),
      `https://4orm.harrhy.xyz/forum/${threadId}`,
    );
    assert.equal(store.thread(threadId).thread.reply_count, 1);

    const replyPostId = store.thread(threadId).posts[1]!.id;
    const delPost = await router.fetch(
      new Request(`https://4orm.harrhy.xyz/forum/posts/${replyPostId}/delete`, {
        method: "POST",
        headers: { "X-Actor": "lee", "HX-Request": "true" },
      }),
    );
    assert.equal(delPost.status, 200);
    assert.equal(await delPost.text(), "");
    assert.equal(store.thread(threadId).thread.reply_count, 0);

    // Non-numeric IDs & nonexistent watch targets return 404 instead of 500
    assert.equal(
      (
        await router.fetch(
          new Request("https://4orm.harrhy.xyz/forum/not-a-number/reply", {
            method: "POST",
            headers: { "X-Actor": "lee" },
            body: new URLSearchParams({ content: "hi" }),
          }),
        )
      ).status,
      404,
    );
    assert.equal(
      (
        await router.fetch(
          new Request("https://4orm.harrhy.xyz/forum/999999/watch", {
            method: "POST",
            headers: { "X-Actor": "lee" },
          }),
        )
      ).status,
      404,
    );

    // 8. Upload active-content rejection + /uploads/* sandbox headers & case-insensitive lookup
    for (const [badName, badMime] of [
      ["pwn.html", "text/html"],
      ["xss.svg", "image/svg+xml"],
      ["evil.js", "text/javascript"],
      ["disguised.png", "text/html"],
      ["smuggled.svg!!!", "image/png"],
      [`${"a".repeat(115)}.html.png`, "image/png"],
      ["comma.png", "image/png, text/html"],
      ["legacy.swf", "application/octet-stream"],
      ["mail.eml", "text/plain"],
      ["doc.xht", "application/octet-stream"],
    ] as const) {
      const fd = new FormData();
      fd.set(
        "file",
        new File(["<script>1</script>"], badName, { type: badMime }),
      );
      const upRes = await router.fetch(
        new Request("https://4orm.harrhy.xyz/settings/media/upload", {
          method: "POST",
          headers: { "X-Actor": "lee" },
          body: fd,
        }),
      );
      assert.equal(
        upRes.status,
        415,
        `expected 415 for ${badName} (${badMime})`,
      );
    }

    const fontRes = await router.fetch(
      new Request("https://4orm.harrhy.xyz/uploads/Gump/MingLi.woff"),
    );
    assert.equal(fontRes.status, 200);
    assert.equal(fontRes.headers.get("Content-Type"), "application/font-woff");
    assert.equal(fontRes.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(
      fontRes.headers.get("Content-Security-Policy"),
      "default-src 'none'; sandbox",
    );
    assert.equal(fontRes.headers.get("Content-Disposition"), null);

    const svgRes = await router.fetch(
      new Request("https://4orm.harrhy.xyz/uploads/harrhy/legacy.svg"),
    );
    assert.equal(svgRes.status, 200);
    assert.equal(svgRes.headers.get("Content-Disposition"), "attachment");

    // Literal '%' in uploaded filename works identically on main and subdomain without double-decoding
    await bucket!.put("harrhy/100%.png", new Uint8Array([137, 80, 78, 71]), {
      httpMetadata: { contentType: "image/png" },
    });
    assert.equal(files.has("harrhy/100%.png"), true);
    assert.equal(
      (
        await router.fetch(
          new Request("https://4orm.harrhy.xyz/uploads/harrhy/100%25.png"),
        )
      ).status,
      200,
    );
    assert.equal(
      (
        await router.fetch(
          new Request(
            "https://carlosknowsnot.4orm.harrhy.xyz/uploads/harrhy/100%25.png",
          ),
        )
      ).status,
      200,
    );

    // Bad percent-encoding rejected with 400
    const badSubUpload = await router.fetch(
      new Request("https://carlosknowsnot.4orm.harrhy.xyz/uploads/%E0%A4%A"),
    );
    assert.equal(badSubUpload.status, 400);

    // 500 MB per-user storage quota enforced atomically in FourmStore.registerMedia + Content-Length pre-check + R2 rollback
    store.registerMedia("did:plc:lee", {
      storage_path: "lee/existing-huge.bin",
      mime_type: "application/octet-stream",
      size_bytes: 500 * 1024 * 1024 - 40,
      alt_text: "",
    });

    // Direct store.registerMedia rejects negative size_bytes (400) and over-quota writes (413)
    assert.throws(
      () =>
        store.registerMedia("did:plc:lee", {
          storage_path: "lee/neg.bin",
          mime_type: "application/octet-stream",
          size_bytes: -10,
        }),
      (err: unknown) =>
        typeof err === "object" &&
        err !== null &&
        (err as { status?: number }).status === 400,
    );
    assert.throws(
      () =>
        store.registerMedia("did:plc:lee", {
          storage_path: "lee/too-big.bin",
          mime_type: "application/octet-stream",
          size_bytes: 64,
        }),
      (err: unknown) =>
        typeof err === "object" &&
        err !== null &&
        (err as { status?: number }).status === 413,
    );

    // Content-Length pre-check rejects oversized uploads BEFORE request.formData() runs
    for (const endpoint of [
      "https://4orm.harrhy.xyz/settings/media/upload",
      "https://4orm.harrhy.xyz/api/media/quick-upload",
    ]) {
      const precheckReq = new Request(endpoint, {
        method: "POST",
        headers: {
          "X-Actor": "lee",
          "Content-Type": "multipart/form-data; boundary=---fake",
          "Content-Length": String(110 * 1024 * 1024),
        },
        body: "unparsed",
      });
      let parsedForm = false;
      precheckReq.formData = async () => {
        parsedForm = true;
        return new FormData();
      };
      const precheckRes = await router.fetch(precheckReq);
      assert.equal(precheckRes.status, 413);
      assert.equal(parsedForm, false);
    }

    const overQuotaFd = new FormData();
    overQuotaFd.set(
      "file",
      new File([new Uint8Array(64)], "overflow.png", { type: "image/png" }),
    );
    const overQuotaRes = await router.fetch(
      new Request("https://4orm.harrhy.xyz/settings/media/upload", {
        method: "POST",
        headers: { "X-Actor": "lee" },
        body: overQuotaFd,
      }),
    );
    assert.equal(overQuotaRes.status, 413);

    // Concurrent uploads racing past userStorageStats pre-check: only one succeeds, the second rolls back from R2
    const filesBeforeRace = files.size;
    const raceFdA = new FormData();
    raceFdA.set(
      "file",
      new File([new Uint8Array(25)], "race.png", { type: "image/png" }),
    );
    const raceFdB = new FormData();
    raceFdB.set(
      "file",
      new File([new Uint8Array(25)], "race.png", { type: "image/png" }),
    );
    const [raceA, raceB] = await Promise.all([
      router.fetch(
        new Request("https://4orm.harrhy.xyz/settings/media/upload", {
          method: "POST",
          headers: { "X-Actor": "lee" },
          body: raceFdA,
        }),
      ),
      router.fetch(
        new Request("https://4orm.harrhy.xyz/settings/media/upload", {
          method: "POST",
          headers: { "X-Actor": "lee" },
          body: raceFdB,
        }),
      ),
    ]);
    const raceStatuses = [raceA.status, raceB.status].toSorted((a, b) => a - b);
    assert.deepEqual(raceStatuses, [303, 413]);
    assert.equal(files.size, filesBeforeRace + 1);
    assert.ok(
      store.userStorageStats(2).total_bytes <= 500 * 1024 * 1024,
      "total stored bytes must never exceed 500 MB",
    );

    // 9. Orb RPC maps 404 FourmError to OrbValidationError (4xx) instead of unhandled 500
    await assert.rejects(
      () => store.invokeOrb("thread", { id: 999999 }, null),
      (err: unknown) => err instanceof OrbValidationError,
    );
  });

  it("media picker snippets round-trip cleanly through BBCode, Markdown, and HTML postContent", () => {
    const bbVideo = formatMediaSnippet(
      "bbcode",
      "video",
      "/uploads/harrhy/7false.mp4",
      "",
      "7false.mp4",
    );
    assert.equal(bbVideo, "[video]/uploads/harrhy/7false.mp4[/video]");
    const renderedBbVideo = postContent(bbVideo, "bbcode");
    assert.match(
      renderedBbVideo,
      /<video controls src="\/uploads\/harrhy\/7false\.mp4"><\/video>/,
    );
    assert.ok(!renderedBbVideo.includes("&lt;video"));

    const bbAudio = formatMediaSnippet(
      "bbcode",
      "audio",
      "/uploads/harrhy/track.mp3",
      "",
      "track.mp3",
    );
    assert.equal(bbAudio, "[audio]/uploads/harrhy/track.mp3[/audio]");
    assert.match(
      postContent(bbAudio, "bbcode"),
      /<audio controls src="\/uploads\/harrhy\/track\.mp3"><\/audio>/,
    );

    const bbImg = formatMediaSnippet(
      "bbcode",
      "img",
      "/uploads/harrhy/pic.png",
      "pic",
      "pic.png",
    );
    assert.equal(bbImg, "[img]/uploads/harrhy/pic.png[/img]");
    assert.match(
      postContent(bbImg, "bbcode"),
      /<img src="\/uploads\/harrhy\/pic\.png" alt="">/,
    );

    const mdImg = formatMediaSnippet(
      "markdown",
      "img",
      "/uploads/harrhy/pic.png",
      "my pic",
      "pic.png",
    );
    assert.equal(mdImg, "![my pic](/uploads/harrhy/pic.png)");
    assert.match(
      postContent(mdImg, "markdown"),
      /<img alt="my pic" src="\/uploads\/harrhy\/pic\.png">/,
    );

    const htmlVideo = formatMediaSnippet(
      "html",
      "video",
      "/uploads/harrhy/7false.mp4",
      "",
      "7false.mp4",
    );
    assert.equal(
      htmlVideo,
      '<video controls src="/uploads/harrhy/7false.mp4"></video>',
    );
    assert.match(
      postContent(htmlVideo, "html"),
      /<video controls src="\/uploads\/harrhy\/7false\.mp4"><\/video>/,
    );
  });
});
