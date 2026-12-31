import { parseArgs } from "node:util";
import { runOrb } from "../commands/orb.ts";
import { loadConfig, type HarrhyAuthConfig } from "../config.ts";
import { formatTable, wantsJson } from "../format.ts";
import { ArtbinHttpClient } from "./client.ts";
import { runArtbinFind, runArtbinStats } from "./find.ts";
import { runArtbinScrape } from "./scrapers.ts";
import { runArtbinUpload, type ArtbinIo } from "./upload.ts";

const DEFAULT_IO: ArtbinIo = {
  stdout: (t) => process.stdout.write(t),
  stderr: (t) => process.stderr.write(t),
};

const ARTBIN_ORB_OPS = new Set([
  "listFolders",
  "getFolder",
  "listFiles",
  "fileFacets",
  "listFolderTreeFiles",
  "getFile",
  "listTags",
  "stats",
  "lucky",
  "createFolder",
  "updateFolder",
  "moveFolder",
  "deleteFolder",
  "registerFile",
  "updateFile",
  "deleteFile",
  "createTag",
  "tagFile",
  "untagFile",
]);

const ARTBIN_USAGE = `Usage: harrhy artbin <command> [options]

Commands:
  find [query...] [options]                 Search files via ArtbinOrb (aliases: search, f)
  stats [query...] [options]                Faceted counts & sizes by kind/ext/resolution/source/folder (alias: facets)
  folders [--json]                          List folders in Artbin (alias: ls)
  upload <path> --folder <slug> [options]   Upload a local file, directory tree, or archive
  scrape <site|all> [options]               Run idempotent site scrapers (sadgrl, katamari, texturetown, early-web-graphics, thejang)
  <orbOp> [args...]                         Call any ArtbinOrb operation directly (e.g. getFile, tagFile, lucky)

Run \`harrhy artbin <command> --help\` for command-specific options.
`;

const FOLDERS_USAGE = `Usage: harrhy artbin folders [--json]

List all folders in Artbin with direct and recursive file counts.
`;

async function runArtbinFolders(
  argv: readonly string[],
  ctx: { cfg: HarrhyAuthConfig; io: ArtbinIo; client?: ArtbinHttpClient },
): Promise<number> {
  let json = false;
  try {
    const parsed = parseArgs({
      args: [...argv],
      options: {
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
    if (parsed.values.help) {
      ctx.io.stdout(FOLDERS_USAGE);
      return 0;
    }
    json = parsed.values.json;
  } catch (err) {
    ctx.io.stderr(
      `${err instanceof Error ? err.message : String(err)}\n\n${FOLDERS_USAGE}`,
    );
    return 2;
  }

  const client = ctx.client ?? new ArtbinHttpClient({ cfg: ctx.cfg });
  if (!client.hasToken()) {
    ctx.io.stderr("Not signed in. Run `harrhy login`.\n");
    return 3;
  }

  const folders = await client.listFolders(true);
  if (wantsJson(json)) {
    ctx.io.stdout(`${JSON.stringify({ folders }, null, 2)}\n`);
    return 0;
  }

  if (folders.length === 0) {
    ctx.io.stdout("No folders found.\n");
    return 0;
  }

  ctx.io.stdout(
    formatTable(
      ["SLUG", "NAME", "DIRECT", "TOTAL"],
      folders.map((f) => [
        f.slug,
        f.name,
        String(f.directFileCount ?? f.file_count ?? 0),
        String(f.totalFileCount ?? f.file_count ?? 0),
      ]),
    ),
  );
  return 0;
}

export async function runArtbin(
  argv: readonly string[],
  options?: {
    cfg?: HarrhyAuthConfig;
    io?: ArtbinIo;
    client?: ArtbinHttpClient;
    fetchImpl?: typeof fetch;
  },
): Promise<number> {
  const cfg = options?.cfg ?? loadConfig();
  const io = options?.io ?? DEFAULT_IO;
  const [sub, ...rest] = argv;

  if (!sub || sub === "-h" || sub === "--help" || sub === "help") {
    io.stdout(ARTBIN_USAGE);
    return 0;
  }

  if (sub === "find" || sub === "search" || sub === "f") {
    return runArtbinFind(rest, { cfg, io, client: options?.client });
  }

  if (sub === "stats" || sub === "facets") {
    return runArtbinStats(rest, { cfg, io, client: options?.client });
  }

  if (sub === "upload") {
    return runArtbinUpload(rest, { cfg, io, client: options?.client });
  }

  if (sub === "scrape") {
    return runArtbinScrape(rest, {
      cfg,
      io,
      client: options?.client,
      fetchImpl: options?.fetchImpl,
    });
  }

  if (sub === "folders" || sub === "ls") {
    return runArtbinFolders(rest, { cfg, io, client: options?.client });
  }

  if (ARTBIN_ORB_OPS.has(sub)) {
    return runOrb(["artbin", sub, ...rest], { cfg, io });
  }

  io.stderr(`Unknown artbin subcommand: ${sub}\n\n${ARTBIN_USAGE}`);
  return 2;
}
