import { RpcTarget } from "capnweb";
import { parseMapSource } from "@harrhy/maps-editor/core";
import {
  CreateHostedCheckpointRequestSchema,
  CreateHostedMapRequestSchema,
  CreateHostedProjectRequestSchema,
  MountHostedAssetRequestSchema,
  ReplaceHostedMapSourceRequestSchema,
  SetProjectMemberRoleRequestSchema,
  type HostedBuild,
  type HostedCheckpoint,
  type HostedCheckpointSource,
  type HostedGame,
  type HostedMapLaunch,
  type HostedMapSnapshot,
  type HostedProject,
  type HostedProjectAccessUser,
  type HostedProjectSummary,
  type HostedResourceMount,
  type HostedSessionUser,
  type ReplaceHostedMapSourceResult,
} from "@harrhy/maps-protocol";
import { z } from "zod";
import { ArtbinClient } from "./artbin.ts";
import { R2BlobStore } from "./blob-store.ts";
import { createHostedMap } from "./create-hosted-map.ts";
import { hostedBuildProfile } from "./hosted-game-profiles.ts";
import { signRealtimeTicket } from "./realtime-ticket.ts";
import {
  MAX_PROJECT_ASSET_BYTES,
  MAX_RESOURCE_FILE_BYTES,
} from "./resource-limits.ts";
import type {
  HostedArtbinCatalog,
  HostedBuildCapability,
  HostedCreatedMap,
  HostedFolder,
  HostedRealtimeTicketResponse,
  WorldviewApi,
} from "./rpc-api.ts";
import {
  canEditProject,
  MAX_HOSTED_MAP_BYTES,
  publicSessionUser,
  resolveArtbinConfig,
  resolveCompilerEndpoints,
  ServiceHttpError,
  type AuthContext,
} from "./service-http.ts";

const StartBuildRequestSchema = z.strictObject({
  quality: z.enum(["preview", "final"]),
  expectedMapVersion: z.number().int().nonnegative().optional(),
});

const SearchArtbinAssetsRequestSchema = z.strictObject({
  q: z.string().max(120).optional(),
  kind: z.string().max(128).optional(),
  folderId: z.string().max(256).optional(),
  tag: z.string().max(160).optional(),
  cursor: z.string().max(4_096).optional(),
  limit: z.number().int().positive().max(100).optional(),
});

function parseInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    const path = result.error.issues[0]?.path.join(".");
    throw new ServiceHttpError(
      400,
      path ? `Request field ${path} is invalid` : "Request input is invalid",
    );
  }
  return result.data;
}

export class WorldviewRpcTarget extends RpcTarget implements WorldviewApi {
  public constructor(
    private readonly env: Env,
    private readonly auth: AuthContext | null,
  ) {
    super();
  }

  private service() {
    return this.env.MAPS_SERVICE.getByName("main");
  }

  private requireUser(projectId?: string) {
    if (!this.auth) {
      throw new ServiceHttpError(401, "Authentication required");
    }
    if (this.auth.automationProjectId !== null) {
      if (!projectId || this.auth.automationProjectId !== projectId) {
        throw new ServiceHttpError(401, "Authentication required");
      }
    }
    return this.auth.user;
  }

  public async session(): Promise<{ user: HostedSessionUser | null }> {
    return { user: publicSessionUser(this.auth?.user ?? null) };
  }

  public async listProjects(): Promise<readonly HostedProjectSummary[]> {
    const user = this.requireUser();
    return this.service().listProjects(user.id);
  }

  public async createProject(input: {
    name: string;
    game: HostedGame;
  }): Promise<HostedProjectSummary> {
    const user = this.requireUser();
    const parsed = parseInput(CreateHostedProjectRequestSchema, input);
    return this.service().createProject(user.id, parsed.name, parsed.game);
  }

  public async getProject(projectId: string): Promise<HostedProject> {
    const user = this.requireUser(projectId);
    const project = await this.service().project(projectId, user.id);
    if (!project) throw new ServiceHttpError(404, "Project not found");
    return project;
  }

  public async listFolders(): Promise<readonly HostedFolder[]> {
    const user = this.requireUser();
    return this.service().listFolders(user.id);
  }

  public async createFolder(input: {
    name: string;
    parentId?: string | null;
  }): Promise<HostedFolder> {
    const user = this.requireUser();
    const parsed = parseInput(
      z.strictObject({
        name: z.string().trim().min(1).max(120),
        parentId: z.string().min(1).max(256).nullable().optional(),
      }),
      input,
    );
    return this.service().createFolder(
      user.id,
      parsed.name,
      parsed.parentId ?? null,
    );
  }

  public async renameFolder(
    folderId: string,
    name: string,
  ): Promise<HostedFolder> {
    const user = this.requireUser();
    const parsed = parseInput(z.string().trim().min(1).max(120), name);
    return this.service().renameFolder(user.id, folderId, parsed);
  }

  public async deleteFolder(folderId: string): Promise<void> {
    const user = this.requireUser();
    const deleted = await this.service().deleteFolder(user.id, folderId);
    if (!deleted) throw new ServiceHttpError(404, "Folder not found");
  }

  public async setProjectFolder(
    projectId: string,
    folderId: string | null,
  ): Promise<void> {
    const user = this.requireUser();
    await this.service().setProjectFolder(user.id, projectId, folderId);
  }

  public async listProjectAccess(
    projectId: string,
  ): Promise<readonly HostedProjectAccessUser[]> {
    const user = this.requireUser();
    const users = await this.service().listProjectAccess(projectId, user.id);
    if (!users) {
      throw new ServiceHttpError(403, "Project owner access required");
    }
    return users;
  }

  public async setProjectMemberRole(
    projectId: string,
    userId: string,
    role: "editor" | "viewer",
  ): Promise<void> {
    const user = this.requireUser();
    const parsed = parseInput(SetProjectMemberRoleRequestSchema, { role });
    const updated = await this.service().setProjectMemberRole(
      projectId,
      user.id,
      userId,
      parsed.role,
    );
    if (!updated) {
      throw new ServiceHttpError(403, "Project owner access required");
    }
  }

  public async removeProjectMember(
    projectId: string,
    userId: string,
  ): Promise<void> {
    const user = this.requireUser();
    const removed = await this.service().removeProjectMember(
      projectId,
      user.id,
      userId,
    );
    if (!removed) {
      throw new ServiceHttpError(403, "Project owner access required");
    }
  }

  public async createMap(
    projectId: string,
    input: { name: string; format: "valve-220" | "quake"; source?: string },
  ): Promise<HostedCreatedMap> {
    const user = this.requireUser(projectId);
    const service = this.service();
    const role = await service.role(projectId, user.id);
    if (!canEditProject(role)) {
      throw new ServiceHttpError(403, "Editor access required");
    }
    const parsed = parseInput(CreateHostedMapRequestSchema, input);
    return createHostedMap({
      env: this.env,
      service,
      projectId,
      userId: user.id,
      name: parsed.name,
      format: parsed.format,
      source: parsed.source,
    });
  }

  private async requireMap(mapId: string) {
    if (!this.auth) {
      throw new ServiceHttpError(401, "Authentication required");
    }
    const map = await this.service().map(mapId, this.auth.user.id);
    if (!map) {
      if (this.auth.automationProjectId !== null) {
        throw new ServiceHttpError(401, "Authentication required");
      }
      throw new ServiceHttpError(404, "Map not found");
    }
    if (
      this.auth.automationProjectId !== null &&
      this.auth.automationProjectId !== map.projectId
    ) {
      throw new ServiceHttpError(401, "Authentication required");
    }
    return { user: this.auth.user, map };
  }

  public async getMap(mapId: string): Promise<HostedMapLaunch> {
    const { user, map } = await this.requireMap(mapId);
    const snapshot = (await this.env.MAP_CELLS.getByName(map.id).snapshot(
      map.id,
    )) as unknown as HostedMapSnapshot;
    return {
      ...map,
      ...snapshot,
      actorId: user.id,
      displayName: user.displayName,
    };
  }

  public async getMapSnapshot(mapId: string): Promise<HostedMapSnapshot> {
    const { map } = await this.requireMap(mapId);
    return (await this.env.MAP_CELLS.getByName(map.id).snapshot(
      map.id,
    )) as unknown as HostedMapSnapshot;
  }

  public async replaceMapSource(
    projectId: string,
    mapId: string,
    input: {
      expectedMapVersion: number;
      expectedSourceSha256: string;
      source: string;
    },
  ): Promise<ReplaceHostedMapSourceResult> {
    const user = this.requireUser(projectId);
    const map = await this.service().map(mapId, user.id);
    if (!map || map.projectId !== projectId) {
      throw new ServiceHttpError(404, "Map not found in project");
    }
    if (!canEditProject(map.role)) {
      throw new ServiceHttpError(403, "Editor access required");
    }
    const parsed = parseInput(ReplaceHostedMapSourceRequestSchema, input);
    if (
      new TextEncoder().encode(parsed.source).byteLength > MAX_HOSTED_MAP_BYTES
    ) {
      throw new ServiceHttpError(
        413,
        "Hosted maps are limited to 2 MiB of source",
      );
    }
    try {
      const document = parseMapSource(parsed.source).document;
      const hasFaces = document.entities.some((entity) =>
        entity.primitives.some(
          (primitive) =>
            primitive.kind === "brush" && primitive.faces.length > 0,
        ),
      );
      if (hasFaces && document.faceSyntax !== map.format) {
        throw new ServiceHttpError(
          400,
          "Map face syntax does not match the hosted map",
        );
      }
    } catch (error) {
      if (error instanceof ServiceHttpError) throw error;
      throw new ServiceHttpError(
        400,
        `Invalid map source: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return (await this.env.MAP_CELLS.getByName(mapId).replaceSource(
      mapId,
      user.id,
      parsed.expectedMapVersion,
      parsed.expectedSourceSha256,
      parsed.source,
      map.format,
    )) as unknown as ReplaceHostedMapSourceResult;
  }

  public async listCheckpoints(
    mapId: string,
  ): Promise<readonly HostedCheckpoint[]> {
    await this.requireMap(mapId);
    return this.env.MAP_CELLS.getByName(mapId).listCheckpoints();
  }

  public async checkpointSource(
    mapId: string,
    checkpointId: string,
  ): Promise<HostedCheckpointSource> {
    await this.requireMap(mapId);
    const snapshot =
      await this.env.MAP_CELLS.getByName(mapId).checkpointSource(checkpointId);
    if (!snapshot) {
      throw new ServiceHttpError(404, "Checkpoint not found");
    }
    return snapshot;
  }

  public async createCheckpoint(
    mapId: string,
    name: string,
  ): Promise<HostedCheckpoint> {
    const { user, map } = await this.requireMap(mapId);
    if (!canEditProject(map.role)) {
      throw new ServiceHttpError(403, "Editor access required");
    }
    const parsed = parseInput(CreateHostedCheckpointRequestSchema, { name });
    return this.env.MAP_CELLS.getByName(mapId).createCheckpoint(
      user.id,
      parsed.name,
    );
  }

  public async createRealtimeTicket(
    mapId: string,
  ): Promise<HostedRealtimeTicketResponse> {
    const { user, map } = await this.requireMap(mapId);
    const expiresAt = Date.now() + 60_000;
    const ticket = await signRealtimeTicket(
      {
        version: 2,
        mapId: map.id,
        principalId: user.id,
        actorId: user.id,
        role: map.role,
        expiresAt,
      },
      this.env.HARRHY_MAPS_REALTIME_TICKET_SECRET,
    );
    return {
      ticket,
      expiresAt,
      actorId: user.id,
      displayName: user.displayName,
    };
  }

  public async listResources(
    projectId: string,
  ): Promise<readonly HostedResourceMount[]> {
    const user = this.requireUser(projectId);
    const mounts = await this.service().listResourceMounts(projectId, user.id);
    if (!mounts) throw new ServiceHttpError(404, "Project not found");
    return mounts;
  }

  public async searchArtbinAssets(params: {
    q?: string;
    kind?: string;
    folderId?: string;
    tag?: string;
    cursor?: string;
    limit?: number;
  }): Promise<HostedArtbinCatalog> {
    this.requireUser();
    const parsed = parseInput(SearchArtbinAssetsRequestSchema, params);
    const config = resolveArtbinConfig(this.env);
    if (!config) {
      throw new ServiceHttpError(503, "Artbin integration is not configured");
    }
    const query = new URLSearchParams();
    if (parsed.q) query.set("q", parsed.q);
    if (parsed.kind) query.set("kind", parsed.kind);
    if (parsed.folderId) query.set("folderId", parsed.folderId);
    if (parsed.tag) query.set("tag", parsed.tag);
    if (parsed.cursor) query.set("cursor", parsed.cursor);
    if (parsed.limit !== undefined) query.set("limit", String(parsed.limit));
    return new ArtbinClient(config).search(query);
  }

  public async mountArtbinResource(
    projectId: string,
    assetId: string,
  ): Promise<HostedResourceMount> {
    const user = this.requireUser(projectId);
    const service = this.service();
    if ((await service.role(projectId, user.id)) !== "owner") {
      throw new ServiceHttpError(403, "Owner access required");
    }
    const config = resolveArtbinConfig(this.env);
    if (!config) {
      throw new ServiceHttpError(503, "Artbin integration is not configured");
    }
    const parsed = parseInput(MountHostedAssetRequestSchema, { assetId });
    const artbin = new ArtbinClient(config);
    const { asset } = await artbin.metadata(parsed.assetId);
    if (asset.size > MAX_RESOURCE_FILE_BYTES) {
      throw new ServiceHttpError(
        413,
        "Project assets must be at most 512 MiB per file",
      );
    }
    const expectedSha256 = asset.sha256.toLowerCase();
    if (!expectedSha256 || !/^[a-f0-9]{64}$/.test(expectedSha256)) {
      throw new ServiceHttpError(422, "Artbin asset has no stable SHA-256");
    }
    const existingMounts = await service.listResourceMounts(projectId, user.id);
    const alreadyMounted = existingMounts?.some(
      (mount) => mount.expectedSha256 === expectedSha256,
    );
    if (!alreadyMounted) {
      const usedBytes = await service.projectAssetBytes(projectId);
      if (usedBytes + asset.size > MAX_PROJECT_ASSET_BYTES) {
        throw new ServiceHttpError(
          413,
          "Project assets exceed the 1 GiB quota",
        );
      }
    }
    const blobs = new R2BlobStore(this.env.BLOBS);
    const stored = await blobs.putKnownStream(
      await artbin.contentStream(asset.id, expectedSha256),
      expectedSha256,
      asset.size,
      MAX_RESOURCE_FILE_BYTES,
    );
    const mount = await service.createResourceMount({
      projectId,
      userId: user.id,
      provider: "artbin",
      providerAssetId: asset.id,
      expectedSha256,
      kind: asset.kind,
      displayName: asset.name,
      size: stored.size,
      metadata: { mimeType: asset.mimeType, size: asset.size },
    });
    if (!mount) throw new ServiceHttpError(403, "Owner access required");
    return mount;
  }

  public async removeResource(
    projectId: string,
    mountId: string,
  ): Promise<void> {
    const user = this.requireUser(projectId);
    const removed = await this.service().deleteResourceMount(
      projectId,
      mountId,
      user.id,
    );
    if (!removed) throw new ServiceHttpError(403, "Owner access required");
  }

  public async listBuilds(mapId: string): Promise<{
    builds: readonly HostedBuild[];
    capability: HostedBuildCapability | null;
  }> {
    const { user, map } = await this.requireMap(mapId);
    const builds = (await this.service().listBuilds(mapId, user.id)) ?? [];
    const endpoints = resolveCompilerEndpoints(this.env);
    return {
      builds,
      capability: endpoints[map.game]
        ? {
            profileId: "default",
            durationHint: hostedBuildProfile(map.game).durationHint,
          }
        : null,
    };
  }

  public async startBuild(
    mapId: string,
    input: { quality: "preview" | "final"; expectedMapVersion?: number },
  ): Promise<HostedBuild> {
    const { user } = await this.requireMap(mapId);
    const parsed = parseInput(StartBuildRequestSchema, input);
    return this.service().enqueueBuild({
      mapId,
      userId: user.id,
      quality: parsed.quality,
      ...(parsed.expectedMapVersion !== undefined
        ? { expectedMapVersion: parsed.expectedMapVersion }
        : {}),
    });
  }
}
