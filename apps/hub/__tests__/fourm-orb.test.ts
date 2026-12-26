import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import type { HubEnv } from "../src/env.ts";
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

    // Admin delete user
    const delRes = await postForm(
      "/admin/users/2/delete",
      { mode: "reparent" },
      "admin",
    );
    assert.equal(delRes.status, 200);
    assert.equal(store.resolveMemberByDid("did:plc:member"), null);
  });
});
