import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createNodeSqlStorage } from "@harrhy/orbit";
import { worldMembershipStore } from "../src/orbs/world-membership.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { resolveHostTarget } from "../src/host-routing.ts";
import { handleComputerRequest } from "../src/routers/computer.tsx";
import manual from "../src/views/computer/spec.ir.gen.json" with { type: "json" };
import {
  FBT1_BOND,
  FBT1_GRAPHITE,
} from "../src/views/computer/fbt1-tokens.gen.ts";
import type { HubContext } from "../src/context.ts";

const secret = "local-test".repeat(4);
const hub = {
  env: { WORLD_LOCAL_PORT: "4012", WORLD_LOCAL_SECRET: secret },
  auth: { readSession: async () => null },
} as unknown as HubContext;

function run(
  app: "world" | "computer",
  path: string,
  init?: RequestInit,
  context = hub,
) {
  const url = new URL(path, "https://" + app + ".harrhy.localhost");
  return handleComputerRequest(app, {
    url,
    request: new Request(url, init),
    hub: context,
  });
}

test("Computer serves the draft with the SDK colours and generated ABI", async () => {
  for (const [path, theme] of [
    ["/spec", FBT1_BOND],
    ["/spec?theme=dark", FBT1_GRAPHITE],
  ] as const) {
    const page = await run("computer", path);
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /id="cj_negotiate"/);
    assert.match(html, /id="editing-a-document"/);
    assert.match(html, /id="cj_changed"/);
    assert.match(html, /Replace a document/);
    assert.match(
      html,
      /id="cj_open".*?href="#abi\/rights"[^>]*>CJ_Rights<\/a>/,
    );
    assert.match(html, /class="uses".*?href="#cj_open"/);
    assert.match(html, /bit_set/);
    const diagrams =
      JSON.stringify(manual.nodes).match(/"mermaid":/g)?.length ?? 0;
    assert(diagrams >= 7);
    assert.equal(
      html.match(/<img src="data:image\/svg\+xml/g)?.length,
      diagrams,
    );
    assert(manual.carts.length >= 12);
    const obligations = Object.values(manual.profiles).flat().toSorted();
    assert.deepEqual(
      obligations,
      [...manual.carts, ...manual.cases].map((item) => item.id).toSorted(),
    );
    assert.match(manual.specDigest, /^[a-f0-9]{64}$/);
    for (const profile of Object.keys(manual.profiles))
      assert(html.includes('id="profile-' + profile + '"'));
    assert.equal(html.match(/id="project\/instance"/g)?.length, 1);
    assert(html.includes('href="#project/instance"'));
    for (const [target, reasons] of Object.entries(manual.decisions)) {
      assert(html.includes('id="' + target + '"'));
      for (const id of reasons) {
        assert(html.includes('id="' + id + '"'));
        assert(html.includes('href="#' + id + '"'));
      }
    }
    assert(
      manual.decisions["project/instance"].includes("why/one-performance"),
    );
    for (const check of manual.cases) {
      assert.equal(
        check.command.endsWith(" PATH_TO_PLAYER"),
        /^tools\/verify\/network\/(two-songs\.ts|workstation\.mjs|hosted\.mjs)$/.test(
          check.file,
        ),
      );
      assert(html.includes('id="' + check.id + '"'));
      assert(html.includes(check.command));
      assert(html.includes(check.file));
    }
    for (const { id } of manual.carts) {
      assert(html.includes('href="#cart-' + id + '"'));
      assert(html.includes('id="cart-' + id + '"'));
      assert(html.includes('href="#' + id + '"'));
      assert(html.includes('id="' + id + '"'));
    }
    const code = html.replace(/<\/?span\b[^>]*>/g, "").replaceAll("&gt;", ">");
    assert.match(code, /cj_changed\(p->handle\)/);
    assert.match(code, /cj_write\(h, p->seen.revision/);
    assert.doesNotMatch(html, /Desktop, command, expected reply/);
    assert.doesNotMatch(html, /THEME_|@import|<script/);
    assert.doesNotMatch(
      html,
      /FB-SPEC|FB-STD|Archival Bond|Playground Graphite|9P|clunk|\.fdoc/,
    );
    const [body, references] = html.split('id="references"');
    assert(!body.includes("Plan 9"));
    assert(references.includes("Plan 9"));
    assert(references.includes("rfc9110#section-13.1.1"));
    assert.match(html, /CJ_Stat/);
    assert.match(html, /cj_stat/);
    assert(html.includes(theme.bgDesk));
    assert(!html.includes(secret));
  }
  assert.equal((await run("world", "/spec")).status, 404);
});

test("the local preview does not register public hosts", async () => {
  for (const app of ["computer", "world"] as const) {
    assert.equal(
      resolveHostTarget(new URL("https://" + app + ".harrhy.localhost")).app,
      app,
    );
    assert.notEqual(
      resolveHostTarget(new URL("https://" + app + ".harrhy.xyz")).app,
      app,
    );
    const page = await run(app, "/");
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, app === "computer" ? /Open displays/ : /Play as guest/);
    assert(!html.includes(secret));
    assert.equal((await run(app, "/play/internal/seat")).status, 404);
  }
});

test("the Workshop can load nested cart assets without forwarding credentials", async (t) => {
  const upstream = t.mock.method(
    globalThis,
    "fetch",
    async (url: string, init: RequestInit) => {
      assert.equal(url, "http://127.0.0.1:4012/apps/room_camera.wasm");
      assert.deepEqual(
        [...new Headers(init.headers)],
        [["range", "bytes=0-3"]],
      );
      return new Response("wasm", { status: 206 });
    },
  );
  const res = await run("world", "/play/apps/room_camera.wasm", {
    headers: {
      Cookie: "session=private",
      Authorization: "private",
      Range: "bytes=0-3",
    },
  });
  assert.equal(res.status, 206);
  for (const file of [
    "apps/sub/a.wasm",
    "apps/a.js",
    "apps/.env",
    "internal/seat",
  ]) {
    assert.equal((await run("world", "/play/" + file)).status, 404);
  }
  assert.equal(upstream.mock.callCount(), 1);
});

test("a guest cannot choose a credential, origin or upstream", async (t) => {
  const headers = {
    Origin: "https://world.harrhy.localhost",
    "X-Room": "workshop",
    "X-Travel": "join",
    "X-Build": "b".repeat(64),
    "X-Protocol": "0.12",
    "X-Seat": "forged",
    Cookie: "session=private",
    Authorization: "forged",
  };
  const method = "POST";
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async (input: string, init: RequestInit) => {
      assert.equal(input, "http://127.0.0.1:4012/internal/seat");
      const sent = new Headers(init.headers);
      assert.equal(sent.get("x-seat"), "guest");
      assert.equal(sent.get("authorization"), secret);
      assert.equal(sent.get("cookie"), null);
      return Response.json({
        player: 1,
        ticket: "t".repeat(64),
        certificate: "f".repeat(64),
      });
    },
  );
  const grant = "/join/grant";
  assert.equal((await run("computer", grant, { method, headers })).status, 403);
  assert.equal(
    (
      await run("world", grant, {
        method,
        headers: { ...headers, Origin: "https://elsewhere.example" },
      })
    ).status,
    403,
  );
  assert.equal(fetch.mock.callCount(), 0);
  const res = await run("world", grant, { method, headers });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const local = (await res.json()) as { guest: boolean; host: string };
  assert.equal(local.guest, true);
  assert.equal(local.host, "world.harrhy.localhost");
  // The mock above also checks that the room secret stays on loopback.
  const remote = await run(
    "world",
    grant,
    { method, headers },
    {
      ...hub,
      env: { ...hub.env, WORLD_QUIC_HOST: "192.0.2.5" },
    },
  );
  assert.equal(((await remote.json()) as { host: string }).host, "192.0.2.5");
  assert.equal(fetch.mock.callCount(), 2);
});

test("World room access survives a cold start and stays scoped to the signed-in actor and room", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "world-membership-"));
  const file = join(dir, "permissions.db");
  const owner = "did:plc:operator",
    artist = "did:plc:artist",
    third = "did:plc:visitor";
  const config = {
    WORLD_WORKSHOP_OWNER_DID: owner,
    WORLD_LOFT_OWNER_DID: third,
  };
  let db = new DatabaseSync(file);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  function boot() {
    db.close();
    db = new DatabaseSync(file);
    return worldMembershipStore(createNodeSqlStorage(db), config);
  }
  let rights = boot();
  const pending = rights("workshop", artist, { action: "request" });
  assert(pending?.requested && !pending.edit && !pending.owner);
  assert.equal(rights("workshop", artist, { action: "accept" }), null);
  assert.equal(
    rights("workshop", artist, { action: "invite", subject: artist }),
    null,
  );
  assert.equal(
    rights("workshop", third, { action: "revoke", subject: owner }),
    null,
  );
  assert.equal(rights("workshop", owner, { action: "leave" }), null);
  assert(
    rights("workshop", owner, { action: "invite", subject: artist })?.edit,
  );
  rights = boot();
  const invited = rights("workshop", artist);
  assert(invited?.invited && !invited.edit && !invited.requested);
  assert.deepEqual(rights("workshop", third)?.members, []);
  assert.equal(rights("workshop", third, { action: "accept" }), null);
  assert.equal(rights("loft", artist, { action: "accept" }), null);
  assert(rights("workshop", artist, { action: "accept" })?.edit);
  rights = boot();
  assert(rights("workshop", artist)?.edit);
  assert(!rights("loft", artist)?.edit);
  assert(!rights("loft", owner)?.edit);
  assert.equal(
    rights("workshop", artist, { action: "invite", subject: third }),
    null,
  );
  assert.equal(
    rights("workshop", artist, { action: "revoke", subject: owner }),
    null,
  );
  assert.deepEqual(rights("workshop", owner)?.members, [
    { id: artist, relation: "editor" },
  ]);
  assert(rights("workshop", owner, { action: "revoke", subject: artist }));
  rights = boot();
  assert(!rights("workshop", artist)?.edit);
  assert.equal(rights("workshop", artist, { action: "accept" }), null);
  config.WORLD_WORKSHOP_OWNER_DID = artist;
  assert.equal(boot()("workshop", artist), null);
});

test("membership requires a same-origin World form and a Harrhy session", async () => {
  const form = {
    method: "POST",
    body: new URLSearchParams({
      action: "invite",
      subject: "did:plc:artist",
      room: "workshop",
      actor: "did:plc:owner",
    }),
  };
  const origin = "https://world.harrhy.localhost";
  assert.equal((await run("world", "/membership", form)).status, 403);
  assert.equal(
    (
      await run("world", "/membership", {
        ...form,
        headers: { origin: "https://other.harrhy.localhost" },
      })
    ).status,
    403,
  );
  assert.equal(
    (await run("computer", "/membership", { ...form, headers: { origin } }))
      .status,
    403,
  );
  assert.equal(
    (await run("world", "/membership", { ...form, headers: { origin } }))
      .status,
    401,
  );
});
