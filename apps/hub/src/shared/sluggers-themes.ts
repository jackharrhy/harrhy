type SluggersThemeId =
  | "sky"
  | "mario"
  | "yoshi"
  | "peach"
  | "daisy"
  | "wario"
  | "bowser"
  | "dk";

export interface SluggersThemePreset {
  readonly id: SluggersThemeId;
  readonly label: string;
  readonly bg: string;
  readonly headerBg: string;
  readonly surface: string;
  readonly surfaceRaised: string;
  readonly accent: string;
  readonly swatch: string;
}

export const SLUGGERS_THEMES: readonly SluggersThemePreset[] = [
  {
    id: "sky",
    label: "Stadium Blue",
    bg: "#1d56bf",
    headerBg: "rgba(14, 38, 88, 0.45)",
    surface: "#234f99",
    surfaceRaised: "#2f5fac",
    accent: "#ffd43b",
    swatch: "#2d6ce0",
  },
  {
    id: "mario",
    label: "Mario Red",
    bg: "#9e232b",
    headerBg: "rgba(68, 12, 16, 0.5)",
    surface: "#741b21",
    surfaceRaised: "#89232a",
    accent: "#ffd43b",
    swatch: "#d6363f",
  },
  {
    id: "yoshi",
    label: "Yoshi Green",
    bg: "#1b7444",
    headerBg: "rgba(11, 50, 28, 0.48)",
    surface: "#155533",
    surfaceRaised: "#1e6a41",
    accent: "#fde047",
    swatch: "#269e5c",
  },
  {
    id: "peach",
    label: "Peach Rose",
    bg: "#962f63",
    headerBg: "rgba(62, 16, 40, 0.48)",
    surface: "#6e2349",
    surfaceRaised: "#852d5a",
    accent: "#fde68a",
    swatch: "#c94687",
  },
  {
    id: "daisy",
    label: "Daisy Orange",
    bg: "#ad4e18",
    headerBg: "rgba(72, 30, 8, 0.48)",
    surface: "#803812",
    surfaceRaised: "#964619",
    accent: "#fef08a",
    swatch: "#df6b26",
  },
  {
    id: "wario",
    label: "Wario Purple",
    bg: "#572e9c",
    headerBg: "rgba(34, 16, 66, 0.5)",
    surface: "#412275",
    surfaceRaised: "#532d8f",
    accent: "#facc15",
    swatch: "#7746c7",
  },
  {
    id: "bowser",
    label: "Bowser Slate",
    bg: "#2d2b38",
    headerBg: "rgba(16, 14, 22, 0.58)",
    surface: "#201e29",
    surfaceRaised: "#2e2b3b",
    accent: "#fb923c",
    swatch: "#ea580c",
  },
  {
    id: "dk",
    label: "DK Jungle",
    bg: "#136269",
    headerBg: "rgba(8, 42, 46, 0.5)",
    surface: "#0f494f",
    surfaceRaised: "#165d63",
    accent: "#facc15",
    swatch: "#1c8b94",
  },
] as const;

export const SLUGGERS_THEME_IDS = new Set<string>(
  SLUGGERS_THEMES.map((t) => t.id),
);

export const DEFAULT_LEAGUE_EMOJI = "⚾";

export function resolveSluggersTheme(
  id: string | null | undefined,
): SluggersThemePreset {
  if (!id) return SLUGGERS_THEMES[0]!;
  return SLUGGERS_THEMES.find((t) => t.id === id) ?? SLUGGERS_THEMES[0]!;
}

export function sanitizeLeagueEmoji(raw: string | null | undefined): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return DEFAULT_LEAGUE_EMOJI;
  // Cap grapheme-ish length cleanly without breaking multi-codepoint emojis
  return Array.from(trimmed).slice(0, 4).join("");
}

export interface SeasonStatusDisplay {
  readonly inSeason: boolean;
  readonly badge: string;
  readonly detail: string;
  readonly tooltip: string | null;
}

function formatShortDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatRelativeAgo(iso: string, nowMs: number): string | null {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  const diffDays = Math.max(0, Math.floor((nowMs - ms) / 86_400_000));
  if (diffDays === 0) return "today";
  if (diffDays === 1) return "yesterday";
  if (diffDays < 30) return `${diffDays} days ago`;
  const months = Math.floor(diffDays / 30.4375);
  if (months < 12) return `${months} month${months === 1 ? "" : "s"} ago`;
  const years = Math.floor(months / 12);
  const remMonths = months % 12;
  if (remMonths === 0) return `${years} year${years === 1 ? "" : "s"} ago`;
  return `${years}y ${remMonths}m ago`;
}

export function formatSeasonStatus(
  input: {
    seasonNumber: number | null | undefined;
    state: string | null | undefined;
    startedAt?: string | null;
    endedAt?: string | null;
  },
  nowMs: number = Date.now(),
): SeasonStatusDisplay {
  const num = input.seasonNumber ?? null;
  const state = input.state ?? null;
  const startLabel = formatShortDate(input.startedAt);
  const endLabel = formatShortDate(input.endedAt);

  if (num === null || !state) {
    return {
      inSeason: false,
      badge: "Out of season",
      detail: "No seasons yet",
      tooltip: null,
    };
  }

  const isFinished = state === "finished" || Boolean(input.endedAt);
  if (isFinished) {
    const ago = input.endedAt ? formatRelativeAgo(input.endedAt, nowMs) : null;
    const detail = ago
      ? `Season ${num} ended ${ago}`
      : endLabel
        ? `Season ${num} ended ${endLabel}`
        : `Season ${num} finished`;
    const tooltip =
      startLabel && endLabel
        ? `Season ${num}: ${startLabel} – ${endLabel}`
        : endLabel
          ? `Season ${num} ended ${endLabel}`
          : null;
    return {
      inSeason: false,
      badge: "Out of season",
      detail,
      tooltip,
    };
  }

  const stateLabel =
    state === "pre-season"
      ? "Pre-season"
      : state === "drafting"
        ? "Drafting"
        : state === "playing"
          ? "In season"
          : state;
  const detail = startLabel
    ? `Season ${num} (${stateLabel}, started ${startLabel})`
    : `Season ${num} (${stateLabel})`;
  return {
    inSeason: true,
    badge: `Season ${num}`,
    detail,
    tooltip: startLabel ? `Started ${startLabel}` : null,
  };
}
