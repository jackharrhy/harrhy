import type { EditorSourceRenderer } from "@harrhy/maps-editor/render";

const STORAGE_KEY = "tea.maps.editor.default-fov";
const FACTORY_FOV = 60;

function validFov(value: number): boolean {
  return Number.isFinite(value) && value >= 20 && value <= 120;
}

export interface EditorFovState {
  readonly currentFov: number;
  readonly defaultFov: number;
}

export function createEditorFov(options: {
  readonly renderer: () => EditorSourceRenderer | null;
  readonly status: (message: string) => void;
  readonly onUpdate: () => void;
}) {
  let defaultFov = FACTORY_FOV;
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored !== null && validFov(Number(stored)))
      defaultFov = Number(stored);
  } catch {}
  let currentFov = defaultFov;
  let rendererReady = false;

  function set(value: number) {
    if (!validFov(value)) {
      options.status("FOV must be between 20° and 120°");
      options.onUpdate();
      return;
    }
    currentFov = value;
    options.renderer()?.setPerspectiveFieldOfView(value);
    options.onUpdate();
  }

  function saveDefault(value: number) {
    defaultFov = value;
    try {
      localStorage.setItem(STORAGE_KEY, String(value));
    } catch {
      options.status(
        "FOV default applies for this session; browser storage is unavailable",
      );
    }
    options.onUpdate();
  }

  return {
    state(): EditorFovState {
      return { currentFov, defaultFov };
    },
    set,
    reset: () => set(defaultFov),
    save: () => saveDefault(currentFov),
    factory: () => {
      saveDefault(FACTORY_FOV);
      set(FACTORY_FOV);
    },
    applyInitial(renderer: EditorSourceRenderer) {
      rendererReady = true;
      renderer.setPerspectiveFieldOfView(currentFov);
      options.onUpdate();
    },
    cameraChanged(value: number) {
      if (!rendererReady || !validFov(value) || value === currentFov) return;
      currentFov = value;
      options.onUpdate();
    },
  };
}
