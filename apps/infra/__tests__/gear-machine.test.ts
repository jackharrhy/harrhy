import assert from "node:assert/strict";
import test from "node:test";
import { MACHINE_DRT_SUITES } from "@harrhy/spec/drt";
import {
  TELEMETRYGEAR_INITIAL_STATE,
  transitionTelemetryGear,
  type TelemetryGearEvent,
  type TelemetryGearState,
} from "../src/gear.machine.gen.ts";

test("Lean-generated TelemetryGear machine matches 100% of MACHINE_DRT_SUITES and forces auto_brake to shed", () => {
  const s0: TelemetryGearState = TELEMETRYGEAR_INITIAL_STATE;
  const ev: TelemetryGearEvent = "auto_brake";
  assert.equal(transitionTelemetryGear(s0, ev), "shed");
  const suite = MACHINE_DRT_SUITES.find((s) => s.machine === "TelemetryGear")!;
  assert.ok(suite.vectors.length > 0);
  for (const v of suite.vectors) {
    assert.equal(
      transitionTelemetryGear(
        v.state as TelemetryGearState,
        v.event as TelemetryGearEvent,
      ),
      v.expected,
    );
  }
});
