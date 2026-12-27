import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { OrbAuthError, OrbRuntime } from "@harrhy/orbit";
import { parseSlidesJson } from "../src/plugins/slides/deck.ts";
import { slidesPlugin } from "../src/plugins/slides/index.tsx";
import { SlidesOrb, type SlideDeckRow } from "../src/plugins/slides/orb.ts";

type PluginPrincipal = { role: "owner" | "anon" };

test("SlidesOrb supports deck CRUD, draft/publish workflow, authz, and live playback", async () => {
  const db = new DatabaseSync(":memory:");
  const runtime = new OrbRuntime(db, SlidesOrb, {
    pollIntervalMs: 0,
    authorize: (p: PluginPrincipal, action) =>
      (action.kind === "method" && action.isPublic) || p.role === "owner",
  });
  try {
    // Anon cannot create decks.
    await assert.rejects(
      () => runtime.callMethod({ role: "anon" }, "createDeck", { title: "No" }),
      OrbAuthError,
    );

    const created = (await runtime.callMethod({ role: "owner" }, "createDeck", {
      title: "Remix 3 Talk",
    })) as { id: string; slug: string; title: string };
    assert.equal(created.slug, "remix-3-talk");

    let decks = (await runtime.readView("decks")) as SlideDeckRow[];
    assert.equal(decks.length, 1);
    assert.equal(decks[0]!.draft_revision, 1);
    assert.equal(decks[0]!.published_revision, 1);
    assert.equal(parseSlidesJson(decks[0]!.draft_json).length, 2);

    const added = (await runtime.callMethod({ role: "owner" }, "addSlide", {
      id: created.id,
      kind: "image",
      title: "Architecture",
    })) as { slideId: string; draft_revision: number };
    assert.equal(added.draft_revision, 2);

    await runtime.callMethod({ role: "owner" }, "updateSlide", {
      id: created.id,
      slideId: added.slideId,
      kind: "image",
      title: "Architecture Diagram",
      body: "Orbs all the way down",
      media: "/asset/arch.png",
    });

    // Draft has 3 slides while published still has 2.
    decks = (await runtime.readView("decks")) as SlideDeckRow[];
    assert.equal(parseSlidesJson(decks[0]!.draft_json).length, 3);
    assert.equal(parseSlidesJson(decks[0]!.published_json).length, 2);

    // Publish syncs draft -> published.
    await runtime.callMethod({ role: "owner" }, "publishDeck", {
      id: created.id,
    });
    decks = (await runtime.readView("decks")) as SlideDeckRow[];
    assert.equal(decks[0]!.published_revision, decks[0]!.draft_revision);
    assert.equal(parseSlidesJson(decks[0]!.published_json).length, 3);

    // Playback steps forward and toggles alternate mode.
    const step1 = (await runtime.callMethod({ role: "owner" }, "setPlayback", {
      id: created.id,
      step: 1,
      alternateMode: true,
    })) as { current_slide_id: string; alternate_mode: boolean };
    assert.equal(step1.current_slide_id, "overview");
    assert.equal(step1.alternate_mode, true);

    // Public deck view & JSON state endpoint.
    const orbClient = {
      readViews: async () => ({
        decks: await runtime.readView("decks"),
      }),
      callRpc: async () => ({ ok: false, status: 500 }),
      callPublicRpc: async () => ({ ok: false, status: 500 }),
    };

    const htmlRes = await slidesPlugin.public!.handleRequest({
      request: new Request(
        "https://harrhy.xyz/_plugins/slides/deck/remix-3-talk",
      ),
      url: new URL("https://harrhy.xyz/_plugins/slides/deck/remix-3-talk"),
      siteId: "jack",
      subpath: "deck/remix-3-talk",
      orb: orbClient,
    });
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /Overview/);

    const stateRes = await slidesPlugin.public!.handleRequest({
      request: new Request(
        "https://harrhy.xyz/_plugins/slides/deck/remix-3-talk/state",
      ),
      url: new URL(
        "https://harrhy.xyz/_plugins/slides/deck/remix-3-talk/state",
      ),
      siteId: "jack",
      subpath: "deck/remix-3-talk/state",
      orb: orbClient,
    });
    assert.equal(stateRes.status, 200);
    const state = (await stateRes.json()) as {
      slug: string;
      currentSlideId: string;
      alternateMode: boolean;
      slides: unknown[];
    };
    assert.equal(state.slug, "remix-3-talk");
    assert.equal(state.currentSlideId, "overview");
    assert.equal(state.alternateMode, true);
    assert.equal(state.slides.length, 3);
  } finally {
    db.close();
  }
});
