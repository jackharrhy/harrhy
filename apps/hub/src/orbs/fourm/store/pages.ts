import { and, desc, eq, gt, sql } from "drizzle-orm";
import {
  fourmForumPosts,
  fourmForumThreads,
  fourmPages,
  fourmProfileCards,
  fourmSiteSettings,
  fourmUsers,
} from "../../fourm-schema.gen.ts";
import type { FourmContext } from "./context.ts";
import { FourmError, type FourmSiteBannerRow } from "./types.ts";

export function createPagesMethods(ctx: FourmContext) {
  const {
    db,
    resolveMemberByDid,
    isAdminUser,
    requireAdmin,
    profileByUsername,
  } = ctx;

  function getBanner(): FourmSiteBannerRow | null {
    return (
      db
        .select()
        .from(fourmSiteSettings)
        .where(eq(fourmSiteSettings.id, 1))
        .get() ?? null
    );
  }

  function saveBanner(
    actorDid: string,
    input: { banner_enabled: number; banner_html: string; banner_css: string },
  ) {
    requireAdmin(actorDid);
    const row = { id: 1, ...input };
    db.insert(fourmSiteSettings)
      .values(row)
      .onConflictDoUpdate({ target: fourmSiteSettings.id, set: input })
      .run();
    return row;
  }

  function home() {
    const users = db
      .select()
      .from(fourmUsers)
      .where(eq(fourmUsers.is_disabled, 0))
      .all();
    const usersById = new Map(users.map((u) => [u.id, u]));
    const latestPageByUser = new Map<number, string>();
    for (const p of db
      .select({
        user_id: fourmPages.user_id,
        updated_at: fourmPages.updated_at,
      })
      .from(fourmPages)
      .all()) {
      const prev = latestPageByUser.get(p.user_id);
      if (!prev || p.updated_at > prev)
        latestPageByUser.set(p.user_id, p.updated_at);
    }

    const cards = db
      .select()
      .from(fourmProfileCards)
      .all()
      .map((c) => {
        const u = usersById.get(c.user_id);
        if (!u) return null;
        const sortKey = [
          u.updated_at,
          c.updated_at,
          latestPageByUser.get(u.id) ?? u.created_at,
        ]
          .toSorted()
          .at(-1)!;
        return {
          username: u.username,
          headline: c.headline,
          content: c.content,
          content_format: c.content_format,
          accent_color: c.accent_color,
          border_style: c.border_style,
          card_css: c.card_css,
          sortKey,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .toSorted((a, b) =>
        a.sortKey < b.sortKey ? 1 : a.sortKey > b.sortKey ? -1 : 0,
      )
      .map(({ sortKey: _, ...rest }) => rest);

    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000)
      .toISOString()
      .replace("T", " ")
      .slice(0, 19);
    const threadsById = new Map(
      db
        .select({ id: fourmForumThreads.id, title: fourmForumThreads.title })
        .from(fourmForumThreads)
        .all()
        .map((t) => [t.id, t.title]),
    );
    const recent = db
      .select()
      .from(fourmForumPosts)
      .where(gt(fourmForumPosts.created_at, twoHoursAgo))
      .orderBy(desc(fourmForumPosts.created_at))
      .limit(5)
      .all()
      .map((p) => {
        const author = usersById.get(p.author_id);
        return {
          ...p,
          thread_title: threadsById.get(p.thread_id) ?? "",
          author_username: author?.username ?? "member",
          author_display_name: author?.display_name ?? "Member",
        };
      });

    return { cards, recent };
  }

  function publicProfile(username: string) {
    const profile = profileByUsername(username);
    const pages = db
      .select({ slug: fourmPages.slug, title: fourmPages.title })
      .from(fourmPages)
      .where(
        and(eq(fourmPages.user_id, profile.id), eq(fourmPages.is_public, 1)),
      )
      .orderBy(desc(fourmPages.updated_at))
      .all();
    return { profile, pages };
  }

  function publicPage(
    username: string,
    slug: string,
    viewerDid: string | null,
  ) {
    const profile = profileByUsername(username);
    const page =
      db
        .select()
        .from(fourmPages)
        .where(
          and(eq(fourmPages.user_id, profile.id), eq(fourmPages.slug, slug)),
        )
        .get() ??
      db
        .select()
        .from(fourmPages)
        .where(
          and(
            eq(fourmPages.user_id, profile.id),
            sql`lower(${fourmPages.slug}) = ${slug.toLowerCase()}`,
          ),
        )
        .get();
    if (!page) throw new FourmError(404, "Page not found");
    const viewer = viewerDid ? resolveMemberByDid(viewerDid) : null;
    if (
      !page.is_public &&
      (!viewer || (viewer.id !== profile.id && !isAdminUser(viewer)))
    ) {
      throw new FourmError(404, "Page not found");
    }
    return { profile, page };
  }

  function feed(username: string | null) {
    const usersById = new Map(
      db
        .select({
          id: fourmUsers.id,
          username: fourmUsers.username,
          display_name: fourmUsers.display_name,
        })
        .from(fourmUsers)
        .all()
        .map((u) => [u.id, u]),
    );
    const filterUser = username ? profileByUsername(username) : null;
    const rows = filterUser
      ? db
          .select()
          .from(fourmPages)
          .where(
            and(
              eq(fourmPages.user_id, filterUser.id),
              eq(fourmPages.is_public, 1),
            ),
          )
          .orderBy(desc(fourmPages.updated_at))
          .limit(30)
          .all()
      : db
          .select()
          .from(fourmPages)
          .where(eq(fourmPages.is_public, 1))
          .orderBy(desc(fourmPages.updated_at))
          .limit(30)
          .all();
    return rows.map((p) => ({
      ...p,
      username: usersById.get(p.user_id)?.username ?? "member",
      display_name: usersById.get(p.user_id)?.display_name ?? "Member",
    }));
  }

  return {
    getBanner,
    saveBanner,
    home,
    publicProfile,
    publicPage,
    feed,
  };
}
