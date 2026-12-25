import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { HarrhyAuthConfig } from "../config.ts";
import { wantsJson } from "../format.ts";
import {
  ArtbinHttpClient,
  normalizeFolderSlug,
  slugifySegment,
  type ArtbinFolder,
} from "./client.ts";

export interface ArtbinIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

export interface UploadCliOptions {
  targetPath: string;
  folder: string;
  source?: string;
  extract: boolean;
  dryRun: boolean;
  force: boolean;
  concurrency: number;
  json: boolean;
  help: boolean;
}

interface UploadSummary {
  folder: string;
  sourcePath: string;
  extractedArchive: string | null;
  dryRun: boolean;
  total: number;
  uploaded: number;
  skipped: number;
  failed: number;
  errors: Array<{ path: string; error: string }>;
}

const ARCHIVE_EXTENSIONS = [".tar.gz", ".tgz", ".tar", ".zip", ".7z"] as const;

const IGNORED_NAMES = new Set([
  ".DS_Store",
  "Thumbs.db",
  "desktop.ini",
  "__MACOSX",
  ".git",
]);

const UPLOAD_USAGE = `Usage: harrhy artbin upload <path> --folder <slug> [options]

Upload a local file, directory tree, or archive into Artbin.

Options:
  --folder <slug>      Target folder slug (required; nested folders auto-created)
  --source <url>       Source identifier or URL metadata
  --extract            Extract archive before uploading (auto-enabled for .zip/.tar/.tar.gz/.tgz/.7z)
  --dry-run            Preview uploads and skips without mutating Artbin
  --force              Re-upload even if path or SHA-256 already exists
  --concurrency <n>    Parallel upload workers (default: 4)
  --json               Output machine-readable JSON summary
  -h, --help           Show help
`;

export function isArchivePath(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  return ARCHIVE_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export function parseUploadArgs(
  argv: readonly string[],
): UploadCliOptions | { error: string } {
  try {
    const parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        folder: { type: "string", short: "f" },
        source: { type: "string", short: "s" },
        extract: { type: "boolean", default: false },
        "dry-run": { type: "boolean", default: false },
        force: { type: "boolean", default: false },
        concurrency: { type: "string", short: "c", default: "4" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });

    if (parsed.values.help) {
      return {
        targetPath: "",
        folder: "",
        extract: false,
        dryRun: false,
        force: false,
        concurrency: 4,
        json: false,
        help: true,
      };
    }

    const targetPath = parsed.positionals[0]?.trim() ?? "";
    if (!targetPath) {
      return { error: "Missing <path> argument." };
    }

    const folder = normalizeFolderSlug(parsed.values.folder ?? "");
    if (!folder) {
      return { error: "Missing required --folder <slug> option." };
    }

    const concurrency = Number.parseInt(parsed.values.concurrency ?? "4", 10);
    if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 32) {
      return { error: "--concurrency must be an integer between 1 and 32." };
    }

    return {
      targetPath,
      folder,
      source: parsed.values.source?.trim() || undefined,
      extract: parsed.values.extract,
      dryRun: parsed.values["dry-run"],
      force: parsed.values.force,
      concurrency,
      json: parsed.values.json,
      help: false,
    };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function extractArchiveToTempDir(archivePath: string): string {
  const tmpDir = mkdtempSync(join(tmpdir(), "harrhy-artbin-"));
  const lower = archivePath.toLowerCase();
  try {
    if (lower.endsWith(".zip")) {
      execFileSync("unzip", ["-qq", "-o", archivePath, "-d", tmpDir], {
        stdio: "pipe",
      });
    } else if (lower.endsWith(".tar.gz") || lower.endsWith(".tgz")) {
      execFileSync("tar", ["-xzf", archivePath, "-C", tmpDir], {
        stdio: "pipe",
      });
    } else if (lower.endsWith(".tar")) {
      execFileSync("tar", ["-xf", archivePath, "-C", tmpDir], {
        stdio: "pipe",
      });
    } else if (lower.endsWith(".7z")) {
      execFileSync("7z", ["x", "-y", `-o${tmpDir}`, archivePath], {
        stdio: "pipe",
      });
    } else {
      throw new Error(`Unsupported archive format: ${basename(archivePath)}`);
    }
    return tmpDir;
  } catch (err) {
    rmSync(tmpDir, { recursive: true, force: true });
    throw new Error(
      `Failed to extract archive ${basename(archivePath)}: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
}

interface LocalUploadEntry {
  absolutePath: string;
  relativeDirs: string[];
  filename: string;
}

function collectLocalFiles(rootPath: string): LocalUploadEntry[] {
  const st = statSync(rootPath);
  if (st.isFile()) {
    return [
      {
        absolutePath: rootPath,
        relativeDirs: [],
        filename: basename(rootPath),
      },
    ];
  }

  const entries: LocalUploadEntry[] = [];
  function walk(dir: string): void {
    const items = readdirSync(dir, { withFileTypes: true }).toSorted((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const item of items) {
      if (IGNORED_NAMES.has(item.name)) continue;
      if (item.name.startsWith("._")) continue;
      const fullPath = join(dir, item.name);
      if (item.isDirectory()) {
        walk(fullPath);
      } else if (item.isFile()) {
        const relDir = relative(rootPath, dir);
        const relativeDirs = relDir
          ? relDir.split(/[\\/]/).filter(Boolean)
          : [];
        entries.push({
          absolutePath: fullPath,
          relativeDirs,
          filename: item.name,
        });
      }
    }
  }

  walk(rootPath);
  return entries;
}

async function runWithConcurrency<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let index = 0;
  const count = Math.min(concurrency, Math.max(items.length, 1));
  const workers = Array.from({ length: count }, async () => {
    while (index < items.length) {
      const current = items[index]!;
      index += 1;
      await worker(current);
    }
  });
  await Promise.all(workers);
}

export async function runArtbinUpload(
  argv: readonly string[],
  ctx: { cfg?: HarrhyAuthConfig; io: ArtbinIo; client?: ArtbinHttpClient },
): Promise<number> {
  const parsed = parseUploadArgs(argv);
  if ("error" in parsed) {
    ctx.io.stderr(`${parsed.error}\n\n${UPLOAD_USAGE}`);
    return 2;
  }
  if (parsed.help) {
    ctx.io.stdout(UPLOAD_USAGE);
    return 0;
  }

  const client = ctx.client ?? new ArtbinHttpClient({ cfg: ctx.cfg });
  if (!client.hasToken()) {
    ctx.io.stderr("Not signed in. Run `harrhy login`.\n");
    return 3;
  }

  const absTarget = resolve(parsed.targetPath);
  let targetStat;
  try {
    targetStat = statSync(absTarget);
  } catch {
    ctx.io.stderr(`Path not found: ${absTarget}\n`);
    return 2;
  }

  const shouldExtract =
    targetStat.isFile() && (parsed.extract || isArchivePath(absTarget));
  let extractedDir: string | null = null;
  const sourceArchive = shouldExtract ? basename(absTarget) : null;

  try {
    const scanRoot = shouldExtract
      ? (extractedDir = extractArchiveToTempDir(absTarget))
      : absTarget;

    const files = collectLocalFiles(scanRoot);
    const rootFolder = await client.ensureFolderPath(parsed.folder, {
      dryRun: parsed.dryRun,
    });
    const existing = await client.listExistingFiles(rootFolder.id);

    // Pre-create all unique subfolders sequentially so concurrent workers never race createFolder.
    const folderByKey = new Map<string, ArtbinFolder>();
    folderByKey.set("", rootFolder);

    const uniqueRelDirs = new Set<string>();
    for (const entry of files) {
      if (entry.relativeDirs.length > 0) {
        uniqueRelDirs.add(entry.relativeDirs.join("/"));
      }
    }

    for (const dirKey of [...uniqueRelDirs].toSorted()) {
      const dirSegments = dirKey.split("/");
      const slugSegments = dirSegments.map(
        (s) => slugifySegment(s) || "folder",
      );
      const fullSlug = `${rootFolder.slug}/${slugSegments.join("/")}`;
      const folderNames = [...rootFolder.slug.split("/"), ...dirSegments];
      const ensured = await client.ensureFolderPath(fullSlug, {
        names: folderNames,
        dryRun: parsed.dryRun,
      });
      folderByKey.set(dirKey, ensured);
    }

    const summary: UploadSummary = {
      folder: rootFolder.slug,
      sourcePath: absTarget,
      extractedArchive: sourceArchive,
      dryRun: parsed.dryRun,
      total: files.length,
      uploaded: 0,
      skipped: 0,
      failed: 0,
      errors: [],
    };

    const jsonMode = wantsJson(parsed.json);
    if (!jsonMode) {
      const modeTag = parsed.dryRun ? " [dry-run]" : "";
      ctx.io.stdout(
        `Uploading ${files.length} file(s) to ${rootFolder.slug}${modeTag}...\n`,
      );
    }

    await runWithConcurrency(files, parsed.concurrency, async (entry) => {
      const dirKey = entry.relativeDirs.join("/");
      const folder = folderByKey.get(dirKey) ?? rootFolder;
      try {
        const bytes = new Uint8Array(readFileSync(entry.absolutePath));
        const outcome = await client.uploadFile({
          folder,
          filename: entry.filename,
          bytes,
          source: parsed.source ?? "cli",
          sourceArchive,
          existing,
          force: parsed.force,
          dryRun: parsed.dryRun,
        });
        if (outcome.status === "skipped") {
          summary.skipped += 1;
        } else {
          summary.uploaded += 1;
          if (!jsonMode) {
            const verb =
              outcome.status === "dry-run" ? "would upload" : "uploaded";
            ctx.io.stdout(`  ${verb}: ${outcome.path}\n`);
          }
        }
      } catch (err) {
        summary.failed += 1;
        const message = err instanceof Error ? err.message : String(err);
        summary.errors.push({ path: entry.absolutePath, error: message });
        if (!jsonMode) {
          ctx.io.stderr(`  failed: ${entry.absolutePath}: ${message}\n`);
        }
      }
    });

    if (jsonMode) {
      ctx.io.stdout(`${JSON.stringify(summary, null, 2)}\n`);
    } else {
      const verb = parsed.dryRun ? "would upload" : "uploaded";
      ctx.io.stdout(
        `Done (${rootFolder.slug}): ${summary.uploaded} ${verb}, ${summary.skipped} skipped, ${summary.failed} failed (total ${summary.total}).\n`,
      );
    }

    return summary.failed > 0 ? 1 : 0;
  } finally {
    if (extractedDir) {
      rmSync(extractedDir, { recursive: true, force: true });
    }
  }
}
