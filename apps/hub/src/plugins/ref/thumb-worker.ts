const CACHE_NAME = "ref-board-images-v2";
const ALLOWED_PATH_RE = /^\/(?:asset\/site|media|previews)\//;

interface ThumbRequest {
  source: string;
  maxSide: number;
}

const queue: ThumbRequest[] = [];
let busy = false;

self.addEventListener(
  "message",
  (event: MessageEvent<ThumbRequest | string>) => {
    const payload = event.data;
    const source = typeof payload === "string" ? payload : payload?.source;
    const maxSide =
      typeof payload === "object" &&
      payload &&
      typeof payload.maxSide === "number" &&
      payload.maxSide >= 256 &&
      payload.maxSide <= 2048
        ? Math.round(payload.maxSide)
        : 1024;
    if (typeof source !== "string" || !ALLOWED_PATH_RE.test(source)) return;
    queue.push({ source, maxSide });
    if (!busy) void processQueue();
  },
);

async function processQueue(): Promise<void> {
  busy = true;
  while (queue.length > 0) {
    const req = queue.shift()!;
    const { source, maxSide } = req;
    const cacheKey = `${source}#w=${maxSide}`;
    try {
      const response = await fetch(source, { credentials: "same-origin" });
      if (!response.ok) throw new Error("Image unavailable");
      const type = response.headers.get("Content-Type")?.split(";", 1)[0];
      if (
        type !== "image/jpeg" &&
        type !== "image/png" &&
        type !== "image/webp"
      ) {
        throw new Error("Image type unsupported");
      }
      const original = await response.blob();
      if (type === "image/webp") {
        const header = new Uint8Array(
          await original.slice(0, 21).arrayBuffer(),
        );
        const extended =
          String.fromCharCode(...header.slice(12, 16)) === "VP8X";
        if (extended && (header[20]! & 0x02) !== 0) {
          throw new Error("Animated WebP");
        }
      }
      const bitmap = await createImageBitmap(original);
      let result: Blob = original;
      try {
        const longest = Math.max(bitmap.width, bitmap.height);
        if (longest > maxSide) {
          const factor = maxSide / longest;
          const width = Math.max(1, Math.round(bitmap.width * factor));
          const height = Math.max(1, Math.round(bitmap.height * factor));
          const canvas = new OffscreenCanvas(width, height);
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.drawImage(bitmap, 0, 0, width, height);
            result = await canvas.convertToBlob({
              type: "image/webp",
              quality: 0.82,
            });
          }
        }
      } finally {
        bitmap.close();
      }
      try {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(
          cacheKey,
          new Response(result, { headers: { "Content-Type": result.type } }),
        );
      } catch {
        // Ignore Cache API quota / private-browsing errors.
      }
      // DedicatedWorkerGlobalScope.postMessage does not take a target origin.
      // oxlint-disable-next-line unicorn/require-post-message-target-origin
      self.postMessage({ source, image: result });
    } catch {
      // oxlint-disable-next-line unicorn/require-post-message-target-origin
      self.postMessage({ source, image: null });
    }
  }
  busy = false;
}
