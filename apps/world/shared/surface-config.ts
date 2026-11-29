const SAFE_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
const SAFE_MEDIA_ID_PATTERN = /^[a-zA-Z0-9._-]{1,64}$/;

export function parseSurfaceOrigin(raw?: string | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed !== raw) return null;
  const parsed = URL.parse(trimmed);
  if (!parsed || parsed.origin !== trimmed) return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.protocol === "https:") return parsed.origin;
  if (parsed.protocol === "http:") {
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "[::1]" ||
      host.endsWith(".localhost")
    ) {
      return parsed.origin;
    }
  }
  return null;
}

export function isValidSurfaceId(value: string): boolean {
  return SAFE_ID_PATTERN.test(value);
}

export function isValidSurfaceMediaId(value: string): boolean {
  return SAFE_MEDIA_ID_PATTERN.test(value) && value !== "." && value !== "..";
}

export function resolveRefBoardId(raw?: string | null): string {
  const trimmed = raw?.trim();
  if (trimmed && isValidSurfaceId(trimmed)) return trimmed;
  return "default";
}
