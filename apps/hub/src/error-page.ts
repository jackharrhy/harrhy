import { BRANDS } from "@harrhy/orbit/brand";

/**
 * Friendly 404 and 500 pages for hub apps that don't draw their own: the
 * app's brand emoji and colour, a short message and a way home. Only browser
 * navigations get them; API clients keep their JSON or plain-text errors.
 */

const COPY = {
  404: ["Nothing here", "That page doesn't exist, or it moved."],
  500: ["Something broke", "That one's on us. Try again in a moment."],
} as const;

export type ErrorStatus = keyof typeof COPY;

/** A GET/HEAD from a browser that wants a page, not data. */
export function wantsHtml(request: Request): boolean {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  return (request.headers.get("Accept") ?? "").includes("text/html");
}

/** Bare error responses (plain text or empty) that are safe to replace. */
export function isBareError(res: Response): boolean {
  if (res.status !== 404 && res.status < 500) return false;
  const type = res.headers.get("Content-Type") ?? "";
  return type === "" || type.startsWith("text/plain");
}

const escape = (s: string) =>
  s.replace(
    /[&<>"]/g,
    (c) => `&${{ "&": "amp", "<": "lt", ">": "gt", '"': "quot" }[c]};`,
  );

export function brandedErrorPage(
  status: ErrorStatus,
  brandId: string,
): Response {
  const brand = BRANDS[brandId];
  const color = brand?.color ?? "#64748b";
  const [title, body] = COPY[status];
  const name = escape(brand?.label ?? "harrhy.xyz");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · ${name}</title><link rel="icon" type="image/png" href="/favicon.png"><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 ui-sans-serif,system-ui,sans-serif;color:#1f2937;background:linear-gradient(160deg,color-mix(in oklab,${color} 18%,#fff),color-mix(in oklab,${color} 6%,#fff))}
main{text-align:center;padding:2rem;max-width:28rem}
.tile{width:5.5rem;height:5.5rem;margin:0 auto 1.25rem;border-radius:1.25rem;display:grid;place-items:center;font-size:3rem;background:linear-gradient(135deg,color-mix(in oklab,${color} 84%,#fff),${color});box-shadow:inset 0 0 0 2px rgb(255 255 255/.3),0 6px 20px color-mix(in oklab,${color} 35%,transparent)}
.code{font:600 .8rem ui-monospace,monospace;letter-spacing:.08em;color:color-mix(in oklab,${color} 60%,#1f2937)}
h1{margin:.25rem 0 .5rem;font-size:1.6rem}
p{margin:0 0 1.5rem;color:#4b5563}
a{display:inline-block;padding:.55rem 1.1rem;border-radius:999px;background:#1f2937;color:#fff;text-decoration:none;font-weight:600}
</style></head><body><main><div class="tile" aria-hidden="true">${brand?.emoji ?? ""}</div><div class="code">${status}</div><h1>${title}</h1><p>${body}</p><a href="/">Back to ${name}</a></main></body></html>`;
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
