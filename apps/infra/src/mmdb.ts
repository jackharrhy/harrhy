/**
 * A MaxMind DB (`.mmdb`) reader that reads through a byte-range callback, so
 * the 125 MB DB-IP Lite file can stay in R2 and a lookup touches only the few
 * pages on its path. Pages are cached, so the top of the search tree, which
 * every lookup walks, is read once.
 *
 * Format: https://maxmind.github.io/MaxMind-DB/
 */

export type ReadRange = (offset: number, length: number) => Promise<Uint8Array>;

type Value =
  | string
  | number
  | boolean
  | Uint8Array
  | Value[]
  | { [key: string]: Value };

const PAGE = 4096;
const MAX_PAGES = 4096;
const METADATA_MARKER = new Uint8Array([
  0xab,
  0xcd,
  0xef,
  ...new TextEncoder().encode("MaxMind.com"),
]);
const DATA_SEPARATOR = 16;
const utf8 = new TextDecoder();

/** Random access over a ReadRange, in cached pages. */
function pagedBytes(read: ReadRange, size: number) {
  const pages = new Map<number, Promise<Uint8Array>>();
  const page = (n: number) => {
    let p = pages.get(n);
    if (!p) {
      if (pages.size >= MAX_PAGES) pages.delete(pages.keys().next().value!);
      const offset = n * PAGE;
      p = read(offset, Math.min(PAGE, size - offset));
      pages.set(n, p);
      p.catch(() => pages.delete(n));
    }
    return p;
  };
  return async (offset: number, length: number): Promise<Uint8Array> => {
    const first = Math.floor(offset / PAGE);
    const last = Math.floor((offset + length - 1) / PAGE);
    if (first === last) {
      const p = await page(first);
      const start = offset - first * PAGE;
      return p.subarray(start, start + length);
    }
    const out = new Uint8Array(length);
    let written = 0;
    for (let n = first; n <= last; n++) {
      const p = await page(n);
      const start = n === first ? offset - first * PAGE : 0;
      const chunk = p.subarray(
        start,
        Math.min(p.length, start + length - written),
      );
      out.set(chunk, written);
      written += chunk.length;
    }
    return out;
  };
}

const uint = (b: Uint8Array) => b.reduce((n, x) => n * 256 + x, 0);

/**
 * Decodes the data-section value at `offset` (relative to `base`). `bytes`
 * reads absolute offsets. Returns the value and the offset just past it.
 */
export async function decodeValue(
  bytes: (offset: number, length: number) => Promise<Uint8Array>,
  base: number,
  offset: number,
): Promise<[Value, number]> {
  const [ctrl] = await bytes(base + offset, 1);
  let pos = offset + 1;
  let type = ctrl! >> 5;
  if (type === 0) {
    const [ext] = await bytes(base + pos, 1);
    type = 7 + ext!;
    pos += 1;
  }

  if (type === 1) {
    const ss = (ctrl! >> 3) & 3;
    const vvv = ctrl! & 7;
    const extra = await bytes(base + pos, ss + 1);
    pos += ss + 1;
    const target =
      ss === 0
        ? vvv * 256 + uint(extra)
        : ss === 1
          ? vvv * 65536 + uint(extra) + 2048
          : ss === 2
            ? vvv * 16777216 + uint(extra) + 526336
            : uint(extra);
    const [value] = await decodeValue(bytes, base, target);
    return [value, pos];
  }

  let size = ctrl! & 31;
  if (size >= 29) {
    const n = size - 28;
    const extra = uint(await bytes(base + pos, n));
    pos += n;
    size = size === 29 ? 29 + extra : size === 30 ? 285 + extra : 65821 + extra;
  }

  switch (type) {
    case 2:
      return [utf8.decode(await bytes(base + pos, size)), pos + size];
    case 3: {
      const b = await bytes(base + pos, 8);
      return [new DataView(b.buffer, b.byteOffset, 8).getFloat64(0), pos + 8];
    }
    case 4:
      return [(await bytes(base + pos, size)).slice(), pos + size];
    case 5:
    case 6:
    case 9:
    case 10:
      return [size === 0 ? 0 : uint(await bytes(base + pos, size)), pos + size];
    case 8: {
      if (size === 0) return [0, pos];
      const b = await bytes(base + pos, size);
      const n = uint(b);
      return [size === 4 ? n | 0 : n, pos + size];
    }
    case 7: {
      const map: Record<string, Value> = {};
      for (let i = 0; i < size; i++) {
        const [key, afterKey] = await decodeValue(bytes, base, pos);
        const [value, afterValue] = await decodeValue(bytes, base, afterKey);
        map[String(key)] = value;
        pos = afterValue;
      }
      return [map, pos];
    }
    case 11: {
      const list: Value[] = [];
      for (let i = 0; i < size; i++) {
        const [value, after] = await decodeValue(bytes, base, pos);
        list.push(value);
        pos = after;
      }
      return [list, pos];
    }
    case 14:
      return [size !== 0, pos];
    case 15: {
      const b = await bytes(base + pos, 4);
      return [new DataView(b.buffer, b.byteOffset, 4).getFloat32(0), pos + 4];
    }
    default:
      throw new Error(`mmdb: unsupported data type ${type}`);
  }
}

function lastIndexOf(haystack: Uint8Array, needle: Uint8Array): number {
  outer: for (let i = haystack.length - needle.length; i >= 0; i--) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

const bytesToBits = (bytes: number[]) =>
  bytes.flatMap((b) => Array.from({ length: 8 }, (_, i) => (b >> (7 - i)) & 1));

/** IPv4 or IPv6 text to its bits, most significant first; null if not an IP. */
export function ipBits(rawIp: string): number[] | null {
  let ip = rawIp.trim();
  if (ip.startsWith("[") && ip.endsWith("]")) ip = ip.slice(1, -1);
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) {
    const parts = ip.split(".").map(Number);
    return parts.every((p) => p <= 255) ? bytesToBits(parts) : null;
  }
  if (!ip.includes(":")) return null;
  let text = ip.split("%")[0]!;
  const v4 = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(text);
  if (v4) {
    const parts = v4[1]!.split(".").map(Number);
    if (!parts.every((p) => p <= 255)) return null;
    const [a, b, c, d] = parts;
    text =
      text.slice(0, -v4[1]!.length) +
      `${((a! << 8) | b!).toString(16)}:${((c! << 8) | d!).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null;
  const groups = [...head, ...Array<string>(missing).fill("0"), ...tail];
  if (!groups.every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return null;
  const nums = groups.map((g) => parseInt(g, 16));
  if (
    nums[0] === 0 &&
    nums[1] === 0 &&
    nums[2] === 0 &&
    nums[3] === 0 &&
    nums[4] === 0 &&
    nums[5] === 0xffff
  ) {
    return bytesToBits([
      nums[6]! >> 8,
      nums[6]! & 255,
      nums[7]! >> 8,
      nums[7]! & 255,
    ]);
  }
  return bytesToBits(nums.flatMap((n) => [n >> 8, n & 255]));
}

export interface Mmdb {
  readonly buildEpoch: number;
  lookup(ip: string): Promise<Value | null>;
}

export async function openMmdb(read: ReadRange, size: number): Promise<Mmdb> {
  const bytes = pagedBytes(read, size);
  const tailLength = Math.min(size, 128 * 1024);
  const tail = await read(size - tailLength, tailLength);
  const marker = lastIndexOf(tail, METADATA_MARKER);
  if (marker < 0) throw new Error("mmdb: metadata marker not found");
  const metaStart = size - tailLength + marker + METADATA_MARKER.length;
  const [meta] = (await decodeValue(bytes, metaStart, 0)) as [
    Record<string, Value>,
    number,
  ];
  const nodeCount = meta.node_count as number;
  const recordSize = meta.record_size as number;
  const ipVersion = meta.ip_version as number;
  const nodeBytes = (recordSize * 2) / 8;
  const treeSize = nodeCount * nodeBytes;
  const dataBase = treeSize + DATA_SEPARATOR;

  async function record(node: number, bit: number): Promise<number> {
    const b = await bytes(node * nodeBytes, nodeBytes);
    if (recordSize === 24)
      return bit ? uint(b.subarray(3, 6)) : uint(b.subarray(0, 3));
    if (recordSize === 32)
      return bit ? uint(b.subarray(4, 8)) : uint(b.subarray(0, 4));
    if (recordSize === 28) {
      return bit
        ? (b[3]! & 0x0f) * 16777216 + uint(b.subarray(4, 7))
        : (b[3]! >> 4) * 16777216 + uint(b.subarray(0, 3));
    }
    throw new Error(`mmdb: unsupported record size ${recordSize}`);
  }

  // IPv4 addresses live under ::/96 in an IPv6 tree.
  let ipv4Start = 0;
  if (ipVersion === 6) {
    for (let i = 0; i < 96 && ipv4Start < nodeCount; i++) {
      ipv4Start = await record(ipv4Start, 0);
    }
  }

  return {
    buildEpoch: meta.build_epoch as number,
    async lookup(ip) {
      const bits = ipBits(ip);
      if (!bits) return null;
      if (bits.length === 128 && ipVersion === 4) return null;
      let node = bits.length === 32 && ipVersion === 6 ? ipv4Start : 0;
      for (const bit of bits) {
        if (node >= nodeCount) break;
        node = await record(node, bit);
      }
      if (node <= nodeCount) return null;
      const [value] = await decodeValue(
        bytes,
        dataBase,
        node - nodeCount - DATA_SEPARATOR,
      );
      return value;
    },
  };
}
