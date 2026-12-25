/** Shared plumbing for the upstream feeds the hub's Orbs poll. */

export type FeedFetch = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

export const FEED_USER_AGENT = "where-the-plow (+https://plow.harrhy.xyz)";

/** The slice of an R2 bucket the feed archives use. */
export interface ArchiveBucket {
  put(
    key: string,
    body: Uint8Array,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
  get(key: string): Promise<{ body: ReadableStream<Uint8Array> } | null>;
}
