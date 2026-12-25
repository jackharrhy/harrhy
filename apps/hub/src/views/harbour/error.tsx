import type { RemixNode } from "remix/component";
import { HarbourShell } from "./shell.tsx";
import { chipLinkStyles, pageTitleStyles } from "./styles.ts";

const COPY = {
  404: {
    title: "Page not found",
    body: "That page doesn't exist on siliconharbour.dev, or it moved. Try one of these instead:",
  },
  500: {
    title: "Something went wrong",
    body: "The site hit an error loading that page. Try again in a moment, or head somewhere else:",
  },
} as const;

const LINKS = [
  ["/events", "Events"],
  ["/directory", "Directory"],
  ["/jobs", "Jobs"],
  ["/news", "News"],
] as const;

/** Silicon Harbour's own 404 and 500 pages, inside the site shell. */
export function renderHarbourErrorPage(status: 404 | 500): RemixNode {
  const copy = COPY[status];
  return (
    <HarbourShell title={`${copy.title} · siliconharbour.dev`}>
      <article style="max-width:36rem;margin:3rem auto;text-align:center">
        <p style="margin:0;font:600 0.8rem ui-monospace,monospace;letter-spacing:0.08em;color:var(--hui-muted)">
          {status}
        </p>
        <h1 mix={[pageTitleStyles]} style="margin:0.25rem 0 0.75rem">
          {copy.title}
        </h1>
        <p style="margin:0 0 1.5rem;color:var(--hui-ink);line-height:1.6">
          {copy.body}
        </p>
        <nav style="display:flex;gap:0.5rem;justify-content:center;flex-wrap:wrap">
          <a href="/" mix={[chipLinkStyles]}>
            Home
          </a>
          {LINKS.map(([href, label]) => (
            <a key={href} href={href} mix={[chipLinkStyles]}>
              {label}
            </a>
          ))}
        </nav>
      </article>
    </HarbourShell>
  );
}
