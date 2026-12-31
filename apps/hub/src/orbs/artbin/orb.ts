import { DurableObject } from "cloudflare:workers";
import type {
  DurableSqlStorage,
  OrbInvokePrincipal,
  OrbManifest,
} from "@harrhy/orbit";
import { getOperatorDid, type HubEnv } from "../../env.ts";
import { runHubOrbOperationLog } from "../../logging.ts";
import {
  createArtbinStore,
  type ArtbinFileDetail,
  type ArtbinFileFacetsInput,
  type ArtbinFileFacetsResult,
  type ArtbinFileListResult,
  type ArtbinFileRow,
  type ArtbinFileWithTags,
  type ArtbinFolderDetail,
  type ArtbinFolderWithCounts,
  type ArtbinStats,
  type ArtbinStore,
  type ArtbinTagRow,
  type ArtbinTagWithCount,
  type CreateArtbinFolderInput,
  type CreateArtbinTagInput,
  type DeleteArtbinFileInput,
  type DeleteArtbinFileResult,
  type DeleteArtbinFolderInput,
  type DeleteArtbinFolderResult,
  type GetArtbinFileInput,
  type GetArtbinFolderInput,
  type ListArtbinFilesInput,
  type ListArtbinFoldersInput,
  type ListArtbinFolderTreeFilesInput,
  type LuckyArtbinInput,
  type MoveArtbinFolderInput,
  type MoveArtbinFolderResult,
  type RegisterArtbinFileInput,
  type TagArtbinFileInput,
  type TagArtbinFileResult,
  type UntagArtbinFileInput,
  type UntagArtbinFileResult,
  type UpdateArtbinFileInput,
  type UpdateArtbinFolderInput,
} from "./store.ts";

export class ArtbinOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<ArtbinStore>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    const sql = ctx.storage.sql as unknown as DurableSqlStorage;
    this.storePromise = createArtbinStore(sql, {
      operatorDid: getOperatorDid(env),
      waitUntil: (p) => ctx.waitUntil(p),
    });
  }

  private runLogged<T>(
    operation: string,
    actorDid: string | null,
    fn: (store: ArtbinStore) => Promise<T> | T,
  ): Promise<T> {
    return runHubOrbOperationLog(
      this.env,
      (p) => this.ctx.waitUntil(p),
      {
        orb: "do:ArtbinOrbObject",
        op: operation,
        "orb.transport": "do_rpc",
        "site.id": "artbin",
        ...(actorDid ? { "actor.did": actorDid } : {}),
      },
      async () => {
        const store = await this.storePromise;
        return fn(store);
      },
    );
  }

  isOperator(actorDid: string | null | undefined): Promise<boolean> {
    return this.runLogged("isOperator", actorDid ?? null, (s) =>
      s.isOperator(actorDid),
    );
  }

  listFolders(
    input?: ListArtbinFoldersInput,
  ): Promise<ArtbinFolderWithCounts[]> {
    return this.runLogged("listFolders", null, (s) => s.listFolders(input));
  }

  getFolder(input: GetArtbinFolderInput): Promise<ArtbinFolderDetail | null> {
    return this.runLogged("getFolder", null, (s) => s.getFolder(input));
  }

  getFolderPreviewPath(slug: string): Promise<string | null> {
    return this.runLogged("getFolderPreviewPath", null, (s) =>
      s.getFolderPreviewPath(slug),
    );
  }

  getFileMediaMeta(id: string): Promise<ArtbinFileRow | null> {
    return this.runLogged("getFileMediaMeta", null, (s) =>
      s.getFileMediaMeta(id),
    );
  }

  listFiles(input?: ListArtbinFilesInput): Promise<ArtbinFileListResult> {
    return this.runLogged("listFiles", null, (s) => s.listFiles(input));
  }

  fileFacets(input?: ArtbinFileFacetsInput): Promise<ArtbinFileFacetsResult> {
    return this.runLogged("fileFacets", null, (s) => s.fileFacets(input));
  }

  listFolderTreeFiles(
    input: ListArtbinFolderTreeFilesInput,
  ): Promise<ArtbinFileRow[]> {
    return this.runLogged("listFolderTreeFiles", null, (s) =>
      s.listFolderTreeFiles(input),
    );
  }

  getFile(input: GetArtbinFileInput): Promise<ArtbinFileDetail | null> {
    return this.runLogged("getFile", null, (s) => s.getFile(input));
  }

  listTags(): Promise<ArtbinTagWithCount[]> {
    return this.runLogged("listTags", null, (s) => s.listTags());
  }

  stats(): Promise<ArtbinStats> {
    return this.runLogged("stats", null, (s) => s.stats());
  }

  lucky(input?: LuckyArtbinInput): Promise<ArtbinFileWithTags | null> {
    return this.runLogged("lucky", null, (s) => s.lucky(input));
  }

  createFolder(
    input: CreateArtbinFolderInput,
    actorDid?: string | null,
  ): Promise<ArtbinFolderWithCounts> {
    return this.runLogged("createFolder", actorDid ?? null, (s) =>
      s.createFolder(input, actorDid),
    );
  }

  updateFolder(
    input: UpdateArtbinFolderInput,
    actorDid?: string | null,
  ): Promise<ArtbinFolderWithCounts> {
    return this.runLogged("updateFolder", actorDid ?? null, (s) =>
      s.updateFolder(input, actorDid),
    );
  }

  moveFolder(
    input: MoveArtbinFolderInput,
    actorDid?: string | null,
  ): Promise<MoveArtbinFolderResult> {
    return this.runLogged("moveFolder", actorDid ?? null, (s) =>
      s.moveFolder(input, actorDid),
    );
  }

  deleteFolder(
    input: DeleteArtbinFolderInput,
    actorDid?: string | null,
  ): Promise<DeleteArtbinFolderResult> {
    return this.runLogged("deleteFolder", actorDid ?? null, (s) =>
      s.deleteFolder(input, actorDid),
    );
  }

  registerFile(
    input: RegisterArtbinFileInput,
    actorDid?: string | null,
  ): Promise<ArtbinFileWithTags> {
    return this.runLogged("registerFile", actorDid ?? null, (s) =>
      s.registerFile(input, actorDid),
    );
  }

  updateFile(
    input: UpdateArtbinFileInput,
    actorDid?: string | null,
  ): Promise<ArtbinFileWithTags> {
    return this.runLogged("updateFile", actorDid ?? null, (s) =>
      s.updateFile(input, actorDid),
    );
  }

  deleteFile(
    input: DeleteArtbinFileInput,
    actorDid?: string | null,
  ): Promise<DeleteArtbinFileResult> {
    return this.runLogged("deleteFile", actorDid ?? null, (s) =>
      s.deleteFile(input, actorDid),
    );
  }

  createTag(
    input: CreateArtbinTagInput,
    actorDid?: string | null,
  ): Promise<ArtbinTagRow> {
    return this.runLogged("createTag", actorDid ?? null, (s) =>
      s.createTag(input, actorDid),
    );
  }

  tagFile(
    input: TagArtbinFileInput,
    actorDid?: string | null,
  ): Promise<TagArtbinFileResult> {
    return this.runLogged("tagFile", actorDid ?? null, (s) =>
      s.tagFile(input, actorDid),
    );
  }

  untagFile(
    input: UntagArtbinFileInput,
    actorDid?: string | null,
  ): Promise<UntagArtbinFileResult> {
    return this.runLogged("untagFile", actorDid ?? null, (s) =>
      s.untagFile(input, actorDid),
    );
  }

  describeOrb(): Promise<OrbManifest> {
    return this.runLogged("describeOrb", null, (s) => s.describe());
  }

  invokeOrb(
    op: string,
    input: unknown,
    principal: OrbInvokePrincipal | null,
  ): Promise<unknown> {
    return this.runLogged("invokeOrb", principal?.did ?? null, (s) =>
      s.invoke(op, input, principal),
    );
  }
}
