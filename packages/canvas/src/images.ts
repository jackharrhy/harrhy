/**
 * Off-thread thumbnail downscaling + Cache API + zoom-aware LOD for large
 * reference boards.
 *
 * Keeps zoomed-out and mobile boards lightweight by swapping same-origin images
 * to a downscaled WebP thumbnail generated in a Web Worker, then promoting
 * individual visible images to full resolution only when zoomed in.
 */

const CACHE_NAME = "ref-board-images-v2";
const THUMB_SOURCE_RE = /^\/(?:asset\/site|media|previews)\//;

export interface BoardImageLoaderOptions {
  thumbWorkerUrl?: string;
  maxSide?: number;
}

function defaultMaxSide(): number {
  if (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: coarse), (max-width: 52rem)").matches
  ) {
    return 640;
  }
  return 1024;
}

export class BoardImageLoader {
  private worker: Worker | null = null;
  private urls = new Map<string, string>();
  private waiting = new Map<string, Set<HTMLImageElement>>();
  private requested = new Set<string>();
  private detail = new WeakMap<HTMLImageElement, boolean>();
  private maxSide: number;
  private disposed = false;

  constructor(options?: BoardImageLoaderOptions) {
    this.maxSide = options?.maxSide ?? defaultMaxSide();
    const workerUrl = options?.thumbWorkerUrl ?? "/assets/ref-thumb-worker.js";
    if (typeof Worker !== "undefined" && typeof window !== "undefined") {
      try {
        this.worker = new Worker(workerUrl, { type: "module" });
        this.worker.addEventListener(
          "message",
          (event: MessageEvent<{ source: string; image: Blob | null }>) => {
            if (this.disposed) return;
            const { source, image } = event.data;
            this.requested.delete(source);
            const group = this.waiting.get(source);
            if (!group?.size) return;
            if (!image) {
              for (const element of group) {
                if (element.isConnected) this.show(element, source);
              }
              return;
            }
            const url = this.saveUrl(source, image);
            for (const element of group) {
              if (element.isConnected) this.show(element, url);
            }
          },
        );
      } catch {
        this.worker = null;
      }
    }
  }

  load(element: HTMLImageElement, source: string): void {
    element.dataset.original = source;
    if (
      !THUMB_SOURCE_RE.test(source) ||
      typeof caches === "undefined" ||
      typeof window === "undefined"
    ) {
      if (element.getAttribute("src") !== source) element.src = source;
      element.dataset.imageState = "ready";
      return;
    }

    let group = this.waiting.get(source);
    if (!group) {
      group = new Set();
      this.waiting.set(source, group);
    }
    group.add(element);

    const known = this.urls.get(source);
    if (known) {
      this.show(element, known);
      return;
    }

    const cacheKey = `${source}#w=${this.maxSide}`;
    void caches
      .open(CACHE_NAME)
      .then((cache) => cache.match(cacheKey))
      .then(async (cached) => {
        if (this.disposed || !element.isConnected) return;
        if (cached) {
          const url = this.saveUrl(source, await cached.blob());
          this.show(element, url);
        } else if (this.worker) {
          // Let the worker fetch & downscale once instead of double-downloading full-res on the main thread.
          if (!this.requested.has(source)) {
            this.requested.add(source);
            // Worker.postMessage does not take a target origin.
            // oxlint-disable-next-line unicorn/require-post-message-target-origin
            this.worker.postMessage({ source, maxSide: this.maxSide });
          }
        } else {
          this.show(element, source);
        }
      })
      .catch(() => {
        if (!this.disposed) this.show(element, source);
      });
  }

  setDetail(element: HTMLImageElement, highRes: boolean): void {
    if (this.detail.get(element) === highRes) return;
    this.detail.set(element, highRes);
    const source = element.dataset.original;
    if (source) this.show(element, this.urls.get(source) ?? source);
  }

  forget(element: HTMLImageElement): void {
    const source = element.dataset.original;
    if (!source) return;
    const group = this.waiting.get(source);
    group?.delete(element);
    if (group?.size) return;
    this.waiting.delete(source);
    const url = this.urls.get(source);
    if (url) {
      URL.revokeObjectURL(url);
      this.urls.delete(source);
    }
  }

  destroy(): void {
    this.disposed = true;
    this.worker?.terminate();
    this.worker = null;
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
    this.urls.clear();
    this.waiting.clear();
    this.requested.clear();
  }

  private saveUrl(source: string, image: Blob): string {
    const existing = this.urls.get(source);
    if (existing) return existing;
    const url = URL.createObjectURL(image);
    this.urls.set(source, url);
    return url;
  }

  private show(element: HTMLImageElement, preview: string): void {
    if (!element.isConnected) return;
    const desired = this.detail.get(element)
      ? element.dataset.original!
      : preview;
    if (element.getAttribute("src") !== desired) {
      element.src = desired;
    }
    element.dataset.imageState = "ready";
  }
}
