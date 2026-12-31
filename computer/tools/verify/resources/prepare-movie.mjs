// Prepare once. All clients use the same indexed, content-addressed bytes.
// FFmpeg supplies packet boundaries and timestamps. No host decodes a
// container during playback or needs FFmpeg after preparation.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  rmSync,
  openSync,
  closeSync,
  readSync,
  writeSync,
  linkSync,
  readFileSync,
} from "node:fs";
import { resolve, join, dirname } from "node:path";
const [input, output, width = "320", height = "180"] = process.argv.slice(2);
const w = Number(width),
  h = Number(height);
if (
  !input ||
  !output ||
  ![w, h].every(
    (n) => Number.isInteger(n) && n > 0 && n % 2 === 0 && n < 16384,
  ) ||
  w * h > 8388608
)
  throw Error(
    "Usage: node prepare-movie.mjs input output.cjmv [even-width even-height]",
  );
const dir = mkdtempSync(join(dirname(resolve(output)), ".movie-"));
const files = [];
function file(name, mode = "r") {
  const f = openSync(join(dir, name), mode);
  files.push(f);
  return f;
}
function read(fd, pos, b) {
  if (readSync(fd, b, 0, b.length, pos) !== b.length)
    throw Error("Truncated stream");
  return b;
}
const sum = (data) => createHash("sha256").update(data).digest();
const src = ["-protocol_whitelist", "file,pipe", "-i", resolve(input)];
const encode = (args) =>
  execFileSync("ffmpeg", ["-nostdin", "-v", "error", ...args], {
    cwd: dir,
    stdio: "inherit",
  });
try {
  const sound =
    execFileSync("ffprobe", [
      "-v",
      "error",
      "-select_streams",
      "a:0",
      "-show_entries",
      "stream=index",
      "-of",
      "csv=p=0",
      ...src,
    ]).length > 0;
  encode([
    ...src,
    "-map",
    "0:v:0",
    "-an",
    "-vf",
    `scale=${w}:${h}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1`,
    "-fps_mode",
    "passthrough",
    "-enc_time_base",
    "1:1000000",
    "-pix_fmt",
    "yuv420p",
    "-c:v",
    "libvpx",
    "-deadline",
    "realtime",
    "-g",
    "1",
    "-auto-alt-ref",
    "0",
    "-lag-in-frames",
    "0",
    "-b:v",
    "0",
    "-crf",
    "20",
    "-f",
    "ivf",
    "v.ivf",
  ]);
  const v = file("v.ivf"),
    ivf = read(v, 0, Buffer.alloc(32)),
    frames = ivf.readUInt32LE(24);
  if (!frames || ivf.readUInt32LE(16) !== 1000000 || ivf.readUInt32LE(20) !== 1)
    throw Error("Bad IVF time base or duration");
  const buf = Buffer.alloc(Math.max(65536, w * h * 4));
  let pos = 32,
    prev = 0,
    last = 0;
  const pictures = [];
  for (let i = 0; i < frames; i++) {
    const b = read(v, pos, buf.subarray(0, 12)),
      n = b.readUInt32LE(),
      pts = Number(b.readBigUInt64LE(4));
    if (
      n < 10 ||
      n > w * h * 4 ||
      !Number.isSafeInteger(pts) ||
      (i && pts <= last)
    )
      throw Error("Invalid picture or non-monotonic PTS");
    prev = last;
    last = pts;
    pictures.push([pos + 12, n, pts]);
    pos += 12 + n;
  }
  const duration = Math.ceil(
    (last + (frames > 1 ? last - prev : 1000000)) / 1000,
  );
  const blocks = Math.ceil(duration / 20);
  if (duration >= 0xffffffff)
    throw Error("Movie exceeds the millisecond timeline");
  // FFmpeg libopus adds 312 samples of lookahead. Pad the first packet
  // to a whole 960 samples so seeking never has to splice two PCM buffers.
  encode([
    ...(sound ? src : ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"]),
    "-map",
    "0:a:0",
    "-vn",
    "-af",
    "aresample=48000:async=1:first_pts=0,adelay=648S:all=1,apad",
    "-t",
    String((blocks + 1) * 0.02),
    "-ac",
    "2",
    "-ar",
    "48000",
    "-c:a",
    "libopus",
    "-frame_duration",
    "20",
    "-b:a",
    "96k",
    "-f",
    "tee",
    "[f=data]a.dat|[f=framecrc]a.crc",
  ]);
  const a = file("a.dat"),
    out = file("out", "wx");
  const packets = readFileSync(join(dir, "a.crc"), "utf8")
    .split("\n")
    .filter((s) => s.startsWith("0,"));
  if (packets.length < blocks + 1) throw Error("Short soundtrack");
  const head = Buffer.alloc(24 + 52 * (frames + blocks + 1));
  head.write("CJM2");
  [w, h, frames, blocks, duration].forEach((n, i) =>
    head.writeUInt32LE(n, 4 + i * 4),
  );
  function write(b, bytePosition) {
    if (writeSync(out, b, 0, b.length, bytePosition) !== b.length)
      throw Error("Short write");
  }
  let cursor = head.length;
  function store(i, fd, p, n, pts) {
    const b = read(fd, p, buf.subarray(0, n));
    if (i < frames && b[0] & 1) throw Error("Expected VP8 intra frame");
    const off = 24 + i * 52;
    head.writeBigUInt64LE(BigInt(pts), off);
    head.writeBigUInt64LE(BigInt(cursor), off + 8);
    head.writeUInt32LE(n, off + 16);
    sum(b).copy(head, off + 20);
    write(b, cursor);
    cursor += n;
  }
  pictures.forEach(([p, n, pts], i) => store(i, v, p, n, pts));
  let off = 0;
  for (let i = 0; i <= blocks; i++) {
    const [, , pts, len, n] = packets[i].split(",").slice(0, 5).map(Number);
    if (pts !== i * 960 - 312 || len !== 960 || !n || n > 1275)
      throw Error("Unexpected Opus timing");
    store(frames + i, a, off, n, Math.max(0, i - 1) * 20000);
    off += n;
  }
  write(head, 0);
  linkSync(join(dir, "out"), output);
  console.log({
    id: sum(head).toString("hex"),
    frames,
    duration,
    averageFps: (frames * 1000) / duration,
    sound,
    audioKbps: (8 * off) / duration,
    bytes: cursor,
  });
} finally {
  for (const f of files) closeSync(f);
  rmSync(dir, { recursive: true, force: true });
}
