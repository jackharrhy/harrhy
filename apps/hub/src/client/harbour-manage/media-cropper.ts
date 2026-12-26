export const HARBOUR_MANAGE_CLIENT_URL = "/assets/harbour-manage-client.js";

export type CropBg = "transparent" | "#ffffff" | "#18181b";
type CropFitMode = "fit" | "fill";

interface CropZoomBounds {
  min: number;
  max: number;
  step: number;
}

interface CropUploadOptions {
  uploadPath: string;
  folder: string;
  slug: string;
  replaceKey: string;
  outW: number;
  outH: number;
  signal?: AbortSignal;
}

interface CropStageCallbacks {
  getOutSize(): { outW: number; outH: number };
  onZoomChange(zoom: number, bounds?: CropZoomBounds): void;
  onImageError(): void;
}

interface CropStageController {
  attach(canvas: HTMLCanvasElement, signal: AbortSignal): void;
  loadSrc(src: string, fromUserFile: boolean): void;
  fit(mode: CropFitMode): void;
  setZoom(nextZoom: number): void;
  setBg(nextBg: CropBg): void;
  clear(): void;
  hasImage(): boolean;
  exportAndUpload(options: CropUploadOptions): Promise<string>;
}

export function createCropStageController(
  callbacks: CropStageCallbacks,
): CropStageController {
  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  let img: HTMLImageElement | null = null;
  let pendingLoad: { src: string; fromUserFile: boolean } | null = null;
  let loadSeq = 0;

  let zoom = 1;
  let panX = 0;
  let panY = 0;
  let bg: CropBg = "transparent";
  let dragging = false;
  let startX = 0;
  let startY = 0;
  let basePanX = 0;
  let basePanY = 0;

  function renderToCanvas(
    targetCtx: CanvasRenderingContext2D,
    w: number,
    h: number,
    stageWidth: number,
  ): void {
    targetCtx.clearRect(0, 0, w, h);
    if (bg !== "transparent") {
      targetCtx.fillStyle = bg;
      targetCtx.fillRect(0, 0, w, h);
    }
    if (!img || stageWidth <= 0) return;
    const ratio = w / stageWidth;
    const drawW = img.naturalWidth * zoom * ratio;
    const drawH = img.naturalHeight * zoom * ratio;
    const dx = (w - drawW) / 2 + panX * ratio;
    const dy = (h - drawH) / 2 + panY * ratio;
    targetCtx.imageSmoothingEnabled = true;
    targetCtx.imageSmoothingQuality = "high";
    targetCtx.drawImage(img, dx, dy, drawW, drawH);
  }

  function draw(): void {
    if (!ctx || !canvas) return;
    renderToCanvas(ctx, canvas.width, canvas.height, canvas.width);
  }

  function fit(mode: CropFitMode): void {
    if (!img || !canvas) return;
    const scaleX = canvas.width / Math.max(1, img.naturalWidth);
    const scaleY = canvas.height / Math.max(1, img.naturalHeight);
    zoom =
      mode === "fill" ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);
    panX = 0;
    panY = 0;
    const min = Math.min(0.2, zoom * 0.4);
    const max = Math.max(3, zoom * 3);
    const step = (max - min) / 140;
    draw();
    callbacks.onZoomChange(zoom, { min, max, step });
  }

  function startImageLoad(src: string, fromUserFile: boolean): void {
    if (!src) return;
    const seq = ++loadSeq;
    const next = new Image();
    let resolved = src;
    if (!fromUserFile && src.startsWith("https://siliconharbour.dev/")) {
      resolved = `/manage/image-proxy?url=${encodeURIComponent(src)}`;
    } else if (!fromUserFile) {
      next.crossOrigin = "anonymous";
    }
    next.addEventListener("load", () => {
      if (seq !== loadSeq) return;
      img = next;
      const { outW, outH } = callbacks.getOutSize();
      if (canvas) {
        fit(outW === outH ? "fit" : "fill");
      }
    });
    next.addEventListener("error", () => {
      if (seq !== loadSeq) return;
      callbacks.onImageError();
    });
    next.src = resolved;
  }

  function loadSrc(src: string, fromUserFile: boolean): void {
    if (!src) return;
    if (!canvas) {
      pendingLoad = { src, fromUserFile };
      return;
    }
    pendingLoad = null;
    startImageLoad(src, fromUserFile);
  }

  function attach(canvasEl: HTMLCanvasElement, signal: AbortSignal): void {
    canvas = canvasEl;
    ctx = canvasEl.getContext("2d");
    dragging = false;

    canvasEl.addEventListener(
      "pointerdown",
      (e) => {
        if (!img) return;
        dragging = true;
        startX = e.clientX;
        startY = e.clientY;
        basePanX = panX;
        basePanY = panY;
        canvasEl.setPointerCapture(e.pointerId);
      },
      { signal },
    );

    canvasEl.addEventListener(
      "pointermove",
      (e) => {
        if (!dragging || !canvas) return;
        const rect = canvas.getBoundingClientRect();
        const scale = canvas.width / Math.max(1, rect.width);
        panX = basePanX + (e.clientX - startX) * scale;
        panY = basePanY + (e.clientY - startY) * scale;
        draw();
      },
      { signal },
    );

    const endDrag = () => {
      dragging = false;
    };
    canvasEl.addEventListener("pointerup", endDrag, { signal });
    canvasEl.addEventListener("pointercancel", endDrag, { signal });

    canvasEl.addEventListener(
      "wheel",
      (e) => {
        if (!img) return;
        e.preventDefault();
        zoom = Math.max(0.1, Math.min(8, zoom * (e.deltaY < 0 ? 1.08 : 0.92)));
        draw();
        callbacks.onZoomChange(zoom);
      },
      { passive: false, signal },
    );

    signal.addEventListener(
      "abort",
      () => {
        if (canvas === canvasEl) {
          canvas = null;
          ctx = null;
          dragging = false;
        }
      },
      { once: true },
    );

    if (pendingLoad) {
      const next = pendingLoad;
      pendingLoad = null;
      startImageLoad(next.src, next.fromUserFile);
    } else if (img) {
      draw();
    }
  }

  return {
    attach,
    loadSrc,
    fit,
    setZoom(nextZoom) {
      zoom = nextZoom;
      draw();
    },
    setBg(nextBg) {
      bg = nextBg;
      draw();
    },
    clear() {
      loadSeq++;
      pendingLoad = null;
      img = null;
      if (ctx && canvas) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
    },
    hasImage() {
      return Boolean(img);
    },
    async exportAndUpload(options) {
      if (!img) {
        throw new Error("Choose an image first.");
      }
      const stageWidth =
        canvas?.width ?? (options.outW > options.outH ? 480 : 296);
      const outCanvas = document.createElement("canvas");
      outCanvas.width = options.outW;
      outCanvas.height = options.outH;
      const outCtx = outCanvas.getContext("2d");
      if (!outCtx) {
        throw new Error("Canvas unavailable");
      }
      renderToCanvas(outCtx, options.outW, options.outH, stageWidth);
      const blob = await new Promise<Blob>((resolve, reject) => {
        outCanvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error("Export failed"))),
          "image/webp",
          0.9,
        );
      });
      const fd = new FormData();
      fd.append("file", blob, `${options.slug}.webp`);
      fd.append("folder", options.folder);
      fd.append("slug", options.slug);
      if (options.replaceKey) {
        fd.append("replace_key", options.replaceKey);
      }
      const res = await fetch(options.uploadPath, {
        method: "POST",
        body: fd,
        signal: options.signal,
      });
      const json = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !json.url) {
        throw new Error(json.error || "Upload failed");
      }
      return json.url;
    },
  };
}
