import { newHttpBatchRpcSession } from "capnweb";
import { env, SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { ArtbinClient } from "../../server/artbin.ts";
import { sha256Hex } from "../../server/crypto-helpers.ts";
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
});
