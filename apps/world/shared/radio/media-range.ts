export type MediaRange =
  | { offset?: number; length?: number }
  | { suffix: number };

export type ResolvedMediaRange = { offset: number; length: number };

export function tryResolveMediaRange(
  range: MediaRange,
  objectSize: number,
): ResolvedMediaRange | null {
  if (!Number.isSafeInteger(objectSize) || objectSize <= 0) return null;
  const suffix = "suffix" in range ? range.suffix : undefined;
  if (typeof suffix === "number") {
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    const length = Math.min(Math.trunc(suffix), objectSize);
    return length > 0 ? { offset: objectSize - length, length } : null;
  }
  const rawOffset = "offset" in range ? (range.offset ?? 0) : 0;
  const rawLength = "length" in range ? range.length : undefined;
  if (!Number.isFinite(rawOffset) || rawOffset < 0 || rawOffset >= objectSize) {
    return null;
  }
  const offset = Math.trunc(rawOffset);
  const available = objectSize - offset;
  if (rawLength === undefined) {
    return available > 0 ? { offset, length: available } : null;
  }
  if (!Number.isFinite(rawLength) || rawLength <= 0) return null;
  const length = Math.min(Math.trunc(rawLength), available);
  return length > 0 ? { offset, length } : null;
}

export function resolveMediaRange(
  range: MediaRange,
  objectSize: number,
): ResolvedMediaRange {
  const resolved = tryResolveMediaRange(range, objectSize);
  if (resolved) return resolved;
  const offset =
    "offset" in range &&
    typeof range.offset === "number" &&
    Number.isFinite(range.offset)
      ? Math.max(0, Math.trunc(range.offset))
      : 0;
  return { offset, length: 0 };
}
