import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import type { HarrhyAuthConfig } from "../config.ts";
import { formatTable, wantsJson } from "../format.ts";
import { ArtbinHttpClient, type ArtbinFile } from "./client.ts";
import type { ArtbinIo } from "./upload.ts";

const FIND_USAGE = `Usage: harrhy artbin find [query...] [options]

Search Artbin archive files via ArtbinOrb (FTS5 + indexed filters).

Filter options:
  -i, --in <folder>         Folder slug or ID (recursive by default)
      --direct              Only direct files in --in folder
      --prefix <path>       Archive path prefix (e.g. quake/maps/)
      --glob <pattern>      Path glob (e.g. '**/skybox/*.tga')
      --kind <k>            Asset kind (repeatable or comma-separated)
      --ext <e>             File extension (repeatable or comma-separated, e.g. bsp,wad)
      --mime <prefix>       MIME type prefix (e.g. image/, audio/)
      --dim <spec>          Dimensions: 128x128, 64..256, 512.., ..128, 128x*, *x256
      --min-w <px>          Minimum width in pixels
      --max-w <px>          Maximum width in pixels
      --min-h <px>          Minimum height in pixels
      --max-h <px>          Maximum height in pixels
      --pot                 Power-of-two textures only (64x64, 128x256, ...)
      --square              Square assets only (width = height)
      --aspect <mode>       square | landscape | portrait
      --min-size <size>     Minimum byte size (e.g. 64kb, 5mb)
      --max-size <size>     Maximum byte size (e.g. 2mb)
      --tag <slug>          Must have tag (AND, repeatable)
      --any-tag <slug>      Must have at least one tag (OR, repeatable)
      --not-tag <slug>      Must not have tag (NOT, repeatable)
      --source <name>       Provenance source name
      --archive <name>      Originating archive filename
      --sha256 <hash>       Exact SHA-256 hex digest
      --duplicates          Only files with duplicate SHA-256 in archive
      --has-preview         Only files with preview thumbnails
      --no-preview          Only files without preview thumbnails

Output & pagination:
      --sort <mode>         recent | oldest | name | path | size_desc | size_asc |
                            pixels_desc | pixels_asc | width_desc | relevance
      --limit <n>           Max results per page (1..500, default 50)
      --offset <n>          Pagination offset (default 0)
      --all                 Auto-paginate up to 5,000 results
      --paths               Print one archive path per line (fast, pipe-friendly)
      --urls                Print one Artbin media URL per line
      --download <dir>      Download matching files into <dir> via R2 data plane
      --dry-run             Show files that --download would save without writing
      --json                Raw JSON output
`;

const STATS_USAGE = `Usage: harrhy artbin stats [query...] [options]

Aggregate Artbin file counts and byte totals by facet.

Options:
      --by <facets>         Comma-separated: kind,ext,resolution,source,folder (default: kind,ext)
      --json                Raw JSON output
  (Accepts all filter flags from \`harrhy artbin find\`)
`;

export interface DimFilterPatch {
  width?: number;
  height?: number;
  minWidth?: number;
  maxWidth?: number;
  minHeight?: number;
  maxHeight?: number;
}

export function parseDimSpec(raw: string): DimFilterPatch {
  const s = raw.trim().toLowerCase();
  if (!s) throw new Error("Empty --dim specification");

  const exactMatch = /^(\d+|\*)x(\d+|\*)$/.exec(s);
  if (exactMatch) {
    const [, w, h] = exactMatch;
    const out: DimFilterPatch = {};
    if (w !== "*") out.width = Number.parseInt(w!, 10);
    if (h !== "*") out.height = Number.parseInt(h!, 10);
    if (out.width === undefined && out.height === undefined) {
      throw new Error(
        `Invalid --dim "${raw}": at least one dimension must be numeric`,
      );
    }
    return out;
  }

  const rangeMatch = /^(\d+)?\.\.(\d+)?$/.exec(s);
  if (rangeMatch) {
    const [, lo, hi] = rangeMatch;
    if (!lo && !hi) {
      throw new Error(`Invalid --dim range "${raw}"`);
    }
    const out: DimFilterPatch = {};
    if (lo) {
      const n = Number.parseInt(lo, 10);
      out.minWidth = n;
      out.minHeight = n;
    }
    if (hi) {
      const n = Number.parseInt(hi, 10);
      out.maxWidth = n;
      out.maxHeight = n;
    }
    return out;
  }

  const cmpMatch = /^(>=|<=)(\d+)$/.exec(s);
  if (cmpMatch) {
    const [, op, numStr] = cmpMatch;
    const n = Number.parseInt(numStr!, 10);
    if (op === ">=") return { minWidth: n, minHeight: n };
    return { maxWidth: n, maxHeight: n };
  }

  if (/^\d+$/.test(s)) {
    const n = Number.parseInt(s, 10);
    return { width: n, height: n };
  }

  throw new Error(
    `Invalid --dim "${raw}". Use e.g. 128x128, 64..256, 512.., ..128, 128x*, *x256`,
  );
}

export function parseByteSize(raw: string): number {
  const s = raw.trim().toLowerCase();
  const match = /^(\d+(?:\.\d+)?)\s*(b|kb|k|mb|m|gb|g)?$/.exec(s);
  if (!match) {
    throw new Error(`Invalid byte size "${raw}". Use e.g. 512kb, 5mb, 1024`);
  }
  const value = Number.parseFloat(match[1]!);
  const unit = match[2] ?? "b";
  const mult =
    unit === "g" || unit === "gb"
      ? 1024 ** 3
      : unit === "m" || unit === "mb"
        ? 1024 ** 2
        : unit === "k" || unit === "kb"
          ? 1024
          : 1;
  return Math.round(value * mult);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

export function safeOutputPath(outDir: string, relPath: string): string {
  const cleanRel = relPath.replace(/^\/+/, "");
  if (!cleanRel || cleanRel.includes("\0")) {
    throw new Error(`Refusing unsafe archive path: ${relPath}`);
  }
  const root = resolve(outDir);
  const dest = resolve(root, cleanRel);
  if (dest !== root && !dest.startsWith(root + sep)) {
    throw new Error(`Refusing path traversal outside ${root}: ${relPath}`);
  }
  return dest;
}

function splitMulti(values: readonly string[] | undefined): string[] {
  if (!values) return [];
  return values
    .flatMap((v) => v.split(","))
    .map((v) => v.trim())
    .filter(Boolean);
}

function parseIntOpt(
  raw: string | undefined,
  name: string,
): number | undefined {
  if (raw === undefined) return undefined;
  if (!/^\d+$/.test(raw.trim())) {
    throw new Error(`Invalid integer for --${name}: "${raw}"`);
  }
  return Number.parseInt(raw.trim(), 10);
}

const SHARED_FILTER_OPTIONS = {
  in: { type: "string", short: "i" },
  folder: { type: "string" },
  direct: { type: "boolean", default: false },
  prefix: { type: "string" },
  glob: { type: "string" },
  kind: { type: "string", multiple: true },
  ext: { type: "string", multiple: true },
  mime: { type: "string" },
  dim: { type: "string" },
  "min-w": { type: "string" },
  "max-w": { type: "string" },
  "min-h": { type: "string" },
  "max-h": { type: "string" },
  pot: { type: "boolean", default: false },
  square: { type: "boolean", default: false },
  aspect: { type: "string" },
  "min-size": { type: "string" },
  "max-size": { type: "string" },
  tag: { type: "string", multiple: true },
  "any-tag": { type: "string", multiple: true },
  "not-tag": { type: "string", multiple: true },
  source: { type: "string" },
  archive: { type: "string" },
  sha256: { type: "string" },
  duplicates: { type: "boolean", default: false },
  "has-preview": { type: "boolean", default: false },
  "no-preview": { type: "boolean", default: false },
  json: { type: "boolean", default: false },
  help: { type: "boolean", short: "h", default: false },
} as const;

function buildFilterPayload(
  values: Record<string, unknown>,
  positionals: readonly string[],
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  const folder =
    (values.in as string | undefined) ?? (values.folder as string | undefined);
  if (folder) payload.folder = folder;
  if (values.direct) payload.directOnly = true;
  if (values.prefix) payload.pathPrefix = values.prefix;
  if (values.glob) payload.pathGlob = values.glob;

  const kinds = splitMulti(values.kind as string[] | undefined);
  if (kinds.length === 1) payload.kind = kinds[0];
  else if (kinds.length > 1) payload.kinds = kinds;

  const exts = splitMulti(values.ext as string[] | undefined);
  if (exts.length === 1) payload.ext = exts[0];
  else if (exts.length > 1) payload.exts = exts;

  if (values.mime) payload.mimePrefix = values.mime;

  if (values.dim) {
    Object.assign(payload, parseDimSpec(values.dim as string));
  }
  const minW = parseIntOpt(values["min-w"] as string | undefined, "min-w");
  const maxW = parseIntOpt(values["max-w"] as string | undefined, "max-w");
  const minH = parseIntOpt(values["min-h"] as string | undefined, "min-h");
  const maxH = parseIntOpt(values["max-h"] as string | undefined, "max-h");
  if (minW !== undefined) payload.minWidth = minW;
  if (maxW !== undefined) payload.maxWidth = maxW;
  if (minH !== undefined) payload.minHeight = minH;
  if (maxH !== undefined) payload.maxHeight = maxH;

  if (values.pot) payload.powerOfTwo = true;
  if (values.square) payload.squareOnly = true;
  if (values.aspect) payload.aspect = values.aspect;

  if (values["min-size"]) {
    payload.minSize = parseByteSize(values["min-size"] as string);
  }
  if (values["max-size"]) {
    payload.maxSize = parseByteSize(values["max-size"] as string);
  }

  const tags = splitMulti(values.tag as string[] | undefined);
  if (tags.length > 0) payload.tags = tags;
  const anyTags = splitMulti(values["any-tag"] as string[] | undefined);
  if (anyTags.length > 0) payload.anyTags = anyTags;
  const notTags = splitMulti(values["not-tag"] as string[] | undefined);
  if (notTags.length > 0) payload.excludeTags = notTags;

  if (values.source) payload.source = values.source;
  if (values.archive) payload.sourceArchive = values.archive;
  if (values.sha256) payload.sha256 = values.sha256;
  if (values.duplicates) payload.duplicatesOnly = true;

  if (values["has-preview"] && values["no-preview"]) {
    throw new Error("Cannot combine --has-preview and --no-preview");
  }
  if (values["has-preview"]) payload.hasPreview = true;
  if (values["no-preview"]) payload.hasPreview = false;

  const q = positionals.join(" ").trim();
  if (q) payload.q = q;

  return payload;
}

async function downloadMatchingFiles(
  client: ArtbinHttpClient,
  files: readonly ArtbinFile[],
  outDir: string,
  dryRun: boolean,
  io: ArtbinIo,
): Promise<number> {
  const concurrency = 6;
  let idx = 0;
  let downloaded = 0;

  async function worker(): Promise<void> {
    while (idx < files.length) {
      const file = files[idx++]!;
      const dest = safeOutputPath(outDir, file.path);
      if (dryRun) {
        io.stdout(
          `[dry-run] ${file.path} -> ${dest} (${formatBytes(file.size)})\n`,
        );
        downloaded += 1;
        continue;
      }
      const bytes = await client.downloadObject(file.path);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, bytes);
      downloaded += 1;
    }
  }

  await Promise.all(
    Array.from(
      { length: Math.min(concurrency, Math.max(1, files.length)) },
      () => worker(),
    ),
  );
  return downloaded;
}

export async function runArtbinFind(
  argv: readonly string[],
  ctx: { cfg: HarrhyAuthConfig; io: ArtbinIo; client?: ArtbinHttpClient },
): Promise<number> {
  let parsed: ReturnType<typeof parseArgs>;
  let filterPayload: Record<string, unknown>;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        ...SHARED_FILTER_OPTIONS,
        sort: { type: "string" },
        limit: { type: "string" },
        offset: { type: "string" },
        all: { type: "boolean", default: false },
        paths: { type: "boolean", default: false },
        urls: { type: "boolean", default: false },
        download: { type: "string" },
        "dry-run": { type: "boolean", default: false },
      },
    });
    if (parsed.values.help) {
      ctx.io.stdout(FIND_USAGE);
      return 0;
    }
    filterPayload = buildFilterPayload(parsed.values, parsed.positionals);
  } catch (err) {
    ctx.io.stderr(
      `${err instanceof Error ? err.message : String(err)}\n\n${FIND_USAGE}`,
    );
    return 2;
  }

  const client = ctx.client ?? new ArtbinHttpClient({ cfg: ctx.cfg });
  if (!client.hasToken()) {
    ctx.io.stderr("Not signed in. Run `harrhy login`.\n");
    return 3;
  }

  const vals = parsed.values;
  const wantAll = Boolean(vals.all);
  const wantPaths = Boolean(vals.paths);
  const wantUrls = Boolean(vals.urls);
  const downloadDir = vals.download as string | undefined;
  const dryRun = Boolean(vals["dry-run"]);
  const json = Boolean(vals.json);

  const pageLimit =
    parseIntOpt(vals.limit as string | undefined, "limit") ??
    (wantAll ? 500 : 50);
  let offset = parseIntOpt(vals.offset as string | undefined, "offset") ?? 0;

  const basePayload: Record<string, unknown> = {
    ...filterPayload,
    ...(vals.sort ? { sort: vals.sort } : {}),
    includeTags: !wantPaths && !wantUrls && !downloadDir,
    includeTotal: !wantPaths && !wantUrls && !wantAll,
    limit: Math.min(Math.max(pageLimit, 1), 500),
  };

  const allFiles: ArtbinFile[] = [];
  let total = 0;
  let hasMore = false;
  const maxAll = 5000;

  do {
    const res = await client.listFiles({ ...basePayload, offset });
    allFiles.push(...res.files);
    total = res.total;
    hasMore = res.hasMore;
    offset += res.files.length;
    if (
      !wantAll ||
      !hasMore ||
      res.files.length === 0 ||
      allFiles.length >= maxAll
    ) {
      break;
    }
  } while (true);

  if (downloadDir) {
    const count = await downloadMatchingFiles(
      client,
      allFiles,
      downloadDir,
      dryRun,
      ctx.io,
    );
    if (wantsJson(json)) {
      ctx.io.stdout(
        `${JSON.stringify({ downloaded: count, dir: resolve(downloadDir), dryRun, files: allFiles.map((f) => f.path) }, null, 2)}\n`,
      );
    } else if (!dryRun) {
      ctx.io.stdout(`Downloaded ${count} file(s) to ${resolve(downloadDir)}\n`);
    }
    return 0;
  }

  if (wantPaths) {
    for (const f of allFiles) {
      ctx.io.stdout(`${f.path}\n`);
    }
    return 0;
  }

  if (wantUrls) {
    const origin = client.getArtbinUrl().replace(/\/+$/, "");
    for (const f of allFiles) {
      ctx.io.stdout(
        `${origin}/media/${encodeURIComponent(f.id)}/${encodeURIComponent(f.name)}\n`,
      );
    }
    return 0;
  }

  if (wantsJson(json)) {
    ctx.io.stdout(
      `${JSON.stringify({ files: allFiles, total, hasMore }, null, 2)}\n`,
    );
    return 0;
  }

  if (allFiles.length === 0) {
    ctx.io.stdout("No matching files.\n");
    return 0;
  }

  ctx.io.stdout(
    formatTable(
      ["PATH", "KIND", "DIMS", "SIZE", "TAGS"],
      allFiles.map((f) => [
        f.path,
        f.kind,
        f.width && f.height ? `${f.width}x${f.height}` : "-",
        formatBytes(f.size),
        (f.tags ?? []).map((t) => t.slug).join(", ") || "-",
      ]),
    ),
  );
  if (hasMore) {
    ctx.io.stderr(
      `Showing ${allFiles.length} of ${total} matching files (use --limit / --offset / --all).\n`,
    );
  }
  return 0;
}

export async function runArtbinStats(
  argv: readonly string[],
  ctx: { cfg: HarrhyAuthConfig; io: ArtbinIo; client?: ArtbinHttpClient },
): Promise<number> {
  let parsed: ReturnType<typeof parseArgs>;
  let filterPayload: Record<string, unknown>;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        ...SHARED_FILTER_OPTIONS,
        by: { type: "string", multiple: true },
      },
    });
    if (parsed.values.help) {
      ctx.io.stdout(STATS_USAGE);
      return 0;
    }
    filterPayload = buildFilterPayload(parsed.values, parsed.positionals);
  } catch (err) {
    ctx.io.stderr(
      `${err instanceof Error ? err.message : String(err)}\n\n${STATS_USAGE}`,
    );
    return 2;
  }

  const client = ctx.client ?? new ArtbinHttpClient({ cfg: ctx.cfg });
  if (!client.hasToken()) {
    ctx.io.stderr("Not signed in. Run `harrhy login`.\n");
    return 3;
  }

  const groupBy = splitMulti(parsed.values.by as string[] | undefined);
  const res = await client.fileFacets({
    ...filterPayload,
    ...(groupBy.length > 0 ? { groupBy } : {}),
  });

  if (wantsJson(Boolean(parsed.values.json))) {
    ctx.io.stdout(`${JSON.stringify(res, null, 2)}\n`);
    return 0;
  }

  ctx.io.stdout(
    `Total: ${res.totalFiles} files (${formatBytes(res.totalBytes)})\n`,
  );
  for (const [facetName, buckets] of Object.entries(res.facets)) {
    if (!buckets || buckets.length === 0) continue;
    ctx.io.stdout(`\nBy ${facetName}:\n`);
    ctx.io.stdout(
      formatTable(
        [facetName.toUpperCase(), "COUNT", "SIZE"],
        buckets.map((b) => [
          b.value,
          String(b.count),
          formatBytes(b.totalBytes),
        ]),
      ),
    );
  }
  return 0;
}
