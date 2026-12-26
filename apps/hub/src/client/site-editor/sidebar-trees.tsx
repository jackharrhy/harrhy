import { tokens } from "@harrhy/ui/theme";
import { css, on, type Handle } from "remix/component";
import { folderContainsRoute, type TreeNode } from "../../shared/file-tree.ts";

export interface TreeContextTarget {
  routeId: string;
  rkey: string;
  folderPath: string;
  x: number;
  y: number;
}

const cmsFolderDetailsStyles = css({
  "& > summary": {
    listStyle: "none",
    display: "flex",
    alignItems: "center",
    gap: "0.35rem",
    height: "1.65rem",
    minWidth: 0,
    padding: "0 0.4rem",
    borderRadius: "4px",
    cursor: "pointer",
    color: tokens.ink,
    fontSize: "0.8125rem",
    fontWeight: 500,
    overflow: "hidden",
  },
  "& > summary svg": { flexShrink: 0 },
  "& > summary::-webkit-details-marker": { display: "none" },
  "& > summary:hover": { background: tokens.hoverSurface },
  "& > summary [data-chevron]": {
    transition: "transform 110ms ease",
    color: tokens.muted,
    flexShrink: 0,
  },
  "&[open] > summary [data-chevron]": { transform: "rotate(90deg)" },
});

const cmsFolderChildrenStyles = css({
  marginLeft: "0.75rem",
  paddingLeft: "0.45rem",
  borderLeft: `1px solid ${tokens.border}`,
});

const cmsFolderCountStyles = css({
  marginLeft: "auto",
  fontSize: "0.7rem",
  color: tokens.muted,
  fontVariantNumeric: "tabular-nums",
});

const cmsFolderIndexLinkStyles = css({
  color: "inherit",
  textDecoration: "none",
  flex: 1,
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  "&:hover": { textDecoration: "underline", textUnderlineOffset: "2px" },
  "&[aria-current='page']": { fontWeight: 700, color: "#da702c" },
});

const cmsFileLinkStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.35rem",
  height: "1.65rem",
  padding: "0 0.45rem 0 1.4rem",
  borderRadius: "4px",
  color: tokens.ink,
  textDecoration: "none",
  fontSize: "0.8125rem",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
  "&:hover": { background: tokens.hoverSurface },
  "&[aria-current='page'], &[aria-current='true']": {
    background: "#e7e3dc",
    fontWeight: 600,
    color: tokens.ink,
  },
  "&[hidden]": { display: "none" },
});

const cmsFileExtStyles = css({
  color: tokens.muted,
  fontSize: "0.74rem",
  fontWeight: 400,
});

function nodeMatchesQuery(node: TreeNode, q: string): boolean {
  if (!q) return true;
  if (node.kind === "file") {
    return `${node.routeId} ${node.title} ${node.subtitle ?? ""}`
      .toLowerCase()
      .includes(q);
  }
  if (
    node.indexNote &&
    `${node.indexNote.routeId} ${node.indexNote.title} ${node.indexNote.subtitle ?? ""}`
      .toLowerCase()
      .includes(q)
  ) {
    return true;
  }
  return node.children.some((child) => nodeMatchesQuery(child, q));
}

export function TreeNodes(
  handle: Handle<{
    nodes: TreeNode[];
    activeRouteId: string;
    siteId: string;
    showExt: boolean;
    query: string;
    onContextMenu?: (target: TreeContextTarget) => void;
  }>,
) {
  return () => {
    const { nodes, activeRouteId, siteId, showExt, query, onContextMenu } =
      handle.props;
    return (
      <>
        {nodes.map((node) => {
          if (!nodeMatchesQuery(node, query)) return null;
          if (node.kind === "folder") {
            const isOpen =
              Boolean(query) || folderContainsRoute(node.path, activeRouteId);
            return (
              <details
                key={`dir:${node.path}`}
                data-tree-folder={node.path}
                open={isOpen}
                mix={cmsFolderDetailsStyles}
              >
                <summary
                  mix={on("contextmenu", (e) => {
                    if (!onContextMenu) return;
                    e.preventDefault();
                    e.stopPropagation();
                    onContextMenu({
                      routeId: node.indexNote?.routeId ?? "",
                      rkey: node.indexNote?.rkey ?? "",
                      folderPath: node.path,
                      x: e.clientX,
                      y: e.clientY,
                    });
                  })}
                >
                  <svg
                    data-chevron="true"
                    width="12"
                    height="12"
                    viewBox="0 0 12 12"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M4.25 2.5L7.75 6L4.25 9.5"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 16 16"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M2 4.25C2 3.56 2.56 3 3.25 3H6.1c.33 0 .64.13.88.36l.77.78c.16.16.38.25.6.25h4.4c.69 0 1.25.56 1.25 1.25v6.11c0 .69-.56 1.25-1.25 1.25h-9.5C2.56 13 2 12.44 2 11.75V4.25Z"
                      stroke="currentColor"
                      strokeWidth="1.25"
                    />
                  </svg>
                  {node.indexNote ? (
                    <a
                      href={`/${siteId}/edit/${node.indexNote.routeId}`}
                      data-tree-file={node.indexNote.routeId}
                      data-tree-rkey={node.indexNote.rkey}
                      aria-current={
                        node.indexNote.routeId === activeRouteId
                          ? "page"
                          : undefined
                      }
                      mix={cmsFolderIndexLinkStyles}
                    >
                      {node.name}
                    </a>
                  ) : (
                    <span>{node.name}</span>
                  )}
                  <span mix={cmsFolderCountStyles}>{node.fileCount}</span>
                </summary>
                <div mix={cmsFolderChildrenStyles}>
                  <TreeNodes
                    nodes={node.children}
                    activeRouteId={activeRouteId}
                    siteId={siteId}
                    showExt={showExt}
                    query={query}
                    onContextMenu={onContextMenu}
                  />
                </div>
              </details>
            );
          }

          const stem = node.name.replace(/\.md$/i, "");
          const folderPath = node.routeId.includes("/")
            ? node.routeId.slice(0, node.routeId.lastIndexOf("/"))
            : "";
          return (
            <a
              key={`file:${node.routeId}`}
              href={`/${siteId}/edit/${node.routeId}`}
              data-tree-file={node.routeId}
              data-tree-rkey={node.rkey}
              aria-current={node.routeId === activeRouteId ? "page" : undefined}
              mix={[
                cmsFileLinkStyles,
                on("contextmenu", (e) => {
                  if (!onContextMenu) return;
                  e.preventDefault();
                  e.stopPropagation();
                  onContextMenu({
                    routeId: node.routeId,
                    rkey: node.rkey,
                    folderPath,
                    x: e.clientX,
                    y: e.clientY,
                  });
                }),
              ]}
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
                mix={css({ color: tokens.muted, flexShrink: 0 })}
              >
                <path
                  d="M4 2.5h5.2L12.5 5.8V13.5H4V2.5Z"
                  stroke="currentColor"
                  strokeWidth="1.25"
                  strokeLinejoin="round"
                />
                <path
                  d="M9 2.5V6h3.5"
                  stroke="currentColor"
                  strokeWidth="1.25"
                  strokeLinejoin="round"
                />
              </svg>
              <span>
                {showExt ? (
                  <>
                    {stem}
                    <span mix={cmsFileExtStyles}>.md</span>
                  </>
                ) : (
                  node.title || stem
                )}
              </span>
            </a>
          );
        })}
      </>
    );
  };
}

export function AssetSidebarTree(
  handle: Handle<{
    assetNames: readonly string[];
    assetCount: number;
    query: string;
    activeFolder: string;
    activeExact: string;
    onSelectFolder?: (folder: string) => void;
    onSelectFile?: (fullName: string) => void;
  }>,
) {
  return () => {
    const {
      assetNames,
      assetCount,
      query,
      activeFolder,
      activeExact,
      onSelectFolder,
      onSelectFile,
    } = handle.props;
    const folders = new Map<string, string[]>();
    const rootFiles: string[] = [];
    for (const name of assetNames) {
      if (query && !name.toLowerCase().includes(query)) continue;
      const slash = name.lastIndexOf("/");
      if (slash > 0) {
        const dir = name.slice(0, slash);
        const list = folders.get(dir) ?? [];
        list.push(name);
        folders.set(dir, list);
      } else {
        rootFiles.push(name);
      }
    }
    const sortedFolders = [...folders.keys()].toSorted((a, b) =>
      a.localeCompare(b),
    );
    const btnResetStyle = {
      width: "100%",
      border: "none",
      background: "transparent",
      textAlign: "left" as const,
      cursor: "pointer",
    };
    const ellipsisSpanStyle = {
      flex: 1,
      minWidth: 0,
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
    } as const;

    return (
      <>
        <button
          type="button"
          data-asset-folder=""
          aria-current={
            activeFolder === "" && !activeExact ? "true" : undefined
          }
          style={btnResetStyle}
          mix={[cmsFileLinkStyles, on("click", () => onSelectFolder?.(""))]}
        >
          <span>All files ({assetCount})</span>
        </button>
        {sortedFolders.map((dir) => {
          const list = folders.get(dir) ?? [];
          return (
            <details
              key={dir}
              data-asset-folder-group={dir}
              open={Boolean(query) || activeFolder === dir || undefined}
              mix={cmsFolderDetailsStyles}
            >
              <summary title={dir}>
                <span
                  data-asset-folder={dir}
                  aria-current={
                    activeFolder === dir && !activeExact ? "true" : undefined
                  }
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.35rem",
                    flex: 1,
                    minWidth: 0,
                    overflow: "hidden",
                  }}
                  mix={on("click", () => onSelectFolder?.(dir))}
                >
                  <span style={ellipsisSpanStyle}>{dir}</span>
                  <span mix={cmsFolderCountStyles} style={{ flexShrink: 0 }}>
                    {list.length}
                  </span>
                </span>
              </summary>
              <div mix={cmsFolderChildrenStyles}>
                {list.map((name) => {
                  const base = name.slice(name.lastIndexOf("/") + 1);
                  return (
                    <button
                      key={name}
                      type="button"
                      title={name}
                      data-asset-file-btn={name}
                      aria-current={
                        activeExact === name.toLowerCase() ? "true" : undefined
                      }
                      style={btnResetStyle}
                      mix={[
                        cmsFileLinkStyles,
                        on("click", () => onSelectFile?.(name)),
                      ]}
                    >
                      <span style={ellipsisSpanStyle}>{base}</span>
                    </button>
                  );
                })}
              </div>
            </details>
          );
        })}
        {rootFiles.map((name) => (
          <button
            key={name}
            type="button"
            title={name}
            data-asset-file-btn={name}
            aria-current={
              activeExact === name.toLowerCase() ? "true" : undefined
            }
            style={btnResetStyle}
            mix={[cmsFileLinkStyles, on("click", () => onSelectFile?.(name))]}
          >
            <span style={ellipsisSpanStyle}>{name}</span>
          </button>
        ))}
      </>
    );
  };
}
