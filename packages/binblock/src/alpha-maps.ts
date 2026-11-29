import { alphaField, type BinSurface } from "./surface.js";

const BORDER_LEVELS = [53, 101, 146, 179, 206, 255] as const;

export const REFERENCE_ALPHA_MAP_LABELS: readonly string[] = [
  "00 · Top Black",
  "01 · Bottom Black",
  "02 · Left Black",
  "03 · Right Black",
  "04 · Radial Orb Black",
  "05 · Vignette Black",
  "06 · Pillow Black",
  "07 · Recess Black",
  "08 · Border Black",
  "09 · Top White",
  "10 · Bottom White",
  "11 · Left White",
  "12 · Right White",
  "13 · Radial Orb White",
  "14 · Vignette White",
  "15 · Recess White",
  "16 · Pillow White",
  "17 · Border White",
];

/**
 * Canonical 0..17 Binblock alpha maps matching `libbinblock/lib/reference/reference_set.c`.
 */
export function referenceAlphaMap(index: number, size = 64): BinSurface {
  const idx = Math.max(0, Math.min(17, Math.trunc(index)));
  const color =
    idx < 9 ? ([0, 0, 0, 255] as const) : ([255, 255, 255, 255] as const);
  // Matches BB_REFERENCE_ALPHA_MAP_SPECS geometry order (note 15/16 swap in libbinblock!)
  const geometry = idx < 9 ? idx : idx === 15 ? 7 : idx === 16 ? 6 : idx - 9;

  if (geometry === 0) {
    return alphaField({
      width: size,
      height: size,
      metric: "y",
      radius: size,
      color,
    });
  }
  if (geometry === 1) {
    return alphaField({
      width: size,
      height: size,
      metric: "y",
      centerY: size - 1,
      radius: -size,
      color,
    });
  }
  if (geometry === 2) {
    return alphaField({
      width: size,
      height: size,
      metric: "x",
      radius: size,
      color,
    });
  }
  if (geometry === 3) {
    return alphaField({
      width: size,
      height: size,
      metric: "x",
      centerX: size - 1,
      radius: -size,
      color,
    });
  }
  if (geometry === 4) {
    return alphaField({
      width: size,
      height: size,
      metric: "euclidean",
      direction: "in",
      centerX: (size - 1) / 2,
      centerY: (size - 1) / 2,
      radius: size / 2,
      color,
    });
  }
  if (geometry === 5) {
    return alphaField({
      width: size,
      height: size,
      metric: "euclidean",
      direction: "out",
      centerX: size / 2,
      centerY: size / 2,
      radius: size / 2,
      color,
    });
  }
  if (geometry === 6) {
    return alphaField({
      width: size,
      height: size,
      metric: "chebyshev",
      direction: "in",
      centerX: (size - 1) / 2,
      centerY: (size - 1) / 2,
      radius: size / 2,
      color,
    });
  }
  if (geometry === 7) {
    return alphaField({
      width: size,
      height: size,
      metric: "chebyshev",
      direction: "out",
      centerX: size / 2,
      centerY: size / 2,
      radius: size / 2,
      color,
    });
  }
  return alphaField({
    width: size,
    height: size,
    metric: "border",
    levels: BORDER_LEVELS,
    color,
  });
}
