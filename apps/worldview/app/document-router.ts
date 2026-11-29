import { createRouter } from "remix/router";
import { render } from "remix/middleware/render";
import { csp } from "remix/middleware/csp";
import { browserAssets } from "./assets/build-manifest.ts";
import type { AppContext } from "./context.ts";
import controller from "./controller.tsx";
import { routes } from "./routes.ts";

const clientEntryFiles = {
  "editor-app.tsx": browserAssets.editorApp,
  "recovered-maps.tsx": browserAssets.recoveredMaps,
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
