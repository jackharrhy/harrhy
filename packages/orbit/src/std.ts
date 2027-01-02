/**
 * Zero-dependency pure standard utilities shared across Orbs, Workers, CLI, and browser bundles.
 */

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) {
    return `${Number.isFinite(bytes) ? Math.round(bytes) : bytes} B`;
  }
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function slugify(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) {
    return "-";
  }
  if (ms < 1000) return `${ms.toFixed(ms < 10 ? 2 : 1)}ms`;
  if (ms < 60_000) {
    return ms % 1000 === 0 ? `${ms / 1000}s` : `${(ms / 1000).toFixed(2)}s`;
  }
  const mins = Math.round(ms / 60_000);
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  return mins % 60 ? `${h}h ${mins % 60}m` : `${h}h`;
}

export function formatIsoShort(timestampMs: number): string {
  try {
    return new Date(timestampMs).toISOString().replace("T", " ").slice(0, 23);
  } catch {
    return String(timestampMs);
  }
}

export function formatRelativeAge(
  timestampMs: number | null | undefined,
  nowMs: number = Date.now(),
): string | null {
  if (typeof timestampMs !== "number" || !Number.isFinite(timestampMs)) {
    return null;
  }
  const diffMs = Math.max(0, nowMs - timestampMs);
  const days = Math.floor(diffMs / 86_400_000);
  if (days < 1) return "today";
  if (days === 1) return "1 day ago";
  if (days < 30) return `${days} days ago`;
  const months = Math.floor(days / 30.44);
  if (months < 12) return months === 1 ? "1 month ago" : `${months} months ago`;
  const years = Math.floor(days / 365.25);
  return years === 1 ? "1 year ago" : `${years} years ago`;
}

export function formatCompactAge(
  timestampMs: number | null | undefined,
  nowMs: number = Date.now(),
): string | null {
  if (typeof timestampMs !== "number" || !Number.isFinite(timestampMs)) {
    return null;
  }
  const diffMs = Math.max(0, nowMs - timestampMs);
  const days = Math.floor(diffMs / 86_400_000);
  if (days < 30) return `${Math.max(1, days)}d`;
  const months = Math.floor(days / 30.44);
  if (months < 12) return `${months}mo`;
  const years = Math.floor(days / 365.25);
  return `${years}y`;
}

export function formatRelativeTime(
  timestampMs: number | null | undefined,
  nowMs: number = Date.now(),
): string | null {
  if (!timestampMs || !Number.isFinite(timestampMs)) return null;
  const s = Math.round((nowMs - timestampMs) / 1000);
  if (s < 0) {
    return -s < 90 ? `in ${-s}s` : `in ${Math.round(-s / 60)}m`;
  }
  if (s < 90) return `${s}s ago`;
  if (s < 5400) return `${Math.round(s / 60)}m ago`;
  if (s < 172_800) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86_400)}d ago`;
}

export function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * Serializes `value` as JSON safe to embed verbatim inside an HTML `<script>`
 * tag (escapes `<`, `>`, `&`, U+2028, and U+2029 so `</script>`, `<!--`, and
 * JS line terminators cannot break out of the script element).
 */
export function safeJsonForScript(value: unknown): string {
  return (JSON.stringify(value) ?? "null")
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}

function hasAsciiControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export interface ParseHttpUrlOptions {
  /** Maximum trimmed input length (defaults to 2048). */
  readonly maxLength?: number;
  /** Prepend `https://` when input omits a scheme (e.g. `example.com/foo`). */
  readonly defaultHttps?: boolean;
}

export function parseHttpUrl(
  raw: string | null | undefined,
  options?: ParseHttpUrlOptions,
): URL | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  const maxLength = options?.maxLength ?? 2048;
  if (!trimmed || trimmed.length > maxLength || hasAsciiControlChars(trimmed)) {
    return null;
  }
  let candidate = trimmed;
  if (options?.defaultHttps && !/^https?:\/\//i.test(trimmed)) {
    if (
      /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ||
      (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) &&
        !/^[a-z0-9.-]+:\d+(?:\/|$)/i.test(trimmed))
    ) {
      return null;
    }
    candidate = `https://${trimmed}`;
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function sanitizeHttpUrl(
  raw: string | null | undefined,
  options?: ParseHttpUrlOptions,
): string | null {
  return parseHttpUrl(raw, options)?.href ?? null;
}

export function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

const utf8Encoder = new TextEncoder();

export function timingSafeEqualString(a: string, b: string): boolean {
  return timingSafeEqualBytes(utf8Encoder.encode(a), utf8Encoder.encode(b));
}

/**
 * Escapes SQLite `LIKE` wildcard characters (`\`, `%`, `_`) so user input is
 * matched literally when paired with `ESCAPE '\'`.
 */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}
