import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "remix/component";
import { renderToString } from "remix/component/server";
import {
  harbourTheme,
  parseSiteThemeTokens,
  resolveSiteTheme,
  siteThemeCssVars,
  themeRoot,
  themeStyles,
} from "../src/theme.ts";

test("SiteThemeTokens parses safely, rejects unsafe colors, and emits canonical CSS vars", () => {
  const parsed = parseSiteThemeTokens(
    JSON.stringify({
      preset: "paper",
      accent: "oklch(0.49 0.20 266)",
      canvas: "javascript:alert(1)",
      fontPair: "editorial",
      radius: "4px",
      borders: "crisp",
      density: "airy",
    }),
  );
  assert.equal(parsed.preset, "paper");
  assert.equal(parsed.accent, "oklch(0.49 0.20 266)");
  assert.equal(parsed.canvas, undefined);
  assert.equal(parsed.fontPair, "editorial");
  assert.equal(parsed.radius, "4px");
  assert.equal(parsed.borders, "crisp");
  assert.equal(parsed.density, "airy");

  const resolved = resolveSiteTheme(parsed);
  assert.equal(resolved.accent, "oklch(0.49 0.20 266)");
  assert.equal(resolved.controlRadius, "4px");

  const vars = siteThemeCssVars(parsed);
  assert.equal(vars["--site-accent"], "oklch(0.49 0.20 266)");
  assert.equal(vars["--hui-accent"], "oklch(0.49 0.20 266)");
  assert.equal(vars["--site-radius"], "4px");
  assert.equal(vars["--site-density"], "1.2");
});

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
