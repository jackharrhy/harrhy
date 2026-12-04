import assert from "node:assert/strict";
import test from "node:test";
import {
  TEACMSPAGE_INITIAL_STATE,
  transitionTeaCMSPage,
  type TeaCMSPageEvent,
  type TeaCMSPageState,
} from "../src/page-visibility.machine.gen.ts";

test("Lean-generated TeaCMSPage machine enforces mirror visibility and absorbing delete", () => {
  const s0: TeaCMSPageState = TEACMSPAGE_INITIAL_STATE;
  const ev: TeaCMSPageEvent = "publish_public";
  assert.equal(transitionTeaCMSPage(s0, ev), "published_public");
  assert.equal(
    transitionTeaCMSPage("published_public", "unpublish_to_private"),
    "draft_private",
  );
  assert.equal(transitionTeaCMSPage("draft_private", "delete"), "deleted");
  assert.equal(transitionTeaCMSPage("deleted", "publish_public"), null);
});
