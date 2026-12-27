import assert from "node:assert/strict";
import test from "node:test";
import {
  brandedErrorPage,
  isBareError,
  wantsHtml,
} from "../src/views/error-page.ts";

const nav = (accept: string, method = "GET") =>
  new Request("https://plow.harrhy.xyz/nope", {
    method,
    headers: { Accept: accept },
  });

test("only browser navigations get error pages", () => {
  assert.equal(wantsHtml(nav("text/html,application/xhtml+xml")), true);
  assert.equal(wantsHtml(nav("application/json")), false);
  assert.equal(wantsHtml(nav("text/html", "POST")), false);
});

test("only bare 404/5xx responses are replaced", () => {
  assert.equal(
    isBareError(new Response("Not Found: /x", { status: 404 })),
    true,
  );
  assert.equal(isBareError(new Response(null, { status: 502 })), true);
  assert.equal(
    isBareError(Response.json({ error: "Not found" }, { status: 404 })),
    false,
  );
  assert.equal(
    isBareError(
      new Response("<p>x</p>", {
        status: 404,
        headers: { "Content-Type": "text/html" },
      }),
    ),
    false,
  );
  assert.equal(isBareError(new Response("nope", { status: 403 })), false);
});

test("branded page carries the app's emoji and status", async () => {
  const res = brandedErrorPage(404, "hub:plow");
  assert.equal(res.status, 404);
  const html = await res.text();
  assert.match(html, /🌨️/);
  assert.match(html, /Where the Plow/);
});
