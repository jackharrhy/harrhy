/**
 * Compact length-prefixed binary channel framing for Orbit WebSockets:
 * `[channelLen_hi, channelLen_lo, ...utf8(channel), ...payload]`
 *
 * Lets Yjs CRDT updates, awareness frames, or other binary streams ride over
 * the same Space WebSocket alongside JSON views, RPC, and ephemeral frames.
 */

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function encodeBinaryFrame(
  channel: string,
  payload: Uint8Array,
): Uint8Array<ArrayBuffer> {
  const channelBytes = textEncoder.encode(channel);
  const out = new Uint8Array(
    new ArrayBuffer(2 + channelBytes.length + payload.length),
  );
  out[0] = (channelBytes.length >> 8) & 0xff;
  out[1] = channelBytes.length & 0xff;
  out.set(channelBytes, 2);
  out.set(payload, 2 + channelBytes.length);
  return out;
}

export function decodeBinaryFrame(
  raw: unknown,
): { channel: string; payload: Uint8Array } | null {
  let bytes: Uint8Array;
  if (raw instanceof Uint8Array) {
    bytes = raw;
  } else if (ArrayBuffer.isView(raw)) {
    bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  } else if (
    raw &&
    typeof raw === "object" &&
    "byteLength" in raw &&
    typeof (raw as ArrayBuffer).byteLength === "number"
  ) {
    bytes = new Uint8Array(raw as ArrayBuffer);
  } else {
    return null;
  }
  if (bytes.length < 2) return null;
  const channelLen = ((bytes[0] ?? 0) << 8) | (bytes[1] ?? 0);
  if (bytes.length < 2 + channelLen) return null;
  const channel = textDecoder.decode(bytes.subarray(2, 2 + channelLen));
  const payload = bytes.subarray(2 + channelLen);
  return { channel, payload };
}
