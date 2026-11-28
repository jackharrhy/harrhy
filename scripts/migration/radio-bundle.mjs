import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

export const ROOM_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
export const TRACK_ID_PATTERN = /^[a-zA-Z0-9-]{1,64}$/;
export const MAX_UPLOAD_SIZE_BYTES = 1024 * 1024 * 1024;

const ROOM_REQUIRED_TABLES = ["room", "tracks", "playback"];
const TRANSIENT_TABLES = ["pending_play", "pending_ready"];

async function hashAndStatFile(filePath) {
  const details = await stat(filePath).catch(() => null);
  if (!details || !details.isFile()) {
    return null;
  }
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk);
  }
  return { sha256: hash.digest("hex"), size: details.size };
}

function getExistingTables(db) {
  const rows = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
    )
    .all();
  return new Set(rows.map((row) => String(row.name)));
}

function assertIntegrity(db, label) {
  const rows = db.prepare("PRAGMA integrity_check").all();
  if (rows.length !== 1 || rows[0].integrity_check !== "ok") {
    throw new Error(`${label} failed integrity_check: ${JSON.stringify(rows)}`);
  }
}

async function resolveRoomDbPath(roomsDir, slug) {
  const candidates = [
    join(roomsDir, `${slug}.sqlite`),
    join(roomsDir, `${slug}.db`),
    join(roomsDir, slug, "db.sqlite"),
  ];
  for (const candidate of candidates) {
    const details = await stat(candidate).catch(() => null);
    if (details?.isFile()) {
      return { path: candidate, candidates };
    }
  }
  return { path: null, candidates };
}

export function planRadioTracksMigration(manifest, options = {}) {
  const {
    sourceBucket = "tea-radio-tracks",
    targetBucket = "tea-radio-tracks",
  } = options;

  if (!manifest || !Array.isArray(manifest.rooms)) {
    throw new Error("Radio manifest must include a rooms array");
  }

  const objects = [];
  let totalBytes = 0;

  for (const entry of manifest.rooms) {
    const slug = entry?.room?.slug;
    if (typeof slug !== "string" || !ROOM_SLUG_PATTERN.test(slug)) {
      throw new Error(`Invalid room slug in manifest: ${String(slug)}`);
    }
    if (!Array.isArray(entry.tracks)) {
      throw new Error(`Room '${slug}' is missing tracks array`);
    }
    for (const track of entry.tracks) {
      if (!TRACK_ID_PATTERN.test(String(track.id))) {
        throw new Error(
          `Invalid track id '${String(track.id)}' in room '${slug}'`,
        );
      }
      if (track.upload_status !== null && track.upload_status !== undefined) {
        throw new Error(
          `Cannot plan R2 copy for incomplete track '${track.id}' in room '${slug}' (status=${String(track.upload_status)})`,
        );
      }
      if (
        !Number.isSafeInteger(track.size_bytes) ||
        track.size_bytes < 0 ||
        track.size_bytes > MAX_UPLOAD_SIZE_BYTES
      ) {
        throw new Error(
          `Invalid track size_bytes ${String(track.size_bytes)} for track '${track.id}'`,
        );
      }
      const key = `rooms/${slug}/tracks/${track.id}`;
      totalBytes += track.size_bytes;
      objects.push({
        slug,
        trackId: track.id,
        key,
        sourceBucket,
        targetBucket,
        sizeBytes: track.size_bytes,
        sha256: track.sha256 ?? null,
        mediaType: track.media_type ?? null,
        targetMediaPath: `/radio/media/${encodeURIComponent(slug)}/${encodeURIComponent(track.id)}`,
      });
    }
  }

  objects.sort((a, b) => a.key.localeCompare(b.key));

  return {
    schemaVersion: 1,
    targetBinding: "TRACKS",
    sourceBucket,
    targetBucket,
    bucketReconciliationRequired: sourceBucket !== targetBucket,
    objectCount: objects.length,
    totalBytes,
    objects,
  };
}

export async function exportRadioBundle(options) {
  const {
    directoryDbPath,
    roomsDir,
    tracksDir,
    sourceBucket = "tea-radio-tracks",
    targetBucket = "tea-radio-tracks",
    allowIncomplete = false,
    allowUnopenedRooms = false,
    outDir,
  } = options;

  if (!directoryDbPath) throw new Error("directoryDbPath is required");
  if (!roomsDir) throw new Error("roomsDir is required");
  if (!tracksDir) throw new Error("tracksDir is required");

  const dirDbStat = await stat(directoryDbPath).catch(() => null);
  if (!dirDbStat || !dirDbStat.isFile()) {
    throw new Error(
      `RoomDirectoryCell SQLite file does not exist: ${directoryDbPath}`,
    );
  }
  const roomsDirStat = await stat(roomsDir).catch(() => null);
  if (!roomsDirStat || !roomsDirStat.isDirectory()) {
    throw new Error(`roomsDir does not exist: ${roomsDir}`);
  }
  const tracksDirStat = await stat(tracksDir).catch(() => null);
  if (!tracksDirStat || !tracksDirStat.isDirectory()) {
    throw new Error(`tracksDir does not exist: ${tracksDir}`);
  }

  let directoryRooms;
  const dirDb = new DatabaseSync(directoryDbPath, { readOnly: true });
  try {
    assertIntegrity(dirDb, "RoomDirectoryCell");
    const tables = getExistingTables(dirDb);
    if (!tables.has("rooms")) {
      throw new Error("RoomDirectoryCell is missing 'rooms' table");
    }
    directoryRooms = dirDb
      .prepare(
        "SELECT slug, name, created_at FROM rooms ORDER BY created_at ASC, slug ASC",
      )
      .all();
  } finally {
    dirDb.close();
  }

  for (const room of directoryRooms) {
    if (typeof room.slug !== "string" || !ROOM_SLUG_PATTERN.test(room.slug)) {
      throw new Error(
        `Invalid room slug '${String(room.slug)}' in RoomDirectoryCell`,
      );
    }
  }

  const exportedRooms = [];
  const warnings = [];
  const droppedTransient = {};

  for (const directoryEntry of directoryRooms) {
    const slug = String(directoryEntry.slug);
    const resolvedRoomDb = await resolveRoomDbPath(roomsDir, slug);
    if (!resolvedRoomDb.path) {
      if (!allowUnopenedRooms) {
        throw new Error(
          `Missing RadioRoomCell SQLite file for room '${slug}' in ${roomsDir} (checked ${resolvedRoomDb.candidates.join(", ")})`,
        );
      }
      warnings.push({
        slug,
        message:
          "Skipped unopened RoomDirectoryCell entry without RadioRoomCell SQLite file",
      });
      continue;
    }
    const roomDbPath = resolvedRoomDb.path;
    const roomDb = new DatabaseSync(roomDbPath, { readOnly: true });

    let roomRow;
    let rawTracks;
    let playbackRow;
    const roomDropped = {};

    try {
      assertIntegrity(roomDb, `RadioRoomCell(${slug})`);
      const tables = getExistingTables(roomDb);
      for (const required of ROOM_REQUIRED_TABLES) {
        if (!tables.has(required)) {
          throw new Error(
            `RadioRoomCell(${slug}) is missing required table '${required}'`,
          );
        }
      }

      const roomRows = roomDb.prepare("SELECT singleton, slug FROM room").all();
      if (roomRows.length !== 1 || roomRows[0].singleton !== 1) {
        throw new Error(
          `RadioRoomCell(${slug}) room table must have 1 singleton row`,
        );
      }
      roomRow = roomRows[0];
      if (roomRow.slug !== slug) {
        throw new Error(
          `RadioRoomCell(${slug}) slug mismatch: directory='${slug}', room='${String(roomRow.slug)}'`,
        );
      }

      rawTracks = roomDb
        .prepare(
          "SELECT id, title, media_type, added_at, position, upload_status, bytes_received, size_bytes FROM tracks ORDER BY position ASC",
        )
        .all();

      const playbackRows = roomDb
        .prepare(
          "SELECT singleton, type, track_id, track_time_seconds, server_time_to_execute, volume FROM playback",
        )
        .all();
      if (playbackRows.length !== 1 || playbackRows[0].singleton !== 1) {
        throw new Error(
          `RadioRoomCell(${slug}) playback table must have 1 singleton row`,
        );
      }
      playbackRow = playbackRows[0];

      for (const transient of TRANSIENT_TABLES) {
        if (tables.has(transient)) {
          const countRow = roomDb
            .prepare(`SELECT COUNT(*) AS count FROM ${transient}`)
            .get();
          roomDropped[transient] = Number(countRow.count);
        } else {
          roomDropped[transient] = 0;
        }
      }
    } finally {
      roomDb.close();
    }

    droppedTransient[slug] = roomDropped;

    const verifiedTracks = [];
    for (const track of rawTracks) {
      const trackId = String(track.id);
      if (typeof track.id !== "string" || !TRACK_ID_PATTERN.test(trackId)) {
        throw new Error(`Invalid track id '${trackId}' in room '${slug}'`);
      }
      if (
        typeof track.size_bytes !== "number" ||
        !Number.isSafeInteger(track.size_bytes) ||
        track.size_bytes < 0 ||
        track.size_bytes > MAX_UPLOAD_SIZE_BYTES
      ) {
        throw new Error(
          `Track '${trackId}' in room '${slug}' has invalid size_bytes (${String(track.size_bytes)})`,
        );
      }
      const sizeBytes = track.size_bytes;

      if (track.upload_status !== null) {
        if (!allowIncomplete) {
          throw new Error(
            `Incomplete track upload '${trackId}' in room '${slug}' (upload_status='${String(track.upload_status)}')`,
          );
        }
        warnings.push({
          slug,
          trackId,
          uploadStatus: track.upload_status,
          message: "Excluded incomplete track upload from migration bundle",
        });
        continue;
      }

      const objectPath = join(tracksDir, "rooms", slug, "tracks", trackId);
      const actual = await hashAndStatFile(objectPath);
      if (!actual) {
        throw new Error(
          `Missing track file for room '${slug}', track '${trackId}' at ${objectPath}`,
        );
      }
      if (actual.size !== sizeBytes) {
        throw new Error(
          `Track byte size mismatch for ${slug}/${trackId}: DB size_bytes=${String(sizeBytes)}, file size=${String(actual.size)}`,
        );
      }
      if (actual.size > MAX_UPLOAD_SIZE_BYTES) {
        throw new Error(
          `Track file exceeds 1 GiB limit for ${slug}/${trackId}: ${String(actual.size)}`,
        );
      }

      verifiedTracks.push({
        ...track,
        position: verifiedTracks.length,
        sha256: actual.sha256,
        objectKey: `rooms/${slug}/tracks/${trackId}`,
      });
    }

    const validTrackIds = new Set(
      verifiedTracks.map((track) => String(track.id)),
    );
    if (
      playbackRow.track_id !== null &&
      !validTrackIds.has(String(playbackRow.track_id))
    ) {
      throw new Error(
        `Dangling playback.track_id '${String(playbackRow.track_id)}' in room '${slug}'`,
      );
    }

    exportedRooms.push({
      room: { singleton: 1, slug },
      tracks: verifiedTracks,
      playback: playbackRow,
    });
  }

  const manifest = {
    schemaVersion: 1,
    targetDos: {
      directory: {
        binding: "ROOM_DIRECTORY",
        className: "RoomDirectoryCell",
        name: "global",
      },
      rooms: {
        binding: "RADIO_ROOMS",
        className: "RadioRoomCell",
      },
    },
    directory: {
      rooms: directoryRooms,
    },
    rooms: exportedRooms,
    droppedTransient,
    warnings,
  };

  const tracksPlan = planRadioTracksMigration(manifest, {
    sourceBucket,
    targetBucket,
  });

  if (outDir) {
    await mkdir(outDir, { recursive: true });
    await writeFile(
      join(outDir, "radio-export.json"),
      `${JSON.stringify(manifest, null, 2)}\n`,
      "utf8",
    );
    await writeFile(
      join(outDir, "tracks-copy-plan.json"),
      `${JSON.stringify(tracksPlan, null, 2)}\n`,
      "utf8",
    );
  }

  return {
    manifest,
    tracksPlan,
    summary: {
      roomsCount: exportedRooms.length,
      tracksCount: tracksPlan.objectCount,
      totalBytes: tracksPlan.totalBytes,
      sourceBucket,
      targetBucket,
      bucketReconciliationRequired: tracksPlan.bucketReconciliationRequired,
      warningsCount: warnings.length,
    },
  };
}

function readFlagValue(argv, index, flag) {
  const value = argv[index + 1];
  if (value === undefined || value === "" || value.startsWith("--")) {
    throw new Error(`Flag ${flag} requires a value`);
  }
  return value;
}

export function parseCliArgs(argv) {
  const parsed = { allowIncomplete: false, allowUnopenedRooms: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--directory-db") {
      parsed.directoryDbPath = readFlagValue(argv, index, arg);
      index += 1;
    } else if (arg === "--rooms-dir") {
      parsed.roomsDir = readFlagValue(argv, index, arg);
      index += 1;
    } else if (arg === "--tracks-dir") {
      parsed.tracksDir = readFlagValue(argv, index, arg);
      index += 1;
    } else if (arg === "--source-bucket") {
      parsed.sourceBucket = readFlagValue(argv, index, arg);
      index += 1;
    } else if (arg === "--target-bucket") {
      parsed.targetBucket = readFlagValue(argv, index, arg);
      index += 1;
    } else if (arg === "--allow-incomplete") {
      parsed.allowIncomplete = true;
    } else if (arg === "--allow-unopened-rooms") {
      parsed.allowUnopenedRooms = true;
    } else if (arg === "--out") {
      parsed.outDir = readFlagValue(argv, index, arg);
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return parsed;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const args = parseCliArgs(process.argv.slice(2));
  if (!args.directoryDbPath || !args.roomsDir || !args.tracksDir) {
    throw new Error(
      "Usage: node scripts/migration/radio-bundle.mjs --directory-db <dir.sqlite> --rooms-dir <rooms-dir> --tracks-dir <tracks-dir> [--source-bucket <name>] [--target-bucket <name>] [--allow-incomplete] [--allow-unopened-rooms] [--out <out-dir>]",
    );
  }
  const result = await exportRadioBundle(args);
  console.log(JSON.stringify(result.summary, null, 2));
}
