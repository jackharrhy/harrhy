import assert from "node:assert/strict";
import test from "node:test";
import { resolveHostTarget } from "../src/env.ts";
import { createUiShowcaseRouter } from "../src/routers/ui-showcase.ts";

test("Hub UI Showcase routes ui.* host and renders real @harrhy/ui stories & prototypes", async () => {
  assert.deepEqual(resolveHostTarget(new URL("http://ui.localhost:4200/")), {
    app: "ui",
  });
  assert.deepEqual(
    resolveHostTarget(new URL("https://ui.harrhy.xyz/primitives/buttons")),
    { app: "ui" },
  );

  const router = createUiShowcaseRouter();

  // Root redirects to Harbour /manage prototype
  const rootRes = await router.fetch(new Request("http://ui.localhost:4200/"));
  assert.equal(rootRes.status, 302);
  assert.equal(
    rootRes.headers.get("Location"),
    "http://ui.localhost:4200/prototypes/harbour-manage",
  );

  // Real @harrhy/ui primitive story renders with chosen theme
  const primRes = await router.fetch(
    new Request("http://ui.localhost:4200/primitives/buttons?theme=harbour"),
  );
  assert.equal(primRes.status, 200);
  const primHtml = await primRes.text();
  assert.ok(primHtml.includes("Primary Action"));
  assert.ok(primHtml.includes("harbourTheme"));

  // Silicon Harbour /manage prototype renders Review Queue, Entities Edit drawer, and TechNL Partners
  const harbourDash = await router.fetch(
    new Request(
      "http://ui.localhost:4200/prototypes/harbour-manage?role=superadmin&tab=overview",
    ),
  );
  assert.equal(harbourDash.status, 200);
  const dashHtml = await harbourDash.text();
  assert.ok(dashHtml.includes("Pending Review Queue"));
  assert.ok(dashHtml.includes("Manage Collections"));

  const harbourEdit = await router.fetch(
    new Request(
      "http://ui.localhost:4200/prototypes/harbour-manage?role=superadmin&tab=entities&edit=company-colab",
    ),
  );
  assert.equal(harbourEdit.status, 200);
  const editHtml = await harbourEdit.text();
  assert.ok(editHtml.includes("Edit Entity: CoLab Software"));

  const harbourPartners = await router.fetch(
    new Request(
      "http://ui.localhost:4200/prototypes/harbour-manage?role=superadmin&tab=partners",
    ),
  );
  assert.equal(harbourPartners.status, 200);
  const partnersHtml = await harbourPartners.text();
  assert.ok(partnersHtml.includes("Site-Wide Capability Matrix"));
  assert.ok(partnersHtml.includes("techNL Member Checklist"));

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
