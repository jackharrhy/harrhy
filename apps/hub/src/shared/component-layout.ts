/**
 * Pure shared layout/prop resolvers used by BOTH:
 * - Remix 3 SSR public rendering (`apps/hub/src/views/plugin-components.tsx`)
 * - TipTap NodeView editor canvas (`apps/hub/src/client/prose-plugins.ts`)
 *
 * Keeps alignment, rotation, border, adornment, and sticker interpretation in
 * one place so editor and live site never drift.
 */

export interface PlacedSticker {
  id: string;
  kind: string;
  x: number;
  y: number;
  rot?: number;
  imgSrc?: string;
  filter?: string;
}

interface ImageAdornmentLayer {
  src: string;
  style?: string;
}

export interface ResolvedRisoImageLayout {
  src: string;
  alt: string;
  width?: number;
  risoInk: string;
  adornment: string;
  label: string;
  caption: string;
  rotate: number;
  borderStyle: string;
  borderColor: string;
  borderWidth: string;
  borderCss?: string;
  align: "center" | "left";
  adornments: ImageAdornmentLayer[];
  stickers: PlacedSticker[];
}

function parseAdornmentLayers(raw: string | undefined): ImageAdornmentLayer[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((a): a is ImageAdornmentLayer =>
      Boolean(
        a &&
        typeof a === "object" &&
        typeof (a as ImageAdornmentLayer).src === "string",
      ),
    );
  } catch {
    return [];
  }
}

function parsePlacedStickers(raw: string | undefined): PlacedSticker[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is PlacedSticker =>
      Boolean(
        item &&
        typeof item === "object" &&
        typeof (item as PlacedSticker).kind === "string",
      ),
    );
  } catch {
    return [];
  }
}

export function resolveRisoImageLayout(
  props: Record<string, string>,
): ResolvedRisoImageLayout {
  const src = props.src ?? "";
  const label = props.label ?? "";
  const caption = props.caption ?? "";
  const alt = props.alt || label || caption || "";
  const rawWidth = props.width ? Number(props.width) : undefined;
  const width =
    rawWidth && Number.isFinite(rawWidth) && rawWidth > 0
      ? rawWidth
      : undefined;
  const risoInk =
    props.riso && props.riso !== "false"
      ? props.riso === "true"
        ? "blue"
        : props.riso
      : "";
  const adornment = props.adornment ?? "";
  const rawRotate = props.rotate ? Number(props.rotate) : 0;
  const rotate = Number.isFinite(rawRotate) ? rawRotate : 0;
  const borderStyle = props.borderStyle ?? "";
  const borderColor = props.borderColor || "cornflowerblue";
  const borderWidth =
    props.borderWidth || (borderStyle === "ridge" ? "1.25rem" : "2px");
  const borderCss = borderStyle
    ? `${borderWidth} ${borderStyle} ${borderColor}`
    : undefined;
  const align: "center" | "left" = props.align === "center" ? "center" : "left";

  return {
    src,
    alt,
    width,
    risoInk,
    adornment,
    label,
    caption,
    rotate,
    borderStyle,
    borderColor,
    borderWidth,
    borderCss,
    align,
    adornments: parseAdornmentLayers(props.adornments),
    stickers: parsePlacedStickers(props.stickers),
  };
}
