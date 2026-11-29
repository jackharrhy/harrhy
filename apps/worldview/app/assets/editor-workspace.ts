import type {
  EditorCameraChangeEvent,
  EditorSourceRenderer,
  EditorViewportCameraState,
  EditorViewportKind,
} from "@harrhy/maps-editor/render";
import { z } from "zod";

const KINDS = ["perspective", "xy", "xz", "yz"] as const;
const STORAGE_PREFIX = "tea.maps.editor.workspace.";
const DEFAULT_LAYOUT = { column: 0.5, row: 0.5, inspector: 320 };

const vector = z.tuple([
  z.number().finite(),
  z.number().finite(),
  z.number().finite(),
]);
const camera = z.strictObject({
  center: vector,
  position: vector,
  yaw: z.number().finite(),
  pitch: z.number().finite().min(-1.45).max(1.45),
  distance: z.number().finite().min(8).max(65_536),
  orthographicSpan: z.number().finite().min(32).max(32_768),
  fieldOfViewDegrees: z.number().finite().min(20).max(120),
  flySpeed: z.number().finite().min(32).max(4_096),
}) satisfies z.ZodType<EditorViewportCameraState>;
const record = z.strictObject({
  version: z.literal(1),
  documentKey: z.string().min(1).max(4_096),
  cameras: z
    .strictObject({
      perspective: camera,
      xy: camera,
      xz: camera,
      yz: camera,
    })
    .optional(),
  layout: z.strictObject({
    column: z.number().finite().min(0.3).max(0.76),
    row: z.number().finite().min(0.2).max(0.8),
    inspector: z.number().int().min(240).max(520),
  }),
  perspectiveOnly: z.boolean(),
  inspectorOpen: z.boolean().default(true),
  updatedAt: z.number().int().nonnegative(),
});
type WorkspaceRecord = z.infer<typeof record>;
type WorkspaceLayout = WorkspaceRecord["layout"];

export interface EditorWorkspaceState {
  readonly perspectiveOnly: boolean;
  readonly inspectorOpen: boolean;
  readonly ready: boolean;
  readonly layout: WorkspaceLayout;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function createEditorWorkspace(options: {
  readonly renderer: () => EditorSourceRenderer | null;
  readonly render: () => void;
  readonly onUpdate: () => void;
}) {
  let workspaceEl: HTMLElement | null = null;
  let viewportsEl: HTMLElement | null = null;
  let documentKey: string | null = null;
  let layout: WorkspaceLayout = { ...DEFAULT_LAYOUT };
  let perspectiveOnly = false;
  let inspectorOpen = true;
  let cameras: Partial<Record<EditorViewportKind, EditorViewportCameraState>> =
    {};
  let saved: WorkspaceRecord | null = null;
  let ready = false;
  let applying = false;
  let dirty = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  function completeCameras() {
    const { perspective, xy, xz, yz } = cameras;
    return perspective && xy && xz && yz ? { perspective, xy, xz, yz } : null;
  }

  function flush() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (!dirty || !documentKey) return;
    const complete = completeCameras();
    try {
      localStorage.setItem(
        `${STORAGE_PREFIX}${encodeURIComponent(documentKey)}`,
        JSON.stringify({
          version: 1,
          documentKey,
          cameras: complete ?? saved?.cameras,
          layout,
          perspectiveOnly,
          inspectorOpen,
          updatedAt: Date.now(),
        }),
      );
      dirty = false;
    } catch {}
  }

  function changed() {
    if (applying || !documentKey) return;
    dirty = true;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(flush, 300);
  }

  function applyLayout() {
    workspaceEl?.style.setProperty(
      "--inspector-width",
      `${layout.inspector}px`,
    );
    viewportsEl?.style.setProperty(
      "--viewport-column",
      `${layout.column * 100}%`,
    );
    viewportsEl?.style.setProperty("--viewport-top", `${layout.row * 100}%`);
    options.onUpdate();
    options.render();
  }

  function applyPerspectiveOnly() {
    options
      .renderer()
      ?.setRenderedViewports(perspectiveOnly ? ["perspective"] : KINDS);
    options.onUpdate();
    options.render();
  }

  function captureCameras(renderer: EditorSourceRenderer) {
    cameras = Object.fromEntries(
      KINDS.map((kind) => [kind, renderer.viewportCamera(kind)]),
    ) as Record<EditorViewportKind, EditorViewportCameraState>;
  }

  function switchDocument(key: string) {
    flush();
    documentKey = key;
    dirty = false;
    saved = null;
    try {
      const serialized = localStorage.getItem(
        `${STORAGE_PREFIX}${encodeURIComponent(key)}`,
      );
      if (serialized) {
        const parsed = record.safeParse(JSON.parse(serialized));
        if (parsed.success && parsed.data.documentKey === key)
          saved = parsed.data;
      }
    } catch {}
    layout = saved?.layout ?? { ...DEFAULT_LAYOUT };
    perspectiveOnly = saved?.perspectiveOnly ?? false;
    inspectorOpen = saved?.inspectorOpen ?? true;
    applying = true;
    applyLayout();
    applyPerspectiveOnly();
    if (ready) {
      const renderer = options.renderer();
      if (renderer) {
        if (saved?.cameras) renderer.restoreViewportCameras(saved.cameras);
        captureCameras(renderer);
      }
    }
    applying = false;
    if (!saved) changed();
  }

  function resizeAt(kind: string | undefined, x: number, y: number) {
    if (kind === "inspector") {
      if (!workspaceEl) return;
      const bounds = workspaceEl.getBoundingClientRect();
      layout = {
        ...layout,
        inspector: Math.round(
          clamp(bounds.right - x, 240, Math.min(520, bounds.width * 0.48)),
        ),
      };
    } else {
      if (!viewportsEl) return;
      const bounds = viewportsEl.getBoundingClientRect();
      layout = {
        ...layout,
        column:
          kind === "column" || kind === "cross"
            ? clamp((x - bounds.left) / bounds.width, 0.3, 0.76)
            : layout.column,
        row:
          kind === "row" || kind === "cross"
            ? clamp((y - bounds.top) / bounds.height, 0.2, 0.8)
            : layout.row,
      };
    }
    applyLayout();
    changed();
  }

  function resizeByKey(
    kind: string | undefined,
    horizontal: number,
    vertical: number,
  ) {
    if (kind === "inspector") {
      layout = {
        ...layout,
        inspector: Math.round(
          clamp(layout.inspector - horizontal * 10, 240, 520),
        ),
      };
    } else {
      layout = {
        ...layout,
        column:
          kind === "column" || kind === "cross"
            ? clamp(layout.column + horizontal * 0.02, 0.3, 0.76)
            : layout.column,
        row:
          kind === "row" || kind === "cross"
            ? clamp(layout.row + vertical * 0.02, 0.2, 0.8)
            : layout.row,
      };
    }
    applyLayout();
    changed();
  }

  return {
    state(): EditorWorkspaceState {
      return { perspectiveOnly, inspectorOpen, ready, layout };
    },
    mount(elements: {
      workspace: HTMLElement;
      viewports: HTMLElement;
      signal: AbortSignal;
    }) {
      workspaceEl = elements.workspace;
      viewportsEl = elements.viewports;
      applyLayout();
      window.addEventListener("pagehide", flush, { signal: elements.signal });
      document.addEventListener(
        "visibilitychange",
        () => {
          if (document.visibilityState === "hidden") flush();
        },
        { signal: elements.signal },
      );
    },
    toggle() {
      perspectiveOnly = !perspectiveOnly;
      applyPerspectiveOnly();
      changed();
    },
    toggleInspector() {
      inspectorOpen = !inspectorOpen;
      options.onUpdate();
      options.render();
      changed();
    },
    setInspectorOpen(open: boolean) {
      if (inspectorOpen === open) return;
      inspectorOpen = open;
      options.onUpdate();
      options.render();
      changed();
    },
    resizeAt,
    resizeByKey,
    switchDocument,
    cameraChanged(event: EditorCameraChangeEvent) {
      if (!ready || applying) return;
      cameras = { ...cameras, [event.viewport]: event.camera };
      changed();
    },
    applyInitial(renderer: EditorSourceRenderer) {
      ready = true;
      applying = true;
      try {
        if (saved?.cameras) renderer.restoreViewportCameras(saved.cameras);
        captureCameras(renderer);
        applyPerspectiveOnly();
      } finally {
        applying = false;
      }
      if (!saved?.cameras) changed();
      options.onUpdate();
    },
    flush,
  };
}
