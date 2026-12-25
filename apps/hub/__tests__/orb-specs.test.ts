import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { HUB_ORB_CLASSES, ORB_SCHEDULES } from "../src/orbs/orb-specs.gen.ts";

/** Enough JSONC for wrangler.jsonc: line comments and trailing commas. */
function readJsonc(path: string): unknown {
  const text = readFileSync(path, "utf8")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/,(\s*[}\]])/g, "$1");
  return JSON.parse(text);
}

const wrangler = readJsonc(
  new URL("../wrangler.jsonc", import.meta.url).pathname,
) as {
  durable_objects: { bindings: { name: string; class_name: string }[] };
  migrations: {
    tag: string;
    new_sqlite_classes?: string[];
    new_classes?: string[];
    renamed_classes?: { from: string; to: string }[];
    deleted_classes?: string[];
  }[];
};

test("wrangler.jsonc binds exactly the Orbs declared in Lean", () => {
  const declared = HUB_ORB_CLASSES.map(
    (o) => `${o.binding}=${o.className}`,
  ).toSorted();
  const bound = wrangler.durable_objects.bindings
    .map((b) => `${b.name}=${b.class_name}`)
    .toSorted();
  assert.deepEqual(bound, declared);
});

test("replaying the migrations leaves exactly the declared Orb classes", () => {
  const live = new Set<string>();
  for (const m of wrangler.migrations) {
    for (const c of [...(m.new_sqlite_classes ?? []), ...(m.new_classes ?? [])])
      live.add(c);
    for (const r of m.renamed_classes ?? []) {
      assert.ok(live.delete(r.from), `${m.tag} renames unknown ${r.from}`);
      live.add(r.to);
    }
    for (const c of m.deleted_classes ?? [])
      assert.ok(live.delete(c), `${m.tag} deletes unknown ${c}`);
  }
  assert.deepEqual(
    [...live].toSorted(),
    HUB_ORB_CLASSES.map((o) => o.className).toSorted(),
  );
});

test("each ScheduledOrb ticks at its fastest job", () => {
  for (const [name, s] of Object.entries(ORB_SCHEDULES)) {
    assert.equal(s.tickMs, Math.min(...Object.values(s.jobs)), name);
  }
});
