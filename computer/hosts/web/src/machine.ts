import { guestCall, output, provide } from "./guest.ts";
import { catalogEvents, graphMount } from "./protocol.ts";
import type {
  BiosExports,
  ValidatorExports,
  GuestExports,
  CommandId,
} from "./abi.ts";
import type {
  Binary,
  Bytes,
  BootOptions,
  Files,
  HostEvent,
  ImageData8,
  Manifest,
  MeshDraw,
  Program,
  Reader,
  Readback,
  Run,
  Surface,
  Tick,
  View,
} from "./protocol.ts";

// Older carts may omit growth and checkpoint hooks. The editor also
// accepts optional cart-specific parameter and picking callbacks.
type OptionalHooks =
  | "fe_wasm_configure"
  | "fe_wasm_growable"
  | "fe_wasm_checkpoint";
type Guest = Omit<GuestExports, OptionalHooks> &
  Partial<Pick<GuestExports, OptionalHooks>> & {
    fe_cart_parameter?(u: number, v: number): number;
    fe_cart_pick?(u: number, v: number): number;
  };
type Prepare = {
  creates: Surface[];
  txLen: number;
  cmdCount: number;
  softwareFallback: boolean;
  dpr: number;
  tx?: Bytes;
};
type Stage = BootOptions &
  Required<Pick<BootOptions, "onPost" | "dispW" | "dispH" | "delayMs">> & {
    grantedAuth: number;
  };
type Mount = Map<string, Bytes>;
type Span = {
  size: bigint;
  read(offset: bigint, dst: Bytes): number;
  tryRead?(offset: bigint, dst: Bytes): number;
};
type Patch = Map<string, Span & { id: string }>;
type Composite = {
  srcX: number;
  srcY: number;
  srcW: number;
  srcH: number;
  dstX: number;
  dstY: number;
  dstW: number;
  dstH: number;
  clipX: number;
  clipY: number;
  clipW: number;
  clipH: number;
  filter: number;
};
import {
  FE_OK,
  FE_ERR_INVALID,
  FE_ERR_NOMEM,
  FE_ERR_NOT_FOUND,
  FE_ERR_UNSUPPORTED,
  FE_ERR_OVERFLOW,
  FE_SYS_DOCUMENT_PREVIEW,
  FE_SYS_DOCUMENT_REPLACE,
  FE_SYS_VFS_STAT,
  FE_SYS_VFS_READ,
  FE_SYS_VFS_TRY_READ,
  FE_SYS_CJ,
  FE_ERR_AGAIN,
  FE_SYS_CVAR_GET_F32,
  FE_SYS_HOST_CAPS,
  FE_SYS_GPU_READ,
  FE_CMD_TEX_UPLOAD_RGBA8,
  FE_CMD_MESH_UPLOAD,
  FE_CMD_DRAW_INSTANCES,
  FE_CMD_AUDIO_PCM_PUSH,
  FE_CMD_SET_CAMERA,
  FE_CMD_SET_UI_PROP,
  FE_UI_CLOSE,
  FE_UI_RELATIVE_POINTER,
  FE_UI_DISPLAY_FOCUS,
  FE_CMD_DRAW_DYNAMIC_TRIS,
  FE_CMD_GPU_TARGET,
  FE_CMD_GPU_RUN,
  FE_CMD_GPU_BUFFER,
  FE_CMD_GPU_COPY,
  FE_CMD_GPU_VIEW,
  FE_CMD_GPU_QUERY,
  FE_CMD_GPU_IMAGE,
  FE_CMD_GPU_SCENE,
  FE_CMD_GPU_WORK,
  FE_CMD_TEX_UPLOAD_INDEXED,
  FE_CMD_SURFACE,
  FE_CMD_WORLD_EVENT,
  FE_CMD_HOST_INTENT,
  FE_SURF_ACT_CREATE,
  FE_SURF_ACT_UPLOAD_RECT,
  FE_SURF_ACT_DESTROY,
  FE_SURF_FILTER_NEAREST,
  FE_SURF_FILTER_NEAREST_OVER,
  FE_INTENT_CLIPBOARD_SET,
  FE_INTENT_ROUTE_SET,
  FE_INTENT_OPEN_BOARD_PRESET,
  FE_INTENT_PRINT_FGS1,
  FE_RX_INTENT_THEME_CHANGE,
  FB_THEME_BYTES,
  FE_FEATURE_RX_RING,
  FE_CAP_EVENT,
  FE_CAP_FILES,
  FE_CAP_HOST_INTENT,
  FE_MAX_REQUEST,
  FE_MAX_RESPONSE,
  FE_TICK_BYTES,
  FE_RX_HEADER_BYTES,
  FE_MAX_RX_BYTES,
  FB_BOOT_MAGIC,
  FB_BOOT_BYTES,
  FB_ENV_WEBGPU_BROWSER,
  FB_TRANSPORT_WEBGPU,
  FB_BOM_BYTES,
} from "./abi.ts";
/*
 * machine.ts - Host #5 Pure FE-POSIX Machine Core (Worker-side, zero DOM)
 *
 * Boots host_bios.wasm (Stage 0 BIOS OPS mode), verifies boot.json + docs.fgs1
 * (SHA-256 + FGS1 structural + 4-slot Fgs1Mount schema), preflights and provisions
 * guest Wasm via host_validator.wasm (FBM1), serves FE_SYS_* syscalls, drives
 * 72B tick + FE_FEATURE_RX_RING, validates tx, and emits minimal unified GPU
 * Slug pool uploads or bounded software-winding RGBA frames.
 */

const DRAW_OP_SLUG = 1;
const monitorPin = new TextEncoder().encode("mnt/pin/monitor");
const editorPin = new TextEncoder().encode("mnt/pin/edit");
const DRAW_OP_SURFACE = 2;

const STITCH_CTL_SET_THEME = 8;

const PAGE_BYTES = 65536;
// FBB1 image_bytes and FGS1 total_bytes are unsigned 32-bit wire fields.
export const MAX_FB_DATA_BYTES = 0xffffffff;
const MAX_ASSET_KIB = Math.floor(0xffffffff / 1024);
const MAX_ADDRESS_PAGES = 0xffff; // FE byte counts are u32.

const FGS1_MAGIC = 0x31534746;
const FGS1_PACK_SLOTS_OFF = 248;

const CRC32_TBL = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++)
    c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) >>> 0 : c >>> 1;
  CRC32_TBL[i] = c >>> 0;
}

function ieeeCrc32(bytes: Bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = (CRC32_TBL[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)) >>> 0;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const textDec = new TextDecoder("utf-8", { fatal: true });
const textEnc = new TextEncoder();

const SRGB_TO_LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const s = i / 255;
  SRGB_TO_LIN[i] =
    s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function linToSrgbU8(l: number) {
  const c = l < 0 ? 0 : l > 1 ? 1 : l;
  const s = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  const v = Math.floor(s * 255 + 0.5);
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

function compositeSwSurface(
  surf: ImageData8 | undefined,
  comp: Composite,
  dstRgba: Bytes,
  outW: number,
  outH: number,
) {
  if (!surf || outW <= 0 || outH <= 0) return;
  const x0 = Math.max(comp.dstX, comp.clipX, 0);
  const y0 = Math.max(comp.dstY, comp.clipY, 0);
  const x1 = Math.min(comp.dstX + comp.dstW, comp.clipX + comp.clipW, outW);
  const y1 = Math.min(comp.dstY + comp.dstH, comp.clipY + comp.clipH, outH);
  if (x1 <= x0 || y1 <= y0) return;

  const src = surf.rgba;
  const sw = surf.w;
  if (
    comp.filter === FE_SURF_FILTER_NEAREST ||
    comp.filter === FE_SURF_FILTER_NEAREST_OVER
  ) {
    for (let py = y0; py < y1; py++) {
      const ty =
        comp.srcY + Math.floor(((py - comp.dstY) * comp.srcH) / comp.dstH);
      const sRow = ty * sw;
      const dRow = py * outW;
      for (let px = x0; px < x1; px++) {
        const tx =
          comp.srcX + Math.floor(((px - comp.dstX) * comp.srcW) / comp.dstW);
        const si = (sRow + tx) * 4;
        const di = (dRow + px) * 4;
        const a =
          comp.filter === FE_SURF_FILTER_NEAREST_OVER ? src[si + 3] : 255;
        for (let k = 0; k < 3; k++) {
          dstRgba[di + k] = Math.round(
            (src[si + k] * a + dstRgba[di + k] * (255 - a)) / 255,
          );
        }
        dstRgba[di + 3] = 255;
      }
    }
    return;
  }

  const minX = comp.srcX + 0.5;
  const maxX = comp.srcX + comp.srcW - 0.5;
  const minY = comp.srcY + 0.5;
  const maxY = comp.srcY + comp.srcH - 0.5;
  const maxTx = comp.srcX + comp.srcW - 1;
  const maxTy = comp.srcY + comp.srcH - 1;
  for (let py = y0; py < y1; py++) {
    const v = (py - comp.dstY + 0.5) / comp.dstH;
    let sy = comp.srcY + v * comp.srcH;
    if (sy < minY) sy = minY;
    else if (sy > maxY) sy = maxY;
    sy -= 0.5;
    let yLo = Math.floor(sy);
    if (yLo < comp.srcY) yLo = comp.srcY;
    else if (yLo > maxTy) yLo = maxTy;
    const yHi = yLo + 1 <= maxTy ? yLo + 1 : maxTy;
    let fy = sy - yLo;
    if (fy < 0) fy = 0;
    else if (fy > 1) fy = 1;
    const dRow = py * outW;
    for (let px = x0; px < x1; px++) {
      const u = (px - comp.dstX + 0.5) / comp.dstW;
      let sx = comp.srcX + u * comp.srcW;
      if (sx < minX) sx = minX;
      else if (sx > maxX) sx = maxX;
      sx -= 0.5;
      let xLo = Math.floor(sx);
      if (xLo < comp.srcX) xLo = comp.srcX;
      else if (xLo > maxTx) xLo = maxTx;
      const xHi = xLo + 1 <= maxTx ? xLo + 1 : maxTx;
      let fx = sx - xLo;
      if (fx < 0) fx = 0;
      else if (fx > 1) fx = 1;
      const i00 = (yLo * sw + xLo) * 4;
      const i10 = (yLo * sw + xHi) * 4;
      const i01 = (yHi * sw + xLo) * 4;
      const i11 = (yHi * sw + xHi) * 4;
      const di = (dRow + px) * 4;
      for (let ch = 0; ch < 3; ch++) {
        const c00 = SRGB_TO_LIN[src[i00 + ch]];
        const c10 = SRGB_TO_LIN[src[i10 + ch]];
        const c01 = SRGB_TO_LIN[src[i01 + ch]];
        const c11 = SRGB_TO_LIN[src[i11 + ch]];
        const top = c00 + (c10 - c00) * fx;
        const bot = c01 + (c11 - c01) * fx;
        dstRgba[di + ch] = linToSrgbU8(top + (bot - top) * fy);
      }
      dstRgba[di + 3] = 255;
    }
  }
}

function req(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Error(reason);
}

async function instantiateIsolated<T>(wasmBytes: ArrayBuffer): Promise<T> {
  const res = await WebAssembly.instantiate(wasmBytes, {});
  return res.instance.exports as unknown as T;
}

// Validate the directory once, then pass read-only views to worker hosts.
// Guests can only copy through the ordinary provisioned file calls.
export async function loadLibrary(base: string) {
  const [bytes, validator] = await Promise.all(
    ["system.fgs1", "host_validator.wasm"].map(async (name) => {
      const response = await fetch(new URL(name, base));
      if (!response.ok) throw Error("Missing " + name);
      return response.arrayBuffer();
    }),
  );
  const files = parseFgs1Mount(
    bytes,
    await instantiateIsolated<ValidatorExports>(validator),
  );
  const library = new Map<string, Uint8Array>();
  const backing = globalThis.crossOriginIsolated
    ? new SharedArrayBuffer(bytes.byteLength)
    : bytes;
  if (backing !== bytes) new Uint8Array(backing).set(new Uint8Array(bytes));
  for (const [path, file] of files) {
    if (
      !path.startsWith("lib/") ||
      path.includes(" ") ||
      normalizeVfsPath(path) !== path
    )
      throw Error("Invalid system resource");
    library.set(
      path,
      new Uint8Array(backing, file.byteOffset, file.byteLength),
    );
    if (path.startsWith("lib/font/"))
      library.set("mnt/" + path.slice(4), library.get(path)!);
  }
  return library;
}

function u8View(exportsObj: { memory: WebAssembly.Memory }) {
  return new Uint8Array(exportsObj.memory.buffer);
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function toU8Bytes(data: BufferSource) {
  if (data instanceof Uint8Array) return data;
  if (ArrayBuffer.isView(data))
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return new Uint8Array(data);
}

/* Pure-JS RFC 6234 SHA-256 fallback for non-secure HTTP origins where crypto.subtle is absent. */
export function sha256Fallback(data: BufferSource) {
  const src = toU8Bytes(data);
  const len = src.byteLength;
  const paddedLen = ((len + 9 + 63) >> 6) << 6;
  const buf = new Uint8Array(paddedLen);
  buf.set(src, 0);
  buf[len] = 0x80;
  const dv = new DataView(buf.buffer);
  const hiBits = Math.floor(len / 0x20000000);
  const loBits = (len << 3) >>> 0;
  dv.setUint32(paddedLen - 8, hiBits >>> 0, false);
  dv.setUint32(paddedLen - 4, loBits, false);

  let h0 = 0x6a09e667,
    h1 = 0xbb67ae85,
    h2 = 0x3c6ef372,
    h3 = 0xa54ff53a;
  let h4 = 0x510e527f,
    h5 = 0x9b05688c,
    h6 = 0x1f83d9ab,
    h7 = 0x5be0cd19;
  const w = new Uint32Array(64);
  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15],
        b = w[i - 2];
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
      const s1 =
        ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0,
      b = h1,
      c = h2,
      d = h3,
      e = h4,
      f = h5,
      g = h6,
      h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 =
        ((e >>> 6) | (e << 26)) ^
        ((e >>> 11) | (e << 21)) ^
        ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 =
        ((a >>> 2) | (a << 30)) ^
        ((a >>> 13) | (a << 19)) ^
        ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }
  const out = new Uint8Array(32);
  const odv = new DataView(out.buffer);
  odv.setUint32(0, h0, false);
  odv.setUint32(4, h1, false);
  odv.setUint32(8, h2, false);
  odv.setUint32(12, h3, false);
  odv.setUint32(16, h4, false);
  odv.setUint32(20, h5, false);
  odv.setUint32(24, h6, false);
  odv.setUint32(28, h7, false);
  return out;
}

export async function sha256Bytes(data: BufferSource) {
  const u8 = toU8Bytes(data);
  if (
    globalThis.crypto &&
    globalThis.crypto.subtle &&
    typeof globalThis.crypto.subtle.digest === "function"
  ) {
    return new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", u8));
  }
  return sha256Fallback(u8);
}

export async function sha256Hex(arrayBuffer: BufferSource) {
  const bytes = await sha256Bytes(arrayBuffer);
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

const RESERVED_WIN_STEMS = new Set([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  "CONIN$",
  "CONOUT$",
]);

function isValidVirtualPath(p: string) {
  if (typeof p !== "string" || p.length === 0) return false;
  const utf8 = textEnc.encode(p);
  if (utf8.length === 0 || utf8.length > 256) return false;
  if (
    p.startsWith("/") ||
    p.startsWith("\\") ||
    p.includes("\\") ||
    p.includes(":")
  )
    return false;
  for (let i = 0; i < p.length; i++) {
    const code = p.charCodeAt(i);
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return false;
  }
  const parts = p.split("/");
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i];
    if (seg.length === 0 || seg.trim() !== seg || seg.endsWith("."))
      return false;
    const stem = seg.split(".")[0].toUpperCase();
    if (
      RESERVED_WIN_STEMS.has(stem) ||
      (stem.length === 4 &&
        (stem.startsWith("COM") || stem.startsWith("LPT")) &&
        stem.charCodeAt(3) >= 48 &&
        stem.charCodeAt(3) <= 57)
    ) {
      return false;
    }
  }
  return true;
}

export function normalizeVfsPath(raw: string) {
  if (typeof raw !== "string" || raw.length === 0) return null;
  let p = raw;
  if (p.startsWith("/mnt/docs/")) p = p.slice(10);
  else if (p.startsWith("/")) p = p.slice(1);
  return isValidVirtualPath(p) ? p : null;
}

export function parseFgs1Mount(rawBuffer: Binary, validator: ValidatorExports) {
  const raw =
    rawBuffer instanceof Uint8Array ? rawBuffer : new Uint8Array(rawBuffer);
  req(raw.byteLength >= FGS1_PACK_SLOTS_OFF + 32, "FGS1 pack too small");
  req(raw.byteLength <= MAX_FB_DATA_BYTES, "FGS1 archive capacity exceeded");

  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  req(
    dv.getUint32(0, true) === FGS1_MAGIC &&
      dv.getUint32(4, true) === 1 &&
      dv.getUint32(8, true) === 4 &&
      dv.getUint32(16, true) === raw.byteLength,
    "FGS1 pack header mismatch",
  );
  const ns = dv.getUint32(12, true);
  req(ns >= 1 && ns <= 4, "FGS1 pack slot count invalid");

  let prefixLen = raw.byteLength;
  if (ns === 4) {
    const dSlotOff = dv.getUint32(FGS1_PACK_SLOTS_OFF + 3 * 16 + 12, true);
    req(
      dSlotOff >= FGS1_PACK_SLOTS_OFF + 64 && dSlotOff <= raw.byteLength,
      "FGS1 DocPackData offset invalid",
    );
    prefixLen = dSlotOff;
  }
  const sPtr = validator.fgs1_prefix_ptr(prefixLen) >>> 0;
  req(sPtr !== 0, "insufficient validator memory for FGS1 directory");
  // Growing Wasm memory detaches earlier views.
  const stage = u8View(validator);
  stage.set(raw.subarray(0, prefixLen), sPtr);
  req(
    validator.fgs1_pack_validate_prefix(prefixLen, raw.byteLength) === FE_OK,
    "FGS1 canonical pack validation failed",
  );

  const slots = [];
  for (let i = 0; i < ns; i++) {
    const sp = FGS1_PACK_SLOTS_OFF + i * 16;
    slots.push({
      h: dv.getUint32(sp, true),
      ty: dv.getUint32(sp + 4, true),
      cnt: dv.getUint32(sp + 8, true),
      off: dv.getUint32(sp + 12, true),
    });
  }
  const rootH = dv.getUint32(20, true);
  const root = slots[(rootH & 0xffff) - 1];
  const hEntries = dv.getUint32(root.off + 4, true);
  const hPaths = dv.getUint32(root.off + 8, true);
  const hData = dv.getUint32(root.off + 12, true);

  const files = new Map<string, Bytes>();
  if (hEntries !== 0) {
    const entries = slots[(hEntries & 0xffff) - 1];
    const paths = slots[(hPaths & 0xffff) - 1];
    const dataSlot =
      hData !== 0
        ? slots[(hData & 0xffff) - 1]
        : { cnt: 0, off: raw.byteLength };
    let prevDEnd = 0;
    for (let i = 0; i < entries.cnt; i++) {
      const row = entries.off + i * 16;
      const pOff = dv.getUint32(row, true);
      const pLen = dv.getUint32(row + 4, true);
      const dOff = dv.getUint32(row + 8, true);
      const dLen = dv.getUint32(row + 12, true);
      if (dLen > 0) {
        if (prefixLen < raw.byteLength) {
          for (let z = dataSlot.off + prevDEnd; z < dataSlot.off + dOff; z++) {
            req(raw[z] === 0, "FGS1 non-zero alignment slack in DocPackData");
          }
        }
        prevDEnd = dOff + dLen;
      }
      const pathStr = textDec.decode(
        raw.subarray(paths.off + pOff, paths.off + pOff + pLen),
      );
      files.set(
        pathStr,
        dLen > 0
          ? raw.subarray(dataSlot.off + dOff, dataSlot.off + dOff + dLen)
          : new Uint8Array(0),
      );
    }
    if (hData !== 0 && prefixLen < raw.byteLength) {
      for (
        let z = dataSlot.off + prevDEnd;
        z < dataSlot.off + dataSlot.cnt;
        z++
      ) {
        req(raw[z] === 0, "FGS1 non-zero trailing slack in DocPackData");
      }
    }
  }
  return files;
}

function preflightWasm(data: Bytes, backingBytes: number) {
  req(
    data.byteLength >= 8 &&
      data.byteLength <= 0xffffffff &&
      data[0] === 0 &&
      data[1] === 0x61 &&
      data[2] === 0x73 &&
      data[3] === 0x6d &&
      data[4] === 1 &&
      data[5] === 0 &&
      data[6] === 0 &&
      data[7] === 0,
    "invalid Wasm binary header",
  );
  let off = 8;
  let memories = 0;
  let initPages = 0;
  let maxPages = 0,
    maxStart = 0,
    maxEnd = 0;
  let bomCount = 0;
  let minPages = 0;
  let fbDataSecStart = -1;
  let fbDataOff = 0;
  let fbDataLen = 0;

  function varuint() {
    let n = 0;
    for (let i = 0; i < 5; i++) {
      req(off < data.length, "truncated Wasm LEB128");
      const c = data[off++];
      if (i === 4 && c > 15) throw new Error("invalid Wasm u32");
      n += (c & 127) * 2 ** (7 * i);
      if (c < 128) return n;
    }
    throw new Error("bad Wasm LEB128");
  }

  while (off < data.length) {
    const secStart = off;
    req(fbDataSecStart < 0, "fb_data must be the final Wasm section");
    const id = data[off++];
    const size = varuint();
    const end = off + size;
    req(end <= data.length, "truncated Wasm section");
    req(id !== 8, "Wasm start section forbidden");

    if (id === 0) {
      const nameLen = varuint();
      req(off + nameLen <= end, "truncated custom section name");
      const name = textDec.decode(data.subarray(off, off + nameLen));
      if (name === "footbag.bom") {
        bomCount++;
        req(bomCount === 1, "duplicate footbag.bom custom section");
        req(
          end - (off + nameLen) === FB_BOM_BYTES,
          "malformed footbag.bom size",
        );
        const bom = new DataView(
          data.buffer,
          data.byteOffset + off + nameLen,
          FB_BOM_BYTES,
        );
        minPages = Math.ceil(bom.getUint32(8, true) / 64);
      } else if (name === "fb_data") {
        const payOff = off + nameLen;
        const payLen = end - payOff;
        req(
          payLen <= MAX_FB_DATA_BYTES,
          "fb_data exceeds FGS1 archive capacity",
        );
        fbDataSecStart = secStart;
        fbDataOff = payOff;
        fbDataLen = payLen;
      }
    } else if (id === 4) {
      // JS has no store-level table.grow callback. Use declared bounds for
      // the shared desktop allowance before the browser creates any tables.
      const count = varuint();
      req(count <= (end - off) / 3, "truncated Wasm tables");
      let slots = 0;
      for (let i = 0; i < count; ++i) {
        req(data[off++] === 0x70, "expected a funcref table");
        const flags = varuint();
        req(flags === 1, "browser requires bounded function tables");
        const min = varuint(),
          max = varuint();
        slots += max;
        req(
          min <= max && slots <= Math.floor(backingBytes / 8),
          "function tables exceed host backing offer",
        );
      }
      req(off === end, "malformed table section");
    } else if (id === 5) {
      const count = varuint();
      req(count === 1, "expected exactly 1 Wasm memory");
      memories += count;
      const flags = varuint();
      req(flags === 0 || flags === 1, "unsupported or shared Wasm memory");
      initPages = varuint();
      maxStart = off;
      maxPages = flags === 1 ? varuint() : 0;
      maxEnd = off;
      req(
        initPages <= MAX_ADDRESS_PAGES && off === end,
        "Wasm initial memory exceeds Host #5 ceiling",
      );
    }
    off = end;
  }

  const codeEnd = fbDataSecStart >= 0 ? fbDataSecStart : data.length;
  req(memories === 1, "missing Wasm memory section");
  req(bomCount === 1, "missing footbag.bom custom section");
  return {
    initPages,
    minPages,
    maxPages,
    maxStart,
    maxEnd,
    codeEnd,
    fbDataOff,
    fbDataLen,
  };
}

function validateManifest(
  manifest: Manifest,
  cartLen: number,
  packLen: number,
) {
  req(manifest && typeof manifest === "object", "invalid boot.json manifest");
  req(
    typeof manifest.cart_path === "string" &&
      /^(?:apps\/)?[a-z0-9_]+\.wasm$/.test(manifest.cart_path),
    "cart_path rejected by Host #5 allowlist",
  );
  const n = manifest.cart_bytes ?? manifest.rom_bytes;
  const crc = manifest.cart_crc32 ?? manifest.rom_crc32;
  const sha =
    typeof manifest.cart_sha256 === "string"
      ? manifest.cart_sha256.toLowerCase()
      : "";
  req(
    Number.isInteger(n) && n > 0 && n <= 0xffffffff && n === cartLen,
    "manifest cart_bytes mismatch",
  );
  req(/^[a-f0-9]{64}$/.test(sha), "manifest cart_sha256 malformed");
  req(
    Number.isInteger(crc) && crc >= 0 && crc <= 0xffffffff,
    "manifest cart_crc32 malformed",
  );

  let basePath = "";
  if (manifest.base_path !== undefined && manifest.base_path !== null) {
    req(
      typeof manifest.base_path === "string",
      "manifest base_path must be string",
    );
    basePath = manifest.base_path;
    if (basePath.endsWith("/") && basePath.length > 1) {
      basePath = basePath.slice(0, -1);
    }
    req(
      basePath === "" ||
        /^\/(?:[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*)?$/.test(basePath),
      "manifest base_path invalid",
    );
    if (basePath === "/") basePath = "";
  }

  let packInfo = null;
  if (manifest.pack_path) {
    req(
      typeof manifest.pack_path === "string" &&
        /^(?:apps\/)?[a-zA-Z0-9._-]+$/.test(manifest.pack_path),
      "manifest pack_path invalid",
    );
    const pSha =
      typeof manifest.pack_sha256 === "string"
        ? manifest.pack_sha256.toLowerCase()
        : "";
    req(/^[a-f0-9]{64}$/.test(pSha), "manifest pack_sha256 malformed");
    req(
      Number.isInteger(manifest.pack_bytes) &&
        (manifest.pack_bytes ?? 0) > 0 &&
        manifest.pack_bytes === packLen,
      "manifest pack_bytes mismatch",
    );
    packInfo = {
      path: manifest.pack_path,
      sha256: pSha,
      bytes: manifest.pack_bytes,
    };
  }

  return { cartBytes: n, cartCrc32: crc, cartSha256: sha, basePath, packInfo };
}

function overlap(a0: number, a1: number, b0: number, b1: number) {
  return a0 < b1 && b0 < a1;
}

async function runBiosStage(
  files: Files,
  manifest: Manifest,
  check: ValidatorExports,
  opts: Stage,
) {
  const {
    onPost,
    slowBoot,
    delayMs,
    useP3,
    hasWebGpu,
    dispW,
    dispH,
    grantedAuth,
  } = opts;
  const bios = await instantiateIsolated<BiosExports>(files.bios);
  // The browser exposes no VRAM size. Offer logical address ranges, narrowed
  // by any explicit embedder policy. Resources are charged on publication.
  const assets = opts.assetKiB ?? MAX_ASSET_KIB;
  const addressPages = opts.ramPages ?? MAX_ADDRESS_PAGES;
  req(
    Number.isSafeInteger(addressPages) &&
      addressPages > 0 &&
      addressPages <= MAX_ADDRESS_PAGES &&
      Number.isSafeInteger(assets) &&
      assets >= 0 &&
      assets <= MAX_ASSET_KIB &&
      bios.memory_limits(addressPages, assets) &&
      check.memory_limits(addressPages, assets),
    "Invalid web memory offer",
  );
  if (hasWebGpu && opts.deviceProfile && check.gpu_profile) {
    req(
      opts.deviceProfile.length === 16 &&
        opts.deviceProfile.every(
          (v, i) =>
            Number.isSafeInteger(v) &&
            v > 0 &&
            v <= 0xffffffff &&
            check.gpu_profile(i, v),
        ),
      "invalid enabled device profile",
    );
  }
  if (hasWebGpu && opts.textureEdge !== undefined) {
    req(
      Number.isSafeInteger(opts.textureEdge) &&
        opts.textureEdge > 0 &&
        opts.textureEdge <= 0xffffffff &&
        check.gpu_limits(opts.textureEdge, opts.storageBytes ?? 0xfffffffc),
      "Invalid GPU texture offer",
    );
  }
  bios.set_p3_palette(useP3 ? 1 : 0);

  function emitBiosFault(code: number, reason: string): never {
    const p = bios.trigger_fault(code);
    const bmem = u8View(bios);
    onPost(bmem.slice(p, p + 320 * 240 * 4), 3);
    throw new Error(reason);
  }

  let parsed;
  try {
    parsed = validateManifest(
      manifest,
      files.cart ? files.cart.byteLength : 0,
      files.pack ? files.pack.byteLength : 0,
    );
  } catch (err) {
    emitBiosFault(
      5,
      "ERR 05: " + (err instanceof Error ? err.message : String(err)),
    );
  }

  let vfsMap = new Map<string, Bytes>();
  if (parsed.packInfo) {
    if (!files.pack) {
      emitBiosFault(5, "ERR 05: missing pack buffer");
    }
    const actualPackSha = await sha256Hex(files.pack);
    if (actualPackSha !== parsed.packInfo.sha256) {
      emitBiosFault(5, "ERR 05: docs.fgs1 SHA-256 mismatch");
    }
    try {
      vfsMap = parseFgs1Mount(files.pack, check);
    } catch (err) {
      emitBiosFault(
        5,
        "ERR 05: " + (err instanceof Error ? err.message : String(err)),
      );
    }
  }

  const rawCart = new Uint8Array(files.cart);
  const bmem = u8View(bios);
  // The staging boundary is independent of the Wasm section boundary.
  const stagedBytes = Math.min(rawCart.byteLength, bios.rom_cap() >>> 0);
  const useSplit = stagedBytes < rawCart.byteLength;
  const stagedCrc = useSplit
    ? ieeeCrc32(rawCart.subarray(0, stagedBytes))
    : parsed.cartCrc32;
  bmem.set(rawCart.subarray(0, stagedBytes), bios.rom());
  bmem.set(
    parsed.cartSha256.match(/../g)!.map((s) => parseInt(s, 16)),
    bios.expected(),
  );
  const bootOk = useSplit
    ? bios.boot_split(
        stagedBytes,
        stagedCrc,
        parsed.cartBytes,
        parsed.cartCrc32,
        slowBoot ? 24 : 0,
      )
    : bios.boot(parsed.cartBytes, parsed.cartCrc32, slowBoot ? 24 : 0);
  if (!bootOk) {
    emitBiosFault(5, "ERR 05: BIOS initialization failed");
  }

  let evt = 0;
  let steps = 0;
  while (evt === 0 && steps++ < 512) {
    evt = bios.step();
    if (evt === 3 || (slowBoot && steps >= 3)) {
      const p = bios.screen();
      onPost(bmem.slice(p, p + 320 * 240 * 4), evt);
      if (evt === 0 && delayMs > 0) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }
  if (evt !== 1) {
    const errCode = bios.fault() || 5;
    if (evt !== 3) {
      emitBiosFault(errCode, "ERR 0" + errCode + ": BIOS boot halted");
    }
    throw new Error(
      "ERR 0" + errCode + ": BIOS media or SHA-256 verification failed",
    );
  }

  if (useSplit) {
    const tailPtr = bios.tail_buf();
    const tailCap = bios.tail_cap();
    for (let pos = stagedBytes; pos < rawCart.byteLength; pos += tailCap) {
      const n = Math.min(tailCap, rawCart.byteLength - pos);
      bmem.set(rawCart.subarray(pos, pos + n), tailPtr);
      if (!bios.tail_feed(n)) {
        emitBiosFault(5, "ERR 05: BIOS tail stream verification failed");
      }
    }
  }

  const wirePtr = bios.ready();
  if (!wirePtr) {
    const errCode = bios.fault() || 5;
    emitBiosFault(
      errCode,
      "ERR 0" + errCode + ": BIOS digest or FBB1 handoff rejected",
    );
  }
  const info = bmem.slice(wirePtr, wirePtr + FB_BOOT_BYTES);
  const fbb = new DataView(info.buffer);
  req(
    fbb.getUint32(0, true) === FB_BOOT_MAGIC &&
      fbb.getUint32(8, true) === FB_BOOT_BYTES &&
      fbb.getUint32(24, true) === FB_ENV_WEBGPU_BROWSER &&
      fbb.getUint32(28, true) === FB_TRANSPORT_WEBGPU &&
      fbb.getUint32(48, true) === parsed.cartBytes &&
      fbb.getUint32(52, true) === parsed.cartCrc32,
    "FBB1 profile verification failed",
  );

  const verifiedCart = useSplit
    ? rawCart
    : bmem.slice(bios.loaded(), bios.loaded() + parsed.cartBytes);
  let pre;
  let mod;
  try {
    pre = preflightWasm(verifiedCart, addressPages * PAGE_BYTES);
    /* Compile only executable Wasm prefix so fb_data never enters JIT compilation */
    mod = await WebAssembly.compile(verifiedCart.subarray(0, pre.codeEnd));
  } catch (err) {
    emitBiosFault(
      6,
      "ERR 06: " + (err instanceof Error ? err.message : String(err)),
    );
  }

  let romMap = new Map<string, Bytes>();
  if (pre.fbDataLen > 0) {
    try {
      romMap = parseFgs1Mount(
        verifiedCart.subarray(pre.fbDataOff, pre.fbDataOff + pre.fbDataLen),
        check,
      );
    } catch (err) {
      emitBiosFault(
        5,
        "ERR 05: " + (err instanceof Error ? err.message : String(err)),
      );
    }
  }

  const deps = WebAssembly.Module.imports(mod);
  if (
    deps.length > 1 ||
    (deps.length === 1 &&
      (deps[0].module !== "env" ||
        deps[0].name !== "fe_sys" ||
        deps[0].kind !== "function"))
  ) {
    emitBiosFault(6, "ERR 06: guest Wasm imports restricted to env.fe_sys");
  }

  const bomSections = WebAssembly.Module.customSections(mod, "footbag.bom");
  if (bomSections.length !== 1 || bomSections[0].byteLength !== FB_BOM_BYTES) {
    emitBiosFault(6, "ERR 06: invalid footbag.bom custom section");
  }

  const exportList = WebAssembly.Module.exports(mod);
  const hasRxCap = exportList.some(
    (e) => e.name === "fe_wasm_tick_in_cap" && e.kind === "function",
  );

  const stage = u8View(check);
  const stagePtr = check.staging_ptr();
  stage.set(new Uint8Array(bomSections[0]), stagePtr);
  const provRc = check.bom_validate_and_provision(
    FB_BOM_BYTES,
    pre.initPages,
    pre.maxPages,
    hasWebGpu ? 0x3fffff | ((opts.gpuFeatures || 0) << 22) : 0,
    hasRxCap ? 1 : 0,
    dispW,
    dispH,
    grantedAuth,
  );
  if (provRc !== FE_OK) {
    emitBiosFault(
      6,
      "ERR 06: FBM1 unsupported by Host #5 profile (" + provRc + ")",
    );
  }

  // JS lacks a per-store memory limiter. Narrow the validated memory maximum
  // on a private executable copy before instantiation. A smaller unsigned LEB
  // always fits in the original field with zero extension. Section offsets,
  // the verified cartridge, its digest and its embedded data stay unchanged.
  const pages = (check.prov_ram_bytes() >>> 0) / PAGE_BYTES;
  if (pre.maxPages > pages) {
    req(
      Number.isInteger(pages) && pages >= pre.initPages,
      "invalid memory grant",
    );
    const code = verifiedCart.slice(0, pre.codeEnd);
    let n = pages;
    for (let i = pre.maxStart; i < pre.maxEnd; ++i) {
      code[i] = (n & 127) | (i + 1 < pre.maxEnd ? 128 : 0);
      n >>>= 7;
    }
    req(n === 0, "invalid memory maximum");
    mod = await WebAssembly.compile(code);
    pre.maxPages = pages;
  }

  const readsTaken = bios.dma_reads();
  return {
    bios,
    parsed,
    vfsMap,
    romMap,
    info,
    pre,
    mod,
    hasRxCap,
    stepsTaken: steps,
    readsTaken,
  };
}

// The boot image authenticates only the length and root. A read traverses
// the hash directory by file offset, caching one verified page per level.
async function mountMedia(
  rom: Mount,
  readRange: Reader | undefined,
  files: Map<string, Span>,
) {
  for (const [path, pin] of rom) {
    if (!path.startsWith("info/media/")) continue;
    const name = path.slice("info/media/".length);
    req(
      readRange && typeof readRange === "function",
      "paged cartridge needs a media provider",
    );
    const names = name.split("/");
    req(
      name &&
        name.length <= 200 &&
        names.length <= 12 &&
        names.every(
          (p) =>
            /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,127}$/.test(p) && !p.includes(".."),
        ) &&
        !/^(info|src|carts)\//i.test(name) &&
        !rom.has(name) &&
        normalizeVfsPath(name) === name,
      "invalid paged path",
    );
    req(!files.has(name), "duplicate paged path");
    files.set(
      name,
      openMedia(pin, (await sha256Hex(pin)) + ".fbrom", readRange),
    );
  }
  return files;
}

export function openMedia(
  pin: Bytes,
  file: string,
  readRange: Reader,
  batch = false,
) {
  const page = 65536n;
  const dv = new DataView(pin.buffer, pin.byteOffset, pin.byteLength);
  req(
    pin.length === 48 &&
      dv.getUint32(0, true) === 0x31524d46 &&
      dv.getUint32(4, true) === Number(page),
    "invalid FMR1 descriptor",
  );
  const size = dv.getBigUint64(8, true);
  const root = pin.slice(16);
  const layers: {
    start: bigint;
    size: bigint;
    index?: bigint;
    bytes?: Bytes;
  }[] = [];
  let stored = 0n;
  for (let n = size; ; n = ((n - 1n) / page + 1n) * 32n) {
    layers.push({ start: stored, size: n });
    stored += n;
    req(size > 0n && stored <= 0x7fffffffffffffffn, "invalid FMR1 extent");
    if (n <= page) break;
  }
  function load(level: number, index: bigint, fetchPage = readRange): Bytes {
    const layer = layers[level];
    if (layer.index === index) return layer.bytes!;
    const at = index * page;
    const count = Number(layer.size - at < page ? layer.size - at : page);
    const slot = index * 32n;
    const expected =
      level + 1 === layers.length
        ? root
        : load(level + 1, slot / page).subarray(
            Number(slot % page),
            Number(slot % page) + 32,
          );
    const data = fetchPage(file, layer.start + at, count, stored);
    req(
      data instanceof Uint8Array && data.length === count,
      "short media page",
    );
    const bytes = new Uint8Array(data);
    req(
      sha256Fallback(bytes).every((b, i) => b === expected[i]),
      "corrupt media page",
    );
    layer.index = index;
    layer.bytes = bytes;
    return bytes;
  }
  // A single in-flight range bounds outstanding I/O. A retry may use a
  // different guest buffer. Cache only authenticated pages, local to this pin.
  const leaves = new Map<bigint, Bytes>();
  let pending = false;
  let failed: bigint | undefined;
  async function fill(first: bigint, end: bigint) {
    const count = Number(
      (end * page < size ? end * page : size) - first * page,
    );
    const data = await readRange.asyncRange!(file, first * page, count, stored);
    req(data.byteLength === count, "short game range");
    const pages = await Promise.all(
      Array.from({ length: Number(end - first) }, async (_, i) => {
        const slot = (first + BigInt(i)) * 32n;
        const expected =
          layers.length === 1
            ? root
            : load(1, slot / page).subarray(
                Number(slot % page),
                Number(slot % page) + 32,
              );
        const bytes = data.slice(i * Number(page), (i + 1) * Number(page));
        const hash = await sha256Bytes(bytes);
        req(
          hash.every((b, j) => b === expected[j]),
          "corrupt media page",
        );
        return bytes;
      }),
    );
    for (const [i, bytes] of pages.entries()) {
      leaves.set(first + BigInt(i), bytes);
      if (leaves.size > (8 * FE_MAX_RESPONSE) / Number(page))
        leaves.delete(leaves.keys().next().value!);
    }
  }
  function schedule(
    first: bigint,
    offset: bigint,
    bytes: number,
    limit: bigint,
  ) {
    if (pending || leaves.has(first) || failed === first) return;
    // Coalesce adjacent stripes. Never prefetch past the entry or
    // through the already resident lower mips.
    const ahead =
      offset + BigInt(bytes <= FE_MAX_RESPONSE / 4 ? 4 * bytes : bytes);
    const through = ((ahead < limit ? ahead : limit) + page - 1n) / page;
    if (first >= through) return;
    let last = first + 1n;
    while (last < through && !leaves.has(last)) last++;
    pending = true;
    void fill(first, last)
      .catch(() => {
        failed = first;
      })
      .finally(() => {
        pending = false;
      });
  }
  function tryRead(offset: bigint, dst: Bytes, limit = size) {
    const until = offset + BigInt(dst.length);
    if (
      offset < 0n ||
      until > limit ||
      limit > size ||
      dst.length > FE_MAX_RESPONSE
    )
      return FE_ERR_INVALID;
    if (!dst.length) return 0;
    const end = (until + page - 1n) / page;
    for (let i = offset / page; i < end; i++) {
      const bytes = leaves.get(i);
      if (bytes) {
        leaves.delete(i);
        leaves.set(i, bytes);
        continue;
      }
      if (failed === i) {
        failed = undefined;
        return FE_ERR_INVALID;
      }
      schedule(i, offset, dst.length, limit);
      return FE_ERR_AGAIN;
    }
    for (let written = 0; written < dst.length;) {
      const at = offset + BigInt(written);
      const start = Number(at % page);
      const part = leaves
        .get(at / page)!
        .subarray(start, start + dst.length - written);
      dst.set(part, written);
      written += part.length;
    }
    // Overlap the next range with uploading the current one.
    if (until < limit && dst.length >= Number(page))
      schedule(end, until, dst.length, limit);
    return dst.length;
  }
  return {
    size,
    tryRead: readRange.asyncRange && file === "game.pack" ? tryRead : undefined,
    read(offset: bigint, dst: Bytes) {
      if (offset < 0n || offset + BigInt(dst.length) > size)
        return FE_ERR_INVALID;
      // Coalesce the requested leaf pages into one HTTP range. Check each
      // leaf separately before copying it. Retain the touched system pages
      // so repeatedly painting a line never needs another synchronous GET.
      let run: Bytes | undefined, start: bigint;
      function fetchRun(
        fileName: string,
        at: bigint,
        count: number,
        total: bigint,
      ) {
        if (!run) {
          start = at;
          const end = ((offset + BigInt(dst.length) + page - 1n) / page) * page;
          const n = Number((end < size ? end : size) - start);
          run = readRange(fileName, start, n, total);
          req(
            run instanceof Uint8Array && run.length === n,
            "short game range",
          );
        }
        return run.subarray(Number(at - start), Number(at - start) + count);
      }
      let done = 0;
      try {
        while (done < dst.length) {
          const at = offset + BigInt(done);
          const index = at / page;
          const bytes =
            leaves.get(index) ?? load(0, index, batch ? fetchRun : readRange);
          if (file === "system.pack") leaves.set(index, bytes);
          const first = Number(at % page);
          const part = bytes.subarray(first, first + dst.length - done);
          dst.set(part, done);
          done += part.length;
        }
        return done;
      } catch {
        dst.fill(0, 0, done);
        return FE_ERR_INVALID;
      }
    },
  };
}
const hex = (bytes: Bytes) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

// Only admission metadata is resident. Other files share one authenticated
// range reader, including pages that straddle adjacent files.
async function mountGame(
  files: Files,
  manifest: Manifest,
  check: ValidatorExports,
  rom: Mount,
  readRange: Reader | undefined,
) {
  const spans = new Map<string, Span>();
  if (manifest.index_sha256 === undefined) {
    req(
      manifest.release_sha256 === undefined,
      "release identity needs a game index",
    );
    return spans;
  }
  req(
    !rom.size && files.index && typeof readRange === "function",
    "missing game index or range reader",
  );
  const index = new Uint8Array(files.index);

  req(
    index.length > 112 &&
      (await sha256Hex(index)) === manifest.index_sha256 &&
      hex(index.subarray(0, 32)) === manifest.release_sha256 &&
      hex(index.subarray(32, 64)) === manifest.cart_sha256,
    "game index identity mismatch",
  );
  const pack = openMedia(index.subarray(64, 112), "game.pack", readRange, true);
  for (const [name, span] of parseFgs1Mount(index.subarray(112), check)) {
    req(
      span.length === 8 && normalizeVfsPath(name) === name,
      "invalid game file span",
    );
    const view = new DataView(span.buffer, span.byteOffset, 8);
    const at = BigInt(view.getUint32(0, true)),
      size = BigInt(view.getUint32(4, true));
    req(at + size <= pack.size, "file outside game pack");
    if (
      name.startsWith("info/gpu/") ||
      name.startsWith("info/media/") ||
      name === "info/gpu.names" ||
      name === "src/cart.kv3"
    ) {
      const data = new Uint8Array(Number(size));
      req(pack.read(at, data) === data.length, "invalid game metadata page");
      rom.set(name, data);
    } else {
      spans.set(name, {
        size,
        read: (offset, dst) => pack.read(at + offset, dst),
        tryRead: pack.tryRead
          ? (offset, dst) => pack.tryRead!(at + offset, dst, at + size)
          : undefined,
      });
    }
  }
  return spans;
}
const rect = (xy: number, wh: number) =>
  wh ? [xy & 65535, xy >>> 16, wh & 65535, wh >>> 16] : null;

export async function boot(
  files: Files,
  manifest: Manifest,
  opts: BootOptions = {},
) {
  const onPost = opts.onPost || (() => {});
  const slowBoot = Boolean(opts.slowBoot);
  const delayMs = Number.isFinite(opts.delayMs)
    ? Math.max(0, opts.delayMs!)
    : slowBoot
      ? 45
      : 0;
  const hasWebGpu = opts.hasWebGpu !== false;
  const captureTx = opts.captureTx === true;
  const useP3 = Boolean(opts.useP3);
  const stageBParent = Boolean(opts.stageBParent);
  const catalogCount = (opts.catalogCount ?? 0) | 0 || 0;
  let dispW = Math.max(1, Math.min(16384, (opts.dispW ?? 0) | 0 || 1280));
  let dispH = Math.max(1, Math.min(16384, (opts.dispH ?? 0) | 0 || 800));
  const isShippedEventCap =
    manifest &&
    (manifest.id === "slab" ||
      manifest.cart_path === "apps/slab.wasm" ||
      manifest.id === "globe" ||
      manifest.cart_path === "apps/globe.wasm");
  const grantedAuth =
    opts.grantedAuthority !== undefined
      ? opts.grantedAuthority
      : FE_CAP_FILES |
        FE_CAP_HOST_INTENT |
        (stageBParent || isShippedEventCap ? FE_CAP_EVENT : 0);

  const check = await instantiateIsolated<ValidatorExports>(files.validator);
  if (stageBParent && typeof check.set_stage_b_parent === "function") {
    check.set_stage_b_parent(1);
    check.set_catalog_count(catalogCount);
  }
  const {
    bios,
    parsed,
    vfsMap: initialMount,
    romMap,
    info,
    pre,
    mod,
    hasRxCap,
    stepsTaken,
    readsTaken,
  } = await runBiosStage(files, manifest, check, {
    assetKiB: opts.assetKiB,
    ramPages: opts.ramPages,
    gpuFeatures: opts.gpuFeatures,
    textureEdge: opts.textureEdge,
    storageBytes: opts.storageBytes,
    deviceProfile: opts.deviceProfile,
    onPost,
    slowBoot,
    delayMs,
    useP3,
    hasWebGpu,
    dispW,
    dispH,
    grantedAuth,
  });

  const media = await mountGame(files, manifest, check, romMap, opts.readMedia);
  await mountMedia(romMap, opts.readMedia, media);
  const systemPin = files.library?.get("lib/bitmap/unifont");
  const systemPages =
    systemPin && opts.readMedia
      ? openMedia(Uint8Array.from(systemPin), "system.pack", opts.readMedia)
      : undefined;
  // Only explicit author sessions watch patches. Parse on a separate
  // validator so polling cannot disturb a prepared graphics transaction.
  const patchCheck = files.patch
    ? await instantiateIsolated<ValidatorExports>(files.validator)
    : null;
  let activePatch: Patch = new Map(),
    pendingPatch: Patch | null = null,
    notice = new Uint8Array();
  async function stagePatch(raw: Binary) {
    req(
      patchCheck && files.index && opts.readMedia && manifest.index_sha256,
      "patch requires a published game",
    );
    const entries = parseFgs1Mount(raw, patchCheck);
    const release = new Uint8Array(files.index);
    const base = entries.get("info/base");
    req(
      base?.length === 32 && base.every((v, i) => v === release[i]),
      "patch belongs to another release",
    );
    const next: Patch = new Map();
    for (const [name, pin] of entries) {
      if (name === "info/base") continue;
      req(
        name.startsWith("assets/") && media.has(name),
        "invalid asset patch path",
      );
      const id = await sha256Hex(pin);
      const file = openMedia(pin, id + ".fbrom", opts.readMedia, true);
      req(
        name.endsWith(".fbr") || file.size === media.get(name)!.size,
        "asset layout changed",
      );
      next.set(name, { ...file, id });
    }
    pendingPatch = next;
  }
  if (files.patch) {
    await stagePatch(files.patch);
    activePatch = pendingPatch!;
    pendingPatch = null;
  }
  function changes() {
    if (!pendingPatch) return new Uint8Array();
    const names = new Set([...activePatch.keys(), ...pendingPatch.keys()]);
    const changed = [...names].filter(
      (name) => activePatch.get(name)?.id !== pendingPatch!.get(name)?.id,
    );
    activePatch = pendingPatch!;
    pendingPatch = null;
    return new TextEncoder().encode(changed.join("\n"));
  }
  let vfsMap = initialMount;
  if (
    opts.projected &&
    globalThis.location?.href &&
    new URL(globalThis.location.href).searchParams.has("traceCanvas")
  )
    vfsMap.set("mnt/canvas.trace", Uint8Array.of(1));
  if (opts.workstation) {
    vfsMap.set("mnt/desktop", Uint8Array.of(1));
    const inputs =
      manifest.inputs?.split(";")[0]?.split(",").filter(Boolean).length ?? 0;
    for (const [i, name] of ["main", "outputs"].entries()) {
      const pin = new Uint8Array(4);
      new DataView(pin.buffer).setUint32(0, inputs + i + 1, true);
      vfsMap.set("mnt/display/" + name, pin);
    }
  }
  // Only a host-provided document can replace the initial room. Runtime
  // input mounts remain restricted to the session and pin namespaces.
  if (files.document instanceof Uint8Array) {
    req(files.preview instanceof Uint8Array, "Missing compiled room preview");
    vfsMap.set("mnt/preview", files.preview);
    vfsMap.set("mnt/document", files.document);
    vfsMap.set("mnt/source", files.document);
  }
  if (manifest.start_map) {
    req(
      typeof manifest.start_map === "string" &&
        /^[a-zA-Z0-9_-]+$/.test(manifest.start_map),
      "invalid start map",
    );
    vfsMap.set("mnt/map", new TextEncoder().encode(manifest.start_map));
  }
  if (manifest.inputs)
    vfsMap.set("mnt/inputs", new TextEncoder().encode(manifest.inputs));
  if (opts.stageBParent && manifest.apps) {
    const catalog = manifest.apps
      .map((app) => app.id + "\t" + (app.inputs ?? ""))
      .join("\n");
    vfsMap.set("sys/inputs", new TextEncoder().encode(catalog));
  }
  if (manifest.launch !== undefined) {
    req(manifest.launch instanceof Uint8Array, "expected binary launch record");
    vfsMap.set("mnt/launch", manifest.launch);
  }
  let activeThemeBytes: Bytes | null = null;
  if (
    opts.initialThemeBytes instanceof Uint8Array &&
    opts.initialThemeBytes.byteLength === FB_THEME_BYTES &&
    typeof check.theme_validate_staging === "function"
  ) {
    u8View(check).set(opts.initialThemeBytes, check.staging_ptr());
    if (check.theme_validate_staging(FB_THEME_BYTES) === 1) {
      activeThemeBytes = opts.initialThemeBytes.slice();
      vfsMap.set("theme/active.fgs1", activeThemeBytes);
    }
  }
  function vfsLookup(key: string) {
    const system = files.library?.get(key);
    if (system) return system === systemPin ? undefined : system;
    if (/^(lib|mnt\/(lib|font|theme))\//.test(key)) return undefined;
    if (key === "scanout" && scanout) return scanout;
    if (key.startsWith("info/") || key.startsWith("carts/")) {
      return romMap.get(key);
    }
    if (opts.readCanvas && (key === "mnt/canvas" || key === "mnt/canvas.patch"))
      return opts.readCanvas(key === "mnt/canvas.patch");
    const ov = vfsMap.get(key);
    return ov !== undefined ? ov : romMap.get(key);
  }
  function resolveThemePreset(presetId: number) {
    const key = presetId === 1 ? "theme/bond.fgs1" : "theme/graphite.fgs1";
    const fromMount = vfsMap.get(key) ?? files.library?.get("lib/" + key);
    const cMem = u8View(check);
    const sPtr = check.staging_ptr();
    if (
      fromMount instanceof Uint8Array &&
      fromMount.byteLength === FB_THEME_BYTES &&
      typeof check.theme_validate_staging === "function"
    ) {
      cMem.set(fromMount, sPtr);
      if (check.theme_validate_staging(FB_THEME_BYTES) === 1) {
        return fromMount.slice();
      }
    }
    if (typeof check.theme_preset_encode === "function") {
      const len = check.theme_preset_encode(presetId >>> 0) >>> 0;
      if (len === FB_THEME_BYTES) {
        return cMem.slice(sPtr, sPtr + FB_THEME_BYTES);
      }
    }
    return null;
  }
  const resume = opts.resume;
  if (resume) {
    req(
      check.prov_authority() & FE_CAP_FILES &&
        resume.slab instanceof Uint8Array &&
        resume.slab.length > 0 &&
        resume.slab.length <= check.prov_max_file_bytes() >>> 0 &&
        Number.isSafeInteger(resume.nextTick) &&
        resume.nextTick >= 0 &&
        resume.nextTick <= 0xffffffff,
      "invalid continuation",
    );
    req(
      resume.slab.length <= check.staging_cap() >>> 0,
      "continuation exceeds validator staging capacity",
    );
    new Uint8Array(check.memory.buffer).set(resume.slab, check.staging_ptr());
    req(
      check.fgs1_validate(resume.slab.length) === FE_OK,
      "invalid continuation state",
    );
    vfsMap.set("mnt/resume/state.fgs1", resume.slab.slice());
  }
  let scanout: Bytes | null = null;
  async function replaceMount(bytes: Binary, sha: string) {
    req(
      parsed.packInfo && check.prov_authority() & FE_CAP_FILES,
      "no file mount",
    );
    req((await sha256Hex(bytes)) === sha, "live pack digest mismatch");
    // Validation uses the same staging memory as prepare. Commit at a tick boundary.
    req(!pendingMount, "mount replacement already pending");
    return new Promise<void>((resolve, reject) => {
      pendingMount = { bytes, resolve, reject };
    });
  }
  let pendingMount: {
    bytes: Binary;
    resolve: () => void;
    reject: (reason: unknown) => void;
  } | null = null;

  const provRam = check.prov_ram_bytes() >>> 0;
  const provTx = check.prov_tx_bytes();
  const provFeatures = check.prov_features();
  const provAuthority = check.prov_authority();
  const provDtUnits = check.prov_dt_units();
  const provMaxSyscalls = check.prov_max_syscalls() >>> 0;
  const provMaxSyscallIo = check.prov_max_syscall_io() >>> 0;
  const provMaxInitIo = check.prov_max_init_io() >>> 0;
  const provMaxFileBytes = check.prov_max_file_bytes() >>> 0;
  const provCoproc = check.prov_coproc_bits();
  const gpuPrograms: Program[] = [];
  if (provCoproc & (512 | 2048)) {
    const count = [...romMap.keys()].filter((k) =>
      k.startsWith("info/gpu/"),
    ).length;
    req(count > 0 && count <= 0xfff, "invalid program count");
    const names = romMap.get("info/gpu.names");
    const labels = names
      ? new TextDecoder("utf-8", { ignoreBOM: true }).decode(names).split("\n")
      : [];
    for (let id = 1; id <= count; id++) {
      const code = romMap.get(`info/gpu/${id}.wgsl`);
      req(
        code && code.length > 0 && code.length <= 0xffffffff,
        "missing or unaddressable GPU program",
      );
      const at = check.fgs1_prefix_ptr(code.length) >>> 0;
      const memory = u8View(check); // reservation can grow Wasm memory
      req(
        at && code.length <= memory.length - at,
        "cannot reserve GPU program staging",
      );
      memory.set(code, at);
      req(
        check.program_admit(code.length) === id,
        "program " + id + " failed admission",
      );
      const name = labels[id - 1] ?? "";
      const label = /^[a-zA-Z0-9_./-]+$/.test(name) ? name : "program_" + id;
      gpuPrograms.push({
        label,
        code: textDec.decode(code),
        inputs: check.program_inputs(id),
      });
    }
  }
  const useRxRing = hasRxCap && (provFeatures & FE_FEATURE_RX_RING) !== 0;

  let w: Guest;
  let guestMem: Bytes | null = null;
  let inputPtr = 0;
  let inputCap = 0;
  let cmdPtr = 0;
  let cmdCap = 0;
  let sysCallsLeft = 0;
  let sysBytesLeft = 0;
  let sysBootstrap = false;
  let serial = 0,
    pending:
      | (Partial<Readback> & {
          ticket: number;
          tag: number;
          size: number;
          done?: boolean;
        })
      | null = null,
    ready: { tag: number; size: number; bytes: Bytes } | null = null;

  function completeDownload({ ticket, tag, bytes }: Readback) {
    if (
      !pending ||
      ticket !== pending.ticket ||
      tag !== pending.tag ||
      pending.done
    )
      return false;
    pending.done = true;
    pending.bytes =
      bytes instanceof Uint8Array && bytes.length === pending.size
        ? bytes
        : null;
    return true;
  }
  // The authority compiles and persists. Browser guests replay its result
  // only when their ordered transfer reaches the same commit point.
  let preview: Bytes | null = null;
  let saved = false;
  let transfer = { op: 0, total: 0, at: 0, chunks: [] as Bytes[] };
  let sysActive = false;

  function refreshGuestMem() {
    if (!w || !w.memory) return null;
    if (!guestMem || guestMem.buffer !== w.memory.buffer) {
      guestMem = new Uint8Array(w.memory.buffer);
    }
    return guestMem;
  }

  // The BIOS uses static staging buffers. After handoff its private heap
  // serves this pane's grants, separate from validator and cart memory.
  const service = provAuthority & FE_CAP_FILES ? bios : undefined;
  let resources: BiosExports | undefined;
  function fe_sys(
    token: number,
    op: number,
    ptr: number,
    len: number,
    out: number,
    cap: number,
  ) {
    if (!sysActive || token !== 0) return FE_ERR_INVALID;
    const mem = refreshGuestMem();
    if (!mem || mem.byteLength > provRam) return FE_ERR_NOMEM;
    if (len <= 0 || len > FE_MAX_REQUEST || cap <= 0 || cap > FE_MAX_RESPONSE) {
      return FE_ERR_INVALID;
    }
    const reqStart = ptr >>> 0;
    const reqEnd = reqStart + (len >>> 0);
    const rspStart = out >>> 0;
    const rspEnd = rspStart + (cap >>> 0);
    if (reqEnd > mem.byteLength || rspEnd > mem.byteLength)
      return FE_ERR_INVALID;
    if (overlap(reqStart, reqEnd, rspStart, rspEnd)) return FE_ERR_INVALID;
    if (
      inputCap > 0 &&
      (overlap(reqStart, reqEnd, inputPtr, inputPtr + inputCap) ||
        overlap(rspStart, rspEnd, inputPtr, inputPtr + inputCap))
    ) {
      return FE_ERR_INVALID;
    }
    if (
      cmdCap > 0 &&
      (overlap(reqStart, reqEnd, cmdPtr, cmdPtr + cmdCap) ||
        overlap(rspStart, rspEnd, cmdPtr, cmdPtr + cmdCap))
    ) {
      return FE_ERR_INVALID;
    }

    const isBootstrap =
      sysBootstrap && op === FE_SYS_HOST_CAPS && len === 4 && cap <= 144;
    sysBootstrap = false;
    if (!isBootstrap) {
      const ioCharge = len + cap;
      if (sysCallsLeft === 0 || ioCharge > sysBytesLeft) return FE_ERR_OVERFLOW;
      sysCallsLeft--;
      sysBytesLeft -= ioCharge;
    }

    const reqDv = new DataView(mem.buffer, reqStart, len);
    opts.onSyscall?.(op, reqDv, cap);
    const rspDv = new DataView(mem.buffer, rspStart, cap);
    if (op === FE_SYS_CJ) {
      if (!service) return FE_ERR_UNSUPPORTED;
      if (!resources) {
        resources = service;
        if (resume && vfsMap.has("mnt/resume/state.fgs1")) {
          const p = resources.guest_buffer(resume.slab.length);
          req(p !== 0, "checkpoint buffer");
          new Uint8Array(resources.memory.buffer, p, resume.slab.length).set(
            resume.slab,
          );
          req(resources.guest_resume(resume.slab.length), "checkpoint grant");
        }
      }
      return guestCall(
        resources,
        0,
        mem.subarray(reqStart, reqEnd),
        mem.subarray(rspStart, rspEnd),
      );
    }

    if (op === FE_SYS_DOCUMENT_PREVIEW || op === FE_SYS_DOCUMENT_REPLACE) {
      if (!files.document || !(provAuthority & FE_CAP_FILES))
        return FE_ERR_UNSUPPORTED;
      if (len <= 8 || cap < 4) return FE_ERR_INVALID;
      const at = reqDv.getUint32(0, true),
        total = reqDv.getUint32(4, true);
      const end = at + len - 8;
      if (total > provMaxFileBytes || end > total) return FE_ERR_OVERFLOW;
      if (at === 0) transfer = { op, total, at, chunks: [] };
      if (transfer.op !== op || transfer.total !== total || transfer.at !== at)
        return FE_ERR_INVALID;
      transfer.at = end;
      if (op === FE_SYS_DOCUMENT_REPLACE)
        transfer.chunks.push(mem.slice(reqStart + 8, reqEnd));
      if (end === total) {
        if (op === FE_SYS_DOCUMENT_PREVIEW) {
          if (!preview) return FE_ERR_INVALID;
          vfsMap.set("mnt/preview", preview);
          preview = null;
        } else {
          const chunks = transfer.chunks;
          transfer.chunks = [];
          if (!saved) return FE_ERR_INVALID;
          const bytes = new Uint8Array(total);
          let offset = 0;
          for (const part of chunks) {
            bytes.set(part, offset);
            offset += part.length;
          }
          vfsMap.set("mnt/document", bytes);
          vfsMap.set("mnt/source", bytes);
          saved = false;
        }
      }
      rspDv.setUint32(0, end, true);
      return 4;
    }

    if (op === FE_SYS_GPU_READ) {
      if (len !== 8) return FE_ERR_INVALID;
      if (!ready || ready.tag !== reqDv.getUint32(0, true))
        return FE_ERR_NOT_FOUND;
      const at = reqDv.getUint32(4, true);
      if (at + cap > ready.size) return FE_ERR_OVERFLOW;
      mem.set(ready.bytes.subarray(at, at + cap), rspStart);
      return cap;
    }

    if (op === FE_SYS_HOST_CAPS) {
      if (len !== 4) return FE_ERR_INVALID;
      const schema = reqDv.getUint32(0, true);
      const written = check.encode_host_caps(schema, dispW, dispH);
      if (written < 0) return written;
      if (cap < written) return FE_ERR_OVERFLOW;
      const cMem = u8View(check);
      const cPtr = check.caps_ptr();
      mem.set(cMem.subarray(cPtr, cPtr + written), rspStart);
      return written;
    }

    if (
      op === FE_SYS_VFS_STAT ||
      op === FE_SYS_VFS_READ ||
      op === FE_SYS_VFS_TRY_READ
    ) {
      if ((provAuthority & FE_CAP_FILES) === 0) return FE_ERR_UNSUPPORTED;
      const read = op !== FE_SYS_VFS_STAT;
      let header = read ? 12 : 4;
      if (len < header) return FE_ERR_INVALID;
      let plen = reqDv.getUint32(header - 4, true);
      let offset = read ? BigInt(reqDv.getUint32(0, true)) : 0n;
      const count = read ? reqDv.getUint32(4, true) : 0;
      const wide = read && plen & 0x80000000;
      if (wide) {
        header = 16;
        if (len < header) return FE_ERR_INVALID;
        plen &= 0x7fffffff;
        offset |= BigInt(reqDv.getUint32(12, true)) << 32n;
      }
      if (
        !plen ||
        plen > 512 ||
        len !== header + plen ||
        count > FE_MAX_RESPONSE ||
        offset + BigInt(count) > (wide ? 0xffffffffffffffffn : 0xffffffffn)
      )
        return FE_ERR_INVALID;
      if (count > cap) return FE_ERR_OVERFLOW;
      let rawPath;
      try {
        rawPath = textDec.decode(mem.subarray(reqStart + header, reqEnd));
      } catch {
        return FE_ERR_INVALID;
      }
      const key = normalizeVfsPath(rawPath);
      if (!key) return FE_ERR_NOT_FOUND;
      const patchStat = patchCheck && key === "mnt/patch";
      if (patchStat && !read) notice = changes();
      const blob = patchStat ? notice : vfsLookup(key);
      const device =
        systemPin && files.library?.get(key) === systemPin
          ? systemPages
          : /^(lib|mnt\/(lib|font|theme))\//.test(key)
            ? undefined
            : (activePatch.get(key) ?? media.get(key));
      if (!blob && !device) return FE_ERR_NOT_FOUND;
      if (blob && blob.byteLength > provMaxFileBytes) return FE_ERR_OVERFLOW;
      const size = blob ? BigInt(blob.byteLength) : device!.size;
      if (!read) {
        if (cap === 8) {
          rspDv.setBigUint64(0, size, true);
          return 8;
        }
        if (cap < 4 || size > 0xffffffffn) return FE_ERR_OVERFLOW;
        rspDv.setUint32(0, Number(size), true);
        return 4;
      }
      if (offset > size) return FE_ERR_INVALID;
      const n = size - offset < BigInt(count) ? Number(size - offset) : count;
      if (!blob) {
        if (n > provMaxFileBytes) return FE_ERR_OVERFLOW;
        const dst = mem.subarray(rspStart, rspStart + n);
        if (op === FE_SYS_VFS_TRY_READ && device!.tryRead)
          return device!.tryRead(offset, dst);
        return device!.read(offset, dst);
      }
      const at = Number(offset);
      mem.set(blob.subarray(at, at + n), rspStart);
      return n;
    }

    if (op === FE_SYS_CVAR_GET_F32) {
      if (len < 8 || cap < 4) return FE_ERR_INVALID;
      const fallbackBits = reqDv.getUint32(0, true);
      if ((fallbackBits & 0x7f800000) === 0x7f800000) return FE_ERR_INVALID;
      const plen = reqDv.getUint32(4, true);
      if (plen === 0 || plen > 512 || len !== 8 + plen) return FE_ERR_INVALID;
      rspDv.setUint32(0, fallbackBits, true);
      return 4;
    }

    return FE_ERR_UNSUPPORTED;
  }

  const inst = await WebAssembly.instantiate(mod, { env: { fe_sys } });
  w = inst.exports as unknown as Guest;
  req(w.memory instanceof WebAssembly.Memory, "guest missing exported memory");
  const curPages = (w.memory.buffer.byteLength / PAGE_BYTES) | 0;
  const growable = typeof w.fe_wasm_growable === "function";
  if (growable) {
    req(
      pre.maxPages > 0 && pre.maxPages * PAGE_BYTES <= provRam,
      "growable guest requires an enforceable browser memory maximum",
    );
  }
  const needPages = growable ? pre.minPages : (provRam / PAGE_BYTES) | 0;
  if (needPages > curPages) {
    w.memory.grow(needPages - curPages);
  }
  guestMem = refreshGuestMem()!;
  req(guestMem.byteLength <= provRam, "guest memory exceeded provisioned RAM");

  if (typeof w.fe_wasm_configure === "function") {
    req(
      w.fe_wasm_configure(provRam, provTx) === FE_OK,
      "fe_wasm_configure failed",
    );
  }

  inputPtr = w.fe_wasm_tick_in_ptr() >>> 0;
  inputCap = useRxRing ? w.fe_wasm_tick_in_cap() >>> 0 : FE_TICK_BYTES;
  cmdPtr = w.fe_wasm_cmd_buf_ptr() >>> 0;
  cmdCap = w.fe_wasm_cmd_buf_cap() >>> 0;

  if (useRxRing) {
    req(
      (inputPtr & 15) === 0 &&
        inputCap >= FE_RX_HEADER_BYTES &&
        inputCap <= FE_RX_HEADER_BYTES + FE_MAX_RX_BYTES &&
        (inputCap & 15) === 0,
      "invalid guest RX input buffer alignment or capacity",
    );
  }
  req(
    cmdPtr > 0 &&
      (cmdPtr & 15) === 0 &&
      cmdCap > 0 &&
      cmdCap <= provTx &&
      inputPtr + inputCap <= guestMem.byteLength &&
      cmdPtr + cmdCap <= guestMem.byteLength &&
      !overlap(inputPtr, inputPtr + inputCap, cmdPtr, cmdPtr + cmdCap),
    "invalid guest FE buffer spans",
  );

  sysCallsLeft = provMaxSyscalls;
  sysBytesLeft = provMaxInitIo;
  sysBootstrap = true;
  sysActive = true;
  let initRc;
  try {
    initRc = w.fe_wasm_init();
  } finally {
    sysActive = false;
    resources?.guest_resume(0);
  }
  if (resume) vfsMap.delete("mnt/resume/state.fgs1");
  req(initRc === FE_OK, "fe_wasm_init returned " + initRc);

  const dtMaxUs = Math.floor((provDtUnits * 1000000 + 299) / 300);

  let tickId = resume ? resume.nextTick : 0;
  let timeUnits = (tickId * provDtUnits) >>> 0;
  let prevButtons = 0;
  let rxSeq = resume?.sequence ?? 1;
  // Deliver catalog records once, in order, directly from this machine's
  // manifest. They must never compete with pointer moves in the UI queue.
  let startup = stageBParent ? catalogEvents(manifest.apps ?? []) : [];

  function pushEventsToRx(events: HostEvent[], starting: boolean) {
    let overflowed = 0;
    const cMem = u8View(check);
    const sPtr = check.staging_ptr();
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      const subUs = Math.max(
        0,
        Math.min(dtMaxUs, (ev.subtickUs ?? 0) | 0 || 0),
      );
      const seq = rxSeq >>> 0;
      let rc = FE_ERR_INVALID;

      if (ev.type === "key") {
        rc = check.rx_push_key(
          subUs,
          seq,
          ev.code | 0,
          ev.state | 0,
          ev.mods | 0,
          inputCap,
        );
      } else if (ev.type === "text") {
        const bytes = textEnc.encode(ev.text || "");
        if (bytes.byteLength > 0 && bytes.byteLength <= 64) {
          cMem.set(bytes, sPtr);
          rc = check.rx_push_text(subUs, seq, 0, bytes.byteLength, inputCap);
        } else {
          continue;
        }
      } else if (ev.type === "ptr") {
        rc = check.rx_push_ptr(
          subUs,
          seq,
          ev.x || 0,
          ev.y || 0,
          ev.dx || 0,
          ev.dy || 0,
          ev.wx || 0,
          ev.wy || 0,
          ev.buttons >>> 0,
          ev.kind >>> 0,
          inputCap,
        );
      } else if (ev.type === "viewport") {
        const vw = Math.max(1, Math.min(16384, ev.w | 0));
        const vh = Math.max(1, Math.min(16384, ev.h | 0));
        const dpr100 = Math.max(25, Math.min(800, ev.dprX100 | 0));
        dispW = vw;
        dispH = vh;
        rc = check.rx_push_viewport(subUs, seq, vw, vh, dpr100, inputCap);
      } else if (ev.type === "intent") {
        const intentKind = ev.intent >>> 0;
        const isTheme = intentKind === FE_RX_INTENT_THEME_CHANGE;
        if (!isTheme && (provAuthority & FE_CAP_HOST_INTENT) === 0) continue;
        const bytes =
          ev.bytes instanceof Uint8Array
            ? ev.bytes
            : ev.text
              ? textEnc.encode(ev.text)
              : new Uint8Array(0);
        cMem.set(bytes, sPtr);
        rc = check.rx_push_intent(
          subUs,
          seq,
          intentKind,
          0,
          bytes.byteLength,
          inputCap,
        );
        if (rc === FE_OK && isTheme && bytes.byteLength === FB_THEME_BYTES) {
          activeThemeBytes = bytes.slice();
          vfsMap.set("theme/active.fgs1", activeThemeBytes);
        }
      } else if (ev.type === "midi") {
        rc = check.rx_push_midi(
          subUs,
          seq,
          ev.portId >>> 0,
          ev.wordCount >>> 0,
          ev.w0 >>> 0,
          ev.w1 >>> 0,
          ev.w2 >>> 0,
          ev.w3 >>> 0,
          inputCap,
        );
      } else if (ev.type === "surface_state" && stageBParent) {
        rc = check.rx_push_surface_state(
          subUs,
          seq,
          ev.port >>> 0,
          ev.state >>> 0,
          ev.handle >>> 0,
          ev.epoch >>> 0,
          ev.w >>> 0,
          ev.h >>> 0,
          ev.appIdx >>> 0,
          ev.flags >>> 0,
          inputCap,
        );
      } else if (ev.type === "executor" && stageBParent) {
        const bytes = textEnc.encode(ev.label);
        req(bytes.length > 0 && bytes.length <= 20, "invalid executor label");
        cMem.set(bytes, sPtr);
        // A grant can name the current owner without advertising new moves.
        rc = check.rx_push_executor64(
          subUs,
          seq,
          ev.id,
          ev.mask,
          0,
          bytes.length,
          inputCap,
        );
      } else if (ev.type === "app_catalog" && stageBParent) {
        const tBytes = textEnc.encode((ev.title || "").slice(0, 32));
        const iBytes = textEnc.encode((ev.id || "").slice(0, 16));
        cMem.set(tBytes.subarray(0, 32), sPtr);
        cMem.set(iBytes.subarray(0, 16), sPtr + 64);
        rc = check.rx_push_app_catalog(
          subUs,
          seq,
          ev.appIdx >>> 0,
          ev.totalApps >>> 0,
          ev.category >>> 0,
          ev.defW >>> 0,
          ev.defH >>> 0,
          ev.flags >>> 0,
          Math.min(32, tBytes.byteLength),
          Math.min(16, iBytes.byteLength),
          inputCap,
        );
      } else if (ev.type === "launch_req" && stageBParent) {
        rc = check.rx_push_launch_req(
          subUs,
          seq,
          ev.appIdx >>> 0,
          ev.execIdx >>> 0,
          ev.flags >>> 0,
          inputCap,
        );
      } else {
        continue;
      }

      if (rc === FE_OK) {
        rxSeq = rxSeq === 0xffffffff ? 1 : (rxSeq + 1) >>> 0;
      } else if (rc === FE_ERR_OVERFLOW) {
        // Surface leases reference catalog indices. Preserve their order
        // even when the last app consumes exactly the remaining space.
        if (starting && (i > 0 || ev.type === "app_catalog")) {
          startup = events.slice(i);
          break;
        }
        overflowed++;
      } else if (ev.type === "app_catalog") {
        throw Error("Invalid desktop catalog entry " + ev.appIdx);
      }
    }
    return overflowed;
  }

  const swSurfaces = new Map<number, ImageData8>();
  let hasPrepared = false;
  let preparedMeta: Prepare | null = null;

  // The validator has committed all table lengths and pool pointers before
  // either presenter reads this directory. Keep temporary views inside tick.
  function readScene(memory: Bytes) {
    const at = check.tx_scene_ptr() >>> 0;
    const dv = new DataView(memory.buffer, memory.byteOffset + at);
    const u = (offset: number) => dv.getUint32(offset, true);
    const bytes = u(0);
    const txBytes = u(4),
      indexBytes = u(8);
    const drawOpDirty = u(12) !== 0;
    const ops = u(24),
      surfaces = u(28),
      count = u(32);
    const routes = u(36),
      viewports = u(40),
      controls = u(44);
    req(
      bytes ===
        104 +
          ops * 8 +
          surfaces * 76 +
          count * 64 +
          routes * 44 +
          viewports * 20 +
          controls * 24 && bytes <= dv.byteLength,
      "invalid scene directory",
    );
    req(
      stageBParent || !(routes || viewports || controls),
      "parent output from child",
    );
    const drawOps = [],
      composites = [],
      batches = [];
    const sbRoutes = [],
      sbViewports = [],
      sbCtls: {
        port: number;
        op: number;
        handle: number;
        arg0: number;
        arg1: number;
        arg2: number;
        themeBytes?: Bytes;
      }[] = [];
    let p = 104;
    for (let i = 0; i < ops; i++, p += 8) {
      drawOps.push({ kind: u(p), index: u(p + 4) });
    }
    for (let i = 0; i < surfaces; i++, p += 76) {
      const filter = u(p + 4),
        program = filter >>> 8;
      composites.push({
        handle: u(p),
        filter: filter & 127,
        imported: !!(filter & 128),
        program,
        epoch: u(p + 8),
        srcX: u(p + 12),
        srcY: u(p + 16),
        srcW: u(p + 20),
        srcH: u(p + 24),
        dstX: u(p + 28) | 0,
        dstY: u(p + 32) | 0,
        dstW: u(p + 36),
        dstH: u(p + 40),
        clipX: u(p + 44) | 0,
        clipY: u(p + 48) | 0,
        clipW: u(p + 52),
        clipH: u(p + 56),
        args: program
          ? Float32Array.from([0, 1, 2, 3], (j) =>
              dv.getFloat32(p + 60 + j * 4, true),
            )
          : null,
      });
    }
    for (let i = 0; i < count; i++, p += 64) {
      const pens = new Uint32Array(8);
      for (let j = 0; j < 8; j++) pens[j] = u(p + 32 + j * 4);
      batches.push({
        firstInstance: u(p),
        instanceCount: u(p + 4),
        clearToPaper: u(p + 8) !== 0,
        paperId: u(p + 12),
        wMmX10: u(p + 16),
        hMmX10: u(p + 20),
        mediumId: u(p + 24),
        paperRgba8: u(p + 28),
        pens,
      });
    }
    for (let i = 0; i < routes; i++, p += 44) {
      const ptr = u(p + 36),
        len = u(p + 40);
      req(ptr + len <= memory.length, "invalid route span");
      sbRoutes.push({
        handle: u(p),
        epoch: u(p + 4),
        kind: u(p + 8),
        u: [u(p + 12), u(p + 16), u(p + 20), u(p + 24), u(p + 28), u(p + 32)],
        text: len ? textDec.decode(memory.subarray(ptr, ptr + len)) : "",
      });
    }
    for (let i = 0; i < viewports; i++, p += 20) {
      sbViewports.push({
        handle: u(p),
        epoch: u(p + 4),
        w: u(p + 8),
        h: u(p + 12),
        dprX100: u(p + 16),
      });
    }
    for (let i = 0; i < controls; i++, p += 24) {
      sbCtls.push({
        port: u(p),
        op: u(p + 4),
        handle: u(p + 8),
        arg0: u(p + 12),
        arg1: u(p + 16),
        arg2: u(p + 20),
      });
    }
    return {
      at,
      txBytes,
      indexBytes,
      drawOpDirty,
      drawOps,
      composites,
      sbRoutes,
      sbViewports,
      sbCtls,
      batches,
      u,
    };
  }

  function extractSlugGpu(dpr: number, scene: ReturnType<typeof readScene>) {
    const { u, batches } = scene;
    const geomDirty = u(16),
      drawDirty = u(20);
    if (!geomDirty && !drawDirty) return null;
    const cMem = u8View(check);
    const curveCount = u(48),
      shapeCount = u(52),
      bandWords = u(56);
    const clipCount = u(60),
      instanceCount = u(64);
    const dirtyCurveFrom = u(68),
      dirtyShapeFrom = u(72),
      dirtyBandFrom = u(76);
    const bandDirWords = u(80);
    const curvesPtr = u(84),
      shapesPtr = u(88),
      bandsPtr = u(92);
    const clipsPtr = u(96),
      instsPtr = u(100);
    req(
      dirtyCurveFrom <= curveCount &&
        dirtyShapeFrom <= shapeCount &&
        shapeCount <= bandDirWords &&
        bandDirWords <= dirtyBandFrom &&
        dirtyBandFrom <= bandWords,
      "Invalid Slug pool prefix",
    );
    const fixed =
      geomDirty === 2
        ? [
            cMem.slice(curvesPtr, curvesPtr + dirtyCurveFrom * 24),
            cMem.slice(
              bandsPtr,
              bandsPtr + (dirtyShapeFrom ? dirtyBandFrom * 4 : 0),
            ),
            cMem.slice(shapesPtr, shapesPtr + dirtyShapeFrom * 32),
          ]
        : undefined;
    fixed?.[1].fill(0, dirtyShapeFrom * 4, bandDirWords * 4);

    let curvesDelta = null;
    let curvesByteOff = 0;
    let shapesDelta = null;
    let shapesByteOff = 0;
    let bandsDirDelta = null;
    let bandsDirByteOff = 0;
    let bandsPayDelta = null;
    let bandsPayByteOff = 0;

    if (geomDirty > 0) {
      if (curveCount > dirtyCurveFrom) {
        curvesByteOff = dirtyCurveFrom * 24;
        curvesDelta = cMem.slice(
          curvesPtr + curvesByteOff,
          curvesPtr + curveCount * 24,
        );
      }
      if (shapeCount > dirtyShapeFrom) {
        shapesByteOff = dirtyShapeFrom * 32;
        shapesDelta = cMem.slice(
          shapesPtr + shapesByteOff,
          shapesPtr + shapeCount * 32,
        );
        bandsDirByteOff = dirtyShapeFrom * 4;
        bandsDirDelta = cMem.slice(
          bandsPtr + bandsDirByteOff,
          bandsPtr + shapeCount * 4,
        );
      }
      if (bandWords > dirtyBandFrom) {
        bandsPayByteOff = dirtyBandFrom * 4;
        bandsPayDelta = cMem.slice(
          bandsPtr + bandsPayByteOff,
          bandsPtr + bandWords * 4,
        );
      }
    }

    const clips =
      drawDirty && clipCount > 0
        ? cMem.slice(clipsPtr, clipsPtr + clipCount * 16)
        : null;
    const instances =
      drawDirty && instanceCount > 0
        ? cMem.slice(instsPtr, instsPtr + instanceCount * 40)
        : null;

    return {
      geomDirty,
      fixed,
      fixedShapes: dirtyShapeFrom,
      privateSizes: [
        (curveCount - dirtyCurveFrom) * 24,
        (bandDirWords - dirtyShapeFrom + bandWords - dirtyBandFrom) * 4,
        (shapeCount - dirtyShapeFrom) * 32,
      ],
      drawDirty: drawDirty !== 0,
      curveCount,
      bandWords,
      bandDirWords,
      shapeCount,
      clipCount,
      instanceCount,
      curvesByteOff: 0,
      curvesDelta,
      shapesByteOff: 0,
      shapesDelta,
      bandsDirByteOff: 0,
      bandsDirDelta,
      bandsPayByteOff: (bandDirWords - dirtyShapeFrom) * 4,
      bandsPayDelta,
      clips,
      instances,
      batches,
      dpr: dpr || 1,
    };
  }

  function encodeInput(input: Tick) {
    if (pendingMount) {
      const next = pendingMount;
      pendingMount = null;
      try {
        const preserved: [string, Bytes][] = [];
        for (const [k, v] of vfsMap.entries()) {
          if (k.startsWith("mnt/net/") || k.startsWith("mnt/pin/")) {
            preserved.push([k, v]);
          }
        }
        vfsMap = parseFgs1Mount(next.bytes, check);
        if (activeThemeBytes) {
          vfsMap.set("theme/active.fgs1", activeThemeBytes);
        }
        for (let i = 0; i < preserved.length; i++) {
          vfsMap.set(preserved[i][0], preserved[i][1]);
        }
        next.resolve();
      } catch (e) {
        next.reject(e);
      }
    }
    req(!hasPrepared, "overlapping tickPrepare without commit or discard");
    scanout = input.scanout || null;
    preview = null;
    saved = false;
    if (Array.isArray(input.events)) {
      for (let i = 0; i < input.events.length; i++) {
        const ev = input.events[i];
        if (ev?.type === "document_receipt" && files.document) {
          req(
            !ev.preview || ev.preview.byteLength <= provMaxFileBytes,
            "Room preview exceeds file grant",
          );
          preview = ev.preview;
          saved = ev.saved;
          continue;
        }
        if (!ev || ev.type !== "vfs_mount" || typeof ev.path !== "string")
          continue;
        const mKey = normalizeVfsPath(ev.path);
        const canvasFile = opts.projected && mKey === "mnt/canvas.ack";
        if (
          !mKey ||
          (!canvasFile &&
            !mKey.startsWith("mnt/net/") &&
            !mKey.startsWith("mnt/pin/") &&
            !(stageBParent && (mKey === "sys/audio" || graphMount(mKey))))
        )
          continue;
        if (mKey === "mnt/pin/monitor" || mKey === "mnt/pin/edit") {
          req(
            service && (!ev.bytes || ev.bytes.length <= provMaxFileBytes),
            "Invalid pin grant",
          );
          resources ??= service;
          if (mKey === "mnt/pin/edit") {
            req(
              provide(resources, editorPin, 0),
              "Cannot retire editor output",
            );
            if (ev.bytes)
              req(
                provide(resources, editorPin, 2),
                "Cannot grant editor output",
              );
          } else {
            req(
              provide(
                resources,
                monitorPin,
                ev.bytes ? 1 : 0,
                ev.bytes ?? undefined,
              ),
              "Cannot publish monitor",
            );
          }
          continue;
        }
        if (ev.bytes instanceof Uint8Array) {
          req(
            ev.bytes.byteLength <= provMaxFileBytes,
            `${mKey} needs ${ev.bytes.byteLength} bytes, file grant is ${provMaxFileBytes}`,
          );
          vfsMap.set(mKey, ev.bytes.slice());
        } else if (ev.bytes === null) {
          vfsMap.delete(mKey);
        }
      }
    }
    const buttons = (input.buttons ?? 0) >>> 0 || 0;
    const pressed = (buttons & ~prevButtons) >>> 0;
    const released = (prevButtons & ~buttons) >>> 0;
    prevButtons = buttons;

    const droppedIn = (input.dropped ?? 0) >>> 0 || 0;
    const rcBegin = check.rx_begin(
      tickId,
      timeUnits >>> 0,
      provDtUnits,
      buttons,
      pressed,
      released,
      (input.keyMods ?? 0) >>> 0 || 0,
      input.moveFwd || 0,
      input.moveRight || 0,
      input.lookYaw || 0,
      input.lookPitch || 0,
      droppedIn,
    );
    req(rcBegin === FE_OK, "fe_tick_encode failed: " + rcBegin);

    if (pending?.done) {
      const rc = check.rx_push_gpu(
        rxSeq,
        pending.tag,
        pending.size,
        pending.bytes ? 0 : 1,
        inputCap,
      );
      if (rc === FE_OK) {
        rxSeq = rxSeq === 0xffffffff ? 1 : rxSeq + 1;
        ready = pending.bytes ? { ...pending, bytes: pending.bytes } : null;
        pending = null;
      } else req(rc === FE_ERR_OVERFLOW, "invalid GPU completion");
    }
    if (useRxRing && (startup.length || input.events?.length)) {
      const starting = startup.length !== 0;
      const batch = starting
        ? startup.concat(input.events ?? [])
        : input.events!;
      startup = [];
      const ov = pushEventsToRx(batch, starting);
      if (ov > 0) {
        const rxDv = new DataView(
          check.memory.buffer,
          check.rx_ptr(),
          FE_RX_HEADER_BYTES,
        );
        rxDv.setUint32(76, (droppedIn + ov) >>> 0, true);
      }
    }

    const inLen = check.rx_finish(useRxRing ? 1 : 0);
    req(
      inLen >= FE_TICK_BYTES && inLen <= inputCap,
      "fe_rx_validate failed: " + inLen,
    );

    const rxPtr = check.rx_ptr();
    return u8View(check).subarray(rxPtr, rxPtr + inLen);
  }

  function tickPrepare(input: Tick = {}) {
    const rx = encodeInput(input);
    refreshGuestMem()!.set(rx, inputPtr);
    sysCallsLeft = provMaxSyscalls;
    sysBytesLeft = provMaxSyscallIo;
    sysBootstrap = false;
    sysActive = true;
    let txLen;
    try {
      txLen = w.fe_wasm_tick(tickId);
    } finally {
      sysActive = false;
      resources?.guest_finish(0);
    }

    return prepareCommands(input, txLen);
  }

  function prepareReply(input: Tick, tx: Bytes, state: Bytes) {
    req(
      !hasPrepared &&
        tx.length <= cmdCap &&
        state.length > 0 &&
        state.length <=
          Math.min(cmdCap, check.staging_cap() >>> 0, provMaxFileBytes),
      "invalid executor reply",
    );
    u8View(check).set(state, check.staging_ptr());
    req(
      check.fgs1_validate(state.length) === FE_OK,
      "invalid executor checkpoint",
    );
    return prepareCommands(input, tx.length, tx);
  }

  function prepareCommands(input: Tick, txLen: number, received?: Bytes) {
    tickId = (tickId + 1) >>> 0;
    timeUnits = (timeUnits + provDtUnits) >>> 0;

    if (txLen < 0) {
      const detail = {
        1: "invalid guest argument",
        2: "guest allocation failed",
        3: "guest resource not found",
        4: "unsupported guest operation",
        5: "guest overflow (check TX ring capacity)",
        1000: "invalid guest argument",
        1001: "draw.pull options: invalid flag combination",
        1002: "draw.pull indices: check id, alignment, range and 2 or 4 byte index width",
        1003: "GPU buffer: invalid id, capacity, offset, byte count or data",
        1004: "draw.pull options: Always or WriteDepth requires a blend mode, e.g. {.Over, .Always}",
      }[-txLen];
      req(
        false,
        "guest tick failed (" +
          txLen +
          "): " +
          (detail ?? "guest returned an error"),
      );
    }
    req(txLen <= cmdCap, "invalid guest TX length " + txLen);
    if (txLen === 0) {
      return { idle: true as const };
    }

    const tx = received ?? refreshGuestMem()!.subarray(cmdPtr, cmdPtr + txLen);
    u8View(check).set(tx, check.staging_ptr());
    const cmdCount = check.tx_prepare(txLen);
    if (cmdCount < 0) {
      const dv = new DataView(tx.buffer, tx.byteOffset, txLen);
      const ops = [];
      let p = 0;
      while (p + 8 <= txLen && ops.length < 16) {
        const op = dv.getUint16(p, true);
        const fl = dv.getUint16(p + 2, true);
        const pl = dv.getUint32(p + 4, true);
        const w0 = p + 12 <= txLen ? dv.getUint32(p + 8, true) : 0;
        const w1 = p + 16 <= txLen ? dv.getUint32(p + 12, true) : 0;
        const w2 = p + 20 <= txLen ? dv.getUint32(p + 16, true) : 0;
        const w3 = p + 24 <= txLen ? dv.getUint32(p + 20, true) : 0;
        ops.push(`op=${op} fl=${fl} n=${pl} [${w0},${w1},${w2},${w3}]`);
        const pad = (0 - 8 - pl) & 15;
        p += 8 + pl + pad;
      }
      throw new Error(
        `FE TX validation failed: ${cmdCount} tick=${tickId} txLen=${txLen} limit=${check.tx_limit_kind?.()} need=${check.tx_limit_need?.()} available=${check.tx_limit_cap?.()} ops=${ops.join(" ; ")}`,
      );
    }

    const createCount = check.prep_create_count();
    const creates = [];
    for (let i = 0; i < createCount; i++) {
      creates.push({
        handle: check.prep_create_handle(i) >>> 0,
        w: check.prep_create_w(i) >>> 0,
        h: check.prep_create_h(i) >>> 0,
      });
    }

    hasPrepared = true;
    preparedMeta = {
      creates,
      txLen,
      cmdCount,
      softwareFallback: Boolean(input.softwareFallback),
      dpr: input.dpr || 1,
    };
    // Replay hashes the original record sizes, order and padding before decoding.
    if (captureTx) preparedMeta.tx = tx.slice();
    return { idle: false as const, prepared: true, creates };
  }

  function tickDiscard() {
    hasPrepared = false;
    preparedMeta = null;
    check.tx_discard();
  }

  function tickCommit(tickOptions: Tick = {}) {
    req(
      hasPrepared && preparedMeta,
      "tickCommit called without active tickPrepare",
    );
    const meta = preparedMeta;
    hasPrepared = false;
    preparedMeta = null;

    const swFallback =
      tickOptions.softwareFallback !== undefined
        ? tickOptions.softwareFallback
        : meta.softwareFallback;
    const dpr = tickOptions.dpr !== undefined ? tickOptions.dpr : meta.dpr;

    req(
      !swFallback || !gpuPrograms.length,
      "software presenter lacks host.gpu.program",
    );
    const cmdCount = check.tx_commit();
    req(cmdCount >= 0, "FE TX commit failed: " + cmdCount);

    const cMem = u8View(check);
    const sPtr = check.staging_ptr();
    const surfaceUploads = [];
    const surfaceDestroys = [];
    const rgbaUploads = [];
    const indexedUploads = [];
    const meshUploads = [];
    const meshDraws: MeshDraw[] = [];
    let targetBatches = 0,
      meshTarget: MeshDraw[] | null = null;
    const clip = [];
    let meshRun: Run | null = null;
    let drawView: View | null = null;
    let sceneLighting = [0, 0, 0, 0];
    let closeRequested = false;
    let relativePointer = null;
    let displayFocus: number | null = null;
    let gpuWork = null,
      gpuPass = null,
      gpuQuery = null;
    let gpuInput = 0;
    let camera = null;
    const worldEvents = [];
    const audioChunks = [];
    const intents = [];

    // The validator emits little-endian rows during commit. The body spans
    // still point into the original, compacted transaction.
    const scene = readScene(cMem);
    const {
      txBytes,
      indexBytes,
      drawOpDirty,
      drawOps,
      composites,
      sbRoutes,
      sbViewports,
      sbCtls,
    } = scene;
    const stride = 96;
    const split = stageBParent && txBytes < meta.txLen;
    req(
      cmdCount === meta.cmdCount &&
        (split || txBytes === meta.txLen) &&
        indexBytes % stride === 0 &&
        indexBytes / stride <= cmdCount &&
        (split || indexBytes / stride === cmdCount) &&
        txBytes + indexBytes <= scene.at - sPtr,
      "invalid committed command index",
    );
    const rows = new DataView(
      cMem.buffer,
      cMem.byteOffset + sPtr + txBytes,
      indexBytes,
    );
    let position = 0;
    const word = (i: number) => rows.getInt32(position + 4 + 4 * i, true);
    const scalar = (i: number) => rows.getFloat32(position + 28 + 4 * i, true);
    const offset = (i: number) => rows.getUint32(position + 68 + 4 * i, true);
    const size = (i: number) => rows.getUint32(position + 80 + 4 * i, true);
    const auxiliary = () => rows.getUint32(position + 92, true);
    for (; position < indexBytes; position += stride) {
      const op = rows.getUint32(position, true) as CommandId;
      if (op === FE_CMD_SURFACE) {
        const action = word(0);
        const handle = word(1) >>> 0;
        if (action === FE_SURF_ACT_CREATE) {
          if (swFallback) {
            const wSurf = word(2) >>> 0;
            const hSurf = word(3) >>> 0;
            swSurfaces.set(handle, {
              w: wSurf,
              h: hSurf,
              rgba: new Uint8Array(wSurf * hSurf * 4),
            });
          }
        } else if (action === FE_SURF_ACT_UPLOAD_RECT) {
          const ux = word(2) >>> 0;
          const uy = word(3) >>> 0;
          const uw = word(4) >>> 0;
          const uh = word(5) >>> 0;
          const off = offset(0) >>> 0;
          const len = size(0) >>> 0;
          if (swFallback) {
            const surf = swSurfaces.get(handle);
            if (surf) {
              const rowBytes = uw * 4;
              const rowStride = surf.w * 4;
              for (let row = 0; row < uh; row++) {
                const srcStart = sPtr + off + row * rowBytes;
                const dstStart = (uy + row) * rowStride + ux * 4;
                surf.rgba.set(
                  cMem.subarray(srcStart, srcStart + rowBytes),
                  dstStart,
                );
              }
            }
          } else if (auxiliary()) {
            surfaceUploads.push({
              handle,
              x: ux,
              y: uy,
              w: uw,
              h: uh,
              rgba: cMem.slice(sPtr + off, sPtr + off + len),
            });
          }
        } else if (action === FE_SURF_ACT_DESTROY) {
          if (swFallback) {
            swSurfaces.delete(handle);
          } else {
            surfaceDestroys.push(handle);
          }
        }
      } else if (op === FE_CMD_MESH_UPLOAD) {
        const meshId = word(0) >>> 0;
        const nv = word(1) >>> 0;
        const ni = word(2) >>> 0;
        const vOff = offset(0) >>> 0;
        const vLen = size(0) >>> 0;
        const range = word(3) >>> 0;
        const iLen = range ? 0 : ni * 4;
        req(
          meshId >= 1 &&
            (nv >= 1 || (!ni && !range)) &&
            nv * 36 + ni * 4 <= 0xffffffff &&
            (range
              ? range <= nv &&
                vLen > 0 &&
                vLen % 36 === 0 &&
                vLen <= (nv - range + 1) * 36
              : vLen === nv * 36) &&
            sPtr + vOff + vLen + iLen <= cMem.byteLength,
          "3D mesh upload bounds rejected",
        );
        const vertices = cMem.slice(sPtr + vOff, sPtr + vOff + vLen);
        const indices = cMem.slice(
          sPtr + vOff + vLen,
          sPtr + vOff + vLen + iLen,
        );
        const vDv = new DataView(
          vertices.buffer,
          vertices.byteOffset,
          vertices.byteLength,
        );
        for (let vi = 0; vi < vLen / 36; vi++) {
          const base = vi * 36;
          for (let fOff = 0; fOff < 32; fOff += 4) {
            req(
              Number.isFinite(vDv.getFloat32(base + fOff, true)),
              "3D mesh vertex non-finite float",
            );
          }
        }
        const iDv = new DataView(
          indices.buffer,
          indices.byteOffset,
          indices.byteLength,
        );
        for (let ii = 0; ii < iLen / 4; ii++) {
          req(iDv.getUint32(ii * 4, true) < nv, "3D mesh index out of bounds");
        }
        meshUploads.push({
          id: meshId,
          firstVertex: range ? range - 1 : null,
          vertexCount: nv,
          indexCount: ni,
          vertices,
          indices,
        });
      } else if (op === FE_CMD_DRAW_INSTANCES) {
        const meshId = word(0) >>> 0;
        const texId = word(1) >>> 0;
        const flags = word(2) >>> 0;
        const off = offset(0) >>> 0;
        const len = size(0) >>> 0;
        const layerMask = len ? word(3) >>> 0 : 1;
        const count = len ? word(4) >>> 0 : 0;
        const indices =
          !len && meshId
            ? {
                offset: word(3) >>> 0,
                size: word(4) >>> 0,
                width: word(5) >>> 0,
              }
            : null;
        req(
          (count
            ? meshId >= 1
            : meshRun?.geometry && (meshRun.repeat ?? 0) > 0) &&
            len <= provTx && // The shared validator already charged the frame instance grant.
            len === count * 48 &&
            sPtr + off + len <= cMem.byteLength,
          "3D draw instances bounds rejected",
        );
        const instances = cMem.slice(sPtr + off, sPtr + off + len);
        const dDv = new DataView(
          instances.buffer,
          instances.byteOffset,
          instances.byteLength,
        );
        for (let ii = 0; ii < count; ii++) {
          const base = ii * 48;
          req(
            dDv.getUint32(base + 44, true) === 0,
            "3D instance pad0 must be zero",
          );
          for (let fOff = 0; fOff < 40; fOff += 4) {
            req(
              Number.isFinite(dDv.getFloat32(base + fOff, true)),
              "3D instance non-finite float",
            );
          }
          const qx = dDv.getFloat32(base + 12, true);
          const qy = dDv.getFloat32(base + 16, true);
          const qz = dDv.getFloat32(base + 20, true);
          const qw = dDv.getFloat32(base + 24, true);
          const qLenSq = qx * qx + qy * qy + qz * qz + qw * qw;
          req(
            Number.isFinite(qLenSq) && qLenSq > 0,
            "3D instance quaternion must be non-zero",
          );
        }
        const draws = targetBatches ? meshTarget! : meshDraws;
        if (targetBatches) --targetBatches;
        draws.push({
          view: drawView,
          run: meshRun,
          sceneLighting,
          indices,
          meshId,
          texId,
          flags,
          layerMask,
          count: meshRun?.repeat || count,
          instances,
        });
        meshRun = drawView = null;
      } else if (op === FE_CMD_GPU_SCENE) {
        sceneLighting = [0, 1, 2, 3].map((i) => word(i) >>> 0);
      } else if (op === FE_CMD_GPU_VIEW) {
        drawView = {
          viewport: rect(word(0), word(1)),
          scissor: rect(word(2), word(3)),
          lo: scalar(0),
          hi: scalar(1),
        };
        const bytes = size(0);
        if (bytes >= 48) {
          const at = sPtr + (offset(0) >>> 0);
          const data = new DataView(cMem.buffer, cMem.byteOffset + at, 48);
          const pipeline = new Uint8Array(22 + bytes - 48);
          pipeline.set(cMem.subarray(at, at + 20));
          pipeline[20] = cMem[at + 22];
          pipeline[21] = cMem[at + 23];
          pipeline.set(cMem.subarray(at + 48, at + bytes), 22);
          drawView.state = {
            pipeline,
            reference: data.getUint8(20),
            clearStencil: data.getUint8(21),
            clearDepth: data.getFloat32(24, true),
            constant: [28, 32, 36, 40].map((i) => data.getFloat32(i, true)),
            clear: data.getUint32(44, true),
          };
        }
      } else if (op === FE_CMD_GPU_QUERY) {
        const [tag, buffer, byteOffset, passes, draws] = [0, 2, 3, 4, 5].map(
          (i) => word(i) >>> 0,
        );
        if (tag) {
          ready = null;
          pending = { ticket: ++serial, tag, size: 16 + 8 * (passes + draws) };
        }
        gpuQuery = {
          tag,
          buffer,
          offset: byteOffset,
          passes,
          draws,
          ticket: tag ? serial : 0,
        };
      } else if (op === FE_CMD_GPU_IMAGE) {
        const words = [0, 1, 2, 3, 4, 5].map((i) => word(i) >>> 0);
        clip.push({ op, words, bytes: new Uint8Array() });
      } else if (op === FE_CMD_GPU_COPY) {
        const words = [0, 1, 2, 3, 4, 5].map((i) => word(i) >>> 0);
        const suffix = size(0);
        if (suffix) {
          const at = sPtr + (offset(0) >>> 0);
          const v = new DataView(cMem.buffer, cMem.byteOffset + at, suffix);
          words.push(v.getUint8(0), v.getUint8(1));
          if (suffix === 16)
            words.push(
              v.getUint16(4, true),
              v.getUint16(6, true),
              v.getUint32(8, true),
              v.getUint16(12, true),
              v.getUint16(14, true),
            );
        }
        const block = auxiliary() >>> 0;
        const row = (words[4] / (block & 255)) * (block >>> 16);
        const blockRows = words[5] / ((block >>> 8) & 255);
        if (!words[1]) {
          ready = null;
          pending = {
            ticket: ++serial,
            tag: words[3],
            size: row * blockRows * (words[10] ?? 1),
          };
        }
        clip.push({
          op,
          words,
          row,
          blockRows,
          ticket: words[1] ? 0 : serial,
          bytes: new Uint8Array(),
        });
      } else if (op === FE_CMD_GPU_BUFFER) {
        const words = [0, 1, 2, 3].map((i) => word(i) >>> 0);
        const start = sPtr + (offset(0) >>> 0);
        req(
          start + words[3] <= cMem.byteLength,
          "GPU buffer upload out of bounds",
        );
        clip.push({ op, words, bytes: cMem.slice(start, start + words[3]) });
      } else if (op === FE_CMD_GPU_RUN) {
        const words = [0, 1, 2, 3, 4, 5].map((i) => word(i) >>> 0);
        const run: Run = {
          indirect: size(2) === 4,
          program: words[0] & 4095,
          samplers: [0, 1].map(
            (i) =>
              ((words[0] >>> (16 + 8 * i)) & 255) |
              ((words[0] >>> (4 + 2 * i)) & 768),
          ),
          inputs: words.slice(4),
          args: [0, 1, 2, 3].map((i) => scalar(i)),
        };
        if (size(1) === 12) {
          const at = sPtr + (offset(1) >>> 0);
          const range = new DataView(cMem.buffer, cMem.byteOffset + at, 12);
          run.range = [0, 4, 8].map((off) => range.getUint32(off, true));
        }
        if (size(2) === 8) {
          run.groups = [words[2] & 65535, words[2] >>> 16, words[3] & 65535];
          run.indirect = !!(words[3] >>> 31);
          words[2] = words[3] = 0;
        } else if (size(2) === 16) {
          const at = sPtr + (offset(2) >>> 0);
          const span = new DataView(cMem.buffer, cMem.byteOffset + at, 16);
          run.geometry = [0, 4, 8, 12].map((off) => span.getUint32(off, true));
          run.primitive = words[3];
          run.indirect = !!(words[3] & 128);
        }
        if (!words[1]) meshRun = { ...run, repeat: words[2] };
        else clip.push({ op, words, run, bytes: new Uint8Array() });
      } else if (op === FE_CMD_GPU_WORK) {
        let start = sPtr + (offset(0) >>> 0);
        let n = size(0) >>> 0;
        if (word(5)) {
          gpuPass = cMem.slice(start, start + 80);
          start += 80;
          n -= 80;
        }
        req(
          (n === 48 || n === 52 || n === 80 || n === 84) &&
            start + n <= cMem.byteLength,
          "GPU work root",
        );
        gpuInput = word(4) >>> 0;
        gpuWork = cMem.slice(start, start + n - (gpuInput ? 4 : 0));
      } else if (op === FE_CMD_SET_UI_PROP) {
        if (word(0) === FE_UI_CLOSE && word(1) === 1 && scalar(0) === 1)
          closeRequested = true;
        if (
          word(0) === FE_UI_DISPLAY_FOCUS &&
          word(1) === 1 &&
          Number.isFinite(scalar(0))
        )
          displayFocus = Math.max(0, Math.min(1, scalar(0)));
        if (word(0) === FE_UI_RELATIVE_POINTER && word(1) === 1)
          relativePointer = scalar(0) === 1;
      } else if (op === FE_CMD_SET_CAMERA) {
        const cam = {
          pos: [scalar(0), scalar(1), scalar(2)],
          yaw: scalar(3),
          pitch: scalar(4),
          roll: scalar(5),
          fovDeg: scalar(6),
          nearZ: scalar(7),
          farZ: scalar(8),
        };
        req(
          Number.isFinite(cam.pos[0]) &&
            Number.isFinite(cam.pos[1]) &&
            Number.isFinite(cam.pos[2]) &&
            Number.isFinite(cam.yaw) &&
            Number.isFinite(cam.pitch) &&
            Number.isFinite(cam.roll) &&
            Number.isFinite(cam.fovDeg) &&
            Number.isFinite(cam.nearZ) &&
            Number.isFinite(cam.farZ) &&
            cam.fovDeg > 0 &&
            cam.fovDeg < 180 &&
            cam.nearZ > 0 &&
            cam.farZ > cam.nearZ,
          "3D camera bounds rejected",
        );
        camera = cam;
      } else if (op === FE_CMD_WORLD_EVENT) {
        req(
          (provAuthority & FE_CAP_EVENT) !== 0,
          "WORLD_EVENT without FE_CAP_EVENT",
        );
        const eventId = word(0) >>> 0;
        const target = word(1) >>> 0;
        const off = offset(0) >>> 0;
        const len = size(0) >>> 0;
        req(sPtr + off + len <= cMem.byteLength, "WORLD_EVENT payload bounds");
        worldEvents.push({
          eventId,
          target,
          data: cMem.slice(sPtr + off, sPtr + off + len),
        });
      } else if (op === FE_CMD_GPU_TARGET) {
        req(!swFallback, "GPU target requires a GPU presenter");
        const words = [0, 1, 2, 3, 4, 5].map((i) => word(i) >>> 0);
        const tail = size(0);
        if (tail) {
          const at = sPtr + (offset(0) >>> 0);
          const data = new DataView(cMem.buffer, cMem.byteOffset + at, tail);
          if (tail === 4) words.push(data.getUint32(0, true));
          else words.push(0, data.getUint32(0, true), data.getUint32(4, true));
        }
        targetBatches = words[5] && words[4] !== 0x80000000 ? words[4] : 0;
        meshTarget = targetBatches ? [] : null;
        clip.push({
          op,
          words,
          meshes: meshTarget,
          clear: [0, 1, 2, 3].map((i) => scalar(i)),
          bytes: new Uint8Array(),
        });
      } else if (
        (op === FE_CMD_DRAW_DYNAMIC_TRIS && word(1) & 0x80000000) ||
        (op === FE_CMD_TEX_UPLOAD_RGBA8 && word(3))
      ) {
        req(!swFallback, "clip triangles require a GPU presenter");
        const off = sPtr + (offset(0) >>> 0);
        const len = size(0) >>> 0;
        clip.push({
          op,
          view: drawView,
          words: [0, 1, 2, 3].map((i) => word(i) >>> 0),
          bytes: cMem.slice(off, off + len),
        });
        drawView = null;
      } else if (op === FE_CMD_TEX_UPLOAD_RGBA8) {
        const off = offset(0);
        const len = size(0);
        // Full uploads are committed before clip commands. Fold a preceding
        // release into the upload so it cannot delete the replacement image.
        const id = word(0);
        const release = clip.findLastIndex(
          (c) =>
            c.op === FE_CMD_TEX_UPLOAD_RGBA8 &&
            c.words[0] === id &&
            c.words[3] === 0xffffffff,
        );
        if (release >= 0) clip.splice(release, 1);
        rgbaUploads.push({
          replace: release >= 0,
          mipmaps: !!word(4),
          id,
          w: word(1),
          h: word(2),
          rgba: cMem.slice(sPtr + off, sPtr + off + len),
        });
      } else if (op === FE_CMD_TEX_UPLOAD_INDEXED) {
        const idxOff = offset(0);
        const idxLen = size(0);
        const palOff = offset(1);
        const palLen = size(1);
        indexedUploads.push({
          id: word(0),
          w: word(1),
          h: word(2),
          palette:
            palLen > 0
              ? cMem.slice(sPtr + palOff, sPtr + palOff + palLen)
              : null,
          indices: cMem.slice(sPtr + idxOff, sPtr + idxOff + idxLen),
        });
      } else if (op === FE_CMD_AUDIO_PCM_PUSH) {
        const off = offset(0);
        const len = size(0);
        const copy = cMem.slice(sPtr + off, sPtr + off + len);
        audioChunks.push({
          rate: word(0),
          channels: word(1),
          frames: word(2),
          samples: new Float32Array(copy.buffer, copy.byteOffset, len / 4),
        });
      } else if (op === FE_CMD_HOST_INTENT) {
        const kind = word(0);
        const off0 = offset(0);
        const len0 = size(0);
        if (kind === FE_INTENT_CLIPBOARD_SET) {
          intents.push({
            kind,
            text: textDec.decode(
              cMem.subarray(sPtr + off0, sPtr + off0 + len0),
            ),
          });
        } else if (kind === FE_INTENT_ROUTE_SET) {
          const off1 = offset(1);
          const len1 = size(1);
          intents.push({
            kind,
            path: textDec.decode(
              cMem.subarray(sPtr + off0, sPtr + off0 + len0),
            ),
            title: textDec.decode(
              cMem.subarray(sPtr + off1, sPtr + off1 + len1),
            ),
          });
        } else if (kind === FE_INTENT_OPEN_BOARD_PRESET) {
          intents.push({
            kind,
            preset: textDec.decode(
              cMem.subarray(sPtr + off0, sPtr + off0 + len0),
            ),
          });
        } else if (kind === FE_INTENT_PRINT_FGS1) {
          const svgLen = check.vec_to_svg(sPtr + off0, len0, 0);
          if (svgLen > 0) {
            const oPtr = check.out_ptr();
            intents.push({
              kind,
              svg: cMem.slice(oPtr, oPtr + svgLen),
            });
          }
        }
      }
    }

    let slug = null;
    let swFrame = null;
    if (swFallback) {
      if (drawOpDirty && drawOps.length > 0) {
        const rw = Math.max(1, Math.min(1280, dispW | 0));
        const rh = Math.max(1, Math.min(800, dispH | 0));
        let clearRgba8 = 0xff000000 >>> 0;
        if (
          drawOps[0].kind === DRAW_OP_SLUG &&
          scene.batches[drawOps[0].index]?.clearToPaper
        ) {
          clearRgba8 = scene.batches[drawOps[0].index].paperRgba8;
        }
        const nBytes = check.pool_clear_out_rgba(rw, rh, clearRgba8);
        if (nBytes > 0) {
          const oPtr = check.out_ptr();
          const outView = cMem.subarray(oPtr, oPtr + nBytes);
          for (let i = 0; i < drawOps.length; i++) {
            const dop = drawOps[i];
            if (dop.kind === DRAW_OP_SLUG) {
              check.pool_rasterize_batch(dop.index, rw, rh, 1.0);
            } else if (dop.kind === DRAW_OP_SURFACE) {
              const comp = composites[dop.index];
              if (comp) {
                compositeSwSurface(
                  swSurfaces.get(comp.handle),
                  comp,
                  outView,
                  rw,
                  rh,
                );
              }
            }
          }
          swFrame = { w: rw, h: rh, rgba: cMem.slice(oPtr, oPtr + nBytes) };
        }
      }
    } else {
      slug = extractSlugGpu(dpr, scene);
    }

    for (const ctl of sbCtls) {
      if (ctl.op !== STITCH_CTL_SET_THEME) continue;
      const tb = resolveThemePreset(ctl.arg0);
      if (tb) {
        activeThemeBytes = tb;
        vfsMap.set("theme/active.fgs1", tb);
        ctl.themeBytes = tb;
      }
    }

    const idle =
      !slug &&
      !swFrame &&
      !drawOpDirty &&
      meta.creates.length === 0 &&
      surfaceUploads.length === 0 &&
      surfaceDestroys.length === 0 &&
      rgbaUploads.length === 0 &&
      indexedUploads.length === 0 &&
      meshUploads.length === 0 &&
      meshDraws.length === 0 &&
      !closeRequested &&
      relativePointer === null &&
      clip.length === 0 &&
      !camera &&
      worldEvents.length === 0 &&
      audioChunks.length === 0 &&
      intents.length === 0 &&
      sbRoutes.length === 0 &&
      sbViewports.length === 0 &&
      sbCtls.length === 0;

    const frame = {
      idle,
      closeRequested,
      relativePointer,
      displayFocus,
      slug,
      swFrame,
      drawOps: drawOpDirty ? drawOps : null,
      composites: drawOpDirty ? composites : [],
      surfaceCreates: meta.creates,
      surfaceUploads,
      surfaceDestroys,
      explicitImages: !!(provCoproc & 1024),
      rgbaUploads,
      indexedUploads,
      meshUploads,
      meshDraws,
      clip,
      gpuWork,
      gpuPass,
      gpuInput,
      gpuQuery,
      camera,
      worldEvents,
      audioChunks,
      intents,
      sbRoutes,
      sbViewports,
      sbCtls,
    };
    return captureTx ? { ...frame, tx: meta.tx } : frame;
  }

  function tick(input: Tick = {}) {
    const prep = tickPrepare(input);
    if (prep.idle) {
      return captureTx ? { idle: true, tx: new Uint8Array() } : { idle: true };
    }
    return tickCommit({
      softwareFallback: Boolean(input.softwareFallback),
      dpr: input.dpr || 1,
    });
  }

  function checkpoint() {
    req(!hasPrepared, "checkpoint requires a tick boundary");
    if (typeof w.fe_wasm_checkpoint !== "function") return null;
    const len = w.fe_wasm_checkpoint();
    if (len < 1 || len > cmdCap) return null;
    const gMem = refreshGuestMem()!;
    return gMem.slice(cmdPtr, cmdPtr + len);
  }

  function setImportSurface(
    port: number,
    handle: number,
    epoch: number,
    wSurf: number,
    hSurf: number,
    present: boolean,
    rgba: Bytes | null = null,
  ) {
    if (stageBParent && typeof check.set_import_surface === "function") {
      if (!present) swSurfaces.delete(handle);
      if (present && rgba) {
        req(
          rgba.byteLength === wSurf * hSurf * 4,
          "invalid imported image extent",
        );
        swSurfaces.set(handle, { w: wSurf, h: hSurf, rgba });
      }
      check.set_import_surface(
        port >>> 0,
        handle >>> 0,
        epoch >>> 0,
        wSurf >>> 0,
        hSurf >>> 0,
        present ? 1 : 0,
      );
    }
  }

  function clearImportPrev(port: number) {
    if (stageBParent && typeof check.clear_import_prev === "function") {
      check.clear_import_prev(port >>> 0);
    }
  }

  return {
    editorOutput: () => (resources ? output(resources, editorPin) : undefined),
    meshSources: () =>
      gpuPrograms.map(({ label }) => {
        const path = label.slice(label.indexOf("/") + 1);
        return path.endsWith(".mesh.bento")
          ? romMap.get("src/" + path)
          : undefined;
      }),
    dsp: romMap.get("dsp.wasm")?.slice(),
    dspData: romMap.get("dsp.data")?.slice(),
    tick,
    get sequence() {
      return rxSeq;
    },
    get nextTick() {
      return tickId;
    },
    completeDownload,
    pickInput(u: number, v: number, kind = 0) {
      if (kind === 1) return (w.fe_cart_parameter?.(u, v) ?? 0) >>> 0;
      if (kind !== 0 || u > 65535 || v > 65535) return 0;
      return (w.fe_cart_pick?.(u, v) ?? 0) >>> 0;
    },
    tickPrepare,
    encodeInput,
    prepareReply,
    cmdCap,
    stagePatch,
    tickCommit,
    tickDiscard,
    checkpoint,
    replaceMount,
    setImportSurface,
    clearImportPrev,
    info,
    steps: stepsTaken,
    reads: readsTaken,
    dtUnits: provDtUnits,
    maxFileBytes: provMaxFileBytes,
    basePath: parsed.basePath,
    provFeatures,
    provCoproc,
    gpuPrograms,
    useRxRing,
  };
}
