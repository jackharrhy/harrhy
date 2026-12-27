export const SLIDE_KINDS = [
  "text",
  "poster",
  "stretch",
  "image",
  "video",
  "windows",
] as const;

export type SlideKind = (typeof SLIDE_KINDS)[number];

export interface Slide {
  id: string;
  kind: SlideKind;
  title: string;
  body: string;
  media?: string;
  x: number;
  y: number;
  width: number;
}

export function freshSlide(id: string, kind: SlideKind, title: string): Slide {
  return {
    id,
    kind,
    title,
    body: "",
    x: 6,
    y: 20,
    width: 88,
  };
}

export function seedSlides(title = "New Presentation"): Slide[] {
  return [
    freshSlide("cover", "poster", title),
    {
      ...freshSlide("overview", "text", "Overview"),
      body: "Edit this deck in TeaCMS and publish when ready.",
    },
  ];
}

export function normalizeDeckSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return cleaned || `deck-${Date.now().toString(36)}`;
}

function isSlideKind(value: unknown): value is SlideKind {
  return (
    typeof value === "string" &&
    (SLIDE_KINDS as readonly string[]).includes(value)
  );
}

function clamp(n: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function sanitizeSlide(raw: unknown, index: number): Slide | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const id =
    typeof obj.id === "string" && obj.id.trim()
      ? obj.id.trim().slice(0, 64)
      : `slide-${index + 1}`;
  const kind: SlideKind = isSlideKind(obj.kind) ? obj.kind : "text";
  const title =
    typeof obj.title === "string" ? obj.title.trim().slice(0, 240) : "";
  const body = typeof obj.body === "string" ? obj.body.slice(0, 8000) : "";
  const media =
    typeof obj.media === "string" && obj.media.trim()
      ? obj.media.trim().slice(0, 512)
      : undefined;
  return {
    id,
    kind,
    title,
    body,
    ...(media ? { media } : {}),
    x: clamp(Number(obj.x), 0, 100, 6),
    y: clamp(Number(obj.y), 0, 100, 20),
    width: clamp(Number(obj.width), 10, 100, 88),
  };
}

export function parseSlidesJson(json: string): Slide[] {
  try {
    const parsed = JSON.parse(json) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item, idx) => sanitizeSlide(item, idx))
      .filter((s): s is Slide => s !== null);
  } catch {
    return [];
  }
}

export function isSafeSlideMediaUrl(raw?: string): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}
