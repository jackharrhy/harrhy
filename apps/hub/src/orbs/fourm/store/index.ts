import {
  defineOrb,
  OrbAuthError,
  orbMethod,
  orbQuery,
  OrbRuntime,
  OrbValidationError,
  z,
  type OrbInvokePrincipal,
  type OrbManifest,
  type OrbStorageInput,
} from "@harrhy/orbit";
import { fourmSchema } from "../../fourm-schema.gen.ts";
import { createFourmContext } from "./context.ts";
import { createForumMethods } from "./forum.ts";
import { createPagesMethods } from "./pages.ts";
import { createSettingsMethods } from "./settings.ts";
import { createSocialMethods } from "./social.ts";
import { FourmError } from "./types.ts";

export * from "./types.ts";

function wrapFourmRpcError<T>(fn: () => Promise<T> | T): Promise<T> {
  return Promise.resolve()
    .then(fn)
    .catch((err: unknown) => {
      if (err instanceof FourmError) {
        if (err.status === 401 || err.status === 403) {
          throw new OrbAuthError(err.message);
        }
        if (err.status === 400 || err.status === 422) {
          throw new OrbValidationError([{ message: err.message }]);
        }
      }
      throw err;
    });
}

export async function createFourmStore(
  storage: OrbStorageInput,
  options: { operatorDid?: string | null } = {},
) {
  let ctx!: ReturnType<typeof createFourmContext>;
  let forum!: ReturnType<typeof createForumMethods>;
  let social!: ReturnType<typeof createSocialMethods>;
  let settings!: ReturnType<typeof createSettingsMethods>;

  const fourmOrb = defineOrb({
    id: "harrhy.fourm",
    schema: fourmSchema,
    views: {},
    queries: {
      forumIndex: orbQuery(
        z.object({
          page: z
            .number()
            .int()
            .min(1)
            .optional()
            .describe("Page number (1-indexed)"),
        }),
        (_c, input) => forum.forumIndex(input.page ?? 1),
        { public: true, description: "List forum threads" },
      ),
      thread: orbQuery(
        z.object({
          id: z.number().int().min(1).describe("Thread ID"),
          page: z.number().int().min(1).optional().describe("Page number"),
        }),
        (c, input) => {
          const principal = c.principal as OrbInvokePrincipal | null;
          return wrapFourmRpcError(() =>
            forum.thread(input.id, input.page ?? 1, principal?.did ?? null),
          );
        },
        { public: true, description: "Read a forum thread and its posts" },
      ),
      listChatMessages: orbQuery(
        z.object({
          afterId: z
            .number()
            .int()
            .min(0)
            .optional()
            .describe("Return messages after ID"),
          limit: z
            .number()
            .int()
            .min(1)
            .max(200)
            .optional()
            .describe("Max messages"),
        }),
        (_c, input) =>
          social.listChatMessages(input.afterId ?? 0, input.limit ?? 80),
        { public: true, description: "List recent chatbox messages" },
      ),
      adminUsers: orbQuery(
        z.object({}),
        (c) => {
          const principal = c.principal as OrbInvokePrincipal | null;
          const actorDid = principal?.did?.trim() ?? "";
          if (!actorDid) throw new OrbAuthError("Authentication required");
          return wrapFourmRpcError(() => settings.adminUsers(actorDid));
        },
        { description: "List all 4orm members (admin only)" },
      ),
    },
    methods: {
      createThread: orbMethod(
        z.object({
          title: z.string().trim().min(1).max(200).describe("Thread title"),
          content: z.string().trim().min(1).describe("Opening post body"),
          content_format: z
            .string()
            .optional()
            .describe("Post format (e.g. bbcode, markdown)"),
        }),
        (c, input) => {
          const principal = c.principal as OrbInvokePrincipal;
          return wrapFourmRpcError(() =>
            forum.createThread(principal.did, input),
          );
        },
        { description: "Create a new forum thread" },
      ),
      reply: orbMethod(
        z.object({
          threadId: z.number().int().min(1).describe("Thread ID"),
          content: z.string().trim().min(1).describe("Reply post body"),
          content_format: z.string().optional().describe("Post format"),
          quoted_post_id: z.number().int().nullish().describe("Quoted post ID"),
        }),
        (c, input) => {
          const principal = c.principal as OrbInvokePrincipal;
          return wrapFourmRpcError(() =>
            forum.reply(principal.did, input.threadId, {
              content: input.content,
              content_format: input.content_format,
              quoted_post_id: input.quoted_post_id,
            }),
          );
        },
        { description: "Reply to a forum thread" },
      ),
      postChatMessage: orbMethod(
        z.object({
          message: z.string().trim().min(1).max(1000).describe("Chat message"),
        }),
        (c, input) => {
          const principal = c.principal as OrbInvokePrincipal;
          return wrapFourmRpcError(() =>
            social.postChatMessage(principal.did, input.message),
          );
        },
        { description: "Post a message to the 4orm chatbox" },
      ),
      pinThread: orbMethod(
        z.object({
          threadId: z.number().int().min(1).describe("Thread ID"),
        }),
        (c, input) => {
          const principal = c.principal as OrbInvokePrincipal;
          return wrapFourmRpcError(() =>
            forum.pinThread(principal.did, input.threadId),
          );
        },
        { description: "Toggle pinned state on a thread (admin only)" },
      ),
      lockThread: orbMethod(
        z.object({
          threadId: z.number().int().min(1).describe("Thread ID"),
        }),
        (c, input) => {
          const principal = c.principal as OrbInvokePrincipal;
          return wrapFourmRpcError(() =>
            forum.lockThread(principal.did, input.threadId),
          );
        },
        { description: "Toggle locked state on a thread (admin only)" },
      ),
      deleteThread: orbMethod(
        z.object({
          threadId: z.number().int().min(1).describe("Thread ID"),
        }),
        (c, input) => {
          const principal = c.principal as OrbInvokePrincipal;
          return wrapFourmRpcError(() =>
            forum.deleteThread(principal.did, input.threadId),
          );
        },
        { description: "Delete a forum thread" },
      ),
    },
  });

  const runtime = new OrbRuntime(storage, fourmOrb, { pollIntervalMs: 0 });
  await runtime.ensureMigrated();
  ctx = createFourmContext(runtime.db, options);
  const pages = createPagesMethods(ctx);
  forum = createForumMethods(ctx);
  social = createSocialMethods(ctx);
  settings = createSettingsMethods(ctx, { playlist: social.playlist });

  function describeOrb(): OrbManifest {
    return runtime.describe();
  }

  function invokeOrb(
    op: string,
    input: unknown,
    principal: OrbInvokePrincipal | null,
  ): Promise<unknown> {
    return runtime.invoke(op, input, principal);
  }

  return {
    describeOrb,
    invokeOrb,
    resolveMemberByDid: ctx.resolveMemberByDid,
    resolveUsernameBySubdomain: ctx.resolveUsernameBySubdomain,
    isAdminUser: ctx.isAdminUser,
    ...pages,
    ...forum,
    ...social,
    ...settings,
  };
}

export type FourmStore = Awaited<ReturnType<typeof createFourmStore>>;
