import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  ArtbinHttpClient,
  sha256Hex,
  shouldSkipExistingFile,
  type ArtbinFolder,
} from "../src/artbin/client.ts";
import { runArtbin } from "../src/artbin/index.ts";
import {
  executeScraperPlan,
  parseMuseumGalleries,
  parseMuseumImages,
  parseSadgrlHtml,
  parseScrapeArgs,
  parseThejangHtml,
  type ScraperPlan,
} from "../src/artbin/scrapers.ts";
import {
  isArchivePath,
  parseUploadArgs,
  runArtbinUpload,
} from "../src/artbin/upload.ts";
import { dispatchCli } from "../src/index.ts";

function makeIo() {
  let stdout = "";
  let stderr = "";
  return {
    io: {
      stdout: (t: string) => {
        stdout += t;
      },
      stderr: (t: string) => {
        stderr += t;
      },
    },
    get stdout() {
      return stdout;
    },
    get stderr() {
      return stderr;
    },
  };
}

// ============================================================================
// 1. HTML Scraper Extraction Tests
// ============================================================================

test("parseSadgrlHtml extracts categorized tile URLs and deduplicates", () => {
  const html = `
    <div>
      <strong>Reds</strong><br><br>
      <img src="https://sadhost.neocities.org/images/tiles/red1.gif">
      <img src="https://sadhost.neocities.org/images/tiles/red2.png">
      <img src="https://sadhost.neocities.org/images/tiles/red1.gif">
      <br><br>
      <strong>Yellows &amp; Oranges</strong><br><br>
      <img src="https://sadhost.neocities.org/images/tiles/sun.gif">
      <br><br>
      <strong>Unknown Section</strong><br><br>
      <img src="https://sadhost.neocities.org/images/tiles/ignored.gif">
    </div>
  `;

  const map = parseSadgrlHtml(html);
  assert.deepEqual(map.get("reds"), [
    "https://sadhost.neocities.org/images/tiles/red1.gif",
    "https://sadhost.neocities.org/images/tiles/red2.png",
  ]);
  assert.deepEqual(map.get("yellows-oranges"), [
    "https://sadhost.neocities.org/images/tiles/sun.gif",
  ]);
  assert.equal(map.size, 2);
});

test("parseThejangHtml extracts i2/Texture_ filenames case-insensitively", () => {
  const html = `
    <TABLE>
      <IMG SRC="i2/Texture_blue01.jpg">
      <img src='i2/Texture_blue02.gif'>
      <img src="i2/Texture_blue01.jpg">
      <img src="i2/banner.gif">
    </TABLE>
  `;

  const files = parseThejangHtml(html);
  assert.deepEqual(files, ["Texture_blue01.jpg", "Texture_blue02.gif"]);
});

test("parseMuseumGalleries extracts same-origin galleries and skips adult entries", () => {
  const html = `
    <a href="/museum/clipart/animals.html"><b>Animals</b> &amp; Pets</a>
    <a href="clipart/space">Space</a>
    <a href="/museum/clipart/adult-only">Adult Stuff</a>
    <a href="https://example.com/museum/clipart/offsite">Offsite</a>
    <a href="/museum/gifs/cats">Wrong Section</a>
  `;

  const galleries = parseMuseumGalleries(html, "clipart");
  assert.deepEqual(galleries, [
    {
      slug: "animals",
      name: "Animals & Pets",
      url: "https://andybaga.neocities.org/museum/clipart/animals",
    },
    {
      slug: "space",
      name: "Space",
      url: "https://andybaga.neocities.org/museum/clipart/space",
    },
  ]);
});

test("parseMuseumImages filters gallery tables, excludes linked images, and supports bars mode", () => {
  const galleryHtml = `
    <table border="1" width="700">
      <tr><td><img src="https://andybaga.neocities.org/museum/header.gif"></td></tr>
    </table>
    <table border="0" width="300">
      <tr><td><img src="https://andybaga.neocities.org/museum/small.gif"></td></tr>
    </table>
    <table border="0" width="750">
      <tr>
        <td><a href="/next"><img src="https://andybaga.neocities.org/museum/linked.gif"></a></td>
        <td><img src="https://andybaga.wordpress.com/wp-content/uploads/2020/01/cat.gif"></td>
        <td><img src="https://andybaga.neocities.org/museum/dog.png"></td>
        <td><img src="https://evil.example.com/bad.gif"></td>
      </tr>
    </table>
  `;

  const galleryImages = parseMuseumImages(
    galleryHtml,
    "https://andybaga.neocities.org/museum/clipart/animals",
    false,
  );
  assert.deepEqual(galleryImages, [
    "https://andybaga.wordpress.com/wp-content/uploads/2020/01/cat.gif",
    "https://andybaga.neocities.org/museum/dog.png",
  ]);

  const barsHtml = `
    <img src="https://andybaga.neocities.org/museum/before.gif">
    <a name="animated"></a>
    <img src="https://andybaga.neocities.org/museum/elegantbarbl2.gif">
    <img src="https://andybaga.neocities.org/museum/firebar.gif">
    <a href="/top"><img src="https://andybaga.neocities.org/museum/linkedbar.gif"></a>
  `;

  const barImages = parseMuseumImages(
    barsHtml,
    "https://andybaga.neocities.org/museum/bars",
    true,
  );
  assert.deepEqual(barImages, [
    "https://andybaga.neocities.org/museum/firebar.gif",
  ]);
});

// ============================================================================
// 2. Idempotent Skip Logic & Mocked Client / Upload Tests
// ============================================================================

test("shouldSkipExistingFile skips matching path or sha256 unless forced", () => {
  const existing = {
    paths: new Set(["pack/tex.png"]),
    sha256s: new Set(["abcdef1234"]),
  };

  assert.deepEqual(shouldSkipExistingFile(existing, "pack/tex.png", "0000"), {
    skip: true,
    reason: "path",
  });
  assert.deepEqual(
    shouldSkipExistingFile(existing, "pack/other.png", "ABCDEF1234"),
    {
      skip: true,
      reason: "sha256",
    },
  );
  assert.deepEqual(shouldSkipExistingFile(existing, "pack/new.png", "9999"), {
    skip: false,
  });
  assert.deepEqual(
    shouldSkipExistingFile(existing, "pack/tex.png", "abcdef1234", true),
    { skip: false },
  );
});

test("executeScraperPlan skips existing paths before download, skips sha256 duplicates, and respects --force", async () => {
  const existingBytes = new TextEncoder().encode("already-in-archive");
  const existingSha = sha256Hex(existingBytes);
  const freshBytes = new TextEncoder().encode("brand-new-asset");

  const folders: ArtbinFolder[] = [
    {
      id: "f-root",
      name: "Sadgrl Tiled Backgrounds",
      slug: "sadgrl-tiled-backgrounds",
      description: null,
      parent_id: null,
      file_count: 0,
      directFileCount: 0,
      totalFileCount: 1,
    },
    {
      id: "f-reds",
      name: "Reds",
      slug: "sadgrl-tiled-backgrounds/reds",
      description: null,
      parent_id: "f-root",
      file_count: 1,
      directFileCount: 1,
      totalFileCount: 1,
    },
  ];

  const uploadedNames: string[] = [];
  let downloadedSkippedPath = false;

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.endsWith("/call/listFolders")) {
      return Response.json({ ok: true, result: folders });
    }
    if (url.endsWith("/call/listFiles")) {
      return Response.json({
        ok: true,
        result: {
          files: [
            {
              id: "file-1",
              folder_id: "f-reds",
              name: "existing.gif",
              path: "sadgrl-tiled-backgrounds/reds/existing.gif",
              mime_type: "image/gif",
              size: existingBytes.byteLength,
              kind: "texture",
              sha256: existingSha,
              source: "sadgrl",
              source_archive: null,
            },
          ],
          total: 1,
          hasMore: false,
        },
      });
    }
    if (url.endsWith("/api/upload")) {
      const fd = init?.body as FormData;
      const f = fd.get("file") as File;
      uploadedNames.push(f.name);
      return Response.json(
        {
          file: {
            id: `up-${uploadedNames.length}`,
            folder_id: fd.get("folderId"),
            name: f.name,
            path: `sadgrl-tiled-backgrounds/reds/${f.name}`,
          },
        },
        { status: 201 },
      );
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  const client = new ArtbinHttpClient({
    authUrl: "https://auth.test",
    artbinUrl: "https://artbin.test",
    token: "test-token",
    fetchImpl: mockFetch,
  });

  const plan: ScraperPlan = {
    scraper: "sadgrl",
    parentSlug: "sadgrl-tiled-backgrounds",
    parentName: "Sadgrl Tiled Backgrounds",
    parentDescription: "desc",
    source: "sadgrl",
    defaultConcurrency: 2,
    warnings: [],
    categories: [
      {
        name: "Reds",
        slug: "reds",
        files: [
          {
            filename: "existing.gif",
            download: async () => {
              downloadedSkippedPath = true;
              return existingBytes;
            },
          },
          {
            filename: "same-content-different-name.gif",
            download: async () => existingBytes,
          },
          {
            filename: "fresh.gif",
            download: async () => freshBytes,
          },
        ],
      },
    ],
  };

  const out = makeIo();
  const summary = await executeScraperPlan(plan, client, {
    dryRun: false,
    force: false,
    concurrency: 2,
    jsonMode: true,
    io: out.io,
  });

  assert.equal(
    downloadedSkippedPath,
    false,
    "should skip path before download",
  );
  assert.equal(summary.uploaded, 1);
  assert.equal(summary.skipped, 2);
  assert.equal(summary.failed, 0);
  assert.deepEqual(uploadedNames, ["fresh.gif"]);
});

test("runArtbinUpload walks nested directories, creates subfolders, and is idempotent", async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), "artbin-cli-test-"));
  try {
    mkdirSync(join(tmpDir, "textures", "wood"), { recursive: true });
    writeFileSync(join(tmpDir, ".DS_Store"), "junk");
    writeFileSync(join(tmpDir, "root.txt"), "root-file");
    writeFileSync(join(tmpDir, "textures", "wood", "oak.png"), "oak-bytes");

    const folders: ArtbinFolder[] = [];
    const storedFiles: Array<{
      id: string;
      folder_id: string;
      name: string;
      path: string;
      sha256: string;
    }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/call/listFolders")) {
        return Response.json({ ok: true, result: folders });
      }
      if (url.endsWith("/call/createFolder")) {
        const body = JSON.parse(String(init?.body)) as {
          name: string;
          parentId?: string;
        };
        const parent = folders.find((f) => f.id === body.parentId);
        const seg = body.name.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
        const slug = parent ? `${parent.slug}/${seg}` : seg;
        const created: ArtbinFolder = {
          id: `f-${folders.length + 1}`,
          name: body.name,
          slug,
          description: null,
          parent_id: body.parentId ?? null,
          file_count: 0,
          directFileCount: 0,
          totalFileCount: 0,
        };
        folders.push(created);
        return Response.json({ ok: true, result: created });
      }
      if (url.endsWith("/call/listFiles")) {
        return Response.json({
          ok: true,
          result: {
            files: storedFiles,
            total: storedFiles.length,
            hasMore: false,
          },
        });
      }
      if (url.endsWith("/api/upload")) {
        const fd = init?.body as FormData;
        const folderId = String(fd.get("folderId"));
        const folder = folders.find((f) => f.id === folderId)!;
        const f = fd.get("file") as File;
        const bytes = new Uint8Array(await f.arrayBuffer());
        const saved = {
          id: `file-${storedFiles.length + 1}`,
          folder_id: folderId,
          name: f.name,
          path: `${folder.slug}/${f.name}`,
          sha256: sha256Hex(bytes),
        };
        storedFiles.push(saved);
        return Response.json({ file: saved }, { status: 201 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const client = new ArtbinHttpClient({
      authUrl: "https://auth.test",
      artbinUrl: "https://artbin.test",
      token: "test-token",
      fetchImpl: mockFetch,
    });

    const out1 = makeIo();
    const code1 = await runArtbinUpload(
      [tmpDir, "--folder", "my-pack", "--json"],
      { io: out1.io, client },
    );
    assert.equal(code1, 0);
    const json1 = JSON.parse(out1.stdout) as {
      uploaded: number;
      skipped: number;
      failed: number;
    };
    assert.equal(json1.uploaded, 2);
    assert.equal(json1.skipped, 0);
    assert.equal(json1.failed, 0);
    assert.deepEqual(
      folders.map((f) => f.slug),
      ["my-pack", "my-pack/textures", "my-pack/textures/wood"],
    );
    assert.deepEqual(storedFiles.map((f) => f.path).toSorted(), [
      "my-pack/root.txt",
      "my-pack/textures/wood/oak.png",
    ]);

    // Second run should be 100% skipped (idempotent)
    const out2 = makeIo();
    const code2 = await runArtbinUpload(
      [tmpDir, "--folder", "my-pack", "--json"],
      { io: out2.io, client },
    );
    assert.equal(code2, 0);
    const json2 = JSON.parse(out2.stdout) as {
      uploaded: number;
      skipped: number;
    };
    assert.equal(json2.uploaded, 0);
    assert.equal(json2.skipped, 2);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// 3. CLI Arg Parsing & Dispatch Tests
// ============================================================================

test("parseUploadArgs validates required args and flags", () => {
  const ok = parseUploadArgs([
    "./assets.zip",
    "--folder",
    "Quake Pack/Textures",
    "--source",
    "https://example.com/pack",
    "--extract",
    "--dry-run",
    "--force",
    "--concurrency",
    "8",
  ]);
  assert.ok(!("error" in ok));
  assert.equal(ok.targetPath, "./assets.zip");
  assert.equal(ok.folder, "quake-pack/textures");
  assert.equal(ok.source, "https://example.com/pack");
  assert.equal(ok.extract, true);
  assert.equal(ok.dryRun, true);
  assert.equal(ok.force, true);
  assert.equal(ok.concurrency, 8);

  const missingFolder = parseUploadArgs(["./dir"]);
  assert.ok("error" in missingFolder);

  const badConc = parseUploadArgs([
    "./dir",
    "--folder",
    "x",
    "--concurrency",
    "0",
  ]);
  assert.ok("error" in badConc);

  assert.equal(isArchivePath("pack.zip"), true);
  assert.equal(isArchivePath("pack.tar.gz"), true);
  assert.equal(isArchivePath("pack.tgz"), true);
  assert.equal(isArchivePath("pack.7z"), true);
  assert.equal(isArchivePath("texture.png"), false);
});

test("parseScrapeArgs validates site names and options", () => {
  const ok = parseScrapeArgs([
    "early-web-graphics",
    "--dry-run",
    "--limit",
    "15",
    "--force",
  ]);
  assert.ok(!("error" in ok));
  assert.equal(ok.target, "early-web-graphics");
  assert.equal(ok.dryRun, true);
  assert.equal(ok.limit, 15);
  assert.equal(ok.force, true);

  const allOk = parseScrapeArgs(["all"]);
  assert.ok(!("error" in allOk));
  assert.equal(allOk.target, "all");

  const badSite = parseScrapeArgs(["unknown-site"]);
  assert.ok("error" in badSite);

  const badLimit = parseScrapeArgs(["sadgrl", "--limit", "0"]);
  assert.ok("error" in badLimit);
});

test("dispatchCli exposes artbin to operators and routes help", async () => {
  const operatorCfg = {
    token: "jack-token",
    handle: "jack.harrhy.xyz",
    did: "did:plc:jack",
    capabilities: ["operator"],
  };

  const helpOut = makeIo();
  const helpCode = await dispatchCli(["--help"], operatorCfg, helpOut.io);
  assert.equal(helpCode, 0);
  assert.match(helpOut.stdout, /\bartbin <subcommand>/);

  const subHelpOut = makeIo();
  const subCode = await dispatchCli(
    ["artbin", "--help"],
    operatorCfg,
    subHelpOut.io,
  );
  assert.equal(subCode, 0);
  assert.match(subHelpOut.stdout, /upload <path> --folder <slug>/);
  assert.match(subHelpOut.stdout, /scrape <site\|all>/);
  assert.match(subHelpOut.stdout, /folders \[--json\]/);

  const unknownOut = makeIo();
  const unknownCode = await runArtbin(["nope"], {
    cfg: operatorCfg,
    io: unknownOut.io,
  });
  assert.equal(unknownCode, 2);
  assert.match(unknownOut.stderr, /Unknown artbin subcommand: nope/);
});
