import { publicFetch, PublicFetchError } from "../fetch.ts";

const MAX_FEED_BYTES = 4 * 1024 * 1024;

export async function fetchPublicFeed(url: string): Promise<string> {
  const response = await publicFetch(url, {
    headers: {
      Accept:
        "application/rss+xml,application/atom+xml,application/xml,text/xml",
    },
  });
  if (!response.ok) {
    throw new PublicFetchError(
      `Failed to fetch feed: ${response.status} ${response.statusText}`,
      response.status,
    );
  }
  const contentType = response.headers.get("content-type") ?? "";
  if (
    !/^(application\/(rss\+xml|atom\+xml|xml)|text\/(xml|plain))(;|$)/i.test(
      contentType,
    )
  ) {
    throw new PublicFetchError("Expected an RSS or Atom feed");
  }
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > MAX_FEED_BYTES) {
    throw new PublicFetchError("Feed exceeds size limit", 413);
  }
  return new TextDecoder().decode(bytes);
}
