import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  exportRadioBundle,
  parseCliArgs,
  planRadioTracksMigration,
} from "../radio-bundle.mjs";

const CLI_PATH = fileURLToPath(new URL("../radio-bundle.mjs", import.meta.url));

function createDirectoryDb(dbPath, rooms) {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      CREATE TABLE rooms (
        slug TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);
    const insert = db.prepare("INSERT INTO rooms VALUES (?, ?, ?)");
    for (const room of rooms) {
      insert.run(room.slug, room.name, room.created_at);
    }
  } finally {
    db.close();
  }
}

function createRoomDb(dbPath, slug, options = {}) {
  const {
    tracks = [],
    playback = {
      type: "paused",
      track_id: null,
      track_time_seconds: 0,
      server_time_to_execute: 0,
      volume: 1,
    },
    pendingPlay = null,
    pendingReadyCount = 0,
  } = options;

  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      CREATE TABLE room (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        slug TEXT NOT NULL
      );
      CREATE TABLE tracks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        media_type TEXT,
        added_at INTEGER NOT NULL,
        position INTEGER NOT NULL,
        upload_status TEXT,
        bytes_received INTEGER NOT NULL,
        size_bytes INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX tracks_position ON tracks(position);
      CREATE TABLE playback (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        type TEXT NOT NULL,
        track_id TEXT,
        track_time_seconds REAL NOT NULL,
        server_time_to_execute INTEGER NOT NULL,
        volume REAL NOT NULL
      );
      CREATE TABLE pending_play (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        track_id TEXT NOT NULL,
        track_time_seconds REAL NOT NULL,
        deadline INTEGER NOT NULL
      );
      CREATE TABLE pending_ready (client_id TEXT PRIMARY KEY);
    `);

    db.prepare("INSERT INTO room VALUES (1, ?)").run(slug);

    const insertTrack = db.prepare(
      "INSERT INTO tracks VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    );
    for (const track of tracks) {
      insertTrack.run(
        track.id,
        track.title,
        track.media_type ?? "audio/mpeg",
        track.added_at ?? 100,
        track.position,
        track.upload_status ?? null,
        track.bytes_received ?? track.size_bytes,
        track.size_bytes,
      );
    }

    db.prepare("INSERT INTO playback VALUES (1, ?, ?, ?, ?, ?)").run(
      playback.type,
      playback.track_id,
      playback.track_time_seconds,
      playback.server_time_to_execute,
      playback.volume,
    );

    if (pendingPlay) {
      db.prepare("INSERT INTO pending_play VALUES (1, ?, ?, ?)").run(
        pendingPlay.track_id,
        pendingPlay.track_time_seconds,
        pendingPlay.deadline,
      );
    }
    const insertReady = db.prepare("INSERT INTO pending_ready VALUES (?)");
    for (let index = 0; index < pendingReadyCount; index += 1) {
      insertReady.run(`client-${index}`);
    }
  } finally {
    db.close();
  }
}

async function seedRadioFixture(baseDir, options = {}) {
  const { includeIncomplete = false, danglingPlayback = false } = options;
  const directoryDbPath = join(baseDir, "directory.sqlite");
  const roomsDir = join(baseDir, "rooms");
  const tracksDir = join(baseDir, "tracks");
  await mkdir(roomsDir, { recursive: true });
  await mkdir(join(tracksDir, "rooms", "cozy", "tracks"), { recursive: true });

  const track1Bytes = Buffer.from("mp3-audio-payload-cozy-1");
  await writeFile(
    join(tracksDir, "rooms", "cozy", "tracks", "track-1"),
    track1Bytes,
  );

  createDirectoryDb(directoryDbPath, [
    { slug: "cozy", name: "cozy", created_at: 0 },
  ]);

  const tracks = [
    {
      id: "track-1",
      title: "Cozy Jam",
      position: 0,
      upload_status: null,
      size_bytes: track1Bytes.byteLength,
    },
  ];
  if (includeIncomplete) {
    tracks.push({
      id: "track-uploading",
      title: "Partial",
      position: 1,
      upload_status: "uploading",
      bytes_received: 5,
      size_bytes: 500,
    });
  }

  createRoomDb(join(roomsDir, "cozy.sqlite"), "cozy", {
    tracks,
    playback: {
      type: "playing",
      track_id: danglingPlayback ? "missing-track" : "track-1",
      track_time_seconds: 12.5,
      server_time_to_execute: 123456,
      volume: 0.8,
    },
    pendingPlay: {
      track_id: "track-1",
      track_time_seconds: 12.5,
      deadline: 999999,
    },
    pendingReadyCount: 2,
  });

  return { directoryDbPath, roomsDir, tracksDir };
}

test("exportRadioBundle validates rooms, omits transient pending tables, and plans bucket reconciliation", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "radio-bundle-happy-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const outDir = join(dir, "out");
  const { directoryDbPath, roomsDir, tracksDir } = await seedRadioFixture(dir);

  const result = await exportRadioBundle({
    directoryDbPath,
    roomsDir,
    tracksDir,
    sourceBucket: "radio-tracks",
    targetBucket: "tea-radio-tracks",
    outDir,
  });

  assert.equal(result.summary.roomsCount, 1);
  assert.equal(result.summary.tracksCount, 1);
  assert.equal(result.summary.bucketReconciliationRequired, true);
  assert.equal(result.manifest.droppedTransient.cozy.pending_play, 1);
  assert.equal(result.manifest.droppedTransient.cozy.pending_ready, 2);
  assert.equal(result.tracksPlan.objects[0].key, "rooms/cozy/tracks/track-1");
  assert.equal(
    result.tracksPlan.objects[0].targetMediaPath,
    "/radio/media/cozy/track-1",
  );

  const writtenPlan = JSON.parse(
    await readFile(join(outDir, "tracks-copy-plan.json"), "utf8"),
  );
  assert.equal(writtenPlan.sourceBucket, "radio-tracks");
  assert.equal(writtenPlan.targetBucket, "tea-radio-tracks");
});

test("exportRadioBundle rejects incomplete tracks by default, filters when allowIncomplete=true, and rejects invalid slugs/dangling refs", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "radio-bundle-fail-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  // 1. Incomplete upload rejects unless allowIncomplete
  const incDir = join(dir, "incomplete");
  await mkdir(incDir, { recursive: true });
  const incFixture = await seedRadioFixture(incDir, {
    includeIncomplete: true,
  });
  await assert.rejects(
    exportRadioBundle(incFixture),
    /Incomplete track upload/,
  );

  const allowed = await exportRadioBundle({
    ...incFixture,
    allowIncomplete: true,
  });
  assert.equal(allowed.summary.tracksCount, 1);
  assert.equal(allowed.summary.warningsCount, 1);

  // 2. Dangling playback.track_id
  const dangleDir = join(dir, "dangling");
  await mkdir(dangleDir, { recursive: true });
  const dangleFixture = await seedRadioFixture(dangleDir, {
    danglingPlayback: true,
  });
  await assert.rejects(
    exportRadioBundle(dangleFixture),
    /Dangling playback\.track_id/,
  );

  // 3. Invalid room slug
  assert.throws(
    () =>
      planRadioTracksMigration({
        rooms: [{ room: { slug: "INVALID_SLUG" }, tracks: [] }],
      }),
    /Invalid room slug/,
  );

  // 4. Size mismatch on local track file
  const mismatchDir = join(dir, "size-mismatch");
  await mkdir(mismatchDir, { recursive: true });
  const mismatchFixture = await seedRadioFixture(mismatchDir);
  await writeFile(
    join(mismatchFixture.tracksDir, "rooms", "cozy", "tracks", "track-1"),
    "short",
  );
  await assert.rejects(
    exportRadioBundle(mismatchFixture),
    /byte size mismatch/,
  );
});

test("radio-bundle CLI runs offline end-to-end", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "radio-bundle-cli-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const { directoryDbPath, roomsDir, tracksDir } = await seedRadioFixture(dir);
  const outDir = join(dir, "cli-out");

  const run = spawnSync(
    process.execPath,
    [
      CLI_PATH,
      "--directory-db",
      directoryDbPath,
      "--rooms-dir",
      roomsDir,
      "--tracks-dir",
      tracksDir,
      "--source-bucket",
      "radio-tracks",
      "--target-bucket",
      "tea-radio-tracks",
      "--out",
      outDir,
    ],
    { encoding: "utf8" },
  );
  assert.equal(run.status, 0, run.stderr);
  const summary = JSON.parse(run.stdout);
  assert.equal(summary.bucketReconciliationRequired, true);
  assert.equal(summary.tracksCount, 1);
});

test("exportRadioBundle rejects unopened directory rooms by default and warns when allowUnopenedRooms=true", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "radio-bundle-unopened-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const { directoryDbPath, roomsDir, tracksDir } = await seedRadioFixture(dir);
  const dirDb = new DatabaseSync(directoryDbPath);
  try {
    dirDb
      .prepare("INSERT INTO rooms VALUES (?, ?, ?)")
      .run("lobby", "lobby", 10);
  } finally {
    dirDb.close();
  }

  await assert.rejects(
    exportRadioBundle({ directoryDbPath, roomsDir, tracksDir }),
    /Missing RadioRoomCell SQLite file for room 'lobby'/,
  );

  const allowed = await exportRadioBundle({
    directoryDbPath,
    roomsDir,
    tracksDir,
    allowUnopenedRooms: true,
  });
  assert.equal(allowed.summary.roomsCount, 1);
  assert.equal(allowed.summary.warningsCount, 1);
  assert.equal(allowed.manifest.rooms.length, 1);
  assert.equal(allowed.manifest.warnings[0].slug, "lobby");

  const cliRun = spawnSync(
    process.execPath,
    [
      CLI_PATH,
      "--directory-db",
      directoryDbPath,
      "--rooms-dir",
      roomsDir,
      "--tracks-dir",
      tracksDir,
      "--allow-unopened-rooms",
    ],
    { encoding: "utf8" },
  );
  assert.equal(cliRun.status, 0, cliRun.stderr);
  const cliSummary = JSON.parse(cliRun.stdout);
  assert.equal(cliSummary.roomsCount, 1);
  assert.equal(cliSummary.warningsCount, 1);
});

test("radio-bundle parseCliArgs and CLI reject missing flag values", () => {
  assert.throws(
    () =>
      parseCliArgs([
        "--directory-db",
        "dir.sqlite",
        "--rooms-dir",
        "rooms",
        "--tracks-dir",
        "tracks",
        "--out",
      ]),
    /Flag --out requires a value/,
  );
  assert.throws(
    () => parseCliArgs(["--directory-db", "--rooms-dir", "rooms"]),
    /Flag --directory-db requires a value/,
  );

  const run = spawnSync(
    process.execPath,
    [
      CLI_PATH,
      "--directory-db",
      "dir.sqlite",
      "--rooms-dir",
      "rooms",
      "--tracks-dir",
      "tracks",
      "--out",
    ],
    { encoding: "utf8" },
  );
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /Flag --out requires a value/);
});
