import { FourmError, type FourmUserRow } from "../orbs/fourm/store/index.ts";

export type Row = Record<string, any>;
export type Member = FourmUserRow;
export const CommunityError = FourmError;

export interface Community {
  home(): { cards: Row[]; recent: Row[] };
  forumIndex(page?: number): {
    threads: Row[];
    total: number;
    page: number;
    total_pages: number;
  };
  thread(
    id: number,
    page?: number,
    actorId?: number | null,
  ): {
    thread: Row;
    total_posts: number;
    page: number;
    total_pages: number;
    watching: boolean;
    posts: Row[];
  };
  guestbook(username: string): { owner: Row; entries: Row[] };
  invites(actorId: number): Row[];
  settingsSnapshot(actorId: number): {
    profile: Row;
    pages: Row[];
    card: Row;
    media: Row[];
    tracks: Row[];
    invites: Row[];
  };
}
