import type { RoomSnapshot, Track } from "../../shared/radio/protocol.ts";
import type { RoomRecord } from "../../shared/radio/radio-types.ts";
import {
  DEFAULT_ROOM_SLUG,
  normalizeRoomSlug,
} from "../../shared/radio/room-id.ts";
import { RadioAudioContextManager } from "./audio-context.ts";
import { RadioClient, type RadioClientState } from "./radio-client.ts";
import { getRoomsUrl, getRoomSnapshotUrl } from "./urls.ts";

type ClientCrypto = {
  getRandomValues(array: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer>;
  randomUUID?: () => string;
};

function createRadioClientId(source: ClientCrypto = crypto): string {
  if (typeof source.randomUUID === "function") return source.randomUUID();
  const bytes = source.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0"));
  return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10).join("")}`;
}

function getOrCreateClientId(): string {
  try {
    const existing = localStorage.getItem("radio.clientId");
    if (existing) return existing;
    const next = createRadioClientId();
    localStorage.setItem("radio.clientId", next);
    return next;
  } catch {
    return createRadioClientId();
  }
}

function readNumberStorage(key: string, fallback = 0): number {
  try {
    const value = Number(localStorage.getItem(key));
    return Number.isFinite(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

function readPreferredRoom(): string {
  try {
    const stored = localStorage.getItem("radio.roomSlug");
    return (stored && normalizeRoomSlug(stored)) || DEFAULT_ROOM_SLUG;
  } catch {
    return DEFAULT_ROOM_SLUG;
  }
}

function writePreferredRoom(slug: string): void {
  try {
    localStorage.setItem("radio.roomSlug", slug);
  } catch {
    // Ignore storage failures.
  }
}

function formatSeconds(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return "0:00";
  const rounded = Math.floor(totalSeconds);
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export interface JukeboxDisplayState {
  station: string;
  playing: boolean;
  connected: boolean;
  listeners: number;
  currentTrackId: string | null;
  currentTitle: string;
  tracks: Array<{ id: string; title: string }>;
}

export interface WorldRadioController {
  connectRoom(roomSlug: string): Promise<void>;
  getClient(): RadioClient | null;
  getDisplayState(): JukeboxDisplayState;
  togglePlay(): void;
  selectTrack(trackId: string): void;
  syncNow(): void;
  triggerUpload(): void;
  open(): void;
  close(): void;
  toggle(): void;
  isOpen(): boolean;
  dispose(): void;
}

export function createWorldRadioController(
  root: HTMLElement,
  lifetime: AbortSignal,
  options?: { listenerName?: string },
): WorldRadioController {
  const hud = root.querySelector<HTMLElement>("#radio-hud");
  if (!hud) {
    return {
      async connectRoom() {},
      getClient: () => null,
      getDisplayState: () => ({
        station: DEFAULT_ROOM_SLUG,
        playing: false,
        connected: false,
        listeners: 0,
        currentTrackId: null,
        currentTitle: "No track",
        tracks: [],
      }),
      togglePlay() {},
      selectTrack() {},
      syncNow() {},
      triggerUpload() {},
      open() {},
      close() {},
      toggle() {},
      isOpen: () => false,
      dispose() {},
    };
  }

  const toggleBtn = hud.querySelector<HTMLButtonElement>("#radio-toggle")!;
  const summaryEl = hud.querySelector<HTMLElement>("#radio-summary")!;
  const wakeBtn = hud.querySelector<HTMLButtonElement>("#radio-wake")!;
  const drawer = hud.querySelector<HTMLElement>("#radio-drawer")!;
  const roomSelect =
    hud.querySelector<HTMLSelectElement>("#radio-room-select")!;
  const createForm = hud.querySelector<HTMLFormElement>("#radio-create-form")!;
  const createName = hud.querySelector<HTMLInputElement>("#radio-create-name")!;
  const playBtn = hud.querySelector<HTMLButtonElement>("#radio-play")!;
  const pauseBtn = hud.querySelector<HTMLButtonElement>("#radio-pause")!;
  const syncBtn = hud.querySelector<HTMLButtonElement>("#radio-sync")!;
  const nudgeDownBtn =
    hud.querySelector<HTMLButtonElement>("#radio-nudge-down")!;
  const nudgeUpBtn = hud.querySelector<HTMLButtonElement>("#radio-nudge-up")!;
  const seekInput = hud.querySelector<HTMLInputElement>("#radio-seek")!;
  const timeEl = hud.querySelector<HTMLElement>("#radio-time")!;
  const volumeInput = hud.querySelector<HTMLInputElement>("#radio-volume")!;
  const uploadInput = hud.querySelector<HTMLInputElement>(
    "#radio-upload-input",
  )!;
  const uploadBtn = hud.querySelector<HTMLButtonElement>("#radio-upload-btn")!;
  const queueList = hud.querySelector<HTMLUListElement>("#radio-queue")!;
  const telemetryEl = hud.querySelector<HTMLElement>("#radio-telemetry")!;
  const statusEl = hud.querySelector<HTMLElement>("#radio-status")!;

  const audioManager = new RadioAudioContextManager();
  const clientId = getOrCreateClientId();
  let rooms: RoomRecord[] = [
    { slug: DEFAULT_ROOM_SLUG, name: DEFAULT_ROOM_SLUG, createdAt: 0 },
  ];
  let activeSlug = readPreferredRoom();
  let client: RadioClient | null = null;
  let renamingTrackId: string | null = null;
  let seeking = false;
  let roomAbort: AbortController | null = null;
  let disposed = false;

  const radioHud = hud;

  function setDrawerOpen(open: boolean) {
    radioHud.hidden = !open;
    drawer.hidden = !open;
    toggleBtn.setAttribute("aria-expanded", String(open));
  }

  function renderRooms() {
    const prev = activeSlug;
    roomSelect.textContent = "";
    for (const room of rooms) {
      const opt = document.createElement("option");
      opt.value = room.slug;
      opt.textContent = room.name;
      if (room.slug === prev) opt.selected = true;
      roomSelect.append(opt);
    }
  }

  function renderQueue(state: RadioClientState) {
    queueList.textContent = "";
    if (!state.tracks.length) {
      const empty = document.createElement("li");
      empty.className = "radio-queue-empty";
      empty.textContent = "No tracks queued yet.";
      queueList.append(empty);
      return;
    }

    state.tracks.forEach((track: Track, index: number) => {
      const li = document.createElement("li");
      li.className = "radio-queue-item";
      if (track.id === state.currentTrackId) {
        li.dataset.current = "true";
      }

      if (renamingTrackId === track.id) {
        const input = document.createElement("input");
        input.type = "text";
        input.value = track.title;
        input.maxLength = 120;
        input.className = "radio-rename-input";
        input.setAttribute("aria-label", `Rename ${track.title}`);

        const saveBtn = document.createElement("button");
        saveBtn.type = "button";
        saveBtn.textContent = "Save";
        saveBtn.addEventListener("click", () => {
          const next = input.value.trim();
          if (next) client?.renameTrack(track.id, next);
          renamingTrackId = null;
          if (client) renderQueue(client.state);
        });

        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.textContent = "Cancel";
        cancelBtn.addEventListener("click", () => {
          renamingTrackId = null;
          if (client) renderQueue(client.state);
        });

        li.append(input, saveBtn, cancelBtn);
        queueList.append(li);
        return;
      }

      const title = document.createElement("span");
      title.className = "radio-track-title";
      if (track.upload) {
        const pct = Math.round(
          (track.upload.bytesReceived / Math.max(1, track.upload.sizeBytes)) *
            100,
        );
        title.textContent =
          track.upload.status === "failed"
            ? `${track.title} (failed)`
            : `${track.title} (${pct}%)`;
      } else {
        title.textContent = track.title;
      }

      const actions = document.createElement("span");
      actions.className = "radio-track-actions";

      if (!track.upload) {
        const playTrackBtn = document.createElement("button");
        playTrackBtn.type = "button";
        playTrackBtn.textContent =
          track.id === state.currentTrackId && state.playing
            ? "Playing"
            : "Play";
        playTrackBtn.addEventListener("click", () => {
          void audioManager.unlockFromGesture();
          client?.play(track.id);
        });
        actions.append(playTrackBtn);

        const renameBtn = document.createElement("button");
        renameBtn.type = "button";
        renameBtn.textContent = "Rename";
        renameBtn.addEventListener("click", () => {
          renamingTrackId = track.id;
          if (client) renderQueue(client.state);
        });
        actions.append(renameBtn);
      }

      if (index > 0) {
        const upBtn = document.createElement("button");
        upBtn.type = "button";
        upBtn.textContent = "Up";
        upBtn.addEventListener("click", () => {
          if (!client) return;
          const ids = client.state.tracks.map((t) => t.id);
          [ids[index - 1], ids[index]] = [ids[index]!, ids[index - 1]!];
          client.reorderTracks(ids);
        });
        actions.append(upBtn);
      }

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.textContent = "Remove";
      removeBtn.addEventListener("click", () => {
        client?.removeTrack(track.id);
      });
      actions.append(removeBtn);

      li.append(title, actions);
      queueList.append(li);
    });
  }

  function renderState(state: RadioClientState) {
    const currentTrack = state.tracks.find(
      (t) => t.id === state.currentTrackId,
    );
    const summaryLabel = currentTrack
      ? `${activeSlug} · ${state.playing ? "Playing" : "Paused"}: ${currentTrack.title}`
      : `${activeSlug} · ${state.status}`;
    if (summaryEl.textContent !== summaryLabel) {
      summaryEl.textContent = summaryLabel;
    }

    wakeBtn.hidden = !state.needsAudioWake;
    playBtn.hidden = state.playing;
    pauseBtn.hidden = !state.playing;
    playBtn.disabled = !state.tracks.some((t) => !t.upload);

    if (!seeking) {
      seekInput.max = String(Math.max(0, state.durationSeconds));
      seekInput.value = String(
        Math.min(state.positionSeconds, Math.max(0, state.durationSeconds)),
      );
      seekInput.disabled = !state.currentTrackId || state.durationSeconds <= 0;
    }
    timeEl.textContent = `${formatSeconds(state.positionSeconds)} / ${formatSeconds(state.durationSeconds)}`;

    if (document.activeElement !== volumeInput) {
      volumeInput.value = String(state.volume);
    }

    const listenerCount = state.clients.length;
    const syncLabel = state.synced
      ? `Synced · RTT ${Math.round(state.rttMs)}ms · Offset ${state.offsetMs.toFixed(1)}ms · Comp ${state.deviceCompensationMs}ms`
      : `Syncing · RTT ${Math.round(state.rttMs)}ms · Comp ${state.deviceCompensationMs}ms`;
    const bufferingLabel = state.bufferingTrackId
      ? ` · Buffering ${state.readyClientCount}/${state.totalClientCount}`
      : "";
    telemetryEl.textContent = `${syncLabel} · ${listenerCount} ${listenerCount === 1 ? "listener" : "listeners"}${bufferingLabel}`;
    statusEl.textContent = state.status;
    renderQueue(state);
  }

  async function connectRoom(roomSlug: string): Promise<void> {
    if (disposed || lifetime.aborted) return;
    roomAbort?.abort();
    const controller = new AbortController();
    roomAbort = controller;
    const combinedSignal = AbortSignal.any([lifetime, controller.signal]);

    const normalized = normalizeRoomSlug(roomSlug) ?? DEFAULT_ROOM_SLUG;
    let snapshot: RoomSnapshot | null = null;
    try {
      const response = await fetch(getRoomSnapshotUrl(normalized), {
        signal: combinedSignal,
        cache: "no-store",
      });
      if (response.ok) {
        snapshot = (await response.json()) as RoomSnapshot;
      } else if (normalized !== DEFAULT_ROOM_SLUG) {
        const fallback = await fetch(getRoomSnapshotUrl(DEFAULT_ROOM_SLUG), {
          signal: combinedSignal,
          cache: "no-store",
        });
        if (fallback.ok) {
          snapshot = (await fallback.json()) as RoomSnapshot;
        }
      }
    } catch {
      return;
    }
    if (!snapshot || combinedSignal.aborted || disposed) return;

    activeSlug = snapshot.roomId;
    writePreferredRoom(activeSlug);
    renderRooms();

    client?.dispose();
    renamingTrackId = null;
    client = new RadioClient({
      initialSnapshot: snapshot,
      clientId,
      listenerName: options?.listenerName ?? "Listener",
      audioManager,
      deviceCompensationMs: readNumberStorage("radio.deviceCompensationMs", 0),
    });
    client.onState((nextState) => renderState(nextState), {
      signal: combinedSignal,
    });
    renderState(client.state);
    client.connect();
  }

  async function bootstrap() {
    try {
      const roomsRes = await fetch(getRoomsUrl(), {
        signal: lifetime,
        cache: "no-store",
      });
      if (roomsRes.ok) {
        const list = (await roomsRes.json()) as RoomRecord[];
        if (Array.isArray(list) && list.length > 0) {
          rooms = list;
        }
      }
    } catch {
      return;
    }
    if (lifetime.aborted || disposed) return;
    renderRooms();
    await connectRoom(activeSlug);
  }

  toggleBtn.addEventListener(
    "click",
    () => {
      setDrawerOpen(Boolean(drawer.hidden));
    },
    { signal: lifetime },
  );

  wakeBtn.addEventListener(
    "click",
    () => {
      void client?.wakeAudio();
    },
    { signal: lifetime },
  );

  playBtn.addEventListener(
    "click",
    () => {
      void audioManager.unlockFromGesture();
      client?.play();
    },
    { signal: lifetime },
  );

  pauseBtn.addEventListener(
    "click",
    () => {
      client?.pause();
    },
    { signal: lifetime },
  );

  syncBtn.addEventListener(
    "click",
    () => {
      client?.syncNow();
    },
    { signal: lifetime },
  );

  nudgeDownBtn.addEventListener(
    "click",
    () => {
      if (!client) return;
      client.setDeviceCompensation(client.state.deviceCompensationMs - 10);
    },
    { signal: lifetime },
  );

  nudgeUpBtn.addEventListener(
    "click",
    () => {
      if (!client) return;
      client.setDeviceCompensation(client.state.deviceCompensationMs + 10);
    },
    { signal: lifetime },
  );

  seekInput.addEventListener(
    "pointerdown",
    () => {
      seeking = true;
    },
    { signal: lifetime },
  );

  seekInput.addEventListener(
    "change",
    () => {
      seeking = false;
      client?.seek(Number(seekInput.value));
    },
    { signal: lifetime },
  );

  volumeInput.addEventListener(
    "input",
    () => {
      client?.setVolume(Number(volumeInput.value));
    },
    { signal: lifetime },
  );

  uploadBtn.addEventListener(
    "click",
    () => {
      uploadInput.click();
    },
    { signal: lifetime },
  );

  uploadInput.addEventListener(
    "change",
    () => {
      const file = uploadInput.files?.[0];
      if (!file || !client) return;
      void client.upload(file);
      uploadInput.value = "";
    },
    { signal: lifetime },
  );

  roomSelect.addEventListener(
    "change",
    () => {
      if (roomSelect.value && roomSelect.value !== activeSlug) {
        void connectRoom(roomSelect.value);
      }
    },
    { signal: lifetime },
  );

  createForm.addEventListener(
    "submit",
    async (event) => {
      event.preventDefault();
      const name = createName.value.trim();
      if (!name) return;
      try {
        const res = await fetch(getRoomsUrl(), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name }),
          signal: lifetime,
        });
        const body = (await res.json().catch(() => null)) as {
          slug?: string;
          name?: string;
          error?: string;
        } | null;
        if (!res.ok || !body?.slug) {
          statusEl.textContent = body?.error ?? "Could not create station";
          return;
        }
        createName.value = "";
        rooms = [
          ...rooms,
          {
            slug: body.slug,
            name: body.name ?? body.slug,
            createdAt: Date.now(),
          },
        ];
        renderRooms();
        await connectRoom(body.slug);
      } catch {
        // Ignore abort/network errors.
      }
    },
    { signal: lifetime },
  );

  root.addEventListener(
    "pointerdown",
    (event) => {
      if ((event.target as Element | null)?.closest("#radio-wake")) return;
      if (client?.state.needsAudioWake) {
        void client.wakeAudio();
      }
    },
    { signal: lifetime },
  );

  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape" && !hud.hidden) {
        setDrawerOpen(false);
      }
    },
    { signal: lifetime },
  );

  function dispose() {
    if (disposed) return;
    disposed = true;
    roomAbort?.abort();
    client?.dispose();
    client = null;
    audioManager.dispose();
  }

  lifetime.addEventListener("abort", dispose, { once: true });
  void bootstrap();

  return {
    connectRoom,
    getClient: () => client,
    getDisplayState(): JukeboxDisplayState {
      const st = client?.state;
      const current = st?.tracks.find((t) => t.id === st.currentTrackId);
      return {
        station: activeSlug,
        playing: Boolean(st?.playing),
        connected: Boolean(st?.connected),
        listeners: st?.clients.length ?? 0,
        currentTrackId: st?.currentTrackId ?? null,
        currentTitle:
          current?.title ?? st?.tracks[0]?.title ?? "No tracks queued",
        tracks: (st?.tracks ?? []).map((t) => ({ id: t.id, title: t.title })),
      };
    },
    togglePlay() {
      void audioManager.unlockFromGesture();
      if (!client) return;
      if (client.state.playing) client.pause();
      else client.play();
    },
    selectTrack(trackId: string) {
      void audioManager.unlockFromGesture();
      client?.play(trackId);
    },
    syncNow() {
      void audioManager.unlockFromGesture();
      client?.syncNow();
    },
    triggerUpload() {
      uploadInput.click();
    },
    open: () => setDrawerOpen(true),
    close: () => setDrawerOpen(false),
    toggle: () => setDrawerOpen(Boolean(radioHud.hidden)),
    isOpen: () => !radioHud.hidden,
    dispose,
  };
}
