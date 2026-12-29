import { readFile } from "node:fs/promises";
import * as assert from "remix/assert";
import { createTestServer } from "remix/node-fetch-server/test";
import { it, type TestContext } from "remix/test";
import { setup } from "./plow-fixture.ts";

// The built client (`pnpm run build`); Wrangler serves it in production.
const ASSETS = new URL("../dist/client/", import.meta.url);

const nominatim = (async () =>
  Response.json([
    {
      display_name:
        "Water Street, Downtown, St. John's, Newfoundland and Labrador, Canada",
      lat: "47.56",
      lon: "-52.71",
    },
  ])) as unknown as typeof fetch;

/**
 * Serves the plow router plus the built client, and opens a page that can't
 * reach anything else: map tiles and fonts are refused, and the map style is an
 * empty one so the map still loads.
 */
async function openMap(
  t: TestContext,
  router: { fetch(r: Request): Promise<Response> },
) {
  const server = await createTestServer(async (request) => {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith("/assets/")) return router.fetch(request);
    const body = await readFile(new URL(`.${pathname}`, ASSETS)).catch(
      () => null,
    );
    return body
      ? new Response(body, { headers: { "Content-Type": "text/javascript" } })
      : new Response("Not found", { status: 404 });
  });
  const page = await t.serve(server);
  await page.route(
    (url: URL) => !url.href.startsWith(server.baseUrl),
    (route: {
      request(): { url(): string };
      fulfill(options: { json: unknown }): Promise<void>;
      abort(): Promise<void>;
    }) =>
      route.request().url().includes("/styles/")
        ? route.fulfill({ json: { version: 8, sources: {}, layers: [] } })
        : route.abort(),
  );
  return page;
}

it("the map page boots offline, lists live vehicles, and finds an address", async (t) => {
  const { router, store } = await setup(null, nominatim);
  const now = Date.now();
  await store.ingestLive(
    "st_johns",
    [
      {
        vehicleId: "1",
        description: "Plow 1",
        vehicleType: "SA PLOW TRUCK",
        lng: -52.71,
        lat: 47.56,
        bearing: 0,
        speed: null,
        observedAt: now,
      },
      {
        vehicleId: "2",
        description: "Plow 2",
        vehicleType: "SA PLOW TRUCK",
        lng: -52.7395,
        lat: 47.5473,
        bearing: 0,
        speed: null,
        observedAt: now,
      },
    ],
    now,
  );
  const page = await openMap(t, router);
  const errors: string[] = [];
  page.on("pageerror", (error: Error) => errors.push(error.message));

  await page.goto("/?signup=check_email");
  await page.getByText("1 on the road · 1 parked").waitFor();
  assert.equal(
    await page.locator("#plow-menu-toggle").getAttribute("aria-expanded"),
    "true",
    "coming back from the signup form opens the menu",
  );

  await page.getByLabel("Search an address").fill("water street");
  await page.getByLabel("Search an address").press("Enter");
  const result = page.getByRole("button", {
    name: "Water Street, Downtown, St. John's",
  });
  await result.waitFor();
  await page
    .locator("#plow-search-results")
    .getByText(/^Search by Nominatim/)
    .waitFor();
  await result.click();
  assert.equal(
    await page.getByLabel("Search an address").inputValue(),
    "Water Street, Downtown, St. John's",
  );
  assert.equal(await page.locator("#plow-search-results li").count(), 0);
  assert.deepEqual(errors, []);
});

it("restores open camera windows once the map loads", async (t) => {
  const { router } = await setup();
  const page = await openMap(t, router);
  await page.addInitScript(() =>
    localStorage.setItem(
      "plow:camera-windows",
      JSON.stringify([{ id: "nl511:7", lng: -52.72, lat: 47.57, z: 12, w: 0 }]),
    ),
  );
  await page.goto("/");
  const win = page.getByRole("region", { name: "Foxtrap Route 1 camera" });
  await win.waitFor();
  assert.match((await win.getAttribute("style")) ?? "", /scale\(/);
  await win.getByRole("button", { name: "Close Foxtrap Route 1" }).click();
  await win.waitFor({ state: "detached" });
  assert.equal(
    await page.evaluate(() => localStorage.getItem("plow:camera-windows")),
    "[]",
  );
});
