import { clientEntry, ref } from "remix/component";

export function createCanvas(
  loadClient?: () => Promise<{
    mount(canvas: HTMLCanvasElement, signal: AbortSignal): void;
  }>,
) {
  return clientEntry("file:///app/canvas.tsx#Canvas", function Canvas() {
    return () => (
      <canvas
        aria-label="World WebGPU viewport"
        tabIndex={0}
        mix={ref((canvas, signal) => {
          void loadClient?.()
            .then(({ mount }) => {
              if (!signal.aborted) mount(canvas, signal);
            })
            .catch(() => {
              if (!signal.aborted)
                canvas.parentElement
                  ?.querySelector("#wv-hud-status")
                  ?.replaceChildren("Could not load World.");
            });
        })}
      />
    );
  });
}
