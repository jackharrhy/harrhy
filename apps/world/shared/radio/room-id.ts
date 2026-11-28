export const DEFAULT_ROOM_SLUG = "cozy";

export function normalizeRoomName(value: string): string {
  return value.normalize("NFKC").trim().toLowerCase();
}

export function normalizeRoomSlug(value: string): string | null {
  const slug = value.normalize("NFKC").trim().toLowerCase();
  return /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(slug) ? slug : null;
}

export function roomSlugFromName(name: string): string | null {
  const normalized = normalizeRoomName(name)
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/g, "");
  return normalizeRoomSlug(normalized);
}

export function radioRoomPath(roomSlug: string): string {
  return `/radio/rooms/${encodeURIComponent(roomSlug)}`;
}
