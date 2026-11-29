import { parseMapSource, type MapDocument } from "@harrhy/maps-editor/core";
import type {
  EditorReferenceScene,
  EditorSourceRenderer,
} from "@harrhy/maps-editor/render";

interface ReferenceOptions {
  readonly document: () => MapDocument;
  readonly renderer: () => EditorSourceRenderer | null;
  readonly status: (message: string) => void;
  readonly onUpdate: () => void;
}

export function createEditorReferences(options: ReferenceOptions) {
  let scenes: readonly EditorReferenceScene[] = [];

  function update(next: readonly EditorReferenceScene[]) {
    scenes = next;
    options.renderer()?.setReferenceScenes(scenes);
    options.onUpdate();
  }

  function change(id: string, value: Partial<EditorReferenceScene>) {
    update(
      scenes.map((scene) => (scene.id === id ? { ...scene, ...value } : scene)),
    );
  }

  function remove(id: string) {
    update(scenes.filter((scene) => scene.id !== id));
  }

  function add(label: string, map: MapDocument) {
    update([
      ...scenes,
      {
        id: crypto.randomUUID(),
        label,
        document: map,
        offset: [(scenes.length + 1) * 384, 0, 0],
        visible: true,
      },
    ]);
    options.status(`Loaded reference ${label}`);
  }

  async function loadFile(file: File) {
    try {
      add(file.name, parseMapSource(await file.text()).document);
    } catch (cause) {
      options.status(cause instanceof Error ? cause.message : String(cause));
    }
  }

  function snapshot() {
    const map = options.document();
    add(`Document revision ${map.revision}`, map);
  }

  function clear() {
    update([]);
    options.status("Cleared reference scenes");
  }

  return {
    scenes: () => scenes,
    loadFile,
    snapshot,
    clear,
    change,
    remove,
  };
}
