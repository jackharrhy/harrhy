import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  createScratchDir,
  resolveTargetDir,
  runCommand,
} from "./lib/harness.ts";

const targetDir = resolveTargetDir();

async function walkSourceFiles(dir: string): Promise<string[]> {
  if (!existsSync(dir)) return [];
  const entries = await readdir(dir, { withFileTypes: true });
  const out: string[] = [];
  for (const entry of entries) {
    if (
      entry.name === "node_modules" ||
      entry.name === "dist" ||
      entry.name === ".git"
    ) {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await walkSourceFiles(full)));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

async function collectPackageManifests(): Promise<string[]> {
  const roots = [join(targetDir, "package.json")];
  for (const group of ["apps", "packages"]) {
    const groupDir = join(targetDir, group);
    if (!existsSync(groupDir)) continue;
    for (const entry of await readdir(groupDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const manifest = join(groupDir, entry.name, "package.json");
      if (existsSync(manifest)) roots.push(manifest);
    }
  }
  return roots;
}

async function runPublishImagesDispatch(
  image: string,
): Promise<{ readonly code: number; readonly output: string }> {
  const scratch = await createScratchDir("world-pub-");
  try {
    return await runCommand(
      process.execPath,
      ["scripts/ci/publish-images.mjs"],
      targetDir,
      {
        ...process.env,
        EVENT: "workflow_dispatch",
        IMAGE: image,
        GITHUB_OUTPUT: join(scratch, "out.txt"),
      },
    );
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

describe("Tier 1: R2.3, R2.5, R2.7 & R2.8 Workspace Retirement Coverage", () => {
  it("R2.3-T1-01: apps/gurgur, packages/gurgur-engine, and packages/gurgur-game directories are removed", () => {
    for (const dir of [
      "apps/gurgur",
      "packages/gurgur-engine",
      "packages/gurgur-game",
    ]) {
      assert.equal(
        existsSync(join(targetDir, dir)),
        false,
        `Retired workspace ${dir} must be removed`,
      );
    }
  });

  it("R2.3-T1-02: compose.yml, knip.jsonc, and README.md contain zero gurgur references", async () => {
    for (const rel of ["compose.yml", "knip.jsonc", "README.md"]) {
      const text = await readFile(join(targetDir, rel), "utf8");
      assert.equal(
        /gurgur/.test(text),
        false,
        `${rel} still references retired gurgur`,
      );
    }
  });

  it("R2.3-T1-03: vite.config.ts removes gurgur ignorePatterns and __gurgur* lint exemptions", async () => {
    const vite = await readFile(join(targetDir, "vite.config.ts"), "utf8");
    assert.equal(
      /apps\/gurgur|__gurgur/.test(vite),
      false,
      "vite.config.ts still contains gurgur exemptions",
    );
  });

  it("R2.3-T1-04: CI workflows and scripts/ci contain zero gurgur references", async () => {
    const files = [
      join(targetDir, ".github/workflows/ci.yml"),
      ...(await walkSourceFiles(join(targetDir, "scripts/ci"))),
    ];
    for (const file of files) {
      if (!existsSync(file)) continue;
      const text = await readFile(file, "utf8");
      assert.equal(
        /gurgur/.test(text),
        false,
        `${file} still references retired gurgur`,
      );
    }
  });

  it("R2.3-T1-05: pnpm-workspace.yaml and root package.json are free of gurgur references", async () => {
    for (const rel of ["pnpm-workspace.yaml", "package.json"]) {
      const text = await readFile(join(targetDir, rel), "utf8");
      assert.equal(
        /gurgur/.test(text),
        false,
        `${rel} still references retired gurgur`,
      );
    }
  });

  it("R2.5-T1-01: apps/burger and packages/burger-core directories are removed", () => {
    for (const dir of ["apps/burger", "packages/burger-core"]) {
      assert.equal(
        existsSync(join(targetDir, dir)),
        false,
        `Retired workspace ${dir} must be removed`,
      );
    }
  });

  it("R2.5-T1-02: compose.yml, knip.jsonc, and README.md contain zero burger references", async () => {
    for (const rel of ["compose.yml", "knip.jsonc", "README.md"]) {
      const text = await readFile(join(targetDir, rel), "utf8");
      assert.equal(
        /burger/.test(text),
        false,
        `${rel} still references retired burger`,
      );
    }
  });

  it("R2.5-T1-03: CI workflows and scripts/ci contain zero burger references", async () => {
    const files = [
      join(targetDir, ".github/workflows/ci.yml"),
      ...(await walkSourceFiles(join(targetDir, "scripts/ci"))),
    ];
    for (const file of files) {
      if (!existsSync(file)) continue;
      const text = await readFile(file, "utf8");
      assert.equal(
        /burger/.test(text),
        false,
        `${file} still references retired burger`,
      );
    }
  });

  it("R2.5-T1-04: scripts/ci/__tests__/*.test.mjs pass after burger/gurgur/pool/radio retirements", async () => {
    const testDir = join(targetDir, "scripts/ci/__tests__");
    const files = (await readdir(testDir))
      .filter((n) => n.endsWith(".test.mjs"))
      .map((n) => join(testDir, n));
    const res = await runCommand(
      process.execPath,
      ["--test", ...files],
      targetDir,
    );
    assert.equal(res.code, 0, `CI tests failed:\n${res.output}`);
  });

  it("R2.5-T1-05: pnpm-workspace.yaml and root package.json contain zero burger references", async () => {
    for (const rel of ["pnpm-workspace.yaml", "package.json"]) {
      const text = await readFile(join(targetDir, rel), "utf8");
      assert.equal(
        /burger/.test(text),
        false,
        `${rel} still references retired burger`,
      );
    }
  });

  it("R2.7-T1-01: apps/pool, packages/pool-protocol, and packages/pool-simulation are removed", () => {
    for (const dir of [
      "apps/pool",
      "packages/pool-protocol",
      "packages/pool-simulation",
    ]) {
      assert.equal(
        existsSync(join(targetDir, dir)),
        false,
        `Retired workspace ${dir} must be removed`,
      );
    }
  });

  it("R2.7-T1-02: packages/pool (@harrhy/pool) is retained and passes check", async () => {
    const pkgPath = join(targetDir, "packages/pool/package.json");
    assert.equal(existsSync(pkgPath), true, "packages/pool must be kept");
    const res = await runCommand(
      "pnpm",
      ["--filter", "@harrhy/pool", "run", "check"],
      targetDir,
    );
    assert.equal(res.code, 0, `@harrhy/pool check failed:\n${res.output}`);
  });

  it("R2.7-T1-03: compose.yml, knip.jsonc, and README.md drop retired pool app/packages", async () => {
    const compose = await readFile(join(targetDir, "compose.yml"), "utf8");
    assert.equal(
      /^\s*pool:\s*$/m.test(compose) || /pool-data/.test(compose),
      false,
      "compose.yml still defines pool service or volume",
    );
    const knip = await readFile(join(targetDir, "knip.jsonc"), "utf8");
    assert.equal(
      /"apps\/pool"/.test(knip),
      false,
      "knip.jsonc still lists apps/pool",
    );
    const readme = await readFile(join(targetDir, "README.md"), "utf8");
    assert.equal(
      /apps\/pool|pool-protocol|pool-simulation/.test(readme),
      false,
      "README.md still references retired pool workspaces",
    );
  });

  it("R2.7-T1-04: CI workflows and scripts/ci drop standalone pool app entries", async () => {
    const ci = await readFile(
      join(targetDir, ".github/workflows/ci.yml"),
      "utf8",
    );
    assert.equal(
      /@harrhy\/pool-app/.test(ci),
      false,
      "ci.yml still references @harrhy/pool-app",
    );
    const pub = await readFile(
      join(targetDir, "scripts/ci/publish-images.mjs"),
      "utf8",
    );
    assert.equal(
      /"pool"/.test(pub),
      false,
      "publish-images.mjs still lists standalone pool image",
    );
  });

  it("R2.7-T1-05: @harrhy/world depends on retained @harrhy/pool and passes typecheck", async () => {
    const pkg = JSON.parse(
      await readFile(join(targetDir, "apps/world/package.json"), "utf8"),
    ) as { readonly dependencies?: Record<string, string> };
    assert.ok(pkg.dependencies?.["@harrhy/pool"]);
    const res = await runCommand(
      "pnpm",
      ["--filter", "@harrhy/world", "run", "typecheck"],
      targetDir,
    );
    assert.equal(res.code, 0, `@harrhy/world typecheck failed:\n${res.output}`);
  });

  it("R2.8-T1-06: standalone apps/radio directory is removed once folded into apps/world", () => {
    assert.equal(
      existsSync(join(targetDir, "apps/radio")),
      false,
      "Retired workspace apps/radio must be removed",
    );
  });

  it("R2.8-T1-07: compose.yml, knip.jsonc, package.json, and ensure-worker-types.mjs drop apps/radio", async () => {
    for (const rel of [
      "compose.yml",
      "knip.jsonc",
      "package.json",
      "scripts/tooling/ensure-worker-types.mjs",
    ]) {
      const text = await readFile(join(targetDir, rel), "utf8");
      assert.equal(
        /apps\/radio|@harrhy\/radio|radio-data|radio:check/.test(text),
        false,
        `${rel} still references retired apps/radio`,
      );
    }
  });
});

describe("Tier 2: R2.3, R2.5, R2.7 & R2.8 Retirement Boundary Cases", () => {
  it("R2.3-T2-01: zero package.json manifests depend on @harrhy/gurgur*", async () => {
    for (const manifest of await collectPackageManifests()) {
      const text = await readFile(manifest, "utf8");
      assert.equal(
        /@harrhy\/gurgur/.test(text),
        false,
        `${manifest} still declares @harrhy/gurgur*`,
      );
    }
  });

  it("R2.3-T2-02: affected.mjs and ci.yml emit zero gurgur outputs or bun steps", async () => {
    const affected = await readFile(
      join(targetDir, "scripts/ci/affected.mjs"),
      "utf8",
    );
    assert.equal(
      /gurgur/.test(affected),
      false,
      "affected.mjs still mentions gurgur",
    );
  });

  it("R2.3-T2-03: publish-images.mjs rejects workflow_dispatch IMAGE=gurgur", async () => {
    const res = await runPublishImagesDispatch("gurgur");
    assert.notEqual(res.code, 0, "publish-images must reject retired gurgur");
    assert.match(res.output, /Choose a publishable image/);
  });

  it("R2.3-T2-04: selected-image-smoke.mjs and node-image-impact.mjs exclude gurgur", async () => {
    for (const rel of [
      "scripts/ci/selected-image-smoke.mjs",
      "scripts/ci/node-image-impact.mjs",
    ]) {
      const text = await readFile(join(targetDir, rel), "utf8");
      assert.equal(/gurgur/.test(text), false, `${rel} still contains gurgur`);
    }
  });

  it("R2.3-T2-05: apps/world source files import zero @harrhy/gurgur* packages", async () => {
    for (const file of await walkSourceFiles(join(targetDir, "apps/world"))) {
      if (!/\.(ts|tsx|js|mjs)$/.test(file)) continue;
      if (file.includes("/__tests__/e2e/")) continue;
      const text = await readFile(file, "utf8");
      assert.equal(
        /@harrhy\/gurgur/.test(text),
        false,
        `${file} imports retired @harrhy/gurgur*`,
      );
    }
  });

  it("R2.5-T2-01: zero package.json manifests depend on @harrhy/burger*", async () => {
    for (const manifest of await collectPackageManifests()) {
      const text = await readFile(manifest, "utf8");
      assert.equal(
        /@harrhy\/burger/.test(text),
        false,
        `${manifest} still declares @harrhy/burger*`,
      );
    }
  });

  it("R2.5-T2-02: affected.mjs and ci.yml omit burger outputs and test:browser steps", async () => {
    for (const rel of ["scripts/ci/affected.mjs", ".github/workflows/ci.yml"]) {
      const text = await readFile(join(targetDir, rel), "utf8");
      assert.equal(/burger/.test(text), false, `${rel} still contains burger`);
    }
  });

  it("R2.5-T2-03: publish-images.mjs rejects workflow_dispatch IMAGE=burger", async () => {
    const res = await runPublishImagesDispatch("burger");
    assert.notEqual(res.code, 0, "publish-images must reject retired burger");
    assert.match(res.output, /Choose a publishable image/);
  });

  it("R2.5-T2-04: selected-image-smoke.mjs and node-image-impact.mjs exclude burger", async () => {
    for (const rel of [
      "scripts/ci/selected-image-smoke.mjs",
      "scripts/ci/node-image-impact.mjs",
    ]) {
      const text = await readFile(join(targetDir, rel), "utf8");
      assert.equal(/burger/.test(text), false, `${rel} still contains burger`);
    }
  });

  it("R2.5-T2-05: apps/world source files import zero @harrhy/burger* packages", async () => {
    for (const file of await walkSourceFiles(join(targetDir, "apps/world"))) {
      if (!/\.(ts|tsx|js|mjs)$/.test(file)) continue;
      if (file.includes("/__tests__/e2e/")) continue;
      const text = await readFile(file, "utf8");
      assert.equal(
        /@harrhy\/burger/.test(text),
        false,
        `${file} imports retired @harrhy/burger*`,
      );
    }
  });

  it("R2.7-T2-01: zero package.json manifests depend on @harrhy/pool-app, pool-protocol, or pool-simulation", async () => {
    for (const manifest of await collectPackageManifests()) {
      const text = await readFile(manifest, "utf8");
      assert.equal(
        /@harrhy\/pool-(?:app|protocol|simulation)/.test(text),
        false,
        `${manifest} still declares retired pool package`,
      );
    }
  });

  it("R2.7-T2-02: retained @harrhy/pool package exports all subpath entrypoints cleanly", async () => {
    const pkg = JSON.parse(
      await readFile(join(targetDir, "packages/pool/package.json"), "utf8"),
    ) as { readonly exports?: Record<string, string> };
    for (const sub of [
      ".",
      "./session",
      "./audio",
      "./presentation",
      "./cue-drag",
    ]) {
      const target = pkg.exports?.[sub];
      assert.ok(target, `Missing export ${sub} in @harrhy/pool`);
      assert.equal(
        existsSync(join(targetDir, "packages/pool", target)),
        true,
        `Missing target file ${target} for @harrhy/pool/${sub}`,
      );
    }
  });

  it("R2.7-T2-03: publish-images.mjs rejects workflow_dispatch IMAGE=pool", async () => {
    const res = await runPublishImagesDispatch("pool");
    assert.notEqual(res.code, 0, "publish-images must reject retired pool");
    assert.match(res.output, /Choose a publishable image/);
  });

  it("R2.7-T2-04: selected-image-smoke.mjs and node-image-impact.mjs exclude standalone pool", async () => {
    for (const rel of [
      "scripts/ci/selected-image-smoke.mjs",
      "scripts/ci/node-image-impact.mjs",
    ]) {
      const text = await readFile(join(targetDir, rel), "utf8");
      assert.equal(/"pool"/.test(text), false, `${rel} still references pool`);
    }
  });

  it("R2.7-T2-05: apps/world public/audio retains pool audio assets", () => {
    for (const file of ["impact.wav", "cue.wav", "rolling-loop.wav"]) {
      assert.equal(
        existsSync(join(targetDir, "apps/world/public/audio", file)),
        true,
        `Missing pool audio asset apps/world/public/audio/${file}`,
      );
    }
  });

  it("R2.8-T2-06: publish-images.mjs rejects IMAGE=radio and vite.config.ts drops radio ignores", async () => {
    const res = await runPublishImagesDispatch("radio");
    assert.notEqual(res.code, 0, "publish-images must reject retired radio");
    assert.match(res.output, /Choose a publishable image/);
    const vite = await readFile(join(targetDir, "vite.config.ts"), "utf8");
    assert.equal(
      /apps\/radio/.test(vite),
      false,
      "vite.config.ts still lists apps/radio ignorePatterns",
    );
  });

  it("R2.8-T2-07: apps/world/package.json and scripts/ci drop @harrhy/radio references", async () => {
    for (const rel of [
      "scripts/ci/affected.mjs",
      "scripts/ci/node-image-impact.mjs",
      "scripts/ci/selected-image-smoke.mjs",
      ".github/workflows/ci.yml",
    ]) {
      const text = await readFile(join(targetDir, rel), "utf8");
      assert.equal(
        /@harrhy\/radio|"radio"|\bradio:/.test(text),
        false,
        `${rel} still references retired radio`,
      );
    }
  });
});
