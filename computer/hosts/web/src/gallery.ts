import { boot, loadLibrary } from "./machine.ts";
import { gpuDisplay, gpuOffer, requestGpuDevice } from "./gpu.ts";
import type { HostEvent, Manifest } from "./protocol.ts";

declare const __DISPLAY_CART__: Manifest;
const manifest = __DISPLAY_CART__;
const root = document.querySelector<HTMLElement>("[data-gallery]")!;
const assetBase = new URL(root.dataset.gallery || "./", document.baseURI);
const canvas = root.querySelector("canvas")!;
const element = (id: string) => root.querySelector<HTMLElement>("#" + id)!;
const state = element("state");
const controls = root.querySelector("fieldset")!;
const scale = root.querySelector("select")!;
const level = root.querySelector("input")!;
const buttons = [...root.querySelectorAll<HTMLButtonElement>("nav button")];
const pages = [
  [
    "Frequency",
    "Two synthetic signals on a shared timebase. Adjust the frequency and freeze the traces to inspect the line edges.",
  ],
  [
    "Drive",
    "Twelve simulated channels. Raise the drive to see each segmented meter cross into the amber range.",
  ],
  [
    "Tempo",
    "Click a pad to toggle it. The amber column marks time across eight lanes and sixteen steps. This pattern is silent.",
  ],
  [
    "Feed",
    "A sample cutting path with live coordinates. The green trace follows the programmed contour at the selected feed.",
  ],
];
let page = 0,
  value = 5,
  paused = false,
  failed = false;
const queue: HostEvent[] = [];
canvas.addEventListener("pointerdown", (event) => {
  if (event.button !== 0 || controls.disabled) return;
  const rect = canvas.getBoundingClientRect();
  const x = ((event.clientX - rect.left) * canvas.width) / rect.width;
  const y = ((event.clientY - rect.top) * canvas.height) / rect.height;
  for (const kind of [1, 2])
    queue.push({
      type: "ptr",
      x,
      y,
      dx: 0,
      dy: 0,
      wx: 0,
      wy: 0,
      buttons: kind === 1 ? 1 : 0,
      kind,
    });
});
function tap(code: number) {
  for (const buttonState of [1, 0])
    queue.push({ type: "key", code, state: buttonState, mods: 0 });
}
function select() {
  page = Math.max(
    0,
    buttons.findIndex((b) => b.id === location.hash.slice(1)),
  );
  buttons.forEach((b, i) => b.setAttribute("aria-pressed", String(i === page)));
  const counter = root.querySelector(".tag span");
  if (counter) counter.textContent = "0" + (page + 1) + " / 04";
  root.querySelector("label")!.textContent = pages[page][0];
  canvas.style.cursor = page === 2 ? "pointer" : "default";
  element("note").textContent = pages[page][1];
  canvas.setAttribute(
    "aria-label",
    buttons[page].textContent!.replace(/^\d+/, ""),
  );
  tap(30 + page);
}
buttons.forEach((b) =>
  b.addEventListener("click", () => {
    location.hash = b.id;
  }),
);
window.addEventListener("hashchange", select);
select();
function adjust() {
  const next = level.valueAsNumber;
  while (value !== next) {
    tap(value < next ? 79 : 80);
    value += Math.sign(next - value);
  }
  root.querySelector("output")!.value = value + " / 10";
}
level.addEventListener("input", adjust);
adjust();
element("pause").addEventListener("click", () => {
  paused = !paused;
  tap(44);
  element("pause").textContent = paused ? "Resume" : "Pause";
});
element("reset").addEventListener("click", () => tap(21));
window.addEventListener("keydown", (e) => {
  if (
    e.target instanceof Element &&
    e.target !== document.body &&
    !root.contains(e.target)
  )
    return;
  if (
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    controls.disabled ||
    e.target === scale
  )
    return;
  if (/^[1-4]$/.test(e.key)) buttons[Number(e.key) - 1].click();
  else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    if (e.key === "ArrowRight") level.stepUp();
    else level.stepDown();
    adjust();
  } else if (e.code === "Space" && !(e.target instanceof HTMLButtonElement)) {
    if (!e.repeat) element("pause").click();
  } else return;
  e.preventDefault();
});
function fault(error: unknown) {
  failed = true;
  controls.disabled = true;
  state.textContent = "Stopped";
  delete state.dataset.live;
  element("fault").hidden = false;
  element("fault").textContent = String(error);
}
async function fetchFile(name: string) {
  const response = await fetch(new URL(name, assetBase));
  if (!response.ok) throw Error(name + " failed (" + response.status + ")");
  return response;
}
async function start() {
  const adapter = await navigator.gpu?.requestAdapter();
  const ctx = canvas.getContext("webgpu");
  if (!adapter || !ctx)
    throw Error(
      "WebGPU is unavailable. Open this page in a WebGPU browser on localhost or HTTPS.",
    );
  const device = await requestGpuDevice(adapter);
  device.addEventListener("uncapturederror", (e) => fault(e.error.message));
  void device.lost.then((info) => fault(info.message || "GPU device lost"));
  const format = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format, alphaMode: "opaque" });
  const rect = () => ({ x: 0, y: 0, w: canvas.width, h: canvas.height });
  const display = await gpuDisplay(
    device,
    format,
    async (name) => (await fetchFile(name)).text(),
    {
      ctx,
      fitImage: rect,
      presentRaw: (_w, _h, paint) => paint(rect()),
      forgetRaw: () => {},
      viewport: () => ({
        canvasW: canvas.width,
        canvasH: canvas.height,
        vpW: canvas.width,
        vpH: canvas.height,
        dpr: 1,
      }),
    },
  );
  const [bios, validator, cart] = await Promise.all(
    ["host_bios.wasm", "host_validator.wasm", manifest.cart_path].map(
      async (name) => (await fetchFile(name)).arrayBuffer(),
    ),
  );
  const library = await loadLibrary(assetBase.href);
  const machine = await boot({ bios, validator, cart, library }, manifest, {
    ...gpuOffer(device),
    dispW: canvas.width,
    dispH: canvas.height,
  });
  await display.installPrograms(machine.gpuPrograms);
  if (failed) return;
  controls.disabled = false;
  state.dataset.live = "";
  let last = 0,
    measured = 0,
    frames = 0;
  function resize() {
    const factor = Number(scale.value);
    canvas.width = 768 * factor;
    canvas.height = 384 * factor;
    element("resolution").textContent = canvas.width + " × " + canvas.height;
    queue.push({
      type: "viewport",
      w: canvas.width,
      h: canvas.height,
      dprX100: 100,
    });
  }
  resize();
  scale.addEventListener("change", resize);
  const step = (machine.dtUnits * 1000) / 300;
  function run(now: number) {
    if (failed) return;
    try {
      if (queue.length || (!paused && now - last >= step - 0.5)) {
        // Preserve the fraction of a tick on e.g. a 144 Hz monitor.
        last = now - last < step || now - last > 2 * step ? now : last + step;
        const prep = machine.tickPrepare({
          dispW: canvas.width,
          dispH: canvas.height,
          events: queue.splice(0),
        });
        if (!prep.idle) {
          if (!display.prepare(prep.creates)) {
            machine.tickDiscard();
            throw Error("GPU rejected display resources");
          }
          const frame = machine.tickCommit();
          display.drawFrame(frame);
          const count = frame.meshDraws.reduce((n, draw) => n + draw.count, 0);
          const bytes = frame.clip.reduce(
            (n, item) => n + item.bytes.length,
            0,
          );
          const status = paused ? "Held" : "Live";
          if (state.textContent !== status) state.textContent = status;
          const primitives = count.toLocaleString(),
            upload = (bytes / 1024).toFixed(1) + " KiB";
          if (element("primitives").textContent !== primitives)
            element("primitives").textContent = primitives;
          if (element("upload").textContent !== upload)
            element("upload").textContent = upload;
          frames++;
        }
      }
      if (now - measured >= 650) {
        element("rate").textContent = paused
          ? "0"
          : String(Math.round((frames * 1000) / (now - measured)));
        measured = now;
        frames = 0;
      }
      requestAnimationFrame(run);
    } catch (error) {
      fault(error);
    }
  }
  requestAnimationFrame(run);
}
start().catch(fault);
