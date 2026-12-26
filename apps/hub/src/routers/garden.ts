import { createRouter } from "remix/router";
import { get, route } from "remix/routes";
import { handleAuthBounceCallback, type PdsSession } from "@harrhy/atproto";
import { warnCurrentLog } from "../logging.ts";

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
  serveGardenAsset?(request: Request, name: string): Promise<Response>;
  handlePublicPluginRequest?(props: {
    request: Request;
    url: URL;
    pluginId: string;
    subpath: string;
  }): Promise<Response>;
}

const gardenRoutes = route({
  authCallback: get("/_auth/callback"),
  pluginPublicGet: get("/_plugins/:pluginId/*subpath"),
  asset: get("/asset/*path"),
  lastFm: get("/tools/lastfm/now-playing"),
  rss: get("/:source/rss.xml"),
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
        if (request.headers.get("X-Remix-Frame") === "true") {
          return new Response("", {
            status: 200,
            headers: {
              "Content-Type": "text/html; charset=utf-8",
              "Cache-Control": "no-store",
              "X-Garden-Redirect": bounce.toString(),
            },
          });
        }
        return Response.redirect(bounce.toString(), 303);
      }
      return new Response("Private page", { status: 403 });
    }

    const visibleNotes = canSeePrivate
      ? allNotes
      : allNotes.filter((n) => n.visibility !== "private");

    if (matched) {
      const response = await deps.renderGardenPageHtml({
        note: matched,
        allNotes: visibleNotes,
        origin: url.origin,
      });
      if (
        matched.customLayout === "fullpage" ||
        matched.customLayout === "standalone" ||
        matched.customLayout === "bare"
      ) {
        response.headers.set("X-Garden-Layout", "standalone");
      }
      return response;
    }
    return deps.renderGardenNotFoundHtml({
      allNotes: visibleNotes,
      origin: url.origin,
    });
  }

  router.map(gardenRoutes, {
    actions: {
      async authCallback({ request }) {
        return handleAuthBounceCallback(request, deps.getSessionSecret());
      },

      async pluginPublicGet({ request, url, params }) {
        if (!deps.handlePublicPluginRequest) {
          return new Response("Not found", { status: 404 });
        }
        return deps.handlePublicPluginRequest({
          request,
          url,
          pluginId: params.pluginId,
          subpath: params.subpath ?? "",
        });
      },

      async asset({ request, params }) {
        if (!deps.serveGardenAsset) {
          return new Response("Not found", { status: 404 });
        }
        const name = (params.path ?? "")
          .split("/")
          .map(decodeURIComponent)
          .join("/");
        return deps.serveGardenAsset(request, name);
      },

      async lastFm({ request, url }) {
        const wantsJson =
          url.searchParams.get("format") === "json" ||
          (request.headers.get("Accept") ?? "")
            .toLowerCase()
            .includes("application/json");
        let nowPlayingTrack: {
          name: string;
          artist: string;
          album?: string;
          url: string;
          image?: string;
        } | null = null;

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
              signal: AbortSignal.any([
                request.signal,
                AbortSignal.timeout(5000),
              ]),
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
                nowPlayingTrack = {
                  name: track.name ?? "",
                  artist: track.artist?.["#text"] ?? "",
                  album: track.album?.["#text"] || undefined,
                  url: track.url ?? "https://www.last.fm/user/jackharrhy",
                  image: track.image?.[2]?.["#text"] || undefined,
                };
              }
            }
          } catch (err) {
            warnCurrentLog("garden.lastfm_failed", err);
          }
        }

        if (wantsJson) {
          return Response.json(
            { track: nowPlayingTrack },
            { headers: { "Cache-Control": "no-store" } },
          );
        }

        if (nowPlayingTrack) {
          return deps.renderNowPlayingFragment(nowPlayingTrack);
        }
        return new Response("", {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
          },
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
