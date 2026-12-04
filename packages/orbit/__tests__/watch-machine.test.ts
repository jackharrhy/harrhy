import assert from "node:assert/strict";
import test from "node:test";
import {
  ORBITWATCH_INITIAL_STATE,
  transitionOrbitWatch,
  type OrbitWatchEvent,
  type OrbitWatchState,
} from "../src/watch.machine.gen.ts";

test("Lean-generated OrbitWatch machine enforces coalescing and absorbing close/retire", () => {
  const s0: OrbitWatchState = ORBITWATCH_INITIAL_STATE;
  const ev: OrbitWatchEvent = "wake";
  assert.equal(transitionOrbitWatch(s0, ev), "delivering");
  assert.equal(transitionOrbitWatch("delivering", "wake"), "dirty_delivering");
  assert.equal(
    transitionOrbitWatch("dirty_delivering", "ack_ok"),
    "delivering",
  );
  assert.equal(transitionOrbitWatch("delivering", "ack_err"), "retired");
  assert.equal(transitionOrbitWatch("retired", "wake"), null);
  assert.equal(transitionOrbitWatch("closed", "wake"), null);
});
