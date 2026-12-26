import { isBlockedIpOrHost } from "@harrhy/atproto";
import {
  cleanLinkUrl,
  type BoardLinkPreview,
} from "@harrhy/canvas/json-canvas";
import { parseHttpUrl } from "@harrhy/orbit/std";

const MAX_URL_LENGTH = 2048;
const MAX_HTML_BYTES = 256 * 1024;
const MAX_PREVIEW_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function normalizeLinkUrl(value: string): string | null {
  const url = parseHttpUrl(value, { maxLength: MAX_URL_LENGTH });
  if (!url || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (
    !host.includes(".") ||
    isBlockedIpOrHost(host) ||
    /(?:^|\.)(?:lan|test|invalid|onion)$/.test(host)
  ) {
    return null;
  }
  url.hash = "";
  return url.href;
}

function normalizeXVideoUrl(value: string): string | null {
  const normalized = normalizeLinkUrl(value);
  if (!normalized) return null;
  const url = new URL(normalized);
  return url.protocol === "https:" &&
    url.hostname === "video.twimg.com" &&
    url.pathname.endsWith(".mp4")
    ? normalized
    : null;
}

async function readPrefix(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
): Promise<Uint8Array> {
  if (!body) return new Uint8Array();
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (length < limit) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunk = value.slice(0, limit - length);
      chunks.push(chunk);
      length += chunk.length;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const result = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

async function fetchPublic(
  url: string,
  signal: AbortSignal,
  headers: HeadersInit,
  fetchFn: typeof fetch = fetch,
): Promise<{ response: Response; url: string } | null> {
  let current = normalizeLinkUrl(url);
  if (!current) return null;
  for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect++) {
    const response = await fetchFn(current, {
      redirect: "manual",
      signal,
      headers,
    });
    if (response.status < 300 || response.status >= 400) {
      return { response, url: current };
    }
    await response.body?.cancel();
    const location = response.headers.get("Location");
    if (!location) return null;
    try {
      const next = normalizeLinkUrl(new URL(location, current).href);
      if (!next) return null;
      current = next;
    } catch {
      return null;
    }
  }
  return null;
}

function decodeEntities(value: string): string {
  return value.replace(
    /&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi,
    (match, entity: string) => {
      const lower = entity.toLowerCase();
      if (lower === "amp") return "&";
      if (lower === "quot") return '"';
      if (lower === "apos") return "'";
      if (lower === "lt") return "<";
      if (lower === "gt") return ">";
      if (lower === "nbsp") return " ";
      if (lower.startsWith("#x")) {
        const cp = Number.parseInt(lower.slice(2), 16);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : match;
      }
      if (lower.startsWith("#")) {
        const cp = Number.parseInt(lower.slice(1), 10);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : match;
      }
      return match;
    },
  );
}

function clean(value: string, limit: number): string {
  return decodeEntities(value)
    .replace(/[\p{Cc}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, limit);
}

function extractMetadataFromHtml(
  htmlText: string,
  base: string,
): Partial<BoardLinkPreview> {
  const fields = new Map<string, string>();
  const metaRe = /<meta\b[^>]*>/gi;
  for (const m of htmlText.matchAll(metaRe)) {
    const tag = m[0];
    const keyMatch = /\b(?:property|name)\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(
      tag,
    );
    const contentMatch = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    const key = (keyMatch?.[1] ?? keyMatch?.[2] ?? "").trim().toLowerCase();
    const val = (contentMatch?.[1] ?? contentMatch?.[2] ?? "").trim();
    if (key && val && !fields.has(key)) {
      fields.set(key, val);
    }
  }
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(htmlText);
  const documentTitle = titleMatch?.[1] ?? "";

  const pick = (...keys: string[]) =>
    keys.map((key) => fields.get(key)).find(Boolean) ?? "";
  const title = clean(pick("og:title", "twitter:title") || documentTitle, 200);
  const description = clean(
    pick("og:description", "twitter:description", "description"),
    700,
  );
  const siteName = clean(pick("og:site_name"), 100);
  const imageValue = pick("og:image:secure_url", "og:image", "twitter:image");
  let imageUrl: string | null = null;
  if (imageValue) {
    try {
      imageUrl = normalizeLinkUrl(
        new URL(decodeEntities(imageValue), base).href,
      );
    } catch {
      imageUrl = null;
    }
  }
  return {
    ...(title ? { title } : {}),
    description,
    imageUrl,
    ...(siteName ? { siteName } : {}),
  };
}

async function fetchXMedia(
  user: string,
  postId: string,
  fetchFn: typeof fetch = fetch,
): Promise<unknown[]> {
  const response = await fetchFn(
    `https://api.fxtwitter.com/${encodeURIComponent(user)}/status/${postId}`,
    {
      signal: AbortSignal.timeout(8_000),
      redirect: "manual",
      headers: {
        Accept: "application/json",
        "User-Agent": "Ref/1.0 (+link-preview)",
      },
    },
  );
  if (
    !response.ok ||
    !response.headers.get("Content-Type")?.includes("application/json")
  ) {
    await response.body?.cancel();
    return [];
  }
  const bytes = await readPrefix(response.body, 64 * 1024 + 1);
  if (bytes.length > 64 * 1024) return [];
  const result: unknown = JSON.parse(new TextDecoder().decode(bytes));
  if (!isRecord(result) || !isRecord(result.tweet)) return [];
  const { id, media } = result.tweet;
  return id === postId && isRecord(media) && Array.isArray(media.all)
    ? media.all
    : [];
}

function xPhotoSelection(
  url: string,
): { user: string; id: string; index: number } | null {
  const parsed = new URL(url);
  if (
    !["x.com", "www.x.com", "twitter.com", "www.twitter.com"].includes(
      parsed.hostname,
    )
  ) {
    return null;
  }
  const match = /^\/([^/]+)\/status\/(\d+)\/photo\/([1-4])\/?$/.exec(
    parsed.pathname,
  );
  if (!match || match[3] === "1") return null;
  return { user: match[1]!, id: match[2]!, index: Number(match[3]) - 1 };
}

async function xPhotoImage(
  photo: { user: string; id: string; index: number },
  fetchFn: typeof fetch = fetch,
): Promise<string | null> {
  try {
    const media = (await fetchXMedia(photo.user, photo.id, fetchFn))[
      photo.index
    ];
    if (
      !isRecord(media) ||
      media.type !== "photo" ||
      typeof media.url !== "string"
    ) {
      return null;
    }
    const image = normalizeLinkUrl(media.url);
    if (!image) return null;
    const parsed = new URL(image);
    if (parsed.protocol !== "https:" || parsed.hostname !== "pbs.twimg.com") {
      return null;
    }
    parsed.searchParams.set("name", "large");
    return parsed.href;
  } catch {
    return null;
  }
}

async function xVideo(
  value: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ imageUrl: string | null; videoUrl: string } | null> {
  const parsed = new URL(value);
  if (
    !["x.com", "www.x.com", "twitter.com", "www.twitter.com"].includes(
      parsed.hostname,
    )
  ) {
    return null;
  }
  const post = /^\/([^/]+)\/status\/(\d+)(?:\/|$)/.exec(parsed.pathname);
  if (!post) return null;
  try {
    const all = await fetchXMedia(post[1]!, post[2]!, fetchFn);
    const media = all.find((item) => isRecord(item) && item.type === "video");
    if (!isRecord(media) || !Array.isArray(media.variants)) return null;
    const variants = media.variants
      .filter(
        (
          item,
        ): item is { url: string; bitrate: number; content_type: string } =>
          isRecord(item) &&
          typeof item.url === "string" &&
          typeof item.bitrate === "number" &&
          item.content_type === "video/mp4" &&
          item.bitrate <= 3_000_000 &&
          normalizeXVideoUrl(item.url) !== null,
      )
      .toSorted((a, b) => b.bitrate - a.bitrate);
    const videoUrl = variants[0] ? normalizeXVideoUrl(variants[0].url) : null;
    if (!videoUrl) return null;
    const imageUrl =
      typeof media.thumbnail_url === "string"
        ? normalizeLinkUrl(media.thumbnail_url)
        : null;
    return {
      videoUrl,
      imageUrl:
        imageUrl && new URL(imageUrl).hostname === "pbs.twimg.com"
          ? imageUrl
          : null,
    };
  } catch {
    return null;
  }
}

async function youtubePreview(
  url: string,
  fetchFn: typeof fetch = fetch,
): Promise<BoardLinkPreview | null> {
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  const isYoutube = [
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
  ].includes(host);
  const isShortLink = host === "youtu.be" || host === "www.youtu.be";
  if (!isYoutube && !isShortLink) return null;
  const videoId = isShortLink
    ? parsed.pathname.slice(1).split("/")[0]
    : parsed.pathname === "/watch"
      ? parsed.searchParams.get("v")
      : parsed.pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)/)?.[1];
  if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return null;

  try {
    const response = await fetchFn(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`,
      {
        signal: AbortSignal.timeout(8_000),
        headers: { Accept: "application/json" },
      },
    );
    if (
      !response.ok ||
      !response.headers.get("Content-Type")?.includes("application/json")
    ) {
      await response.body?.cancel();
      return null;
    }
    const bytes = await readPrefix(response.body, 32 * 1024 + 1);
    if (bytes.length > 32 * 1024) return null;
    const data: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!isRecord(data) || typeof data.title !== "string") return null;
    const title = clean(data.title, 200);
    if (!title) return null;
    const imageUrl =
      typeof data.thumbnail_url === "string"
        ? normalizeLinkUrl(data.thumbnail_url)
        : null;
    return {
      url,
      title,
      description: "",
      imageUrl,
      videoUrl: null,
      siteName: "YouTube",
    };
  } catch {
    return null;
  }
}

function previewCandidates(url: string): string[] {
  const parsed = new URL(url);
  const host = parsed.hostname.replace(/^(?:www|m)\./, "");
  if (host === "instagram.com") {
    const ig = /^(?:\/share)?\/(reel|reels|p|tv)\/([A-Za-z0-9_-]+)\/?$/.exec(
      parsed.pathname,
    );
    if (ig) {
      const kind = ig[1] === "reels" ? "reel" : ig[1]!;
      const code = ig[2]!;
      const canonical = `https://www.instagram.com/${kind}/${code}/`;
      const out = [url];
      if (canonical !== url) out.push(canonical);
      if (kind === "reel") {
        out.push(`https://www.instagram.com/p/${code}/`);
      }
      out.push(`https://ddinstagram.com/${kind}/${code}/`);
      return out;
    }
  }
  if (host === "x.com" || host === "twitter.com") {
    const post = /^\/([^/]+)\/status\/(\d+)/.exec(parsed.pathname);
    if (post) {
      const canonical = `https://x.com/${post[1]}/status/${post[2]}`;
      return [
        ...(canonical !== url ? [url, canonical] : [url]),
        `https://fxtwitter.com/${post[1]}/status/${post[2]}`,
      ];
    }
  }
  return [url];
}

function isGenericSocialPreview(preview: BoardLinkPreview): boolean {
  const host = new URL(preview.url).hostname.replace(/^(?:www|m)\./, "");
  const title = (preview.title ?? "").trim().toLowerCase();
  if (host === "instagram.com") {
    return (
      !preview.imageUrl &&
      (title === "instagram" ||
        title === "login • instagram" ||
        title.includes("log in to instagram") ||
        title === host)
    );
  }
  if (host === "x.com" || host === "twitter.com") {
    return (
      !preview.imageUrl &&
      (title === "x on x" ||
        title === "x" ||
        title === "twitter" ||
        title === host)
    );
  }
  return false;
}

export async function previewLink(
  rawUrl: string,
  fetchFn: typeof fetch = fetch,
): Promise<BoardLinkPreview | null> {
  const validated = normalizeLinkUrl(rawUrl);
  if (!validated) return null;
  const url = normalizeLinkUrl(cleanLinkUrl(validated)) ?? validated;
  const host = new URL(url).hostname.replace(/^www\./, "");
  const selectedPhoto = xPhotoSelection(url);
  const selectedImage = selectedPhoto
    ? await xPhotoImage(selectedPhoto, fetchFn)
    : null;
  const video = selectedPhoto ? null : await xVideo(url, fetchFn);
  const fallback: BoardLinkPreview = {
    url,
    title: host,
    description: "",
    imageUrl: selectedImage ?? video?.imageUrl ?? null,
    videoUrl: video?.videoUrl ?? null,
    siteName: host,
  };
  const youtube = await youtubePreview(url, fetchFn);
  if (youtube) return youtube;

  for (const candidate of previewCandidates(url)) {
    try {
      const fetched = await fetchPublic(
        candidate,
        AbortSignal.timeout(10_000),
        {
          Accept: "text/html,image/*;q=0.8",
          "User-Agent": "Ref/1.0 (+link-preview)",
        },
        fetchFn,
      );
      if (!fetched) continue;
      const { response, url: finalUrl } = fetched;
      if (!response.ok) {
        await response.body?.cancel();
        continue;
      }
      const type = response.headers
        .get("Content-Type")
        ?.split(";", 1)[0]
        ?.toLowerCase();
      if (type?.startsWith("image/")) {
        await response.body?.cancel();
        return { ...fallback, imageUrl: finalUrl };
      }
      if (type !== "text/html" && type !== "application/xhtml+xml") {
        await response.body?.cancel();
        continue;
      }
      const bytes = await readPrefix(response.body, MAX_HTML_BYTES);
      const htmlText = new TextDecoder().decode(bytes);
      const extracted = extractMetadataFromHtml(htmlText, finalUrl);
      const preview: BoardLinkPreview = {
        ...fallback,
        ...extracted,
        url,
        imageUrl: selectedPhoto
          ? selectedImage
          : video?.imageUrl
            ? video.imageUrl
            : (extracted.imageUrl ?? fallback.imageUrl ?? null),
        videoUrl: video?.videoUrl ?? null,
      };
      if (!isGenericSocialPreview(preview)) {
        return preview;
      }
    } catch {
      // Blocked or slow preview must never prevent saving the link.
    }
  }
  return fallback;
}

function extForImageMime(mime: string): string {
  switch (mime) {
    case "image/png":
      return "png";
    case "image/gif":
      return "gif";
    case "image/webp":
      return "webp";
    case "image/avif":
      return "avif";
    default:
      return "jpg";
  }
}

export async function cacheLinkPreviewImage(
  preview: BoardLinkPreview,
  boardId: string,
  uploadSiteAsset:
    | ((
        file: File,
        folder?: string,
      ) => Promise<{ ok: boolean; asset?: { url: string } }>)
    | undefined,
  fetchFn: typeof fetch = fetch,
): Promise<BoardLinkPreview> {
  if (!preview.imageUrl || !uploadSiteAsset) return preview;
  if (preview.imageUrl.startsWith("/")) return preview;
  try {
    const fetched = await fetchPublic(
      preview.imageUrl,
      AbortSignal.timeout(10_000),
      { Accept: "image/*", "User-Agent": "Ref/1.0 (+link-preview)" },
      fetchFn,
    );
    if (!fetched) return preview;
    const { response } = fetched;
    const type = response.headers
      .get("Content-Type")
      ?.split(";", 1)[0]
      ?.toLowerCase();
    if (!response.ok || !type || !IMAGE_TYPES.has(type)) {
      await response.body?.cancel();
      return preview;
    }
    const bytes = await readPrefix(response.body, MAX_PREVIEW_IMAGE_BYTES + 1);
    if (!bytes.length || bytes.length > MAX_PREVIEW_IMAGE_BYTES) return preview;
    const ext = extForImageMime(type);
    const hashBuf = await crypto.subtle.digest(
      "SHA-256",
      bytes.buffer as ArrayBuffer,
    );
    const hashHex = Array.from(new Uint8Array(hashBuf), (b) =>
      b.toString(16).padStart(2, "0"),
    )
      .join("")
      .slice(0, 32);
    const file = new File([bytes.buffer as ArrayBuffer], `${hashHex}.${ext}`, {
      type,
    });
    const uploaded = await uploadSiteAsset(file, `ref/${boardId}/previews`);
    if (uploaded.ok && uploaded.asset?.url) {
      return { ...preview, imageUrl: uploaded.asset.url };
    }
  } catch {
    // Keep external imageUrl fallback if caching fails.
  }
  return preview;
}
