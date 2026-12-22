import assert from "node:assert/strict";
import test from "node:test";
import { cleanTheme, plowTheme } from "../theme.ts";

test("plowTheme is a dark night-slate theme layered on cleanTheme", () => {
  assert.equal(plowTheme.colorScheme, "dark");
  assert.equal(plowTheme.accent, "#60a5fa");
  assert.equal(plowTheme.canvas, "#0b1220");
  assert.notEqual(plowTheme.ink, plowTheme.canvas);
  assert.equal(plowTheme.fontMono, cleanTheme.fontMono, "unset tokens inherit");
});
