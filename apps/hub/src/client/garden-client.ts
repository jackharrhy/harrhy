import PicoCADViewer from "./mug/pico-cad-viewer.js";
import cuppaModel from "./mug/cuppa.txt?raw";

let currentMug:
  | { canvas: HTMLCanvasElement; viewer: InstanceType<typeof PicoCADViewer> }
  | undefined;

function mountMug(): void {
  const slot = document.querySelector<HTMLElement>("[data-mug-slot]");
  if (!slot) return;
  const home = slot.dataset.mugHome === "true";
  const width = home ? 250 : 100;
  const height = home ? 180 : 50;

  if (!currentMug) {
    const canvas =
      slot.querySelector("canvas") ?? document.createElement("canvas");
    canvas.setAttribute("aria-label", "Spinning tea mug");
    const viewer = new PicoCADViewer({
      canvas,
      fov: 15,
      resolution: { width, height },
    });
    currentMug = { canvas, viewer };
    viewer.backgroundColor = [0, 0, 0, 0];
    viewer.load(cuppaModel);

    let spin = 0;
    const draw = (dt: number) => {
      spin += dt;
      viewer.setTurntableCamera(8, spin, 0.07, { x: 0, y: 0.6, z: 0 });
      viewer.setLightDirectionFromCamera();
    };
    viewer.startDrawLoop(draw);
    window.addEventListener("pagehide", () => viewer.stopDrawLoop());
    window.addEventListener("pageshow", (event) => {
      if (event.persisted) viewer.startDrawLoop(draw);
    });
  }

  currentMug.canvas.width = width;
  currentMug.canvas.height = height;
  currentMug.canvas.style.margin = home ? "4rem 0" : "0";
  currentMug.viewer.setResolution(width, height);
  if (currentMug.canvas.parentElement !== slot) {
    slot.replaceChildren(currentMug.canvas);
  }
}

async function mountNowPlaying(): Promise<void> {
  const slot = document.querySelector<HTMLElement>("[data-now-playing]");
  if (!slot) return;
  const debug = slot.dataset.debug === "true";
  try {
    const res = await fetch(
      `/tools/lastfm/now-playing${debug ? "?debug" : ""}`,
      { cache: "no-store" },
    );
    if (res.status === 204 || !res.ok) {
      slot.innerHTML = "";
      slot.style.minHeight = "0";
      slot.style.margin = "0";
      return;
    }
    const html = await res.text();
    slot.innerHTML = html;
    slot.style.opacity = "1";
  } catch {
    slot.innerHTML = "";
  }
}

function hydratePage(): void {
  mountMug();
  void mountNowPlaying();
}

function shouldInterceptUrl(url: URL): boolean {
  if (url.origin !== location.origin) return false;
  if (
    url.pathname.startsWith("/auth/") ||
    url.pathname.startsWith("/clank") ||
    url.pathname.startsWith("/spaces/") ||
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/asset/") ||
    url.pathname.startsWith("/assets/") ||
    url.pathname === "/world" ||
    url.pathname.endsWith(".xml")
  ) {
    return false;
  }
  return true;
}

async function swapToUrl(url: URL): Promise<void> {
  const res = await fetch(url.href, {
    headers: { Accept: "text/html" },
  });
  const html = await res.text();
  const nextDoc = new DOMParser().parseFromString(html, "text/html");
  const nextShell = nextDoc.querySelector("[data-garden-shell]");
  const curShell = document.querySelector("[data-garden-shell]");
  if (!nextShell || !curShell) {
    location.href = url.href;
    return;
  }

  // Merge any new Remix style tags from nextDoc into current head
  const existingStyles = new Set(
    Array.from(document.head.querySelectorAll("style[data-rmx-style]")).map(
      (s) => s.getAttribute("data-rmx-style"),
    ),
  );
  for (const styleEl of nextDoc.head.querySelectorAll(
    "style[data-rmx-style]",
  )) {
    const key = styleEl.getAttribute("data-rmx-style");
    if (key && !existingStyles.has(key)) {
      document.head.appendChild(document.importNode(styleEl, true));
    }
  }

  const applyDom = () => {
    document.title = nextDoc.title;
    curShell.replaceWith(document.importNode(nextShell, true));
    mountMug();
    if (url.hash) {
      document.getElementById(url.hash.slice(1))?.scrollIntoView();
    } else {
      window.scrollTo(0, 0);
    }
  };

  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (document.startViewTransition && !reducedMotion) {
    const transition = document.startViewTransition(applyDom);
    await transition.finished.catch(() => {});
  } else {
    applyDom();
  }

  void mountNowPlaying();
}

// Smooth client-side navigation with View Transitions for Garden pages
const nav = (
  window as unknown as {
    navigation?: {
      addEventListener(
        type: "navigate",
        listener: (event: {
          canIntercept: boolean;
          hashChange: boolean;
          downloadRequest: string | null;
          formData: FormData | null;
          destination: { url: string };
          intercept(opts: { handler: () => Promise<void> }): void;
        }) => void,
      ): void;
    };
  }
).navigation;

if (nav) {
  nav.addEventListener("navigate", (event) => {
    if (
      !event.canIntercept ||
      event.hashChange ||
      event.downloadRequest !== null ||
      event.formData
    ) {
      return;
    }
    const dest = new URL(event.destination.url);
    if (!shouldInterceptUrl(dest)) return;
    event.intercept({
      handler: () => swapToUrl(dest),
    });
  });
}

hydratePage();
