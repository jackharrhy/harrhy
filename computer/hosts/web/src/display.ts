import type { HostEvent } from "./protocol.ts";
const wheel = (v: number) => Math.max(-4096, Math.min(4096, v));

// Share only this scanout. No DOM capture, clipboard, host intents or file routes.
// The relay grants one frame at a time and strips input from view-only peers.
export function shareDisplay(
  base: string,
  canvas: HTMLCanvasElement,
  input: (e: HostEvent) => void,
) {
  const target = new URL("display", base);
  target.protocol = "ws:";
  const output = new OffscreenCanvas(1, 1);
  const ctx = output.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw Error("Missing display relay canvas");
  let socket: WebSocket,
    credit = false,
    next = 0,
    active = false;
  const held = new Set<number>();
  let last: { x: number; y: number } | null = null;

  function release() {
    if (last)
      input({
        type: "ptr",
        ...last,
        kind: 4,
        buttons: 0,
        dx: 0,
        dy: 0,
        wx: 0,
        wy: 0,
      });
    last = null;
    for (const code of held) input({ type: "key", code, state: 0, mods: 0 });
    held.clear();
  }

  function event(e: HostEvent) {
    if (!e) return;
    if (
      e.type === "ptr" &&
      Number.isInteger(e.kind) &&
      e.kind >= 0 &&
      e.kind <= 4 &&
      [e.x, e.y, e.wx, e.wy].every(Number.isFinite)
    ) {
      const x = Math.max(
        0,
        Math.min(
          canvas.clientWidth - 1,
          (e.x * canvas.clientWidth) / output.width,
        ),
      );
      const y = Math.max(
        0,
        Math.min(
          canvas.clientHeight - 1,
          (e.y * canvas.clientHeight) / output.height,
        ),
      );

      input({
        type: "ptr",
        x,
        y,
        dx: last ? x - last.x : 0,
        dy: last ? y - last.y : 0,
        wx: wheel(e.wx),
        wy: wheel(e.wy),
        kind: e.kind,
        buttons: e.buttons & 7,
      });
      last = e.kind === 4 ? null : { x, y };
    } else if (
      e.type === "key" &&
      Number.isInteger(e.code) &&
      e.code >= 4 &&
      e.code <= 82 &&
      [0, 1, 2].includes(e.state)
    ) {
      if (e.state) held.add(e.code);
      else held.delete(e.code);
      input({ type: "key", code: e.code, state: e.state, mods: e.mods & 7 });
    } else if (
      e.type === "text" &&
      typeof e.text === "string" &&
      /^[\x20-\x7e\x80-\u{10FFFF}]$/u.test(e.text)
    ) {
      input({ type: "text", text: e.text });
    }
  }
  function listen() {
    socket = new WebSocket(target);
    socket.addEventListener("message", ({ data }) => {
      if (data === "open") active = true;
      if (data === "open" || data === "ack") {
        credit = true;
        return;
      }
      try {
        const batch = JSON.parse(data);
        if (!Array.isArray(batch) || batch.length > 128)
          throw Error("invalid input");
        for (const e of batch) event(e);
      } catch {
        socket.close();
      }
    });
    socket.addEventListener("close", () => {
      credit = false;
      release();
      if (active) setTimeout(listen, 400);
      active = false;
    });
  }
  listen();

  // Copy synchronously while the GPU swapchain still holds this frame.
  // Never stall the next tick waiting for the network or compression.
  async function send(ws: WebSocket) {
    const scale = Math.min(1, 1280 / canvas.width, 800 / canvas.height);
    const w = Math.max(1, Math.floor(canvas.width * scale));
    const h = Math.max(1, Math.floor(canvas.height * scale));
    if (output.width !== w || output.height !== h) {
      output.width = w;
      output.height = h;
    }
    ctx!.drawImage(canvas, 0, 0, w, h);
    const image = ctx!.getImageData(0, 0, w, h);
    const header = new DataView(new ArrayBuffer(12));
    header.setUint32(0, w, true);
    header.setUint32(4, h, true);
    const compressed = new Blob([image.data])
      .stream()
      .pipeThrough(new CompressionStream("deflate"));
    const body = await new Response(compressed).blob();
    if (ws.readyState === WebSocket.OPEN) ws.send(new Blob([header, body]));
  }
  return () => {
    const now = performance.now();
    if (!credit || now < next) return;
    credit = false;
    next = now + 100;
    const ws = socket;
    send(ws).catch(() => ws.close());
  };
}
