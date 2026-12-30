import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, normalize, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createNodeSqlStorage } from "@harrhy/orbit";
import { createSluggersDirectoryStore } from "../src/orbs/sluggers/directory-store.ts";
import { createSluggersStore } from "../src/orbs/sluggers/store.ts";
import { createSluggersRouter } from "../src/routers/sluggers.tsx";

const port = Number(process.env.PORT ?? 4255);
const exportPath = process.env.SLUGGERS_EXPORT_PATH;
const assetRoot = process.env.SLUGGERS_ASSET_ROOT
  ? resolve(process.env.SLUGGERS_ASSET_ROOT)
  : null;
const LOCAL_OPERATOR_DID = "did:plc:jack-local";

const FONT_MAP: Record<string, string> = {
  "cezanne.otf": "FOT-NewCezanne Pro M.otf",
  "rodin.otf": "FOT-NewRodin Pro EB.otf",
  "happiness.otf": "FOT-PopHappinessStd-EB.otf",
  "bolt.otf": "ITC Bolt Bold Regular.otf",
};

const FONTS_CSS = `@font-face { font-family: SluggersCezanne; src: url('/fonts/cezanne.otf') format('opentype'); font-display: swap; }
@font-face { font-family: SluggersRodin; src: url('/fonts/rodin.otf') format('opentype'); font-display: swap; }
@font-face { font-family: SluggersHappiness; src: url('/fonts/happiness.otf') format('opentype'); font-display: swap; }
@font-face { font-family: SluggersBolt; src: url('/fonts/bolt.otf') format('opentype'); font-display: swap; }
`;

const directory = await createSluggersDirectoryStore(
  createNodeSqlStorage(new DatabaseSync(":memory:")),
  { operatorDid: LOCAL_OPERATOR_DID },
);

const stores = new Map<
  string,
  Awaited<ReturnType<typeof createSluggersStore>>
>();

async function getStore(slug: string) {
  let store = stores.get(slug);
  if (!store) {
    store = await createSluggersStore(
      createNodeSqlStorage(new DatabaseSync(":memory:")),
      { leagueSlug: slug, operatorDid: LOCAL_OPERATOR_DID },
    );
    stores.set(slug, store);
  }
  return store;
}

if (exportPath) {
  const raw = JSON.parse(await readFile(exportPath, "utf8"));
  const slug = raw.league_slug ?? "lil-slug-crew";
  const name = raw.league_name ?? "Lil' Slug Crew";
  const seasons = Array.isArray(raw.seasons) ? raw.seasons : [];
  const latestSeason = seasons[seasons.length - 1];
  const defaultStore = await getStore(slug);
  const report = defaultStore.importHistoricalArchive(raw);
  directory.createLeague(
    {
      slug,
      name,
      description: "",
      visibility: "public",
      emoji: raw.emoji ?? "⚾",
      theme: raw.theme ?? "sky",
      latestSeasonNumber: latestSeason?.id ?? null,
      latestSeasonState: latestSeason?.state ?? null,
      latestSeasonStartedAt: latestSeason?.started_at ?? null,
      latestSeasonEndedAt: latestSeason?.ended_at ?? null,
      teamsCount: report.counts.teams,
      matchesCount: report.counts.matches,
    },
    LOCAL_OPERATOR_DID,
  );
  console.log(
    `[sluggers-local] Imported ${report.leagueSlug}: ${report.counts.teams} teams, ${report.counts.players} players, ${report.counts.stats} characters, ${report.counts.matches} matches, ${report.counts.matchBattingOrders} frozen lineups, ${report.counts.matchPlayerStats} box-score rows`,
  );
}

const router = createSluggersRouter({
  directory: {
    listPublicLeagues: async () => directory.listPublicLeagues(),
    listAllLeagues: async () => directory.listAllLeagues(),
    listLeaguesForDid: async (did) => directory.listLeaguesForDid(did),
    getLeague: async (slug) => directory.getLeague(slug),
    canViewLeague: async (slug, did) => directory.canViewLeague(slug, did),
    getRole: async (slug, did) => directory.getRole(slug, did),
    listLeagueMembers: async (slug) => directory.listLeagueMembers(slug),
    listLeagueInvites: async (slug) => directory.listLeagueInvites(slug),
    createLeague: async (input, actorDid) =>
      directory.createLeague(input, actorDid),
    updateLeagueSettings: async (slug, input, actorDid) =>
      directory.updateLeagueSettings(slug, input, actorDid),
    createInvite: async (input, actorDid) =>
      directory.createInvite(input, actorDid),
    inspectInvite: async (code) => directory.inspectInvite(code),
    claimInvite: async (code, actorDid, actorHandle) =>
      directory.claimInvite(code, actorDid, actorHandle),
  },
  getViewer: async () => ({
    did: LOCAL_OPERATOR_DID,
    handle: "harrhy",
    isOperator: true,
  }),
  readArchive: async (slug) => (await getStore(slug)).readArchive(),
  updateLeagueMeta: async (slug, input) => {
    (await getStore(slug)).updateLeagueMeta(input);
  },
});

const MIME: Record<string, string> = {
  ".png": "image/png",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".otf": "font/otf",
  ".woff2": "font/woff2",
};

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", `http://localhost:${port}`);

    if (url.pathname === "/fonts.css") {
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/css; charset=utf-8");
      res.setHeader("Cache-Control", "public, max-age=3600");
      res.end(assetRoot ? FONTS_CSS : "");
      return;
    }

    if (assetRoot && url.pathname.startsWith("/fonts/")) {
      const key = url.pathname.slice("/fonts/".length);
      const fileName = FONT_MAP[key];
      if (!fileName) {
        res.statusCode = 404;
        res.end("Not found");
        return;
      }
      const bytes = await readFile(resolve(assetRoot, "fonts", fileName));
      res.statusCode = 200;
      res.setHeader("Content-Type", "font/otf");
      res.setHeader("Cache-Control", "public, max-age=86400");
      res.end(bytes);
      return;
    }

    if (assetRoot && url.pathname.startsWith("/images/")) {
      const decoded = decodeURIComponent(url.pathname.slice("/images/".length));
      const cleanRel = normalize(decoded).replace(/^(\.\.(\/|\\|$))+/, "");
      const imagesBase = resolve(assetRoot, "sluggers_super_draft", "images");
      const fullPath = resolve(imagesBase, cleanRel);
      if (!fullPath.startsWith(imagesBase)) {
        res.statusCode = 403;
        res.end("Forbidden");
        return;
      }
      try {
        let bytes: Buffer;
        try {
          bytes = await readFile(fullPath);
        } catch {
          if (cleanRel.startsWith("players/headshots/")) {
            const fallbackPath = resolve(
              imagesBase,
              cleanRel.replace("players/headshots/", "players/sideview/right/"),
            );
            bytes = await readFile(fallbackPath);
          } else {
            throw new Error("not found");
          }
        }
        res.statusCode = 200;
        res.setHeader(
          "Content-Type",
          MIME[extname(fullPath).toLowerCase()] ?? "application/octet-stream",
        );
        res.setHeader("Cache-Control", "public, max-age=86400");
        res.end(bytes);
      } catch {
        res.statusCode = 404;
        res.end("Not found");
      }
      return;
    }

    const chunks: Buffer[] = [];
    if (req.method !== "GET" && req.method !== "HEAD") {
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
    }
    const request = new Request(url.toString(), {
      method: req.method,
      headers: req.headers as Record<string, string>,
      body: chunks.length > 0 ? Buffer.concat(chunks) : undefined,
    });
    const response = await router.fetch(request);
    res.statusCode = response.status;
    response.headers.forEach((v, k) => res.setHeader(k, v));
    const buf = Buffer.from(await response.arrayBuffer());
    res.end(buf);
  } catch (err) {
    res.statusCode = 500;
    res.end(String(err));
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(
    `[sluggers-local] Listening on http://127.0.0.1:${port}/ (assets: ${assetRoot ?? "none"})`,
  );
});
