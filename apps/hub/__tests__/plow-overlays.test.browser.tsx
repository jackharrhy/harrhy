import * as assert from "remix/assert";
import { on, type Handle } from "remix/component";
import { describe, it } from "remix/test";
import { createOverlayRoot } from "../src/client/plow-overlay-root.tsx";

function Counter(handle: Handle) {
  let count = 0;
  return () => (
    <button
      type="button"
      mix={on("click", () => {
        count++;
        handle.update();
      })}
    >
      {count}
    </button>
  );
}

describe("overlay root", () => {
  it("renders popup content before it is attached, and unmounts it on close", async (t) => {
    const layer = document.createElement("div");
    document.body.appendChild(layer);
    t.after(() => layer.remove());
    const overlays = createOverlayRoot(layer);
    overlays.setLayer(<Counter />);
    const button = layer.querySelector("button")!;
    button.click();
    await Promise.resolve();
    overlays.setLayer(<Counter />);
    assert.equal(button.textContent, "1");

    const a = document.createElement("div");
    const b = document.createElement("div");
    const closeA = overlays.portal(a, <p>Road A</p>);
    assert.equal(
      a.textContent,
      "Road A",
      "content exists before MapLibre measures it",
    );
    const closeB = overlays.portal(b, <p>Truck B</p>);
    closeA();
    assert.equal(a.textContent, "");
    assert.equal(
      b.textContent,
      "Truck B",
      "closing one popup leaves the others",
    );
    assert.equal(
      layer.querySelector("button"),
      button,
      "the layer is not remounted",
    );
    assert.equal(button.textContent, "1");
    closeA();
    closeB();
    assert.equal(b.textContent, "");
  });
});
