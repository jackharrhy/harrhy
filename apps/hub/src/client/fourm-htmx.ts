// htmx for 4orm pages, bundled from node_modules. The SSE extension registers
// on the same htmx instance and only acts where `hx-ext="sse"` is set.
import htmx from "htmx.org";
import "htmx-ext-sse";

declare global {
  interface Window {
    htmx: typeof htmx;
  }
}

window.htmx = htmx;
