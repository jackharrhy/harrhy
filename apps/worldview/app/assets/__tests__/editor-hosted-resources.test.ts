import { expect, it, vi } from "vitest";
import {
  listHostedResources,
  removeHostedResource,
  resourceUploads,
  uploadHostedResource,
} from "../editor-hosted-resources.ts";

const mount = {
  id: "resource-1",
  ordinal: 0,
  provider: "upload" as const,
  providerAssetId: "asset-1",
  expectedSha256: "a".repeat(64),
  kind: "png",
  displayName: "textures/wall/brick.png",
  size: 4,
  createdAt: 1,
};

it("keeps contained game asset paths and maps resource extensions to service kinds", () => {
  const texture = new File(["image"], "brick.png", { type: "image/png" });
  Object.defineProperty(texture, "webkitRelativePath", {
    value: "game/assets/textures/wall/brick.png",
  });
  const unrelated = new File(["junk"], "notes.txt");
  Object.defineProperty(unrelated, "webkitRelativePath", {
    value: "game/docs/notes.txt",
  });
  expect(resourceUploads([texture, unrelated], true)).toEqual([
    { file: texture, name: "textures/wall/brick.png", kind: "png" },
  ]);
  expect(
    resourceUploads([new File(["wad"], "map.wad")], false)[0],
  ).toMatchObject({
    name: "map.wad",
    kind: "wad",
  });
  expect(() => resourceUploads([new File(["x"], "brick.png")], false)).toThrow(
    /Unsupported/,
  );
});

it("uses RPC for resource list/removal and HTTP PUT for binary uploads", async () => {
  const file = new File(["image"], "brick.png", { type: "image/png" });
  const rpc = {
    listResources: vi.fn(async (projectId: string) => {
      expect(projectId).toBe("project-1");
      return [mount];
    }),
    removeResource: vi.fn(async (projectId: string, mountId: string) => {
      expect(projectId).toBe("project-1");
      expect(mountId).toBe("resource-1");
    }),
  };
  const fetcher = vi.fn<typeof fetch>(async (path, init) => {
    const endpoint = String(path);
    expect(init?.credentials).toBe("same-origin");
    expect(init?.method).toBe("PUT");
    expect(endpoint).toContain("name=textures%2Fwall%2Fbrick.png");
    expect(endpoint).toContain("kind=png");
    expect(init?.body).toBe(file);
    return Response.json({ mount }, { status: 201 });
  });

  expect(await listHostedResources("project-1", rpc)).toEqual([mount]);
  expect(
    await uploadHostedResource(
      "project-1",
      { file, name: mount.displayName, kind: "png" },
      fetcher,
    ),
  ).toEqual(mount);
  await removeHostedResource("project-1", mount.id, rpc);
  expect(rpc.listResources).toHaveBeenCalledTimes(1);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(rpc.removeResource).toHaveBeenCalledTimes(1);
});
