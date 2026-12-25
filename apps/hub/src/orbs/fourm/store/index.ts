import { OrbRuntime, type OrbStorageInput } from "@harrhy/orbit";
import { createFourmContext, FourmOrb } from "./context.ts";
import { createForumMethods } from "./forum.ts";
import { createPagesMethods } from "./pages.ts";
import { createSettingsMethods } from "./settings.ts";
import { createSocialMethods } from "./social.ts";

export * from "./types.ts";

export async function createFourmStore(
  storage: OrbStorageInput,
  options: { operatorDid?: string | null } = {},
) {
  const runtime = new OrbRuntime(storage, FourmOrb, { pollIntervalMs: 0 });
  await runtime.ensureMigrated();
  const ctx = createFourmContext(runtime.db, options);
  const pages = createPagesMethods(ctx);
  const forum = createForumMethods(ctx);
  const social = createSocialMethods(ctx);
  const settings = createSettingsMethods(ctx, { playlist: social.playlist });

  return {
    resolveMemberByDid: ctx.resolveMemberByDid,
    isAdminUser: ctx.isAdminUser,
    ...pages,
    ...forum,
    ...social,
    ...settings,
  };
}

export type FourmStore = Awaited<ReturnType<typeof createFourmStore>>;
