import type {
  fourmChatMessages,
  fourmForumPosts,
  fourmForumThreads,
  fourmGuestbookEntries,
  fourmInvites,
  fourmMedia,
  fourmPages,
  fourmPlaylistItems,
  fourmProfileCards,
  fourmSiteSettings,
  fourmThreadWatchers,
  fourmUsers,
  fourmVisitorCounters,
} from "../../fourm-schema.gen.ts";

export type FourmUserRow = typeof fourmUsers.$inferSelect;
export type FourmPageRow = typeof fourmPages.$inferSelect;
export type FourmMediaRow = typeof fourmMedia.$inferSelect;
export type FourmThreadRow = typeof fourmForumThreads.$inferSelect;
export type FourmPostRow = typeof fourmForumPosts.$inferSelect;
export type FourmChatRow = typeof fourmChatMessages.$inferSelect;
export type FourmGuestbookRow = typeof fourmGuestbookEntries.$inferSelect;
export type FourmInviteRow = typeof fourmInvites.$inferSelect;
export type FourmProfileCardRow = typeof fourmProfileCards.$inferSelect;
export type FourmPlaylistRow = typeof fourmPlaylistItems.$inferSelect;
export type FourmSiteBannerRow = typeof fourmSiteSettings.$inferSelect;

export class FourmError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface FourmImportSnapshot {
  site_settings?: (typeof fourmSiteSettings.$inferInsert)[];
  users?: (typeof fourmUsers.$inferInsert)[];
  invites?: (typeof fourmInvites.$inferInsert)[];
  media?: (typeof fourmMedia.$inferInsert)[];
  pages?: (typeof fourmPages.$inferInsert)[];
  profile_cards?: (typeof fourmProfileCards.$inferInsert)[];
  visitor_counters?: (typeof fourmVisitorCounters.$inferInsert)[];
  guestbook_entries?: (typeof fourmGuestbookEntries.$inferInsert)[];
  playlist_items?: (typeof fourmPlaylistItems.$inferInsert)[];
  forum_threads?: (typeof fourmForumThreads.$inferInsert)[];
  forum_posts?: (typeof fourmForumPosts.$inferInsert)[];
  thread_watchers?: (typeof fourmThreadWatchers.$inferInsert)[];
  chat_messages?: (typeof fourmChatMessages.$inferInsert)[];
}
