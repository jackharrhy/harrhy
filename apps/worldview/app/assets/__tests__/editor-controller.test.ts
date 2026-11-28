import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createStarterDocument,
  parseMapSource,
  selectedBrushIds,
  selectedPointEntityIds,
} from "@harrhy/maps-editor/core";
import { afterEach, describe, expect, it } from "vitest";
import { EditorController } from "../editor/controller.ts";

const APP_DIR = fileURLToPath(new URL("../..", import.meta.url));
const ASSETS_DIR = fileURLToPath(new URL("..", import.meta.url));

function collectSourceFiles(directory: string): string[] {
  const entries = readdirSync(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__") continue;
      files.push(...collectSourceFiles(full));
    } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
      files.push(full);
    }
  }
  return files;
}

describe("EditorController core authoring and source preservation", () => {
  const controllers: EditorController[] = [];

  function makeController() {
    const controller = new EditorController();
    controllers.push(controller);
    return controller;
  }

  afterEach(() => {
    for (const controller of controllers.splice(0)) {
      controller.dispose();
    }
  });

  it("creates brushes and point entities, transforms, and undoes/redoes cleanly", () => {
    const controller = makeController();
    controller.setMap(createStarterDocument());
    const initialBrushes = controller.session.document.entities.reduce(
      (sum, entity) => sum + entity.primitives.length,
      0,
    );

    controller.addBox();
    const afterAddBrushes = controller.session.document.entities.reduce(
      (sum, entity) => sum + entity.primitives.length,
      0,
    );
    expect(afterAddBrushes).toBe(initialBrushes + 1);
    const addedBrushIds = selectedBrushIds(controller.session.selection);
    expect(addedBrushIds).toHaveLength(1);

    const beforeMoveSource = controller.exportNormalizedText();
    controller.moveDraft = ["64", "0", "0"];
    controller.moveSelection();
    expect(controller.exportNormalizedText()).not.toBe(beforeMoveSource);

    expect(controller.session.undo()).toBe(true);
    expect(controller.exportNormalizedText()).toBe(beforeMoveSource);
    expect(controller.session.redo()).toBe(true);
    expect(controller.exportNormalizedText()).not.toBe(beforeMoveSource);

    controller.entityPointClassname = "light";
    controller.entityPointOrigin = ["16", "32", "48"];
    controller.addPointEntity();
    expect(selectedPointEntityIds(controller.session.selection)).toHaveLength(
      1,
    );
  });

  it("preserves comments and formatting for valve-220 and quake .map sources", () => {
    const valveSource = [
      "// valve-220 header comment",
      "{",
      '"classname" "worldspawn"',
      '"mapversion" "220"',
      "{",
      "( -64 -64 0 ) ( -64 64 0 ) ( 64 -64 0 ) DEV_FLOOR [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1",
      "( -64 -64 64 ) ( 64 -64 64 ) ( -64 64 64 ) DEV_FLOOR [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1",
      "( -64 -64 0 ) ( 64 -64 0 ) ( -64 -64 64 ) DEV_FLOOR [ 1 0 0 0 ] [ 0 0 -1 0 ] 0 1 1",
      "( 64 64 0 ) ( -64 64 0 ) ( 64 64 64 ) DEV_FLOOR [ 1 0 0 0 ] [ 0 0 -1 0 ] 0 1 1",
      "( -64 64 0 ) ( -64 -64 0 ) ( -64 64 64 ) DEV_FLOOR [ 0 1 0 0 ] [ 0 0 -1 0 ] 0 1 1",
      "( 64 -64 0 ) ( 64 64 0 ) ( 64 -64 64 ) DEV_FLOOR [ 0 1 0 0 ] [ 0 0 -1 0 ] 0 1 1",
      "}",
      "}",
      "",
    ].join("\n");

    const quakeSource = [
      "// classic quake header comment",
      "{",
      '"classname" "worldspawn"',
      "{",
      "( -64 -64 0 ) ( -64 64 0 ) ( 64 -64 0 ) DEV_FLOOR 0 0 0 1 1",
      "( -64 -64 64 ) ( 64 -64 64 ) ( -64 64 64 ) DEV_FLOOR 0 0 0 1 1",
      "( -64 -64 0 ) ( 64 -64 0 ) ( -64 -64 64 ) DEV_FLOOR 0 0 0 1 1",
      "( 64 64 0 ) ( -64 64 0 ) ( 64 64 64 ) DEV_FLOOR 0 0 0 1 1",
      "( -64 64 0 ) ( -64 -64 0 ) ( -64 64 64 ) DEV_FLOOR 0 0 0 1 1",
      "( 64 -64 0 ) ( 64 64 0 ) ( 64 -64 64 ) DEV_FLOOR 0 0 0 1 1",
      "}",
      "}",
      "",
    ].join("\n");

    for (const [syntax, source] of [
      ["valve-220", valveSource],
      ["quake", quakeSource],
    ] as const) {
      const controller = makeController();
      const parsed = parseMapSource(source);
      controller.setMap(parsed.document, parsed.source);
      expect(controller.session.document.faceSyntax).toBe(syntax);
      controller.onSourceInput(source);
      expect(controller.applyWorkingSource()).toBe(true);
      const plan = controller.savePlan();
      expect(plan.status).toBe("safe");
      if (plan.status === "safe") {
        expect(plan.text).toContain(
          syntax === "valve-220"
            ? "// valve-220 header comment"
            : "// classic quake header comment",
        );
      }
    }
  });
});

describe("Legacy editor islands removal invariants", () => {
  it("has zero legacy bridge, panel, or CustomEvent island glue in app/", () => {
    const assetFiles = readdirSync(ASSETS_DIR);
    expect(
      assetFiles.filter((name) => /^editor-.*-bridge\.ts$/.test(name)),
    ).toEqual([]);
    expect(
      assetFiles.filter((name) => /^editor-.*-panel\.tsx$/.test(name)),
    ).toEqual([]);
    expect(assetFiles).not.toContain("editor.ts");

    for (const file of collectSourceFiles(APP_DIR)) {
      if (!statSync(file).isFile()) continue;
      if (
        !file.includes("/editor/") &&
        !/\/editor[^/]*\.(ts|tsx)$/.test(file)
      ) {
        continue;
      }
      const content = readFileSync(file, "utf8");
      expect(content).not.toMatch(/tea-maps-[a-z0-9-]+-(ready|state)/);
      expect(content).not.toMatch(/new CustomEvent\("tea-maps-/);
    }

    const editorPage = readFileSync(join(APP_DIR, "editor-page.tsx"), "utf8");
    expect(editorPage).toContain('from "./assets/editor-app.tsx"');
    expect(editorPage).toContain("<EditorApp />");
  });
});
