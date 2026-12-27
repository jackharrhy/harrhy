import assert from "node:assert/strict";
import test from "node:test";
import { resolveHostTarget } from "../src/host-routing.ts";
import { createUiShowcaseRouter } from "../src/routers/ui-showcase.tsx";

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
  assert.ok(accessHtml.includes("/manage/technl"));
  assert.equal(accessVisibleText.includes("did:plc:"), false);
  assert.equal(accessVisibleText.includes("entity#admin"), false);
  assert.equal(accessVisibleText.includes("manage_entities"), false);

  // techNL Admin sees the focused /manage/technl portal (Review Queue, Member Companies, Profile, Team)
  const techNlAdminRes = await router.fetch(
    new Request(
      "http://ui.localhost:4200/prototypes/harbour-manage?role=technl-admin&tab=members",
    ),
  );
  assert.equal(techNlAdminRes.status, 200);
  const techNlAdminHtml = await techNlAdminRes.text();
  assert.ok(techNlAdminHtml.includes("techNL Member Companies"));
  assert.equal(
    techNlAdminHtml.includes("Extra Site-Wide Access for techNL Admins"),
    false,
  );
  assert.equal(techNlAdminHtml.includes("Analytics"), false);

  // Moderator sees Review Queue only (no Member Companies, Profile, Team, or + New Listing)
  const modRes = await router.fetch(
    new Request(
      "http://ui.localhost:4200/prototypes/harbour-manage?role=technl-mod",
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
