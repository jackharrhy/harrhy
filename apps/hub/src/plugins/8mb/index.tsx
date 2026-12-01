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
});
