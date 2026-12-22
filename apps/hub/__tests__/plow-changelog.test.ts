import assert from "node:assert/strict";
import test from "node:test";

import {
  PLOW_CHANGELOG,
  parseChangelog,
  parseInline,
} from "../src/plow/changelog.ts";

test("changelog parses into dated entries with inline bold and links", () => {
  const entries = parseChangelog(PLOW_CHANGELOG);
  assert.ok(entries.length >= 15);
  assert.match(entries[0]!.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(entries.every((e) => e.title && e.paragraphs.length > 0));

  assert.deepEqual(
    parseInline("A **big** fix. [View changes](https://example.com/x)"),
    [
      { text: "A " },
      { strong: "big" },
      { text: " fix. " },
      { link: "View changes", href: "https://example.com/x" },
    ],
  );
  assert.deepEqual(parseInline("[bad](javascript:alert(1))"), [
    { text: "[bad](javascript:alert(1))" },
  ]);
});
