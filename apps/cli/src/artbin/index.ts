import { parseArgs } from "node:util";
import { loadConfig, type HarrhyAuthConfig } from "../config.ts";
import { wantsJson } from "../format.ts";
import { ArtbinHttpClient } from "./client.ts";
import { runArtbinScrape } from "./scrapers.ts";
import { runArtbinUpload, type ArtbinIo } from "./upload.ts";

const DEFAULT_IO: ArtbinIo = {
  stdout: (t) => process.stdout.write(t),
  stderr: (t) => process.stderr.write(t),
};

const ARTBIN_USAGE = `Usage: harrhy artbin <command> [options]

Commands:
  upload <path> --folder <slug> [options]   Upload a local file, directory tree, or archive
  scrape <site|all> [options]               Run idempotent site scrapers (sadgrl, katamari, texturetown, early-web-graphics, thejang)
  folders [--json]                          List folders in Artbin

Run \`harrhy artbin <command> --help\` for command-specific options.
`;

const FOLDERS_USAGE = `Usage: harrhy artbin folders [--json]

List all folders in Artbin with direct and recursive file counts.
`;

function formatTable(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): string {
  const widths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)),
  );
  const fmt = (cols: readonly string[]) =>
    cols
      .map((c, i) => (c ?? "").padEnd(widths[i] ?? 0))
      .join("  ")
      .trimEnd();
  return `${[
    fmt(headers),
    widths.map((w) => "-".repeat(w)).join("  "),
    ...rows.map((r) => fmt(r)),
  ].join("\n")}\n`;
}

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

  io.stderr(`Unknown artbin subcommand: ${sub}\n\n${ARTBIN_USAGE}`);
  return 2;
}
