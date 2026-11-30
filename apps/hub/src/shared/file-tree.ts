import { getNoteRouteId, type GardenNote } from "./garden.ts";

interface FileLeafNode {
  kind: "file";
  name: string;
  routeId: string;
  rkey: string;
  title: string;
  subtitle?: string;
}

interface FolderBranchNode {
  kind: "folder";
  name: string;
  path: string;
  indexNote?: FileLeafNode;
  children: TreeNode[];
  fileCount: number;
}

export type TreeNode = FolderBranchNode | FileLeafNode;

function isNumericSegment(s: string): boolean {
  return /^\d+$/.test(s);
}

function compareNames(a: string, b: string): number {
  // Sort year/month/day folders newest-first (2026 before 2025, 12 before 01)
  if (isNumericSegment(a) && isNumericSegment(b)) {
    return b.localeCompare(a, undefined, { numeric: true });
  }
  return a.localeCompare(b, undefined, { sensitivity: "base" });
}

function sortNodes(nodes: TreeNode[]): TreeNode[] {
  return nodes
    .map((node) =>
      node.kind === "folder"
        ? { ...node, children: sortNodes(node.children) }
        : node,
    )
    .toSorted((a, b) => {
      if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
      return compareNames(a.name, b.name);
    });
}

function mergeFolderIndexNotes(nodes: TreeNode[]): TreeNode[] {
  const foldersByName = new Map<string, FolderBranchNode>();
  for (const node of nodes) {
    if (node.kind === "folder") {
      node.children = mergeFolderIndexNotes(node.children);
      foldersByName.set(node.name.toLowerCase(), node);
    }
  }
  const out: TreeNode[] = [];
  for (const node of nodes) {
    if (node.kind === "file") {
      const stem = node.name.replace(/\.md$/i, "").toLowerCase();
      const matchingFolder = foldersByName.get(stem);
      if (matchingFolder && !matchingFolder.indexNote) {
        matchingFolder.indexNote = node;
        continue;
      }
    }
    out.push(node);
  }
  return out;
}

function countFiles(node: TreeNode): number {
  if (node.kind === "file") return 1;
  let total = node.indexNote ? 1 : 0;
  for (const child of node.children) {
    total += countFiles(child);
  }
  node.fileCount = total;
  return total;
}

export function buildFileTree(notes: GardenNote[]): TreeNode[] {
  const root: FolderBranchNode = {
    kind: "folder",
    name: "",
    path: "",
    children: [],
    fileCount: 0,
  };

  for (const note of notes) {
    const routeId = getNoteRouteId(note);
    const parts = routeId.split("/");
    const fileName = parts.pop()!;

    let current = root;
    let folderPath = "";
    for (const part of parts) {
      folderPath = folderPath ? `${folderPath}/${part}` : part;
      let branch = current.children.find(
        (c): c is FolderBranchNode => c.kind === "folder" && c.name === part,
      );
      if (!branch) {
        branch = {
          kind: "folder",
          name: part,
          path: folderPath,
          children: [],
          fileCount: 0,
        };
        current.children.push(branch);
      }
      current = branch;
    }

    current.children.push({
      kind: "file",
      name: `${fileName}.md`,
      routeId,
      rkey: note.rkey,
      title: note.title,
      subtitle: note.subtitle,
    });
  }

  const merged = mergeFolderIndexNotes(root.children);
  const sorted = sortNodes(merged);
  for (const node of sorted) {
    countFiles(node);
  }
  return sorted;
}

export function folderContainsRoute(
  folderPath: string,
  activeRouteId: string,
): boolean {
  return (
    activeRouteId === folderPath || activeRouteId.startsWith(`${folderPath}/`)
  );
}
