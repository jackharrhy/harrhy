import { DurableObject } from "cloudflare:workers";
import { newWebSocketRpcSession, RpcTarget, type RpcStub } from "capnweb";
import { channel } from "@harrhy/live-state/channel";
import type { Frame, Sink } from "@harrhy/live-state/watch";
import { validLoginTransaction, type LoginTransaction } from "@harrhy/identity";
import {
  compiledBspVersion,
  RemoteCompileResultSchema,
  type RemoteCompileRequest,
} from "@harrhy/maps-editor/core";
import {
  HostedBuildResultSchema,
  HostedErrorResponseSchema,
  type HostedBuild as HostedBuildRecord,
  type HostedGame,
  type HostedProjectAccessUser as ProjectAccessUser,
  type HostedProjectMap as HostedMapSummary,
  type HostedProjectSummary as ProjectSummary,
  type HostedResourceMount,
  type ProjectRole,
} from "@harrhy/maps-protocol";
import { z } from "zod";
import { R2BlobStore } from "./blob-store.ts";
import {
  base64ToBytes,
  bytesToBase64,
  randomBase64UrlToken,
  sha256Hex,
} from "./crypto-helpers.ts";
import { prepareGameTreeBuildResources } from "./game-tree-build-resources.ts";
import { hostedBuildProfile } from "./hosted-game-profiles.ts";
import { createHostedId, hostedSlug, isHostedId } from "./hosted-identity.ts";
import { initializeMapsServiceSchema } from "./maps-service-schema.ts";
import { safeDownloadMediaType } from "./resource-input.ts";
import {
  MAX_PROJECT_ASSET_BYTES,
  MAX_RESOURCE_FILE_BYTES,
} from "./resource-limits.ts";
import type {
  HostedFolder,
  HostedMapLiveState,
  HostedProjectLiveState,
} from "./rpc-api.ts";
import {
  canEditProject,
  MAX_HOSTED_MAP_BYTES,
  resolveCompilerEndpoints,
  ServiceHttpError,
  type AuthContext,
  type MapsUser,
} from "./service-http.ts";
import { prepareWadBuildResources } from "./wad-build-resources.ts";
import { createWorldPackage, safePackageBspName } from "./world-package.ts";

interface SqlUser {
  readonly [key: string]: SqlStorageValue;
  readonly id: string;
  readonly auth_subject: string;
  readonly username: string;
  readonly display_name: string;
  readonly is_admin: number;
}

interface SqlBuild {
  readonly [key: string]: SqlStorageValue;
  readonly id: string;
  readonly map_version: number;
  readonly profile_id: string;
  readonly quality: "preview" | "final";
  readonly status: HostedBuildRecord["status"];
  readonly source_sha256: string | null;
  readonly result_json: string | null;
  readonly created_at: number;
  readonly updated_at: number;
}

interface SqlResourceMount {
  readonly [key: string]: SqlStorageValue;
  readonly id: string;
  readonly ordinal: number;
  readonly provider: "artbin" | "upload" | "maps";
  readonly provider_asset_id: string;
  readonly expected_sha256: string;
  readonly kind: string;
  readonly display_name: string;
  readonly metadata_json: string;
  readonly created_at: number;
}

interface QueuedBuild {
  readonly id: string;
  readonly mapId: string;
  readonly game: HostedGame;
  readonly mapName: string;
  readonly source: string;
  readonly mapVersion: number;
  readonly sourceSha256: string;
  readonly profileId: string;
  readonly quality: "preview" | "final";
  readonly assets: readonly {
    name: string;
    mediaType: string;
    bytes: Uint8Array;
  }[];
}

const ResourceMetadataSchema = z.record(z.string(), z.unknown());

function hostedBuild(row: SqlBuild): HostedBuildRecord {
  return {
    id: row.id,
    mapVersion: row.map_version,
    profileId: row.profile_id,
    quality: row.quality,
    status: row.status,
    sourceSha256: row.source_sha256,
    result: row.result_json
      ? HostedBuildResultSchema.parse(JSON.parse(row.result_json))
      : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function admissionError(
  admission: "user-active" | "user-hourly" | "global-capacity",
): ServiceHttpError {
  const messages = {
    "user-active": "Wait for your current build to finish",
    "user-hourly": "Build limit reached; try again later",
    "global-capacity": "The build worker is at capacity",
  };
  return new ServiceHttpError(429, messages[admission]);
}

export class MapsServiceCell extends DurableObject<Env> {
  private readonly userProjectsRevision = new Map<string, number>();
  private readonly projectRevision = new Map<string, number>();
  private readonly mapRevision = new Map<string, number>();
  private readonly pendingBuilds: QueuedBuild[] = [];
  private activeBuilds = 0;
  private readonly buildConcurrency = 1;
  private readonly maxPendingBuilds = 3;

  public constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      initializeMapsServiceSchema(this.ctx.storage.sql);
    });
  }

  private bumpUserProjects(userId: string): void {
    this.userProjectsRevision.set(
      userId,
      (this.userProjectsRevision.get(userId) ?? 0) + 1,
    );
  }

  private bumpProject(projectId: string): void {
    this.projectRevision.set(
      projectId,
      (this.projectRevision.get(projectId) ?? 0) + 1,
    );
    const members = this.ctx.storage.sql
      .exec<{ user_id: string }>(
        "SELECT user_id FROM project_members WHERE project_id=?",
        projectId,
      )
      .toArray();
    for (const member of members) {
      this.bumpUserProjects(member.user_id);
    }
  }

  private bumpMap(mapId: string): void {
    this.mapRevision.set(mapId, (this.mapRevision.get(mapId) ?? 0) + 1);
  }

  public notifyMapChanged(mapId: string): void {
    this.bumpMap(mapId);
  }

  public notifyProjectChanged(projectId: string): void {
    this.bumpProject(projectId);
  }

  public async beginOauth(
    returnTo: string,
    transaction: LoginTransaction,
  ): Promise<{ state: string; expiresAt: number }> {
    const expiresAt = Date.now() + 10 * 60_000;
    const stateHash = await sha256Hex(transaction.state);
    this.ctx.storage.sql.exec(
      "INSERT INTO oauth_transactions(state_hash,transaction_json,return_to,expires_at) VALUES (?,?,?,?)",
      stateHash,
      JSON.stringify(transaction),
      returnTo,
      expiresAt,
    );
    return { state: transaction.state, expiresAt };
  }

  public async consumeOauth(
    state: string,
  ): Promise<{ transaction: LoginTransaction; returnTo: string } | null> {
    const stateHash = await sha256Hex(state);
    const row = this.ctx.storage.sql
      .exec<{ transaction_json: string; return_to: string }>(
        "DELETE FROM oauth_transactions WHERE state_hash = ? AND expires_at > ? RETURNING transaction_json, return_to",
        stateHash,
        Date.now(),
      )
      .toArray()[0];
    if (!row) return null;
    const transaction: unknown = JSON.parse(row.transaction_json);
    if (!validLoginTransaction(transaction, state)) return null;
    return { transaction, returnTo: row.return_to };
  }

  public upsertUser(profile: Omit<MapsUser, "id">): MapsUser {
    const now = Date.now();
    const existing = this.ctx.storage.sql
      .exec<{ id: string }>(
        "SELECT id FROM users WHERE auth_subject = ?",
        profile.authSubject,
      )
      .toArray()[0];
    const id = existing?.id ?? crypto.randomUUID();
    this.ctx.storage.sql.exec(
      `INSERT INTO users(id, auth_subject, username, display_name, is_admin, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(auth_subject) DO UPDATE SET username=excluded.username,
       display_name=excluded.display_name, is_admin=excluded.is_admin, updated_at=excluded.updated_at`,
      id,
      profile.authSubject,
      profile.username,
      profile.displayName,
      profile.isAdmin ? 1 : 0,
      now,
      now,
    );
    return { id, ...profile };
  }

  public userByAuthSubject(subject: string): MapsUser | null {
    const row = this.ctx.storage.sql
      .exec<SqlUser>(
        "SELECT id, auth_subject, username, display_name, is_admin FROM users WHERE auth_subject = ?",
        subject,
      )
      .toArray()[0];
    return row ? this.toUser(row) : null;
  }

  public async createSession(
    userId: string,
    proofExpiresAt: number,
  ): Promise<{ token: string; expiresAt: number }> {
    const value = randomBase64UrlToken(32);
    const now = Date.now();
    const expiresAt = Math.min(now + 60 * 60_000, proofExpiresAt * 1000);
    if (expiresAt <= now) throw new Error("Identity proof has expired");
    const tokenHash = await sha256Hex(value);
    this.ctx.storage.sql.exec(
      "INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)",
      tokenHash,
      userId,
      expiresAt,
      now,
    );
    return { token: value, expiresAt };
  }

  public async sessionUser(
    value: string | undefined,
  ): Promise<MapsUser | null> {
    if (!value) return null;
    const tokenHash = await sha256Hex(value);
    const row = this.ctx.storage.sql
      .exec<SqlUser>(
        `SELECT u.id, u.auth_subject, u.username, u.display_name, u.is_admin
         FROM sessions s JOIN users u ON u.id=s.user_id
         WHERE s.token_hash=? AND s.expires_at>?`,
        tokenHash,
        Date.now(),
      )
      .toArray()[0];
    return row ? this.toUser(row) : null;
  }

  public async deleteSession(value: string | undefined): Promise<void> {
    if (!value) return;
    const tokenHash = await sha256Hex(value);
    this.ctx.storage.sql.exec(
      "DELETE FROM sessions WHERE token_hash=?",
      tokenHash,
    );
  }

  public async createAutomationGrant(
    userId: string,
    projectId: string,
  ): Promise<{ code: string; expiresAt: number } | null> {
    const role = this.role(projectId, userId);
    if (!role || role === "viewer") return null;
    const code = randomBase64UrlToken(32);
    const now = Date.now();
    const expiresAt = now + 10 * 60_000;
    const codeHash = await sha256Hex(code);
    this.ctx.storage.sql.exec(
      "INSERT INTO automation_grants(code_hash,user_id,project_id,expires_at,created_at) VALUES (?,?,?,?,?)",
      codeHash,
      userId,
      projectId,
      expiresAt,
      now,
    );
    return { code, expiresAt };
  }

  public async redeemAutomationGrant(
    code: string,
  ): Promise<{ token: string; expiresAt: number; projectId: string } | null> {
    const codeHash = await sha256Hex(code);
    const grant = this.ctx.storage.sql
      .exec<{ user_id: string; project_id: string }>(
        "DELETE FROM automation_grants WHERE code_hash=? AND expires_at>? RETURNING user_id,project_id",
        codeHash,
        Date.now(),
      )
      .toArray()[0];
    if (!grant) return null;
    const role = this.role(grant.project_id, grant.user_id);
    if (!role || role === "viewer") return null;
    const value = randomBase64UrlToken(32);
    const now = Date.now();
    const expiresAt = now + 60 * 60_000;
    const tokenHash = await sha256Hex(value);
    this.ctx.storage.sql.exec(
      "INSERT INTO automation_sessions(token_hash,user_id,project_id,expires_at,created_at) VALUES (?,?,?,?,?)",
      tokenHash,
      grant.user_id,
      grant.project_id,
      expiresAt,
      now,
    );
    return { token: value, expiresAt, projectId: grant.project_id };
  }

  public async automationSession(
    value: string | undefined,
  ): Promise<{ user: MapsUser; projectId: string } | null> {
    if (!value) return null;
    const tokenHash = await sha256Hex(value);
    const row = this.ctx.storage.sql
      .exec<SqlUser & { project_id: string }>(
        `SELECT u.id,u.auth_subject,u.username,u.display_name,u.is_admin,s.project_id
         FROM automation_sessions s JOIN users u ON u.id=s.user_id
         WHERE s.token_hash=? AND s.expires_at>?`,
        tokenHash,
        Date.now(),
      )
      .toArray()[0];
    if (!row) return null;
    const role = this.role(row.project_id, row.id);
    if (!role || role === "viewer") return null;
    return { user: this.toUser(row), projectId: row.project_id };
  }

  public async resolveAuth(
    sessionToken: string | undefined,
    automationToken: string | undefined,
  ): Promise<AuthContext | null> {
    const regular = await this.sessionUser(sessionToken);
    if (regular && sessionToken) {
      return {
        user: regular,
        automationProjectId: null,
        sessionToken,
      };
    }
    const grant = await this.automationSession(automationToken);
    if (grant && automationToken) {
      return {
        user: grant.user,
        automationProjectId: grant.projectId,
        sessionToken: automationToken,
      };
    }
    return null;
  }

  private toUser(row: SqlUser): MapsUser {
    return {
      id: row.id,
      authSubject: row.auth_subject,
      username: row.username,
      displayName: row.display_name,
      isAdmin: row.is_admin === 1,
    };
  }

  private availableHostedId(table: "projects" | "maps"): string {
    const query =
      table === "projects"
        ? "SELECT 1 FROM projects WHERE id=?"
        : "SELECT 1 FROM maps WHERE id=?";
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const id = createHostedId();
      if (!this.ctx.storage.sql.exec(query, id).toArray()[0]) return id;
    }
    throw new Error(`Could not allocate a unique ${table} ID`);
  }

  public createProject(
    userId: string,
    name: string,
    game: HostedGame,
  ): ProjectSummary {
    const now = Date.now();
    const id = this.ctx.storage.transactionSync(() => {
      const generated = this.availableHostedId("projects");
      this.ctx.storage.sql.exec(
        `INSERT INTO projects(id,name,game,created_by,archived_at,created_at,updated_at)
         VALUES(?,?,?,?,NULL,?,?)`,
        generated,
        name,
        game,
        userId,
        now,
        now,
      );
      this.ctx.storage.sql.exec(
        "INSERT INTO project_members(project_id,user_id,role) VALUES (?,?,'owner')",
        generated,
        userId,
      );
      return generated;
    });
    this.bumpUserProjects(userId);
    this.bumpProject(id);
    return {
      id,
      slug: hostedSlug(name, "project"),
      name,
      game,
      role: "owner",
      updatedAt: now,
    };
  }

  public listProjects(userId: string): readonly ProjectSummary[] {
    const rows = this.ctx.storage.sql
      .exec<{
        id: string;
        name: string;
        game: HostedGame;
        updated_at: number;
        role: ProjectRole;
      }>(
        `SELECT p.id, p.name, p.game, p.updated_at, m.role FROM projects p
         JOIN project_members m ON m.project_id=p.id
         WHERE m.user_id=? AND p.archived_at IS NULL ORDER BY p.updated_at DESC`,
        userId,
      )
      .toArray();
    return rows.map((row) => ({
      id: row.id,
      slug: hostedSlug(row.name, "project"),
      name: row.name,
      game: row.game,
      role: row.role,
      updatedAt: row.updated_at,
    }));
  }

  public role(projectId: string, userId: string): ProjectRole | null {
    const row = this.ctx.storage.sql
      .exec<{ role: ProjectRole }>(
        "SELECT role FROM project_members WHERE project_id=? AND user_id=?",
        projectId,
        userId,
      )
      .toArray()[0];
    return row?.role ?? null;
  }

  public listProjectAccess(
    projectId: string,
    ownerId: string,
  ): readonly ProjectAccessUser[] | null {
    if (this.role(projectId, ownerId) !== "owner") return null;
    const rows = this.ctx.storage.sql
      .exec<{
        id: string;
        username: string;
        display_name: string;
        role: ProjectRole | null;
      }>(
        `SELECT u.id,u.username,u.display_name,pm.role
         FROM users u
         LEFT JOIN project_members pm ON pm.user_id=u.id AND pm.project_id=?
         ORDER BY CASE WHEN pm.role='owner' THEN 0 WHEN pm.role IS NOT NULL THEN 1 ELSE 2 END,
           u.username COLLATE NOCASE`,
        projectId,
      )
      .toArray();
    return rows.map((row) => ({
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      role: row.role,
    }));
  }

  private async syncProjectMembershipChange(
    projectId: string,
    userId: string,
    role: Exclude<ProjectRole, "owner"> | null,
  ): Promise<void> {
    this.bumpUserProjects(userId);
    this.bumpProject(projectId);
    const maps = this.ctx.storage.sql
      .exec<{ id: string }>("SELECT id FROM maps WHERE project_id=?", projectId)
      .toArray();
    for (const map of maps) {
      this.bumpMap(map.id);
    }
    await Promise.all(
      maps.map((map) =>
        this.env.MAP_CELLS.getByName(map.id)
          .syncMemberRole(userId, role)
          .catch(() => undefined),
      ),
    );
  }

  public async setProjectMemberRole(
    projectId: string,
    ownerId: string,
    userId: string,
    role: Exclude<ProjectRole, "owner">,
  ): Promise<boolean> {
    if (this.role(projectId, ownerId) !== "owner") return false;
    const target = this.ctx.storage.sql
      .exec<{ id: string }>("SELECT id FROM users WHERE id=?", userId)
      .toArray()[0];
    if (!target || this.role(projectId, userId) === "owner") return false;
    this.ctx.storage.sql.exec(
      `INSERT INTO project_members(project_id,user_id,role) VALUES(?,?,?)
       ON CONFLICT(project_id,user_id) DO UPDATE SET role=excluded.role`,
      projectId,
      userId,
      role,
    );
    await this.syncProjectMembershipChange(projectId, userId, role);
    return true;
  }

  public async removeProjectMember(
    projectId: string,
    ownerId: string,
    userId: string,
  ): Promise<boolean> {
    if (this.role(projectId, ownerId) !== "owner") return false;
    const result = this.ctx.storage.sql.exec(
      "DELETE FROM project_members WHERE project_id=? AND user_id=? AND role!='owner'",
      projectId,
      userId,
    );
    if (result.rowsWritten === 1) {
      await this.syncProjectMembershipChange(projectId, userId, null);
      return true;
    }
    return false;
  }

  public project(
    projectId: string,
    userId: string,
  ): (ProjectSummary & { maps: HostedMapSummary[] }) | null {
    const role = this.role(projectId, userId);
    if (!role) return null;
    const row = this.ctx.storage.sql
      .exec<{ id: string; name: string; game: HostedGame; updated_at: number }>(
        "SELECT id,name,game,updated_at FROM projects WHERE id=? AND archived_at IS NULL",
        projectId,
      )
      .toArray()[0];
    if (!row) return null;
    const maps = this.ctx.storage.sql
      .exec<{
        id: string;
        name: string;
        format: "valve-220" | "quake";
        updated_at: number;
      }>(
        "SELECT id,name,format,updated_at FROM maps WHERE project_id=? ORDER BY name",
        projectId,
      )
      .toArray();
    return {
      id: row.id,
      slug: hostedSlug(row.name, "project"),
      name: row.name,
      game: row.game,
      role,
      updatedAt: row.updated_at,
      maps: maps.map((map) => ({
        id: map.id,
        slug: hostedSlug(map.name, "map"),
        name: map.name,
        format: map.format,
        updatedAt: map.updated_at,
      })),
    };
  }

  public listFolders(userId: string): readonly HostedFolder[] {
    const folders = this.ctx.storage.sql
      .exec<{
        id: string;
        name: string;
        parent_id: string | null;
        created_at: number;
      }>(
        "SELECT id, name, parent_id, created_at FROM folders WHERE user_id=? ORDER BY name COLLATE NOCASE",
        userId,
      )
      .toArray();
    const links = this.ctx.storage.sql
      .exec<{ folder_id: string; project_id: string }>(
        `SELECT fp.folder_id, fp.project_id
         FROM folder_projects fp JOIN folders f ON f.id=fp.folder_id
         WHERE f.user_id=?`,
        userId,
      )
      .toArray();
    const byFolder = new Map<string, string[]>();
    for (const link of links) {
      const list = byFolder.get(link.folder_id) ?? [];
      list.push(link.project_id);
      byFolder.set(link.folder_id, list);
    }
    return folders.map((folder) => ({
      id: folder.id,
      name: folder.name,
      parentId: folder.parent_id,
      createdAt: folder.created_at,
      projectIds: byFolder.get(folder.id) ?? [],
    }));
  }

  public createFolder(
    userId: string,
    name: string,
    parentId: string | null = null,
  ): HostedFolder {
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 120) {
      throw new ServiceHttpError(400, "Folder name is invalid");
    }
    const id = crypto.randomUUID();
    const createdAt = Date.now();
    this.ctx.storage.transactionSync(() => {
      if (parentId) {
        const parent = this.ctx.storage.sql
          .exec<{ id: string }>(
            "SELECT id FROM folders WHERE id=? AND user_id=?",
            parentId,
            userId,
          )
          .toArray()[0];
        if (!parent) throw new ServiceHttpError(404, "Parent folder not found");
      }
      const duplicate = parentId
        ? this.ctx.storage.sql
            .exec<{ id: string }>(
              "SELECT id FROM folders WHERE user_id=? AND parent_id=? AND name=?",
              userId,
              parentId,
              trimmed,
            )
            .toArray()[0]
        : this.ctx.storage.sql
            .exec<{ id: string }>(
              "SELECT id FROM folders WHERE user_id=? AND parent_id IS NULL AND name=?",
              userId,
              trimmed,
            )
            .toArray()[0];
      if (duplicate) {
        throw new ServiceHttpError(
          409,
          "A folder with this name already exists",
        );
      }
      try {
        this.ctx.storage.sql.exec(
          "INSERT INTO folders(id, user_id, parent_id, name, created_at) VALUES (?,?,?,?,?)",
          id,
          userId,
          parentId,
          trimmed,
          createdAt,
        );
      } catch {
        throw new ServiceHttpError(
          409,
          "A folder with this name already exists",
        );
      }
    });
    return {
      id,
      name: trimmed,
      parentId,
      createdAt,
      projectIds: [],
    };
  }

  public renameFolder(
    userId: string,
    folderId: string,
    name: string,
  ): HostedFolder {
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 120) {
      throw new ServiceHttpError(400, "Folder name is invalid");
    }
    this.ctx.storage.transactionSync(() => {
      const existing = this.ctx.storage.sql
        .exec<{ id: string; parent_id: string | null }>(
          "SELECT id, parent_id FROM folders WHERE id=? AND user_id=?",
          folderId,
          userId,
        )
        .toArray()[0];
      if (!existing) {
        throw new ServiceHttpError(404, "Folder not found");
      }
      const duplicate = existing.parent_id
        ? this.ctx.storage.sql
            .exec<{ id: string }>(
              "SELECT id FROM folders WHERE user_id=? AND parent_id=? AND name=? AND id!=?",
              userId,
              existing.parent_id,
              trimmed,
              folderId,
            )
            .toArray()[0]
        : this.ctx.storage.sql
            .exec<{ id: string }>(
              "SELECT id FROM folders WHERE user_id=? AND parent_id IS NULL AND name=? AND id!=?",
              userId,
              trimmed,
              folderId,
            )
            .toArray()[0];
      if (duplicate) {
        throw new ServiceHttpError(
          409,
          "A folder with this name already exists",
        );
      }
      try {
        this.ctx.storage.sql.exec(
          "UPDATE folders SET name=? WHERE id=? AND user_id=?",
          trimmed,
          folderId,
          userId,
        );
      } catch {
        throw new ServiceHttpError(
          409,
          "A folder with this name already exists",
        );
      }
    });
    const found = this.listFolders(userId).find((f) => f.id === folderId);
    if (!found) throw new ServiceHttpError(404, "Folder not found");
    return found;
  }

  public deleteFolder(userId: string, folderId: string): boolean {
    const result = this.ctx.storage.sql.exec(
      "DELETE FROM folders WHERE id=? AND user_id=?",
      folderId,
      userId,
    );
    return result.rowsWritten > 0;
  }

  public setProjectFolder(
    userId: string,
    projectId: string,
    folderId: string | null,
  ): void {
    if (!this.role(projectId, userId)) {
      throw new ServiceHttpError(404, "Project not found");
    }
    if (folderId !== null) {
      const folder = this.ctx.storage.sql
        .exec<{ id: string }>(
          "SELECT id FROM folders WHERE id=? AND user_id=?",
          folderId,
          userId,
        )
        .toArray()[0];
      if (!folder) throw new ServiceHttpError(404, "Folder not found");
    }
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(
        `DELETE FROM folder_projects WHERE project_id=? AND folder_id IN (
          SELECT id FROM folders WHERE user_id=?
        )`,
        projectId,
        userId,
      );
      if (folderId !== null) {
        this.ctx.storage.sql.exec(
          "INSERT INTO folder_projects(folder_id, project_id) VALUES (?,?)",
          folderId,
          projectId,
        );
      }
    });
    this.bumpUserProjects(userId);
  }

  public createMapId(): string {
    return this.availableHostedId("maps");
  }

  public hasMapNamed(projectId: string, name: string): boolean {
    return Boolean(
      this.ctx.storage.sql
        .exec(
          "SELECT 1 FROM maps WHERE project_id=? AND name=?",
          projectId,
          name,
        )
        .toArray()[0],
    );
  }

  public createMap(input: {
    id: string;
    projectId: string;
    userId: string;
    name: string;
    format: "valve-220" | "quake";
  }): HostedMapSummary {
    const created = this.tryCreateMap(input);
    if (!created) {
      throw new ServiceHttpError(409, "A map with this name already exists");
    }
    this.bumpProject(input.projectId);
    return created;
  }

  public tryCreateMap(input: {
    id: string;
    projectId: string;
    userId: string;
    name: string;
    format: "valve-220" | "quake";
  }): HostedMapSummary | null {
    if (!isHostedId(input.id)) {
      throw new Error("Map ID does not satisfy the hosted ID contract");
    }
    const now = Date.now();
    const inserted = this.ctx.storage.transactionSync(() => {
      if (this.hasMapNamed(input.projectId, input.name)) {
        return false;
      }
      this.ctx.storage.sql.exec(
        `INSERT INTO maps(id,project_id,name,format,created_by,created_at,updated_at)
         VALUES(?,?,?,?,?,?,?)`,
        input.id,
        input.projectId,
        input.name,
        input.format,
        input.userId,
        now,
        now,
      );
      this.ctx.storage.sql.exec(
        "UPDATE projects SET updated_at=? WHERE id=?",
        now,
        input.projectId,
      );
      return true;
    });
    if (!inserted) return null;
    return {
      id: input.id,
      slug: hostedSlug(input.name, "map"),
      name: input.name,
      format: input.format,
      updatedAt: now,
    };
  }

  public rollbackMap(mapId: string): void {
    this.ctx.storage.sql.exec("DELETE FROM maps WHERE id=?", mapId);
  }

  public map(
    mapId: string,
    userId: string,
  ): {
    readonly id: string;
    readonly slug: string;
    readonly projectId: string;
    readonly projectSlug: string;
    readonly projectName: string;
    readonly game: HostedGame;
    readonly name: string;
    readonly format: "valve-220" | "quake";
    readonly role: ProjectRole;
  } | null {
    const row = this.ctx.storage.sql
      .exec<{
        id: string;
        project_id: string;
        name: string;
        format: "valve-220" | "quake";
        project_name: string;
        game: HostedGame;
        role: ProjectRole;
      }>(
        `SELECT m.id,m.project_id,m.name,m.format,
           p.name AS project_name,p.game,pm.role
         FROM maps m JOIN projects p ON p.id=m.project_id
         JOIN project_members pm ON pm.project_id=p.id
         WHERE m.id=? AND pm.user_id=? AND p.archived_at IS NULL`,
        mapId,
        userId,
      )
      .toArray()[0];
    return row
      ? {
          id: row.id,
          slug: hostedSlug(row.name, "map"),
          projectId: row.project_id,
          projectSlug: hostedSlug(row.project_name, "project"),
          projectName: row.project_name,
          game: row.game,
          name: row.name,
          format: row.format,
          role: row.role,
        }
      : null;
  }

  public mapFormat(mapId: string): "valve-220" | "quake" | null {
    const row = this.ctx.storage.sql
      .exec<{ format: "valve-220" | "quake" }>(
        `SELECT m.format
         FROM maps m JOIN projects p ON p.id=m.project_id
         WHERE m.id=? AND p.archived_at IS NULL`,
        mapId,
      )
      .toArray()[0];
    return row?.format ?? null;
  }

  public listResourceMounts(
    projectId: string,
    userId: string,
  ): readonly HostedResourceMount[] | null {
    if (!this.role(projectId, userId)) return null;
    return this.listResourceMountsForProject(projectId);
  }

  public listResourceMountsForProject(
    projectId: string,
  ): readonly HostedResourceMount[] {
    const rows = this.ctx.storage.sql
      .exec<SqlResourceMount>(
        `SELECT id,ordinal,provider,provider_asset_id,expected_sha256,kind,display_name,metadata_json,created_at
         FROM resource_mounts WHERE project_id=? ORDER BY ordinal`,
        projectId,
      )
      .toArray();
    return rows.map((row) => ({
      id: row.id,
      ordinal: row.ordinal,
      provider: row.provider,
      providerAssetId: row.provider_asset_id,
      expectedSha256: row.expected_sha256,
      kind: row.kind,
      displayName: row.display_name,
      size: Number(
        ResourceMetadataSchema.parse(JSON.parse(row.metadata_json)).size ?? 0,
      ),
      createdAt: row.created_at,
    }));
  }

  public projectAssetBytes(projectId: string): number {
    const mounts = this.listResourceMountsForProject(projectId);
    const unique = new Map(
      mounts.map((mount) => [mount.expectedSha256, mount.size]),
    );
    return [...unique.values()].reduce((sum, size) => sum + size, 0);
  }

  public createResourceMount(input: {
    projectId: string;
    userId: string;
    provider: "artbin" | "upload" | "maps";
    providerAssetId: string;
    expectedSha256: string;
    kind: string;
    displayName: string;
    size: number;
    metadata: unknown;
  }): HostedResourceMount | null {
    const role = this.role(input.projectId, input.userId);
    if (role !== "owner") return null;
    if (
      !Number.isSafeInteger(input.size) ||
      input.size < 0 ||
      input.size > MAX_RESOURCE_FILE_BYTES
    ) {
      throw new ServiceHttpError(
        413,
        "Project assets must be at most 512 MiB per file",
      );
    }
    const mount = this.ctx.storage.transactionSync(() => {
      const existing = this.ctx.storage.sql
        .exec(
          "SELECT 1 FROM resource_mounts WHERE project_id=? AND expected_sha256=? LIMIT 1",
          input.projectId,
          input.expectedSha256,
        )
        .toArray()[0];
      if (
        !existing &&
        this.projectAssetBytes(input.projectId) + input.size >
          MAX_PROJECT_ASSET_BYTES
      ) {
        throw new ServiceHttpError(
          413,
          "Project assets exceed the 1 GiB quota",
        );
      }
      const id = crypto.randomUUID();
      const ordinal = (
        this.ctx.storage.sql
          .exec<{ value: number }>(
            "SELECT COALESCE(MAX(ordinal),-1)+1 AS value FROM resource_mounts WHERE project_id=?",
            input.projectId,
          )
          .toArray()[0] ?? { value: 0 }
      ).value;
      const parsedMetadata = ResourceMetadataSchema.parse(input.metadata);
      const createdAt = Date.now();
      this.ctx.storage.sql.exec(
        `INSERT INTO resource_mounts(
           id,project_id,ordinal,provider,provider_asset_id,expected_sha256,kind,display_name,
           metadata_json,created_by,created_at
         ) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
        id,
        input.projectId,
        ordinal,
        input.provider,
        input.providerAssetId,
        input.expectedSha256,
        input.kind,
        input.displayName,
        JSON.stringify({
          ...parsedMetadata,
          mimeType: safeDownloadMediaType(
            typeof parsedMetadata.mimeType === "string"
              ? parsedMetadata.mimeType
              : undefined,
          ),
          size: input.size,
        }),
        input.userId,
        createdAt,
      );
      return {
        id,
        ordinal,
        provider: input.provider,
        providerAssetId: input.providerAssetId,
        expectedSha256: input.expectedSha256,
        kind: input.kind,
        displayName: input.displayName,
        size: input.size,
        createdAt,
      };
    });
    this.bumpProject(input.projectId);
    return mount;
  }

  public resourceMount(
    projectId: string,
    mountId: string,
    userId: string,
  ): {
    expectedSha256: string;
    kind: string;
    displayName: string;
    mimeType: string;
  } | null {
    if (!this.role(projectId, userId)) return null;
    return this.resourceMountForProject(projectId, mountId);
  }

  public deleteResourceMount(
    projectId: string,
    mountId: string,
    userId: string,
  ): boolean {
    if (this.role(projectId, userId) !== "owner") return false;
    const result = this.ctx.storage.sql.exec(
      "DELETE FROM resource_mounts WHERE project_id=? AND id=?",
      projectId,
      mountId,
    );
    if (result.rowsWritten > 0) {
      this.bumpProject(projectId);
      return true;
    }
    return false;
  }

  public resourceMountForProject(
    projectId: string,
    mountId: string,
  ): {
    expectedSha256: string;
    kind: string;
    displayName: string;
    mimeType: string;
  } | null {
    const row = this.ctx.storage.sql
      .exec<{
        expected_sha256: string;
        kind: string;
        display_name: string;
        metadata_json: string;
      }>(
        "SELECT expected_sha256,kind,display_name,metadata_json FROM resource_mounts WHERE project_id=? AND id=?",
        projectId,
        mountId,
      )
      .toArray()[0];
    if (!row) return null;
    const metadata = ResourceMetadataSchema.parse(
      JSON.parse(row.metadata_json),
    );
    return {
      expectedSha256: row.expected_sha256,
      kind: row.kind,
      displayName: row.display_name,
      mimeType: safeDownloadMediaType(
        typeof metadata.mimeType === "string" ? metadata.mimeType : undefined,
      ),
    };
  }

  public createBuild(input: {
    mapId: string;
    userId: string;
    mapVersion: number;
    profileId: string;
    quality: "preview" | "final";
  }): HostedBuildRecord {
    const id = crypto.randomUUID();
    const createdAt = Date.now();
    this.ctx.storage.sql.exec(
      `INSERT INTO builds(id,map_id,requested_by,map_version,profile_id,quality,status,created_at,updated_at)
       VALUES(?,?,?,?,?,?,'queued',?,?)`,
      id,
      input.mapId,
      input.userId,
      input.mapVersion,
      input.profileId,
      input.quality,
      createdAt,
      createdAt,
    );
    this.bumpMap(input.mapId);
    return {
      id,
      mapVersion: input.mapVersion,
      profileId: input.profileId,
      quality: input.quality,
      status: "queued",
      sourceSha256: null,
      result: null,
      createdAt,
      updatedAt: createdAt,
    };
  }

  public buildAdmission(
    userId: string,
    now = Date.now(),
  ): "allowed" | "user-active" | "user-hourly" | "global-capacity" {
    const userActive = this.ctx.storage.sql
      .exec<{ count: number }>(
        "SELECT COUNT(*) AS count FROM builds WHERE requested_by=? AND status IN ('queued','running')",
        userId,
      )
      .toArray()[0]!;
    if (userActive.count >= 1) return "user-active";
    const recent = this.ctx.storage.sql
      .exec<{ count: number }>(
        "SELECT COUNT(*) AS count FROM builds WHERE requested_by=? AND created_at>=?",
        userId,
        now - 60 * 60_000,
      )
      .toArray()[0]!;
    if (recent.count >= 6) return "user-hourly";
    const globalActive = this.ctx.storage.sql
      .exec<{ count: number }>(
        "SELECT COUNT(*) AS count FROM builds WHERE status IN ('queued','running')",
      )
      .toArray()[0]!;
    return globalActive.count >= 4 ? "global-capacity" : "allowed";
  }

  public updateBuild(
    id: string,
    mapId: string,
    status: "running" | "succeeded" | "failed",
    result: unknown = null,
    sourceSha256: string | null = null,
  ): void {
    this.ctx.storage.sql.exec(
      "UPDATE builds SET status=?,result_json=?,source_sha256=?,updated_at=? WHERE id=?",
      status,
      result === null ? null : JSON.stringify(result),
      sourceSha256,
      Date.now(),
      id,
    );
    this.bumpMap(mapId);
  }

  public build(
    mapId: string,
    buildId: string,
    userId: string,
  ): HostedBuildRecord | null {
    if (!this.map(mapId, userId)) return null;
    const row = this.ctx.storage.sql
      .exec<SqlBuild>(
        `SELECT id,map_version,profile_id,quality,status,source_sha256,result_json,created_at,updated_at
         FROM builds WHERE map_id=? AND id=?`,
        mapId,
        buildId,
      )
      .toArray()[0];
    return row ? hostedBuild(row) : null;
  }

  public listBuilds(
    mapId: string,
    userId: string,
  ): readonly HostedBuildRecord[] | null {
    const map = this.map(mapId, userId);
    if (!map) return null;
    const rows = this.ctx.storage.sql
      .exec<SqlBuild>(
        `SELECT id,map_version,profile_id,quality,status,source_sha256,result_json,created_at,updated_at
         FROM builds WHERE map_id=? ORDER BY created_at DESC LIMIT 20`,
        mapId,
      )
      .toArray();
    return rows.map(hostedBuild);
  }

  public async enqueueBuild(input: {
    readonly mapId: string;
    readonly userId: string;
    readonly quality: "preview" | "final";
    readonly expectedMapVersion?: number;
  }): Promise<HostedBuildRecord> {
    const map = this.map(input.mapId, input.userId);
    if (!map || !canEditProject(map.role)) {
      throw new ServiceHttpError(403, "Editor access required");
    }
    const endpoints = resolveCompilerEndpoints(this.env);
    if (!endpoints[map.game]) {
      throw new ServiceHttpError(
        503,
        `No ${map.game} build worker is configured`,
      );
    }
    const snapshot = await this.env.MAP_CELLS.getByName(map.id).snapshot(
      map.id,
    );
    if (
      input.expectedMapVersion !== undefined &&
      input.expectedMapVersion !== snapshot.mapVersion
    ) {
      throw new ServiceHttpError(
        409,
        "The hosted map has not saved this revision yet; wait a moment and try again",
      );
    }
    if (
      new TextEncoder().encode(snapshot.source).byteLength >
      MAX_HOSTED_MAP_BYTES
    ) {
      throw new ServiceHttpError(
        413,
        "Hosted builds are limited to 2 MiB map sources",
      );
    }
    const admission = this.buildAdmission(input.userId);
    if (admission !== "allowed") throw admissionError(admission);

    const blobs = new R2BlobStore(this.env.BLOBS);
    let resources;
    try {
      const mounts = this.listResourceMounts(map.projectId, input.userId) ?? [];
      const profile = hostedBuildProfile(map.game);
      resources =
        profile.resourceLayout === "game-tree"
          ? await prepareGameTreeBuildResources(
              snapshot.source,
              mounts,
              blobs,
              profile,
            )
          : await prepareWadBuildResources(
              snapshot.source,
              profile.wadGame,
              mounts,
              blobs,
            );
    } catch (error) {
      throw new ServiceHttpError(
        422,
        error instanceof Error ? error.message : String(error),
      );
    }

    const afterResources = this.buildAdmission(input.userId);
    if (afterResources !== "allowed") throw admissionError(afterResources);

    const build = this.createBuild({
      mapId: map.id,
      userId: input.userId,
      mapVersion: snapshot.mapVersion,
      profileId: "default",
      quality: input.quality,
    });
    if (this.pendingBuilds.length >= this.maxPendingBuilds) {
      this.updateBuild(build.id, map.id, "failed", {
        error: "Build queue is full",
      });
      throw new ServiceHttpError(429, "The build queue is full");
    }
    this.pendingBuilds.push({
      id: build.id,
      mapId: map.id,
      game: map.game,
      mapName: map.name,
      source: resources.mapText,
      mapVersion: snapshot.mapVersion,
      sourceSha256: snapshot.sourceSha256,
      profileId: "default",
      quality: input.quality,
      assets: resources.assets,
    });
    this.ctx.waitUntil(this.drainBuildQueue());
    return build;
  }

  private async drainBuildQueue(): Promise<void> {
    while (
      this.activeBuilds < this.buildConcurrency &&
      this.pendingBuilds.length > 0
    ) {
      const item = this.pendingBuilds.shift()!;
      this.activeBuilds += 1;
      try {
        await this.runBuild(item);
      } finally {
        this.activeBuilds -= 1;
      }
    }
  }

  private async runBuild(input: QueuedBuild): Promise<void> {
    this.updateBuild(input.id, input.mapId, "running");
    const blobs = new R2BlobStore(this.env.BLOBS);
    try {
      const endpoint = resolveCompilerEndpoints(this.env)[input.game];
      if (!endpoint) {
        throw new Error(`No ${input.game} build worker is configured`);
      }
      const profile = hostedBuildProfile(input.game);
      const response = await fetch(new URL("/compile", endpoint), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mapName: hostedSlug(input.mapName, "map"),
          mapText: input.source,
          quality: input.quality,
          profileId: input.profileId,
          expectedDocumentRevision: input.mapVersion,
          assets: input.assets.map((asset) => ({
            name: asset.name,
            mediaType: asset.mediaType,
            base64: bytesToBase64(asset.bytes),
          })),
        } satisfies RemoteCompileRequest),
        signal: AbortSignal.timeout(profile.buildTimeoutMilliseconds),
      });
      const payload: unknown = await response.json().catch(() => null);
      const result = RemoteCompileResultSchema.safeParse(payload);
      if (!response.ok || !result.success) {
        const error = HostedErrorResponseSchema.safeParse(payload);
        const detail = error.success ? error.data.error : null;
        throw new Error(
          typeof detail === "string"
            ? detail
            : `Build worker failed (${response.status})`,
        );
      }
      if (result.data.sourceDocumentRevision !== input.mapVersion) {
        throw new Error("Build worker returned a different map revision");
      }
      if (result.data.status === "succeeded") {
        const bsp = result.data.artifacts.find(
          (artifact) => artifact.kind === "bsp",
        );
        const version = bsp
          ? compiledBspVersion(base64ToBytes(bsp.base64).buffer)
          : null;
        if (version === null || !profile.bspVersions.includes(version)) {
          throw new Error(
            `Build worker returned the wrong BSP format for ${input.game}. Check its game profile configuration.`,
          );
        }
      }
      const artifacts = [];
      for (const artifact of result.data.artifacts) {
        const blob = await blobs.put(base64ToBytes(artifact.base64));
        artifacts.push({
          name: artifact.name,
          kind: artifact.kind,
          mediaType: safeDownloadMediaType(artifact.mediaType),
          sha256: blob.sha256,
          size: blob.size,
        });
      }
      const packageExtension =
        profile.resourceLayout === "game-tree"
          ? profile.packageExtension
          : undefined;
      if (packageExtension && result.data.status === "succeeded") {
        const bsp = result.data.artifacts.find(
          (artifact) => artifact.kind === "bsp",
        );
        if (!bsp) throw new Error("Compiler returned no BSP");
        const packageBspName = safePackageBspName(bsp.name);
        const packageBytes = createWorldPackage(
          packageBspName,
          base64ToBytes(bsp.base64),
          input.assets,
        );
        const stored = await blobs.put(packageBytes);
        artifacts.push({
          name: packageBspName.replace(/\.bsp$/i, `.${packageExtension}`),
          kind: "package" as const,
          mediaType: "application/zip",
          sha256: stored.sha256,
          size: stored.size,
        });
      }
      this.updateBuild(
        input.id,
        input.mapId,
        result.data.status,
        {
          diagnostics: result.data.diagnostics,
          logs: result.data.logs,
          elapsedMilliseconds: result.data.elapsedMilliseconds,
          artifacts,
        },
        input.sourceSha256,
      );
    } catch (error) {
      this.updateBuild(
        input.id,
        input.mapId,
        "failed",
        { error: error instanceof Error ? error.message : String(error) },
        input.sourceSha256,
      );
    }
  }

  public override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return Response.json(
        { error: "WebSocket upgrade required" },
        { status: 426 },
      );
    }
    const sessionKind = request.headers.get("x-worldview-session-kind");
    const token = request.headers.get("x-worldview-token") ?? undefined;
    const auth = await this.resolveAuth(
      sessionKind === "session" ? token : undefined,
      sessionKind === "automation" ? token : undefined,
    );
    if (!auth) {
      return Response.json(
        { error: "Authentication required" },
        { status: 401 },
      );
    }

    const pair = new WebSocketPair();
    const ws = pair[1];
    ws.accept();

    let closed = false;
    const cleanups = new Set<() => void>();

    const closeAll = () => {
      if (closed) return;
      closed = true;
      for (const cleanup of cleanups) cleanup();
      cleanups.clear();
      try {
        ws.close(4001, "Live session ended");
      } catch {
        // Ignore already-closed WebSocket.
      }
    };

    const verifyAuth = async () => {
      if (closed) throw new Error("Live session closed");
      const current = await this.resolveAuth(
        sessionKind === "session" ? token : undefined,
        sessionKind === "automation" ? token : undefined,
      );
      if (!current || current.user.id !== auth.user.id) {
        closeAll();
        throw new Error("Authentication required");
      }
      return current;
    };

    const startChannel = <T>(
      revision: () => number,
      readItems: (current: AuthContext) => Promise<T[] | null>,
    ) => {
      let subscription: ReturnType<typeof channel<T>> | undefined;
      let watchId: string | undefined;
      let sampled = -1;
      let nextCheck = Date.now() + 2000;
      let stopped = false;
      let revoked = false;

      const stopPort = () => {
        if (stopped) return;
        stopped = true;
        clearInterval(timer);
        cleanups.delete(stopPort);
        subscription?.stop();
        if (revoked && cleanups.size === 0) closeAll();
      };
      cleanups.add(stopPort);

      const timer = setInterval(() => {
        if (closed || stopped) return;
        const now = Date.now();
        if (!subscription) {
          if (now >= nextCheck) stopPort();
          return;
        }
        if (subscription.due && now >= subscription.due) {
          closeAll();
          return;
        }
        const currentRev = revision();
        if (sampled !== currentRev || now >= nextCheck) {
          sampled = currentRev;
          nextCheck = now + 2000;
          this.ctx.waitUntil(subscription.wake());
        }
      }, 150);

      class LivePort extends RpcTarget {
        public start(
          key: string,
          after: number | null,
          sink: RpcStub<Sink<T>>,
        ) {
          if (
            closed ||
            stopped ||
            watchId ||
            typeof key !== "string" ||
            key.length === 0 ||
            key.length > 128 ||
            (after !== null && (!Number.isSafeInteger(after) || after < 0))
          ) {
            throw new Error("Invalid live-state subscription");
          }
          watchId = key;
          subscription = channel<T>(
            after,
            sink,
            async (cursor): Promise<{ frame: Frame<T> }> => {
              if (revoked) {
                stopPort();
                throw new Error("Resource access denied");
              }
              const current = await verifyAuth();
              const at = revision();
              if (cursor !== null && cursor > at) {
                return { frame: { kind: "reset" } };
              }
              if (cursor === at) {
                return { frame: { kind: "same", at } };
              }
              const items = await readItems(current);
              if (!items) {
                revoked = true;
                if (cursor !== null) {
                  return { frame: { kind: "reset" } };
                }
                stopPort();
                throw new Error("Resource access denied");
              }
              return { frame: { kind: "snapshot", at, items } };
            },
            () => {},
            stopPort,
            () => {},
          );
          sampled = revision();
          nextCheck = Date.now() + 2000;
          return subscription.wake();
        }

        public stop(key: string) {
          if (key === watchId) stopPort();
        }
      }

      return new LivePort();
    };

    class WorldviewLiveTarget extends RpcTarget {
      public constructor(private readonly service: MapsServiceCell) {
        super();
      }

      public projects() {
        return startChannel<ProjectSummary>(
          () => this.service.userProjectsRevision.get(auth!.user.id) ?? 0,
          async (current) => {
            if (current.automationProjectId) return null;
            return [...this.service.listProjects(current.user.id)];
          },
        );
      }

      public project(projectId: string) {
        return startChannel<HostedProjectLiveState>(
          () => this.service.projectRevision.get(projectId) ?? 0,
          async (current) => {
            if (
              current.automationProjectId &&
              current.automationProjectId !== projectId
            ) {
              return null;
            }
            const project = this.service.project(projectId, current.user.id);
            if (!project) return null;
            const resources = [
              ...this.service.listResourceMountsForProject(projectId),
            ];
            const members =
              !current.automationProjectId && project.role === "owner"
                ? [
                    ...(this.service.listProjectAccess(
                      projectId,
                      current.user.id,
                    ) ?? []),
                  ]
                : null;
            return [{ project, resources, members }];
          },
        );
      }

      public mapState(mapId: string) {
        return startChannel<HostedMapLiveState>(
          () => this.service.mapRevision.get(mapId) ?? 0,
          async (current) => {
            const map = this.service.map(mapId, current.user.id);
            if (!map) return null;
            if (
              current.automationProjectId &&
              current.automationProjectId !== map.projectId
            ) {
              return null;
            }
            const cell = this.service.env.MAP_CELLS.getByName(mapId);
            const [snapshot, checkpoints] = await Promise.all([
              cell.snapshot(mapId),
              cell.listCheckpoints(),
            ]);
            const builds =
              this.service.listBuilds(mapId, current.user.id) ?? [];
            const endpoints = resolveCompilerEndpoints(this.service.env);
            const capability = endpoints[map.game]
              ? {
                  profileId: "default",
                  durationHint: hostedBuildProfile(map.game).durationHint,
                }
              : null;
            return [
              {
                mapId,
                mapVersion: snapshot.mapVersion,
                sourceSha256: snapshot.sourceSha256,
                checkpoints: [...checkpoints],
                builds: [...builds],
                capability,
              },
            ];
          },
        );
      }
    }

    const session = newWebSocketRpcSession(ws, new WorldviewLiveTarget(this), {
      limits: { maxMessageSize: 16_384, maxDepth: 16 },
    });
    ws.addEventListener("close", () => {
      closeAll();
      session[Symbol.dispose]();
    });
    ws.addEventListener("error", closeAll);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }
}
