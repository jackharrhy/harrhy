import assert from "node:assert/strict";
import test from "node:test";
import { resolveHostTarget } from "../src/host-routing.ts";
import { createUiShowcaseRouter } from "../src/routers/ui-showcase.tsx";

test("Hub UI Showcase routes ui.* host and renders catalog, tokens, components, llms.txt & prototypes", async () => {
  assert.deepEqual(resolveHostTarget(new URL("http://ui.localhost:4200/")), {
    app: "ui",
  });
  assert.deepEqual(
    resolveHostTarget(new URL("https://ui.harrhy.xyz/components/overlays")),
    { app: "ui" },
  );

  const router = createUiShowcaseRouter();

  // Root renders Overview & Catalog Index (200) with llms.txt link and workbench controls
  const rootRes = await router.fetch(new Request("http://ui.localhost:4200/"));
  assert.equal(rootRes.status, 200);
  const rootHtml = await rootRes.text();
  assert.ok(rootHtml.includes("@harrhy/ui Design System"));
  assert.ok(rootHtml.includes("/llms.txt"));
  assert.ok(rootHtml.includes("/catalog.json"));
  assert.ok(rootHtml.includes("Copy prompt"));

  // /llms.txt returns plain text referencing @harrhy/ui/tooltip and all 8 themes
  const llmsRes = await router.fetch(
    new Request("http://ui.localhost:4200/llms.txt"),
  );
  assert.equal(llmsRes.status, 200);
  assert.ok(
    (llmsRes.headers.get("Content-Type") ?? "").startsWith("text/plain"),
  );
  const llmsText = await llmsRes.text();
  assert.ok(llmsText.includes("@harrhy/ui/tooltip"));
  assert.ok(llmsText.includes("sluggersTheme"));
  assert.ok(llmsText.includes("harbourTheme"));
  assert.ok(llmsText.includes("graphiteTheme"));

  // /catalog.json returns structured JSON with 28 entries and 8 themes
  const catalogRes = await router.fetch(
    new Request("http://ui.localhost:4200/catalog.json"),
  );
  assert.equal(catalogRes.status, 200);
  const catalog = (await catalogRes.json()) as {
    name: string;
    origin: string;
    llmsTxt: string;
    themes: Array<{ id: string }>;
    entries: Array<{ id: string; importPath: string }>;
  };
  assert.equal(catalog.name, "@harrhy/ui");
  assert.equal(catalog.entries.length, 28);
  assert.equal(catalog.themes.length, 8);
  assert.ok(catalog.themes.some((t) => t.id === "sluggers"));

  // /tokens renders all 8 themes + density comparison + space() scale
  const tokensRes = await router.fetch(
    new Request(
      "http://ui.localhost:4200/tokens?theme=sluggers&density=standard",
    ),
  );
  assert.equal(tokensRes.status, 200);
  const tokensHtml = await tokensRes.text();
  for (const themeName of [
    "cleanTheme",
    "harbourTheme",
    "gardenTheme",
    "graphiteTheme",
    "brutalistTheme",
    "dialTheme",
    "jelloTheme",
    "sluggersTheme",
  ]) {
    assert.ok(
      tokensHtml.includes(themeName),
      `Expected /tokens to include ${themeName}`,
    );
  }
  assert.ok(tokensHtml.includes("densityOverrides.standard"));
  assert.ok(tokensHtml.includes("densityOverrides.compact"));

  // /components/tokens redirects to /tokens preserving query params
  const compTokensRes = await router.fetch(
    new Request(
      "http://ui.localhost:4200/components/tokens?theme=harbour&density=standard",
    ),
  );
  assert.equal(compTokensRes.status, 302);
  assert.equal(
    compTokensRes.headers.get("Location"),
    "http://ui.localhost:4200/tokens?theme=harbour&density=standard",
  );

  // /components/actions renders buttons, pagination & reference cards
  const actionsRes = await router.fetch(
    new Request("http://ui.localhost:4200/components/actions?theme=harbour"),
  );
  assert.equal(actionsRes.status, 200);
  const actionsHtml = await actionsRes.text();
  assert.ok(actionsHtml.includes("Primary Action"));
  assert.ok(actionsHtml.includes("harbourTheme"));
  assert.ok(actionsHtml.includes("@harrhy/ui/copy-button"));
  assert.ok(actionsHtml.includes("@harrhy/ui/pagination"));

  // /components/overlays renders @remix-run/ui 0.16 primitives
  const overlaysRes = await router.fetch(
    new Request("http://ui.localhost:4200/components/overlays"),
  );
  assert.equal(overlaysRes.status, 200);
  const overlaysHtml = await overlaysRes.text();
  assert.ok(overlaysHtml.includes("Open DialogRoot"));
  assert.ok(overlaysHtml.includes("Open Popover"));
  assert.ok(overlaysHtml.includes("Hover Tooltip"));
  assert.ok(overlaysHtml.includes("Actions Menu"));
  assert.ok(overlaysHtml.includes("How do theme tokens work?"));
  assert.ok(overlaysHtml.includes("@harrhy/ui/tooltip"));

  // Remaining component groups render cleanly (200)
  for (const group of ["forms", "feedback", "layout", "data"]) {
    const res = await router.fetch(
      new Request(`http://ui.localhost:4200/components/${group}`),
    );
    assert.equal(
      res.status,
      200,
      `Expected /components/${group} to return 200`,
    );
  }

  // Legacy /primitives/:story redirects (302) to /components/:group preserving theme/density
  const legacyRes = await router.fetch(
    new Request("http://ui.localhost:4200/primitives/buttons?theme=harbour"),
  );
  assert.equal(legacyRes.status, 302);
  assert.equal(
    legacyRes.headers.get("Location"),
    "http://ui.localhost:4200/components/actions?theme=harbour",
  );

  // Silicon Harbour /manage prototype renders Review Queue, Entities Edit drawer, and Org Portal
  const harbourDash = await router.fetch(
    new Request(
      "http://ui.localhost:4200/prototypes/harbour-manage?role=superadmin&tab=overview",
    ),
  );
  assert.equal(harbourDash.status, 200);
  const dashHtml = await harbourDash.text();
  assert.ok(dashHtml.includes("Jobs Waiting for Review"));
  assert.ok(dashHtml.includes("Sections"));
  assert.equal(dashHtml.includes("did:plc:"), false);
  assert.equal(dashHtml.includes("entity#admin"), false);

  const harbourEdit = await router.fetch(
    new Request(
      "http://ui.localhost:4200/prototypes/harbour-manage?role=superadmin&tab=entities&edit=company-colab",
    ),
  );
  assert.equal(harbourEdit.status, 200);
  const editHtml = await harbourEdit.text();
  assert.ok(editHtml.includes("Edit CoLab Software"));

  const harbourAccess = await router.fetch(
    new Request(
      "http://ui.localhost:4200/prototypes/harbour-manage?role=superadmin&tab=access",
    ),
  );
  assert.equal(harbourAccess.status, 200);
  const accessHtml = await harbourAccess.text();
  const accessVisibleText = accessHtml
    .replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<script[\s\S]*?<\/script>/g, " ")
    .replace(/<[^>]+>/g, " ");
  assert.ok(accessHtml.includes("Who has access"));
  assert.ok(accessHtml.includes("Add Access"));
  assert.ok(accessHtml.includes("Acme Org"));
  assert.equal(accessVisibleText.includes("did:plc:"), false);
  assert.equal(accessVisibleText.includes("entity#admin"), false);
  assert.equal(accessVisibleText.includes("manage_entities"), false);

  // Org Admin sees the focused Acme Org portal (Review Queue, Member Companies, Profile, Team)
  const orgAdminRes = await router.fetch(
    new Request(
      "http://ui.localhost:4200/prototypes/harbour-manage?role=org-admin&tab=members",
    ),
  );
  assert.equal(orgAdminRes.status, 200);
  const orgAdminHtml = await orgAdminRes.text();
  assert.ok(orgAdminHtml.includes("Acme Org Member Companies"));
  assert.equal(orgAdminHtml.includes("Analytics"), false);

  // Org Moderator sees Review Queue only (no Member Companies, Profile, Team)
  const modRes = await router.fetch(
    new Request(
      "http://ui.localhost:4200/prototypes/harbour-manage?role=org-mod",
    ),
  );
  assert.equal(modRes.status, 200);
  const modHtml = await modRes.text();
  assert.ok(modHtml.includes("Review Queue"));
  assert.equal(modHtml.includes("Member Companies"), false);
  assert.equal(modHtml.includes("Team"), false);

  // TeaCMS & Telemetry prototypes render cleanly
  const teacmsRes = await router.fetch(
    new Request("http://ui.localhost:4200/prototypes/teacms"),
  );
  assert.equal(teacmsRes.status, 200);
  assert.ok((await teacmsRes.text()).includes("TeaCMS Studio"));

  const telemetryRes = await router.fetch(
    new Request("http://ui.localhost:4200/prototypes/telemetry"),
  );
  assert.equal(telemetryRes.status, 200);
  assert.ok((await telemetryRes.text()).includes("Telemetry Studio"));
});
