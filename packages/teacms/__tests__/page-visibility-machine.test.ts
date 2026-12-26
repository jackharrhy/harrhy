import assert from "node:assert/strict";
import test from "node:test";
import { MACHINE_DRT_SUITES } from "@harrhy/spec/drt";
import {
  TEACMSPAGE_INITIAL_STATE,
  transitionTeaCMSPage,
  type TeaCMSPageEvent,
  type TeaCMSPageState,
} from "../src/page-visibility.machine.gen.ts";

test("Lean-generated TeaCMSPage machine matches 100% of MACHINE_DRT_SUITES and enforces absorbing delete", () => {
  const s0: TeaCMSPageState = TEACMSPAGE_INITIAL_STATE;
  const ev: TeaCMSPageEvent = "publish_public";
  assert.equal(transitionTeaCMSPage(s0, ev), "published_public");
  const suite = MACHINE_DRT_SUITES.find((s) => s.machine === "TeaCMSPage")!;
  assert.ok(suite.vectors.length > 0);
  for (const v of suite.vectors) {
    assert.equal(
      transitionTeaCMSPage(
        v.state as TeaCMSPageState,
        v.event as TeaCMSPageEvent,
      ),
      v.expected,
    );
  }
});
