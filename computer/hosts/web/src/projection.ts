import {
  FE_CAP_FILES,
  FE_CAP_EVENT,
  FE_CAP_HOST_INTENT,
  FE_RX_INTENT_ROUTE_OPEN,
} from "./abi.ts";
import type { SessionExports } from "./abi.ts";
import type { join } from "./session.ts";
import type {
  Frame,
  HostEvent,
  Machine,
  Manifest,
  Offer,
  ProjectedFrame,
  Tick,
} from "./protocol.ts";
import { RESTORE_ASSET, RESOURCE_REQUEST, graphMount } from "./protocol.ts";
import { boot } from "./machine.ts";

type Room = Awaited<ReturnType<typeof join>>;

// Run a second cartridge in the game worker. Only canvas data crosses the
// boundary. Local profiles, links, device requests and host intents stay out.
export class Projection {
  private desktop?: Machine;
  get compositor() {
    return this.desktop;
  }
  private board = 0;
  private w = 0;
  private h = 0;
  private density = 0;
  private focus = 0;
  private keyMods = 0;
  private events: HostEvent[] = [];
  private held = new Set<number>();
  private pendingPrograms = false;
  private cart?: ArrayBuffer;
  private core: SessionExports;
  private room: Room | null;
  private manifest: Manifest;
  private load: () => Promise<ArrayBuffer>;
  private system: {
    bios: ArrayBuffer;
    validator: ArrayBuffer;
    library?: Map<string, Uint8Array>;
  };
  private offer: Offer;
  constructor(
    core: SessionExports,
    room: Room | null,
    manifest: Manifest,
    bios: ArrayBuffer,
    validator: ArrayBuffer,
    offer: Offer,
    load: () => Promise<ArrayBuffer>,
    library?: Map<string, Uint8Array>,
  ) {
    this.core = core;
    this.room = room;
    this.manifest = manifest;
    this.system = { bios, validator, library };
    this.offer = offer;
    this.load = load;
  }

  route(tick: Tick) {
    if (!tick.events) return;
    tick.events = tick.events.filter((ev) => {
      if (
        ev.type !== "surface_state" &&
        ev.type !== "executor" &&
        !(
          ev.type === "vfs_mount" &&
          (graphMount(ev.path) ||
            ev.path === "mnt/pin/fields" ||
            ev.path === "mnt/pin/panels" ||
            ev.path === "mnt/pin/cursors")
        )
      )
        return true;
      if (this.desktop) this.events.push(ev);
      return false;
    });
    if (!this.focus) return;
    this.keyMods = tick.keyMods ?? 0;
    const { w, h } = this;
    const width = tick.dispW || w,
      height = tick.dispH || h;
    const scale = (this.focus * width) / w;
    tick.events = tick.events.filter((ev) => {
      if (
        (ev.type === "vfs_mount" && ev.path === "/mnt/pin/drop.bin") ||
        (ev.type === "intent" &&
          ev.intent === FE_RX_INTENT_ROUTE_OPEN &&
          ev.text === "/canvas/drop")
      ) {
        this.events.push(ev);
      } else if (ev.type === "ptr") {
        const x = (ev.x - width / 2) / scale + w / 2,
          y = (ev.y - height / 2) / scale + h / 2;
        this.events.push({
          ...ev,
          x,
          y,
          dx: ev.dx / scale,
          dy: ev.dy / scale,
          kind: x >= 0 && y >= 0 && x < w && y < h ? ev.kind : 4,
        });
      } else if (ev.type === "key" && ev.code !== 41) {
        if (ev.state) this.held.add(ev.code);
        else this.held.delete(ev.code);
        this.events.push(ev);
      } else if (ev.type === "text") this.events.push(ev);
      else return true;
      return false;
    });
  }

  async step(game: Frame): Promise<ProjectedFrame | null | undefined> {
    const core = this.core;
    const change = game.worldEvents.find(
      (ev) => ev.eventId === core.view_tag(),
    );
    let length = 0;
    if (change?.target) {
      const at = core.view_data(change.data.length);
      if (!at) throw Error("Missing canvas view");
      new Uint8Array(core.memory.buffer, at, change.data.length).set(
        change.data,
      );
      length = core.view_receive(change.target);
      if (length <= 0) throw Error("Invalid canvas view");
    }
    const w = core.view_width(),
      h = core.view_height(),
      density = core.view_density();
    if (change && change.target !== this.board) {
      this.events = [];
      this.held.clear();
      this.keyMods = 0;
      this.desktop = undefined;
      this.board = change.target;
      this.focus = 0;
      if (!this.board) {
        core.view_receive(0);
        return null;
      }
      this.cart ??= await this.load();
      this.desktop = await boot(
        { ...this.system, cart: this.cart },
        this.manifest,
        {
          ...this.offer,
          dispW: w,
          dispH: h,
          projected: true,
          // Resolve lazily. Session memory can grow between desktop ticks.
          readCanvas: (patch) => {
            const n = patch ? core.view_patch_size() : core.view_image_size();
            if (!n) return undefined;
            const ptr = patch ? core.view_patch() : core.view_image();
            return new Uint8Array(core.memory.buffer, ptr, n);
          },
          stageBParent: true,
          catalogCount: this.manifest.apps?.length ?? 0,
          grantedAuthority: FE_CAP_FILES | FE_CAP_EVENT | FE_CAP_HOST_INTENT,
        },
      );
      this.pendingPrograms = true;
      this.density = 0;
    }
    if (change) {
      if (w !== this.w || h !== this.h || density !== this.density) {
        this.w = w;
        this.h = h;
        this.density = density;
        this.events.push({ type: "viewport", w, h, dprX100: density });
      }
      this.events.push({
        type: "intent",
        intent: FE_RX_INTENT_ROUTE_OPEN,
        text: "/canvas/shared",
      });
    }
    // Journal catch-up ticks omit the camera. Retain focus and queued
    // input until the corresponding canvas refresh is available.
    if (!this.desktop || game.displayFocus === null) return;
    if (this.focus && !game.displayFocus) {
      this.keyMods = 0;
      for (const code of this.held)
        this.events.push({ type: "key", code, state: 0, mods: 0 });
      this.held.clear();
      this.events.push({
        type: "ptr",
        kind: 4,
        x: 0,
        y: 0,
        dx: 0,
        dy: 0,
        wx: 0,
        wy: 0,
        buttons: 0,
      });
    }
    this.focus = game.displayFocus;
    const serial = this.room?.takeReceipt(this.board);
    if (serial) {
      const bytes = new Uint8Array(4);
      new DataView(bytes.buffer).setUint32(0, serial, true);
      this.events.push({ type: "vfs_mount", path: "mnt/canvas.ack", bytes });
    }
    if (!change && serial)
      this.events.push({
        type: "intent",
        intent: FE_RX_INTENT_ROUTE_OPEN,
        text: "/canvas/shared",
      });
    const dpr = density / 100;
    const input = {
      events: this.events,
      dispW: w,
      dispH: h,
      dpr,
      keyMods: this.keyMods,
    };
    this.events = [];
    if (this.desktop.tickPrepare(input).idle) return;
    const frame = this.desktop.tickCommit({ softwareFallback: false, dpr });
    for (const event of frame.worldEvents) {
      if (
        event.eventId !== RESTORE_ASSET &&
        event.eventId !== RESOURCE_REQUEST &&
        event.target === this.board
      )
        this.room?.propose(event);
    }
    const programs = this.pendingPrograms
      ? this.desktop.gpuPrograms
      : undefined;
    this.pendingPrograms = false;
    return {
      frame,
      programs,
      w,
      h,
      dpr,
      attenuation: core.view_attenuation() >>> 0,
      sockets: Array.from({ length: core.view_sockets() }, (_, i) => ({
        name: new TextDecoder().decode(
          new Uint8Array(
            core.memory.buffer,
            core.view_socket_name(i),
            core.view_socket_length(i),
          ),
        ),
        pin: core.view_socket_pin(i) >>> 0,
        image: core.view_socket_image(i) >>> 0,
      })),
    };
  }
}
