import "fake-indexeddb/auto";

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createFaceSelection,
  createStarterDocument,
  parseMapSource,
  selectedBrushIds,
  selectedPointEntityIds,
  serializeMap,
} from "@harrhy/maps-editor/core";
import type { HostedMapLaunch } from "@harrhy/maps-protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deleteEditorDatabase } from "../editor-collaboration-database.ts";
import { EditorController } from "../editor/controller.ts";
import { EditorInspector } from "../editor/inspector.tsx";

vi.mock("../worldview-rpc.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../worldview-rpc.ts")>();
  return {
    ...actual,
    createWorldviewRpc: () => ({
      createRealtimeTicket: async () => ({
        ticket: "signed-ticket",
        expiresAt: Date.now() + 60_000,
        actorId: "member-1",
        displayName: "Member",
      }),
      listBuilds: async () => ({
        builds: [],
        capability: null,
      }),
    }),
    watchMap: () => ({ close() {} }),
  };
});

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

  afterEach(async () => {
    for (const controller of controllers.splice(0)) {
      controller.dispose();
    }
    vi.unstubAllGlobals();
    await deleteEditorDatabase();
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

class MockCollaborationSocket {
  static current: MockCollaborationSocket | null = null;
  readyState = 1;
  listeners = new Map<string, ((event: MessageEvent<string>) => void)[]>();

  constructor(readonly url: string) {
    MockCollaborationSocket.current = this;
  }

  addEventListener(
    type: string,
    listener: (event: MessageEvent<string>) => void,
  ) {
    const existing = this.listeners.get(type) ?? [];
    existing.push(listener);
    this.listeners.set(type, existing);
  }

  send() {}

  close() {
    this.readyState = 3;
  }

  receive(value: unknown) {
    for (const listener of this.listeners.get("message") ?? []) {
      listener({ data: JSON.stringify(value) } as MessageEvent<string>);
    }
  }
}

function makeHostedLaunch(
  syntax: "valve-220" | "quake",
  source: string,
  role: HostedMapLaunch["role"] = "editor",
): HostedMapLaunch {
  const parsed = parseMapSource(source);
  return {
    id: `map-${syntax}`,
    mapId: `map-${syntax}`,
    mapVersion: 3,
    document: parsed.document,
    source,
    sourceSha256: "b".repeat(64),
    slug: `map-${syntax}`,
    projectId: "project-1",
    projectSlug: "project",
    projectName: "Test Project",
    game: "quake",
    name: `Test ${syntax}`,
    format: syntax,
    role,
    actorId: "member-1",
    displayName: "Member",
  };
}

describe("EditorController regressions", () => {
  const controllers: EditorController[] = [];

  function makeController() {
    const controller = new EditorController();
    controllers.push(controller);
    return controller;
  }

  afterEach(async () => {
    for (const controller of controllers.splice(0)) {
      controller.dispose();
    }
    MockCollaborationSocket.current = null;
    vi.unstubAllGlobals();
    await deleteEditorDatabase();
  });

  it("preserves live editing statusText across onReady -> setConnected(true) -> onConnectionChange(connected)", async () => {
    const starter = createStarterDocument();
    const source = serializeMap(starter);
    const map = makeHostedLaunch("quake", source, "editor");

    vi.stubGlobal("location", { href: "https://maps.example.test/editor" });
    vi.stubGlobal("history", { replaceState: vi.fn() });
    vi.stubGlobal("WebSocket", MockCollaborationSocket);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes("/snapshot")) {
          return Response.json({
            mapId: map.id,
            mapVersion: map.mapVersion,
            document: map.document,
            source: map.source,
            sourceSha256: map.sourceSha256,
          });
        }
        return Response.json({ resources: [] });
      }),
    );

    const controller = makeController();
    expect(await controller.openHostedMap(map)).toBe(true);
    await vi.waitFor(() =>
      expect(MockCollaborationSocket.current).not.toBeNull(),
    );

    MockCollaborationSocket.current!.receive({
      type: "ready",
      mapId: map.id,
      mapVersion: map.mapVersion,
      document: map.document,
      source: map.source,
      sourceSha256: map.sourceSha256,
    });

    await vi.waitFor(() =>
      expect(controller.presenceState()?.connection).toBe("connected"),
    );
    expect(controller.statusText).toBe(
      "Test Project / Test quake · hosted v3 · live editing",
    );
    expect(controller.statusText).not.toContain("Hosted map · connected");
  });

  it("preserves comments, clean unsaved state, and viewport editability in makeLocalCopy()", async () => {
    const commentedValve = [
      "// valve-220 comment preserved",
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

    const commentedQuake = [
      "// quake comment preserved",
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

    vi.stubGlobal("location", { href: "https://maps.example.test/editor" });
    vi.stubGlobal("history", { replaceState: vi.fn() });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ resources: [] })),
    );

    for (const [syntax, source] of [
      ["valve-220", commentedValve],
      ["quake", commentedQuake],
    ] as const) {
      const controller = makeController();
      const map = makeHostedLaunch(syntax, source, "viewer");
      expect(await controller.openHostedMap(map)).toBe(true);

      await controller.makeLocalCopy();

      expect(controller.sourcePreview()).toContain(
        `// ${syntax} comment preserved`,
      );
      expect(controller.workingSource).toBe(controller.sourcePreview());
      expect(controller.hasUnsavedChanges()).toBe(false);
      expect(controller.viewportCanEdit()).toBe(true);
    }
  });

  it("syncs Quake II surface flag checkbox indeterminate state when switching from mixed to uniform face selection", async () => {
    const gowerQ2Source = [
      "{",
      '"classname" "worldspawn"',
      '"mapversion" "220"',
      "{",
      "( -64 -64 0 ) ( -64 64 0 ) ( 64 -64 0 ) e1u1/wall [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1 1 1 0",
      "( -64 -64 64 ) ( 64 -64 64 ) ( -64 64 64 ) e1u1/wall [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1 0 0 0",
      "( -64 -64 0 ) ( 64 -64 0 ) ( -64 -64 64 ) e1u1/wall [ 1 0 0 0 ] [ 0 0 -1 0 ] 0 1 1 0 0 0",
      "( 64 64 0 ) ( -64 64 0 ) ( 64 64 64 ) e1u1/wall [ 1 0 0 0 ] [ 0 0 -1 0 ] 0 1 1 0 0 0",
      "( -64 64 0 ) ( -64 -64 0 ) ( -64 64 64 ) e1u1/wall [ 0 1 0 0 ] [ 0 0 -1 0 ] 0 1 1 0 0 0",
      "( 64 -64 0 ) ( 64 64 0 ) ( 64 -64 64 ) e1u1/wall [ 0 1 0 0 ] [ 0 0 -1 0 ] 0 1 1 0 0 0",
      "}",
      "}",
      "",
    ].join("\n");

    vi.stubGlobal("location", { href: "https://maps.example.test/editor" });
    vi.stubGlobal("history", { replaceState: vi.fn() });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ resources: [] })),
    );

    const controller = makeController();
    const map: HostedMapLaunch = {
      ...makeHostedLaunch("valve-220", gowerQ2Source, "viewer"),
      game: "gower",
    };
    expect(await controller.openHostedMap(map)).toBe(true);
    await controller.makeLocalCopy();

    const brush = controller.session.document.entities[0]!.primitives[0]!;
    if (brush.kind !== "brush") throw new Error("Expected brush");
    const [face0, face1, face2] = brush.faces;

    controller.session.select(
      createFaceSelection([
        { brushId: brush.id, faceId: face0!.id },
        { brushId: brush.id, faceId: face1!.id },
      ]),
    );

    const renderInspector = EditorInspector({
      props: { controller, onUvRef: () => {} },
      signal: new AbortController().signal,
      update: () => {},
      queueTask: () => {},
    } as never);

    interface VNodeLike {
      readonly props?: {
        readonly id?: string;
        readonly type?: string;
        readonly mix?: unknown;
        readonly children?: unknown;
      };
    }

    const collectSurfaceCheckboxes = (
      root: unknown,
      containerId: string,
    ): VNodeLike[] => {
      const results: VNodeLike[] = [];
      const visit = (node: unknown, insideContainer: boolean) => {
        if (!node || typeof node !== "object") return;
        if (Array.isArray(node)) {
          for (const child of node) visit(child, insideContainer);
          return;
        }
        const element = node as VNodeLike;
        const props = element.props;
        const nextInside = insideContainer || props?.id === containerId;
        if (nextInside && props?.type === "checkbox") {
          results.push(element);
        }
        if (props?.children !== undefined) visit(props.children, nextInside);
      };
      visit(root, false);
      return results;
    };

    const mountRefs = (inputs: readonly VNodeLike[]) =>
      inputs.map((input) => {
        const fakeNode = { indeterminate: false } as HTMLInputElement;
        const mixes = Array.isArray(input.props?.mix)
          ? input.props.mix
          : [input.props?.mix];
        const refDescriptor = mixes[0] as {
          readonly args?: readonly [
            (node: HTMLInputElement, signal: AbortSignal) => void,
          ];
        };
        refDescriptor.args?.[0](fakeNode, new AbortController().signal);
        return fakeNode;
      });

    const initialTree = renderInspector();
    const contentInputs = mountRefs(
      collectSurfaceCheckboxes(initialTree, "surface-contents"),
    );
    const flagInputs = mountRefs(
      collectSurfaceCheckboxes(initialTree, "surface-flags"),
    );

    expect(contentInputs[0]!.indeterminate).toBe(true);
    expect(flagInputs[0]!.indeterminate).toBe(true);

    // Switch to uniform clean faces (face1 & face2 both have contents=0, flags=0).
    controller.session.select(
      createFaceSelection([
        { brushId: brush.id, faceId: face1!.id },
        { brushId: brush.id, faceId: face2!.id },
      ]),
    );
    renderInspector();

    expect(contentInputs[0]!.indeterminate).toBe(false);
    expect(flagInputs[0]!.indeterminate).toBe(false);

    // Switching back to mixed faces restores indeterminate = true.
    controller.session.select(
      createFaceSelection([
        { brushId: brush.id, faceId: face0!.id },
        { brushId: brush.id, faceId: face1!.id },
      ]),
    );
    renderInspector();

    expect(contentInputs[0]!.indeterminate).toBe(true);
    expect(flagInputs[0]!.indeterminate).toBe(true);
  });

  it("does not steal focus from another open editor-topbar menu or re-open dismissed picker during initial launch", async () => {
    const starter = createStarterDocument();
    const source = serializeMap(starter);
    const map = makeHostedLaunch("quake", source, "viewer");

    let documentMenuOpen = true;
    vi.stubGlobal("location", { href: "https://maps.example.test/editor" });
    vi.stubGlobal("history", { replaceState: vi.fn() });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ resources: [] })),
    );
    vi.stubGlobal("document", {
      querySelectorAll: () => [
        { id: "", open: documentMenuOpen },
        { id: "hosted-editor-picker", open: false },
      ],
    });

    const controller = makeController();
    controller.hostedPickerOpen = true;
    expect(await controller.openHostedMap(map)).toBe(true);
    expect(controller.hostedPickerOpen).toBe(false);

    documentMenuOpen = false;
    expect(await controller.openHostedMap(map, { openPicker: false })).toBe(
      true,
    );
    expect(controller.hostedPickerOpen).toBe(false);

    expect(await controller.openHostedMap(map)).toBe(true);
    expect(controller.hostedPickerOpen).toBe(true);
  });
});
