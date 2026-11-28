import type { Port } from "@harrhy/live-state/watch";
import type {
  HostedAsset,
  HostedBuild,
  HostedCheckpoint,
  HostedCheckpointSource,
  HostedCreatedMapSchema,
  HostedGame,
  HostedMapLaunch,
  HostedMapSnapshot,
  HostedProject,
  HostedProjectAccessUser,
  HostedRealtimeTicketResponseSchema,
  HostedResourceMount,
  HostedSessionUser,
  ReplaceHostedMapSourceResult,
  HostedProjectSummary,
} from "@harrhy/maps-protocol";
import type { z } from "zod";

export type HostedCreatedMap = z.infer<typeof HostedCreatedMapSchema>;
export type HostedRealtimeTicketResponse = z.infer<
  typeof HostedRealtimeTicketResponseSchema
>;

export interface HostedFolder {
  readonly id: string;
  readonly name: string;
  readonly parentId: string | null;
  readonly createdAt: number;
  readonly projectIds: readonly string[];
}

export interface HostedArtbinCatalog {
  readonly assets: readonly HostedAsset[];
  readonly nextCursor: string | null;
}

export interface HostedBuildCapability {
  readonly profileId: string;
  readonly durationHint?: string;
}

export interface HostedProjectLiveState {
  readonly project: HostedProject;
  readonly resources: readonly HostedResourceMount[];
  readonly members: readonly HostedProjectAccessUser[] | null;
}

export interface HostedMapLiveState {
  readonly mapId: string;
  readonly mapVersion: number;
  readonly sourceSha256: string;
  readonly checkpoints: readonly HostedCheckpoint[];
  readonly builds: readonly HostedBuild[];
  readonly capability: HostedBuildCapability | null;
}

export interface WorldviewApi {
  session(): Promise<{ user: HostedSessionUser | null }>;
  listProjects(): Promise<readonly HostedProjectSummary[]>;
  createProject(input: {
    name: string;
    game: HostedGame;
  }): Promise<HostedProjectSummary>;
  getProject(projectId: string): Promise<HostedProject>;
  listFolders(): Promise<readonly HostedFolder[]>;
  createFolder(input: {
    name: string;
    parentId?: string | null;
  }): Promise<HostedFolder>;
  renameFolder(folderId: string, name: string): Promise<HostedFolder>;
  deleteFolder(folderId: string): Promise<void>;
  setProjectFolder(projectId: string, folderId: string | null): Promise<void>;
  listProjectAccess(
    projectId: string,
  ): Promise<readonly HostedProjectAccessUser[]>;
  setProjectMemberRole(
    projectId: string,
    userId: string,
    role: "editor" | "viewer",
  ): Promise<void>;
  removeProjectMember(projectId: string, userId: string): Promise<void>;
  createMap(
    projectId: string,
    input: { name: string; format: "valve-220" | "quake"; source?: string },
  ): Promise<HostedCreatedMap>;
  getMap(mapId: string): Promise<HostedMapLaunch>;
  getMapSnapshot(mapId: string): Promise<HostedMapSnapshot>;
  replaceMapSource(
    projectId: string,
    mapId: string,
    input: {
      expectedMapVersion: number;
      expectedSourceSha256: string;
      source: string;
    },
  ): Promise<ReplaceHostedMapSourceResult>;
  listCheckpoints(mapId: string): Promise<readonly HostedCheckpoint[]>;
  checkpointSource(
    mapId: string,
    checkpointId: string,
  ): Promise<HostedCheckpointSource>;
  createCheckpoint(mapId: string, name: string): Promise<HostedCheckpoint>;
  createRealtimeTicket(mapId: string): Promise<HostedRealtimeTicketResponse>;
  listResources(projectId: string): Promise<readonly HostedResourceMount[]>;
  searchArtbinAssets(params: {
    q?: string;
    kind?: string;
    folderId?: string;
    tag?: string;
    cursor?: string;
    limit?: number;
  }): Promise<HostedArtbinCatalog>;
  mountArtbinResource(
    projectId: string,
    assetId: string,
  ): Promise<HostedResourceMount>;
  removeResource(projectId: string, mountId: string): Promise<void>;
  listBuilds(mapId: string): Promise<{
    builds: readonly HostedBuild[];
    capability: HostedBuildCapability | null;
  }>;
  startBuild(
    mapId: string,
    input: { quality: "preview" | "final"; expectedMapVersion?: number },
  ): Promise<HostedBuild>;
}

export interface WorldviewLiveApi {
  projects(): Port<HostedProjectSummary>;
  project(projectId: string): Port<HostedProjectLiveState>;
  mapState(mapId: string): Port<HostedMapLiveState>;
}
