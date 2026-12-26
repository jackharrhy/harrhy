import {
  cleanLinkUrl,
  fitMediaDimensions,
  type JsonCanvasNode,
} from "@harrhy/canvas/json-canvas";
import { parseHttpUrl, uid } from "@harrhy/orbit/std";

export { uid };

interface JsonMutationResult extends Record<string, unknown> {
  ok: boolean;
  error?: string;
}

export function parseAsUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  if (
    !/^https?:\/\//i.test(trimmed) &&
    !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/.*)?$/i.test(trimmed)
  ) {
    return null;
  }
  const parsed = parseHttpUrl(trimmed, { defaultHttps: true });
  if (!parsed || !parsed.hostname.includes(".")) return null;
  return cleanLinkUrl(parsed.href);
}

async function readImageFileDimensions(
  file: File,
): Promise<{ width: number; height: number }> {
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    return { width: 320, height: 240 };
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const dims = await new Promise<{ w: number; h: number } | null>(
      (resolve) => {
        const img = new Image();
        const timer = window.setTimeout(() => resolve(null), 3000);
        img.addEventListener(
          "load",
          () => {
            window.clearTimeout(timer);
            resolve(
              img.naturalWidth > 0 && img.naturalHeight > 0
                ? { w: img.naturalWidth, h: img.naturalHeight }
                : null,
            );
          },
          { once: true },
        );
        img.addEventListener(
          "error",
          () => {
            window.clearTimeout(timer);
            resolve(null);
          },
          { once: true },
        );
        img.src = objectUrl;
      },
    );
    if (!dims) return { width: 320, height: 240 };
    return fitMediaDimensions(dims.w, dims.h);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function mutateRefJson(
  url: string,
  payload: Record<string, unknown>,
): Promise<JsonMutationResult> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
    });
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        error: "Session expired or read-only — please sign in again.",
      };
    }
    const data = (await res.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!res.ok || !data || data.ok === false) {
      const msg =
        typeof data?.error === "string" && data.error.trim()
          ? data.error.trim()
          : `Could not save changes (HTTP ${res.status}).`;
      return { ok: false, error: msg };
    }
    return { ...data, ok: true };
  } catch {
    return {
      ok: false,
      error: "Network error — changes could not be saved.",
    };
  }
}

export async function uploadRefImage(opts: {
  basePath: string;
  boardId: string;
  file: File;
  pos: { x: number; y: number };
  centered?: boolean;
}): Promise<{ ok: true; node: JsonCanvasNode } | { ok: false; error: string }> {
  const { basePath, boardId, file, pos, centered = false } = opts;
  if (!file.type.startsWith("image/")) {
    return {
      ok: false,
      error: `"${file.name}" is not a supported image file.`,
    };
  }
  const dims = await readImageFileDimensions(file);
  const x = centered ? Math.round(pos.x - dims.width / 2) : Math.round(pos.x);
  const y = centered ? Math.round(pos.y - dims.height / 2) : Math.round(pos.y);

  const form = new FormData();
  form.set("intent", "uploadImage");
  form.set("boardId", boardId);
  form.set("file", file);
  form.set("x", String(x));
  form.set("y", String(y));
  form.set("width", String(dims.width));
  form.set("height", String(dims.height));

  try {
    const res = await fetch(basePath, {
      method: "POST",
      headers: { Accept: "application/json" },
      body: form,
    });
    const out = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
      node?: JsonCanvasNode;
    } | null;
    if (!res.ok || !out?.ok || !out.node) {
      return {
        ok: false,
        error:
          out?.error ||
          `Upload failed for "${file.name}" (HTTP ${res.status}).`,
      };
    }
    return { ok: true, node: out.node };
  } catch {
    return {
      ok: false,
      error: `Network error while uploading "${file.name}".`,
    };
  }
}
