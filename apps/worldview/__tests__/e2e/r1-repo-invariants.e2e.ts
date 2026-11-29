import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  buildWorldviewClient,
  createScratchDir,
  resolveTargetDir,
  runCommand,
  withPreservedBuildArtifacts,
} from "./lib/harness.ts";

const targetDir = resolveTargetDir();
const worldviewDir = join(targetDir, "apps/worldview");

async function walkFiles(dir: string): Promise<string[]> {
  if (!existsSync(dir)) return [];
  const entries = await readdir(dir, { withFileTypes: true });
  const results: string[] = [];
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await walkFiles(full)));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

function stripJsonComments(text: string): string {
  let result = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    const next = text[i + 1];
    if (inString) {
      result += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      result += ch;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
      result += "\n";
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) {
        i += 1;
      }
      i += 1;
      continue;
    }
    result += ch;
  }
  return result.replaceAll(/,\s*([}\]])/g, "$1");
}

describe("Tier 1: R1.3–R1.4 Repository & Island Removal Coverage", () => {
  it("R1.3-T1-01: retired maps-collaboration, maps-service, and maps-compiler workspaces are absent", () => {
    for (const dir of [
      "apps/maps-collaboration",
      "apps/maps-service",
      "apps/maps-compiler",
    ]) {
      assert.equal(
        existsSync(join(targetDir, dir)),
        false,
        `Retired workspace ${dir} must be removed`,
      );
    }
  });

  it("R1.3-T1-02: apps/worldview/wrangler.jsonc declares MAP_CELLS, MAPS_SERVICE DOs with SQLite migrations and BLOBS R2", async () => {
    const raw = await readFile(join(worldviewDir, "wrangler.jsonc"), "utf8");
    const config = JSON.parse(stripJsonComments(raw)) as {
      readonly durable_objects?: {
        readonly bindings?: readonly {
          readonly name?: string;
          readonly class_name?: string;
        }[];
      };
      readonly r2_buckets?: readonly { readonly binding?: string }[];
      readonly migrations?: readonly {
        readonly new_sqlite_classes?: readonly string[];
      }[];
    };
    const bindings = config.durable_objects?.bindings ?? [];
    const mapCells = bindings.find((b) => b.name === "MAP_CELLS");
    const mapsService = bindings.find((b) => b.name === "MAPS_SERVICE");
    assert.ok(mapCells, "MAP_CELLS Durable Object binding missing");
    assert.equal(mapCells.class_name, "MapCell");
    assert.ok(mapsService, "MAPS_SERVICE Durable Object binding missing");
    assert.ok(
      mapsService.class_name,
      "MAPS_SERVICE Durable Object class_name missing",
    );

    const r2 = config.r2_buckets ?? [];
    assert.ok(
      r2.some((bucket) => bucket.binding === "BLOBS"),
      "BLOBS R2 bucket binding missing",
    );

    const sqliteClasses = new Set(
      (config.migrations ?? []).flatMap((m) => m.new_sqlite_classes ?? []),
    );
    assert.ok(
      sqliteClasses.has("MapCell"),
      "SQLite DO migration missing MapCell",
    );
    assert.ok(
      sqliteClasses.has(mapsService.class_name),
      `SQLite DO migration missing ${mapsService.class_name}`,
    );
  });

  it("R1.3-T1-03: apps/worldview/wrangler.jsonc removes MAPS_SERVICE_ORIGIN and MAPS_COLLABORATION_ORIGIN proxy vars", async () => {
    const raw = await readFile(join(worldviewDir, "wrangler.jsonc"), "utf8");
    const config = JSON.parse(stripJsonComments(raw)) as {
      readonly vars?: Record<string, unknown>;
    };
    const vars = config.vars ?? {};
    assert.equal(
      "MAPS_SERVICE_ORIGIN" in vars,
      false,
      "MAPS_SERVICE_ORIGIN should not be configured in consolidated worker",
    );
    assert.equal(
      "MAPS_COLLABORATION_ORIGIN" in vars,
      false,
      "MAPS_COLLABORATION_ORIGIN should not be configured in consolidated worker",
    );
  });

  it("R1.3-T1-04: apps/worldview/package.json has zero retired maps-* deps while keeping core packages", async () => {
    const pkg = JSON.parse(
      await readFile(join(worldviewDir, "package.json"), "utf8"),
    ) as {
      readonly dependencies?: Record<string, string>;
      readonly devDependencies?: Record<string, string>;
    };
    const allDeps = {
      ...pkg.dependencies,
      ...pkg.devDependencies,
    };
    for (const retired of [
      "@harrhy/maps-collaboration",
      "@harrhy/maps-service",
      "@harrhy/maps-compiler",
    ]) {
      assert.equal(
        retired in allDeps,
        false,
        `Retired dependency ${retired} found in apps/worldview/package.json`,
      );
    }
    for (const kept of [
      "@harrhy/maps-editor",
      "@harrhy/maps-protocol",
      "@harrhy/worldview-renderer",
    ]) {
      assert.ok(
        kept in allDeps,
        `Required package ${kept} missing from apps/worldview/package.json`,
      );
    }
  });

  it("R1.3-T1-05: apps/worldview/app removes service-proxy.ts forwarding to separate service/collab containers", async () => {
    const proxyPath = join(worldviewDir, "app/service-proxy.ts");
    assert.equal(
      existsSync(proxyPath),
      false,
      "app/service-proxy.ts should be removed once service & collaboration are folded",
    );
    const workerSrc = await readFile(join(worldviewDir, "worker.ts"), "utf8");
    assert.equal(
      workerSrc.includes("MAPS_SERVICE_ORIGIN"),
      false,
      "worker.ts still references MAPS_SERVICE_ORIGIN",
    );
    assert.equal(
      workerSrc.includes("MAPS_COLLABORATION_ORIGIN"),
      false,
      "worker.ts still references MAPS_COLLABORATION_ORIGIN",
    );
  });

  it("R1.4-T1-01: zero editor-*-bridge.ts island files remain in apps/worldview/app/assets", async () => {
    const assetsDir = join(worldviewDir, "app/assets");
    const files = await walkFiles(assetsDir);
    const bridges = files.filter((file) =>
      /\/editor-[^/]+-bridge\.ts$/.test(file),
    );
    assert.deepEqual(
      bridges,
      [],
      `Legacy editor bridge files still exist (${bridges.length}): ${bridges.slice(0, 5).join(", ")}`,
    );
  });

  it("R1.4-T1-02: zero editor-*-panel.tsx island files remain in apps/worldview/app/assets", async () => {
    const assetsDir = join(worldviewDir, "app/assets");
    const files = await walkFiles(assetsDir);
    const panels = files.filter((file) =>
      /\/editor-[^/]+-panel\.tsx$/.test(file),
    );
    assert.deepEqual(
      panels,
      [],
      `Legacy editor panel islands still exist (${panels.length}): ${panels.slice(0, 5).join(", ")}`,
    );
  });

  it("R1.4-T1-03: zero tea-maps-*-bridge-ready or tea-maps-*-state CustomEvent island glue remains in apps/worldview/app", async () => {
    const files = await walkFiles(join(worldviewDir, "app"));
    const hits: string[] = [];
    for (const file of files) {
      if (!/\.(ts|tsx)$/.test(file)) continue;
      const content = await readFile(file, "utf8");
      if (/tea-maps-[a-z0-9-]+-(?:bridge-ready|state)/.test(content)) {
        hits.push(file);
      }
    }
    assert.deepEqual(
      hits,
      [],
      `Found legacy CustomEvent bridge strings in: ${hits.slice(0, 5).join(", ")}`,
    );
  });

  it("R1.4-T1-04: zero imports of editor-*-bridge or editor-*-panel exist in apps/worldview", async () => {
    const files = [
      ...(await walkFiles(join(worldviewDir, "app"))),
      join(worldviewDir, "worker.ts"),
    ];
    const hits: string[] = [];
    for (const file of files) {
      if (!existsSync(file) || !/\.(ts|tsx)$/.test(file)) continue;
      const content = await readFile(file, "utf8");
      if (/editor-[a-z0-9-]+-(?:bridge|panel)\.(?:ts|tsx)/.test(content)) {
        hits.push(file);
      }
    }
    assert.deepEqual(
      hits,
      [],
      `Found imports of retired editor islands in: ${hits.slice(0, 5).join(", ")}`,
    );
  });

  it("R1.4-T1-05: apps/worldview client build and checkClientEntries() succeed cleanly", async () => {
    await withPreservedBuildArtifacts(worldviewDir, async () => {
      await buildWorldviewClient(worldviewDir, ["scripts/build.mjs", "--dev"]);
    });
  });
});

describe("Tier 2: R1.3–R1.4 Config & Coupling Boundary Cases", () => {
  it("R1.3-T2-01: compose.yml contains zero maps-collaboration, maps-service, maps-compiler services or volumes", async () => {
    const compose = await readFile(join(targetDir, "compose.yml"), "utf8");
    for (const pattern of [
      /maps-collaboration/,
      /maps-service/,
      /maps-compiler/,
      /CELLD_VAR_MAPS_SERVICE_ORIGIN/,
      /CELLD_VAR_MAPS_COLLABORATION_ORIGIN/,
    ]) {
      assert.equal(
        pattern.test(compose),
        false,
        `compose.yml still contains retired reference matching ${pattern}`,
      );
    }
  });

  it("R1.3-T2-02: root package.json, README.md, knip.jsonc, vite.config.ts, and .dockerignore have zero retired maps-* refs", async () => {
    const files = [
      "package.json",
      "README.md",
      "knip.jsonc",
      "vite.config.ts",
      ".dockerignore",
    ];
    for (const rel of files) {
      const text = await readFile(join(targetDir, rel), "utf8");
      assert.equal(
        /(?:maps-collaboration|maps-service|maps-compiler)/.test(text),
        false,
        `${rel} still references retired maps-collaboration/maps-service/maps-compiler`,
      );
    }
  });

  it("R1.3-T2-03: CI workflows and scripts/ci + ensure-worker-types.mjs have zero retired maps-* refs", async () => {
    const ciFiles = [
      join(targetDir, ".github/workflows/ci.yml"),
      join(targetDir, ".github/workflows/publish-images.yml"),
      join(targetDir, "scripts/tooling/ensure-worker-types.mjs"),
      ...(await walkFiles(join(targetDir, "scripts/ci"))),
    ];
    for (const file of ciFiles) {
      if (!existsSync(file)) continue;
      const text = await readFile(file, "utf8");
      assert.equal(
        /(?:maps-collaboration|maps-service|maps-compiler)/.test(text),
        false,
        `${file} still references retired maps-collaboration/maps-service/maps-compiler`,
      );
    }
  });

  it("R1.3-T2-04: retained packages/maps-renderer, packages/maps-editor, and packages/maps-protocol remain intact", async () => {
    for (const pkgDir of [
      "packages/maps-renderer",
      "packages/maps-editor",
      "packages/maps-protocol",
    ]) {
      const manifestPath = join(targetDir, pkgDir, "package.json");
      assert.equal(
        existsSync(manifestPath),
        true,
        `Retained package manifest missing: ${pkgDir}`,
      );
      const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as {
        readonly name?: string;
      };
      assert.ok(manifest.name, `Invalid package.json in ${pkgDir}`);
    }
  });

  it("R1.3-T2-05: apps/worldview/wrangler.dev.jsonc (if present) omits proxy origin vars", async () => {
    const devPath = join(worldviewDir, "wrangler.dev.jsonc");
    if (!existsSync(devPath)) return;
    const raw = await readFile(devPath, "utf8");
    assert.equal(
      /MAPS_(?:SERVICE|COLLABORATION)_ORIGIN/.test(raw),
      false,
      "wrangler.dev.jsonc still defines MAPS_SERVICE_ORIGIN or MAPS_COLLABORATION_ORIGIN",
    );
  });
});

describe("Tier 3: R1.3+R1.4 Build & CI Pairwise Integration", () => {
  it("R1.3+R1.4-T3-01: scripts/ci/__tests__/*.test.mjs pass on target checkout", async () => {
    const ciTestDir = join(targetDir, "scripts/ci/__tests__");
    const testFiles = (await readdir(ciTestDir))
      .filter((name) => name.endsWith(".test.mjs"))
      .map((name) => join(ciTestDir, name));
    assert.ok(testFiles.length > 0, "No CI unit test files found");
    const result = await runCommand(
      process.execPath,
      ["--test", ...testFiles],
      targetDir,
    );
    assert.equal(result.code, 0, `CI unit tests failed:\n${result.output}`);
  });

  it("R1.3+R1.4-T3-02: apps/worldview build:client + wrangler deploy --dry-run succeed with consolidated worker", async () => {
    await withPreservedBuildArtifacts(worldviewDir, async () => {
      await buildWorldviewClient(worldviewDir, ["scripts/build.mjs"]);

      const outDir = await createScratchDir("worldview-dry-run-");
      try {
        const wranglerBin = existsSync(
          join(worldviewDir, "node_modules/.bin/wrangler"),
        )
          ? join(worldviewDir, "node_modules/.bin/wrangler")
          : "wrangler";
        const dryRun = await runCommand(
          wranglerBin,
          ["deploy", "--dry-run", "--outdir", outDir],
          worldviewDir,
        );
        assert.equal(
          dryRun.code,
          0,
          `wrangler deploy --dry-run failed:\n${dryRun.output}`,
        );
      } finally {
        await rm(outDir, { recursive: true, force: true });
      }
    });
  });
});
