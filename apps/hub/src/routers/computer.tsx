import { handleAuthBounceCallback } from "@harrhy/atproto";
import { redirectToAuthBounce } from "@harrhy/orbit/http";
import { ButtonLink, Heading, Text } from "@harrhy/ui/native";
import { themeRoot, themeStyles } from "@harrhy/ui/theme";
import { css } from "remix/component";
import { createRouter } from "remix/router";
import { get, post, route } from "remix/routes";
import { reveal, type HubContext } from "../context.ts";
import { compactGraphiteTheme, renderHtml } from "../views/html.ts";
import { getAuthStoreStub } from "../orb-bindings.gen.ts";
import {
  isRoom,
  account,
  type Room,
  type MembershipChange,
} from "../orbs/world-membership.ts";
import { worldAccess } from "../views/world-access.tsx";
import {
  COMPUTER_FONTS_CSS,
  renderComputerSpecPage,
} from "../views/computer/spec.tsx";
import { FBT1_BOND, fbt1CssVars } from "../views/computer/fbt1-tokens.gen.ts";

async function identity(room: Room, did: string) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode("world/" + room + "/" + did),
  );
  return Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

const routes = route({
  home: get("/"),
  spec: get("/spec"),
  login: get("/login"),
  callback: get("/_auth/callback"),
  play: get("/play/"),
  resource: get("/play/*file"),
  membership: post("/membership"),
  grant: post("/join/grant"),
});

function unavailable(status = 503) {
  return Response.json(
    { error: "Workshop unavailable" },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

const validPort = (p: number) => Number.isInteger(p) && p > 0 && p <= 65535;

// Only the local Odin room can serve the bundle and issue a grant. Never
// forward browser credentials or let the caller select an upstream host.
export function handleComputerRequest(
  app: "computer" | "world",
  { request, url, hub }: { request: Request; url: URL; hub: HubContext },
) {
  const router = createRouter();
  const world = app === "world";
  const title = world ? "World" : "Computer";
  const room = request.headers.get("x-room");
  const ports = {
    workshop: Number(hub.env.WORLD_LOCAL_PORT),
    loft: Number(hub.env.WORLD_LOFT_PORT),
  };

  const port = ports.workshop;
  const secret = hub.env.WORLD_LOCAL_SECRET;
  const enabled = validPort(port) && secret && secret.length >= 32;
  const origin = "http://127.0.0.1:" + port;
  const root = world ? "index.html" : "displays.html";
  const selected =
    world && url.searchParams.get("room") === "loft" && validPort(ports.loft)
      ? "loft"
      : "workshop";
  const membership = (id: Room, did: string, change?: MembershipChange) =>
    getAuthStoreStub(hub.env).worldMembership(id, did, change);
  async function seat(id: Room, code: string, build = "", protocol = "") {
    if (!secret || !validPort(ports[id])) return unavailable();
    return fetch("http://127.0.0.1:" + ports[id] + "/internal/seat", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(3500),
      headers: {
        Authorization: secret,
        "X-Room-Origin": url.origin,
        "X-Room": id,
        "X-Build": build,
        "X-Protocol": protocol,
        "X-Seat": code,
      },
    });
  }
  async function invalidate(id: Room, subject: string) {
    const result = await seat(id, "revoke." + subject).catch(() => null);
    await result?.body?.cancel();
    return result?.ok;
  }
  async function resource(file: string) {
    if (!enabled) return unavailable();
    if (
      !/^(?:[a-zA-Z0-9_-]+\.(?:js|wgsl|wasm)|apps\/[a-zA-Z0-9_-]+\.wasm|game\.(?:pack|index)|boot\.json|displays\.html|index\.html)$/.test(
        file,
      )
    )
      return unavailable(404);
    const headers = new Headers();
    const range = request.headers.get("range");
    if (range) headers.set("Range", range);
    const res = await fetch(origin + "/" + file, {
      headers,
      redirect: "error",
    });
    const out = new Headers(res.headers);
    out.set("Cross-Origin-Opener-Policy", "same-origin");
    out.set("Cross-Origin-Embedder-Policy", "require-corp");
    out.set("Cache-Control", "no-store");
    return new Response(res.body, { status: res.status, headers: out });
  }
  router.map(routes, {
    actions: {
      async home() {
        const session = await hub.auth.readSession(request);
        const access =
          world && session ? await membership(selected, session.did) : null;
        const page = await renderHtml(
          <html lang="en" mix={[themeStyles(compactGraphiteTheme), themeRoot]}>
            <head>
              <title>{title}</title>
              <meta
                name="viewport"
                content="width=device-width, initial-scale=1"
              />
              {!world && (
                <style>{`${COMPUTER_FONTS_CSS}
:root { ${fbt1CssVars(FBT1_BOND)} }
body {
  margin: 0;
  background: var(--fb-bg-desk);
  color: var(--fb-ink-primary);
  font-family: "Inter", system-ui, -apple-system, sans-serif;
}
`}</style>
              )}
            </head>
            <body>
              <main
                mix={css({
                  maxWidth: "40rem",
                  margin: "14vh auto",
                  padding: "2rem",
                  display: "grid",
                  gap: "1.25rem",
                  justifyItems: "start",
                })}
              >
                <Heading level={1}>
                  {world
                    ? selected === "loft"
                      ? "World · Loft"
                      : "World · Workshop"
                    : title}
                </Heading>
                <Text>
                  {world
                    ? "Visit a shared room or sign in to manage editing. Move with WASD and look around with the mouse."
                    : "Try the instrument displays running on Computer in your browser."}
                </Text>
                {session && <Text>Signed in as {session.handle}</Text>}
                {world && validPort(ports.loft) && (
                  <nav aria-label="Rooms">
                    <ButtonLink
                      variant={
                        selected === "workshop" ? "primary" : "secondary"
                      }
                      href="/?room=workshop"
                    >
                      Workshop
                    </ButtonLink>{" "}
                    <ButtonLink
                      variant={selected === "loft" ? "primary" : "secondary"}
                      href="/?room=loft"
                    >
                      Loft
                    </ButtonLink>
                  </nav>
                )}
                {enabled ? (
                  <ButtonLink
                    href={world ? "/play/?room=" + selected : "/play/"}
                    data-rmx-document
                  >
                    {world
                      ? session
                        ? (access?.edit ? "Edit " : "Visit ") + selected
                        : "Play as guest"
                      : "Open displays"}
                  </ButtonLink>
                ) : (
                  <Text>The local workshop is offline.</Text>
                )}
                {!world && (
                  <ButtonLink variant="secondary" href="/spec">
                    Read the specification
                  </ButtonLink>
                )}
                {!session && (
                  <ButtonLink
                    variant="secondary"
                    href={world ? "/login?room=" + selected : "/login"}
                    data-rmx-document
                  >
                    Sign in to Harrhy
                  </ButtonLink>
                )}
                {world &&
                  session &&
                  worldAccess({
                    room: selected,
                    did: session.did,
                    access,
                    delayed: url.searchParams.has("delayed"),
                  })}
              </main>
            </body>
          </html>,
        );
        page.headers.set("Cache-Control", "private, no-store");
        return page;
      },
      async spec() {
        if (world) return new Response("Not found", { status: 404 });
        const theme = url.searchParams.get("theme");
        return renderHtml(
          renderComputerSpecPage(theme === "dark" || theme === "graphite"),
        );
      },
      async membership() {
        if (
          !world ||
          url.protocol !== "https:" ||
          request.headers.get("origin") !== url.origin ||
          request.headers.get("content-type")?.split(";")[0] !==
            "application/x-www-form-urlencoded"
        )
          return unavailable(403);
        const session = await hub.auth.readSession(request);
        if (!session) return unavailable(401);
        const data = await request.formData();
        const id = data.get("room"),
          action = data.get("action");
        if (!isRoom(id) || (id === "loft" && !validPort(ports.loft)))
          return unavailable(400);
        let change: MembershipChange;
        if (action === "invite" || action === "revoke") {
          const subject = String(data.get("subject") ?? "").trim();
          if (!account(subject))
            return new Response(
              "Enter the account ID shown on the recipient’s World page.",
              { status: 400 },
            );
          change = { action, subject };
        } else if (
          action === "accept" ||
          action === "leave" ||
          action === "request"
        )
          change = { action };
        else return unavailable(400);
        if (!(await membership(id, session.did, change)))
          return new Response(
            "You cannot make that change. Refresh the room access page.",
            { status: 403 },
          );
        const next = new URL("/?room=" + id, url);
        if (change.action === "revoke" || change.action === "leave") {
          const subject =
            change.action === "revoke" ? change.subject : session.did;
          if (!(await invalidate(id, await identity(id, subject))))
            next.searchParams.set("delayed", "1");
        }
        return Response.redirect(next, 303);
      },
      login() {
        return redirectToAuthBounce(
          hub.auth.buildSubdomainOrigin(url, "auth"),
          url.origin + (world ? "/?room=" + selected : "/"),
        );
      },
      callback() {
        return handleAuthBounceCallback(
          request,
          reveal(hub.secrets.sessionSecret),
        );
      },
      play() {
        const id = url.searchParams.get("room");
        if (
          world &&
          id !== "workshop" &&
          !(id === "loft" && validPort(ports.loft))
        )
          return unavailable(404);
        return resource(root);
      },
      resource({ params }) {
        return resource(params.file ?? "");
      },
      async grant() {
        if (
          !world ||
          !enabled ||
          !secret ||
          url.protocol !== "https:" ||
          request.headers.get("origin") !== url.origin ||
          (room !== "workshop" && room !== "loft") ||
          !["join", "reserve", "renew"].includes(
            request.headers.get("x-travel") ?? "",
          )
        )
          return unavailable(403);
        const destination = ports[room];
        if (!validPort(destination)) return unavailable();
        const build = request.headers.get("x-build");
        const protocol = request.headers.get("x-protocol");
        if (
          !build ||
          !/^[a-f0-9]{64}$/.test(build) ||
          !protocol ||
          !/^\d+\.\d+$/.test(protocol)
        )
          return unavailable(400);
        const session = await hub.auth.readSession(request);
        const access = session && (await membership(room, session.did));
        const subject =
          session && access?.edit ? await identity(room, session.did) : null;
        const renew = request.headers.get("x-travel") === "renew";
        const playerId = request.headers.get("x-player");
        if (
          renew &&
          (!subject || !playerId || !/^[1-9][0-9]{0,9}$/.test(playerId))
        )
          return unavailable(403);
        const code = renew
          ? "renew." + playerId + "." + subject
          : subject
            ? "edit." + subject
            : "guest";
        const res = await seat(room, code, build, protocol);
        if (renew) {
          await res.body?.cancel();
          return res.ok
            ? new Response(null, { status: 204 })
            : unavailable(res.status);
        }
        if (!res.ok) return unavailable(res.status);
        // An owner may have revoked access while the authority allocated
        // the ticket. Never hand out a stale editor grant.
        if (
          subject &&
          session &&
          !(await membership(room, session.did))?.edit
        ) {
          await res.body?.cancel();
          await invalidate(room, subject);
          return unavailable(403);
        }
        const { player, ticket, certificate } = (await res.json()) as {
          player: number;
          ticket: string;
          certificate: string;
        };
        return Response.json(
          {
            player,
            ticket,
            certificate,
            guest: !subject,
            // Only the pinned game connection leaves the Hub. Admissions
            // and bundle reads always use the loopback service above.
            host: hub.env.WORLD_QUIC_HOST || url.hostname,
            port: destination,
            portals: validPort(ports.loft)
              ? { loft: "loft", workshop: "workshop" }
              : {},
          },
          { headers: { "Cache-Control": "no-store" } },
        );
      },
    },
  });
  return router.fetch(
    request.url === url.href ? request : new Request(url.href, request),
  );
}
