import { isGameTreeAssetPath } from "@harrhy/maps-protocol";

export const RESOURCE_KINDS = new Set([
  "wad",
  "palette",
  "fgd",
  "def",
  "ent",
  "sprite",
  "png",
  "tga",
  "wal_json",
]);

export function resourcePathMatchesKind(name: string, kind: string): boolean {
  return (
    !["png", "tga", "wal_json"].includes(kind) ||
    (name.toLowerCase().endsWith(`.${kind}`) && isGameTreeAssetPath(name))
  );
}

const SAFE_DOWNLOAD_MEDIA_TYPES = new Set([
  "application/octet-stream",
  "application/zip",
  "application/x-wad",
  "application/json",
  "text/plain",
  "image/png",
  "image/jpeg",
  "image/tga",
  "image/x-tga",
  "audio/wav",
  "audio/x-wav",
]);

export function safeDownloadMediaType(
  value: string | null | undefined,
): string {
  const normalized = value?.split(";")[0]?.trim().toLowerCase() ?? "";
  return SAFE_DOWNLOAD_MEDIA_TYPES.has(normalized)
    ? normalized
    : "application/octet-stream";
}

export function attachmentContentDisposition(name: string): string {
  const base = name.split(/[/\\]/).at(-1) ?? "";
  const sanitized = base
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 128);
  return `attachment; filename="${sanitized || "download"}"`;
}

export function resourceName(value: string | null): string | null {
  if (
    !value ||
    value.length > 256 ||
    value.startsWith("/") ||
    value.includes("\\")
  )
    return null;
  if (value.split("/").some((part) => !part || part === "." || part === ".."))
    return null;
  return value;
}
