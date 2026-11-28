import assert from "node:assert/strict";
import test from "node:test";
import { RadioAudioContextManager } from "../app/radio/audio-context.ts";
import { localEpochToAudioTime } from "../app/radio/audio-timeline.ts";
import { calculatePlaybackCorrection } from "../app/radio/playback-servo.ts";
import { RadioClient } from "../app/radio/radio-client.ts";
import {
  calculateClockEstimate,
  calculateWaitTimeMilliseconds,
  localTimeAtServerTime,
  ProbePairFilter,
  serverTimeAtLocalTime,
  type NtpMeasurement,
} from "../app/radio/radio-sync.ts";
import { RadioSynchronizer } from "../app/radio/radio-synchronizer.ts";
import { resolveMediaRange } from "../shared/radio/media-range.ts";
import {
  epochNow,
  NTP_CONSTANTS,
  parseClientMessage,
} from "../shared/radio/protocol.ts";
import {
  normalizeRoomName,
  normalizeRoomSlug,
  roomSlugFromName,
} from "../shared/radio/room-id.ts";
import {
  MAX_UPLOAD_SIZE_BYTES,
  normalizeTrackTitle,
  trackTitleFromFilename,
  validateUploadMetadata,
} from "../shared/radio/track-metadata.ts";

function createMeasurement(data: {
  roundTripDelay: number;
  clockOffset: number;
  localTime?: number;
}): NtpMeasurement {
  const localTime = data.localTime ?? 1000;
  return {
    t0: localTime - data.roundTripDelay / 2,
    t1: localTime + data.clockOffset,
    t2: localTime + data.clockOffset,
    t3: localTime + data.roundTripDelay / 2,
    roundTripDelay: data.roundTripDelay,
    clockOffset: data.clockOffset,
  };
}

test("calculateClockEstimate uses low-delay envelope and resists outliers", () => {
  const result = calculateClockEstimate([
    createMeasurement({ roundTripDelay: 10, clockOffset: 100 }),
    createMeasurement({ roundTripDelay: 11, clockOffset: 102 }),
    createMeasurement({ roundTripDelay: 12, clockOffset: 101 }),
    createMeasurement({ roundTripDelay: 200, clockOffset: 500 }),
    createMeasurement({ roundTripDelay: 300, clockOffset: 800 }),
  ]);

  assert.equal(result.offset, 101);
  assert.equal(result.roundTrip, 11);
  assert.equal(result.sampleCount, 3);

  const skewed = Array.from({ length: 8 }, (_, index) => {
    const localTime = 1_000_000 + index * 10_000;
    const clockOffset = 50 + (localTime - 1_000_000) * 40e-6;
    return createMeasurement({
      roundTripDelay: 10 + (index % 2),
      clockOffset,
      localTime,
    });
  });
  const estimate = calculateClockEstimate(skewed);
  assert.ok(Math.abs(estimate.skewPpm - 40) < 0.001);
  const futureLocal = 1_200_000;
  const futureServer = serverTimeAtLocalTime(futureLocal, estimate);
  assert.ok(Math.abs(futureServer - (futureLocal + 58)) < 0.001);
  assert.ok(
    Math.abs(localTimeAtServerTime(futureServer, estimate) - futureLocal) <
      0.001,
  );
});

test("calculateWaitTimeMilliseconds and ProbePairFilter handle probes cleanly", () => {
  const now = epochNow();
  const estimate = calculateClockEstimate([
    createMeasurement({ roundTripDelay: 10, clockOffset: 100, localTime: now }),
  ]);
  assert.ok(
    Math.abs(calculateWaitTimeMilliseconds(now + 600, estimate, now) - 500) <
      0.001,
  );
  assert.equal(calculateWaitTimeMilliseconds(now - 1000, estimate, now), 0);

  const filter = new ProbePairFilter();
  assert.equal(
    filter.handle({
      type: "NTP_RESPONSE",
      t0: now - 10,
      t1: 1000,
      t2: 1000,
      probeGroupId: 7,
      probeGroupIndex: 0,
    }),
    null,
  );
  const kept = filter.handle({
    type: "NTP_RESPONSE",
    t0: now - 5,
    t1: 1005,
    t2: 1005,
    probeGroupId: 7,
    probeGroupIndex: 1,
  });
  assert.ok(kept);

  filter.handle({
    type: "NTP_RESPONSE",
    t0: 1000,
    t1: 2000,
    t2: 2000,
    probeGroupId: 8,
    probeGroupIndex: 0,
  });
  const rejected = filter.handle({
    type: "NTP_RESPONSE",
    t0: 1000 + NTP_CONSTANTS.PROBE_GAP_MS,
    t1:
      2000 +
      NTP_CONSTANTS.PROBE_GAP_MS +
      NTP_CONSTANTS.PROBE_GAP_TOLERANCE_MS +
      1,
    t2: 2000,
    probeGroupId: 8,
    probeGroupIndex: 1,
  });
  assert.equal(rejected, null);
});

test("playback servo, RadioSynchronizer, and audio timeline conversion", () => {
  assert.ok(calculatePlaybackCorrection(10.05, 10).playbackRate < 1);
  assert.ok(calculatePlaybackCorrection(9.95, 10).playbackRate > 1);
  assert.equal(calculatePlaybackCorrection(10.2, 10).playbackRate, 0.9992);
  assert.equal(calculatePlaybackCorrection(9.8, 10).playbackRate, 1.0008);
  assert.deepEqual(calculatePlaybackCorrection(14, 10), {
    errorSeconds: 4,
    playbackRate: 1,
    hardSeekTo: 10,
  });

  const audioTimeTimestamp = localEpochToAudioTime(1_001_500, {
    contextTime: 20,
    performanceNow: 1000,
    timeOrigin: 1_000_000,
    outputLatencySeconds: 0.1,
    outputTimestamp: { contextTime: 19.9, performanceTime: 900 },
  });
  assert.ok(Math.abs(audioTimeTimestamp - 20.5) < 1e-9);

  const audioTimeFallback = localEpochToAudioTime(1_001_500, {
    contextTime: 20,
    performanceNow: 1000,
    timeOrigin: 1_000_000,
    outputLatencySeconds: 0.08,
  });
  assert.ok(Math.abs(audioTimeFallback - 20.42) < 1e-9);

  const sync = new RadioSynchronizer(35);
  sync.startPlayback("track-1", 10, 5000);
  assert.equal(sync.setDeviceCompensation(2000), 1000);
  const corr = sync.playbackCorrection("track-1", 10.2, (p) => p, 5000);
  assert.equal(corr?.playbackRate, 0.9992);
});

test("media range, upload metadata, room slug, and client protocol validation", () => {
  assert.deepEqual(resolveMediaRange({ offset: 10, length: 20 }, 100), {
    offset: 10,
    length: 20,
  });
  assert.deepEqual(resolveMediaRange({ suffix: 25 }, 100), {
    offset: 75,
    length: 25,
  });
  assert.deepEqual(resolveMediaRange({ suffix: 200 }, 100), {
    offset: 0,
    length: 100,
  });

  assert.equal(MAX_UPLOAD_SIZE_BYTES, 1024 * 1024 * 1024);
  assert.equal(
    validateUploadMetadata({
      name: "track.mp3",
      mediaType: "audio/mpeg",
      sizeBytes: 128,
    }),
    null,
  );
  assert.equal(
    validateUploadMetadata({
      name: "bad.exe",
      mediaType: "application/x-msdownload",
      sizeBytes: 128,
    }),
    "Unsupported audio type",
  );
  assert.equal(
    validateUploadMetadata({
      name: "huge.wav",
      mediaType: "audio/wav",
      sizeBytes: MAX_UPLOAD_SIZE_BYTES + 1,
    }),
    "File is too large",
  );
  assert.equal(trackTitleFromFilename("path/to/My Track\n.mp3"), "My Track");
  assert.equal(normalizeTrackTitle("  a / b  "), "a - b");

  assert.equal(normalizeRoomName("  Lounge  "), "lounge");
  assert.equal(normalizeRoomSlug(" Cozy-1 "), "cozy-1");
  assert.equal(normalizeRoomSlug("-bad"), null);
  assert.equal(roomSlugFromName("Late Night Jazz!"), "late-night-jazz");

  assert.deepEqual(parseClientMessage({ type: "JOIN", clientId: "c1" }), {
    type: "JOIN",
    clientId: "c1",
  });
  assert.equal(
    parseClientMessage({ type: "PLAY", trackId: "t", trackTimeSeconds: NaN }),
    null,
  );
  assert.equal(parseClientMessage({ type: "UNKNOWN" }), null);
});

function createFakeMedia(): HTMLMediaElement {
  const target = new EventTarget();
  return Object.assign(target, {
    preload: "",
    readyState: 0,
    currentTime: 0,
    duration: 0,
    playbackRate: 1,
    buffered: { length: 0, end: () => 0 },
    pause() {},
    load() {},
    removeAttribute() {},
  }) as unknown as HTMLMediaElement;
}

test("RadioAudioContextManager.disconnectMediaElement drops pending elements before unlockFromGesture and RadioClient.dispose invokes it", async () => {
  const attachedElements: unknown[] = [];
  const originalAudioContext = globalThis.AudioContext;

  class FakeAudioContext {
    state = "running";
    currentTime = 0;
    outputLatency = 0;
    destination = {};
    createGain() {
      return {
        gain: {
          value: 1,
          cancelScheduledValues() {},
          setValueAtTime() {},
          linearRampToValueAtTime() {},
        },
        connect() {},
      };
    }
    createAnalyser() {
      return {
        fftSize: 1024,
        minDecibels: -90,
        maxDecibels: -24,
        smoothingTimeConstant: 0.78,
        connect() {},
      };
    }
    createMediaElementSource(el: unknown) {
      attachedElements.push(el);
      return { connect() {} };
    }
    async resume() {}
    async close() {
      this.state = "closed";
    }
  }

  globalThis.AudioContext = FakeAudioContext as unknown as typeof AudioContext;
  try {
    const manager = new RadioAudioContextManager();
    const elDisposed = createFakeMedia();
    const elActive = createFakeMedia();

    const client1 = new RadioClient({
      initialSnapshot: {
        roomId: "cozy",
        tracks: [],
        clients: [],
        playback: {
          type: "paused",
          trackId: null,
          trackTimeSeconds: 0,
          serverTimeToExecute: 0,
        },
        volume: 1,
      },
      clientId: "c1",
      audioManager: manager,
      mediaElement: elDisposed,
    });
    const client2 = new RadioClient({
      initialSnapshot: {
        roomId: "jazz",
        tracks: [],
        clients: [],
        playback: {
          type: "paused",
          trackId: null,
          trackTimeSeconds: 0,
          serverTimeToExecute: 0,
        },
        volume: 1,
      },
      clientId: "c1",
      audioManager: manager,
      mediaElement: elActive,
    });

    client1.dispose();
    await manager.unlockFromGesture();

    assert.equal(attachedElements.includes(elDisposed), false);
    assert.deepEqual(attachedElements, [elActive]);

    client2.dispose();
    manager.dispose();
  } finally {
    globalThis.AudioContext = originalAudioContext;
  }
});
