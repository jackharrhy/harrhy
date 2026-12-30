import { handleAuthBounceCallback } from "@harrhy/atproto";
import { redirectToAuthBounce } from "@harrhy/orbit/http";
import { ButtonLink, Heading, Text } from "@harrhy/ui/native";
import { themeRoot, themeStyles } from "@harrhy/ui/theme";
import { css } from "remix/component";
import { createRouter } from "remix/router";
import { get, post, route } from "remix/routes";
import { reveal } from "../context.ts";
import { compactGraphiteTheme, renderHtml } from "../views/html.ts";
import type { HubAppContext } from "./app-registry.tsx";

const routes = route({
  home: get("/"),
  login: get("/login"),
  callback: get("/_auth/callback"),
  play: get("/play/"),
  resource: get("/play/*file"),
  grant: post("/join/grant"),
});

function unavailable(status = 503) {
  return Response.json(
    { error: "Workshop unavailable" },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

// Only the local Odin room can serve the bundle and issue a grant. Never
// forward browser credentials or let the caller select an upstream host.
export function handleComputerRequest(
  app: "computer" | "world",
  { request, url, hub }: Pick<HubAppContext, "request" | "url" | "hub">,
) {
  const router = createRouter();
  const world = app === "world";
  const title = world ? "World" : "Computer";
  const room = request.headers.get("x-room");
  const ports = {
    workshop: Number(hub.env.WORLD_LOCAL_PORT),
    loft: Number(hub.env.WORLD_LOFT_PORT),
  };
  const valid = (p: number) => Number.isInteger(p) && p > 0 && p <= 65535;
  const port = ports.workshop;
  const secret = hub.env.WORLD_LOCAL_SECRET;
  const enabled = valid(port) && secret && secret.length >= 32;
  const origin = "http://127.0.0.1:" + port;
  const root = world ? "index.html" : "displays.html";
  async function resource(file: string) {
    if (!enabled) return unavailable();
    if (
      !/^(?:[a-zA-Z0-9_-]+\.(?:js|wgsl|wasm)|apps\/displays\.wasm|game\.(?:pack|index)|boot\.json|displays\.html|index\.html)$/.test(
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
        return renderHtml(
          <html lang="en" mix={[themeStyles(compactGraphiteTheme), themeRoot]}>
            <head>
              <title>{title}</title>
              <meta
                name="viewport"
                content="width=device-width, initial-scale=1"
              />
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
                <Heading level={1}>{title}</Heading>
                <Text>
                  {world
                    ? "Join the shared workshop as a visitor. Move with WASD and look around with the mouse."
                    : "Try the instrument displays running on Computer in your browser."}
                </Text>
                {session && <Text>Signed in as {session.handle}</Text>}
                {enabled ? (
                  <ButtonLink
                    href={world ? "/play/?room=workshop" : "/play/"}
                    data-rmx-document
                  >
                    {world ? "Play as guest" : "Open displays"}
                  </ButtonLink>
                ) : (
                  <Text>The local workshop is offline.</Text>
                )}
                {!session && (
                  <ButtonLink
                    variant="secondary"
                    href="/login"
                    data-rmx-document
                  >
                    Sign in to Harrhy
                  </ButtonLink>
                )}
              </main>
            </body>
          </html>,
        );
      },
      login() {
        return redirectToAuthBounce(
          hub.auth.buildSubdomainOrigin(url, "auth"),
          url.origin + "/",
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
        if (world && id !== "workshop" && !(id === "loft" && valid(ports.loft)))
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
          !["join", "reserve"].includes(request.headers.get("x-travel") ?? "")
        )
          return unavailable(403);
        const destination = ports[room];
        if (!valid(destination)) return unavailable();
        const build = request.headers.get("x-build");
        const protocol = request.headers.get("x-protocol");
        if (
          !build ||
          !/^[a-f0-9]{64}$/.test(build) ||
          !protocol ||
          !/^\d+\.\d+$/.test(protocol)
        )
          return unavailable(400);
        // Local preview grants guest rights even when a Hub session exists.
        const res = await fetch(
          "http://127.0.0.1:" + destination + "/internal/seat",
          {
            method: "POST",
            redirect: "error",
            signal: AbortSignal.timeout(3500),
            headers: {
              Authorization: secret,
              "X-Room-Origin": url.origin,
              "X-Room": room,
              "X-Build": build,
              "X-Protocol": protocol,
              "X-Seat": "guest",
            },
          },
        );
        if (!res.ok) return unavailable(res.status);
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
            guest: true,
            port: destination,
            portals: valid(ports.loft)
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
