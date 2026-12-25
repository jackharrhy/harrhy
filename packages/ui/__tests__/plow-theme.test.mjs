import assert from "node:assert/strict";
import test from "node:test";
import { cleanTheme, plowTheme } from "../src/theme.ts";

test("plowTheme is a square-cornered light theme layered on cleanTheme", () => {
  assert.equal(plowTheme.colorScheme, "light");
  assert.equal(plowTheme.accent, "#1d4ed8");
  assert.equal(plowTheme.panelRadius, "0");
  assert.notEqual(plowTheme.ink, plowTheme.canvas);
  assert.equal(plowTheme.fontMono, cleanTheme.fontMono, "unset tokens inherit");
});
