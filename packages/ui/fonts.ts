import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Middleware } from "remix/router";

const packageDir = fileURLToPath(new URL(".", import.meta.url));
const fontsDir = join(packageDir, "fonts");
const fontFilePattern = /^[A-Za-z0-9._-]+\.woff2$/;

export function serveUiFonts(options?: {
  cacheControl?: string;
}): Middleware {
  const cacheControl = options?.cacheControl ?? "public, max-age=86400";
  return async (context, next) => {
    if (context.method !== "GET" && context.method !== "HEAD") return next();
    const { pathname } = context.url;
    let filePath: string | undefined;
    let contentType: string | undefined;
    if (pathname === "/fonts.css") {
      filePath = join(packageDir, "fonts.css");
      contentType = "text/css; charset=utf-8";
    } else if (pathname.startsWith("/fonts/")) {
      const name = pathname.slice("/fonts/".length);
      if (fontFilePattern.test(name)) {
        filePath = join(fontsDir, name);
        contentType = "font/woff2";
      }
    }
    if (!filePath || !contentType) return next();
    try {
      const data = await readFile(filePath);
      return new Response(context.method === "HEAD" ? null : data, {
        status: 200,
        headers: {
          "Content-Type": contentType,
          "Content-Length": String(data.byteLength),
          "Cache-Control": cacheControl,
        },
      });
    } catch {
      return next();
    }
  };
}
