import assert from "node:assert/strict";
import test from "node:test";
import type { HubContext } from "../src/context.ts";
import { createEdgeRouter } from "../src/routers/edge.ts";
import { serveWellKnown } from "../src/routers/well-known.ts";
import { extractFirstSiteImage } from "../src/views/social-meta.tsx";

function makeStubHub(): HubContext {
  return {
    env: {} as HubContext["env"],
    sites: {
      async getViews() {
        return {
          pages: [
            { path: "index", title: "Home", visibility: "public" },
            { path: "work", title: "Selected Work", visibility: "public" },
            { path: "draft", title: "Private Draft", visibility: "private" },
          ],
        };
      },
      async getChrome() {
        return {
          footerEmail: "hello@example.com",
          socialLinks: [
            { service: "Instagram", url: "https://instagram.com/example" },
          ],
        };
      },
    },
    media: {
      async fetchStaticAsset(req: Request) {
        const path = new URL(req.url).pathname;
        return new Response(`asset:${path}`, {
          status: 200,
          headers: { "Content-Type": "image/png" },
        });
      },
    },
  } as unknown as HubContext;
}

test("serveWellKnown serves permissive robots.txt on public hosts and disallows internal hosts", async () => {
  const hub = makeStubHub();

  const pubUrl = new URL("https://plow.harrhy.xyz/robots.txt");
  const pubRes = await serveWellKnown({
    url: pubUrl,
    appId: "plow",
    siteId: "plow",
    hub,
    request: new Request(pubUrl),
  });
  assert.ok(pubRes);
  assert.equal(pubRes.status, 200);
  const pubText = await pubRes.text();
  assert.match(pubText, /Allow: \//);
  assert.match(pubText, /Sitemap: https:\/\/plow\.harrhy\.xyz\/sitemap\.xml/);

  const authUrl = new URL("https://auth.harrhy.xyz/robots.txt");
  const authRes = await serveWellKnown({
    url: authUrl,
    appId: "auth",
    hub,
    request: new Request(authUrl),
  });
  assert.ok(authRes);
  assert.match(await authRes.text(), /Disallow: \//);

  const harbourUrl = new URL("https://siliconharbour.dev/robots.txt");
  const harbourRes = await serveWellKnown({
    url: harbourUrl,
    appId: "harbour",
    hub,
    request: new Request(harbourUrl),
  });
  assert.ok(harbourRes);
  const harbourText = await harbourRes.text();
  assert.match(harbourText, /Disallow: \/jobs\?\*/);
  assert.match(harbourText, /Disallow: \/events\?\*/);
  assert.match(harbourText, /Disallow: \/directory\?\*/);
});

test("serveWellKnown derives humans.txt, security.txt, sitemap.xml, and llms.txt from Lean Brand + SiteOrb", async () => {
  const hub = makeStubHub();

  const lukeHumansUrl = new URL("https://luke.harrhy.xyz/humans.txt");
  const lukeHumans = await serveWellKnown({
    url: lukeHumansUrl,
    appId: "site",
    siteId: "luke",
    hub,
    request: new Request(lukeHumansUrl),
  });
  assert.ok(lukeHumans);
  const humansText = await lukeHumans.text();
  assert.match(humansText, /Author: Luke Blackmore/);
  assert.match(humansText, /Instagram: https:\/\/instagram\.com\/example/);
  assert.match(humansText, /Webmaster & Hosting: Jack Harrhy/);

  const secUrl = new URL("https://harrhy.xyz/.well-known/security.txt");
  const secRes = await serveWellKnown({
    url: secUrl,
    appId: "site",
    siteId: "jack",
    hub,
    request: new Request(secUrl),
  });
  assert.ok(secRes);
  const secText = await secRes.text();
  assert.match(secText, /Contact: mailto:security@harrhy\.xyz/);
  assert.match(
    secText,
    /Canonical: https:\/\/harrhy\.xyz\/\.well-known\/security\.txt/,
  );
  assert.match(secText, /Expires: /);

  const sitemapUrl = new URL("https://luke.harrhy.xyz/sitemap.xml");
  const sitemapRes = await serveWellKnown({
    url: sitemapUrl,
    appId: "site",
    siteId: "luke",
    hub,
    request: new Request(sitemapUrl),
  });
  assert.ok(sitemapRes);
  const xml = await sitemapRes.text();
  assert.match(xml, /<loc>https:\/\/luke\.harrhy\.xyz\/<\/loc>/);
  assert.match(xml, /<loc>https:\/\/luke\.harrhy\.xyz\/work<\/loc>/);

  const llmsUrl = new URL("https://luke.harrhy.xyz/llms.txt");
  const llmsRes = await serveWellKnown({
    url: llmsUrl,
    appId: "site",
    siteId: "luke",
    hub,
    request: new Request(llmsUrl),
  });
  assert.ok(llmsRes);
  const llms = await llmsRes.text();
  assert.match(llms, /# Luke Blackmore/);
  assert.match(llms, /Portfolio and compositions of Luke Blackmore/);
  assert.match(llms, /Selected Work/);

  // Silicon Harbour retains its own custom /sitemap.xml and /llms.txt
  const harbourSitemap = await serveWellKnown({
    url: new URL("https://siliconharbour.dev/sitemap.xml"),
    appId: "harbour",
    siteId: "siliconharbour",
    hub,
    request: new Request("https://siliconharbour.dev/sitemap.xml"),
  });
  assert.equal(harbourSitemap, null);
});

test("serveWellKnown serves plow 24h map /og.png and extractFirstSiteImage prefers non-GIF site photos", async () => {
  const hub = makeStubHub();
  const plowOg = await serveWellKnown({
    url: new URL("https://plow.harrhy.xyz/og.png"),
    appId: "plow",
    siteId: "plow",
    hub,
    request: new Request("https://plow.harrhy.xyz/og.png"),
  });
  assert.ok(plowOg);
  assert.equal(await plowOg.text(), "asset:/plow/og.png");

  assert.equal(
    extractFirstSiteImage(
      "![anim](/asset/site/andrew/a.gif)\n![hero](/asset/site/andrew/b.png)",
    ),
    "/asset/site/andrew/b.png",
  );
  assert.equal(
    extractFirstSiteImage("Just text here", [
      {
        path: "index",
        content: '<img src="/asset/site/luke/home-portrait.jpg" />',
      },
    ]),
    "/asset/site/luke/home-portrait.jpg",
  );
});

test("lists.harrhy.xyz/sitemap.xml requests { publicOnly: true } so private lists never leak", async () => {
  let seenOptions: { publicOnly?: boolean } | undefined;
  const hub = {
    ...makeStubHub(),
    env: {
      LISTS_ORBS: {
        idFromName: () => "singleton",
        get: () => ({
          async listLists(opts?: { publicOnly?: boolean }) {
            seenOptions = opts;
            const all = [
              { list_id: "plow", is_public: true },
              { list_id: "private-ops", is_public: false },
            ];
            return opts?.publicOnly ? all.filter((l) => l.is_public) : all;
          },
        }),
        getByName: () => ({
          async listLists(opts?: { publicOnly?: boolean }) {
            seenOptions = opts;
            const all = [
              { list_id: "plow", is_public: true },
              { list_id: "private-ops", is_public: false },
            ];
            return opts?.publicOnly ? all.filter((l) => l.is_public) : all;
          },
        }),
      },
    } as unknown as HubContext["env"],
  };

  const listsSitemapUrl = new URL("https://lists.harrhy.xyz/sitemap.xml");
  const res = await serveWellKnown({
    url: listsSitemapUrl,
    appId: "lists",
    hub,
    request: new Request(listsSitemapUrl),
  });
  assert.ok(res);
  assert.equal(res.status, 200);
  assert.deepEqual(seenOptions, { publicOnly: true });
  const xml = await res.text();
  assert.match(xml, /<loc>https:\/\/lists\.harrhy\.xyz\/plow<\/loc>/);
  assert.doesNotMatch(xml, /private-ops/);
});

test("edge /asset/site/:siteId/* enforces strict per-host isolation", async () => {
  const fakeBucket = {
    async get(key: string) {
      return {
        body: `r2:${key}`,
        httpMetadata: { contentType: "image/png" },
      };
    },
  };
  const edge = createEdgeRouter({
    env: {
      MEDIA_BUCKET: fakeBucket,
    } as unknown as HubContext["env"],
  });

  // Same-site host serves its own asset
  const ownSiteRes = await edge.fetch(
    new Request("https://rotund.org/asset/site/rotund/rotund.png"),
  );
  assert.equal(ownSiteRes.status, 200);
  assert.equal(await ownSiteRes.text(), "r2:rotund/rotund.png");

  // Cross-site host is blocked with 404
  const crossSiteRes = await edge.fetch(
    new Request("https://rotund.org/asset/site/steve/steve.png"),
  );
  assert.equal(crossSiteRes.status, 404);

  // Non-site app host is blocked with 404
  const nonSiteAppRes = await edge.fetch(
    new Request("https://plow.harrhy.xyz/asset/site/steve/steve.png"),
  );
  assert.equal(nonSiteAppRes.status, 404);

  // Garden (jack) serves jack's assets only
  const jackOwnRes = await edge.fetch(
    new Request("https://harrhy.xyz/asset/site/jack/og.png"),
  );
  assert.equal(jackOwnRes.status, 200);
  const jackCrossRes = await edge.fetch(
    new Request("https://harrhy.xyz/asset/site/steve/steve.png"),
  );
  assert.equal(jackCrossRes.status, 404);

  // Standalone Ref serves jack's assets only
  const refOwnRes = await edge.fetch(
    new Request("https://ref.harrhy.xyz/asset/site/jack/og.png"),
  );
  assert.equal(refOwnRes.status, 200);
  const refCrossRes = await edge.fetch(
    new Request("https://ref.harrhy.xyz/asset/site/steve/steve.png"),
  );
  assert.equal(refCrossRes.status, 404);

  // TeaCMS Studio serves assets for any known site (editor/preview)
  const studioRes = await edge.fetch(
    new Request("https://teacms.harrhy.xyz/asset/site/steve/steve.png"),
  );
  assert.equal(studioRes.status, 200);
});
