import assert from "node:assert/strict";
import test from "node:test";
import { resolveHostTarget } from "../src/host-routing.ts";
import { createUiShowcaseRouter } from "../src/routers/ui-showcase.tsx";
import { SHOWCASE_COMPONENTS } from "../src/views/ui-showcase/index.tsx";

test("Hub UI Showcase routes ui.* host and renders overview, tokens, individual components, redirects, llms.txt & prototypes", async () => {
  assert.deepEqual(resolveHostTarget(new URL("http://ui.localhost:4200/")), {
    app: "ui",
  });
  assert.deepEqual(
    resolveHostTarget(new URL("https://ui.harrhy.xyz/components/dialog")),
    { app: "ui" },
  );

  const router = createUiShowcaseRouter();

  // Root renders Overview gallery (200) without KPI stat boxes, with ThemePickerIsland & llms.txt
  const rootRes = await router.fetch(new Request("http://ui.localhost:4200/"));
  assert.equal(rootRes.status, 200);
  const rootHtml = await rootRes.text();
  assert.ok(rootHtml.includes("@harrhy/ui"));
  assert.ok(rootHtml.includes("/llms.txt"));
  assert.ok(rootHtml.includes("/catalog.json"));
  assert.ok(rootHtml.includes("Copy prompt"));
  assert.ok(rootHtml.includes("ThemePickerIsland"));
  assert.ok(rootHtml.includes("/components/button"));
  assert.ok(rootHtml.includes("/components/dialog"));
  assert.equal(rootHtml.includes("Subpath Exports"), false);

  // /llms.txt returns plain text referencing @harrhy/ui/tooltip, individual pages, and all 8 themes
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
  assert.ok(llmsText.includes("/components/dialog"));

  // /catalog.json returns structured JSON with 28 entries and 8 themes
  const catalogRes = await router.fetch(
    new Request("http://ui.localhost:4200/catalog.json"),
  );
  assert.equal(catalogRes.status, 200);
  const catalog = (await catalogRes.json()) as {
    name: string;
    origin: string;
    llmsTxt: string;
    themes: Array<{ id: string; description: string }>;
    entries: Array<{ id: string; importPath: string }>;
  };
  assert.equal(catalog.name, "@harrhy/ui");
  assert.equal(catalog.entries.length, 28);
  assert.equal(catalog.themes.length, 8);
  assert.ok(catalog.themes.some((t) => t.id === "sluggers"));
  const graphite = catalog.themes.find((t) => t.id === "graphite");
  assert.ok(graphite);
  assert.equal(graphite.description.toLowerCase().includes("dark"), false);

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

  // Every individual component page renders cleanly (200) with zero serialization errors
  for (const comp of SHOWCASE_COMPONENTS) {
    const res = await router.fetch(
      new Request(
        `http://ui.localhost:4200/components/${comp.slug}?theme=harbour&density=compact`,
      ),
    );
    assert.equal(
      res.status,
      200,
      `Expected /components/${comp.slug} to return 200`,
    );
    const html = await res.text();
    assert.ok(
      html.includes("Usage &amp; Import"),
      `Expected /components/${comp.slug} to include Usage & Import disclosure`,
    );
    assert.ok(
      html.includes("Props &amp; TypeScript API"),
      `Expected /components/${comp.slug} to include Props & TypeScript API disclosure`,
    );
    assert.ok(
      html.includes("Source ↗"),
      `Expected /components/${comp.slug} to include Source link`,
    );
  }

  // Spot-check specific interactive client islands & accessible labels
  const dialogHtml = await (
    await router.fetch(
      new Request("http://ui.localhost:4200/components/dialog"),
    )
  ).text();
  assert.ok(dialogHtml.includes("DialogDemoIsland"));
  assert.ok(dialogHtml.includes("Open Dialog"));

  const checkboxHtml = await (
    await router.fetch(
      new Request("http://ui.localhost:4200/components/checkbox"),
    )
  ).text();
  assert.ok(checkboxHtml.includes("Verified organization member"));

  const rangeHtml = await (
    await router.fetch(new Request("http://ui.localhost:4200/components/range"))
  ).text();
  assert.ok(rangeHtml.includes("RangeDemoIsland"));
  assert.ok(rangeHtml.includes("Rate limit threshold"));

  const selectHtml = await (
    await router.fetch(
      new Request("http://ui.localhost:4200/components/select"),
    )
  ).text();
  assert.ok(selectHtml.includes("SelectDemoIsland"));

  const toastHtml = await (
    await router.fetch(new Request("http://ui.localhost:4200/components/toast"))
  ).text();
  assert.ok(toastHtml.includes("ToastDemoIsland"));

  // Legacy group redirects preserve query params
  const legacyRedirects: ReadonlyArray<readonly [string, string]> = [
    ["/components/tokens", "/tokens"],
    ["/components/actions", "/components/button"],
    ["/components/forms", "/components/input"],
    ["/components/overlays", "/components/dialog"],
    ["/components/feedback", "/components/badge"],
    ["/components/layout", "/components/table"],
    ["/components/data", "/components/code-block"],
    ["/primitives/buttons", "/components/button"],
    ["/primitives/forms", "/components/input"],
    ["/primitives/feedback", "/components/badge"],
    ["/primitives/tables", "/components/table"],
    ["/primitives/analytics", "/components/analytics"],
    ["/primitives/code", "/components/code-block"],
  ];

  for (const [from, to] of legacyRedirects) {
    const res = await router.fetch(
      new Request(
        `http://ui.localhost:4200${from}?theme=harbour&density=standard`,
      ),
    );
    assert.equal(res.status, 302, `Expected ${from} to redirect 302`);
    assert.equal(
      res.headers.get("Location"),
      `http://ui.localhost:4200${to}?theme=harbour&density=standard`,
    );
  }

  // Unknown component returns 404
  const notFoundRes = await router.fetch(
    new Request("http://ui.localhost:4200/components/does-not-exist"),
  );
  assert.equal(notFoundRes.status, 404);

  // Studio Chrome renders inside an encapsulated iframe (no BaseballField), while BaseballField has its own page
  const studioHtml = await (
    await router.fetch(
      new Request(
        "http://ui.localhost:4200/components/studio?theme=clean&density=compact",
      ),
    )
  ).text();
  assert.ok(studioHtml.includes("<iframe"));
  assert.ok(
    studioHtml.includes("/embed/studio?theme=clean&amp;density=compact") ||
      studioHtml.includes("/embed/studio?theme=clean&density=compact"),
  );
  assert.equal(studioHtml.includes("St. John's Nine"), false);

  const embedStudioRes = await router.fetch(
    new Request(
      "http://ui.localhost:4200/embed/studio?theme=clean&density=compact",
    ),
  );
  assert.equal(embedStudioRes.status, 200);
  assert.ok((await embedStudioRes.text()).includes("Studio Workspace"));

  const baseballHtml = await (
    await router.fetch(
      new Request("http://ui.localhost:4200/components/baseball"),
    )
  ).text();
  assert.ok(
    baseballHtml.includes("St. John&#39;s Nine") ||
      baseballHtml.includes("St. John's Nine"),
  );

  // Prototype pages wrap encapsulated iframes inside the showcase shell
  const protoHarbourFrame = await (
    await router.fetch(
      new Request(
        "http://ui.localhost:4200/prototypes/harbour-manage?role=superadmin&tab=overview",
      ),
    )
  ).text();
  assert.ok(protoHarbourFrame.includes("<iframe"));
  assert.ok(
    protoHarbourFrame.includes(
      "/embed/prototypes/harbour-manage?role=superadmin&amp;tab=overview",
    ) ||
      protoHarbourFrame.includes(
        "/embed/prototypes/harbour-manage?role=superadmin&tab=overview",
      ),
  );

  // Embedded Silicon Harbour /manage prototype renders Review Queue, Entities Edit drawer, and Org Portal
  const harbourDash = await router.fetch(
    new Request(
      "http://ui.localhost:4200/embed/prototypes/harbour-manage?role=superadmin&tab=overview",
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
      "http://ui.localhost:4200/embed/prototypes/harbour-manage?role=superadmin&tab=entities&edit=company-colab",
    ),
  );
  assert.equal(harbourEdit.status, 200);
  const editHtml = await harbourEdit.text();
  assert.ok(editHtml.includes("Edit CoLab Software"));

  const harbourAccess = await router.fetch(
    new Request(
      "http://ui.localhost:4200/embed/prototypes/harbour-manage?role=superadmin&tab=access",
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
      "http://ui.localhost:4200/embed/prototypes/harbour-manage?role=org-admin&tab=members",
    ),
  );
  assert.equal(orgAdminRes.status, 200);
  const orgAdminHtml = await orgAdminRes.text();
  assert.ok(orgAdminHtml.includes("Acme Org Member Companies"));
  assert.equal(orgAdminHtml.includes("Analytics"), false);

  // Org Moderator sees Review Queue only (no Member Companies, Profile, Team)
  const modRes = await router.fetch(
    new Request(
      "http://ui.localhost:4200/embed/prototypes/harbour-manage?role=org-mod",
    ),
  );
  assert.equal(modRes.status, 200);
  const modHtml = await modRes.text();
  assert.ok(modHtml.includes("Review Queue"));
  assert.equal(modHtml.includes("Member Companies"), false);
  assert.equal(modHtml.includes("Team"), false);

  // TeaCMS & Telemetry prototype wrappers + embeds render cleanly
  const teacmsRes = await router.fetch(
    new Request("http://ui.localhost:4200/prototypes/teacms"),
  );
  assert.equal(teacmsRes.status, 200);
  assert.ok((await teacmsRes.text()).includes("/embed/prototypes/teacms"));

  const embedTeacmsRes = await router.fetch(
    new Request("http://ui.localhost:4200/embed/prototypes/teacms"),
  );
  assert.equal(embedTeacmsRes.status, 200);
  assert.ok((await embedTeacmsRes.text()).includes("TeaCMS Studio"));

  const telemetryRes = await router.fetch(
    new Request("http://ui.localhost:4200/prototypes/telemetry"),
  );
  assert.equal(telemetryRes.status, 200);
  assert.ok(
    (await telemetryRes.text()).includes("/embed/prototypes/telemetry"),
  );

  const embedTelemetryRes = await router.fetch(
    new Request("http://ui.localhost:4200/embed/prototypes/telemetry"),
  );
  assert.equal(embedTelemetryRes.status, 200);
  assert.ok((await embedTelemetryRes.text()).includes("Telemetry Studio"));
});
