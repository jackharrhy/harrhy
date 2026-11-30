export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;
export type JsonObject = { [key: string]: JsonValue };
export type JsonArray = JsonValue[];

export type DeltaOp =
  | { op: "set"; path: string[]; value: JsonValue }
  | { op: "del"; path: string[] };

export type StateDelta = {
  fromRev: number;
  toRev: number;
  ops: DeltaOp[];
};

function isPlainObject(v: unknown): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function cloneJson<T extends JsonValue>(value: T): T {
  return structuredClone(value);
}

export function jsonEqual(a: JsonValue, b: JsonValue): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!jsonEqual(a[i]!, b[i]!)) return false;
    }
    return true;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (const k of ka) {
      if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
      if (!jsonEqual(a[k]!, b[k]!)) return false;
    }
    return true;
  }
  return false;
}

/**
 * Chord-inspired structural JSON diff: produces minimal path ops so unchanged
 * object subtrees are skipped on the wire and preserve referential identity
 * when applied on connected clients.
 */
export function diffJson(
  prev: JsonValue,
  next: JsonValue,
  path: string[] = [],
  out: DeltaOp[] = [],
): DeltaOp[] {
  if (jsonEqual(prev, next)) return out;
  if (isPlainObject(prev) && isPlainObject(next)) {
    for (const key of Object.keys(prev)) {
      if (!Object.prototype.hasOwnProperty.call(next, key)) {
        out.push({ op: "del", path: [...path, key] });
      }
    }
    for (const key of Object.keys(next)) {
      if (!Object.prototype.hasOwnProperty.call(prev, key)) {
        out.push({
          op: "set",
          path: [...path, key],
          value: cloneJson(next[key]!),
        });
      } else {
        diffJson(prev[key]!, next[key]!, [...path, key], out);
      }
    }
    return out;
  }
  out.push({ op: "set", path, value: cloneJson(next) });
  return out;
}

function applyOp<T extends JsonValue>(current: T, op: DeltaOp): T {
  if (op.path.length === 0) {
    return (op.op === "set" ? cloneJson(op.value) : null) as T;
  }
  const [head, ...rest] = op.path;
  if (!isPlainObject(current) || head === undefined) return current;
  if (rest.length === 0) {
    const copy: JsonObject = { ...current };
    if (op.op === "del") {
      delete copy[head];
    } else {
      copy[head] = cloneJson(op.value);
    }
    return copy as T;
  }
  const child = current[head];
  const nextChild = applyOp(isPlainObject(child) ? child : ({} as JsonObject), {
    ...op,
    path: rest,
  });
  if (nextChild === child) return current;
  return { ...(current as JsonObject), [head]: nextChild } as T;
}

/**
 * Immutable structural-sharing apply: untouched sibling subtrees keep exact
 * object references (`===`), minimizing downstream UI re-renders.
 */
export function applyDeltaOps<T extends JsonValue>(
  current: T,
  ops: readonly DeltaOp[],
): T {
  let next = current;
  for (const op of ops) {
    next = applyOp(next, op);
  }
  return next;
}
