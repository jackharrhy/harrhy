import { DurableObject } from "cloudflare:workers";
import type { DurableSqlStorage } from "@harrhy/orbit";
import { getOperatorDid, type HubEnv } from "../env.ts";
import { runHubOrbOperationLog } from "../logging.ts";
import {
  createFourmStore,
  type FourmImportSnapshot,
  type FourmStore,
} from "./fourm-store.ts";

export class FourmOrbObject extends DurableObject<HubEnv> {
  private readonly storePromise: Promise<FourmStore>;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    const sql = ctx.storage.sql as unknown as DurableSqlStorage;
    this.storePromise = createFourmStore(sql, {
      operatorDid: getOperatorDid(env),
    });
  }

  private run<T>(
    op: string,
    actorDid: string | null,
    fn: (store: FourmStore) => T | Promise<T>,
  ): Promise<T> {
    return runHubOrbOperationLog(
      this.env,
      (p) => this.ctx.waitUntil(p),
      {
        operation: `orb.fourm.${op}`,
        "orb.id": "fourm",
        "orb.transport": "do_rpc",
        "site.id": "fourm",
        ...(actorDid ? { "actor.did": actorDid } : {}),
      },
      async () => fn(await this.storePromise),
    );
  }

  resolveMemberByDid(did: string) {
    return this.run("resolveMemberByDid", did, (s) => s.resolveMemberByDid(did));
  }

  getHomeSnapshot() {
    return this.run("getHomeSnapshot", null, (s) => s.getHomeSnapshot());
  }

  getPublicProfile(username: string, incrementView = false) {
    return this.run("getPublicProfile", null, (s) =>
      s.getPublicProfile(username, incrementView),
    );
  }

  getPublicPage(username: string, slug: string, viewerDid: string | null) {
    return this.run("getPublicPage", viewerDid, (s) =>
      s.getPublicPage(username, slug, viewerDid),
    );
  }

  listForumThreads() {
    return this.run("listForumThreads", null, (s) => s.listForumThreads());
  }

  getForumThread(threadId: number) {
    return this.run("getForumThread", null, (s) => s.getForumThread(threadId));
  }

  createForumThread(
    actorDid: string,
    input: { title: string; content: string; content_format?: string },
  ) {
    return this.run("createForumThread", actorDid, (s) =>
      s.createForumThread(actorDid, input),
    );
  }

  replyForumThread(
    actorDid: string,
    threadId: number,
    input: { content: string; content_format?: string; quoted_post_id?: number | null },
  ) {
    return this.run("replyForumThread", actorDid, (s) =>
      s.replyForumThread(actorDid, threadId, input),
    );
  }

  listChatMessages(afterId = 0, limit = 80) {
    return this.run("listChatMessages", null, (s) =>
      s.listChatMessages(afterId, limit),
    );
  }

  postChatMessage(actorDid: string, message: string) {
    return this.run("postChatMessage", actorDid, (s) =>
      s.postChatMessage(actorDid, message),
    );
  }

  postGuestbook(actorDid: string, targetUsername: string, message: string) {
    return this.run("postGuestbook", actorDid, (s) =>
      s.postGuestbook(actorDid, targetUsername, message),
    );
  }

  updateProfile(
    actorDid: string,
    patch: Parameters<FourmStore["updateProfile"]>[1],
  ) {
    return this.run("updateProfile", actorDid, (s) =>
      s.updateProfile(actorDid, patch),
    );
  }

  savePage(actorDid: string, input: Parameters<FourmStore["savePage"]>[1]) {
    return this.run("savePage", actorDid, (s) => s.savePage(actorDid, input));
  }

  listUserPages(actorDid: string) {
    return this.run("listUserPages", actorDid, (s) => s.listUserPages(actorDid));
  }

  listUserMedia(actorDid: string) {
    return this.run("listUserMedia", actorDid, (s) => s.listUserMedia(actorDid));
  }

  registerMedia(
    actorDid: string,
    input: Parameters<FourmStore["registerMedia"]>[1],
  ) {
    return this.run("registerMedia", actorDid, (s) =>
      s.registerMedia(actorDid, input),
    );
  }

  getMediaByPath(storagePath: string) {
    return this.run("getMediaByPath", null, (s) => s.getMediaByPath(storagePath));
  }

  getBanner() {
    return this.run("getBanner", null, (s) => s.getBanner());
  }

  saveBanner(
    actorDid: string,
    input: Parameters<FourmStore["saveBanner"]>[1],
  ) {
    return this.run("saveBanner", actorDid, (s) => s.saveBanner(actorDid, input));
  }

  importSnapshot(snapshot: FourmImportSnapshot, replace = false) {
    return this.run("importSnapshot", null, (s) =>
      s.importSnapshot(snapshot, replace),
    );
  }
}
