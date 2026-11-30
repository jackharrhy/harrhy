import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const origin = process.env.HARRHY_CLANK_LAB_ORIGIN ?? "http://127.0.0.1:18263";
const build = process.env.HARRHY_CLANK_LAB_BUILD ?? ".build";
const { chromium } = await import(
  pathToFileURL(resolve(build, "node_modules/playwright/index.mjs")).href
);
const browser = await chromium.launch({
  executablePath: process.env.HARRHY_CLANK_LAB_CHROME,
});
try {
  const page = await browser.newPage({
    viewport: { width: 1360, height: 900 },
  });
  const errors = [];
  const external = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", async (route) => {
    if (new URL(route.request().url()).origin === origin)
      await route.continue();
    else {
      external.push(route.request().url());
      await route.abort();
    }
  });
  await page.goto(origin);
  assert.equal(await page.evaluate(() => crossOriginIsolated), true);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const trace = page.getByRole("log", { name: "Scenario trace" });
  const boot = page.locator(".boot [role=status]");
  const progress = page.getByRole("status", { name: "Scenario progress" });
  const provider = (id) =>
    page.getByRole("region", { name: `Provider ${id} stream` });
  try {
    await button("Start lab").click();
    await boot
      .filter({ hasText: /^Ready$|failed/i })
      .waitFor({ timeout: 125_000 });
    assert.equal(await boot.textContent(), "Ready");
    assert.equal(await page.getByText("Link up", { exact: true }).count(), 3);
    await button("Run stream scenario").click();
    await progress
      .filter({ hasText: /verified|failed/i })
      .waitFor({ timeout: 120_000 });
    assert.equal(await progress.textContent(), "Scenario verified");
    const messages = await trace.locator("li strong").allTextContents();
    let previous = -1;
    for (const title of [
      "Both provider streams active",
      "Provider 2 authority link cut",
      "Provider 2 cannot reach the authority; frames still arrive",
      "Revocation committed at authority",
      "Both provider streams stopped",
      "Provider 2 authority cable reconnected",
      "Authority reconnect confirmed; stream did not resume",
      "Guest checks complete",
    ]) {
      const next = messages.indexOf(title);
      assert.ok(
        next > previous,
        `${title} missing or out of order: ${messages.join(" / ")}`,
      );
      previous = next;
    }
    for (const [id, reason] of [
      [1, "revocation"],
      [2, "lease expiry"],
    ]) {
      const text = await provider(id).innerText();
      assert.ok(
        text.includes(`Stopped ${id === 1 ? "on" : "at"} ${reason}`),
        text,
      );
      assert.match(
        text,
        /Last enqueue \(UTC\)\s+\d\d:\d\d:\d\d\.\d{3} · #[1-9]\d*/,
      );
      assert.match(text, /Frames received\s+[1-9]\d*/);
      const [last, deadline] = await provider(id)
        .locator("time")
        .evaluateAll((nodes) => nodes.map((node) => Date.parse(node.dateTime)));
      assert.ok(
        last < deadline,
        `${id}: enqueue must precede the guest lease deadline`,
      );
    }
    assert.equal(
      messages.filter((title) => title === "Provider stopped enqueuing").length,
      2,
    );
    assert.match(await provider(2).innerText(), /Reconnect confirmed/);
    assert.equal(await page.getByRole("alert").count(), 0);
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
    if (process.env.HARRHY_CLANK_LAB_SCREENSHOTS) {
      await page.screenshot({ path: "/tmp/clank-lab-stream-desktop.png" });
      await page.setViewportSize({ width: 390, height: 844 });
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth),
        390,
      );
      await page.screenshot({
        path: "/tmp/clank-lab-stream-mobile.png",
        fullPage: true,
      });
    }
    console.log(await trace.innerText());
    console.log("Clank Lab stream smoke passed");
  } catch (error) {
    await page
      .getByRole("button", { name: /^node2\b/ })
      .click()
      .catch(() => {});
    console.error(await page.locator("main").innerText());
    throw error;
  }
} finally {
  await browser.close();
}
