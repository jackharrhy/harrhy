import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { batch, computed, effect, signal } from "../src/signal.ts";

describe("@harrhy/orbit/signal", () => {
  it("tracks signal reads, deduplicates equal writes, and runs cleanups", () => {
    const count = signal(0);
    const seen: number[] = [];
    let cleanups = 0;

    const dispose = effect(() => {
      seen.push(count.get());
      return () => {
        cleanups++;
      };
    });

    assert.deepEqual(seen, [0]);
    assert.equal(cleanups, 0);

    count.set(0);
    assert.deepEqual(seen, [0]);

    count.set(1);
    count.update((n) => n + 1);
    assert.deepEqual(seen, [0, 1, 2]);
    assert.equal(cleanups, 2);

    dispose();
    assert.equal(cleanups, 3);
    count.set(99);
    assert.deepEqual(seen, [0, 1, 2]);
  });

  it("derives lazy computed values and coalesces batched updates", () => {
    const a = signal(2);
    const b = signal(3);
    let computeRuns = 0;
    const sum = computed(() => {
      computeRuns++;
      return a.get() + b.get();
    });

    assert.equal(computeRuns, 0);
    assert.equal(sum.peek(), 5);
    assert.equal(computeRuns, 1);

    const observed: number[] = [];
    const dispose = effect(() => {
      observed.push(sum.get());
    });
    assert.deepEqual(observed, [5]);

    batch(() => {
      a.set(10);
      b.set(20);
    });
    assert.deepEqual(observed, [5, 30]);
    dispose();
  });

  it("supports direct subscriptions without tracking and coalesces in batch()", () => {
    const deg = signal(-0.9);
    const values: number[] = [];
    const unsub = deg.subscribe((v) => values.push(v));

    deg.set(4.5);
    deg.set(4.5);
    deg.set(0);
    batch(() => {
      deg.set(1);
      deg.set(2);
      deg.set(3);
    });
    unsub();
    deg.set(12);

    assert.deepEqual(values, [4.5, 0, 3]);
  });
});
