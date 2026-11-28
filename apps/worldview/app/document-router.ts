import { createRouter } from "remix/router";
import { render } from "remix/middleware/render";
import { csp } from "remix/middleware/csp";
import { browserAssets } from "./assets/build-manifest.ts";
import type { AppContext } from "./context.ts";
import controller from "./controller.tsx";
import { routes } from "./routes.ts";

const clientEntryFiles = {
  "editor-hosted-access-panel.tsx": browserAssets.editorHostedAccess,
  "editor-hosted-presence-panel.tsx": browserAssets.editorHostedPresence,
  "editor-pointer-readout.tsx": browserAssets.editorPointerReadout,
  "editor-face-inspector-panel.tsx": browserAssets.editorFaceInspector,
  "editor-readouts.tsx": browserAssets.editorReadouts,
  "editor-theme-control.tsx": browserAssets.editorTheme,
  "recovered-maps.tsx": browserAssets.recoveredMaps,
  "editor-versions-panel.tsx": browserAssets.editorVersions,
  "editor-hosted-source-panel.tsx": browserAssets.editorHostedSource,
  "editor-source-compare-panel.tsx": browserAssets.editorSourceCompare,
  "editor-material-browser-panel.tsx": browserAssets.editorMaterialBrowser,
  "editor-issues-panel.tsx": browserAssets.editorIssues,
  "editor-visibility-panel.tsx": browserAssets.editorVisibility,
  "editor-performance-panel.tsx": browserAssets.editorPerformancePanel,
  "editor-hosted-resources-panel.tsx": browserAssets.editorHostedResources,
  "editor-hosted-picker-panel.tsx": browserAssets.editorHostedPicker,
  "editor-fov-panel.tsx": browserAssets.editorFov,
  "editor-workspace-toggle.tsx": browserAssets.editorWorkspaceToggle,
  "editor-references-panel.tsx": browserAssets.editorReferences,
  "editor-layers-panel.tsx": browserAssets.editorLayers,
  "editor-groups-panel.tsx": browserAssets.editorGroups,
  "editor-document-controls-panel.tsx": browserAssets.editorDocumentControls,
  "editor-source-panel.tsx": browserAssets.editorSource,
  "editor-project-context-panel.tsx": browserAssets.editorProjectContext,
  "editor-selection-brushes-panel.tsx": browserAssets.editorSelectionBrushes,
  "editor-selection-commands-panel.tsx": browserAssets.editorSelectionCommands,
  "editor-edit-actions-panel.tsx": browserAssets.editorEditActions,
  "editor-tool-settings-panel.tsx": browserAssets.editorToolSettings,
  "editor-history-panel.tsx": browserAssets.editorHistory,
  "editor-entity-creation-panel.tsx": browserAssets.editorEntityCreation,
  "editor-transforms-panel.tsx": browserAssets.editorTransforms,
  "editor-geometry-panel.tsx": browserAssets.editorGeometry,
  "editor-entity-inspector-panel.tsx": browserAssets.editorEntityInspector,
  "editor-face-basics-panel.tsx": browserAssets.editorFaceBasics,
  "editor-face-texture-panel.tsx": browserAssets.editorFaceTexture,
  "editor-surface-panel.tsx": browserAssets.editorSurface,
  "editor-uv-controls-panel.tsx": browserAssets.editorUvControls,
  "editor-switch-map-panel.tsx": browserAssets.editorSwitchMap,
  "editor-clip-hull-panel.tsx": browserAssets.editorClipHull,
  "editor-sweep-panel.tsx": browserAssets.editorSweep,
  "editor-topology-panel.tsx": browserAssets.editorTopology,
  "editor-shape-panel.tsx": browserAssets.editorShape,
  "editor-transform-tool-panel.tsx": browserAssets.editorTransformTool,
  "editor-context-menu-panel.tsx": browserAssets.editorContextMenu,
  "editor-detached-maps-panel.tsx": browserAssets.editorDetachedMaps,
  "hosted-projects.tsx": browserAssets.hostedProjects,
  "hosted-viewer-panel.tsx": browserAssets.hostedViewerPanel,
  "viewer-source-panel.tsx": browserAssets.viewerSourcePanel,
  "viewer-camera-panel.tsx": browserAssets.viewerCameraPanel,
  "viewer-movement-panel.tsx": browserAssets.viewerMovementPanel,
  "viewer-overview-panel.tsx": browserAssets.viewerOverviewPanel,
  "viewer-walkability-panel.tsx": browserAssets.viewerWalkabilityPanel,
  "viewer-audio-panel.tsx": browserAssets.viewerAudioPanel,
  "viewer-diagnostics-panel.tsx": browserAssets.viewerDiagnosticsPanel,
  "viewer-chrome.tsx": browserAssets.viewerChrome,
  "new-map-setup.tsx": browserAssets.newMap,
  "project-maps.tsx": browserAssets.projectMaps,
  "project-new-map.tsx": browserAssets.projectNewMap,
  "project-access-page.tsx": browserAssets.projectAccess,
  "project-resources-page.tsx": browserAssets.projectResources,
};

export const documentRouter = createRouter<AppContext>({
  middleware: [
    async (_context, next) => {
      const response = await next();
      if (response.headers.get("Content-Type")?.startsWith("text/html"))
        response.headers.set("Cache-Control", "private, no-store");
      return response;
    },
    csp({
      policy: ({ nonce, context }) => {
        const url = new URL(context.request.url);
        const socketOrigin = `${url.protocol === "https:" ? "wss:" : "ws:"}//${url.host}`;
        return {
          defaultSrc: ["'none'"],
          scriptSrc: ["'self'", `'nonce-${nonce}'`],
          styleSrc: [
            "'self'",
            `'nonce-${nonce}'`,
            // Static shadow-root stylesheet in maps-renderer/src/element/index.ts.
            "'sha256-HD0vecafCm/lfeVmae0pT6AJYp4J+T/05thskD0CXew='",
          ],
          styleSrcAttr: ["'unsafe-inline'"],
          fontSrc: ["'self'", "data:"],
          imgSrc: ["'self'", "data:", "blob:", "https:", "http:"],
          connectSrc: [
            "'self'",
            socketOrigin,
            "blob:",
            "data:",
            "https:",
            "http:",
          ],
          workerSrc: ["'self'", "blob:"],
          formAction: ["'self'"],
          baseUri: ["'none'"],
          objectSrc: ["'none'"],
        };
      },
    }),
    render({
      assets: {
        async getScriptEntry(sourceId) {
          const href = Object.entries(clientEntryFiles).find(([filename]) =>
            sourceId.endsWith(`/app/assets/${filename}`),
          )?.[1];
          if (!href) throw new Error(`Unknown Maps client entry ${sourceId}`);
          return {
            href,
            preloads: [],
            importMap: { imports: {} },
          };
        },
      },
    }),
  ],
});
documentRouter.map(routes, controller);
