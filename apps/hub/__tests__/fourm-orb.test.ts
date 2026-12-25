import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createFourmStore } from "../src/orbs/fourm/store/index.ts";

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
});
