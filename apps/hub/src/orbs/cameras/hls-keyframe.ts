/**
 * Pure-TypeScript HLS MPEG-TS -> H.264 Annex B IDR keyframe extractor.
 *
 * Streams only the leading portion of the newest `.ts` segment (canceling the
 * response body reader as soon as the first IDR keyframe finishes) and outputs
 * a self-contained Annex B access unit (`SPS + PPS + IDR`) ready for R2 storage,
 * browser WebCodecs `VideoDecoder`, or zero-reencode MP4 muxing.
 *
 * Zero external dependencies and 100% `workerd`-safe.
 */
import type { FeedFetch } from "../../shared/feed-fetch.ts";

const TS_PACKET_SIZE = 188;
const TS_SYNC_BYTE = 0x47;
const STREAM_TYPE_H264 = 0x1b;
const DEFAULT_MAX_BYTES = 512 * 1024;
const DEFAULT_TIMEOUT_MS = 12_000;

export interface ParsedM3u8 {
  readonly isMaster: boolean;
  readonly urls: readonly string[];
}

/**
 * Parses an HLS M3U8 playlist, resolving all variant or segment URLs against `baseUrl`
 * (which should be `response.url` after redirects).
 * For master playlists, variants are ordered highest-bandwidth first.
 */
export function parseM3u8(playlist: string, baseUrl: string): ParsedM3u8 {
  const lines = playlist
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const variants: { bandwidth: number; url: string }[] = [];
  const segments: string[] = [];
  let pendingBandwidth: number | null = null;

  for (const line of lines) {
    if (line.startsWith("#EXT-X-STREAM-INF:")) {
      const m = /BANDWIDTH=(\d+)/i.exec(line);
      pendingBandwidth = m ? Number(m[1]) : 0;
      continue;
    }
    if (line.startsWith("#")) continue;
    let resolved: string;
    try {
      resolved = new URL(line, baseUrl).toString();
    } catch {
      pendingBandwidth = null;
      continue;
    }
    if (pendingBandwidth !== null) {
      variants.push({ bandwidth: pendingBandwidth, url: resolved });
      pendingBandwidth = null;
    } else {
      segments.push(resolved);
    }
  }

  if (variants.length > 0) {
    variants.sort((a, b) => b.bandwidth - a.bandwidth);
    return { isMaster: true, urls: variants.map((v) => v.url) };
  }
  return { isMaster: false, urls: segments };
}

export interface AnnexBKeyframe {
  readonly annexB: Uint8Array;
  readonly sps: Uint8Array;
  readonly pps: Uint8Array;
  readonly idr: Uint8Array;
}

interface NalSlice {
  readonly type: number;
  readonly start: number;
  readonly end: number;
}

function findNextStartCode(
  data: Uint8Array,
  from: number,
): { offset: number; len: number } | null {
  const limit = data.length - 3;
  for (let i = from; i <= limit; i++) {
    if (data[i] === 0 && data[i + 1] === 0) {
      if (data[i + 2] === 1) {
        return { offset: i, len: 3 };
      }
      if (i + 3 < data.length && data[i + 2] === 0 && data[i + 3] === 1) {
        return { offset: i, len: 4 };
      }
    }
  }
  return null;
}

function concatAnnexBNals(nals: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const nal of nals) total += 4 + nal.byteLength;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const nal of nals) {
    out[pos] = 0;
    out[pos + 1] = 0;
    out[pos + 2] = 0;
    out[pos + 3] = 1;
    pos += 4;
    out.set(nal, pos);
    pos += nal.byteLength;
  }
  return out;
}

/**
 * Extracts the first complete H.264 `SPS + PPS + IDR` Annex B keyframe from an
 * MPEG-TS byte buffer.
 *
 * When `flush` is `false` (streaming mode), returns non-null only once a
 * subsequent NAL start code confirms the IDR slice has finished.
 * When `flush` is `true` (EOF mode), accepts an IDR slice running to the end of
 * the PES buffer.
 */
export function extractAnnexBKeyframeFromTs(
  tsBytes: Uint8Array,
  flush = false,
): AnnexBKeyframe | null {
  let syncOffset = 0;
  while (
    syncOffset + TS_PACKET_SIZE <= tsBytes.length &&
    tsBytes[syncOffset] !== TS_SYNC_BYTE
  ) {
    syncOffset += 1;
  }
  if (syncOffset + TS_PACKET_SIZE > tsBytes.length) return null;

  let pmtPid = -1;
  let videoPid = -1;
  const videoChunks: Uint8Array[] = [];
  let videoTotalLen = 0;

  for (
    let pos = syncOffset;
    pos + TS_PACKET_SIZE <= tsBytes.length;
    pos += TS_PACKET_SIZE
  ) {
    if (tsBytes[pos] !== TS_SYNC_BYTE) continue;
    const pusi = (tsBytes[pos + 1]! & 0x40) !== 0;
    const pid = ((tsBytes[pos + 1]! & 0x1f) << 8) | tsBytes[pos + 2]!;
    const afc = (tsBytes[pos + 3]! >> 4) & 0x03;

    let payloadStart = pos + 4;
    if (afc === 0 || afc === 2) continue;
    if (afc === 3) {
      const adaptationLen = tsBytes[payloadStart]!;
      payloadStart += 1 + adaptationLen;
    }
    const packetEnd = pos + TS_PACKET_SIZE;
    if (payloadStart >= packetEnd) continue;

    // PAT (PID 0): find PMT PID
    if (pid === 0 && pmtPid === -1 && pusi) {
      const pointer = tsBytes[payloadStart]!;
      const secStart = payloadStart + 1 + pointer;
      if (secStart + 12 <= packetEnd && tsBytes[secStart] === 0x00) {
        const secLen =
          ((tsBytes[secStart + 1]! & 0x0f) << 8) | tsBytes[secStart + 2]!;
        const entriesStart = secStart + 8;
        const entriesEnd = Math.min(secStart + 3 + secLen - 4, packetEnd);
        for (let p = entriesStart; p + 4 <= entriesEnd; p += 4) {
          const progNum = (tsBytes[p]! << 8) | tsBytes[p + 1]!;
          if (progNum !== 0) {
            pmtPid = ((tsBytes[p + 2]! & 0x1f) << 8) | tsBytes[p + 3]!;
            break;
          }
        }
      }
      continue;
    }

    // PMT: find H.264 video elementary stream PID (streamType 0x1b)
    if (pid === pmtPid && videoPid === -1 && pusi) {
      const pointer = tsBytes[payloadStart]!;
      const secStart = payloadStart + 1 + pointer;
      if (secStart + 16 <= packetEnd && tsBytes[secStart] === 0x02) {
        const secLen =
          ((tsBytes[secStart + 1]! & 0x0f) << 8) | tsBytes[secStart + 2]!;
        const progInfoLen =
          ((tsBytes[secStart + 10]! & 0x0f) << 8) | tsBytes[secStart + 11]!;
        let p = secStart + 12 + progInfoLen;
        const secEnd = Math.min(secStart + 3 + secLen - 4, packetEnd);
        while (p + 5 <= secEnd) {
          const streamType = tsBytes[p]!;
          const elemPid = ((tsBytes[p + 1]! & 0x1f) << 8) | tsBytes[p + 2]!;
          const esInfoLen = ((tsBytes[p + 3]! & 0x0f) << 8) | tsBytes[p + 4]!;
          if (streamType === STREAM_TYPE_H264) {
            videoPid = elemPid;
            break;
          }
          p += 5 + esInfoLen;
        }
      }
      continue;
    }

    // Video PES payload
    if (pid === videoPid) {
      let dataStart = payloadStart;
      if (
        pusi &&
        dataStart + 9 <= packetEnd &&
        tsBytes[dataStart] === 0x00 &&
        tsBytes[dataStart + 1] === 0x00 &&
        tsBytes[dataStart + 2] === 0x01
      ) {
        const pesHeaderLen = tsBytes[dataStart + 8]!;
        dataStart += 9 + pesHeaderLen;
      }
      if (dataStart < packetEnd) {
        const slice = tsBytes.subarray(dataStart, packetEnd);
        videoChunks.push(slice);
        videoTotalLen += slice.byteLength;
      }
    }
  }

  if (videoTotalLen < 16) return null;

  const es = new Uint8Array(videoTotalLen);
  let offset = 0;
  for (const chunk of videoChunks) {
    es.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const nals: NalSlice[] = [];
  let cursor = findNextStartCode(es, 0);
  while (cursor) {
    const nalStart = cursor.offset + cursor.len;
    const next = findNextStartCode(es, nalStart);
    if (!next && !flush) break;
    const nalEnd = next ? next.offset : es.length;
    if (nalStart < nalEnd) {
      nals.push({
        type: es[nalStart]! & 0x1f,
        start: nalStart,
        end: nalEnd,
      });
    }
    cursor = next;
  }

  let sps: Uint8Array | null = null;
  let pps: Uint8Array | null = null;
  let idr: Uint8Array | null = null;

  for (const nal of nals) {
    if (nal.type === 7 && !sps) {
      sps = es.slice(nal.start, nal.end);
    } else if (nal.type === 8 && !pps) {
      pps = es.slice(nal.start, nal.end);
    } else if (nal.type === 5 && sps && pps) {
      idr = es.slice(nal.start, nal.end);
      break;
    }
  }

  if (!sps || !pps || !idr) return null;
  return {
    sps,
    pps,
    idr,
    annexB: concatAnnexBNals([sps, pps, idr]),
  };
}

export interface ExtractedHlsKeyframe {
  readonly annexB: Uint8Array;
  readonly segmentUrl: string;
  readonly bytesRead: number;
}

/**
 * Fetches an HLS playlist URL (following redirects so child playlists and
 * segments resolve against the final CDN origin), streams only the leading
 * bytes of the newest `.ts` segment, and returns the first H.264 Annex B
 * `SPS + PPS + IDR` keyframe.
 */
export async function extractHlsKeyframe(
  hlsUrl: string,
  fetchFn: FeedFetch,
  options?: {
    readonly maxBytes?: number;
    readonly headers?: HeadersInit;
    readonly timeoutMs?: number;
  },
): Promise<ExtractedHlsKeyframe> {
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_BYTES;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const headers = options?.headers;

  const firstRes = await fetchFn(hlsUrl, {
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!firstRes.ok) {
    throw new Error(`HLS playlist responded ${firstRes.status}`);
  }
  const firstBase = firstRes.url || hlsUrl;
  let parsed = parseM3u8(await firstRes.text(), firstBase);

  if (parsed.isMaster) {
    const variantUrl = parsed.urls[0];
    if (!variantUrl) throw new Error("HLS master playlist has no variants");
    const variantRes = await fetchFn(variantUrl, {
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!variantRes.ok) {
      throw new Error(`HLS variant playlist responded ${variantRes.status}`);
    }
    parsed = parseM3u8(await variantRes.text(), variantRes.url || variantUrl);
  }

  const segmentUrl = parsed.urls.at(-1);
  if (!segmentUrl) {
    throw new Error("HLS playlist has no media segments");
  }

  const segRes = await fetchFn(segmentUrl, {
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!segRes.ok) {
    throw new Error(`HLS segment responded ${segRes.status}`);
  }

  if (!segRes.body) {
    const raw = new Uint8Array(await segRes.arrayBuffer());
    const capped = raw.byteLength > maxBytes ? raw.subarray(0, maxBytes) : raw;
    const kf = extractAnnexBKeyframeFromTs(capped, true);
    if (!kf) throw new Error("No H.264 IDR keyframe found in HLS segment");
    return { annexB: kf.annexB, segmentUrl, bytesRead: capped.byteLength };
  }

  const reader = segRes.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytesRead = 0;
  let lastCheckedAt = 0;

  try {
    while (bytesRead < maxBytes) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      const remaining = maxBytes - bytesRead;
      const chunk =
        value.byteLength > remaining ? value.subarray(0, remaining) : value;
      chunks.push(chunk);
      bytesRead += chunk.byteLength;

      // Probe once we have enough data (every >= 32 KB) so we cancel immediately
      // after the first IDR frame ends.
      if (bytesRead >= 16_384 && bytesRead - lastCheckedAt >= 32_768) {
        lastCheckedAt = bytesRead;
        const merged = mergeChunks(chunks, bytesRead);
        const kf = extractAnnexBKeyframeFromTs(merged, false);
        if (kf) {
          await reader.cancel().catch(() => undefined);
          return { annexB: kf.annexB, segmentUrl, bytesRead };
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }

  const merged = mergeChunks(chunks, bytesRead);
  const kf = extractAnnexBKeyframeFromTs(merged, true);
  if (!kf) {
    throw new Error("No H.264 IDR keyframe found in HLS segment");
  }
  return { annexB: kf.annexB, segmentUrl, bytesRead };
}

function mergeChunks(
  chunks: readonly Uint8Array[],
  totalLen: number,
): Uint8Array {
  if (chunks.length === 1) return chunks[0]!;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.byteLength;
  }
  return out;
}
