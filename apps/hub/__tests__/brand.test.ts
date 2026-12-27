import assert from "node:assert/strict";
import test from "node:test";
import { renderToString } from "remix/component/server";
import { BRANDS, SITE_BRAND_IDS } from "@harrhy/spec/brand";
import {
  brandHref,
  brandIdFor,
  brandOrigin,
  buildDomainSwitcherItems,
  serveBrandIcon,
} from "../src/brand.ts";
import { KNOWN_SITE_IDS } from "../src/shared/sites.ts";
import { DomainSwitcher } from "../src/views/domain-switcher.tsx";

test("every brand has an emoji and a #rrggbb colour", () => {
  for (const [id, b] of Object.entries(BRANDS)) {
    assert.match(b.color, /^#[0-9a-f]{6}$/, id);
    assert.ok(b.emoji.length > 0, id);
  }
});

test("every hub site and app has a brand", () => {
  const ids = [
    ...KNOWN_SITE_IDS.map((s) => brandIdFor("site", s)),
    ...["plow", "fourm", "lists", "siliconharbour"].map((s) =>
      brandIdFor("x", s),
    ),
    ...["api", "auth", "cms", "ui"].map((a) => brandIdFor(a)),
  ];
  for (const id of ids) {
    assert.ok(BRANDS[id], `${id} has no brand`);
    assert.ok(
      (SITE_BRAND_IDS as readonly string[]).includes(id),
      `${id} isn't a site brand`,
    );
  }
});

const asset = async (path: string) => new Response(path, { status: 200 });

test("serveBrandIcon answers favicon and Apple icon paths only", async () => {
  const fav = await serveBrandIcon("/favicon.ico", "hub:plow", asset);
  assert.equal(await fav!.text(), "/brand/hub-plow-64.png");
  const svg = await serveBrandIcon("/favicon.svg", "hub:plow", asset);
  assert.equal(
    svg?.headers.get("Content-Type"),
    "image/svg+xml; charset=utf-8",
  );
  assert.match(await svg!.text(), new RegExp(BRANDS["hub:plow"]!.emoji));
  const apple = await serveBrandIcon(
    "/apple-touch-icon-120x120-precomposed.png",
    "hub:plow",
    asset,
  );
  assert.equal(await apple!.text(), "/brand/hub-plow-180.png");
  assert.equal(await serveBrandIcon("/robots.txt", "hub:plow", asset), null);
  assert.equal(await serveBrandIcon("/favicon.ico", "hub:nope", asset), null);
});

test("brandOrigin and brandHref derive prod and local dev URLs from Lean Brand", () => {
  const prodUrl = new URL("https://auth.harrhy.xyz/");
  const devUrl = new URL("http://auth.localhost:4200/");

  assert.equal(brandOrigin("hub:jack", prodUrl), "https://harrhy.xyz");
  assert.equal(brandOrigin("hub:jack", devUrl), "http://localhost:4200");
  assert.equal(brandOrigin("app:cms", prodUrl), "https://teacms.harrhy.xyz");
  assert.equal(brandOrigin("app:cms", devUrl), "http://teacms.localhost:4200");
  assert.equal(brandOrigin("infra", prodUrl), "https://infra.harrhy.xyz");
  assert.equal(
    brandHref("hub:siliconharbour", prodUrl, { manage: true }),
    "https://siliconharbour.dev/manage",
  );
  assert.equal(
    brandHref("hub:siliconharbour", devUrl, { manage: true }),
    "http://siliconharbour.localhost:4200/manage",
  );
  assert.equal(
    brandHref("hub:lists", prodUrl, { manage: true }),
    "https://lists.harrhy.xyz/manage",
  );
  assert.equal(
    brandHref("hub:plow", devUrl, { manage: true }),
    "http://plow.localhost:4200/manage",
  );
});

test("DomainSwitcher renders current domain and Lean Brand switcher menu when enabled", async () => {
  const prodUrl = new URL("https://plow.harrhy.xyz/manage");
  const items = buildDomainSwitcherItems(prodUrl, { currentId: "hub:plow" });
  assert.ok(items.length >= 8);
  assert.equal(items.find((i) => i.id === "hub:plow")?.current, true);
  assert.equal(
    items.find((i) => i.id === "infra")?.href,
    "https://infra.harrhy.xyz",
  );

  const enabledHtml = await renderToString(
    DomainSwitcher({
      props: {
        currentId: "hub:plow",
        requestUrl: prodUrl,
        enabled: true,
        homeHref: "/manage",
      },
    } as never)(),
  );
  assert.match(enabledHtml, /data-hui-domain-switcher/);
  assert.match(enabledHtml, /plow\.harrhy\.xyz/);
  assert.match(enabledHtml, /https:\/\/infra\.harrhy\.xyz/);
  assert.match(enabledHtml, /https:\/\/lists\.harrhy\.xyz\/manage/);

  const disabledHtml = await renderToString(
    DomainSwitcher({
      props: {
        currentId: "hub:plow",
        requestUrl: prodUrl,
        enabled: false,
        homeHref: "/manage",
      },
    } as never)(),
  );
  assert.doesNotMatch(disabledHtml, /data-hui-domain-switcher/);
  assert.match(disabledHtml, /plow\.harrhy\.xyz/);
});
