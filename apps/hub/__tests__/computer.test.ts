import test from "node:test";
import assert from "node:assert/strict";
import { resolveHostTarget } from "../src/host-routing.ts";
import { handleComputerRequest } from "../src/routers/computer.tsx";
import type { HubContext } from "../src/context.ts";

const secret = "local-test".repeat(4);
const hub = {
  env: { WORLD_LOCAL_PORT: "4012", WORLD_LOCAL_SECRET: secret },
  auth: { readSession: async () => null },
} as unknown as HubContext;

function run(app: "world" | "computer", path: string, init?: RequestInit) {
  const url = new URL(path, "https://" + app + ".harrhy.localhost");
  return handleComputerRequest(app, {
    url,
    request: new Request(url, init),
    hub,
  });
}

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
  assert.equal(((await res.json()) as { guest: boolean }).guest, true);
  assert.equal(fetch.mock.callCount(), 1);
});
