import { css, type Handle } from "remix/component";
import { createCanvas } from "../canvas-view";
import { worldStyles } from "../world-styles";
import {
  DEFAULT_MAP_ID,
  resolveWvMapEntry,
  type WorldMapId,
} from "../wv-parity-config";

const Canvas = createCanvas();

const documentStyles = css({
  margin: 0,
  background: "#0f1116",
  color: "#f4f4f5",
});

const hallStyles = css({
  position: "relative",
  height: "100dvh",
  overflow: "hidden",
  "& canvas": {
    width: "100%",
    height: "100%",
    display: "block",
    touchAction: "none",
  },
  "& canvas:focus": { outline: "none" },
});

export function HomePage(
  handle: Handle<{ nonce?: string; roomId?: WorldMapId }>,
) {
  return () => {
    const map = resolveWvMapEntry(null, handle.props.roomId ?? DEFAULT_MAP_ID);
    return (
      <html lang="en">
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width,initial-scale=1" />
          <script
            type="module"
            nonce={handle.props.nonce}
            src="/assets/boot.js"
          />
          <title>{`World | ${map.title}`}</title>
        </head>
        <body mix={documentStyles}>
          <main
            id="hall"
            data-room={map.id}
            data-mode="fps"
            mix={[hallStyles, worldStyles]}
          >
            <Canvas />
            <span class="reticle" aria-hidden="true" />
          </main>
        </body>
      </html>
    );
  };
}
