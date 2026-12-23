import { startDoodle, type DoodleHandle } from "./auth-doodle/doodle-webgl.js";

const original = document.querySelector<HTMLCanvasElement>(
  "canvas.auth-art[data-doodle]",
);
const layer = original?.parentElement;
const preference = matchMedia("(prefers-reduced-motion: reduce)");
const scheme = matchMedia("(prefers-color-scheme: dark)");

let renderer: DoodleHandle | undefined;
let canvas: HTMLCanvasElement | null = original;
let entrance: Animation | undefined;

function setup(): void {
  entrance?.cancel();
  renderer?.stop();
  canvas?.remove();
  if (!original || !layer) return;

  const next = original.cloneNode() as HTMLCanvasElement;
  canvas = next;
  layer.appendChild(next);

  const fallback = () => {
    entrance?.cancel();
    next.remove();
  };

  try {
    renderer = startDoodle(next, {
      id: original.dataset.doodle,
      day: original.dataset.day,
      settings: JSON.parse(original.dataset.settings || "{}") as Record<
        string,
        number
      >,
      dark: scheme.matches,
      motion: !preference.matches,
      onFallback: fallback,
    });
    if (!renderer.supported) {
      fallback();
      return;
    }
    const opacity = scheme.matches ? 0.65 : 0.55;
    if (preference.matches) {
      next.style.opacity = String(opacity);
    } else {
      entrance = next.animate([{ opacity: 0 }, { opacity }], {
        duration: 900,
        easing: "cubic-bezier(0.16, 1, 0.3, 1)",
        fill: "forwards",
      });
    }
  } catch {
    renderer?.stop();
    fallback();
  }
}

setup();
preference.addEventListener("change", setup);
scheme.addEventListener("change", setup);
