import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { sha256Hex } from "../../server/crypto-helpers.ts";
import type { MapsServiceCell } from "../../server/maps-service-cell.ts";
import {
  MAX_PROJECT_ASSET_BYTES,
  MAX_RESOURCE_FILE_BYTES,
} from "../../server/resource-limits.ts";

describe("MapsServiceCell SQLite Durable Object", () => {
  it("manages users, sessions, projects, member roles, folders, and maps", async () => {
    const service = env.MAPS_SERVICE.getByName("main");
    const owner = await service.upsertUser({
      authSubject: "sub-owner",
      username: "owner",
      displayName: "Owner",
      isAdmin: true,
    });
    const viewer = await service.upsertUser({
      authSubject: "sub-viewer",
      username: "viewer",
      displayName: "Viewer",
      isAdmin: false,
    });

    const session = await service.createSession(
      owner.id,
      Math.floor(Date.now() / 1000) + 3600,
    );
    const resolved = await service.resolveAuth(session.token, undefined);
    expect(resolved?.user.id).toBe(owner.id);
    expect(resolved?.automationProjectId).toBeNull();

    const project = await service.createProject(
      owner.id,
      "E1M1 Remaster",
      "quake",
    );
    expect(project.role).toBe("owner");
    expect(project.game).toBe("quake");

    const updatedAccess = await service.setProjectMemberRole(
      project.id,
      owner.id,
      viewer.id,
      "viewer",
    );
    expect(updatedAccess).toBe(true);
    expect(await service.role(project.id, viewer.id)).toBe("viewer");

    const folder = await service.createFolder(owner.id, "Campaign", null);
    expect(folder.name).toBe("Campaign");
    await runInDurableObject<MapsServiceCell, void>(service, (instance) => {
      expect(() => instance.createFolder(owner.id, "Campaign", null)).toThrow(
        "already exists",
      );
    });
    const secondFolder = await service.createFolder(owner.id, "Archive", null);
    await runInDurableObject<MapsServiceCell, void>(service, (instance) => {
      expect(() =>
        instance.renameFolder(owner.id, secondFolder.id, "Campaign"),
      ).toThrow("already exists");
    });
    await service.setProjectFolder(owner.id, project.id, folder.id);
    const folders = await service.listFolders(owner.id);
    expect(folders.find((f) => f.id === folder.id)?.projectIds).toContain(
      project.id,
    );

    const mapId = await service.createMapId();
    const createdMap = await service.createMap({
      id: mapId,
      projectId: project.id,
      name: "start",
      format: "valve-220",
      userId: owner.id,
    });
    expect(createdMap?.id).toBe(mapId);
    expect(await service.hasMapNamed(project.id, "start")).toBe(true);

    await service.deleteSession(session.token);
    expect(await service.resolveAuth(session.token, undefined)).toBeNull();
  });

  it("issues single-use project-scoped automation grants and rejects viewers", async () => {
    const service = env.MAPS_SERVICE.getByName("main");
    const owner = await service.upsertUser({
      authSubject: "sub-auto-owner",
      username: "auto-owner",
      displayName: "Auto Owner",
      isAdmin: true,
    });
    const viewer = await service.upsertUser({
      authSubject: "sub-auto-viewer",
      username: "auto-viewer",
      displayName: "Auto Viewer",
      isAdmin: false,
    });
    const project = await service.createProject(
      owner.id,
      "Automation Project",
      "goldsrc",
    );
    await service.setProjectMemberRole(
      project.id,
      owner.id,
      viewer.id,
      "viewer",
    );

    expect(
      await service.createAutomationGrant(viewer.id, project.id),
    ).toBeNull();

    const grant = await service.createAutomationGrant(owner.id, project.id);
    expect(grant).not.toBeNull();

    const redeemed = await service.redeemAutomationGrant(grant!.code);
    expect(redeemed?.projectId).toBe(project.id);

    // Grant code is single-use.
    expect(await service.redeemAutomationGrant(grant!.code)).toBeNull();

    const auth = await service.resolveAuth(undefined, redeemed!.token);
    expect(auth?.automationProjectId).toBe(project.id);
    expect(auth?.user.id).toBe(owner.id);
  });

  it("enforces the 1 GiB per-project resource mount quota and single-flight build admission", async () => {
    const service = env.MAPS_SERVICE.getByName("main");
    const owner = await service.upsertUser({
      authSubject: "sub-quota-owner",
      username: "quota-owner",
      displayName: "Quota Owner",
      isAdmin: true,
    });
    const project = await service.createProject(
      owner.id,
      "Quota Test",
      "quake",
    );

    const chunkSize = MAX_RESOURCE_FILE_BYTES;
    const mount1 = await service.createResourceMount({
      projectId: project.id,
      userId: owner.id,
      provider: "upload",
      providerAssetId: "upload-pal-1",
      expectedSha256: await sha256Hex("pal-1"),
      kind: "palette",
      displayName: "gfx/palette1.lmp",
      size: chunkSize,
      metadata: { mimeType: "application/octet-stream" },
    });
    expect(mount1).not.toBeNull();

    const mount2 = await service.createResourceMount({
      projectId: project.id,
      userId: owner.id,
      provider: "upload",
      providerAssetId: "upload-pal-2",
      expectedSha256: await sha256Hex("pal-2"),
      kind: "wad",
      displayName: "gfx/palette2.wad",
      size: MAX_PROJECT_ASSET_BYTES - chunkSize,
      metadata: { mimeType: "application/octet-stream" },
    });
    expect(mount2).not.toBeNull();

    const tooBigSha = await sha256Hex("wad");
    await runInDurableObject<MapsServiceCell, void>(service, (instance) => {
      expect(() =>
        instance.createResourceMount({
          projectId: project.id,
          userId: owner.id,
          provider: "upload",
          providerAssetId: "upload-wad",
          expectedSha256: tooBigSha,
          kind: "wad",
          displayName: "maps/too-big.wad",
          size: 1,
          metadata: { mimeType: "application/octet-stream" },
        }),
      ).toThrow("1 GiB");
    });

    const mapId = await service.createMapId();
    await service.createMap({
      id: mapId,
      projectId: project.id,
      name: "e1m1",
      format: "quake",
      userId: owner.id,
    });

    expect(await service.buildAdmission(owner.id)).toBe("allowed");

    const queued = await service.createBuild({
      mapId,
      userId: owner.id,
      mapVersion: 0,
      profileId: "quake",
      quality: "preview",
    });
    expect(queued.status).toBe("queued");

    expect(await service.buildAdmission(owner.id)).toBe("user-active");

    await runInDurableObject<MapsServiceCell, void>(
      service,
      async (instance) => {
        await expect(
          instance.enqueueBuild({
            mapId,
            userId: owner.id,
            quality: "preview",
            expectedMapVersion: 0,
          }),
        ).rejects.toThrow("No quake build worker is configured");
      },
    );
  });
});
