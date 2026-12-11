/**
 * GUIDE: Remix 3.4 traps & canonical idioms (vs React / Remix 2).
 *
 * Key traps that trip humans and coding agents:
 * 1. Components receive `handle: Handle<Props>` and return a ZERO-ARG render fn
 *    `() => ...` that reads `handle.props`. (NOT `(props) => ...`!)
 * 2. Static styles use `css({ ... })` passed via `mix={...}`, never raw `<style>` blobs.
 * 3. Raw HTML / JSON script bodies use `innerHTML={unsafeHTML(...)}`.
 * 4. Boolean HTML attributes like `data-rmx-document` are passed as booleans, not `"true"`.
 * 5. Routing uses `createRouter` (`remix/router`) + `route`/`get`/`post` (`remix/routes`),
 *    never hand-rolled `if (url.pathname === ...)`.
 */
import { css, unsafeHTML, type Handle } from "remix/component";
import { createRouter } from "remix/router";
import { get, route } from "remix/routes";

interface CardProps {
  title: string;
  href: string;
  bootJson?: string;
}

const cardStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "6px",
  padding: "12px",
  borderRadius: "8px",
  border: "1px solid var(--hui-border, #e7e4df)",
});

// Correct Remix 3.4 component signature: Handle<Props> -> () => JSX
export function CanonicalCard(handle: Handle<CardProps>) {
  return () => {
    const { title, href, bootJson } = handle.props;
    return (
      <article mix={cardStyles}>
        <a href={href} data-rmx-document>
          {title}
        </a>
        {bootJson ? (
          <script type="application/json" innerHTML={unsafeHTML(bootJson)} />
        ) : null}
      </article>
    );
  };
}

// Canonical Remix 3 router wiring
const routes = route({
  health: get("/health"),
});

export function createExampleRouter() {
  const router = createRouter();
  router.map(routes, {
    actions: {
      health: () => Response.json({ ok: true }),
    },
  });
  return router;
}
