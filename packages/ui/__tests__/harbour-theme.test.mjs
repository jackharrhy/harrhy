import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "remix/component";
import { renderToString } from "remix/component/server";
import { harbourTheme, themeRoot, themeStyles } from "../theme.ts";

test("harbourTheme enforces sharp 0px edges, zero shadows, and OKLCH harbour palette", async () => {
  assert.equal(harbourTheme.colorScheme, "light");
  assert.equal(harbourTheme.controlRadius, "0");
  assert.equal(harbourTheme.panelRadius, "0");
  assert.equal(harbourTheme.popupRadius, "0");
  assert.equal(harbourTheme.optionRadius, "0");
  assert.equal(harbourTheme.overlayShadow, "none");
  assert.equal(harbourTheme.buttonShadow, "none");
  assert.match(harbourTheme.accent, /^oklch\(/);

  const html = await renderToString(
    createElement(
      "div",
      { mix: [themeStyles(harbourTheme), themeRoot] },
      "Silicon Harbour",
    ),
  );
  assert.ok(html.includes("Silicon Harbour"));
  assert.ok(html.includes("--hui-control-radius: 0"));
  assert.ok(html.includes("--hui-panel-radius: 0"));
});
