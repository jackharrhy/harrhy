import { themeRoot, themeStyles } from "@harrhy/ui/theme";
import { clientEntry, ref, type Handle } from "remix/component";
import { worldviewDarkTheme, worldviewLightTheme } from "../editor-styles.ts";
import { EditorController } from "./editor/controller.ts";
import { EditorStatusbarAndOverlays } from "./editor/dialogs.tsx";
import { EditorInspector } from "./editor/inspector.tsx";
import { EditorTopbar } from "./editor/topbar.tsx";
import { EditorViewports, type ViewportRefs } from "./editor/viewports.tsx";

export const EditorApp = clientEntry(
  `file:///app/assets/editor-app.tsx#EditorApp`,
  function EditorAppComponent(handle: Handle) {
    const controller = new EditorController();
    let rootEl: HTMLElement | null = null;
    let workspaceEl: HTMLElement | null = null;
    let uvSvg: SVGSVGElement | null = null;
    const viewportRefs: Partial<ViewportRefs> = {};

    const unsubscribe = controller.subscribe(() => {
      if (!handle.signal.aborted) handle.update();
    });

    handle.signal.addEventListener(
      "abort",
      () => {
        unsubscribe();
        controller.dispose();
      },
      { once: true },
    );

    handle.queueTask(() => {
      if (
        !rootEl ||
        !workspaceEl ||
        !viewportRefs.viewports ||
        !viewportRefs.perspective ||
        !viewportRefs.xy ||
        !viewportRefs.xz ||
        !viewportRefs.yz ||
        !uvSvg
      ) {
        return;
      }
      void controller.mount({
        root: rootEl,
        workspace: workspaceEl,
        viewports: viewportRefs.viewports,
        canvases: {
          perspective: viewportRefs.perspective,
          xy: viewportRefs.xy,
          xz: viewportRefs.xz,
          yz: viewportRefs.yz,
        },
        uvSvg,
        signal: handle.signal,
      });
    });

    return () => {
      const ws = controller.workspace.state();
      const theme =
        controller.resolvedTheme === "light"
          ? worldviewLightTheme
          : worldviewDarkTheme;

      return (
        <div
          mix={[
            themeStyles(theme),
            themeRoot,
            ref((node: HTMLElement) => {
              rootEl = node;
            }),
          ]}
        >
          <main class="editor-shell">
            <EditorTopbar controller={controller} />
            <div
              class="editor-workspace"
              data-inspector-open={String(ws.inspectorOpen)}
              mix={ref((node: HTMLElement) => {
                workspaceEl = node;
              })}
            >
              <EditorViewports
                controller={controller}
                onRefs={(next) => Object.assign(viewportRefs, next)}
              />
              <EditorInspector
                controller={controller}
                onUvRef={(svg) => {
                  uvSvg = svg;
                }}
              />
            </div>
            <EditorStatusbarAndOverlays controller={controller} />
          </main>
        </div>
      );
    };
  },
);
