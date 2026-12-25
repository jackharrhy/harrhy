import { Button as UiButton } from "@harrhy/ui/native";
import { space } from "@harrhy/ui/styles";
import { clientEntry, css, on, ref, type Handle } from "remix/component";
import { theme } from "../../views/artbin/styles.ts";

const ARTBIN_CLIENT_MODULE_URL = "/assets/artbin-client.js";

export type InfiniteFileTag = {
  id: string;
  name: string;
  slug: string;
};

export type InfiniteFileItem = {
  id: string;
  name: string;
  path: string;
  mime_type: string;
  size: number;
  kind: string;
  width: number | null;
  height: number | null;
  has_preview: number | boolean;
  tags: InfiniteFileTag[];
};

export type InfiniteFilesProps = {
  initialCount?: number;
  total: number;
  hasMore: boolean;
  limit?: number;
  folderId?: string;
  directOnly?: boolean;
  kind?: string;
  kinds?: string[];
  tag?: string;
  q?: string;
  sort?: "recent" | "name";
  initialFiles?: InfiniteFileItem[];
};

const fileGridStyle = css({
  display: "grid",
  gap: space(1),
  gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))",
  marginTop: space(1),
});

const mediaCardStyle = css({
  background: theme.color.background,
  border: `1px solid ${theme.color.borderLight}`,
  color: "inherit",
  display: "block",
  overflow: "hidden",
  textDecoration: "none",
  transition: "border-color 150ms",
  "&:hover": {
    borderColor: theme.color.border,
    textDecoration: "none",
  },
});

const mediaPreviewStyle = css({
  alignItems: "center",
  aspectRatio: "1",
  background: theme.color.hover,
  display: "flex",
  justifyContent: "center",
  overflow: "hidden",
});

const mediaImageStyle = css({
  display: "block",
  height: "100%",
  width: "100%",
});

const mediaPlaceholderStyle = css({
  color: theme.color.borderLight,
  fontSize: "3rem",
});

const mediaBodyStyle = css({
  borderTop: `1px solid ${theme.color.borderLight}`,
  padding: "0.5rem 0.75rem",
});

const mediaTitleStyle = css({
  color: "inherit",
  fontWeight: 500,
  margin: 0,
  overflow: "hidden",
  textDecoration: "none",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const mediaMetaStyle = css({
  color: theme.color.muted,
  fontSize: "0.75rem",
  margin: "0.25rem 0 0",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const audioCardPreviewStyle = css({
  alignItems: "center",
  display: "flex",
  flexDirection: "column",
  gap: space(1.5),
  justifyContent: "center",
  padding: space(1.5),
  width: "100%",
});

const audioCardIconStyle = css({
  fontSize: "2.25rem",
  lineHeight: 1,
  textDecoration: "none",
});

const audioCardPlayerStyle = css({
  height: "2rem",
  maxWidth: "100%",
  width: "100%",
});

const cardTagRowStyle = css({
  display: "flex",
  flexWrap: "wrap",
  gap: space(0.5),
  marginTop: space(0.5),
});

const badgeStyle = css({
  background: "var(--hui-hover-surface)",
  display: "inline-block",
  fontSize: "0.7rem",
  letterSpacing: "0.025em",
  padding: `${space(0.25)} ${space(0.75)}`,
  textTransform: "uppercase",
});

const sentinelStyle = css({
  alignItems: "center",
  color: theme.color.muted,
  display: "flex",
  flexDirection: "column",
  gap: space(1),
  padding: space(3),
  textAlign: "center",
});

const statusTextStyle = css({
  fontSize: "0.875rem",
  margin: 0,
});

const WEB_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/bmp",
  "image/svg+xml",
  "image/avif",
  "image/x-icon",
]);

const WEB_AUDIO_EXTENSIONS = new Set([
  "mp3",
  "ogg",
  "oga",
  "opus",
  "wav",
  "flac",
  "m4a",
  "aac",
  "webm",
]);

function fileHref(path: string): string {
  const encoded = path
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `/file/${encoded}`;
}

function mediaFileHref(
  file: Pick<InfiniteFileItem, "id" | "name">,
  options: { preview?: boolean; thumbnail?: boolean; decode?: boolean } = {},
): string {
  const base = `/media/${encodeURIComponent(file.id)}/${encodeURIComponent(file.name)}`;
  if (options.thumbnail) return `${base}?thumbnail=1`;
  if (options.preview) return `${base}?preview=1`;
  if (options.decode) return `${base}?decode=1`;
  return base;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function fileKindPlaceholder(kind: string): string {
  switch (kind) {
    case "texture":
      return "🖼️";
    case "model":
      return "📦";
    case "audio":
      return "🔊";
    case "map":
      return "🗺️";
    case "archive":
      return "📁";
    case "config":
      return "📄";
    default:
      return "📎";
  }
}

function isDecodedGameTexture(file: InfiniteFileItem): boolean {
  if (file.has_preview) return false;
  const lower = file.name.toLowerCase();
  return lower.endsWith(".tga") || lower.endsWith(".wal");
}

function filePreviewImageSrc(file: InfiniteFileItem): string | undefined {
  if (file.has_preview) {
    const isMap = file.kind === "map" || /\.bsp$/i.test(file.name);
    return mediaFileHref(file, isMap ? { thumbnail: true } : { preview: true });
  }
  if (isDecodedGameTexture(file)) {
    return mediaFileHref(file, { decode: true });
  }
  const mime = file.mime_type.split(";")[0]?.trim().toLowerCase() ?? "";
  if (WEB_IMAGE_MIMES.has(mime)) {
    return mediaFileHref(file);
  }
  return undefined;
}

function isWebPlayableAudio(file: InfiniteFileItem): boolean {
  if (file.kind !== "audio" && !file.mime_type.startsWith("audio/")) {
    return false;
  }
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return WEB_AUDIO_EXTENSIONS.has(ext);
}

function isPixelatedTexture(file: InfiniteFileItem): boolean {
  if (file.kind !== "texture") return false;
  if (!file.width || !file.height) return true;
  return file.width <= 512 && file.height <= 512;
}

export const InfiniteFiles = clientEntry(
  `${ARTBIN_CLIENT_MODULE_URL}#InfiniteFiles`,
  function InfiniteFiles(handle: Handle<InfiniteFilesProps>) {
    let files: InfiniteFileItem[] = [...(handle.props.initialFiles ?? [])];
    let offset = handle.props.initialCount ?? files.length;
    let total = handle.props.total;
    let hasMore = handle.props.hasMore;
    let request: AbortController | undefined;
    let error = false;

    handle.signal.addEventListener("abort", () => request?.abort());

    async function loadMore() {
      if (!hasMore || request) return;
      const controller = new AbortController();
      request = controller;
      error = false;
      handle.update();

      const params = new URLSearchParams();
      params.set("offset", String(offset));
      params.set("limit", String(handle.props.limit ?? 60));
      if (handle.props.folderId) params.set("folderId", handle.props.folderId);
      if (handle.props.directOnly) params.set("directOnly", "1");
      if (handle.props.kinds && handle.props.kinds.length > 0) {
        params.set("kinds", handle.props.kinds.join(","));
      } else if (handle.props.kind) {
        params.set("kind", handle.props.kind);
      }
      if (handle.props.tag) params.set("tag", handle.props.tag);
      if (handle.props.q) params.set("q", handle.props.q);
      if (handle.props.sort) params.set("sort", handle.props.sort);

      try {
        const response = await fetch(`/api/assets?${params.toString()}`, {
          headers: { Accept: "application/json" },
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(30_000),
          ]),
        });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        const page = (await response.json()) as {
          files?: InfiniteFileItem[];
          assets?: InfiniteFileItem[];
          total?: number;
          hasMore?: boolean;
        };
        if (controller.signal.aborted) return;
        const incoming = Array.isArray(page.files)
          ? page.files
          : Array.isArray(page.assets)
            ? page.assets
            : [];
        const seen = new Set(files.map((item) => item.id));
        const nextFiles = incoming.filter((item) => !seen.has(item.id));
        files = [...files, ...nextFiles];
        offset += incoming.length;
        if (typeof page.total === "number") total = page.total;
        hasMore = Boolean(page.hasMore) && incoming.length > 0;
      } catch {
        if (!controller.signal.aborted) error = true;
      } finally {
        if (request === controller) {
          request = undefined;
          if (!controller.signal.aborted) handle.update();
        }
      }
    }

    return () => {
      return (
        <div>
          {files.length > 0 ? (
            <div mix={fileGridStyle}>
              {files.map((file) => {
                const detailHref = fileHref(file.path);
                const meta = [
                  file.kind,
                  file.width && file.height
                    ? `${file.width} × ${file.height}`
                    : formatFileSize(file.size),
                ]
                  .filter(Boolean)
                  .join(" · ");

                const tagFooter =
                  file.tags?.length > 0 ? (
                    <div mix={cardTagRowStyle}>
                      {file.tags.slice(0, 3).map((tag) => (
                        <span key={tag.id} mix={badgeStyle}>
                          {tag.name}
                        </span>
                      ))}
                    </div>
                  ) : null;

                if (isWebPlayableAudio(file)) {
                  return (
                    <article key={file.id} mix={mediaCardStyle}>
                      <div mix={mediaPreviewStyle}>
                        <div mix={audioCardPreviewStyle}>
                          <a
                            href={detailHref}
                            mix={audioCardIconStyle}
                            aria-label={`Inspect ${file.name}`}
                          >
                            🔊
                          </a>
                          <audio
                            controls
                            preload="none"
                            src={mediaFileHref(file)}
                            mix={audioCardPlayerStyle}
                          />
                        </div>
                      </div>
                      <div mix={mediaBodyStyle}>
                        <p mix={mediaTitleStyle} title={file.name}>
                          <a href={detailHref} mix={mediaTitleStyle}>
                            {file.name}
                          </a>
                        </p>
                        <p mix={mediaMetaStyle}>{meta}</p>
                        {tagFooter}
                      </div>
                    </article>
                  );
                }

                const imageSrc = filePreviewImageSrc(file);
                const pixelated = isPixelatedTexture(file);
                return (
                  <a key={file.id} href={detailHref} mix={mediaCardStyle}>
                    <div mix={mediaPreviewStyle}>
                      {imageSrc ? (
                        <img
                          src={imageSrc}
                          alt={file.name}
                          loading="lazy"
                          mix={mediaImageStyle}
                          style={{
                            objectFit: pixelated ? "contain" : "cover",
                            imageRendering: pixelated ? "pixelated" : "auto",
                          }}
                        />
                      ) : (
                        <span mix={mediaPlaceholderStyle} aria-hidden="true">
                          {fileKindPlaceholder(file.kind)}
                        </span>
                      )}
                    </div>
                    <div mix={mediaBodyStyle}>
                      <p mix={mediaTitleStyle} title={file.name}>
                        {file.name}
                      </p>
                      <p mix={mediaMetaStyle}>{meta}</p>
                      {tagFooter}
                    </div>
                  </a>
                );
              })}
            </div>
          ) : null}

          {hasMore ? (
            <div
              key={`sentinel-${offset}-${Boolean(request)}-${error}`}
              mix={[
                sentinelStyle,
                ref((element, signal) => {
                  if (
                    request ||
                    error ||
                    typeof IntersectionObserver === "undefined"
                  ) {
                    return;
                  }
                  const observer = new IntersectionObserver(
                    (entries) => {
                      if (entries.some((entry) => entry.isIntersecting)) {
                        void loadMore();
                      }
                    },
                    { rootMargin: "300px" },
                  );
                  observer.observe(element);
                  signal.addEventListener("abort", () => observer.disconnect());
                }),
              ]}
            >
              <p role="status" mix={statusTextStyle}>
                {request
                  ? "Loading more files..."
                  : error
                    ? "Could not load more files."
                    : `Showing ${offset.toLocaleString()} of ${total.toLocaleString()} files`}
              </p>
              <UiButton
                type="button"
                disabled={Boolean(request)}
                mix={on("click", () => {
                  void loadMore();
                })}
              >
                {error ? "Retry" : "Load more"}
              </UiButton>
            </div>
          ) : null}
        </div>
      );
    };
  },
);
