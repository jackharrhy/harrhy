import { defineSitePlugin } from "@harrhy/teacms/plugins";
import { renderHtml } from "../../views/html.ts";
import { renderEightMbPublic } from "./ssr.tsx";

export const eightMbPlugin = defineSitePlugin({
  id: "8mb",
  name: "8mb Video Compressor",
  description:
    "Client-side WebCodecs + FFmpeg WASM video compressor with automatic COOP/COEP cross-origin isolation.",
  defaultSites: ["jack"],
  components: [
    {
      name: "EightMb",
      label: "8mb Video Compressor",
      description:
        "Compress and trim videos locally in the browser (enables COOP/COEP isolation on the page)",
      isolated: true,
      defaultProps: {
        targetMb: "8",
      },
    },
  ],
  cms: {
    tabs: [
      {
        id: "tool",
        label: "8mb",
        slot: "main",
        async render() {
          return renderHtml(renderEightMbPublic({ targetMb: "8" }));
        },
      },
    ],
  },
  public: {
    async handleRequest({ subpath, getRuntimeAsset }) {
      const clean = subpath.replace(/^\/+/, "");
      if (!clean.startsWith("runtime/")) {
        return new Response("Not found", { status: 404 });
      }
      const rel = clean.slice("runtime/".length).replace(/^\/+/, "");
      if (
        !rel ||
        rel.includes("..") ||
        !(rel.startsWith("ffmpeg/") || rel.startsWith("ffmpeg-mt/"))
      ) {
        return new Response("Not found", { status: 404 });
      }
      const obj = await getRuntimeAsset?.(`8mb/${rel}`);
      if (!obj) {
        return new Response("FFmpeg runtime not uploaded to R2", {
          status: 404,
        });
      }
      const contentType = rel.endsWith(".wasm")
        ? "application/wasm"
        : "application/javascript; charset=utf-8";
      return new Response(obj.body, {
        headers: {
          "Content-Type": contentType,
          "Cache-Control": "public, max-age=31536000, immutable",
          "Cross-Origin-Resource-Policy": "same-origin",
        },
      });
    },
  },
});
