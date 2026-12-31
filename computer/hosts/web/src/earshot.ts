// Audio capture and playout stay on the page. The worker owns the transport.
export function earshot(
  me: { player: number; editor: boolean; port: MessagePort },
  assetBase: string,
  rename: (name: string) => void,
) {
  const controls = document.createElement("aside");
  controls.id = "fb-room";
  controls.setAttribute("aria-label", "People and proximity chat");
  const people = document.createElement("details");
  const roster = document.createElement("summary");
  const mic = document.createElement("button");
  const listen = document.createElement("button");
  const status = document.createElement("output");
  people.append(roster);
  const room = new URLSearchParams(location.search).get("room");
  if (location.pathname === "/play/" && room) {
    const access = document.createElement("a");
    access.href = "/?room=" + encodeURIComponent(room);
    access.textContent = "Sign in or manage room";
    access.style.color = "inherit";
    people.append(access);
    if (me.editor) {
      const help = document.createElement("p");
      help.textContent = "Shift+E to edit · Arrows to move · Ctrl/⌘+S to save";
      help.id = "edit-help";
      people.append(help);
    }
  }
  controls.append(people, listen, mic, status);
  document.body.append(controls);
  const muted = new Set<number>();
  const cursors = new Map<number, number>();
  let context: AudioContext | null = null;
  let input: MediaStream | null = null;
  let capture: AudioWorkletNode | null = null;
  let listening = false;
  let timer = 0,
    epoch = 0;
  let stopped = false;
  const form = document.createElement("form");
  const name = document.createElement("input");
  const save = document.createElement("button");
  name.placeholder = "Display name";
  name.setAttribute("aria-label", "Display name");
  name.maxLength = 32;
  name.pattern = "[ -~]+";
  name.title = "Use up to 32 printable ASCII characters";
  name.required = true;
  name.autocomplete = "off";
  save.textContent = "Set";
  form.append(name, save);
  for (const event of ["keydown", "keyup", "keypress"])
    form.addEventListener(event, (e) => e.stopPropagation());
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const value = name.value.trim();
    if (!value) return;
    rename(value);
    try {
      sessionStorage.setItem("computer.name", value);
    } catch {}
    name.blur();
  });
  try {
    name.value = sessionStorage.getItem("computer.name") ?? "";
    if (name.value && name.validity.valid) rename(name.value);
  } catch {}
  const mutedState = () => {
    mic.textContent = input ? "Mute mic" : "Mic off";
    mic.title = input
      ? "Stop sharing your microphone"
      : "Talk to players within 16 metres";
    mic.setAttribute("aria-pressed", String(!!input));
    listen.textContent = listening ? "Leave voice" : "Join voice";
    listen.setAttribute("aria-pressed", String(listening));
  };
  mutedState();

  function update(seats: Uint8Array, names: Uint8Array) {
    const title = (id: number) => {
      const alias = new TextDecoder()
        .decode(names.subarray((id - 1) * 32, id * 32))
        .split("\0")[0];
      return alias ? alias + " #" + id : "Player " + id;
    };
    if (!form.isConnected) people.append(form);
    for (const button of people.querySelectorAll(":scope > button"))
      button.remove();
    let count = 0;
    seats.forEach((active, i) => {
      const id = i + 1;
      if (!active) {
        muted.delete(id);
        cursors.delete(id);
        return;
      }
      count++;
      if (id === me.player) return;
      const row = document.createElement("button");
      const label = () => {
        row.textContent = title(id) + (muted.has(id) ? " · unmute" : " · mute");
        row.setAttribute("aria-pressed", String(muted.has(id)));
      };
      row.addEventListener("click", () => {
        if (muted.has(id)) muted.delete(id);
        else muted.add(id);
        label();
      });
      label();
      people.append(row);
    });
    roster.textContent = title(me.player) + " · " + count + " here";
  }

  function silence() {
    epoch++;
    capture?.disconnect();
    if (capture) capture.port.onmessage = null;
    capture = null;
    input?.getTracks().forEach((track) => track.stop());
    input = null;
    mic.disabled = false;
    mutedState();
  }
  function leave() {
    silence();
    clearInterval(timer);
    listening = false;
    void context?.close();
    context = null;
    cursors.clear();
    mutedState();
  }
  type Speech = { id: number; pcm: Float32Array<ArrayBuffer>; rate: number };
  me.port.addEventListener(
    "message",
    ({ data }: MessageEvent<Speech | { type: "visitor" }>) => {
      if ("type" in data) {
        me.editor = false;
        people.querySelector("#edit-help")?.remove();
        const notice = document.createElement("span");
        notice.textContent = "Visitor mode · Rejoin to check access";
        controls.append(notice);
        return;
      }
      const { id, pcm, rate } = data;
      const ctx = context;
      if (!listening || !ctx || ctx.state !== "running" || muted.has(id))
        return;
      const start = Math.max(ctx.currentTime + 0.012, cursors.get(id) ?? 0);
      if (start - ctx.currentTime > 0.16) return;
      const buffer = ctx.createBuffer(1, pcm.length, rate);
      buffer.copyToChannel(pcm, 0);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.start(start);
      cursors.set(id, start + buffer.duration);
    },
  );
  me.port.start();
  const pulse = () => {
    if (!capture) me.port.postMessage(new ArrayBuffer(0));
  };

  function join() {
    status.textContent = "";
    if (listening) return;
    listening = true;
    context = new AudioContext({ sampleRate: 48000 });
    void context.resume();

    pulse();
    timer = window.setInterval(pulse, 80);
    mutedState();
  }
  listen.addEventListener("click", () => (listening ? leave() : join()));
  mic.addEventListener("click", async () => {
    if (input) return silence();
    join();
    const request = ++epoch;
    mic.disabled = true;
    try {
      const ctx = context!;
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: false,
      });
      if (request !== epoch || stopped) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      input = stream;
      stream.getAudioTracks()[0].addEventListener("ended", () => {
        if (stream === input) silence();
      });
      await ctx.audioWorklet.addModule(
        new URL(
          import.meta.env.DEV ? "src/audio-worklet.ts" : "audio-worklet.js",
          assetBase,
        ),
      );
      if (request !== epoch) return;
      capture = new AudioWorkletNode(ctx, "fb-speech", {
        numberOfInputs: 1,
        numberOfOutputs: 0,
        channelCount: 1,
        channelCountMode: "explicit",
      });
      capture.port.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
        if (request === epoch && listening) me.port.postMessage(data, [data]);
      };
      ctx.createMediaStreamSource(stream).connect(capture);
      mutedState();
    } catch {
      if (request === epoch) {
        silence();
        status.textContent = "Microphone unavailable";
      }
    } finally {
      if (request === epoch) mic.disabled = false;
    }
  });
  const stop = () => {
    stopped = true;
    leave();
    me.port.close();
    controls.remove();
  };
  window.addEventListener("pagehide", stop, { once: true });
  function focusDesktop(active: boolean) {
    if (controls.classList.contains("at-desktop") === active) return;
    if (active) people.open = false;
    controls.classList.toggle("at-desktop", active);
  }
  return {
    update,
    stop,
    focusDesktop,
    get editor() {
      return me.editor;
    },
  };
}
