import type { RoomDefinition } from "../shared/rooms";
import {
  WV_PARITY_MAPS,
  extractValveMapTextures,
  parseWvParityOptions,
  resolveWvMapEntry,
  type WvMapEntry,
  type WvSaucePreset,
} from "./wv-parity-config";

interface WvHudSnapshot {
  map: string;
  speed: number;
  peak_speed: number;
  grounded: boolean;
  noclip: boolean;
  sauce: string;
  footbag: {
    holding: boolean;
    combo: number;
    aiming: boolean;
    parry_active: boolean;
    can_catch: boolean;
  };
  net: {
    enabled: boolean;
    connected: boolean;
    state: string;
    rtt_ms: number;
    remote_players: number;
  };
  console_tail: Array<{ channel: string; text: string; is_error: boolean }>;
}

interface WvWasmViewportInstance {
  resize(width: number, height: number): void;
  register_png_texture(name: string, bytes: Uint8Array): void;
  load_bsp(bytes: Uint8Array, unitsPerMetre: number): void;
  load_valve_map(source: string, unitsPerMetre: number): void;
  set_sauce_preset(name: string): void;
  exec_console(cmd: string): string;
  take_pending_map_request(): string | undefined;
  spawn_entity(kind: string): string;
  respawn(): void;
  look(dx: number, dy: number): void;
  step_tick(
    dt: number,
    fwd: number,
    strafe: number,
    jump: boolean,
    crouch: boolean,
    actionPrimary: boolean,
    actionParry: boolean,
  ): void;
  render(nowS: number): void;
  hud_json(): string;
  connect_net(playerName: string): void;
  push_net_frame(bytes: Uint8Array): void;
  drain_net_frames(): Uint8Array[];
  free(): void;
}

interface WvWasmModule {
  default(
    moduleOrPath?: string | URL | { module_or_path: string | URL },
  ): Promise<unknown>;
  WorldWasmViewport: {
    create(canvas: HTMLCanvasElement): Promise<WvWasmViewportInstance>;
  };
}

export async function runWvParity(opts: {
  root: HTMLElement;
  canvas: HTMLCanvasElement;
  signal: AbortSignal;
  roomDef: RoomDefinition;
}): Promise<void> {
  const { root, canvas, signal, roomDef } = opts;
  const hallStatus = root.querySelector<HTMLElement>("#status");
  const enterButton = root.querySelector<HTMLButtonElement>("#enter");
  const controlsText = root.querySelector<HTMLElement>("#controls");
  const poolControls = root.querySelector<HTMLElement>("#pool-controls");
  const chessControls = root.querySelector<HTMLElement>("#chess-controls");
  const hudDock = root.querySelector<HTMLElement>("#hud-dock");
  const authorDock = root.querySelector<HTMLElement>("#author-dock");
  if (poolControls) poolControls.hidden = true;
  if (chessControls) chessControls.hidden = true;
  if (hudDock) hudDock.hidden = true;
  if (authorDock) authorDock.hidden = true;

  const parity = parseWvParityOptions(location.search, roomDef.id);
  root.dataset.renderer = "wv";
  root.dataset.mode = "fps";
  if (hallStatus)
    hallStatus.textContent = `Initializing WebGPU (${parity.map.title})…`;
  if (controlsText) {
    controlsText.textContent =
      "Click to look · WASD move · Space jump · C crouch · Left kick/juggle · Right parry/aim · ~ console · 1/2/3 sauce";
  }

  const overlay = document.createElement("div");
  overlay.id = "wv-parity-hud";
  overlay.style.cssText =
    "position:absolute;inset:0;pointer-events:none;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#f4f4f5;z-index:20;";

  const topBar = document.createElement("div");
  topBar.style.cssText =
    "position:absolute;top:12px;left:12px;right:12px;display:flex;align-items:center;justify-content:space-between;gap:12px;";

  const statusChip = document.createElement("div");
  statusChip.id = "wv-hud-status";
  statusChip.style.cssText =
    "pointer-events:auto;background:rgba(15,17,22,0.82);border:1px solid rgba(255,255,255,0.16);border-radius:6px;padding:6px 10px;font-size:12px;line-height:1.4;backdrop-filter:blur(6px);";
  statusChip.textContent = `WebGPU · ${parity.map.title} · Loading…`;

  const actionRow = document.createElement("div");
  actionRow.style.cssText =
    "pointer-events:auto;display:flex;align-items:center;gap:8px;";

  const mapSelect = document.createElement("select");
  mapSelect.id = "wv-map-select";
  mapSelect.setAttribute("aria-label", "WebGPU parity map");
  mapSelect.style.cssText =
    "background:rgba(15,17,22,0.86);color:#f4f4f5;border:1px solid rgba(255,255,255,0.2);border-radius:6px;padding:5px 8px;font-size:12px;";
  for (const entry of WV_PARITY_MAPS) {
    const opt = document.createElement("option");
    opt.value = entry.id;
    opt.textContent = `${entry.title} (${entry.kind})`;
    if (entry.id === parity.map.id) opt.selected = true;
    mapSelect.appendChild(opt);
  }

  const sauceBtn = document.createElement("button");
  sauceBtn.type = "button";
  sauceBtn.id = "wv-sauce-toggle";
  sauceBtn.style.cssText =
    "background:rgba(15,17,22,0.86);color:#f4f4f5;border:1px solid rgba(255,255,255,0.2);border-radius:6px;padding:5px 9px;font-size:12px;cursor:pointer;";
  sauceBtn.textContent = `Sauce: ${parity.sauce}`;

  const consoleBtn = document.createElement("button");
  consoleBtn.type = "button";
  consoleBtn.id = "wv-console-toggle";
  consoleBtn.style.cssText =
    "background:rgba(15,17,22,0.86);color:#f4f4f5;border:1px solid rgba(255,255,255,0.2);border-radius:6px;padding:5px 9px;font-size:12px;cursor:pointer;";
  consoleBtn.textContent = "~ Console";

  const threeLink = document.createElement("a");
  threeLink.href = "?";
  threeLink.textContent = "Three.js";
  threeLink.style.cssText =
    "background:rgba(15,17,22,0.86);color:#a5f3fc;border:1px solid rgba(165,243,252,0.35);border-radius:6px;padding:5px 9px;font-size:12px;text-decoration:none;";

  actionRow.append(mapSelect, sauceBtn, consoleBtn, threeLink);
  topBar.append(statusChip, actionRow);

  const consolePanel = document.createElement("div");
  consolePanel.id = "wv-console-panel";
  consolePanel.hidden = true;
  consolePanel.style.cssText =
    "pointer-events:auto;position:absolute;top:52px;left:12px;right:12px;max-width:680px;background:rgba(10,12,16,0.92);border:1px solid rgba(255,255,255,0.2);border-radius:8px;padding:10px;backdrop-filter:blur(8px);";

  const consoleLog = document.createElement("pre");
  consoleLog.id = "wv-console-log";
  consoleLog.style.cssText =
    "margin:0 0 8px 0;max-height:180px;overflow:auto;font-size:11px;line-height:1.4;color:#d4d4d8;white-space:pre-wrap;";

  const consoleForm = document.createElement("form");
  consoleForm.style.cssText = "display:flex;gap:6px;";
  const consoleInput = document.createElement("input");
  consoleInput.id = "wv-console-input";
  consoleInput.type = "text";
  consoleInput.placeholder =
    "sv_cheats 1; spawn footbag; r_sauce_sky footbag_stylized";
  consoleInput.style.cssText =
    "flex:1;background:#18181b;color:#fafafa;border:1px solid rgba(255,255,255,0.2);border-radius:4px;padding:5px 8px;font-size:12px;font-family:inherit;";
  const consoleRun = document.createElement("button");
  consoleRun.type = "submit";
  consoleRun.textContent = "Run";
  consoleRun.style.cssText =
    "background:#27272a;color:#fafafa;border:1px solid rgba(255,255,255,0.2);border-radius:4px;padding:5px 10px;font-size:12px;cursor:pointer;";
  consoleForm.append(consoleInput, consoleRun);
  consolePanel.append(consoleLog, consoleForm);

  const bottomMeter = document.createElement("div");
  bottomMeter.id = "wv-hud-meter";
  bottomMeter.style.cssText =
    "position:absolute;bottom:14px;left:14px;background:rgba(15,17,22,0.78);border:1px solid rgba(255,255,255,0.14);border-radius:6px;padding:6px 10px;font-size:12px;line-height:1.4;";
  bottomMeter.textContent = "0 u/s";

  overlay.append(topBar, consolePanel, bottomMeter);
  root.appendChild(overlay);

  const cleanupFns: Array<() => void> = [
    () => {
      overlay.remove();
      delete root.dataset.renderer;
      if (hudDock) hudDock.hidden = false;
    },
  ];
  signal.addEventListener(
    "abort",
    () => {
      for (const fn of cleanupFns.toReversed()) {
        try {
          fn();
        } catch {
          // Best-effort teardown
        }
      }
    },
    { once: true },
  );

  if (!("gpu" in navigator) || !navigator.gpu) {
    statusChip.textContent =
      "WebGPU unavailable in this browser (try Chromium with WebGPU enabled)";
    if (hallStatus) hallStatus.textContent = statusChip.textContent;
    return;
  }

  const wasmModulePath = "/assets/wv-wasm/wv_wasm.js";
  const wasm = (await import(
    /* @vite-ignore */ wasmModulePath
  )) as WvWasmModule;
  if (signal.aborted) return;
  await wasm.default({ module_or_path: "/assets/wv-wasm/wv_wasm_bg.wasm" });
  if (signal.aborted) return;

  const syncCanvasResolution = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round((canvas.clientWidth || 1280) * dpr));
    const h = Math.max(1, Math.round((canvas.clientHeight || 720) * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    return { w, h };
  };
  syncCanvasResolution();

  const viewport = await wasm.WorldWasmViewport.create(canvas);
  cleanupFns.push(() => viewport.free());
  if (signal.aborted) return;

  const resizeObserver = new ResizeObserver(() => {
    const { w, h } = syncCanvasResolution();
    viewport.resize(w, h);
  });
  resizeObserver.observe(canvas);
  cleanupFns.push(() => resizeObserver.disconnect());

  const loadedTextures = new Set<string>();
  let currentSauce: WvSaucePreset = parity.sauce;

  async function loadMapEntry(
    entry: WvMapEntry,
    sauceOverride?: WvSaucePreset,
  ) {
    statusChip.textContent = `WebGPU · Loading ${entry.title}…`;
    if (entry.kind === "bsp") {
      const res = await fetch(entry.url, { signal });
      if (!res.ok) throw Error(`Failed to fetch ${entry.url}`);
      const buf = new Uint8Array(await res.arrayBuffer());
      if (signal.aborted) return;
      viewport.load_bsp(buf, entry.unitsPerMetre);
    } else {
      const res = await fetch(entry.url, { signal });
      if (!res.ok) throw Error(`Failed to fetch ${entry.url}`);
      const source = await res.text();
      if (signal.aborted) return;
      const needed = extractValveMapTextures(source).filter(
        (key) => !loadedTextures.has(key),
      );
      await Promise.all(
        needed.map(async (key) => {
          const texRes = await fetch(`/assets/footbag/textures/${key}.png`, {
            signal,
          });
          if (!texRes.ok) return;
          const bytes = new Uint8Array(await texRes.arrayBuffer());
          viewport.register_png_texture(key, bytes);
          loadedTextures.add(key);
        }),
      );
      if (signal.aborted) return;
      viewport.load_valve_map(source, entry.unitsPerMetre);
    }
    currentSauce = sauceOverride ?? entry.defaultSauce;
    viewport.set_sauce_preset(currentSauce);
    sauceBtn.textContent = `Sauce: ${currentSauce}`;
    document.title = `World (WebGPU) | ${entry.title}`;
    if (hallStatus)
      hallStatus.textContent = `WebGPU Parity · ${entry.title} (${currentSauce})`;
  }

  await loadMapEntry(parity.map, parity.sauce);
  if (signal.aborted) return;
  if (enterButton) {
    enterButton.disabled = false;
    enterButton.textContent = "Click canvas to look";
  }

  let ws: WebSocket | undefined;
  if (parity.wsUrl) {
    ws = new WebSocket(parity.wsUrl);
    ws.binaryType = "arraybuffer";
    ws.addEventListener(
      "open",
      () => {
        viewport.connect_net(parity.playerName);
      },
      { signal },
    );
    ws.addEventListener(
      "message",
      (ev) => {
        if (ev.data instanceof ArrayBuffer) {
          viewport.push_net_frame(new Uint8Array(ev.data));
        }
      },
      { signal },
    );
    cleanupFns.push(() => ws?.close());
  }

  const keys = new Set<string>();
  let actionPrimary = false;
  let actionParry = false;
  let draggingLook = false;
  let lastX = 0;
  let lastY = 0;

  const toggleConsole = (force?: boolean) => {
    const next = force ?? consolePanel.hidden;
    consolePanel.hidden = !next;
    if (next) {
      if (document.pointerLockElement === canvas) document.exitPointerLock();
      consoleInput.focus();
    }
  };

  consoleBtn.addEventListener("click", () => toggleConsole(), { signal });
  sauceBtn.addEventListener(
    "click",
    () => {
      const order: WvSaucePreset[] = ["modern", "90s", "footbag"];
      currentSauce =
        order[(order.indexOf(currentSauce) + 1) % order.length] ?? "90s";
      viewport.set_sauce_preset(currentSauce);
      sauceBtn.textContent = `Sauce: ${currentSauce}`;
    },
    { signal },
  );

  mapSelect.addEventListener(
    "change",
    () => {
      const target = resolveWvMapEntry(mapSelect.value, roomDef.id);
      void loadMapEntry(target);
    },
    { signal },
  );

  consoleForm.addEventListener(
    "submit",
    (e) => {
      e.preventDefault();
      const cmd = consoleInput.value.trim();
      if (!cmd) return;
      const output = viewport.exec_console(cmd);
      consoleInput.value = "";
      if (output) consoleLog.textContent = output;
      const mapReq = viewport.take_pending_map_request();
      if (mapReq) {
        const entry = resolveWvMapEntry(mapReq, roomDef.id);
        mapSelect.value = entry.id;
        void loadMapEntry(entry);
      }
    },
    { signal },
  );

  window.addEventListener(
    "keydown",
    (e) => {
      if (e.code === "Backquote") {
        e.preventDefault();
        e.stopImmediatePropagation();
        toggleConsole();
        return;
      }
      if (!consolePanel.hidden) return;
      if (e.code === "Digit1") {
        currentSauce = "modern";
        viewport.set_sauce_preset("modern");
        sauceBtn.textContent = "Sauce: modern";
      } else if (e.code === "Digit2") {
        currentSauce = "90s";
        viewport.set_sauce_preset("90s");
        sauceBtn.textContent = "Sauce: 90s";
      } else if (e.code === "Digit3") {
        currentSauce = "footbag";
        viewport.set_sauce_preset("footbag");
        sauceBtn.textContent = "Sauce: footbag";
      } else if (e.code === "KeyR") {
        viewport.respawn();
      } else if (e.code === "KeyE") {
        actionPrimary = true;
      } else if (e.code === "KeyQ") {
        actionParry = true;
      }
      keys.add(e.code);
    },
    { signal, capture: true },
  );

  window.addEventListener(
    "keyup",
    (e) => {
      keys.delete(e.code);
      if (e.code === "KeyE") actionPrimary = false;
      if (e.code === "KeyQ") actionParry = false;
    },
    { signal },
  );

  canvas.addEventListener("contextmenu", (e) => e.preventDefault(), { signal });

  canvas.addEventListener(
    "pointerdown",
    (e) => {
      if (!consolePanel.hidden) return;
      if (e.button === 0) {
        if (document.pointerLockElement !== canvas) {
          canvas.requestPointerLock?.();
        } else {
          actionPrimary = true;
        }
      } else if (e.button === 2) {
        if (document.pointerLockElement === canvas) {
          actionParry = true;
        } else {
          draggingLook = true;
          lastX = e.clientX;
          lastY = e.clientY;
        }
      }
    },
    { signal },
  );

  window.addEventListener(
    "pointerup",
    (e) => {
      if (e.button === 0) actionPrimary = false;
      if (e.button === 2) {
        actionParry = false;
        draggingLook = false;
      }
    },
    { signal },
  );

  window.addEventListener(
    "pointermove",
    (e) => {
      if (document.pointerLockElement === canvas) {
        viewport.look(e.movementX, e.movementY);
      } else if (draggingLook) {
        viewport.look(e.clientX - lastX, e.clientY - lastY);
        lastX = e.clientX;
        lastY = e.clientY;
      }
    },
    { signal },
  );

  enterButton?.addEventListener("click", () => canvas.requestPointerLock?.(), {
    signal,
  });

  let lastMs = performance.now();
  let hudTick = 0;
  let rafId = 0;

  const frame = (nowMs: number) => {
    if (signal.aborted) return;
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastMs) / 1000));
    lastMs = nowMs;

    const active = consolePanel.hidden;
    const fwd = active
      ? (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0) -
        (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0)
      : 0;
    const strafe = active
      ? (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0) -
        (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0)
      : 0;
    const jump = active && keys.has("Space");
    const crouch = active && (keys.has("KeyC") || keys.has("ControlLeft"));

    viewport.step_tick(
      dt,
      fwd,
      strafe,
      jump,
      crouch,
      active && actionPrimary,
      active && actionParry,
    );

    if (ws?.readyState === WebSocket.OPEN) {
      const outFrames = viewport.drain_net_frames();
      for (const f of outFrames) {
        ws.send(new Uint8Array(f));
      }
    }

    viewport.render(nowMs / 1000);

    hudTick++;
    if (hudTick % 6 === 0) {
      try {
        const snap = JSON.parse(viewport.hud_json()) as WvHudSnapshot;
        const bagLabel = snap.footbag.holding
          ? `HOLDING · x${snap.footbag.combo}${snap.footbag.aiming ? " · AIM" : ""}`
          : snap.footbag.can_catch
            ? "CATCH READY"
            : "BAG IN WORLD";
        const netLabel = snap.net.enabled
          ? ` · WS ${snap.net.state} (${snap.net.rtt_ms.toFixed(0)}ms, ${snap.net.remote_players}p)`
          : "";
        statusChip.textContent = `WebGPU · ${snap.map} · ${snap.sauce}${netLabel}`;
        bottomMeter.textContent = `${snap.speed.toFixed(0)} u/s (peak ${snap.peak_speed.toFixed(0)}) · ${bagLabel}${snap.noclip ? " · NOCLIP" : ""}`;
        if (!consolePanel.hidden && snap.console_tail.length > 0) {
          consoleLog.textContent = snap.console_tail
            .map((l) => `[${l.channel}] ${l.text}`)
            .join("\n");
        }
      } catch {
        // Ignore transient HUD JSON errors
      }
    }

    rafId = requestAnimationFrame(frame);
  };

  rafId = requestAnimationFrame(frame);
  cleanupFns.push(() => cancelAnimationFrame(rafId));
}
