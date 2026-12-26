import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  buildFourmMainOrigin,
  buildFourmUserOrigin,
  extractFourmUserSubdomain,
  toFourmSubdomain,
} from "../src/fourm/subdomain.ts";
import { createFourmStore } from "../src/orbs/fourm/store/index.ts";
import { createFourmRouter } from "../src/routers/fourm/index.ts";
import type { HubEnv } from "../src/env.ts";

function makeUser(
  id: number,
  username: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    id,
    did: `did:plc:user${id}`,
    username,
    display_name: username,
    content: `<p>hello from ${username}</p>`,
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
    status_emoji: "✨",
    status_text: "online",
    status_updated_at: null,
    status_css: "",
    status_html: "",
    player_css: "",
    player_html: "",
    forum_signature: "",
    is_admin: 0,
    has_accepted_trust: 1,
    notifications_enabled: 1,
    watch_all_threads: 0,
    is_disabled: 0,
    invited_by_user_id: null,
    invite_id: null,
    created_at: "2026-01-01 00:00:00",
    updated_at: "2026-01-01 00:00:00",
    ...overrides,
  };
}

function makeFakeBucket(
  files: Record<string, { body: string; contentType?: string }>,
): HubEnv["FOURM_BUCKET"] {
  return {
    async get(key: string) {
      const entry = files[key];
      if (!entry) return null;
      return {
        body: entry.body,
        writeHttpMetadata(headers: Headers) {
          if (entry.contentType) {
            headers.set("Content-Type", entry.contentType);
          }
        },
      };
    },
  } as unknown as HubEnv["FOURM_BUCKET"];
}

async function createTestStore() {
  const db = new DatabaseSync(":memory:");
  const store = await createFourmStore(db, { operatorDid: "did:plc:user1" });
  store.importSnapshot(
    {
      users: [
        makeUser(1, "harrhy", { display_name: "Jack", is_admin: 1 }),
        makeUser(2, "lee_shai", { display_name: "Lee Shai" }),
        makeUser(3, "the denny", { display_name: "The Denny" }),
        makeUser(4, "Darnel", { display_name: "Darnel" }),
        makeUser(5, "Carlosknowsnot", { display_name: "Carlos" }),
        makeUser(6, "ghost", { is_disabled: 1 }),
      ],
      pages: [
        {
          id: 1,
          user_id: 1,
          slug: "about",
          title: "About Jack",
          content: "<p>published page</p>",
          content_format: "html",
          layout: "default",
          is_public: 1,
          created_at: "2026-01-01 00:00:00",
          updated_at: "2026-01-01 00:00:00",
        },
        {
          id: 2,
          user_id: 1,
          slug: "secret-draft",
          title: "Draft Page",
          content: "<p>unpublished draft</p>",
          content_format: "html",
          layout: "default",
          is_public: 0,
          created_at: "2026-01-01 00:00:00",
          updated_at: "2026-01-01 00:00:00",
        },
        {
          id: 3,
          user_id: 2,
          slug: "notes",
          title: "Lee Notes",
          content: "<p>lee notes</p>",
          content_format: "html",
          layout: "default",
          is_public: 1,
          created_at: "2026-01-01 00:00:00",
          updated_at: "2026-01-01 00:00:00",
        },
        {
          id: 4,
          user_id: 5,
          slug: "docs/test slug",
          title: "Nested Space Slug",
          content: "<p>carlos nested page</p>",
          content_format: "html",
          layout: "simple",
          is_public: 1,
          created_at: "2026-01-01 00:00:00",
          updated_at: "2026-01-01 00:00:00",
        },
      ],
    },
    true,
  );
  return store;
}

describe("4orm subdomain helpers", () => {
  it("normalizes usernames to DNS labels", () => {
    assert.equal(toFourmSubdomain("harrhy"), "harrhy");
    assert.equal(toFourmSubdomain("lee_shai"), "lee-shai");
    assert.equal(toFourmSubdomain("the denny"), "the-denny");
    assert.equal(toFourmSubdomain("Darnel"), "darnel");
    assert.equal(toFourmSubdomain("Carlosknowsnot"), "carlosknowsnot");
    assert.equal(toFourmSubdomain("  __foo--bar__ "), "foo-bar");
  });

  it("extracts user subdomains from prod and local hostnames", () => {
    assert.equal(extractFourmUserSubdomain("harrhy.4orm.harrhy.xyz"), "harrhy");
    assert.equal(
      extractFourmUserSubdomain("LEE-SHAI.4orm.harrhy.xyz"),
      "lee-shai",
    );
    assert.equal(
      extractFourmUserSubdomain("the-denny.4orm.harrhy.localhost"),
      "the-denny",
    );
    assert.equal(
      extractFourmUserSubdomain("carlosknowsnot.4orm.localhost"),
      "carlosknowsnot",
    );
    assert.equal(extractFourmUserSubdomain("4orm.harrhy.xyz"), null);
    assert.equal(extractFourmUserSubdomain("a.b.4orm.harrhy.xyz"), null);
    assert.equal(extractFourmUserSubdomain("-bad.4orm.harrhy.xyz"), null);
    assert.equal(extractFourmUserSubdomain("harrhy.xyz"), null);
  });

  it("builds main and user origins for prod and local dev", () => {
    const prodUrl = new URL("https://harrhy.4orm.harrhy.xyz/page/about");
    assert.equal(buildFourmMainOrigin(prodUrl), "https://4orm.harrhy.xyz");
    assert.equal(
      buildFourmUserOrigin(prodUrl, "lee_shai"),
      "https://lee-shai.4orm.harrhy.xyz",
    );

    const localUrl = new URL("http://4orm.localhost:8787/u/the%20denny");
    assert.equal(buildFourmMainOrigin(localUrl), "http://4orm.localhost:8787");
    assert.equal(
      buildFourmUserOrigin(localUrl, "the denny"),
      "http://the-denny.4orm.localhost:8787",
    );
  });
});

describe("FourmStore.resolveUsernameBySubdomain", () => {
  it("resolves exact case-insensitive and sanitized usernames", async () => {
    const store = await createTestStore();
    assert.equal(store.resolveUsernameBySubdomain("harrhy"), "harrhy");
    assert.equal(store.resolveUsernameBySubdomain("lee-shai"), "lee_shai");
    assert.equal(store.resolveUsernameBySubdomain("the-denny"), "the denny");
    assert.equal(store.resolveUsernameBySubdomain("darnel"), "Darnel");
    assert.equal(
      store.resolveUsernameBySubdomain("carlosknowsnot"),
      "Carlosknowsnot",
    );
    assert.equal(store.resolveUsernameBySubdomain("ghost"), null);
    assert.equal(store.resolveUsernameBySubdomain("nobody"), null);
  });
});

describe("4orm subdomain router isolation & compatibility", () => {
  it("serves profile, pages, widgets, uploads, feeds, and redirects without reading session cookies", async () => {
    const store = await createTestStore();
    let readSessionCalls = 0;
    const router = createFourmRouter(store, {
      readSession: async () => {
        readSessionCalls++;
        return {
          did: "did:plc:user1",
          handle: "harrhy.harrhy.xyz",
        } as never;
      },
      bucket: makeFakeBucket({
        "harrhy/hello.txt": { body: "hi there", contentType: "text/plain" },
      }),
    });

    // GET / serves user profile with mainOrigin nav links and viewer=null
    const profileRes = await router.fetch(
      new Request("https://harrhy.4orm.harrhy.xyz/", {
        headers: { Cookie: "orbit_session=fake" },
      }),
    );
    assert.equal(profileRes.status, 200);
    const profileHtml = await profileRes.text();
    assert.match(profileHtml, /hello from harrhy/);
    assert.match(profileHtml, /href="https:\/\/4orm\.harrhy\.xyz\/forum"/);
    assert.match(profileHtml, /href="\/page\/about"/);
    assert.match(profileHtml, /data-logged-in="false"/);
    assert.equal(profileRes.headers.get("Set-Cookie"), null);

    // GET /page/:slug and /p/:slug serve published page
    const pageRes = await router.fetch(
      new Request("https://harrhy.4orm.harrhy.xyz/page/about"),
    );
    assert.equal(pageRes.status, 200);
    assert.match(await pageRes.text(), /published page/);

    const shortPageRes = await router.fetch(
      new Request("https://harrhy.4orm.harrhy.xyz/p/about"),
    );
    assert.equal(shortPageRes.status, 200);
    assert.match(await shortPageRes.text(), /published page/);

    // Unpublished draft returns 404 on subdomain even with cookie header
    const draftRes = await router.fetch(
      new Request("https://harrhy.4orm.harrhy.xyz/page/secret-draft", {
        headers: { Cookie: "orbit_session=fake" },
      }),
    );
    assert.equal(draftRes.status, 404);

    // Sanitized username subdomain (lee_shai -> lee-shai)
    const leeRes = await router.fetch(
      new Request("https://lee-shai.4orm.harrhy.xyz/page/notes"),
    );
    assert.equal(leeRes.status, 200);
    assert.match(await leeRes.text(), /lee notes/);

    // /u/:target redirects to / if same user, or other user's subdomain
    const sameUserRes = await router.fetch(
      new Request("https://harrhy.4orm.harrhy.xyz/u/harrhy"),
    );
    assert.equal(sameUserRes.status, 302);
    assert.equal(
      sameUserRes.headers.get("Location"),
      "https://harrhy.4orm.harrhy.xyz/",
    );

    const otherUserRes = await router.fetch(
      new Request("https://harrhy.4orm.harrhy.xyz/u/lee_shai"),
    );
    assert.equal(otherUserRes.status, 302);
    assert.equal(
      otherUserRes.headers.get("Location"),
      "https://lee-shai.4orm.harrhy.xyz/",
    );

    // /u/:target/counter serves widget directly
    const counterRes = await router.fetch(
      new Request("https://harrhy.4orm.harrhy.xyz/u/harrhy/counter"),
    );
    assert.equal(counterRes.status, 200);
    assert.match(counterRes.headers.get("Content-Type") ?? "", /text\/html/);

    // /u/:target/guestbook redirects 302 to main 4orm origin
    const gbRes = await router.fetch(
      new Request("https://harrhy.4orm.harrhy.xyz/u/harrhy/guestbook"),
    );
    assert.equal(gbRes.status, 302);
    assert.equal(
      gbRes.headers.get("Location"),
      "https://4orm.harrhy.xyz/u/harrhy/guestbook",
    );

    // /uploads/* serves R2 uploads directly
    const uploadRes = await router.fetch(
      new Request("https://harrhy.4orm.harrhy.xyz/uploads/harrhy/hello.txt"),
    );
    assert.equal(uploadRes.status, 200);
    assert.equal(await uploadRes.text(), "hi there");

    // /forum redirects 302 to main 4orm origin preserving query
    const forumRes = await router.fetch(
      new Request("https://harrhy.4orm.harrhy.xyz/forum?page=2"),
    );
    assert.equal(forumRes.status, 302);
    assert.equal(
      forumRes.headers.get("Location"),
      "https://4orm.harrhy.xyz/forum?page=2",
    );

    // Session cookie reader was NEVER invoked on any subdomain request
    assert.equal(readSessionCalls, 0);
  });

  it("rejects non-GET/HEAD methods and sensitive paths on subdomains", async () => {
    const store = await createTestStore();
    let readSessionCalls = 0;
    const router = createFourmRouter(store, {
      readSession: async () => {
        readSessionCalls++;
        return null;
      },
    });

    const postRes = await router.fetch(
      new Request("https://harrhy.4orm.harrhy.xyz/", { method: "POST" }),
    );
    assert.equal(postRes.status, 405);

    const adminRes = await router.fetch(
      new Request("https://harrhy.4orm.harrhy.xyz/admin"),
    );
    assert.equal(adminRes.status, 404);

    const adminSubRes = await router.fetch(
      new Request("https://harrhy.4orm.harrhy.xyz/admin/banner"),
    );
    assert.equal(adminSubRes.status, 404);

    const authCbRes = await router.fetch(
      new Request("https://harrhy.4orm.harrhy.xyz/_auth/callback?token=abc"),
    );
    assert.equal(authCbRes.status, 404);

    const apiRes = await router.fetch(
      new Request("https://harrhy.4orm.harrhy.xyz/api/admin/import"),
    );
    assert.equal(apiRes.status, 404);

    const unknownSubRes = await router.fetch(
      new Request("https://unknown-user.4orm.harrhy.xyz/"),
    );
    assert.equal(unknownSubRes.status, 404);

    assert.equal(readSessionCalls, 0);
  });

  it("redirects /u/:user and published pages from main 4orm.harrhy.xyz to user subdomains, while rendering drafts on main", async () => {
    const store = await createTestStore();
    const router = createFourmRouter(store, {
      readSession: async (req) =>
        req.headers.get("Cookie")
          ? ({ did: "did:plc:user1", handle: "harrhy.harrhy.xyz" } as never)
          : null,
    });

    // Main /u/:user -> 302 to subdomain
    const profileRedir = await router.fetch(
      new Request("https://4orm.harrhy.xyz/u/lee_shai"),
    );
    assert.equal(profileRedir.status, 302);
    assert.equal(
      profileRedir.headers.get("Location"),
      "https://lee-shai.4orm.harrhy.xyz/",
    );

    // Main published /u/:user/page/:slug -> 302 to subdomain
    const pageRedir = await router.fetch(
      new Request("https://4orm.harrhy.xyz/u/harrhy/page/about"),
    );
    assert.equal(pageRedir.status, 302);
    assert.equal(
      pageRedir.headers.get("Location"),
      "https://harrhy.4orm.harrhy.xyz/page/about",
    );

    // Main published /u/:user/p/:slug -> 302 to subdomain
    const shortPageRedir = await router.fetch(
      new Request("https://4orm.harrhy.xyz/u/harrhy/p/about"),
    );
    assert.equal(shortPageRedir.status, 302);
    assert.equal(
      shortPageRedir.headers.get("Location"),
      "https://harrhy.4orm.harrhy.xyz/page/about",
    );

    // Draft preview on main origin is isolated with Content-Security-Policy: sandbox
    const draftPreview = await router.fetch(
      new Request("https://4orm.harrhy.xyz/u/harrhy/page/secret-draft", {
        headers: { Cookie: "orbit_session=owner" },
      }),
    );
    assert.equal(draftPreview.status, 200);
    assert.equal(
      draftPreview.headers.get("Content-Security-Policy"),
      "sandbox",
    );
    assert.match(await draftPreview.text(), /unpublished draft/);

    const shortDraftPreview = await router.fetch(
      new Request("https://4orm.harrhy.xyz/u/harrhy/p/secret-draft", {
        headers: { Cookie: "orbit_session=owner" },
      }),
    );
    assert.equal(shortDraftPreview.status, 200);
    assert.equal(
      shortDraftPreview.headers.get("Content-Security-Policy"),
      "sandbox",
    );

    // HTML requests for /u/:username/{counter,status,player} on 4orm.harrhy.xyz 302-redirect to user subdomain
    const viewsBefore = store.counter("the denny", false).total_views;
    for (const widget of ["counter", "status", "player"] as const) {
      const widgetRedir = await router.fetch(
        new Request(`https://4orm.harrhy.xyz/u/the%20denny/${widget}`, {
          headers: { Accept: "text/html,application/xhtml+xml" },
        }),
      );
      assert.equal(widgetRedir.status, 302);
      assert.equal(
        widgetRedir.headers.get("Location"),
        `https://the-denny.4orm.harrhy.xyz/u/the%20denny/${widget}`,
      );
    }
    // Redirecting /counter on main origin must not pre-increment before the subdomain request
    assert.equal(store.counter("the denny", false).total_views, viewsBefore);

    // JSON requests for /u/:username/{counter,status,player} on 4orm.harrhy.xyz still return JSON
    for (const widget of ["counter", "status", "player"] as const) {
      const jsonWidgetRes = await router.fetch(
        new Request(`https://4orm.harrhy.xyz/u/harrhy/${widget}`, {
          headers: { Accept: "application/json" },
        }),
      );
      assert.equal(jsonWidgetRes.status, 200);
      assert.match(
        jsonWidgetRes.headers.get("Content-Type") ?? "",
        /application\/json/,
      );
    }

    // Guestbook on 4orm.harrhy.xyz strips <script>, on*, javascript:, and hx-*/data-hx-* from owner guestbook_html
    store.updateProfile("did:plc:user2", {
      guestbook_html: [
        '<div class="gb-banner" onclick="alert(1)" hx-post="/admin/users/1/toggle-admin" hx-trigger="load" hx-on--after-request="alert(2)" data-hx-get="/settings">',
        '<strong>welcome!</strong><a href="javascript:alert(3)">bad</a><a href="https://example.com">ok</a>',
        "</div>",
        "<script>fetch('/settings')</script>",
        '<img src="/uploads/x.png" onerror="alert(4)" hx-delete="/settings">',
      ].join(""),
    });
    const gbSanitizedRes = await router.fetch(
      new Request("https://4orm.harrhy.xyz/u/lee_shai/guestbook"),
    );
    assert.equal(gbSanitizedRes.status, 200);
    const gbSanitizedHtml = await gbSanitizedRes.text();
    assert.match(
      gbSanitizedHtml,
      /<div class="gb-banner"><strong>welcome!<\/strong>/,
    );
    assert.match(gbSanitizedHtml, /href="https:\/\/example\.com"/);
    assert.doesNotMatch(gbSanitizedHtml, /<script>fetch/);
    assert.doesNotMatch(gbSanitizedHtml, /onclick=|onerror=/i);
    assert.doesNotMatch(gbSanitizedHtml, /javascript:/i);
    assert.doesNotMatch(
      gbSanitizedHtml,
      /hx-post="\/admin|hx-delete=|data-hx-get=/i,
    );

    // Multi-segment slug with spaces ("docs/test slug") & mixed-case username ("Carlosknowsnot")
    const nestedMainRedir = await router.fetch(
      new Request(
        "https://4orm.harrhy.xyz/u/carlosknowsnot/page/docs/test%20slug",
      ),
    );
    assert.equal(nestedMainRedir.status, 302);
    assert.equal(
      nestedMainRedir.headers.get("Location"),
      "https://carlosknowsnot.4orm.harrhy.xyz/page/docs/test%20slug",
    );

    const nestedSubPage = await router.fetch(
      new Request(
        "https://carlosknowsnot.4orm.harrhy.xyz/page/docs/test%20slug",
      ),
    );
    assert.equal(nestedSubPage.status, 200);
    const nestedSubHtml = await nestedSubPage.text();
    assert.match(nestedSubHtml, /carlos nested page/);
    assert.match(nestedSubHtml, /href="https:\/\/4orm\.harrhy\.xyz\/forum"/);

    // Cross-user /u/:target/page/*slug on subdomain redirects preserving multi-segment encoded path
    const crossSubPage = await router.fetch(
      new Request(
        "https://harrhy.4orm.harrhy.xyz/u/Carlosknowsnot/page/docs/test%20slug",
      ),
    );
    assert.equal(crossSubPage.status, 302);
    assert.equal(
      crossSubPage.headers.get("Location"),
      "https://carlosknowsnot.4orm.harrhy.xyz/page/docs/test%20slug",
    );

    // Case-insensitive widget lookup on subdomain (/u/carlosknowsnot/counter)
    const carlosCounter = await router.fetch(
      new Request(
        "https://carlosknowsnot.4orm.harrhy.xyz/u/carlosknowsnot/counter",
      ),
    );
    assert.equal(carlosCounter.status, 200);

    // Subdomain GET /logout redirects to main origin "/" (not 405 /logout), and /u/:user/export & /auth/start redirect to main
    const subLogout = await router.fetch(
      new Request("https://harrhy.4orm.harrhy.xyz/logout"),
    );
    assert.equal(subLogout.status, 302);
    assert.equal(subLogout.headers.get("Location"), "https://4orm.harrhy.xyz/");

    const subExport = await router.fetch(
      new Request("https://harrhy.4orm.harrhy.xyz/u/the%20denny/export"),
    );
    assert.equal(subExport.status, 302);
    assert.equal(
      subExport.headers.get("Location"),
      "https://4orm.harrhy.xyz/u/the%20denny/export",
    );

    const subAuthStart = await router.fetch(
      new Request("https://harrhy.4orm.harrhy.xyz/auth/start"),
    );
    assert.equal(subAuthStart.status, 302);
    assert.equal(
      subAuthStart.headers.get("Location"),
      "https://4orm.harrhy.xyz/auth/start",
    );
  });
});
