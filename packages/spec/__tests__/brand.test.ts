import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { BRANDS, SITE_BRAND_IDS, SITE_BRANDS } from "../src/brand.ts";
import { ORB_CATALOG } from "../src/orb-catalog.gen.ts";

test("brand ids and site subdomains are unique and well-formed", () => {
  assert.equal(new Set(SITE_BRAND_IDS).size, SITE_BRAND_IDS.length);
  assert.deepEqual(Object.keys(SITE_BRANDS), [...SITE_BRAND_IDS]);

  const subdomains: string[] = [];
  const customDomains: string[] = [];
  for (const id of SITE_BRAND_IDS) {
    const b = SITE_BRANDS[id];
    assert.ok(b, `missing site brand ${id}`);
    assert.deepEqual(BRANDS[id], b);
    if (b.subdomain) subdomains.push(b.subdomain);
    if (b.customDomain) customDomains.push(b.customDomain);
  }
  assert.equal(
    new Set(subdomains).size,
    subdomains.length,
    "duplicate site brand subdomains",
  );
  assert.equal(
    new Set(customDomains).size,
    customDomains.length,
    "duplicate site brand customDomains",
  );

  for (const [id, b] of Object.entries(BRANDS)) {
    assert.ok(b.emoji.length > 0, `${id} missing emoji`);
    assert.match(b.color, /^#[0-9a-f]{6}$/, `${id} invalid color ${b.color}`);
  }
});

test("every topology node and Orb in formal/ir.gen.json has a brand", () => {
  const irPath = resolve(import.meta.dirname, "../../../formal/ir.gen.json");
  const ir = JSON.parse(readFileSync(irPath, "utf8")) as {
    topology: { nodes: ReadonlyArray<{ id: string }> };
  };

  for (const node of ir.topology.nodes) {
    assert.ok(
      BRANDS[node.id],
      `topology node ${node.id} is missing a BRANDS entry`,
    );
  }
  for (const orb of ORB_CATALOG) {
    assert.ok(
      BRANDS[orb.nodeId],
      `orb ${orb.nodeId} is missing a BRANDS entry`,
    );
  }
});
