/** Browser entrypoint for Where the Plow's Replay Studio. */
import { mountClientRoot } from "@harrhy/orbit/remix";
import maplibreCss from "maplibre-gl/dist/maplibre-gl.css?inline";
import { createElement } from "remix/component";
import { ReplayStudio } from "./replay-app.tsx";

mountClientRoot(
  "plow-replay-root",
  (_host, signal) => {
    const style = document.createElement("style");
    style.textContent = maplibreCss;
    document.head.appendChild(style);
    signal.addEventListener("abort", () => style.remove(), { once: true });
    return createElement(ReplayStudio, {});
  },
  { clear: true, flush: true },
);
