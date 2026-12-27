/**
 * Pure-TS H.264 Annex B parser + WebCodecs `VideoDecoder` canvas renderer
 * for archived NTV keyframes (`.h264`).
 */
import { css, ref, type Handle } from "remix/component";

export interface ParsedAnnexB {
  readonly sps: Uint8Array;
  readonly pps: Uint8Array;
  readonly idr: Uint8Array;
  readonly codec: string;
  readonly avcC: Uint8Array;
  readonly avccPayload: Uint8Array;
  readonly width: number;
  readonly height: number;
}

function splitAnnexBNals(data: Uint8Array): Uint8Array[] {
  const starts: { pos: number; len: number }[] = [];
  for (let i = 0; i <= data.length - 3; i++) {
    if (data[i] === 0 && data[i + 1] === 0) {
      if (data[i + 2] === 1) {
        starts.push({ pos: i, len: 3 });
        i += 2;
      } else if (
        i + 3 < data.length &&
        data[i + 2] === 0 &&
        data[i + 3] === 1
      ) {
        starts.push({ pos: i, len: 4 });
        i += 3;
      }
    }
  }
  const nals: Uint8Array[] = [];
  for (let i = 0; i < starts.length; i++) {
    const start = starts[i]!.pos + starts[i]!.len;
    const end = i + 1 < starts.length ? starts[i + 1]!.pos : data.length;
    if (start < end) nals.push(data.subarray(start, end));
  }
  return nals;
}

/** Removes emulation prevention bytes (`00 00 03` -> `00 00`) for SPS bit reading. */
function stripEmulationPrevention(nal: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < nal.length; i++) {
    if (
      i >= 2 &&
      nal[i] === 0x03 &&
      nal[i - 1] === 0x00 &&
      nal[i - 2] === 0x00
    ) {
      continue;
    }
    out.push(nal[i]!);
  }
  return new Uint8Array(out);
}

class BitReader {
  #pos = 0;
  readonly #bytes: Uint8Array;
  constructor(bytes: Uint8Array) {
    this.#bytes = bytes;
  }
  readBits(n: number): number {
    let val = 0;
    for (let i = 0; i < n; i++) {
      const byteIdx = this.#pos >> 3;
      const bitIdx = 7 - (this.#pos & 7);
      this.#pos += 1;
      val = (val << 1) | (((this.#bytes[byteIdx] ?? 0) >> bitIdx) & 1);
    }
    return val;
  }
  readUE(): number {
    let zeros = 0;
    while (zeros < 32 && this.readBits(1) === 0) zeros += 1;
    return (1 << zeros) - 1 + this.readBits(zeros);
  }
  readSE(): number {
    const ue = this.readUE();
    return ue % 2 === 0 ? -(ue >> 1) : (ue + 1) >> 1;
  }
}

/** Parses coded width & height from an H.264 SPS NAL (falls back to 1920x1080). */
function parseSpsDimensions(sps: Uint8Array): {
  width: number;
  height: number;
} {
  try {
    const rbsp = stripEmulationPrevention(sps.subarray(1));
    const br = new BitReader(rbsp);
    const profileIdc = br.readBits(8);
    br.readBits(8); // constraint flags
    br.readBits(8); // level_idc
    br.readUE(); // seq_parameter_set_id

    let chromaFormatIdc = 1;
    if (
      [100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135].includes(
        profileIdc,
      )
    ) {
      chromaFormatIdc = br.readUE();
      if (chromaFormatIdc === 3) br.readBits(1); // separate_colour_plane_flag
      br.readUE(); // bit_depth_luma_minus8
      br.readUE(); // bit_depth_chroma_minus8
      br.readBits(1); // qpprime_y_zero_transform_bypass_flag
      if (br.readBits(1)) {
        const count = chromaFormatIdc !== 3 ? 8 : 12;
        for (let i = 0; i < count; i++) {
          if (br.readBits(1)) {
            const size = i < 6 ? 16 : 64;
            let lastScale = 8;
            let nextScale = 8;
            for (let j = 0; j < size; j++) {
              if (nextScale !== 0) {
                nextScale = (lastScale + br.readSE() + 256) % 256;
              }
              lastScale = nextScale === 0 ? lastScale : nextScale;
            }
          }
        }
      }
    }

    br.readUE(); // log2_max_frame_num_minus4
    const picOrderCntType = br.readUE();
    if (picOrderCntType === 0) {
      br.readUE();
    } else if (picOrderCntType === 1) {
      br.readBits(1);
      br.readSE();
      br.readSE();
      const numRef = br.readUE();
      for (let i = 0; i < numRef; i++) br.readSE();
    }
    br.readUE(); // max_num_ref_frames
    br.readBits(1); // gaps_in_frame_num_value_allowed_flag
    const picWidthInMbsMinus1 = br.readUE();
    const picHeightInMapUnitsMinus1 = br.readUE();
    const frameMbsOnlyFlag = br.readBits(1);
    if (!frameMbsOnlyFlag) br.readBits(1);
    br.readBits(1); // direct_8x8_inference_flag

    let cropLeft = 0;
    let cropRight = 0;
    let cropTop = 0;
    let cropBottom = 0;
    if (br.readBits(1)) {
      cropLeft = br.readUE();
      cropRight = br.readUE();
      cropTop = br.readUE();
      cropBottom = br.readUE();
    }

    const subWidthC = chromaFormatIdc === 1 || chromaFormatIdc === 2 ? 2 : 1;
    const subHeightC = chromaFormatIdc === 1 ? 2 : 1;
    const cropUnitX = chromaFormatIdc === 0 ? 1 : subWidthC;
    const cropUnitY =
      (chromaFormatIdc === 0 ? 1 : subHeightC) * (2 - frameMbsOnlyFlag);

    const width =
      (picWidthInMbsMinus1 + 1) * 16 - (cropLeft + cropRight) * cropUnitX;
    const height =
      (2 - frameMbsOnlyFlag) * (picHeightInMapUnitsMinus1 + 1) * 16 -
      (cropTop + cropBottom) * cropUnitY;
    if (width > 0 && height > 0 && width <= 7680 && height <= 4320) {
      return { width, height };
    }
  } catch {
    // Fall back to standard NTV 1080p dimensions.
  }
  return { width: 1920, height: 1080 };
}

/** Builds an ISO 14496-15 `AVCDecoderConfigurationRecord` (`avcC`) from SPS + PPS. */
function buildAvcC(sps: Uint8Array, pps: Uint8Array): Uint8Array {
  const out = new Uint8Array(11 + sps.byteLength + pps.byteLength);
  let pos = 0;
  out[pos++] = 1; // configurationVersion
  out[pos++] = sps[1] ?? 0x64; // AVCProfileIndication
  out[pos++] = sps[2] ?? 0x00; // profile_compatibility
  out[pos++] = sps[3] ?? 0x28; // AVCLevelIndication
  out[pos++] = 0xff; // 4-byte NAL length size minus 1
  out[pos++] = 0xe1; // 1 SPS
  out[pos++] = (sps.byteLength >> 8) & 0xff;
  out[pos++] = sps.byteLength & 0xff;
  out.set(sps, pos);
  pos += sps.byteLength;
  out[pos++] = 1; // 1 PPS
  out[pos++] = (pps.byteLength >> 8) & 0xff;
  out[pos++] = pps.byteLength & 0xff;
  out.set(pps, pos);
  return out;
}

/** Wraps NALs in 4-byte big-endian length prefixes (AVCC format for MP4 & WebCodecs). */
function packAvccNals(nals: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const n of nals) total += 4 + n.byteLength;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const n of nals) {
    const len = n.byteLength;
    out[pos] = (len >>> 24) & 0xff;
    out[pos + 1] = (len >>> 16) & 0xff;
    out[pos + 2] = (len >>> 8) & 0xff;
    out[pos + 3] = len & 0xff;
    pos += 4;
    out.set(n, pos);
    pos += len;
  }
  return out;
}

function hexByte(b: number | undefined): string {
  return (b ?? 0).toString(16).padStart(2, "0");
}

/** Parses an Annex B `.h264` keyframe into AVCC payload + `avcC` decoder config. */
export function parseAnnexBKeyframe(bytes: Uint8Array): ParsedAnnexB | null {
  const nals = splitAnnexBNals(bytes);
  let sps: Uint8Array | null = null;
  let pps: Uint8Array | null = null;
  let idr: Uint8Array | null = null;
  for (const nal of nals) {
    const t = nal[0]! & 0x1f;
    if (t === 7 && !sps) sps = nal;
    else if (t === 8 && !pps) pps = nal;
    else if (t === 5 && !idr) idr = nal;
  }
  if (!sps || !pps || !idr) return null;
  const codec = `avc1.${hexByte(sps[1])}${hexByte(sps[2])}${hexByte(sps[3])}`;
  const { width, height } = parseSpsDimensions(sps);
  return {
    sps,
    pps,
    idr,
    codec,
    avcC: buildAvcC(sps, pps),
    avccPayload: packAvccNals([idr]),
    width,
    height,
  };
}

// Small in-memory LRU cache of fetched `.h264` payloads so scrubbing is instant.
const MAX_CACHE = 48;
const byteCache = new Map<string, Uint8Array>();

export async function fetchKeyframeBytes(
  url: string,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const cached = byteCache.get(url);
  if (cached) {
    byteCache.delete(url);
    byteCache.set(url, cached);
    return cached;
  }
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Frame request failed (${res.status})`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  byteCache.set(url, bytes);
  if (byteCache.size > MAX_CACHE) {
    const oldest = byteCache.keys().next().value;
    if (oldest) byteCache.delete(oldest);
  }
  return bytes;
}

/** Decodes a single H.264 Annex B IDR keyframe onto `canvas` via WebCodecs. */
async function decodeAnnexBToCanvas(
  bytes: Uint8Array,
  canvas: HTMLCanvasElement,
  signal?: AbortSignal,
): Promise<{ width: number; height: number }> {
  if (typeof VideoDecoder === "undefined") {
    throw new Error("WebCodecs VideoDecoder is not supported in this browser");
  }
  const parsed = parseAnnexBKeyframe(bytes);
  if (!parsed) throw new Error("Invalid H.264 keyframe payload");

  return new Promise<{ width: number; height: number }>((resolve, reject) => {
    let settled = false;
    const finish = (err?: Error, dims?: { width: number; height: number }) => {
      if (settled) return;
      settled = true;
      if (decoder.state !== "closed") {
        try {
          decoder.close();
        } catch {
          // ignore
        }
      }
      if (err) reject(err);
      else resolve(dims!);
    };

    const decoder = new VideoDecoder({
      output(frame) {
        try {
          if (!signal?.aborted) {
            const w = frame.displayWidth || parsed.width;
            const h = frame.displayHeight || parsed.height;
            if (canvas.width !== w || canvas.height !== h) {
              canvas.width = w;
              canvas.height = h;
            }
            const ctx = canvas.getContext("2d");
            ctx?.drawImage(frame, 0, 0, w, h);
            finish(undefined, { width: w, height: h });
          } else {
            finish(new Error("Aborted"));
          }
        } finally {
          frame.close();
        }
      },
      error(e) {
        finish(e instanceof Error ? e : new Error(String(e)));
      },
    });

    try {
      decoder.configure({
        codec: parsed.codec,
        codedWidth: parsed.width,
        codedHeight: parsed.height,
        description: parsed.avcC,
        optimizeForLatency: true,
      });
      decoder.decode(
        new EncodedVideoChunk({
          type: "key",
          timestamp: 0,
          data: parsed.avccPayload,
        }),
      );
      void decoder.flush().then(
        () => {
          if (!settled) finish(new Error("Decoder produced no video frame"));
        },
        (err) => finish(err instanceof Error ? err : new Error(String(err))),
      );
    } catch (err) {
      finish(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

const viewerWrapStyles = css({
  position: "relative",
  width: "100%",
  background: "#111",
  "& canvas": {
    display: "block",
    width: "100%",
    height: "auto",
    aspectRatio: "16 / 9",
    objectFit: "contain",
    background: "#111",
  },
});

const fallbackStyles = css({
  position: "absolute",
  inset: 0,
  display: "grid",
  placeItems: "center",
  padding: "1rem",
  color: "#e5e7eb",
  fontSize: "0.8125rem",
  textAlign: "center",
  background: "rgb(17 17 17 / 0.85)",
});

export function H264KeyframeCanvas(
  handle: Handle<{ url: string; alt: string; className?: string }>,
) {
  let canvas: HTMLCanvasElement | undefined;
  let lastUrl = "";
  let errorMsg: string | null = null;
  let activeAbort: AbortController | null = null;

  async function renderUrl(url: string) {
    if (!canvas || !url) return;
    activeAbort?.abort();
    const ac = new AbortController();
    activeAbort = ac;
    errorMsg = null;
    try {
      const bytes = await fetchKeyframeBytes(url, ac.signal);
      if (ac.signal.aborted || !canvas) return;
      await decodeAnnexBToCanvas(bytes, canvas, ac.signal);
    } catch (err) {
      if (ac.signal.aborted) return;
      errorMsg =
        err instanceof Error ? err.message : "Could not decode H.264 frame";
      void handle.update();
    }
  }

  handle.signal.addEventListener("abort", () => activeAbort?.abort());

  return () => {
    const { url, alt, className } = handle.props;
    if (canvas && url !== lastUrl) {
      lastUrl = url;
      void renderUrl(url);
    }
    return (
      <div mix={[viewerWrapStyles]} class={className}>
        <canvas
          aria-label={alt}
          mix={ref((node) => {
            canvas = node;
            if (url && url !== lastUrl) {
              lastUrl = url;
              void renderUrl(url);
            }
          })}
        />
        {errorMsg ? <div mix={[fallbackStyles]}>{errorMsg}</div> : null}
      </div>
    );
  };
}
