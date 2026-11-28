import { newHttpBatchRpcSession } from "capnweb";
import { env, SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { ArtbinClient } from "../../server/artbin.ts";
import { sha256Hex } from "../../server/crypto-helpers.ts";
import {
  MAX_PROJECT_ASSET_BYTES,
  MAX_RESOURCE_FILE_BYTES,
} from "../../server/resource-limits.ts";
import type { WorldviewApi } from "../../server/rpc-api.ts";

const ORIGIN = "https://worldview.harrhy.xyz";

async function withSelfFetch<T>(run: () => Promise<T>): Promise<T> {
  const originalFetch = globalThis.fetch;
  const spy = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, init) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (url.startsWith(ORIGIN)) {
        return SELF.fetch(input, init);
      }
      return originalFetch(input, init);
    });
  try {
    return await run();
  } finally {
    spy.mockRestore();
  }
}

function rpcClient(cookieHeader: string) {
  return newHttpBatchRpcSession<WorldviewApi>(
    new Request(`${ORIGIN}/rpc`, {
      headers: { Cookie: cookieHeader },
    }),
  );
}

describe("ArtbinClient and Artbin RPC integration in workerd", () => {
  it("invokes globalThis.fetch without Illegal invocation in workerd", async () => {
    const expectedBytes = new TextEncoder().encode("wad-bytes-for-worker-test");
    const expectedSha256 = await sha256Hex(expectedBytes);
    const client = new ArtbinClient({
      url: "https://artbin.example.test",
      issuer: "https://auth.example.test",
      projectId: "artbin-project",
      clientId: "artbin-client",
      clientSecret: "artbin-secret",
    });

    const catalog = await client.search(new URLSearchParams({ q: "brick" }));
    expect(catalog.assets).toHaveLength(1);
    expect(catalog.assets[0]?.id).toBe("artbin-asset-1");
    expect(catalog.nextCursor).toBe("cursor:brick");

    const { asset } = await client.metadata("artbin-asset-1");
    expect(asset.sha256).toBe(expectedSha256);

    const bytes = await client.content("artbin-asset-1", expectedSha256);
    expect(bytes).toEqual(expectedBytes);

    const upperBytes = await client.content(
      "artbin-asset-1",
      expectedSha256.toUpperCase(),
    );
    expect(upperBytes).toEqual(expectedBytes);

    const upperMeta = await client.metadata("artbin-asset-upper");
    expect(upperMeta.asset.sha256).toMatch(/^[A-F\d]{64}$/);
    const upperAssetBytes = await client.content(
      "artbin-asset-upper",
      upperMeta.asset.sha256,
    );
    expect(upperAssetBytes).toEqual(
      new TextEncoder().encode("upper-sha-wad-bytes"),
    );

    const stream = await client.contentStream("artbin-asset-1", expectedSha256);
    const streamed = new Uint8Array(await new Response(stream).arrayBuffer());
    expect(streamed).toEqual(expectedBytes);

    const wad = await client.inspectWad("artbin-asset-1");
    expect(wad.wad.version).toBe("WAD2");
    expect(wad.wad.textures[0]?.name).toBe("BRICK1");
  });

  it("supports searchArtbinAssets and mountArtbinResource RPCs end-to-end in workerd", async () => {
    await withSelfFetch(async () => {
      const service = env.MAPS_SERVICE.getByName("main");
      const owner = await service.upsertUser({
        authSubject: "sub-artbin-owner",
        username: "artbin-owner",
        displayName: "Artbin Owner",
        isAdmin: false,
      });
      const session = await service.createSession(
        owner.id,
        Math.floor(Date.now() / 1000) + 3600,
      );
      const cookieHeader = `tea_maps_session=${encodeURIComponent(session.token)}`;

      const project = await rpcClient(cookieHeader).createProject({
        name: "Artbin Mount Project",
        game: "quake",
      });

      const catalog = await rpcClient(cookieHeader).searchArtbinAssets({
        q: "brick",
        kind: "texture",
        limit: 10,
      });
      expect(catalog.assets).toHaveLength(1);
      expect(catalog.nextCursor).toBe("cursor:brick");

      const mount = await rpcClient(cookieHeader).mountArtbinResource(
        project.id,
        "artbin-asset-1",
      );
      expect(mount.provider).toBe("artbin");
      expect(mount.providerAssetId).toBe("artbin-asset-1");
      expect(mount.displayName).toBe("textures/brick.wad");

      const blob = await env.BLOBS.get(`blobs/${mount.expectedSha256}`);
      expect(blob).not.toBeNull();
      expect(await blob!.text()).toBe("wad-bytes-for-worker-test");
    });
  });

  it("uses redirect: manual for Artbin requests and rejects 3xx redirects", async () => {
    const seenRedirects: Array<RequestInit["redirect"]> = [];
    const client = new ArtbinClient(
      {
        url: "https://artbin.example.test",
        issuer: "https://auth.example.test",
        projectId: "artbin-project",
        clientId: "artbin-client",
        clientSecret: "artbin-secret",
      },
      async (input, init) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        if (url === "https://auth.example.test/oauth/v2/token") {
          return Response.json({
            access_token: "token-1",
            token_type: "Bearer",
            expires_in: 300,
          });
        }
        seenRedirects.push(init?.redirect);
        return new Response(null, {
          status: 302,
          headers: { Location: "https://evil.example.test/steal" },
        });
      },
    );

    await expect(client.search(new URLSearchParams())).rejects.toThrow(
      "Artbin is unavailable",
    );
    expect(seenRedirects).toEqual(["manual"]);
  });

  it("normalizes uppercase Artbin SHA-256 and pre-checks 1 GiB quota before R2 streaming", async () => {
    await withSelfFetch(async () => {
      const service = env.MAPS_SERVICE.getByName("main");
      const owner = await service.upsertUser({
        authSubject: "sub-artbin-hardening",
        username: "artbin-hardening",
        displayName: "Artbin Hardening",
        isAdmin: false,
      });
      const session = await service.createSession(
        owner.id,
        Math.floor(Date.now() / 1000) + 3600,
      );
      const cookieHeader = `tea_maps_session=${encodeURIComponent(session.token)}`;

      const project = await rpcClient(cookieHeader).createProject({
        name: "Artbin Quota Project",
        game: "quake",
      });

      // Uppercase SHA-256 from Artbin metadata is normalized to lowercase and
      // accepted end-to-end by R2BlobStore and MapsServiceCell.
      const upperBytes = new TextEncoder().encode("upper-sha-wad-bytes");
      const upperRealSha = await sha256Hex(upperBytes);
      const upperMount = await rpcClient(cookieHeader).mountArtbinResource(
        project.id,
        "artbin-asset-upper",
      );
      expect(upperMount.expectedSha256).toBe(upperRealSha);
      expect(await env.BLOBS.get(`blobs/${upperRealSha}`)).not.toBeNull();

      // Fill quota to 1 GiB and verify mountArtbinResource throws 413 before writing R2.
      const freshSha = await sha256Hex(
        new TextEncoder().encode("fresh-quota-check-wad"),
      );
      expect(await env.BLOBS.head(`blobs/${freshSha}`)).toBeNull();
      await service.createResourceMount({
        projectId: project.id,
        userId: owner.id,
        provider: "upload",
        providerAssetId: "fill-1",
        expectedSha256: await sha256Hex("fill-1"),
        kind: "wad",
        displayName: "textures/fill1.wad",
        size: MAX_RESOURCE_FILE_BYTES,
        metadata: { mimeType: "application/octet-stream" },
      });
      await service.createResourceMount({
        projectId: project.id,
        userId: owner.id,
        provider: "upload",
        providerAssetId: "fill-2",
        expectedSha256: await sha256Hex("fill-2"),
        kind: "wad",
        displayName: "textures/fill2.wad",
        size:
          MAX_PROJECT_ASSET_BYTES -
          MAX_RESOURCE_FILE_BYTES -
          upperBytes.byteLength,
        metadata: { mimeType: "application/octet-stream" },
      });

      // Delete existing blob if previous test stored artbin-asset-1's blob, and confirm
      // mounting artbin-asset-1 fails quota before streaming into R2.
      const asset1Sha = await sha256Hex(
        new TextEncoder().encode("wad-bytes-for-worker-test"),
      );
      await env.BLOBS.delete(`blobs/${asset1Sha}`);
      await expect(
        rpcClient(cookieHeader).mountArtbinResource(
          project.id,
          "artbin-asset-1",
        ),
      ).rejects.toThrow("Project assets exceed the 1 GiB quota");
      expect(await env.BLOBS.head(`blobs/${asset1Sha}`)).toBeNull();
    });
  });
});
