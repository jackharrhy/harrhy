import { afterEach, expect, test, vi } from "vitest";
import { AudioDevices } from "../src/audio-devices.ts";

const query = 0xffffffff;
const output = query - 1;
const input = query - 2;
function report(devices: AudioDevices) {
  const bytes = devices.report();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const word = (index: number) => view.getUint32(index * 4, true);
  const rows = new Map<string, [number, number]>();
  for (let pos = 48; pos < bytes.length;) {
    const n = view.getUint32(pos + 8, true);
    const name = new TextDecoder("utf-8", { fatal: true }).decode(
      bytes.subarray(pos + 12, pos + 12 + n),
    );
    rows.set(name, [view.getUint32(pos, true), view.getUint32(pos + 4, true)]);
    pos += 12 + n;
    expect(pos).toBeLessThanOrEqual(bytes.length);
  }
  return {
    rate: word(1),
    wanted: word(6),
    active: word(8),
    listening: word(9),
    flags: word(11),
    rows,
  };
}

afterEach(() => vi.unstubAllGlobals());

test("a missing output falls back locally and reconnects without changing the saved choice", async () => {
  const media = new EventTarget();
  let present = true;
  const outputs = [
    { kind: "audiooutput", deviceId: "studio", label: "Écoute" },
  ];
  Object.assign(media, {
    enumerateDevices: async () => (present ? outputs : []),
  });
  vi.stubGlobal("navigator", { mediaDevices: media });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: vi.fn() });
  const devices = new AudioDevices(vi.fn());
  try {
    let sink = "";
    const ctx = {
      sampleRate: 44100,
      setSinkId: async (id: string) => {
        sink = id;
      },
    };
    devices.attach(ctx as unknown as AudioContext);
    await vi.waitFor(() =>
      expect(report(devices).rows.has("Écoute")).toBe(true),
    );
    const [kind, id] = report(devices).rows.get("Écoute")!;
    expect(kind).toBe(1);
    devices.request(output, id, true);
    await vi.waitFor(() =>
      expect(report(devices)).toMatchObject({
        rate: 44100,
        wanted: id,
        active: id,
      }),
    );
    expect(sink).toBe("studio");
    present = false;
    media.dispatchEvent(new Event("devicechange"));
    await vi.waitFor(() =>
      expect(report(devices)).toMatchObject({ wanted: id, active: 0 }),
    );
    expect(sink).toBe("");
    devices.request(output, id, true);
    expect(report(devices).flags & 2).toBe(2);
    present = true;
    media.dispatchEvent(new Event("devicechange"));
    await vi.waitFor(() => expect(report(devices).active).toBe(id));
    expect(report(devices).flags & 2).toBe(0);
  } finally {
    devices.close();
  }
});

test("unplug releases only the missing controller's held notes and pedal", async () => {
  type Port = {
    state: string;
    name: string;
    onmidimessage: null | ((e: { data: number[]; timeStamp: number }) => void);
  };
  const a: Port = { name: "keys", state: "connected", onmidimessage: null };
  const b: Port = { ...a, name: "pads" };
  const access = Object.assign(new EventTarget(), {
    inputs: new Map([
      ["a", a],
      ["b", b],
    ]),
  });
  vi.stubGlobal("navigator", { requestMIDIAccess: async () => access });
  vi.stubGlobal("document", { hasFocus: () => true });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: vi.fn() });
  const sent: number[] = [];
  const devices = new AudioDevices((word) => sent.push(word));
  try {
    devices.setArmed(true);
    await devices.connectMidi();
    expect(report(devices).listening).toBe(2);
    a.onmidimessage!({ data: [144, 60, 80], timeStamp: 10 });
    a.onmidimessage!({ data: [176, 64, 127], timeStamp: 11 });
    b.onmidimessage!({ data: [144, 61, 80], timeStamp: 12 });
    const late = a.onmidimessage!;
    a.state = "disconnected";
    access.dispatchEvent(new Event("statechange"));
    late({ data: [144, 62, 80], timeStamp: 14 });
    expect(sent.slice(3)).toEqual([128 | (60 << 8), 176 | (64 << 8)]);
    expect(report(devices).listening).toBe(1);
    devices.request(input, query, true);
    expect(sent.slice(5)).toEqual([128 | (61 << 8)]);
    expect(report(devices).listening).toBe(0);
  } finally {
    devices.close();
  }
});
