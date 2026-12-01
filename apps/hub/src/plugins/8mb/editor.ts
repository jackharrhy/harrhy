import type { ProseComponentRenderer } from "@harrhy/prose";
import { makeHeader, makeInput } from "../../client/prose-node-ui.ts";

export const renderEightMbNode: ProseComponentRenderer = (dom, ctx) => {
  const props = { ...ctx.props };
  dom.appendChild(
    makeHeader(
      "8mb Video Compressor",
      "Browser-local WebCodecs + FFmpeg WASM · Cross-Origin Isolated (COOP/COEP)",
      ctx.deleteNode,
    ),
  );
  const controls = document.createElement("div");
  controls.className = "prose-plugin-controls";
  const row = document.createElement("div");
  row.className = "prose-plugin-row";
  row.appendChild(
    makeInput("Default target size (MB)", props.targetMb ?? "8", (val) => {
      ctx.updateProps({ ...props, targetMb: val.trim() || "8" });
    }),
  );
  controls.appendChild(row);
  dom.appendChild(controls);
};
