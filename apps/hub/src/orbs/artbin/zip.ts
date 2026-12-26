import { ContentDisposition } from "remix/headers/content-disposition";

/**
 * Pure-TypeScript, `workerd`-compatible store-mode (method 0) ZIP archive builder.
 *
 * Uses only Web Platform APIs (`Uint8Array`, `DataView`, `TextEncoder`,
 * `ReadableStream`, `Response`) — zero Node.js built-ins.
 */

export interface ZipEntry {
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly modifiedAt?: Date;
}

const UTF8_ENCODER = new TextEncoder();

// ZIP format signatures
const SIG_LOCAL_FILE_HEADER = 0x04034b50;
const SIG_CENTRAL_DIR_HEADER = 0x02014b50;
const SIG_EOCD = 0x06054b50;

// Version 2.0 needed to extract; Unix (3) << 8 | 20 for version made by
const VERSION_NEEDED = 20;
const VERSION_MADE_BY_UNIX = 0x0314;
// Bit 11: Language encoding flag (EFS) — filenames are UTF-8
const FLAG_UTF8 = 0x0800;
// Compression method 0 = Store (no compression)
const METHOD_STORE = 0;
// External file attributes: Unix regular file 0100644 in upper 16 bits
const EXT_ATTR_REGULAR_FILE = 0o100644 << 16;

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

/** Compute standard IEEE 802.3 CRC-32 checksum as an unsigned 32-bit integer. */
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.min(2107, Math.max(1980, date.getUTCFullYear()));
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const hours = date.getUTCHours();
  const minutes = date.getUTCMinutes();
  const seconds2 = Math.floor(date.getUTCSeconds() / 2);

  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  const dosTime = (hours << 11) | (minutes << 5) | seconds2;
  return { dosTime, dosDate };
}

function normalizeEntryName(raw: string): string {
  const normalized = raw
    .replaceAll("\\", "/")
    .replace(/^\/+/, "")
    .split("/")
    .filter(
      (segment) => segment.length > 0 && segment !== "." && segment !== "..",
    )
    .join("/");
  return normalized || "file";
}

interface CentralDirRecord {
  readonly nameBytes: Uint8Array;
  readonly crc: number;
  readonly size: number;
  readonly dosTime: number;
  readonly dosDate: number;
  readonly localHeaderOffset: number;
}

function buildLocalFileHeader(
  nameBytes: Uint8Array,
  crc: number,
  size: number,
  dosTime: number,
  dosDate: number,
): Uint8Array {
  const header = new Uint8Array(30 + nameBytes.length);
  const view = new DataView(header.buffer);
  view.setUint32(0, SIG_LOCAL_FILE_HEADER, true);
  view.setUint16(4, VERSION_NEEDED, true);
  view.setUint16(6, FLAG_UTF8, true);
  view.setUint16(8, METHOD_STORE, true);
  view.setUint16(10, dosTime, true);
  view.setUint16(12, dosDate, true);
  view.setUint32(14, crc, true);
  view.setUint32(18, size, true);
  view.setUint32(22, size, true);
  view.setUint16(26, nameBytes.length, true);
  view.setUint16(28, 0, true);
  header.set(nameBytes, 30);
  return header;
}

function buildCentralDirectoryAndEocd(
  records: readonly CentralDirRecord[],
  centralDirOffset: number,
): Uint8Array {
  let centralDirSize = 0;
  for (const rec of records) {
    centralDirSize += 46 + rec.nameBytes.length;
  }

  const out = new Uint8Array(centralDirSize + 22);
  const view = new DataView(out.buffer);
  let pos = 0;

  for (const rec of records) {
    view.setUint32(pos + 0, SIG_CENTRAL_DIR_HEADER, true);
    view.setUint16(pos + 4, VERSION_MADE_BY_UNIX, true);
    view.setUint16(pos + 6, VERSION_NEEDED, true);
    view.setUint16(pos + 8, FLAG_UTF8, true);
    view.setUint16(pos + 10, METHOD_STORE, true);
    view.setUint16(pos + 12, rec.dosTime, true);
    view.setUint16(pos + 14, rec.dosDate, true);
    view.setUint32(pos + 16, rec.crc, true);
    view.setUint32(pos + 20, rec.size, true);
    view.setUint32(pos + 24, rec.size, true);
    view.setUint16(pos + 28, rec.nameBytes.length, true);
    view.setUint16(pos + 30, 0, true);
    view.setUint16(pos + 32, 0, true);
    view.setUint16(pos + 34, 0, true);
    view.setUint16(pos + 36, 0, true);
    view.setUint32(pos + 38, EXT_ATTR_REGULAR_FILE, true);
    view.setUint32(pos + 42, rec.localHeaderOffset, true);
    out.set(rec.nameBytes, pos + 46);
    pos += 46 + rec.nameBytes.length;
  }

  // End of Central Directory (EOCD)
  view.setUint32(pos + 0, SIG_EOCD, true);
  view.setUint16(pos + 4, 0, true);
  view.setUint16(pos + 6, 0, true);
  view.setUint16(pos + 8, records.length, true);
  view.setUint16(pos + 10, records.length, true);
  view.setUint32(pos + 12, centralDirSize, true);
  view.setUint32(pos + 16, centralDirOffset, true);
  view.setUint16(pos + 20, 0, true);

  return out;
}

function toAsyncIterator<T>(
  source: AsyncIterable<T> | Iterable<T>,
): AsyncIterator<T> {
  if (Symbol.asyncIterator in source) {
    return (source as AsyncIterable<T>)[Symbol.asyncIterator]();
  }
  const syncIter = (source as Iterable<T>)[Symbol.iterator]();
  return {
    async next() {
      return syncIter.next();
    },
    async return() {
      syncIter.return?.();
      return { value: undefined, done: true };
    },
  };
}

/**
 * Create a streaming store-mode ZIP `ReadableStream<Uint8Array>` from an
 * async or sync iterable of entries. Entries are pulled lazily so file
 * payloads are streamed out without buffering the full archive in memory.
 */
export function createZipStream(
  entries: AsyncIterable<ZipEntry> | Iterable<ZipEntry>,
): ReadableStream<Uint8Array> {
  const iterator = toAsyncIterator(entries);
  const records: CentralDirRecord[] = [];
  let offset = 0;
  let finished = false;

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (finished) return;
      const next = await iterator.next();
      if (next.done) {
        finished = true;
        const trailer = buildCentralDirectoryAndEocd(records, offset);
        controller.enqueue(trailer);
        controller.close();
        return;
      }

      const entry = next.value;
      const nameBytes = UTF8_ENCODER.encode(normalizeEntryName(entry.name));
      const crc = crc32(entry.bytes);
      const size = entry.bytes.byteLength;
      const { dosTime, dosDate } = toDosDateTime(
        entry.modifiedAt ?? new Date(),
      );
      const localHeaderOffset = offset;

      const localHeader = buildLocalFileHeader(
        nameBytes,
        crc,
        size,
        dosTime,
        dosDate,
      );

      records.push({
        nameBytes,
        crc,
        size,
        dosTime,
        dosDate,
        localHeaderOffset,
      });

      controller.enqueue(localHeader);
      if (size > 0) {
        controller.enqueue(entry.bytes);
      }
      offset += localHeader.byteLength + size;
    },
    async cancel() {
      finished = true;
      await iterator.return?.();
    },
  });
}

/** Collect a store-mode ZIP archive into a single `Uint8Array`. */
export async function buildZipBytes(
  entries: AsyncIterable<ZipEntry> | Iterable<ZipEntry>,
): Promise<Uint8Array> {
  const stream = createZipStream(entries);
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let totalLength = 0;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    chunks.push(value);
    totalLength += value.byteLength;
  }

  const result = new Uint8Array(totalLength);
  let pos = 0;
  for (const chunk of chunks) {
    result.set(chunk, pos);
    pos += chunk.byteLength;
  }
  return result;
}

function sanitizeDownloadFilename(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[\r\n"\\]/g, "_")
    .replaceAll("/", "_");
  const base = cleaned || "archive";
  return base.toLowerCase().endsWith(".zip") ? base : `${base}.zip`;
}

/** Create a streaming HTTP `Response` serving a store-mode ZIP attachment. */
export function createStreamingZipResponse(
  entries: AsyncIterable<ZipEntry> | Iterable<ZipEntry>,
  filename: string,
  init?: ResponseInit,
): Response {
  const safeName = sanitizeDownloadFilename(filename);
  const headers = new Headers(init?.headers);
  if (!headers.has("Content-Type")) {
    headers.set("Content-Type", "application/zip");
  }
  if (!headers.has("X-Content-Type-Options")) {
    headers.set("X-Content-Type-Options", "nosniff");
  }
  if (!headers.has("Content-Disposition")) {
    headers.set(
      "Content-Disposition",
      new ContentDisposition({
        type: "attachment",
        filename: safeName,
        filenameSplat: `UTF-8''${encodeURIComponent(safeName)}`,
      }).toString(),
    );
  }
  return new Response(createZipStream(entries), {
    ...init,
    headers,
  });
}
