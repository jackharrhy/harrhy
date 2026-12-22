/**
 * Seeded randomized testing. Every property runs from `PLOW_TEST_SEED` (fixed
 * by default, so CI is deterministic) and a failure names the seed and run to
 * reproduce it: `PLOW_TEST_SEED=123 pnpm --filter @harrhy/hub test`.
 * `PLOW_TEST_RUNS=10` multiplies the run counts for a longer soak.
 */

const SEED = Number(process.env.PLOW_TEST_SEED ?? 20261222) >>> 0;
const RUNS_SCALE = Math.max(1, Number(process.env.PLOW_TEST_RUNS ?? 1) || 1);

export interface Rng {
  /** Uniform in [0, 1). */
  next(): number;
  /** Integer in [lo, hi]. */
  int(lo: number, hi: number): number;
  float(lo: number, hi: number): number;
  bool(p?: number): boolean;
  pick<T>(items: readonly T[]): T;
  string(maxLength?: number, alphabet?: string): string;
  /** Arbitrary JSON-ish junk, biased towards `keys` so parsers see their own field names. */
  junk(keys?: readonly string[], depth?: number): unknown;
}

/** mulberry32: tiny, fast, and good enough to shake out edge cases. */
function createRng(seed: number): Rng {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo: number, hi: number) =>
    lo + Math.floor(next() * (hi - lo + 1));
  const pick = <T>(items: readonly T[]): T => items[int(0, items.length - 1)]!;
  const string = (
    maxLength = 12,
    alphabet = "abcXYZ019 -_:/.%?#&=é漢\u0000\n\t'\"<>",
  ) =>
    Array.from({ length: int(0, maxLength) }, () =>
      pick(Array.from(alphabet)),
    ).join("");
  const odd: readonly unknown[] = [
    null,
    undefined,
    true,
    false,
    0,
    -0,
    1,
    -1,
    NaN,
    Infinity,
    -Infinity,
    1e308,
    2 ** 53,
    0.5,
    "",
    " ",
    "0",
    "null",
    "None",
    "No Data",
    "__proto__",
    "constructor",
    "toString",
    "https://evil.example/x.jpg",
    "//evil.example/x.jpg",
    "javascript:alert(1)",
    "/map/Cctv/1",
    "Enabled",
    [],
    {},
  ];
  function junk(keys: readonly string[] = [], depth = 3): unknown {
    const roll = next();
    if (depth <= 0 || roll < 0.35) return pick(odd);
    if (roll < 0.5) return string();
    if (roll < 0.6) return int(-1e6, 1e6) / pick([1, 10, 1000]);
    if (roll < 0.78)
      return Array.from({ length: int(0, 4) }, () => junk(keys, depth - 1));
    const obj: Record<string, unknown> = {};
    for (let i = int(0, 6); i > 0; i--) {
      const key = keys.length && next() < 0.8 ? pick(keys) : string(6);
      obj[key] = junk(keys, depth - 1);
    }
    return obj;
  }
  return {
    next,
    int,
    float: (lo, hi) => lo + next() * (hi - lo),
    bool: (p = 0.5) => next() < p,
    pick,
    string,
    junk,
  };
}

/**
 * Runs `check` `runs` times with independent seeded generators. Failures are
 * rethrown with the seed and run index so they reproduce exactly.
 */
export async function property(
  runs: number,
  check: (r: Rng, run: number) => void | Promise<void>,
): Promise<void> {
  const total = Math.round(runs * RUNS_SCALE);
  for (let run = 0; run < total; run++) {
    const r = createRng(Math.imul(SEED ^ run, 0x9e3779b1) ^ run);
    try {
      await check(r, run);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(
        `${message}\n[reproduce: PLOW_TEST_SEED=${SEED}, run ${run}]`,
        { cause: err },
      );
    }
  }
}
