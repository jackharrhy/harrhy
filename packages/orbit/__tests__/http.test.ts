import assert from "node:assert/strict";
import test from "node:test";
import { createRouter } from "remix/router";
import { get, post, route } from "remix/routes";
import {
  applySandboxedAssetHeaders,
  coerceFormData,
  createCorsMiddleware,
  createCrossOriginGuard,
  extractAssetExtension,
  isActiveAssetType,
  jsonResponse,
  redirectToAuthBounce,
  renderRssXml,
  resolvePublicRequestUrl,
  rssResponse,
  SINGLE_MIME_ESSENCE_RE,
  withCors,
} from "../src/http.ts";

test("@harrhy/orbit/http helpers produce valid CORS, auth bounce, RSS, and FormData coercions", async () => {
  const res = withCors(jsonResponse({ ok: true }));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), "*");
  assert.deepEqual(await res.json(), { ok: true });

  const bounce = redirectToAuthBounce(
    "https://auth.example.test",
    "https://app.example.test/manage",
  );
  assert.equal(bounce.status, 303);
  assert.equal(
    bounce.headers.get("Location"),
    "https://auth.example.test/bounce?next=https%3A%2F%2Fapp.example.test%2Fmanage",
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

test("resolvePublicRequestUrl and createCrossOriginGuard enforce COP, full-origin, CSWSH, bypasses, and Bearer exemption", async () => {
  const proxied = resolvePublicRequestUrl(
    new Request("http://cms.harrhy.xyz:80/api/pages", {
      headers: { "X-Forwarded-Proto": "https, http" },
    }),
  );
  assert.equal(proxied.origin, "https://cms.harrhy.xyz");

  const guard = createCrossOriginGuard({
    cookiePattern: /(?:^|;\s*)(?:__Host-)?harrhy_session=/,
    insecureBypassPatterns: ["/_telemetry/vitals", "/unsubscribe"],
    websocketPaths: ["/ws"],
  });

  // Same-site Sec-Fetch-Site blocked even without Origin
  assert.equal(
    guard.check(
      new Request("https://cms.harrhy.xyz/api/pages", {
        method: "POST",
        headers: {
          Cookie: "__Host-harrhy_session=tok",
          "Sec-Fetch-Site": "same-site",
        },
      }),
    )?.status,
    403,
  );

  // Scheme downgrade (http Origin -> https target) blocked even without Sec-Fetch-Site
  assert.equal(
    guard.check(
      new Request("https://cms.harrhy.xyz/api/pages", {
        method: "POST",
        headers: {
          Cookie: "__Host-harrhy_session=tok",
          Origin: "http://cms.harrhy.xyz",
        },
      }),
    )?.status,
    403,
  );

  // CSWSH Upgrade: websocket blocked across origins, allowed same-origin behind X-Forwarded-Proto
  assert.equal(
    guard.check(
      new Request("https://lists.harrhy.xyz/realtime", {
        headers: {
          Upgrade: "websocket",
          Cookie: "__Host-harrhy_session=tok",
          Origin: "https://evil.example",
        },
      }),
    )?.status,
    403,
  );
  assert.equal(
    guard.check(
      new Request("http://infra.harrhy.xyz/ws", {
        headers: {
          Upgrade: "websocket",
          "X-Forwarded-Proto": "https",
          Cookie: "__Host-harrhy_session=tok",
          Origin: "https://infra.harrhy.xyz",
        },
      }),
    ),
    null,
  );

  // Bypass pattern and Bearer token allowed
  assert.equal(
    guard.check(
      new Request("https://lists.harrhy.xyz/unsubscribe?token=abc", {
        method: "POST",
        headers: {
          Cookie: "__Host-harrhy_session=tok",
          Origin: "https://mail.google.com",
          "Sec-Fetch-Site": "cross-site",
        },
      }),
    ),
    null,
  );
  assert.equal(
    guard.check(
      new Request("https://cms.harrhy.xyz/api/pages", {
        method: "POST",
        headers: {
          Authorization: "Bearer cli-token",
          Cookie: "__Host-harrhy_session=tok",
          Origin: "https://evil.example",
        },
      }),
    ),
    null,
  );

  // Works directly as Remix router middleware
  const routes = route({
    ws: get("/ws"),
    mutate: post("/mutate"),
  });
  const router = createRouter({ middleware: [guard.middleware] });
  router.map(routes, {
    actions: {
      ws: () => new Response("ws-ok"),
      mutate: () => new Response("mutate-ok"),
    },
  });
  const blockedWs = await router.fetch(
    new Request("https://infra.harrhy.xyz/ws", {
      headers: {
        Cookie: "__Host-harrhy_session=tok",
        Origin: "https://evil.example",
      },
    }),
  );
  assert.equal(blockedWs.status, 403);
  const okMutate = await router.fetch(
    new Request("https://infra.harrhy.xyz/mutate", {
      method: "POST",
      headers: {
        Cookie: "__Host-harrhy_session=tok",
        Origin: "https://infra.harrhy.xyz",
        "Sec-Fetch-Site": "same-origin",
      },
    }),
  );
  assert.equal(okMutate.status, 200);
});

test("isActiveAssetType and applySandboxedAssetHeaders enforce nosniff, sandbox CSP, +xml, and extension attachment", () => {
  assert.equal(
    isActiveAssetType({ filename: "mesh.dae", contentType: "text/plain" }),
    false,
  );
  assert.equal(
    isActiveAssetType({
      filename: "mesh.dae",
      contentType: "model/vnd.collada+xml",
    }),
    true,
  );
  assert.equal(
    isActiveAssetType({
      filename: "evil.svg/.",
      contentType: "application/octet-stream",
    }),
    true,
  );
  assert.equal(
    isActiveAssetType({ filename: "photo.png", contentType: "image/png" }),
    false,
  );

  const svgHeaders = applySandboxedAssetHeaders(new Headers(), {
    filename: "assets/legacy.svg",
    contentType: "application/octet-stream",
    cacheControl: { public: true, maxAge: 60, staleWhileRevalidate: 300 },
  });
  assert.equal(svgHeaders.get("Content-Type"), "application/octet-stream");
  assert.equal(
    svgHeaders.get("Cache-Control"),
    "public, max-age=60, stale-while-revalidate=300",
  );
  assert.equal(svgHeaders.get("X-Content-Type-Options"), "nosniff");
  assert.equal(
    svgHeaders.get("Content-Security-Policy"),
    "default-src 'none'; sandbox",
  );
  assert.equal(svgHeaders.get("Content-Disposition"), "attachment");

  const pngHeaders = applySandboxedAssetHeaders(new Headers(), {
    filename: "pic.png",
    contentType: "image/png",
    cacheControl: { public: true, maxAge: 3600 },
  });
  assert.equal(pngHeaders.get("Content-Disposition"), null);
});

test("SINGLE_MIME_ESSENCE_RE, comma-separated Content-Type smuggling, full WHATWG JS MIME list, and trailing whitespace extensions", () => {
  assert.equal(SINGLE_MIME_ESSENCE_RE.test("image/png"), true);
  assert.equal(SINGLE_MIME_ESSENCE_RE.test("model/vnd.collada+xml"), true);
  assert.equal(SINGLE_MIME_ESSENCE_RE.test("image/png, text/html"), false);
  assert.equal(SINGLE_MIME_ESSENCE_RE.test("not-a-mime"), false);

  for (const smuggledType of [
    "image/png, text/html",
    "text/plain, image/svg+xml",
    "image/png; q=1, text/html",
    "image/png,",
    "bogus",
    "image/png/html",
  ]) {
    assert.equal(
      isActiveAssetType({ filename: "pic.png", contentType: smuggledType }),
      true,
      `expected smuggled contentType ${smuggledType} to fail closed`,
    );
    const headers = applySandboxedAssetHeaders(new Headers(), {
      filename: "pic.png",
      contentType: smuggledType,
    });
    assert.equal(headers.get("Content-Type"), "application/octet-stream");
    assert.equal(headers.get("Content-Disposition"), "attachment");
  }

  for (const activeMime of [
    "text/x-javascript",
    "text/x-ecmascript",
    "application/x-ecmascript",
    "text/jscript",
    "text/livescript",
    "text/javascript1.0",
    "text/javascript1.1",
    "text/javascript1.2",
    "text/javascript1.3",
    "text/javascript1.4",
    "text/javascript1.5",
    "text/xsl",
    "multipart/related",
    "multipart/x-mixed-replace",
    "message/rfc822",
    "application/x-shockwave-flash",
  ]) {
    assert.equal(
      isActiveAssetType({ filename: "safe.bin", contentType: activeMime }),
      true,
      `expected ${activeMime} to be active`,
    );
  }

  for (const activeName of [
    "doc.xht",
    "mail.eml",
    "clip.swf",
    "evil.svg .",
    "evil.html / . ",
    "evil.swf\\.  ",
  ]) {
    assert.notEqual(extractAssetExtension(activeName), "");
    assert.equal(
      isActiveAssetType({
        filename: activeName,
        contentType: "application/octet-stream",
      }),
      true,
      `expected ${activeName} to be active`,
    );
  }
});

test("createCorsMiddleware delegates to remix/middleware/cors and merges Vary headers cleanly", async () => {
  const routes = route({
    data: "/data",
  });
  const router = createRouter({
    middleware: [createCorsMiddleware()],
  });
  router.map(routes, {
    actions: {
      data() {
        return new Response(JSON.stringify({ ok: true }), {
          headers: {
            "Content-Type": "application/json",
            Vary: "Accept-Encoding",
          },
        });
      },
    },
  });

  const preflight = await router.fetch(
    new Request("https://api.example.test/data", {
      method: "OPTIONS",
      headers: {
        Origin: "https://client.example.test",
        "Access-Control-Request-Method": "POST",
      },
    }),
  );
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), "*");
  assert.equal(
    preflight.headers.get("Access-Control-Allow-Methods"),
    "GET, POST, OPTIONS",
  );
  assert.match(
    preflight.headers.get("Access-Control-Allow-Headers") ?? "",
    /Authorization/,
  );
  assert.match(
    preflight.headers.get("Vary") ?? "",
    /Access-Control-Request-Method/,
  );

  const crossOrigin = await router.fetch(
    new Request("https://api.example.test/data", {
      headers: { Origin: "https://client.example.test" },
    }),
  );
  assert.equal(crossOrigin.status, 200);
  assert.equal(crossOrigin.headers.get("Access-Control-Allow-Origin"), "*");
  assert.match(
    crossOrigin.headers.get("Access-Control-Expose-Headers") ?? "",
    /RateLimit-Limit/,
  );

  const mergedVary = withCors(
    new Response("ok", { headers: { Vary: "Accept-Encoding" } }),
    { vary: ["Origin", "accept-encoding"] },
  );
  assert.equal(mergedVary.headers.get("Vary"), "Accept-Encoding, Origin");
});
