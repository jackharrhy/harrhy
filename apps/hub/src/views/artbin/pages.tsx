import { CodeBlock } from "@harrhy/ui/code";
import { Input } from "@harrhy/ui/native";
import { space } from "@harrhy/ui/styles";
import { css, type Handle } from "remix/component";
import { BspViewer } from "../../client/artbin/bsp-viewer.tsx";
import { InfiniteFiles } from "../../client/artbin/infinite-files.tsx";
import { ModelViewer } from "../../client/artbin/model-viewer.tsx";
import type {
  BspViewerProps,
  ModelViewerProps,
} from "../../shared/artbin-viewer-types.ts";
import { CopyButtonIsland } from "../../client/ui-islands.tsx";
import type {
  ArtbinBreadcrumb,
  ArtbinFileDetail,
  ArtbinFileWithTags,
  ArtbinFolderDetail,
  ArtbinFolderWithCounts,
  ArtbinStats,
  ArtbinTagWithCount,
} from "../../orbs/artbin/store.ts";
import {
  Alert,
  ArtbinDocument,
  ArtbinHeader,
  Badge,
  Breadcrumbs,
  BrowseTabs,
  Button,
  ButtonLink,
  Detail,
  DetailList,
  Disclosure,
  EmptyState,
  FileGrid,
  fileHref,
  fileKindPlaceholder,
  fileOgImageHref,
  filePreviewImageSrc,
  FolderCollagePreview,
  folderDownloadHref,
  folderHref,
  folderPreviewHref,
  formatFileSize,
  FormField,
  isDecodedGameTexture,
  isPixelatedTexture,
  isWebPlayableAudio,
  isWebRenderableImage,
  MediaCard,
  mediaFileHref,
  PageHeader,
  SearchBar,
  SectionHeader,
  TextArea,
  TextInput,
  type ArtbinViewer,
  type BrowseViewMode,
} from "./chrome.tsx";
import {
  cardStyle,
  monoTextStyle,
  mutedTextStyle,
  narrowPageStyle,
  pageStyle,
  theme,
  visuallyHiddenStyle,
} from "./styles.ts";

const tabsRowStyle = css({
  alignItems: "center",
  display: "flex",
  flexWrap: "wrap",
  gap: space(2),
  justifyContent: "space-between",
});

const foldersGridStyle = css({
  display: "grid",
  gap: space(1),
  gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))",
});

const operatorPanelStyle = css({
  background: theme.color.hover,
  border: `1px solid ${theme.color.borderLight}`,
  marginBottom: space(2.5),
  padding: space(1.5),
});

const operatorFormsGridStyle = css({
  display: "grid",
  gap: space(2),
  gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
  marginTop: space(1.5),
});

const formStackStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: space(1.25),
});

const inlineActionsStyle = css({
  alignItems: "center",
  display: "flex",
  flexWrap: "wrap",
  gap: space(1),
});

const sectionBlockStyle = css({
  marginBottom: space(3.5),
});

const paginationRowStyle = css({
  alignItems: "center",
  borderTop: `1px solid ${theme.color.borderLight}`,
  display: "flex",
  fontSize: "0.875rem",
  gap: space(1.5),
  justifyContent: "space-between",
  marginTop: space(2.5),
  paddingTop: space(1.5),
});

const luckyFormStyle = css({
  display: "inline-flex",
  margin: 0,
});

const luckyBarStyle = css({
  alignItems: "center",
  background: theme.color.hover,
  border: `1px solid ${theme.color.borderLight}`,
  display: "flex",
  flexWrap: "wrap",
  fontSize: "0.875rem",
  gap: space(1.5),
  justifyContent: "space-between",
  marginBottom: space(2),
  padding: `${space(1)} ${space(1.5)}`,
});

const fileDetailGridStyle = css({
  display: "grid",
  gap: space(3),
  gridTemplateColumns: "minmax(0, 1fr) 340px",
  "@media (max-width: 820px)": { gridTemplateColumns: "minmax(0, 1fr)" },
});

const previewStageStyle = css({
  alignItems: "center",
  background: "#fafafa",
  border: `1px solid ${theme.color.borderLight}`,
  display: "flex",
  justifyContent: "center",
  minHeight: "340px",
  minWidth: 0,
  padding: space(2),
});

const fullBleedStageStyle = css({
  alignItems: "stretch",
  background: "#fafafa",
  border: `1px solid ${theme.color.borderLight}`,
  display: "flex",
  justifyContent: "center",
  minHeight: "420px",
  minWidth: 0,
  padding: 0,
});

const textPreviewWrapStyle = css({
  alignSelf: "stretch",
  minWidth: 0,
  width: "100%",
});

const selectWrapStyle = css({
  width: "100%",
  "& select": {
    backgroundColor: theme.color.background,
    border: `1px solid ${theme.color.border}`,
    color: theme.color.text,
    fontSize: "0.875rem",
    minHeight: "2.25rem",
    padding: `${space(0.5)} ${space(0.75)}`,
    width: "100%",
  },
  "& select:focus-visible": {
    outline: `2px solid ${theme.color.text}`,
    outlineOffset: "2px",
  },
});

const folderSearchFormStyle = css({
  alignItems: "center",
  display: "flex",
  flexWrap: "wrap",
  gap: space(1),
  marginBottom: space(2.5),
});

const folderSearchGroupStyle = css({
  display: "flex",
  flex: "1",
  gap: space(1),
  maxWidth: "420px",
  minWidth: "200px",
});

const dangerZoneWrapStyle = css({
  borderTop: `1px solid ${theme.color.borderLight}`,
  marginTop: space(1.5),
  paddingTop: space(1.25),
});

const warningListStyle = css({
  background: theme.color.background,
  border: `1px solid ${theme.color.borderLight}`,
  fontSize: "0.8125rem",
  margin: `${space(0.75)} 0 0`,
  padding: `${space(1)} ${space(1.25)} ${space(1)} ${space(3)}`,
});

const relatedTexturesSectionStyle = css({
  borderTop: `1px solid ${theme.color.borderLight}`,
  marginTop: space(2),
  paddingTop: space(1.5),
});

const relatedTexturesListStyle = css({
  fontSize: "0.8125rem",
  margin: `${space(0.75)} 0 0`,
  overflowWrap: "anywhere",
  paddingLeft: space(2.5),
});

const COPY_DIRECT_BUTTON_STYLE =
  "display:block;font-size:0.75rem;padding:0.5rem 1rem;text-align:center;width:100%";

const detailImageStyle = css({
  display: "block",
  maxHeight: "640px",
  maxWidth: "100%",
  objectFit: "contain",
});

const detailPixelatedStyle = css({
  imageRendering: "pixelated",
});

const audioStageStyle = css({
  maxWidth: "460px",
  padding: space(4),
  textAlign: "center",
  width: "100%",
});

const largeIconStyle = css({
  fontSize: "3rem",
  lineHeight: 1,
  marginBottom: space(2),
});

const audioFullWidthStyle = css({
  minWidth: 0,
  width: "100%",
});

const fallbackCardStyle = css({
  background: theme.color.hover,
  padding: space(5),
  textAlign: "center",
});

const fallbackTitleStyle = css({
  fontWeight: 500,
  margin: `0 0 ${space(0.75)}`,
  textTransform: "capitalize",
});

const fallbackBodyStyle = css({
  color: theme.color.muted,
  fontSize: "0.875rem",
  margin: `0 0 ${space(2)}`,
});

const sidebarStyle = css({
  alignSelf: "start",
});

const fileTitleStyle = css({
  fontSize: "1.125rem",
  fontWeight: 500,
  margin: `0 0 ${space(2)}`,
  overflowWrap: "anywhere",
});

const capitalizeStyle = css({ textTransform: "capitalize" });
const smallCodeStyle = css({
  fontFamily: theme.font.mono,
  fontSize: "0.75rem",
  overflowWrap: "anywhere",
});

const tagsSectionStyle = css({
  borderTop: `1px solid ${theme.color.borderLight}`,
  marginTop: space(2),
  paddingTop: space(1.5),
});

const subheadingStyle = css({
  color: theme.color.muted,
  fontSize: "0.75rem",
  fontWeight: 500,
  letterSpacing: "0.05em",
  margin: `0 0 ${space(1)}`,
  textTransform: "uppercase",
});

const tagChipsWrapStyle = css({
  alignItems: "center",
  display: "flex",
  flexWrap: "wrap",
  gap: space(0.75),
});

const tagChipGroupStyle = css({
  alignItems: "center",
  background: "var(--hui-hover-surface)",
  border: `1px solid ${theme.color.borderLight}`,
  display: "inline-flex",
});

const tagChipLinkStyle = css({
  color: theme.color.text,
  fontSize: "0.75rem",
  letterSpacing: "0.025em",
  padding: `${space(0.25)} ${space(0.75)}`,
  textDecoration: "none",
  textTransform: "uppercase",
  "&:hover": { background: theme.color.background, textDecoration: "none" },
});

const tagRemoveButtonStyle = css({
  background: "none",
  border: "none",
  borderLeft: `1px solid ${theme.color.borderLight}`,
  color: theme.color.muted,
  cursor: "pointer",
  fontSize: "0.85rem",
  lineHeight: 1,
  padding: `${space(0.25)} ${space(0.5)}`,
  "&:hover": {
    background: "var(--hui-danger-surface)",
    color: theme.color.danger,
  },
});

const tagAddFormStyle = css({
  display: "flex",
  gap: space(0.75),
  marginTop: space(1.25),
});

const growStyle = css({ flex: "1", minWidth: 0 });

const sidebarActionsStyle = css({
  borderTop: `1px solid ${theme.color.borderLight}`,
  display: "flex",
  flexDirection: "column",
  gap: space(1),
  marginTop: space(2),
  paddingTop: space(1.5),
});

const fileInputStyle = css({
  border: `1px solid ${theme.color.border}`,
  backgroundColor: theme.color.background,
  padding: space(0.75),
  width: "100%",
});

function NoticeBanners(
  handle: Handle<{ notice?: string | null; error?: string | null }>,
) {
  return () => {
    const { notice, error } = handle.props;
    return (
      <>
        {error ? <Alert tone="danger">{error}</Alert> : null}
        {notice ? <Alert tone="success">{notice}</Alert> : null}
      </>
    );
  };
}

export interface ArtbinFoldersPageProps {
  viewer?: ArtbinViewer | null;
  requestUrl?: URL | string;
  authOrigin?: string;
  basePath?: "/" | "/folders";
  view: BrowseViewMode;
  query: string;
  tag: string | null;
  stats: ArtbinStats;
  folders: readonly ArtbinFolderWithCounts[];
  files: readonly ArtbinFileWithTags[];
  totalFiles: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  tags: readonly ArtbinTagWithCount[];
  notice?: string | null;
  error?: string | null;
  luckyScope?: string | null;
}

function browseViewToIslandFilter(view: BrowseViewMode): {
  kind?: string;
  kinds?: string[];
} {
  switch (view) {
    case "textures":
      return { kind: "texture" };
    case "models":
      return { kind: "model" };
    case "sounds":
      return { kind: "audio" };
    case "maps":
      return { kind: "map" };
    case "other":
      return { kinds: ["archive", "config", "other"] };
    default:
      return {};
  }
}

function buildBrowseHref(
  basePath: string,
  params: {
    view: BrowseViewMode;
    q?: string;
    tag?: string | null;
    offset?: number;
  },
): string {
  const sp = new URLSearchParams();
  if (params.view !== "folders") sp.set("view", params.view);
  if (params.q) sp.set("q", params.q);
  if (params.tag) sp.set("tag", params.tag);
  if (params.offset && params.offset > 0) {
    sp.set("offset", String(params.offset));
  }
  const qs = sp.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

export function ArtbinFoldersPage(handle: Handle<ArtbinFoldersPageProps>) {
  return () => {
    const {
      viewer,
      requestUrl,
      authOrigin,
      basePath = "/folders",
      view,
      query,
      tag,
      stats,
      folders,
      files,
      totalFiles,
      limit,
      offset,
      hasMore,
      tags,
      notice,
      error,
    } = handle.props;

    const isSearchingFiles =
      view !== "folders" || Boolean(query) || Boolean(tag);
    const summaryText =
      stats.all > 0
        ? `${stats.all.toLocaleString()} ${stats.all === 1 ? "asset" : "assets"} across ${stats.folders.toLocaleString()} ${stats.folders === 1 ? "folder" : "folders"} (${formatFileSize(stats.totalBytes)})`
        : "Explore game textures, 3D models, maps, and sounds across the archive.";

    return (
      <ArtbinDocument title="Browse - artbin">
        <ArtbinHeader
          viewer={viewer}
          requestUrl={requestUrl}
          authOrigin={authOrigin}
        />
        <main mix={pageStyle}>
          <NoticeBanners notice={notice} error={error} />

          <PageHeader
            title="Browse"
            description={summaryText}
            actions={
              stats.all > 0 ? (
                <form
                  method="post"
                  action="/api/lucky"
                  data-rmx-document=""
                  mix={luckyFormStyle}
                >
                  <Button type="submit">I&apos;m feeling lucky</Button>
                </form>
              ) : undefined
            }
          />

          {viewer?.isOperator ? (
            <div mix={operatorPanelStyle}>
              <Disclosure summary="New folder">
                <form
                  method="post"
                  action="/folders"
                  mix={[
                    formStackStyle,
                    css({ marginTop: space(1.5), maxWidth: "480px" }),
                  ]}
                >
                  <FormField
                    label="Folder name"
                    htmlFor="new-root-folder-name"
                    required
                  >
                    <TextInput
                      id="new-root-folder-name"
                      name="name"
                      placeholder="e.g. Quake Textures"
                      required
                      fullWidth
                    />
                  </FormField>
                  <FormField
                    label="Description"
                    htmlFor="new-root-folder-description"
                  >
                    <TextArea
                      id="new-root-folder-description"
                      name="description"
                      rows={2}
                      placeholder="Optional archive notes or provenance"
                      fullWidth
                    />
                  </FormField>
                  <div>
                    <Button type="submit" variant="primary">
                      Create folder
                    </Button>
                  </div>
                </form>
              </Disclosure>
            </div>
          ) : null}

          <div mix={tabsRowStyle}>
            <BrowseTabs baseUrl={basePath} currentView={view} counts={stats} />
          </div>

          <SearchBar
            action={basePath}
            currentView={view}
            currentQuery={query}
            currentTag={tag}
            tags={tags}
          />

          {!isSearchingFiles ? (
            folders.length === 0 ? (
              <EmptyState
                title="No folders yet"
                description={
                  viewer?.isOperator
                    ? "Create a folder above to start organizing assets."
                    : "No public asset folders have been published yet."
                }
              />
            ) : (
              <div mix={foldersGridStyle}>
                {folders.map((folder) => (
                  <MediaCard
                    key={folder.id}
                    href={folderHref(folder.slug)}
                    imageSrc={
                      folder.preview_path
                        ? folderPreviewHref(folder.slug)
                        : undefined
                    }
                    preview={
                      !folder.preview_path && folder.previewFiles.length > 0 ? (
                        <FolderCollagePreview files={folder.previewFiles} />
                      ) : undefined
                    }
                    imageAlt={`${folder.name} preview`}
                    placeholder="📁"
                    title={folder.name}
                    meta={`${folder.totalFileCount} ${folder.totalFileCount === 1 ? "file" : "files"}`}
                  />
                ))}
              </div>
            )
          ) : (
            <>
              <FileGrid files={files} />
              {hasMore ? (
                <InfiniteFiles
                  initialCount={offset + files.length}
                  total={totalFiles}
                  hasMore={hasMore}
                  limit={limit}
                  {...browseViewToIslandFilter(view)}
                  tag={tag ?? undefined}
                  q={query || undefined}
                />
              ) : null}
              {offset > 0 || hasMore ? (
                <div mix={paginationRowStyle}>
                  <span mix={mutedTextStyle}>
                    Showing {files.length === 0 ? 0 : offset + 1} to{" "}
                    {offset + files.length} of {totalFiles.toLocaleString()}
                  </span>
                  <div mix={inlineActionsStyle}>
                    {offset > 0 ? (
                      <ButtonLink
                        href={buildBrowseHref(basePath, {
                          view: view === "folders" ? "all" : view,
                          q: query,
                          tag,
                          offset: Math.max(0, offset - limit),
                        })}
                        size="small"
                      >
                        Previous
                      </ButtonLink>
                    ) : null}
                    {hasMore ? (
                      <ButtonLink
                        href={buildBrowseHref(basePath, {
                          view: view === "folders" ? "all" : view,
                          q: query,
                          tag,
                          offset: offset + limit,
                        })}
                        size="small"
                      >
                        Next
                      </ButtonLink>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </>
          )}
        </main>
      </ArtbinDocument>
    );
  };
}

const wadGalleryWrapStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: space(1),
  padding: space(1.5),
  width: "100%",
});

const wadGalleryGridStyle = css({
  display: "grid",
  gap: space(1),
  gridTemplateColumns: "repeat(auto-fill, minmax(120px, 1fr))",
});

const wadTileStyle = css({
  background: theme.color.background,
  border: `1px solid ${theme.color.borderLight}`,
  color: theme.color.text,
  display: "flex",
  flexDirection: "column",
  gap: space(0.5),
  padding: space(0.75),
  textDecoration: "none",
  "&:hover": {
    borderColor: theme.color.text,
  },
});

const wadTileImgStyle = css({
  aspectRatio: "1",
  background: theme.color.hover,
  display: "block",
  imageRendering: "pixelated",
  objectFit: "contain",
  width: "100%",
});

const wadTileLabelStyle = css({
  fontSize: "0.75rem",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

export interface ArtbinFolderPageProps {
  viewer?: ArtbinViewer | null;
  requestUrl?: URL | string;
  authOrigin?: string;
  detail: ArtbinFolderDetail;
  allFolders?: readonly ArtbinFolderWithCounts[];
  view?: BrowseViewMode;
  query?: string;
  tag?: string | null;
  files?: readonly ArtbinFileWithTags[];
  totalFiles?: number;
  limit?: number;
  offset?: number;
  hasMore?: boolean;
  notice?: string | null;
  error?: string | null;
  luckyScope?: string | null;
}

function buildFolderBreadcrumbs(
  breadcrumbs: readonly ArtbinBreadcrumb[],
  currentName: string,
) {
  const ancestors = breadcrumbs.slice(0, -1);
  return [
    { label: "Folders", href: "/folders" },
    ...ancestors.map((crumb) => ({
      label: crumb.name,
      href: folderHref(crumb.slug),
    })),
    { label: currentName },
  ];
}

export function ArtbinFolderPage(handle: Handle<ArtbinFolderPageProps>) {
  return () => {
    const {
      viewer,
      requestUrl,
      authOrigin,
      detail,
      allFolders = [],
      view = "folders",
      query = "",
      tag = null,
      files: overrideFiles,
      totalFiles: overrideTotalFiles,
      limit = 60,
      offset = 0,
      hasMore: overrideHasMore,
      notice,
      error,
    } = handle.props;
    const { folder, breadcrumbs, subfolders } = detail;
    const activeFiles = overrideFiles ?? detail.files;
    const totalDirect =
      detail.totalDirectFiles ?? folder.directFileCount ?? detail.files.length;
    const totalFiles = overrideTotalFiles ?? totalDirect;
    const hasMore = overrideHasMore ?? Boolean(detail.hasMoreFiles);
    const isFiltered = view !== "folders" || Boolean(query) || Boolean(tag);
    const isSearching = Boolean(query);
    const actionUrl = folderHref(folder.slug);
    const folderStats: ArtbinStats = detail.folderStats ?? {
      folders: subfolders.length,
      all: folder.totalFileCount,
      textures: 0,
      models: 0,
      sounds: 0,
      maps: 0,
      other: 0,
      totalBytes: 0,
    };

    const treeSummary = `${folder.totalFileCount.toLocaleString()} ${folder.totalFileCount === 1 ? "file" : "files"} in folder tree`;
    const eyebrowText = `${folder.slug} - ${treeSummary}`;

    const folderOgImage = folder.preview_path
      ? folderPreviewHref(folder.slug)
      : folder.previewFiles.length > 0
        ? (filePreviewImageSrc(folder.previewFiles[0]!) ?? "/og.png")
        : "/og.png";

    return (
      <ArtbinDocument
        title={`${folder.name} - artbin`}
        description={
          folder.description ??
          `${folder.name} (${folder.totalFileCount} files) on artbin.`
        }
        ogImage={folderOgImage}
      >
        <ArtbinHeader
          viewer={viewer}
          requestUrl={requestUrl}
          authOrigin={authOrigin}
        />
        <main mix={pageStyle}>
          <NoticeBanners notice={notice} error={error} />

          <Breadcrumbs
            items={buildFolderBreadcrumbs(breadcrumbs, folder.name)}
          />

          <PageHeader
            eyebrow={eyebrowText}
            title={folder.name}
            description={folder.description ?? undefined}
            actions={
              folder.totalFileCount > 0 ? (
                <div mix={inlineActionsStyle}>
                  <form
                    method="post"
                    action="/api/lucky"
                    data-rmx-document=""
                    mix={luckyFormStyle}
                  >
                    <input type="hidden" name="folderId" value={folder.id} />
                    <Button type="submit">I&apos;m feeling lucky</Button>
                  </form>
                  <ButtonLink
                    href={folderDownloadHref(folder.slug)}
                    size="small"
                    document
                  >
                    Download ZIP
                  </ButtonLink>
                </div>
              ) : undefined
            }
          />

          {viewer?.isOperator ? (
            <div mix={operatorPanelStyle}>
              <Disclosure summary="Manage folder, upload, or create subfolder">
                <div mix={operatorFormsGridStyle}>
                  <form
                    method="post"
                    action={actionUrl}
                    enctype="multipart/form-data"
                    mix={formStackStyle}
                  >
                    <input type="hidden" name="action" value="upload" />
                    <FormField
                      label="Upload files"
                      htmlFor="folder-upload-files"
                      required
                    >
                      <input
                        id="folder-upload-files"
                        type="file"
                        name="files"
                        multiple
                        required
                        mix={fileInputStyle}
                      />
                    </FormField>
                    <FormField
                      label="Source (optional)"
                      htmlFor="folder-upload-source"
                    >
                      <TextInput
                        id="folder-upload-source"
                        name="source"
                        placeholder="e.g. id1/pak0.pak"
                        fullWidth
                      />
                    </FormField>
                    <div>
                      <Button type="submit" variant="primary">
                        Upload files
                      </Button>
                    </div>
                  </form>

                  <form method="post" action={actionUrl} mix={formStackStyle}>
                    <input type="hidden" name="action" value="update-folder" />
                    <FormField
                      label="Folder name"
                      htmlFor="edit-folder-name"
                      required
                    >
                      <TextInput
                        id="edit-folder-name"
                        name="name"
                        value={folder.name}
                        required
                        fullWidth
                      />
                    </FormField>
                    <FormField
                      label="Description"
                      htmlFor="edit-folder-description"
                    >
                      <TextArea
                        id="edit-folder-description"
                        name="description"
                        rows={2}
                        value={folder.description ?? ""}
                        placeholder="Optional archive notes or provenance"
                        fullWidth
                      />
                    </FormField>
                    <div>
                      <Button type="submit">Save details</Button>
                    </div>
                  </form>

                  <form method="post" action={actionUrl} mix={formStackStyle}>
                    <input type="hidden" name="action" value="create-folder" />
                    <FormField
                      label="New subfolder"
                      htmlFor="subfolder-name"
                      required
                    >
                      <TextInput
                        id="subfolder-name"
                        name="name"
                        placeholder="e.g. base_wall"
                        required
                        fullWidth
                      />
                    </FormField>
                    <FormField
                      label="Description"
                      htmlFor="subfolder-description"
                    >
                      <TextArea
                        id="subfolder-description"
                        name="description"
                        rows={2}
                        placeholder="Optional subfolder description"
                        fullWidth
                      />
                    </FormField>
                    <div>
                      <Button type="submit">Create subfolder</Button>
                    </div>
                  </form>

                  <form method="post" action={actionUrl} mix={formStackStyle}>
                    <input type="hidden" name="action" value="move-folder" />
                    <FormField
                      label="Move folder to parent"
                      htmlFor="move-folder-parent"
                    >
                      <div mix={selectWrapStyle}>
                        <select id="move-folder-parent" name="targetParentId">
                          <option value="" selected={!folder.parent_id}>
                            (Top-level root)
                          </option>
                          {allFolders
                            .filter(
                              (candidate) =>
                                candidate.id !== folder.id &&
                                !candidate.slug.startsWith(`${folder.slug}/`) &&
                                !candidate.slug.startsWith("_"),
                            )
                            .map((candidate) => (
                              <option
                                key={candidate.id}
                                value={candidate.id}
                                selected={folder.parent_id === candidate.id}
                              >
                                {candidate.slug}
                              </option>
                            ))}
                        </select>
                      </div>
                    </FormField>
                    <div>
                      <Button type="submit">Move folder</Button>
                    </div>
                  </form>
                </div>

                <div mix={dangerZoneWrapStyle}>
                  <Disclosure summary="Danger zone">
                    <form
                      method="post"
                      action={actionUrl}
                      mix={[
                        inlineActionsStyle,
                        css({
                          justifyContent: "space-between",
                          marginTop: space(1),
                        }),
                      ]}
                    >
                      <input
                        type="hidden"
                        name="action"
                        value="delete-folder"
                      />
                      <span
                        mix={[mutedTextStyle, css({ fontSize: "0.8125rem" })]}
                      >
                        Permanently delete &ldquo;{folder.name}&rdquo; and{" "}
                        {folder.totalFileCount.toLocaleString()}{" "}
                        {folder.totalFileCount === 1 ? "file" : "files"}.
                      </span>
                      <Button type="submit" variant="danger" size="small">
                        Delete folder
                      </Button>
                    </form>
                  </Disclosure>
                </div>
              </Disclosure>
            </div>
          ) : null}

          <BrowseTabs
            baseUrl={actionUrl}
            currentView={view}
            counts={folderStats}
          />

          {folder.totalFileCount > 0 || isFiltered ? (
            <form method="get" action={actionUrl} mix={folderSearchFormStyle}>
              {view !== "folders" ? (
                <input type="hidden" name="view" value={view} />
              ) : null}
              <div mix={folderSearchGroupStyle}>
                <label mix={visuallyHiddenStyle} htmlFor="folder-search-input">
                  Search in {folder.name}
                </label>
                <Input
                  id="folder-search-input"
                  type="search"
                  name="q"
                  value={query}
                  placeholder={`Search in ${folder.name}...`}
                  mix={growStyle}
                />
                <Button type="submit">Search</Button>
              </div>
              {isSearching ? (
                <ButtonLink
                  href={buildBrowseHref(actionUrl, { view })}
                  size="small"
                >
                  Clear
                </ButtonLink>
              ) : null}
            </form>
          ) : null}

          {!isFiltered && subfolders.length > 0 ? (
            <section mix={sectionBlockStyle}>
              <SectionHeader
                title={`Subfolders (${subfolders.length.toLocaleString()})`}
              />
              <div mix={foldersGridStyle}>
                {subfolders.map((sub) => (
                  <MediaCard
                    key={sub.id}
                    href={folderHref(sub.slug)}
                    imageSrc={
                      sub.preview_path ? folderPreviewHref(sub.slug) : undefined
                    }
                    preview={
                      !sub.preview_path && sub.previewFiles.length > 0 ? (
                        <FolderCollagePreview files={sub.previewFiles} />
                      ) : undefined
                    }
                    imageAlt={`${sub.name} preview`}
                    placeholder="📁"
                    title={sub.name}
                    meta={`${sub.totalFileCount.toLocaleString()} ${sub.totalFileCount === 1 ? "file" : "files"}`}
                  />
                ))}
              </div>
            </section>
          ) : null}

          {activeFiles.length > 0 || isFiltered ? (
            <section mix={sectionBlockStyle}>
              <SectionHeader
                title={
                  isFiltered
                    ? `Matching files (${totalFiles.toLocaleString()})`
                    : `Files (${totalFiles.toLocaleString()})`
                }
              />
              <FileGrid
                files={activeFiles}
                emptyTitle="No matching files"
                emptyDescription="Try another tab or clear the folder search filter."
              />
              {hasMore ? (
                <InfiniteFiles
                  initialCount={offset + activeFiles.length}
                  total={totalFiles}
                  hasMore={hasMore}
                  limit={limit}
                  folderId={folder.id}
                  directOnly={!isFiltered}
                  sort="name"
                  {...browseViewToIslandFilter(view)}
                  tag={tag ?? undefined}
                  q={query || undefined}
                />
              ) : null}
              {offset > 0 || hasMore ? (
                <div mix={paginationRowStyle}>
                  <span mix={mutedTextStyle}>
                    Showing {activeFiles.length === 0 ? 0 : offset + 1} to{" "}
                    {offset + activeFiles.length} of{" "}
                    {totalFiles.toLocaleString()}
                  </span>
                  <div mix={inlineActionsStyle}>
                    {offset > 0 ? (
                      <ButtonLink
                        href={buildBrowseHref(actionUrl, {
                          view,
                          q: query,
                          tag,
                          offset: Math.max(0, offset - limit),
                        })}
                        size="small"
                      >
                        Previous
                      </ButtonLink>
                    ) : null}
                    {hasMore ? (
                      <ButtonLink
                        href={buildBrowseHref(actionUrl, {
                          view,
                          q: query,
                          tag,
                          offset: offset + limit,
                        })}
                        size="small"
                      >
                        Next
                      </ButtonLink>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </section>
          ) : subfolders.length === 0 ? (
            <EmptyState
              title="This folder is empty"
              description={
                viewer?.isOperator
                  ? "Open the operator panel above to upload files or create a subfolder."
                  : "No files have been uploaded to this folder yet."
              }
            />
          ) : null}
        </main>
      </ArtbinDocument>
    );
  };
}

export interface ArtbinWadTexturePreview {
  readonly index?: number;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly isTransparent?: boolean;
  readonly url: string;
}

export interface ArtbinWadPreviewInfo {
  readonly version: "WAD2" | "WAD3";
  readonly lumpCount: number;
  readonly warnings: ReadonlyArray<{
    readonly code: string;
    readonly message: string;
  }>;
}

export interface ArtbinFilePageProps {
  viewer?: ArtbinViewer | null;
  requestUrl?: URL | string;
  authOrigin?: string;
  detail: ArtbinFileDetail;
  bspViewerProps?: BspViewerProps | null;
  modelViewerProps?: ModelViewerProps | null;
  wadTextures?: readonly ArtbinWadTexturePreview[];
  wadInfo?: ArtbinWadPreviewInfo | null;
  textContent?: string | null;
  textTruncated?: boolean;
  notice?: string | null;
  error?: string | null;
  luckyScope?: string | null;
}

function formatAspectRatio(width: number, height: number): string {
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const d = gcd(width, height);
  return `${width / d}:${height / d}`;
}

export function ArtbinFilePage(handle: Handle<ArtbinFilePageProps>) {
  return () => {
    const {
      viewer,
      requestUrl,
      authOrigin,
      detail,
      bspViewerProps,
      modelViewerProps,
      wadTextures,
      wadInfo,
      textContent,
      textTruncated = false,
      notice,
      error,
      luckyScope,
    } = handle.props;
    const { file, folder, breadcrumbs, tags, prevFile, nextFile } = detail;
    const effectiveLuckyFolderId =
      luckyScope === "root" ? null : luckyScope?.trim() || folder?.id || null;
    const downloadUrl = mediaFileHref(file);
    const directMediaUrl = requestUrl
      ? new URL(downloadUrl, requestUrl).toString()
      : downloadUrl;
    const decodedGameTex = isDecodedGameTexture(file);
    const previewUrl = decodedGameTex
      ? mediaFileHref(file, { decode: true })
      : mediaFileHref(file, {
          preview: Boolean(file.has_preview),
        });
    const actionUrl = fileHref(file.path);
    const showImage = isWebRenderableImage(file) || decodedGameTex;
    const pixelated = isPixelatedTexture(file);
    const showAudio = isWebPlayableAudio(file);
    const isBspOverview =
      file.kind === "map" &&
      /\.bsp$/i.test(file.name) &&
      Boolean(file.has_preview);
    const isInteractiveStage = Boolean(bspViewerProps || modelViewerProps);
    const hasWadView = Boolean(
      wadInfo || (wadTextures && wadTextures.length > 0),
    );
    const relatedTextures = modelViewerProps?.textures ?? [];

    const crumbItems = [
      { label: "Folders", href: "/folders" },
      ...breadcrumbs.map((crumb) => ({
        label: crumb.name,
        href: folderHref(crumb.slug),
      })),
      { label: file.name },
    ];

    return (
      <ArtbinDocument
        title={`${file.name} - artbin`}
        description={`${file.name} (${file.mime_type}) in artbin.`}
        ogImage={fileOgImageHref(file)}
      >
        <ArtbinHeader
          viewer={viewer}
          requestUrl={requestUrl}
          authOrigin={authOrigin}
        />
        <main mix={pageStyle}>
          <NoticeBanners notice={notice} error={error} />

          <div mix={luckyBarStyle}>
            <span mix={mutedTextStyle}>
              {folder ? (
                <>
                  In folder <a href={folderHref(folder.slug)}>{folder.name}</a>
                </>
              ) : (
                "Archive asset"
              )}
            </span>
            <div mix={inlineActionsStyle}>
              {prevFile ? (
                <ButtonLink
                  href={fileHref(prevFile.path)}
                  size="small"
                  title={`Previous: ${prevFile.name}`}
                >
                  ← Previous
                </ButtonLink>
              ) : null}
              {nextFile ? (
                <ButtonLink
                  href={fileHref(nextFile.path)}
                  size="small"
                  title={`Next: ${nextFile.name}`}
                >
                  Next →
                </ButtonLink>
              ) : null}
              <form
                method="post"
                action="/api/lucky"
                data-rmx-document=""
                mix={luckyFormStyle}
              >
                {effectiveLuckyFolderId ? (
                  <input
                    type="hidden"
                    name="folderId"
                    value={effectiveLuckyFolderId}
                  />
                ) : null}
                <Button
                  type="submit"
                  size="small"
                  title={
                    effectiveLuckyFolderId
                      ? "Pick another random asset in this scope"
                      : "Pick another random asset across the whole archive"
                  }
                >
                  I&apos;m feeling lucky
                </Button>
              </form>
            </div>
          </div>

          <Breadcrumbs items={crumbItems} />

          <div mix={fileDetailGridStyle}>
            <div
              mix={isInteractiveStage ? fullBleedStageStyle : previewStageStyle}
            >
              {bspViewerProps ? (
                <BspViewer {...bspViewerProps} />
              ) : modelViewerProps ? (
                <ModelViewer {...modelViewerProps} />
              ) : hasWadView ? (
                <div mix={wadGalleryWrapStyle}>
                  <p mix={mutedTextStyle}>
                    {wadInfo ? `${wadInfo.version} - ` : ""}
                    {(wadTextures?.length ?? 0).toLocaleString()}{" "}
                    {(wadTextures?.length ?? 0) === 1 ? "texture" : "textures"}
                    {wadInfo
                      ? ` (${wadInfo.lumpCount.toLocaleString()} ${wadInfo.lumpCount === 1 ? "lump" : "lumps"})`
                      : ""}{" "}
                    inside {file.name}
                  </p>
                  {wadInfo && wadInfo.warnings.length > 0 ? (
                    <Disclosure
                      summary={`${wadInfo.warnings.length} archive ${wadInfo.warnings.length === 1 ? "warning" : "warnings"}`}
                    >
                      <ul mix={warningListStyle}>
                        {wadInfo.warnings.map((warning, idx) => (
                          <li key={`${warning.code}-${idx}`}>
                            {warning.message}
                          </li>
                        ))}
                      </ul>
                    </Disclosure>
                  ) : null}
                  {wadTextures && wadTextures.length > 0 ? (
                    <div mix={wadGalleryGridStyle}>
                      {wadTextures.map((tex, idx) => (
                        <a
                          key={`${tex.index ?? idx}-${tex.name}`}
                          href={tex.url}
                          target="_blank"
                          rel="noopener"
                          mix={wadTileStyle}
                        >
                          <img
                            src={tex.url}
                            alt={tex.name}
                            loading="lazy"
                            mix={wadTileImgStyle}
                          />
                          <span mix={wadTileLabelStyle} title={tex.name}>
                            {tex.name} ({tex.width}×{tex.height})
                          </span>
                        </a>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : showImage ? (
                <a href={downloadUrl} target="_blank" rel="noopener">
                  <img
                    src={previewUrl}
                    alt={file.name}
                    mix={[
                      detailImageStyle,
                      pixelated ? detailPixelatedStyle : undefined,
                    ]}
                  />
                </a>
              ) : showAudio ? (
                <div mix={audioStageStyle}>
                  <div mix={largeIconStyle} aria-hidden="true">
                    🔊
                  </div>
                  <audio controls src={downloadUrl} mix={audioFullWidthStyle}>
                    Your browser does not support the audio element.
                  </audio>
                </div>
              ) : textContent !== null && textContent !== undefined ? (
                <div mix={textPreviewWrapStyle}>
                  <CodeBlock label={file.name} source={textContent} />
                </div>
              ) : (
                <div mix={fallbackCardStyle}>
                  <div mix={largeIconStyle} aria-hidden="true">
                    {fileKindPlaceholder(file.kind)}
                  </div>
                  <p mix={fallbackTitleStyle}>
                    {textTruncated ? "Text file" : `${file.kind} asset`}
                  </p>
                  <p mix={fallbackBodyStyle}>
                    {textTruncated
                      ? `This file is too large to preview inline (${formatFileSize(file.size)}).`
                      : `${formatFileSize(file.size)} - ${file.mime_type}`}
                  </p>
                  <ButtonLink
                    href={downloadUrl}
                    variant="primary"
                    download={file.name}
                    document
                  >
                    Download raw file
                  </ButtonLink>
                </div>
              )}
            </div>

            <aside mix={[cardStyle, sidebarStyle]}>
              <h1 mix={fileTitleStyle}>{file.name}</h1>

              <DetailList>
                <Detail label="Kind">
                  <span mix={capitalizeStyle}>{file.kind}</span>
                </Detail>
                <Detail label="MIME">{file.mime_type}</Detail>
                <Detail label="Size">
                  {formatFileSize(file.size)}{" "}
                  <span mix={mutedTextStyle}>
                    ({file.size.toLocaleString()} B)
                  </span>
                </Detail>
                {file.width && file.height ? (
                  <>
                    <Detail label="Dimensions">
                      {file.width} × {file.height}
                    </Detail>
                    <Detail label="Aspect ratio">
                      {formatAspectRatio(file.width, file.height)}
                    </Detail>
                  </>
                ) : null}
                {bspViewerProps?.format ? (
                  <Detail label="BSP format">{bspViewerProps.format}</Detail>
                ) : null}
                {wadInfo ? (
                  <Detail label="WAD format">{wadInfo.version}</Detail>
                ) : null}
                {file.sha256 ? (
                  <Detail label="SHA-256">
                    <code mix={smallCodeStyle}>{file.sha256}</code>
                  </Detail>
                ) : null}
                {file.source ? (
                  <Detail label="Source">{file.source}</Detail>
                ) : null}
                {file.source_archive ? (
                  <Detail label="Archive">{file.source_archive}</Detail>
                ) : null}
                <Detail label="Path">
                  <code mix={smallCodeStyle}>{file.path}</code>
                </Detail>
              </DetailList>

              {relatedTextures.length > 0 ? (
                <div mix={relatedTexturesSectionStyle}>
                  <Disclosure
                    summary={`Related textures (${relatedTextures.length})`}
                  >
                    <ul mix={relatedTexturesListStyle}>
                      {relatedTextures.map((tex) => (
                        <li key={tex.url}>
                          <a href={tex.path ? fileHref(tex.path) : tex.url}>
                            {tex.name}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </Disclosure>
                </div>
              ) : null}

              <div mix={tagsSectionStyle}>
                <h2 mix={subheadingStyle}>Tags</h2>
                {tags.length > 0 ? (
                  <div mix={tagChipsWrapStyle}>
                    {tags.map((tag) =>
                      viewer?.isOperator ? (
                        <span key={tag.id} mix={tagChipGroupStyle}>
                          <a
                            href={`/folders?view=all&tag=${encodeURIComponent(tag.slug)}`}
                            mix={tagChipLinkStyle}
                          >
                            {tag.name}
                          </a>
                          <form
                            method="post"
                            action={actionUrl}
                            mix={luckyFormStyle}
                          >
                            <input type="hidden" name="action" value="untag" />
                            <input
                              type="hidden"
                              name="tagSlug"
                              value={tag.slug}
                            />
                            <button
                              type="submit"
                              mix={tagRemoveButtonStyle}
                              aria-label={`Remove tag ${tag.name}`}
                              title={`Remove tag ${tag.name}`}
                            >
                              ×
                            </button>
                          </form>
                        </span>
                      ) : (
                        <a
                          key={tag.id}
                          href={`/folders?view=all&tag=${encodeURIComponent(tag.slug)}`}
                          mix={css({
                            textDecoration: "none",
                            "&:hover": { textDecoration: "none" },
                          })}
                        >
                          <Badge>{tag.name}</Badge>
                        </a>
                      ),
                    )}
                  </div>
                ) : (
                  <p
                    mix={[
                      mutedTextStyle,
                      css({ fontSize: "0.8125rem", margin: 0 }),
                    ]}
                  >
                    No tags assigned.
                  </p>
                )}

                {viewer?.isOperator ? (
                  <form method="post" action={actionUrl} mix={tagAddFormStyle}>
                    <input type="hidden" name="action" value="tag" />
                    <label mix={visuallyHiddenStyle} htmlFor="add-tag-input">
                      Add tag
                    </label>
                    <div mix={growStyle}>
                      <TextInput
                        id="add-tag-input"
                        name="tagName"
                        placeholder="Add tag..."
                        required
                        fullWidth
                      />
                    </div>
                    <Button type="submit" size="small">
                      Add
                    </Button>
                  </form>
                ) : null}
              </div>

              <div mix={sidebarActionsStyle}>
                <ButtonLink
                  href={downloadUrl}
                  variant="primary"
                  download={file.name}
                  block
                  document
                >
                  Download original
                </ButtonLink>

                {isBspOverview ? (
                  <ButtonLink
                    href={mediaFileHref(file, { preview: true })}
                    download={`${file.name}.preview.png`}
                    size="small"
                    block
                    document
                  >
                    Download 2048px overview
                  </ButtonLink>
                ) : null}

                <CopyButtonIsland
                  value={directMediaUrl}
                  label="Copy direct link"
                  copiedLabel="Copied link"
                  style={COPY_DIRECT_BUTTON_STYLE}
                />

                {viewer?.isOperator ? (
                  <form method="post" action={actionUrl}>
                    <input type="hidden" name="action" value="delete-file" />
                    <Button type="submit" variant="danger" size="small" block>
                      Delete file
                    </Button>
                  </form>
                ) : null}
              </div>
            </aside>
          </div>
        </main>
      </ArtbinDocument>
    );
  };
}

export interface ArtbinErrorPageProps {
  status: 403 | 404 | 500;
  message?: string;
  viewer?: ArtbinViewer | null;
  requestUrl?: URL | string;
  authOrigin?: string;
}

export function ArtbinErrorPage(handle: Handle<ArtbinErrorPageProps>) {
  return () => {
    const { status, message, viewer, requestUrl, authOrigin } = handle.props;
    const title =
      status === 403
        ? "Access restricted"
        : status === 404
          ? "Not found"
          : "Server error";
    const description =
      message ??
      (status === 403
        ? "Artbin is restricted to 4orm members."
        : status === 404
          ? "That folder or asset does not exist in Artbin."
          : "Artbin encountered an unexpected error processing this request.");

    return (
      <ArtbinDocument title={`${status} ${title} - artbin`}>
        <ArtbinHeader
          viewer={viewer}
          requestUrl={requestUrl}
          authOrigin={authOrigin}
        />
        <main mix={narrowPageStyle}>
          <div mix={[cardStyle, css({ marginTop: space(4) })]}>
            <p
              mix={[
                monoTextStyle,
                mutedTextStyle,
                css({ margin: `0 0 ${space(1)}` }),
              ]}
            >
              HTTP {status}
            </p>
            <h1
              mix={css({
                fontSize: "1.35rem",
                fontWeight: 500,
                margin: `0 0 ${space(1)}`,
              })}
            >
              {title}
            </h1>
            <p mix={[mutedTextStyle, css({ margin: `0 0 ${space(2.5)}` })]}>
              {description}
            </p>
            <ButtonLink href="/folders" variant="primary">
              Browse folders
            </ButtonLink>
          </div>
        </main>
      </ArtbinDocument>
    );
  };
}
