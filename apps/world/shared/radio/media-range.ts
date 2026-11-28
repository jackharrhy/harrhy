export type MediaRange =
  | { offset?: number; length?: number }
  | { suffix: number };

export type ResolvedMediaRange = { offset: number; length: number };

export function resolveMediaRange(
  range: MediaRange,
  objectSize: number,
): ResolvedMediaRange {
  const suffix = "suffix" in range ? range.suffix : undefined;
  if (typeof suffix === "number") {
    const length = Math.min(suffix, objectSize);
    return { offset: objectSize - length, length };
  }
  const offset = "offset" in range ? (range.offset ?? 0) : 0;
  const length = "length" in range ? range.length : undefined;
  return { offset, length: length ?? objectSize - offset };
}
