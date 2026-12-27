import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { OrbAuthError, OrbRuntime } from "@harrhy/orbit";
import { createElement } from "remix/component";
import { renderToString } from "remix/component/server";
import { brandOrigin } from "../src/brand.ts";
import { resolveHostTarget } from "../src/host-routing.ts";
import { lettersPlugin } from "../src/plugins/letters/index.tsx";
import { LettersPublic } from "../src/plugins/letters/ssr.tsx";
import {
  LettersOrb,
  type LetterIssueRow,
  type LetterSettingsView,
  type LetterSubmissionRow,
} from "../src/plugins/letters/orb.ts";

type PluginPrincipal = { role: "owner" | "anon" };

test("steve only routes on its canonical domain steve-letter-writ.ing (not steve.harrhy.xyz)", () => {
  assert.deepEqual(
    resolveHostTarget(new URL("https://steve-letter-writ.ing/")),
    {
      app: "site",
      siteId: "steve",
    },
  );
  assert.deepEqual(
    resolveHostTarget(new URL("https://www.steve-letter-writ.ing/")),
    {
      app: "site",
      siteId: "steve",
    },
  );
  assert.notDeepEqual(resolveHostTarget(new URL("https://steve.harrhy.xyz/")), {
    app: "site",
    siteId: "steve",
  });
  assert.equal(
    brandOrigin("hub:steve", new URL("https://teacms.harrhy.xyz/")),
    "https://steve-letter-writ.ing",
  );
  assert.equal(
    brandOrigin("hub:andrew", new URL("https://teacms.harrhy.xyz/")),
    "https://andrewgossecomposer.com",
  );
  assert.equal(
    brandOrigin("hub:jack", new URL("https://teacms.harrhy.xyz/")),
    "https://harrhy.xyz",
  );
  assert.deepEqual(resolveHostTarget(new URL("http://steve.localhost:4200/")), {
    app: "site",
    siteId: "steve",
  });
});

test("LettersOrb starts closed, enforces authz, accepts letters when open, and publishes grouped issues without leaking emails", async () => {
  const db = new DatabaseSync(":memory:");
  const runtime = new OrbRuntime(db, LettersOrb, {
    pollIntervalMs: 0,
    authorize: (p: PluginPrincipal, action) =>
      (action.kind === "method" && action.isPublic) || p.role === "owner",
  });
  try {
    const initialSettings = (await runtime.readView(
      "settings",
    )) as LetterSettingsView;
    assert.equal(initialSettings.is_enabled, false);

    // Closed by default -> public submit rejects.
    await assert.rejects(
      () =>
        runtime.callMethod({ role: "anon" }, "submit", {
          author: "Alice",
          body: "Hello Steve!",
        }),
      /closed/i,
    );

    // Anon cannot open public letters.
    await assert.rejects(
      () =>
        runtime.callMethod({ role: "anon" }, "setEnabled", { enabled: true }),
      OrbAuthError,
    );

    // Owner opens public letters.
    await runtime.callMethod({ role: "owner" }, "setEnabled", {
      enabled: true,
    });

    const pubLetter = (await runtime.callMethod({ role: "anon" }, "submit", {
      author: "Alice",
      email: "alice@example.com",
      body: "Dear Steve, what is your favorite pen?",
      fontKey: "handwritten",
      canPublish: true,
    })) as { id: string };

    const privLetter = (await runtime.callMethod({ role: "anon" }, "submit", {
      author: "Bob",
      email: "bob@example.com",
      body: "Private note just for you.",
      fontKey: "book",
      canPublish: false,
    })) as { id: string };

    const issue = (await runtime.callMethod({ role: "owner" }, "createIssue", {
      title: "Issue #1",
      response: "Thanks for writing! I love a fountain pen.",
      submissionIds: [pubLetter.id, privLetter.id],
    })) as { id: string };

    await runtime.callMethod({ role: "owner" }, "publishIssue", {
      id: issue.id,
    });

    const [issues, subs] = (await Promise.all([
      runtime.readView("issues"),
      runtime.readView("submissions"),
    ])) as [LetterIssueRow[], LetterSubmissionRow[]];
    assert.equal(issues[0]!.state, "published");
    assert.equal(subs.filter((s) => s.state === "published").length, 2);

    // Public issues JSON exposes only publishable letters and strips private emails.
    const orbClient = {
      readViews: async () => ({
        settings: await runtime.readView("settings"),
        issues: await runtime.readView("issues"),
        submissions: await runtime.readView("submissions"),
      }),
      callRpc: async () => ({ ok: false, status: 500 }),
      callPublicRpc: async (method: string, arg: unknown) => {
        try {
          const result = await runtime.callMethod(
            { role: "anon" },
            method,
            arg,
          );
          return { ok: true, status: 200, result };
        } catch (err) {
          return {
            ok: false,
            status: 400,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      },
    };

    const issuesRes = await lettersPlugin.public!.handleRequest({
      request: new Request(
        "https://steve-letter-writ.ing/_plugins/letters/issues",
      ),
      url: new URL("https://steve-letter-writ.ing/_plugins/letters/issues"),
      siteId: "steve",
      subpath: "issues",
      orb: orbClient,
    });
    assert.equal(issuesRes.status, 200);
    const payload = (await issuesRes.json()) as {
      isEnabled: boolean;
      issues: Array<{
        title: string;
        letters: Array<Record<string, unknown>>;
      }>;
    };
    assert.equal(payload.isEnabled, true);
    assert.equal(payload.issues.length, 1);
    assert.equal(payload.issues[0]!.letters.length, 1);
    assert.equal(payload.issues[0]!.letters[0]!.author, "Alice");
    assert.equal(payload.issues[0]!.letters[0]!.email, undefined);

    // Public submit endpoint rejects honeypot spam.
    const spamRes = await lettersPlugin.public!.handleRequest({
      request: new Request(
        "https://steve-letter-writ.ing/_plugins/letters/submit",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "https://steve-letter-writ.ing",
          },
          body: JSON.stringify({
            author: "Bot",
            body: "Buy crypto",
            _hp: "filled",
          }),
        },
      ),
      url: new URL("https://steve-letter-writ.ing/_plugins/letters/submit"),
      siteId: "steve",
      subpath: "submit",
      orb: orbClient,
    });
    assert.equal(spamRes.status, 400);
  } finally {
    db.close();
  }
});

test("LettersPublic honors all copy overrides and dialog/board feature toggles", async () => {
  const customHtml = await renderToString(
    createElement(LettersPublic, {
      props: {
        buttonLabel: "drop a note",
        heading: "hi steve,",
        letterLabel: "your note",
        letterPlaceholder: "Say hi…",
        nameLabel: "signed",
        submitLabel: "post it",
        sentNotice: "got it!",
        showEmail: "false",
        showFontPicker: "false",
        defaultFont: "book",
        showPermission: "false",
        permissionDefault: "false",
        showBoard: "false",
      },
      ctx: {
        routeId: "home",
        searchParams: new URLSearchParams("letterSent=1"),
        isPreview: true,
      },
    }),
  );

  assert.match(customHtml, /drop a note/);
  assert.match(customHtml, /hi steve,/);
  assert.match(customHtml, /your note/);
  assert.match(customHtml, /placeholder="Say hi…"/);
  assert.match(customHtml, /signed/);
  assert.match(customHtml, /post it/);
  assert.match(customHtml, /got it!/);
  assert.doesNotMatch(customHtml, /type="email"/);
  assert.doesNotMatch(customHtml, /<select/);
  assert.match(
    customHtml,
    /<input[^>]*type="hidden"[^>]*name="fontKey"[^>]*value="book"/,
  );
  assert.doesNotMatch(customHtml, /name="canPublish"/);
  assert.doesNotMatch(customHtml, /<section[^>]*class="letters-list"/);

  const boardHtml = await renderToString(
    createElement(LettersPublic, {
      props: {
        boardHeading: "past correspondence",
        emptyText: "check back soon.",
        replySignature: "— S.",
      },
      ctx: {
        routeId: "home",
        isPreview: true,
      },
    }),
  );

  assert.match(boardHtml, /past correspondence/);
  assert.match(boardHtml, /check back soon\./);
  assert.match(boardHtml, /type="email"/);
  assert.match(boardHtml, /<select[^>]*name="fontKey"/);
  assert.match(boardHtml, /name="canPublish"/);
});
