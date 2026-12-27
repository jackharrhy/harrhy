import {
  mountClientRoot,
  readJsonScript,
  runClientBoot,
} from "@harrhy/orbit/remix";
import { bindUiEnhancements } from "@harrhy/ui/client";
import { createElement } from "remix/component";
import {
  TeaCmsAssetsWorkspace,
  type TeaCmsAssetsBootProps,
} from "./site-editor/assets.tsx";
import { mountPreviewMug } from "./site-editor/mug.ts";
import { initPluginFrames } from "./site-editor/plugins.ts";
import {
  TeaCmsEditorWorkspace,
  type TeaCmsEditorBootProps,
} from "./site-editor/prose.tsx";
import { mountStandaloneSidebarIslands } from "./site-editor/shell-layout.tsx";

function detachChildFragment(el: Element | null): DocumentFragment {
  const fragment = document.createDocumentFragment();
  if (el) {
    fragment.append(...Array.from(el.childNodes));
  }
  return fragment;
}

runClientBoot(() => {
  const disposers: Array<() => void> = [
    mountClientRoot("teacms-editor-root", (editorRoot) => {
      const props = readJsonScript<TeaCmsEditorBootProps>(
        "teacms-editor-props",
      );
      if (!props) return null;
      const initialProseFragment = detachChildFragment(
        editorRoot.querySelector("#prose-editor-host"),
      );
      const initialPreviewSrcDoc =
        editorRoot
          .querySelector<HTMLIFrameElement>("#page-preview-frame")
          ?.getAttribute("srcdoc") ?? "";
      return createElement(TeaCmsEditorWorkspace, {
        ...props,
        initialProseFragment,
        initialPreviewSrcDoc,
        onMountPreview: mountPreviewMug,
      });
    }),
    mountClientRoot("teacms-assets-root", () => {
      const props = readJsonScript<TeaCmsAssetsBootProps>(
        "teacms-assets-props",
      );
      return props ? createElement(TeaCmsAssetsWorkspace, props) : null;
    }),
  ];

  if (document.getElementById("site-plugin-root")) {
    disposers.push(bindUiEnhancements(document));
    disposers.push(mountStandaloneSidebarIslands());
    initPluginFrames();
  }

  return () => {
    for (const dispose of disposers) {
      dispose();
    }
  };
});
