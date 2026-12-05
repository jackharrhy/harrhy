import assert from "node:assert/strict";
import test from "node:test";
import {
  coerceFormData,
  jsonResponse,
  redirectToAuthBounce,
  renderRssXml,
  rssResponse,
  withCors,
} from "../src/http.ts";

test("@harrhy/orbit/http helpers produce valid CORS, auth bounce, RSS, and FormData coercions", async () => {
  const res = withCors(jsonResponse({ ok: true }));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), "*");
  assert.deepEqual(await res.json(), { ok: true });

  const bounce = redirectToAuthBounce(
    "https://auth.harrhy.xyz",
    "https://siliconharbour.dev/manage",
  );
  assert.equal(bounce.status, 303);
  assert.equal(
    bounce.headers.get("Location"),
    "https://auth.harrhy.xyz/bounce?next=https%3A%2F%2Fsiliconharbour.dev%2Fmanage",
  );

  const xml = renderRssXml(
    {
      title: "Feed & Stuff",
      link: "https://example.test/",
      description: "Test <feed>",
      selfUrl: "https://example.test/rss.xml",
    },
    [{ title: "Item 1", link: "https://example.test/1", guid: "1" }],
  );
  assert.match(xml, /Feed &amp; Stuff/);
  assert.match(xml, /Test &lt;feed&gt;/);
  const rss = rssResponse(xml);
  assert.match(rss.headers.get("Content-Type") ?? "", /application\/rss\+xml/);

  const fd = new FormData();
  fd.append("title", "Hello");
  fd.append("tag", "a");
  fd.append("tag", "b");
  assert.deepEqual(coerceFormData(fd), { title: "Hello", tag: ["a", "b"] });
});
