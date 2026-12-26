import {
  Badge as UiBadge,
  BreadcrumbItem as Crumb,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  Breadcrumbs as UiBreadcrumbs,
  BreadcrumbSeparator,
  Button as UiButton,
  ButtonLink as UiButtonLink,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Field,
  Heading,
  Input,
  NavigationMenu,
  NavigationMenuLink,
  Notice,
  Text,
  Textarea,
} from "@harrhy/ui/native";
import { space } from "@harrhy/ui/styles";
import { displayStyles } from "@harrhy/ui/theme";
import { css, type Handle, type RemixNode } from "remix/component";
import { SocialMeta } from "../social-meta.tsx";
import type {
  ArtbinFileRow,
  ArtbinFileWithTags,
  ArtbinStats,
  ArtbinTagRow,
} from "../../orbs/artbin/store.ts";
import { DomainSwitcher } from "../domain-switcher.tsx";
import {
  adminBadgeStyle,
  alertStyle,
  documentStyle,
  errorAlertStyle,
  smallButtonStyle,
  successAlertStyle,
  theme,
  visuallyHiddenStyle,
} from "./styles.ts";

export type Tone = "neutral" | "info" | "success" | "warning" | "danger";
export type ButtonVariant = "default" | "primary" | "danger";
export type ButtonSize = "default" | "small";

export type BrowseViewMode =
  | "folders"
  | "all"
  | "textures"
  | "models"
  | "sounds"
  | "maps"
  | "other";

export interface ArtbinViewer {
  readonly did: string;
  readonly handle: string;
  readonly shortHandle: string;
  readonly isOperator: boolean;
}

function encodePathSegments(rawPath: string): string {
  return rawPath
    .replace(/^\/+|\/+$/g, "")
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

export function folderHref(slug: string): string {
  return `/folder/${encodePathSegments(slug)}`;
}

export function folderPreviewHref(slug: string): string {
  return `/folder-preview/${encodePathSegments(slug)}`;
}

export function folderDownloadHref(slug: string): string {
  return `/folder-download/${encodePathSegments(slug)}`;
}

export function wadTextureHref(fileId: string, textureName: string): string {
  return `/api/wad-texture/${encodeURIComponent(fileId)}/${encodeURIComponent(textureName)}`;
}

export function isDecodedGameTexture(
  file: Pick<ArtbinFileRow, "name" | "has_preview">,
): boolean {
  if (file.has_preview) return false;
  const lower = file.name.toLowerCase();
  return lower.endsWith(".tga") || lower.endsWith(".wal");
}

export function fileHref(path: string): string {
  return `/file/${encodePathSegments(path)}`;
}

export function mediaFileHref(
  file: Pick<ArtbinFileRow, "id" | "name">,
  options: { preview?: boolean; thumbnail?: boolean; decode?: boolean } = {},
): string {
  const base = `/media/${encodeURIComponent(file.id)}/${encodeURIComponent(file.name)}`;
  if (options.thumbnail) return `${base}?thumbnail=1`;
  if (options.preview) return `${base}?preview=1`;
  if (options.decode) return `${base}?decode=1`;
  return base;
}

export function filePreviewImageSrc(
  file: Pick<ArtbinFileRow, "id" | "name" | "kind" | "has_preview"> & {
    readonly mime_type?: string;
  },
): string | undefined {
  if (file.has_preview) {
    const isMap = file.kind === "map" || /\.bsp$/i.test(file.name);
    return mediaFileHref(file, isMap ? { thumbnail: true } : { preview: true });
  }
  if (isDecodedGameTexture(file)) {
    return mediaFileHref(file, { decode: true });
  }
  if (file.mime_type) {
    const mime = file.mime_type.split(";")[0]?.trim().toLowerCase() ?? "";
    if (WEB_IMAGE_MIMES.has(mime)) {
      return mediaFileHref(file);
    }
  } else if (file.kind === "texture") {
    return mediaFileHref(file);
  }
  return undefined;
}

export function fileOgImageHref(
  file: Pick<
    ArtbinFileRow,
    "id" | "name" | "kind" | "mime_type" | "has_preview"
  >,
): string {
  if (file.has_preview) {
    const isMap = file.kind === "map" || /\.bsp$/i.test(file.name);
    return mediaFileHref(file, isMap ? { thumbnail: true } : { preview: true });
  }
  if (isDecodedGameTexture(file)) {
    return mediaFileHref(file, { decode: true });
  }
  const mime = file.mime_type.split(";")[0]?.trim().toLowerCase() ?? "";
  if (WEB_IMAGE_MIMES.has(mime) && mime !== "image/svg+xml") {
    return mediaFileHref(file, { thumbnail: true });
  }
  return "/og.png";
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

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

export function isWebRenderableImage(
  file: Pick<ArtbinFileRow, "kind" | "mime_type" | "has_preview">,
): boolean {
  if (file.has_preview) return true;
  const mime = file.mime_type.split(";")[0]?.trim().toLowerCase() ?? "";
  return WEB_IMAGE_MIMES.has(mime);
}

export function isPixelatedTexture(
  file: Pick<ArtbinFileRow, "kind" | "width" | "height">,
): boolean {
  if (file.kind !== "texture") return false;
  if (!file.width || !file.height) return true;
  return file.width <= 512 && file.height <= 512;
}

export function isWebPlayableAudio(
  file: Pick<ArtbinFileRow, "kind" | "name" | "mime_type">,
): boolean {
  if (file.kind !== "audio" && !file.mime_type.startsWith("audio/")) {
    return false;
  }
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return WEB_AUDIO_EXTENSIONS.has(ext);
}

export function fileKindPlaceholder(kind: string | null | undefined): string {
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

export interface ArtbinDocumentProps {
  title?: string;
  description?: string;
  ogImage?: string;
  head?: RemixNode;
  children?: RemixNode;
}

export function ArtbinDocument(handle: Handle<ArtbinDocumentProps>) {
  return () => {
    const {
      title = "artbin: game texture and asset archive",
      description = "Curated archive of textures, 3D models, Quake/GoldSrc/Source BSP maps, sounds, and early-web graphics.",
      ogImage = "/og.png",
      head,
      children,
    } = handle.props;
    return (
      <html lang="en" mix={documentStyle}>
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <link rel="icon" type="image/png" href="/favicon.png" />
          <title>{title}</title>
          <SocialMeta
            title={title}
            description={description}
            image={ogImage}
            card={ogImage === "/og.png" ? "summary" : "summary_large_image"}
          />
          <link rel="stylesheet" href="/assets/hui/fonts.css" />
          {head}
        </head>
        <body>
          {children}
          <script type="module" src="/assets/harbour-client.js" />
          <script type="module" src="/assets/artbin-client.js" />
        </body>
      </html>
    );
  };
}

const headerBarStyle = css({
  alignItems: "center",
  backgroundColor: theme.color.background,
  borderBottom: `1px solid ${theme.color.borderLight}`,
  display: "flex",
  minHeight: "3rem",
  gap: space(1.5),
  flexWrap: "wrap",
  paddingBlock: space(1),
  justifyContent: "space-between",
  paddingInline: space(2),
  position: "sticky",
  top: 0,
  zIndex: 100,
});

const brandLinkStyle = css({
  color: theme.color.text,
  fontSize: "1.125rem",
  letterSpacing: "0.025em",
  textDecoration: "none",
  "&:hover": { textDecoration: "none" },
});

const navStyle = css({
  alignItems: "center",
  display: "flex",
  flexWrap: "wrap",
  gap: space(2),
  "@media (max-width: 640px)": { gap: space(1) },
});

const navLinkStyle = css({
  color: theme.color.muted,
  fontSize: "0.875rem",
  textDecoration: "none",
  "&:hover": { color: theme.color.text, textDecoration: "none" },
});

const inlineFormStyle = css({
  display: "inline-flex",
  margin: 0,
});

const navButtonStyle = css({
  background: "none",
  border: "none",
  color: theme.color.muted,
  cursor: "pointer",
  fontSize: "0.875rem",
  padding: 0,
  "&:hover": { color: theme.color.text, textDecoration: "underline" },
});

export interface ArtbinHeaderProps {
  viewer?: ArtbinViewer | null;
  requestUrl?: URL | string;
  authOrigin?: string;
}

function buildLoginHref(requestUrl?: URL | string): string {
  if (!requestUrl) return "/login";
  try {
    const parsed =
      typeof requestUrl === "string" ? new URL(requestUrl) : requestUrl;
    const rel = `${parsed.pathname}${parsed.search}`;
    if (!rel || rel === "/") return "/login";
    return `/login?returnTo=${encodeURIComponent(rel)}`;
  } catch {
    return "/login";
  }
}

export function ArtbinHeader(handle: Handle<ArtbinHeaderProps>) {
  return () => {
    const { viewer, requestUrl, authOrigin } = handle.props;
    const isOperator = Boolean(viewer?.isOperator);
    const loginHref = buildLoginHref(requestUrl);

    return (
      <header mix={headerBarStyle}>
        {isOperator ? (
          <DomainSwitcher
            currentId="hub:artbin"
            requestUrl={requestUrl ?? "https://artbin.harrhy.xyz/"}
            enabled={isOperator}
            homeHref="/"
          />
        ) : (
          <a href="/" mix={[brandLinkStyle, displayStyles]}>
            artbin
          </a>
        )}
        <nav mix={navStyle} aria-label="Main navigation">
          <a href="/folders" mix={navLinkStyle}>
            folders
          </a>
          {viewer ? (
            <>
              {authOrigin ? (
                <a href={authOrigin} data-rmx-document="" mix={navLinkStyle}>
                  @{viewer.shortHandle}
                </a>
              ) : (
                <span mix={navLinkStyle}>@{viewer.shortHandle}</span>
              )}
              {viewer.isOperator ? (
                <span mix={adminBadgeStyle}>operator</span>
              ) : null}
              <form
                method="post"
                action="/logout"
                data-rmx-document=""
                mix={inlineFormStyle}
              >
                <button type="submit" mix={navButtonStyle}>
                  logout
                </button>
              </form>
            </>
          ) : (
            <a href={loginHref} data-rmx-document="" mix={navLinkStyle}>
              login
            </a>
          )}
        </nav>
      </header>
    );
  };
}

const mediaCardRootStyle = css({
  background: theme.color.background,
  border: `1px solid ${theme.color.borderLight}`,
  color: "inherit",
  display: "block",
  overflow: "hidden",
  textDecoration: "none",
  transition: "border-color 150ms",
  "&:hover": { borderColor: theme.color.border, textDecoration: "none" },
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

const coverStyle = css({ objectFit: "cover" });
const containStyle = css({ objectFit: "contain" });
const pixelatedImageStyle = css({ imageRendering: "pixelated" });

const mediaPlaceholderStyle = css({
  color: theme.color.borderLight,
  fontSize: "3rem",
});

const mediaCaptionStyle = css({
  borderTop: `1px solid ${theme.color.borderLight}`,
  padding: "0.5rem 0.75rem",
});

const mediaTitleStyle = css({
  fontWeight: 500,
  margin: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const mediaTitleLinkStyle = css({
  color: "inherit",
  textDecoration: "none",
  "&:hover": { textDecoration: "underline" },
});

const mediaMetaStyle = css({
  color: theme.color.muted,
  fontSize: "0.75rem",
  margin: "0.25rem 0 0",
});

export interface MediaCardProps {
  href?: string;
  titleHref?: string;
  imageSrc?: string;
  imageAlt?: string;
  imageFit?: "cover" | "contain";
  imageRendering?: "auto" | "pixelated";
  placeholder?: string;
  preview?: RemixNode;
  title: string;
  meta?: string;
  footer?: RemixNode;
}

function renderMediaCardContents(props: MediaCardProps) {
  return (
    <>
      <div mix={mediaPreviewStyle}>
        {props.preview ??
          (props.imageSrc ? (
            <img
              src={props.imageSrc}
              alt={props.imageAlt ?? ""}
              loading="lazy"
              mix={[
                mediaImageStyle,
                props.imageFit === "contain" ? containStyle : coverStyle,
                props.imageRendering === "pixelated"
                  ? pixelatedImageStyle
                  : undefined,
              ]}
            />
          ) : (
            <span aria-hidden="true" mix={mediaPlaceholderStyle}>
              {props.placeholder ?? "📁"}
            </span>
          ))}
      </div>
      <div mix={mediaCaptionStyle}>
        <p mix={mediaTitleStyle} title={props.title}>
          {props.titleHref ? (
            <a href={props.titleHref} mix={mediaTitleLinkStyle}>
              {props.title}
            </a>
          ) : (
            props.title
          )}
        </p>
        {props.meta ? <p mix={mediaMetaStyle}>{props.meta}</p> : null}
        {props.footer}
      </div>
    </>
  );
}

const folderCollageGridStyle = css({
  display: "grid",
  gap: "1px",
  gridTemplateColumns: "1fr 1fr",
  gridTemplateRows: "1fr 1fr",
  height: "100%",
  width: "100%",
  background: theme.color.borderLight,
});

const folderCollageCellStyle = css({
  background: theme.color.hover,
  height: "100%",
  overflow: "hidden",
  width: "100%",
});

const folderCollageImgStyle = css({
  display: "block",
  height: "100%",
  objectFit: "cover",
  width: "100%",
});

export interface FolderCollagePreviewProps {
  files: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly kind: string;
    readonly has_preview: number;
  }>;
}

export function FolderCollagePreview(
  handle: Handle<FolderCollagePreviewProps>,
) {
  return () => {
    const items = handle.props.files.slice(0, 4);
    return (
      <div mix={folderCollageGridStyle}>
        {items.map((item) => {
          const src =
            filePreviewImageSrc(item) ??
            mediaFileHref(item, { preview: Boolean(item.has_preview) });
          return (
            <div key={item.id} mix={folderCollageCellStyle}>
              <img
                src={src}
                alt=""
                loading="lazy"
                mix={[
                  folderCollageImgStyle,
                  item.kind === "texture" ? pixelatedImageStyle : undefined,
                ]}
              />
            </div>
          );
        })}
      </div>
    );
  };
}

export interface ArtbinIslandProps {
  name: "bsp-viewer" | "model-viewer" | "infinite-files";
  props: Record<string, unknown>;
}

const islandHostStyle = css({ width: "100%" });

export function ArtbinIsland(handle: Handle<ArtbinIslandProps>) {
  return () => (
    <div
      data-artbin-island={handle.props.name}
      data-props={JSON.stringify(handle.props.props)}
      mix={islandHostStyle}
    />
  );
}

export function MediaCard(handle: Handle<MediaCardProps>) {
  return () =>
    handle.props.href ? (
      <a href={handle.props.href} mix={mediaCardRootStyle}>
        {renderMediaCardContents(handle.props)}
      </a>
    ) : (
      <div mix={mediaCardRootStyle}>
        {renderMediaCardContents(handle.props)}
      </div>
    );
}

const tabsNavStyle = css({ marginBottom: space(2) });
const tabCountStyle = css({
  color: theme.color.muted,
  fontSize: "0.75rem",
  marginLeft: space(0.75),
});

const BROWSE_TABS: ReadonlyArray<{ id: BrowseViewMode; label: string }> = [
  { id: "folders", label: "Folders" },
  { id: "all", label: "All files" },
  { id: "textures", label: "Textures" },
  { id: "models", label: "Models" },
  { id: "sounds", label: "Sounds" },
  { id: "maps", label: "Maps" },
  { id: "other", label: "Other" },
];

export interface BrowseTabsProps {
  baseUrl: string;
  currentView: BrowseViewMode;
  counts: Pick<
    ArtbinStats,
    "folders" | "all" | "textures" | "models" | "sounds" | "maps" | "other"
  >;
}

export function BrowseTabs(handle: Handle<BrowseTabsProps>) {
  return () => {
    const { baseUrl, currentView, counts } = handle.props;
    return (
      <NavigationMenu mix={tabsNavStyle} aria-label="Browse by type">
        {BROWSE_TABS.map((tab) => {
          const href =
            tab.id === "folders" ? baseUrl : `${baseUrl}?view=${tab.id}`;
          return (
            <NavigationMenuLink
              key={tab.id}
              href={href}
              aria-current={tab.id === currentView ? "page" : undefined}
            >
              {tab.label}
              <span mix={tabCountStyle}>{counts[tab.id]}</span>
            </NavigationMenuLink>
          );
        })}
      </NavigationMenu>
    );
  };
}

const searchFormStyle = css({
  alignItems: "center",
  display: "flex",
  flexWrap: "wrap",
  gap: space(1),
  marginBottom: space(2),
  "& select": {
    backgroundColor: theme.color.background,
    border: `1px solid ${theme.color.border}`,
    color: theme.color.text,
    minHeight: "2.25rem",
    minWidth: "130px",
    padding: `${space(0.5)} ${space(1)}`,
  },
  "& select:focus-visible": {
    outline: `2px solid ${theme.color.text}`,
    outlineOffset: "2px",
  },
});

const searchGroupStyle = css({
  display: "flex",
  flex: "1",
  gap: space(1),
  maxWidth: "420px",
  minWidth: "200px",
});

const fillStyle = css({ flex: "1" });

export interface SearchBarProps {
  action: string;
  currentView: BrowseViewMode;
  currentQuery: string;
  currentTag: string | null;
  tags: ReadonlyArray<Pick<ArtbinTagRow, "id" | "name" | "slug">>;
}

export function SearchBar(handle: Handle<SearchBarProps>) {
  return () => {
    const { action, currentView, currentQuery, currentTag, tags } =
      handle.props;
    const effectiveView = currentView === "folders" ? "all" : currentView;
    const clearHref =
      currentView === "folders"
        ? action
        : `${action}?view=${encodeURIComponent(currentView)}`;

    return (
      <form method="get" action={action} mix={searchFormStyle}>
        <input type="hidden" name="view" value={effectiveView} />
        <div mix={searchGroupStyle}>
          <label mix={visuallyHiddenStyle} htmlFor="browse-search">
            Search archive
          </label>
          <Input
            id="browse-search"
            type="search"
            name="q"
            value={currentQuery}
            placeholder={
              currentView === "folders"
                ? "Search all files..."
                : `Search ${currentView}...`
            }
            mix={fillStyle}
          />
          <Button type="submit">Search</Button>
        </div>
        {tags.length > 0 ? (
          <>
            <label mix={visuallyHiddenStyle} htmlFor="browse-tag">
              Filter by tag
            </label>
            <select id="browse-tag" name="tag">
              <option value="" selected={!currentTag}>
                All tags
              </option>
              {tags.map((tag) => (
                <option
                  key={tag.id}
                  value={tag.slug}
                  selected={currentTag === tag.slug}
                >
                  {tag.name}
                </option>
              ))}
            </select>
            <Button type="submit" size="small">
              Filter
            </Button>
          </>
        ) : null}
        {currentQuery || currentTag ? (
          <ButtonLink href={clearHref} size="small">
            Clear filters
          </ButtonLink>
        ) : null}
      </form>
    );
  };
}

const fileGridStyle = css({
  display: "grid",
  gap: space(1),
  gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))",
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

export interface FileGridProps {
  files: readonly ArtbinFileWithTags[];
  emptyTitle?: string;
  emptyDescription?: string;
}

export function FileGrid(handle: Handle<FileGridProps>) {
  return () => {
    const {
      files,
      emptyTitle = "No files found",
      emptyDescription = "Try another view or adjust the current filters.",
    } = handle.props;

    if (files.length === 0) {
      return <EmptyState title={emptyTitle} description={emptyDescription} />;
    }

    return (
      <div mix={fileGridStyle}>
        {files.map((file) => {
          const detailHref = fileHref(file.path);
          const metaParts = [
            file.kind,
            file.width && file.height
              ? `${file.width} × ${file.height}`
              : formatFileSize(file.size),
          ].filter(Boolean);
          const meta = metaParts.join(" · ");
          const tagFooter =
            file.tags.length > 0 ? (
              <div mix={cardTagRowStyle}>
                {file.tags.slice(0, 3).map((tag) => (
                  <Badge key={tag.id}>{tag.name}</Badge>
                ))}
              </div>
            ) : null;

          if (isWebPlayableAudio(file)) {
            return (
              <MediaCard
                key={file.id}
                title={file.name}
                titleHref={detailHref}
                meta={meta}
                footer={tagFooter}
                preview={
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
                }
              />
            );
          }

          const imageSrc = filePreviewImageSrc(file);
          const pixelated = isPixelatedTexture(file);
          return (
            <MediaCard
              key={file.id}
              href={detailHref}
              imageSrc={imageSrc}
              imageAlt={file.name}
              imageFit={pixelated ? "contain" : "cover"}
              imageRendering={pixelated ? "pixelated" : "auto"}
              placeholder={fileKindPlaceholder(file.kind)}
              title={file.name}
              meta={meta}
              footer={tagFooter}
            />
          );
        })}
      </div>
    );
  };
}

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

const breadcrumbsStyle = css({ marginBottom: space(2) });

export function Breadcrumbs(
  handle: Handle<{ items: readonly BreadcrumbItem[]; label?: string }>,
) {
  return () => (
    <UiBreadcrumbs
      aria-label={handle.props.label ?? "Breadcrumb"}
      mix={breadcrumbsStyle}
    >
      <BreadcrumbList>
        {handle.props.items.map((item, index) => (
          <Crumb key={`${index}-${item.label}`}>
            {index > 0 ? <BreadcrumbSeparator /> : null}
            {item.href ? (
              <BreadcrumbLink href={item.href}>{item.label}</BreadcrumbLink>
            ) : index === handle.props.items.length - 1 ? (
              <BreadcrumbPage>{item.label}</BreadcrumbPage>
            ) : (
              <span>{item.label}</span>
            )}
          </Crumb>
        ))}
      </BreadcrumbList>
    </UiBreadcrumbs>
  );
}

const blockStyle = css({
  display: "block",
  textAlign: "center",
  width: "100%",
});

const infoAlertStyle = css({ background: "#f0f6ff", borderColor: "#5b86b3" });
const warningAlertStyle = css({
  background: "#fff9e6",
  borderColor: "#b38b00",
});
const alertTitleStyle = css({ fontWeight: 500, margin: `0 0 ${space(0.5)}` });
const alertBodyStyle = css({ margin: 0 });

const badgeStyle = css({
  display: "inline-block",
  fontSize: "0.7rem",
  letterSpacing: "0.025em",
  padding: `${space(0.25)} ${space(0.75)}`,
  textTransform: "uppercase",
});
const neutralBadgeStyle = css({ background: "var(--hui-hover-surface)" });
const infoBadgeStyle = css({ background: "#d8eaff", color: "#174a7e" });
const successBadgeStyle = css({
  background: "var(--hui-success-surface)",
  color: "var(--hui-success)",
});
const warningBadgeStyle = css({ background: "#fff0bd", color: "#745900" });
const dangerBadgeStyle = css({
  background: "var(--hui-danger-surface)",
  color: "var(--hui-danger)",
});

const pageHeaderStyle = css({
  alignItems: "flex-start",
  borderBottom: `1px solid ${theme.color.borderLight}`,
  display: "flex",
  gap: space(2),
  justifyContent: "space-between",
  marginBottom: space(2.5),
  paddingBottom: space(1.5),
  "@media (max-width: 640px)": { flexDirection: "column" },
});
const headerCopyStyle = css({ minWidth: 0 });
const eyebrowStyle = css({
  color: theme.color.muted,
  fontSize: "0.7rem",
  letterSpacing: "0.08em",
  margin: `0 0 ${space(0.5)}`,
  textTransform: "uppercase",
});
const headerTitleStyle = css({
  fontSize: "1.25rem",
  fontWeight: "normal",
  margin: 0,
});
const headerDescriptionStyle = css({
  color: theme.color.muted,
  margin: `${space(0.75)} 0 0`,
  maxWidth: "48rem",
});
const headerActionsStyle = css({
  alignItems: "center",
  display: "flex",
  flexWrap: "wrap",
  gap: space(1),
});

const sectionHeaderStyle = css({
  alignItems: "baseline",
  display: "flex",
  gap: space(2),
  justifyContent: "space-between",
  marginBottom: space(1.5),
});
const sectionTitleStyle = css({
  color: theme.color.muted,
  fontSize: "0.875rem",
  fontWeight: 500,
  letterSpacing: "0.025em",
  margin: 0,
  textTransform: "uppercase",
});
const sectionDescriptionStyle = css({
  color: theme.color.muted,
  fontSize: "0.875rem",
  margin: `${space(0.5)} 0 0`,
});

const emptyStyle = css({
  border: `1px dashed ${theme.color.borderLight}`,
  color: theme.color.muted,
  padding: `${space(6)} ${space(2)}`,
  textAlign: "center",
});
const emptyTitleStyle = css({
  color: theme.color.text,
  fontWeight: 500,
  margin: `0 0 ${space(0.5)}`,
});
const emptyBodyStyle = css({ margin: 0 });
const emptyActionStyle = css({ marginTop: space(2) });

const fullWidthControlStyle = css({ width: "100%" });
const monoControlStyle = css({ fontFamily: theme.font.mono });
const requiredStyle = css({
  color: theme.color.danger,
  marginLeft: space(0.5),
});

const detailGridStyle = css({
  columnGap: space(2.5),
  display: "grid",
  fontSize: "0.875rem",
  gridTemplateColumns: "max-content 1fr",
  margin: 0,
  rowGap: space(1),
});
const detailLabelStyle = css({ color: theme.color.muted });
const detailValueStyle = css({ margin: 0, overflowWrap: "anywhere" });

export function Button(
  handle: Handle<{
    children?: RemixNode;
    type?: "button" | "submit" | "reset";
    variant?: ButtonVariant;
    size?: ButtonSize;
    block?: boolean;
    disabled?: boolean;
    name?: string;
    value?: string;
    title?: string;
  }>,
) {
  return () => {
    const {
      children,
      type = "button",
      variant = "default",
      size = "default",
      block = false,
      disabled,
      name,
      value,
      title,
    } = handle.props;
    return (
      <UiButton
        variant={variant === "default" ? "secondary" : variant}
        type={type}
        disabled={disabled}
        name={name}
        value={value}
        title={title}
        mix={[
          size === "small" ? smallButtonStyle : undefined,
          block ? blockStyle : undefined,
        ]}
      >
        {children}
      </UiButton>
    );
  };
}

export function ButtonLink(
  handle: Handle<{
    href: string;
    children?: RemixNode;
    variant?: ButtonVariant;
    size?: ButtonSize;
    block?: boolean;
    download?: boolean | string;
    target?: string;
    rel?: string;
    title?: string;
    document?: boolean;
  }>,
) {
  return () => {
    const {
      href,
      children,
      variant = "default",
      size = "default",
      block = false,
      download,
      target,
      rel,
      title,
      document = false,
    } = handle.props;
    return (
      <UiButtonLink
        variant={variant === "default" ? "secondary" : variant}
        href={href}
        download={download}
        target={target}
        rel={rel}
        title={title}
        data-rmx-document={document ? "" : undefined}
        mix={[
          size === "small" ? smallButtonStyle : undefined,
          block ? blockStyle : undefined,
        ]}
      >
        {children}
      </UiButtonLink>
    );
  };
}

export function Alert(
  handle: Handle<{ children?: RemixNode; title?: string; tone?: Tone }>,
) {
  return () => {
    const { children, title, tone = "neutral" } = handle.props;
    return (
      <Notice
        tone={tone === "danger" || tone === "success" ? tone : "neutral"}
        role={tone === "danger" ? "alert" : "status"}
        mix={[
          alertStyle,
          tone === "danger" ? errorAlertStyle : undefined,
          tone === "success" ? successAlertStyle : undefined,
          tone === "info" ? infoAlertStyle : undefined,
          tone === "warning" ? warningAlertStyle : undefined,
        ]}
      >
        {title ? <p mix={alertTitleStyle}>{title}</p> : null}
        <div mix={alertBodyStyle}>{children}</div>
      </Notice>
    );
  };
}

export function Badge(handle: Handle<{ children?: RemixNode; tone?: Tone }>) {
  return () => {
    const { children, tone = "neutral" } = handle.props;
    return (
      <UiBadge
        mix={[
          badgeStyle,
          tone === "neutral" ? neutralBadgeStyle : undefined,
          tone === "info" ? infoBadgeStyle : undefined,
          tone === "success" ? successBadgeStyle : undefined,
          tone === "warning" ? warningBadgeStyle : undefined,
          tone === "danger" ? dangerBadgeStyle : undefined,
        ]}
      >
        {children}
      </UiBadge>
    );
  };
}

export function PageHeader(
  handle: Handle<{
    title: string;
    eyebrow?: string;
    description?: string;
    actions?: RemixNode;
  }>,
) {
  return () => {
    const { title, eyebrow, description, actions } = handle.props;
    return (
      <header mix={pageHeaderStyle}>
        <div mix={headerCopyStyle}>
          {eyebrow ? <p mix={eyebrowStyle}>{eyebrow}</p> : null}
          <Heading level={1} mix={headerTitleStyle}>
            {title}
          </Heading>
          {description ? (
            <p mix={headerDescriptionStyle}>{description}</p>
          ) : null}
        </div>
        {actions ? <div mix={headerActionsStyle}>{actions}</div> : null}
      </header>
    );
  };
}

export function SectionHeader(
  handle: Handle<{ title: string; description?: string; actions?: RemixNode }>,
) {
  return () => {
    const { title, description, actions } = handle.props;
    return (
      <header mix={sectionHeaderStyle}>
        <div>
          <Heading mix={sectionTitleStyle}>{title}</Heading>
          {description ? (
            <p mix={sectionDescriptionStyle}>{description}</p>
          ) : null}
        </div>
        {actions ? <div mix={headerActionsStyle}>{actions}</div> : null}
      </header>
    );
  };
}

export function EmptyState(
  handle: Handle<{ title: string; description?: string; action?: RemixNode }>,
) {
  return () => {
    const { title, description, action } = handle.props;
    return (
      <div mix={emptyStyle}>
        <Text mix={emptyTitleStyle}>{title}</Text>
        {description ? (
          <Text tone="muted" mix={emptyBodyStyle}>
            {description}
          </Text>
        ) : null}
        {action ? <div mix={emptyActionStyle}>{action}</div> : null}
      </div>
    );
  };
}

export function FormField(
  handle: Handle<{
    label: string;
    htmlFor?: string;
    hint?: string;
    error?: string;
    required?: boolean;
    children?: RemixNode;
  }>,
) {
  return () => {
    const { label, htmlFor, hint, error, required, children } = handle.props;
    return (
      <Field
        id={htmlFor ?? `${handle.id}-control`}
        label={
          <>
            {label}
            {required ? (
              <span aria-hidden="true" mix={requiredStyle}>
                *
              </span>
            ) : null}
          </>
        }
        description={hint}
        error={error ? <span role="alert">{error}</span> : undefined}
      >
        {children}
      </Field>
    );
  };
}

export function TextInput(
  handle: Handle<{
    id?: string;
    name?: string;
    value?: string;
    placeholder?: string;
    required?: boolean;
    disabled?: boolean;
    readOnly?: boolean;
    fullWidth?: boolean;
    mono?: boolean;
  }>,
) {
  return () => (
    <Input
      id={handle.props.id}
      name={handle.props.name}
      type="text"
      value={handle.props.value}
      placeholder={handle.props.placeholder}
      required={handle.props.required}
      disabled={handle.props.disabled}
      readOnly={handle.props.readOnly}
      mix={[
        handle.props.fullWidth ? fullWidthControlStyle : undefined,
        handle.props.mono ? monoControlStyle : undefined,
      ]}
    />
  );
}

export function TextArea(
  handle: Handle<{
    id?: string;
    name?: string;
    value?: string;
    placeholder?: string;
    rows?: number;
    required?: boolean;
    disabled?: boolean;
    readOnly?: boolean;
    fullWidth?: boolean;
    mono?: boolean;
  }>,
) {
  return () => (
    <Textarea
      id={handle.props.id}
      name={handle.props.name}
      value={handle.props.value}
      placeholder={handle.props.placeholder}
      rows={handle.props.rows}
      required={handle.props.required}
      disabled={handle.props.disabled}
      readOnly={handle.props.readOnly}
      mix={[
        handle.props.fullWidth ? fullWidthControlStyle : undefined,
        handle.props.mono ? monoControlStyle : undefined,
      ]}
    />
  );
}

export function DetailList(handle: Handle<{ children?: RemixNode }>) {
  return () => <dl mix={detailGridStyle}>{handle.props.children}</dl>;
}

export function Detail(
  handle: Handle<{ label: string; children?: RemixNode }>,
) {
  return () => (
    <>
      <dt mix={detailLabelStyle}>{handle.props.label}</dt>
      <dd mix={detailValueStyle}>{handle.props.children}</dd>
    </>
  );
}

export function Disclosure(
  handle: Handle<{ summary: string; children?: RemixNode; open?: boolean }>,
) {
  return () => (
    <Collapsible open={handle.props.open}>
      <CollapsibleTrigger>{handle.props.summary}</CollapsibleTrigger>
      <CollapsibleContent>{handle.props.children}</CollapsibleContent>
    </Collapsible>
  );
}
