import assert from "node:assert/strict";
import test from "node:test";
import {
  TELEMETRYGEAR_INITIAL_STATE,
  transitionTelemetryGear,
  type TelemetryGearEvent,
  type TelemetryGearState,
} from "../src/gear.machine.gen.ts";

test("Lean-generated TelemetryGear machine forces auto_brake to shed from every gear", () => {
  const s0: TelemetryGearState = TELEMETRYGEAR_INITIAL_STATE;
  const ev: TelemetryGearEvent = "auto_brake";
  assert.equal(transitionTelemetryGear(s0, ev), "shed");
  for (const gear of [
    "sneeze",
    "cruise",
    "eco",
    "shed",
  ] satisfies TelemetryGearState[]) {
    assert.equal(transitionTelemetryGear(gear, "auto_brake"), "shed");
  }
});
