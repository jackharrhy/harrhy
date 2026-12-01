//! Compact binary container (`WPAK`) for World KV3 assets and raw payloads.
//!
//! Pure Rust, zero external dependencies, deterministic and WASM-safe.
//!
//! Wire layout (little-endian):
//! - `magic`: `[u8; 4]` = `b"WPAK"`
//! - `format_len`: `u16`
//! - `format`: `[u8; format_len]` (UTF-8 format tag, e.g. `"map"`, `"mat"`)
//! - `version`: `u16`
//! - `flags`: `u8` (`FLAG_RAW = 0`, `FLAG_RLE = 1`)
//! - `raw_len`: `u32`
//! - `payload_len`: `u32`
//! - `crc32`: `u32` (IEEE CRC32 of uncompressed `raw` bytes)
//! - `payload`: `[u8; payload_len]`

use crate::kv3::{self, KvDocument};
use std::fmt;

pub const WPAK_MAGIC: [u8; 4] = *b"WPAK";
pub const FLAG_RAW: u8 = 0;
pub const FLAG_RLE: u8 = 1;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WpakFrame {
    pub format: String,
    pub version: u16,
    pub flags: u8,
    pub payload: Vec<u8>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WpakError(pub String);

impl fmt::Display for WpakError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "WPAK error: {}", self.0)
    }
}

impl std::error::Error for WpakError {}

/// Returns `true` if `bytes` begins with the `WPAK` magic header.
pub fn is_wpak(bytes: &[u8]) -> bool {
    bytes.len() >= 4 && bytes[0..4] == WPAK_MAGIC
}

/// Encodes raw bytes into a `WPAK` binary container with IEEE CRC32 checksum.
/// When `compress` is `true`, uses lightweight pure-Rust byte-run RLE if it shrinks the payload,
/// otherwise stores `FLAG_RAW`.
pub fn encode_bytes(
    format: &str,
    version: u16,
    raw: &[u8],
    compress: bool,
) -> Result<Vec<u8>, WpakError> {
    let fmt_bytes = format.as_bytes();
    if fmt_bytes.len() > u16::MAX as usize {
        return Err(WpakError("format name exceeds 65535 bytes".into()));
    }
    if raw.len() > u32::MAX as usize {
        return Err(WpakError("payload exceeds 4 GiB".into()));
    }

    let (flags, encoded_payload) = if compress {
        let rle = rle_compress(raw);
        if rle.len() < raw.len() {
            (FLAG_RLE, rle)
        } else {
            (FLAG_RAW, raw.to_vec())
        }
    } else {
        (FLAG_RAW, raw.to_vec())
    };

    let checksum = crc32_ieee(raw);
    let total_len = 4 + 2 + fmt_bytes.len() + 2 + 1 + 4 + 4 + 4 + encoded_payload.len();
    let mut out = Vec::with_capacity(total_len);
    out.extend_from_slice(&WPAK_MAGIC);
    out.extend_from_slice(&(fmt_bytes.len() as u16).to_le_bytes());
    out.extend_from_slice(fmt_bytes);
    out.extend_from_slice(&version.to_le_bytes());
    out.push(flags);
    out.extend_from_slice(&(raw.len() as u32).to_le_bytes());
    out.extend_from_slice(&(encoded_payload.len() as u32).to_le_bytes());
    out.extend_from_slice(&checksum.to_le_bytes());
    out.extend_from_slice(&encoded_payload);
    Ok(out)
}

/// Decodes and checksum-verifies a `WPAK` binary container.
pub fn decode_bytes(bytes: &[u8]) -> Result<WpakFrame, WpakError> {
    if bytes.len() < 21 {
        return Err(WpakError("truncated WPAK header".into()));
    }
    if bytes[0..4] != WPAK_MAGIC {
        return Err(WpakError("invalid WPAK magic".into()));
    }

    let mut cursor = 4usize;
    let fmt_len = u16::from_le_bytes([bytes[cursor], bytes[cursor + 1]]) as usize;
    cursor += 2;
    if cursor + fmt_len + 15 > bytes.len() {
        return Err(WpakError("truncated WPAK format/header fields".into()));
    }
    let format = std::str::from_utf8(&bytes[cursor..cursor + fmt_len])
        .map_err(|_| WpakError("invalid UTF-8 format name".into()))?
        .to_string();
    cursor += fmt_len;

    let version = u16::from_le_bytes([bytes[cursor], bytes[cursor + 1]]);
    cursor += 2;
    let flags = bytes[cursor];
    cursor += 1;
    let raw_len = u32::from_le_bytes([
        bytes[cursor],
        bytes[cursor + 1],
        bytes[cursor + 2],
        bytes[cursor + 3],
    ]) as usize;
    cursor += 4;
    let payload_len = u32::from_le_bytes([
        bytes[cursor],
        bytes[cursor + 1],
        bytes[cursor + 2],
        bytes[cursor + 3],
    ]) as usize;
    cursor += 4;
    let expected_crc = u32::from_le_bytes([
        bytes[cursor],
        bytes[cursor + 1],
        bytes[cursor + 2],
        bytes[cursor + 3],
    ]);
    cursor += 4;

    if cursor + payload_len > bytes.len() {
        return Err(WpakError("truncated WPAK payload".into()));
    }
    let stored = &bytes[cursor..cursor + payload_len];
    let raw = match flags {
        FLAG_RAW => stored.to_vec(),
        FLAG_RLE => rle_decompress(stored, raw_len)?,
        other => return Err(WpakError(format!("unsupported WPAK flags 0x{other:02x}"))),
    };

    if raw.len() != raw_len {
        return Err(WpakError(format!(
            "WPAK length mismatch: expected {raw_len}, got {}",
            raw.len()
        )));
    }
    let actual_crc = crc32_ieee(&raw);
    if actual_crc != expected_crc {
        return Err(WpakError(format!(
            "WPAK CRC32 mismatch: expected 0x{expected_crc:08x}, got 0x{actual_crc:08x}"
        )));
    }

    Ok(WpakFrame {
        format,
        version,
        flags,
        payload: raw,
    })
}

/// Encodes a `KvDocument` into a `WPAK` container.
pub fn encode_kv3(doc: &KvDocument, compress: bool) -> Result<Vec<u8>, WpakError> {
    let text = kv3::pretty_print_document(doc);
    encode_bytes(&doc.format, doc.version, text.as_bytes(), compress)
}

/// Decodes a `KvDocument` from either a `WPAK` binary container or plain UTF-8 KV3 text.
pub fn decode_kv3(bytes: &[u8]) -> Result<KvDocument, WpakError> {
    if is_wpak(bytes) {
        let frame = decode_bytes(bytes)?;
        let text = std::str::from_utf8(&frame.payload)
            .map_err(|_| WpakError("WPAK KV3 payload is not valid UTF-8".into()))?;
        let mut doc = kv3::parse_document(text).map_err(|e| WpakError(e.to_string()))?;
        if doc.format.is_empty() {
            doc.format = frame.format;
        }
        doc.version = frame.version;
        Ok(doc)
    } else {
        let text = std::str::from_utf8(bytes)
            .map_err(|_| WpakError("KV3 input is not valid UTF-8".into()))?;
        kv3::parse_document(text).map_err(|e| WpakError(e.to_string()))
    }
}

/// Standard IEEE 802.3 CRC32 checksum.
pub fn crc32_ieee(data: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &byte in data {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xEDB8_8320u32 & mask);
        }
    }
    !crc
}

// PackBits-style pure-Rust RLE codec:
// - control byte `0..=127`: copy `ctrl + 1` literal bytes
// - control byte `128..=255`: repeat next byte `(ctrl - 128) + 3` times
fn rle_compress(input: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(input.len());
    let mut i = 0usize;
    while i < input.len() {
        let mut run = 1usize;
        while i + run < input.len() && input[i + run] == input[i] && run < 130 {
            run += 1;
        }
        if run >= 3 {
            out.push((128 + (run - 3)) as u8);
            out.push(input[i]);
            i += run;
        } else {
            let lit_start = i;
            let mut lit_len = 0usize;
            while i < input.len() && lit_len < 128 {
                if i + 2 < input.len() && input[i] == input[i + 1] && input[i] == input[i + 2] {
                    break;
                }
                i += 1;
                lit_len += 1;
            }
            out.push((lit_len - 1) as u8);
            out.extend_from_slice(&input[lit_start..lit_start + lit_len]);
        }
    }
    out
}

fn rle_decompress(input: &[u8], expected_len: usize) -> Result<Vec<u8>, WpakError> {
    let mut out = Vec::with_capacity(expected_len);
    let mut i = 0usize;
    while i < input.len() {
        let ctrl = input[i];
        i += 1;
        if ctrl < 128 {
            let count = (ctrl as usize) + 1;
            if i + count > input.len() {
                return Err(WpakError("truncated RLE literal run".into()));
            }
            out.extend_from_slice(&input[i..i + count]);
            i += count;
        } else {
            let count = (ctrl as usize - 128) + 3;
            if i >= input.len() {
                return Err(WpakError("truncated RLE repeat byte".into()));
            }
            let val = input[i];
            i += 1;
            out.resize(out.len() + count, val);
        }
    }
    Ok(out)
}
