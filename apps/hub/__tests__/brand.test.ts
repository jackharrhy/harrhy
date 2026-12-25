import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { BRANDS, SITE_BRAND_IDS } from "../src/brand.gen.ts";
import { brandIdFor, brandSlug, serveBrandIcon } from "../src/brand.ts";
import { KNOWN_SITE_IDS } from "../src/shared/sites.ts";

test("every brand has an emoji and a #rrggbb colour", () => {
  for (const [id, b] of Object.entries(BRANDS)) {
    assert.match(b.color, /^#[0-9a-f]{6}$/, id);
    assert.ok(b.emoji.length > 0, id);
  }
});

test("every hub site and app has a brand and rendered home-screen icons", () => {
  const ids = [
    ...KNOWN_SITE_IDS.map((s) => brandIdFor("site", s)),
    ...["plow", "fourm", "lists", "siliconharbour"].map((s) =>
      brandIdFor("x", s),
    ),
    ...["auth", "cms", "ui"].map((a) => brandIdFor(a)),
  ];
  for (const id of ids) {
    assert.ok(BRANDS[id], `${id} has no brand`);
    assert.ok(
      (SITE_BRAND_IDS as readonly string[]).includes(id),
      `${id} isn't a site brand`,
    );
  }
  for (const id of SITE_BRAND_IDS)
    for (const size of [64, 180, 512])
      assert.ok(
        existsSync(
          new URL(
            id === "telemetry"
              ? `../../telemetry/public/brand/telemetry-${size}.png`
              : `../public/brand/${brandSlug(id)}-${size}.png`,
            import.meta.url,
          ),
        ),
        `${id} ${size}px icon missing; run \`pnpm brand\` and Render icons`,
      );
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
