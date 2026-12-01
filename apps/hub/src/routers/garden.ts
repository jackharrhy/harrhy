import { createRouter } from "remix/router";
import { get, route } from "remix/routes";
import {
  buildSessionCookie,
  sealSession,
  unsealAuthBounce,
  type PdsSession,
} from "@harrhy/atproto";
import type { WorldFleetSnapshot } from "../views/world-fleet.tsx";

interface GardenPageRecord {
  uri: string;
  cid: string;
  rkey: string;
  path?: string;
  title: string;
  subtitle?: string;
  ogImage?: string;
  customLayout?: string;
  content: string;
  createdAt: string;
  visibility: "public" | "private" | "url" | "author";
  theme?: string;
}

export interface GardenRouterDeps {
  getSession(request: Request): Promise<PdsSession | null>;
  getSessionSecret(): string;
  getAuthOrigin(url: URL): string;
  getLastFmApiKey(): string | undefined;
  listGardenNotes(): Promise<GardenPageRecord[]>;
  canViewPrivate(session: PdsSession): Promise<boolean>;
  renderGardenPageHtml(props: {
    note: GardenPageRecord;
    allNotes: GardenPageRecord[];
    origin: string;
  }): Promise<Response>;
  renderGardenNotFoundHtml(props: {
    allNotes: GardenPageRecord[];
    origin: string;
  }): Promise<Response>;
  renderRssXml(
    notes: GardenPageRecord[],
    source: "devblog" | "linkblog" | "posts",
    origin: string,
  ): string;
  renderNowPlayingFragment(track: {
    name: string;
    artist: string;
    album?: string;
    url: string;
    image?: string;
  }): Promise<Response>;
  resolveNote(
    notes: GardenPageRecord[],
    targetId: string,
  ): GardenPageRecord | undefined;
  fetchWorldFleet(): Promise<WorldFleetSnapshot>;
  renderWorldFleetHtml(props: {
    origin: string;
    snapshot: WorldFleetSnapshot;
  }): Promise<Response>;
}

const gardenRoutes = route({
  authCallback: get("/_auth/callback"),
  lastFm: get("/tools/lastfm/now-playing"),
  rss: get("/:source/rss.xml"),
  worldFleet: get("/world"),
  worldFleetApi: get("/api/world/fleet"),
  home: get("/"),
  note: get("/*path"),
});

export function createGardenRouter(deps: GardenRouterDeps) {
  const router = createRouter();

  async function serveNote(request: Request, url: URL, targetId: string) {
    const [session, allNotes] = await Promise.all([
      deps.getSession(request),
      deps.listGardenNotes(),
    ]);
    const canSeePrivate = session ? await deps.canViewPrivate(session) : false;
    const matched = deps.resolveNote(allNotes, targetId);

    if (matched && matched.visibility === "private" && !canSeePrivate) {
      if (!session) {
        const bounce = new URL("/bounce", deps.getAuthOrigin(url));
        bounce.searchParams.set("next", url.toString());
        return Response.redirect(bounce.toString(), 303);
      }
      return new Response("Private page", { status: 403 });
    }

    const visibleNotes = canSeePrivate
      ? allNotes
      : allNotes.filter((n) => n.visibility !== "private");

    if (matched) {
      return deps.renderGardenPageHtml({
        note: matched,
        allNotes: visibleNotes,
        origin: url.origin,
      });
    }
    return deps.renderGardenNotFoundHtml({
      allNotes: visibleNotes,
      origin: url.origin,
    });
  }

  router.map(gardenRoutes, {
    actions: {
      async authCallback({ url }) {
        const token = url.searchParams.get("token") ?? "";
        const next = url.searchParams.get("next") ?? "/";
        const safeNext = next.startsWith("/") ? next : "/";
        const session = await unsealAuthBounce(
          token,
          url.origin,
          deps.getSessionSecret(),
        );
        if (!session) {
          return new Response("Invalid or expired auth token", { status: 401 });
        }
        const sealed = await sealSession(session, deps.getSessionSecret());
        return new Response(null, {
          status: 303,
          headers: {
            Location: safeNext,
            "Set-Cookie": buildSessionCookie(sealed, url.origin),
          },
        });
      },

      async lastFm() {
        const apiKey = deps.getLastFmApiKey();
        if (apiKey) {
          try {
            const fmUrl = new URL("https://ws.audioscrobbler.com/2.0/");
            fmUrl.search = new URLSearchParams({
              method: "user.getRecentTracks",
              user: "jackharrhy",
              api_key: apiKey,
              format: "json",
              limit: "1",
            }).toString();
            const res = await fetch(fmUrl, {
              signal: AbortSignal.timeout(5000),
            });
            if (res.ok) {
              const data = (await res.json()) as {
                recenttracks?: {
                  track?: Array<{
                    name?: string;
                    url?: string;
                    artist?: { "#text"?: string };
                    album?: { "#text"?: string };
                    image?: Array<{ "#text"?: string }>;
                    "@attr"?: { nowplaying?: string };
                  }>;
                };
              };
              const track = data.recenttracks?.track?.[0];
              if (track?.["@attr"]?.nowplaying) {
                return deps.renderNowPlayingFragment({
                  name: track.name ?? "",
                  artist: track.artist?.["#text"] ?? "",
                  album: track.album?.["#text"] || undefined,
                  url: track.url ?? "https://www.last.fm/user/jackharrhy",
                  image: track.image?.[2]?.["#text"] || undefined,
                });
              }
            }
          } catch {
            // Fall through to empty response
          }
        }
        return new Response("", {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      },

      async rss({ params, url }) {
        const source = params.source;
        if (
          source !== "devblog" &&
          source !== "linkblog" &&
          source !== "posts"
        ) {
          return new Response("Not found", { status: 404 });
        }
        const notes = (await deps.listGardenNotes()).filter(
          (n) => n.visibility !== "private",
        );
        return new Response(deps.renderRssXml(notes, source, url.origin), {
          status: 200,
          headers: {
            "Content-Type": "application/rss+xml; charset=utf-8",
            "Cache-Control": "no-store",
          },
        });
      },

      async worldFleet({ url }) {
        const snapshot = await deps.fetchWorldFleet();
        return deps.renderWorldFleetHtml({
          origin: url.origin,
          snapshot,
        });
      },

      async worldFleetApi() {
        const snapshot = await deps.fetchWorldFleet();
        return Response.json(snapshot, {
          status: 200,
          headers: { "Cache-Control": "no-store" },
        });
      },

      async home({ request, url }) {
        return serveNote(request, url, "home");
      },

      async note({ request, url, params }) {
        const targetId = decodeURIComponent(params.path ?? "")
          .replace(/^\/+|\/+$/g, "")
          .toLowerCase();
        return serveNote(request, url, targetId || "home");
      },
    },
  });

  return router;
}
