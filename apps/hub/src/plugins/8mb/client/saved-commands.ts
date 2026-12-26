export const DEFAULT_COMMAND =
  "-vsync vfr -c:v libx264 -preset fast -threads 2 -crf 22 -c:a aac output.mp4";

export const DEFAULT_FAVORITES: Readonly<Record<string, string>> = {
  "H.264 video": DEFAULT_COMMAND,
  "Extract MP3": "-vn -acodec libmp3lame -q:a 2 audio.mp3",
  "GIF · 10 fps": '-vf "fps=10,scale=320:-1:flags=lanczos" -c:v gif output.gif',
};

const FAVORITES_STORAGE_KEY = "8mb-favorites";

export function loadSavedCommands(
  storage: Pick<Storage, "getItem"> | undefined = typeof localStorage !==
  "undefined"
    ? localStorage
    : undefined,
): Record<string, string> {
  if (!storage) return { ...DEFAULT_FAVORITES };
  try {
    const raw = storage.getItem(FAVORITES_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_FAVORITES };
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return Object.fromEntries(
        Object.entries(parsed).filter(
          (entry): entry is [string, string] =>
            Boolean(entry[0]) && typeof entry[1] === "string",
        ),
      );
    }
  } catch {
    // Ignore corrupt or blocked storage and fall back to defaults.
  }
  return { ...DEFAULT_FAVORITES };
}

export function persistSavedCommands(
  favorites: Record<string, string>,
  storage: Pick<Storage, "setItem"> | undefined = typeof localStorage !==
  "undefined"
    ? localStorage
    : undefined,
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(favorites));
    return true;
  } catch {
    return false;
  }
}

export function renameSavedCommand(
  favorites: Record<string, string>,
  previousName: string,
  nextName: string,
): Record<string, string> {
  const trimmed = nextName.trim();
  if (!trimmed || !(previousName in favorites)) return favorites;
  if (trimmed === previousName) return { ...favorites };
  const entries: [string, string][] = [];
  for (const [key, command] of Object.entries(favorites)) {
    if (key === previousName) {
      entries.push([trimmed, command]);
    } else if (key !== trimmed) {
      entries.push([key, command]);
    }
  }
  return Object.fromEntries(entries);
}

export function inferOutputMime(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".mp4")) return "video/mp4";
  if (lower.endsWith(".webm")) return "video/webm";
  if (lower.endsWith(".mp3")) return "audio/mpeg";
  if (lower.endsWith(".gif")) return "image/gif";
  return "application/octet-stream";
}

export class FfmpegCancelledError extends Error {
  constructor() {
    super("Command stopped.");
    this.name = "FfmpegCancelledError";
  }
}
