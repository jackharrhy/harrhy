export function embedForUrl(
  value: string,
): { url: string; title: string; aspect: "wide" | "tall" } | null {
  try {
    const url = new URL(value);
    const host = url.hostname
      .toLowerCase()
      .replace(/\.$/, "")
      .replace(/^(?:www|m|mobile)\./, "");
    if (host === "x.com" || host === "twitter.com") {
      const id = /\/(?:i\/web\/)?status\/(\d+)/.exec(url.pathname)?.[1];
      if (id) {
        return {
          url: `https://platform.twitter.com/embed/Tweet.html?id=${id}&dnt=true`,
          title: "Twitter post",
          aspect: "tall",
        };
      }
    }
    if (host === "youtube.com" || host === "youtu.be") {
      const isShort = /^\/shorts\/([^/]+)/.exec(url.pathname);
      const id =
        host === "youtu.be"
          ? url.pathname.slice(1).split("/")[0]
          : (url.searchParams.get("v") ??
            isShort?.[1] ??
            /^\/(?:live|embed)\/([^/]+)/.exec(url.pathname)?.[1]);
      if (id && /^[A-Za-z0-9_-]{11}$/.test(id)) {
        return {
          url: `https://www.youtube-nocookie.com/embed/${id}`,
          title: isShort ? "YouTube Short" : "YouTube video",
          aspect: isShort ? "tall" : "wide",
        };
      }
    }
    if (host === "instagram.com") {
      const match = /^(?:\/share)?\/(p|reel|reels|tv)\/([A-Za-z0-9_-]+)/.exec(
        url.pathname,
      );
      if (match) {
        const kind = match[1] === "reels" ? "reel" : match[1]!;
        return {
          url: `https://www.instagram.com/${kind}/${match[2]}/embed/`,
          title: kind === "reel" ? "Instagram Reel" : "Instagram post",
          aspect: "tall",
        };
      }
    }
  } catch {
    return null;
  }
  return null;
}
