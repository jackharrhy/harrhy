// Local hardware stays outside the patch. The parent sees ephemeral handles
// and names in the same sys/audio report used by the native desktop.
const QUERY = 0xffff_ffff,
  OUTPUT = QUERY - 1,
  INPUT = QUERY - 2;
const PICK = QUERY - 1;
const KEY = "stitch.audio.v1";
type Preferences = { output: string; input: string | null; midi: boolean };
type Sink = AudioContext & { setSinkId?: (id: string) => Promise<void> };
type Picker = MediaDevices & {
  selectAudioOutput?: (options: {
    deviceId?: string;
  }) => Promise<MediaDeviceInfo>;
};
type Row = [number, number, string];

export class AudioDevices {
  private prefs: Preferences = { output: "", input: "", midi: false };
  private saved = true;
  private ids = new Map<string, number>();
  private outputs: MediaDeviceInfo[] = [];
  private active = "";
  private ctx?: Sink;
  private route: Promise<void> = Promise.resolve();
  private refreshSeq = 0;
  private media = navigator.mediaDevices as Picker | undefined;
  private access?: MIDIAccess;
  private requesting = false;
  private armed = false;
  private listening = new Map<string, MIDIInput>();
  private notes = new Map<number, string>();
  private messages = 0;
  private failed = false;
  private disposed = false;
  private send: (word: number, stamp?: number) => void;

  constructor(send: (word: number, stamp?: number) => void) {
    this.send = send;
    try {
      const p = JSON.parse(localStorage.getItem(KEY) ?? "null");
      if (
        p &&
        typeof p.output === "string" &&
        (p.input === null || typeof p.input === "string") &&
        typeof p.midi === "boolean"
      )
        this.prefs = p;
    } catch {
      this.saved = false;
    }
  }

  private save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.prefs));
      this.saved = true;
    } catch {
      this.saved = false;
    }
  }

  private id(kind: number, key: string) {
    if (!key) return 0;
    const token = kind + ":" + key;
    if (!this.ids.has(token)) this.ids.set(token, this.ids.size + 1);
    return this.ids.get(token)!;
  }

  attach(ctx: AudioContext) {
    if (this.ctx === ctx) return;
    this.ctx = ctx;
    this.active = "";
    this.media?.addEventListener("devicechange", this.refresh);
    void this.refresh();
  }

  private refresh = async () => {
    const seq = ++this.refreshSeq;
    if (!this.media?.enumerateDevices || !this.ctx?.setSinkId) return;
    try {
      const devices = await this.media.enumerateDevices();
      if (this.disposed || seq !== this.refreshSeq) return;
      this.outputs = devices.filter(
        (d) =>
          d.kind === "audiooutput" && d.deviceId && d.deviceId !== "default",
      );
      this.switchOutput();
    } catch {
      this.failed = true;
    }
  };

  // Serialize changes so a slow setSinkId cannot win against a newer choice.
  private switchOutput(choice?: string) {
    this.route = this.route
      .then(async () => {
        const ctx = this.ctx;
        if (!ctx?.setSinkId || this.disposed) return;
        const id =
          choice ??
          (this.outputs.some((d) => d.deviceId === this.prefs.output)
            ? this.prefs.output
            : "");
        if (id !== this.active) await ctx.setSinkId(id);
        if (this.ctx !== ctx) return;
        this.active = id;
        if (choice !== undefined) {
          this.prefs.output = id;
          this.save();
        }
        this.failed = false;
      })
      .catch(() => {
        this.failed = true;
      });
  }

  private async chooseOutput() {
    const media = this.media;
    if (!media) return;
    try {
      if (media.selectAudioOutput) {
        const device = await media.selectAudioOutput({
          deviceId: this.prefs.output || undefined,
        });
        if (this.disposed) return;
        this.switchOutput(device.deviceId);
      } else {
        // Chromium may hide every non-default sink until a mic grant.
        // Only the explicitly labelled menu action can request this.
        if (
          !window.confirm(
            "Briefly open the microphone to let this browser list speakers? Stitch stops the microphone immediately and never records it.",
          )
        )
          return;
        const stream = await media.getUserMedia({ audio: true });
        for (const track of stream.getTracks()) track.stop();
      }
      await this.refresh();
    } catch {
      this.failed = true;
    }
  }

  setArmed(armed: boolean) {
    if (this.armed === armed) return;
    this.armed = armed;
    this.syncInputs();
    if (armed && !this.access && this.prefs.midi && this.prefs.input !== null)
      void this.resumeMidi();
  }

  private async resumeMidi() {
    try {
      const p = await navigator.permissions.query({
        name: "midi" as PermissionName,
      });
      if (
        p.state === "granted" &&
        this.armed &&
        this.prefs.input !== null &&
        !this.disposed
      )
        await this.connectMidi();
    } catch {
      /* Some browsers only allow an explicit request. */
    }
  }

  async connectMidi() {
    if (this.requesting || this.access || !navigator.requestMIDIAccess) return;
    this.requesting = true;
    try {
      const access = await navigator.requestMIDIAccess({ sysex: false });
      if (this.disposed) return;
      this.access = access;
      access.addEventListener("statechange", this.syncInputs);
      this.prefs.midi = true;
      this.save();
      this.syncInputs();
      this.failed = false;
    } catch {
      this.failed = true;
      this.prefs.midi = false;
      this.save();
    } finally {
      this.requesting = false;
    }
  }

  // Track sustain and held keys by source. Removing one controller must
  // leave other keyboards (including computer keys) playing.
  private syncInputs = () => {
    const inputs = this.access?.inputs;
    const wanted = (key: string) =>
      this.armed && (this.prefs.input === "" || this.prefs.input === key);
    for (const [key, input] of this.listening) {
      if (
        wanted(key) &&
        inputs?.get(key) === input &&
        input.state !== "disconnected"
      )
        continue;
      this.listening.delete(key);
      input.onmidimessage = null;
      for (const [release, source] of this.notes)
        if (source === key) {
          this.send(release);
          this.notes.delete(release);
        }
      void input.close?.().catch(() => {});
    }
    if (!inputs) return;
    for (const [key, input] of inputs) {
      if (
        this.listening.has(key) ||
        !wanted(key) ||
        input.state === "disconnected"
      )
        continue;
      this.listening.set(key, input);
      input.onmidimessage = (e) => {
        if (
          !document.hasFocus() ||
          this.listening.get(key) !== input ||
          !e.data
        )
          return;
        const [status, a = 0, b = 0] = e.data;
        if (status < 128 || status >= 240) return;
        const kind = status & 240;
        if (kind === 128 || kind === 144 || (kind === 176 && a === 64)) {
          const release = (kind === 176 ? 176 : 128) | (status & 15) | (a << 8);
          if ((kind === 144 && b) || (kind === 176 && b >= 64))
            this.notes.set(release, key);
          else if (this.notes.get(release) === key) this.notes.delete(release);
          else return;
        }
        this.messages++;
        this.send(status | (a << 8) | (b << 16), e.timeStamp);
      };
    }
  };

  clearNotes() {
    this.notes.clear();
  }

  close() {
    this.disposed = true;
    this.media?.removeEventListener("devicechange", this.refresh);
    this.access?.removeEventListener("statechange", this.syncInputs);
    this.armed = false;
    this.syncInputs();
  }

  request(op: number, id: number, gesture: boolean) {
    if (op === INPUT) {
      this.failed = false;
      if (id === 0 || id === QUERY) {
        this.prefs.input = id === 0 ? "" : null;
        if (id === 0 && gesture) void this.connectMidi();
      } else {
        const key = Array.from(this.access?.inputs.keys() ?? []).find(
          (k) => this.id(2, k) === id,
        );
        if (!key) {
          this.failed = true;
          return;
        }
        this.prefs.input = key;
      }
      this.save();
      this.syncInputs();
    } else if (op === OUTPUT) {
      if (id === PICK && gesture) void this.chooseOutput();
      else if (id === 0) this.switchOutput("");
      else {
        const device = this.outputs.find((d) => this.id(1, d.deviceId) === id);
        if (device) this.switchOutput(device.deviceId);
        else this.failed = true;
      }
    }
  }

  report() {
    const rows: Row[] = [];
    for (const d of this.outputs)
      rows.push([
        1,
        this.id(1, d.deviceId),
        d.label || "Audio output " + (rows.length + 1),
      ]);
    if (this.ctx?.setSinkId && this.media) {
      if (this.media.selectAudioOutput)
        rows.push([1, PICK, "Choose speakers…"]);
      else if (!rows.length && typeof this.media.getUserMedia === "function")
        rows.push([1, PICK, "List outputs (briefly opens mic)"]);
    }
    if (this.access)
      for (const [key, input] of this.access.inputs) {
        if (input.state !== "disconnected")
          rows.push([
            2,
            this.id(2, key),
            input.name || "MIDI input " + this.id(2, key),
          ]);
      }
    const flags =
      8 |
      Number(this.armed) |
      (this.failed ? 2 : 0) |
      (this.access ? 4 : 0) |
      ("requestMIDIAccess" in navigator ? 16 : 0) |
      (this.ctx?.setSinkId ? 32 : 0) |
      (this.saved ? 0 : 128);
    const words = [
      0,
      this.ctx?.sampleRate ?? 0,
      0,
      0,
      0,
      0,
      this.id(1, this.prefs.output),
      this.prefs.input === null ? QUERY : this.id(2, this.prefs.input),
      this.id(1, this.active),
      this.listening.size,
      this.messages,
      flags,
    ];
    const encoder = new TextEncoder();
    const names = rows.map((r) => encoder.encode(r[2]));
    const bytes = new Uint8Array(
      48 + names.reduce((n, b) => n + 12 + b.length, 0),
    );
    const view = new DataView(bytes.buffer);
    let pos = 0;
    function word(n: number) {
      view.setUint32(pos, n, true);
      pos += 4;
    }
    words.forEach(word);
    rows.forEach(([kind, id], i) => {
      word(kind);
      word(id);
      word(names[i].length);
      bytes.set(names[i], pos);
      pos += names[i].length;
    });
    return bytes;
  }
}
