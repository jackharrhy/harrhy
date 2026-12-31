import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { ArtbinHttpClient } from "../src/artbin/client.ts";
import {
  parseByteSize,
  parseDimSpec,
  safeOutputPath,
} from "../src/artbin/find.ts";
import { runArtbin } from "../src/artbin/index.ts";

describe("harrhy artbin find & stats CLI", () => {
  it("parses --dim specs (exact, ranges, open bounds, single-axis wildcards)", () => {
    assert.deepEqual(parseDimSpec("128x128"), { width: 128, height: 128 });
    assert.deepEqual(parseDimSpec("64..256"), {
      minWidth: 64,
      maxWidth: 256,
      minHeight: 64,
      maxHeight: 256,
    });
    assert.deepEqual(parseDimSpec("512.."), { minWidth: 512, minHeight: 512 });
    assert.deepEqual(parseDimSpec("..128"), { maxWidth: 128, maxHeight: 128 });
    assert.deepEqual(parseDimSpec(">=512"), { minWidth: 512, minHeight: 512 });
    assert.deepEqual(parseDimSpec("<=128"), { maxWidth: 128, maxHeight: 128 });
    assert.deepEqual(parseDimSpec("128x*"), { width: 128 });
    assert.deepEqual(parseDimSpec("*x256"), { height: 256 });
    assert.throws(() => parseDimSpec("*x*"));
    assert.throws(() => parseDimSpec("nope"));
  });

  it("parses human byte sizes and rejects path traversal in safeOutputPath", () => {
    assert.equal(parseByteSize("512"), 512);
    assert.equal(parseByteSize("64kb"), 65_536);
    assert.equal(parseByteSize("5mb"), 5 * 1024 * 1024);
    assert.equal(parseByteSize("1.5gb"), Math.round(1.5 * 1024 ** 3));
    assert.throws(() => parseByteSize("huge"));

    const safe = safeOutputPath("/tmp/artbin-out", "quake/maps/dm6.bsp");
    assert.ok(safe.endsWith("/quake/maps/dm6.bsp"));
    assert.throws(() => safeOutputPath("/tmp/artbin-out", "../../etc/passwd"));
  });

  it("dispatches `harrhy artbin find` over Orb RPC with full filter payload and --paths/--download", async () => {
    const calls: Array<{
      url: string;
      method: string;
      body?: unknown;
      auth?: string | null;
    }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const headers = new Headers(init?.headers);
      const body =
        typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body, auth: headers.get("Authorization") });

      if (url.includes("/call/listFiles")) {
        return new Response(
          JSON.stringify({
            ok: true,
            result: {
              files: [
                {
                  id: "f1",
                  folder_id: "q1",
                  name: "brick_01.tga",
                  path: "quake/textures/brick_01.tga",
                  ext: "tga",
                  mime_type: "image/x-tga",
                  size: 65536,
                  kind: "texture",
                  width: 128,
                  height: 128,
                  sha256: "abc",
                  source: "texturetown",
                  source_archive: null,
                  tags: [{ id: "t1", name: "Brick", slug: "brick" }],
                },
              ],
              total: 1,
              hasMore: false,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.includes("/api/orbs/buckets/harrhy-artbin/object")) {
        return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
      }

      return new Response("Not found", { status: 404 });
    };

    const client = new ArtbinHttpClient({
      authUrl: "https://auth.harrhy.xyz",
      artbinUrl: "https://artbin.harrhy.xyz",
      token: "tok-123",
      fetchImpl,
    });

    let stdout = "";
    let stderr = "";
    const code = await runArtbin(
      [
        "find",
        "--in",
        "quake",
        "--kind",
        "texture",
        "--ext",
        "tga,png",
        "--dim",
        "128x128",
        "--pot",
        "--tag",
        "brick",
        "--paths",
        "wall",
      ],
      {
        client,
        io: {
          stdout: (t) => {
            stdout += t;
          },
          stderr: (t) => {
            stderr += t;
          },
        },
      },
    );

    assert.equal(code, 0, stderr);
    assert.equal(stdout.trim(), "quake/textures/brick_01.tga");
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0]?.body, {
      folder: "quake",
      kind: "texture",
      exts: ["tga", "png"],
      width: 128,
      height: 128,
      powerOfTwo: true,
      tags: ["brick"],
      q: "wall",
      includeTags: false,
      includeTotal: false,
      limit: 50,
      offset: 0,
    });

    // Verify --download streams via R2 operator data-plane endpoint with Bearer auth
    const outDir = await mkdtemp(join(tmpdir(), "artbin-dl-"));
    try {
      let dlOut = "";
      const dlCode = await runArtbin(["find", "--download", outDir, "wall"], {
        client,
        io: {
          stdout: (t) => {
            dlOut += t;
          },
          stderr: () => {},
        },
      });
      assert.equal(dlCode, 0);
      assert.match(dlOut, /Downloaded 1 file\(s\)|"downloaded": 1/);
      const saved = await readFile(join(outDir, "quake/textures/brick_01.tga"));
      assert.deepEqual([...saved], [1, 2, 3, 4]);
      const objCall = calls.find((c) =>
        c.url.includes("/api/orbs/buckets/harrhy-artbin/object"),
      );
      assert.ok(objCall);
      assert.equal(objCall.auth, "Bearer tok-123");
    } finally {
      await rm(outDir, { recursive: true, force: true });
    }
  });

  it("dispatches `harrhy artbin stats` over Orb RPC fileFacets", async () => {
    let seenBody: unknown = null;
    const client = new ArtbinHttpClient({
      authUrl: "https://auth.harrhy.xyz",
      token: "tok-123",
      fetchImpl: async (_input, init) => {
        seenBody =
          typeof init?.body === "string" ? JSON.parse(init.body) : null;
        return new Response(
          JSON.stringify({
            ok: true,
            result: {
              totalFiles: 12,
              totalBytes: 4096,
              facets: {
                kind: [{ value: "texture", count: 12, totalBytes: 4096 }],
                resolution: [{ value: "128x128", count: 12, totalBytes: 4096 }],
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    });

    let stdout = "";
    const code = await runArtbin(
      ["stats", "--in", "quake", "--by", "kind,resolution"],
      {
        client,
        io: {
          stdout: (t) => {
            stdout += t;
          },
          stderr: () => {},
        },
      },
    );
    assert.equal(code, 0);
    assert.deepEqual(seenBody, {
      folder: "quake",
      groupBy: ["kind", "resolution"],
    });
    assert.match(stdout, /Total: 12 files|"totalFiles": 12/);
    assert.match(stdout, /128x128/);
  });
});
