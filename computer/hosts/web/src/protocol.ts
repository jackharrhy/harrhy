import type { boot } from "./machine.ts";

export type Bytes = Uint8Array<ArrayBuffer>;
export type Binary = ArrayBuffer | Bytes;
export type Program = { label: string; code: string; inputs: number };
export type Machine = Awaited<ReturnType<typeof boot>>;
export type Frame = ReturnType<Machine["tickCommit"]>;
export type Surface = { handle: number; w: number; h: number };
export type ImageData8 = { w: number; h: number; rgba: Bytes };
export type Readback = { tag: number; ticket: number; bytes: Bytes | null };
export type Submitted = (send: (download: Readback) => void) => Promise<void>;
export type Pointer = {
  type: "ptr";
  x: number;
  y: number;
  dx: number;
  dy: number;
  wx: number;
  wy: number;
  wheelMods?: number;
  buttons: number;
  kind: number;
};
export type HostEvent = { subtickUs?: number } & (
  | Pointer
  | { type: "key"; code: number; state: number; mods: number }
  | { type: "text"; text: string }
  | { type: "viewport"; w: number; h: number; dprX100: number }
  | { type: "intent"; intent: number; bytes?: Bytes; text?: string }
  | {
      type: "midi";
      portId: number;
      wordCount: number;
      w0: number;
      w1: number;
      w2: number;
      w3: number;
    }
  | ({
      type: "surface_state";
      port: number;
      state: number;
      epoch: number;
      appIdx: number;
      flags: number;
    } & Surface)
  | { type: "executor"; label: string; id: number; mask: number }
  | {
      type: "app_catalog";
      appIdx: number;
      title: string;
      id: string;
      totalApps: number;
      category: number;
      defW: number;
      defH: number;
      flags: number;
    }
  | { type: "launch_req"; appIdx: number; execIdx: number; flags: number }
  | { type: "document_receipt"; preview: Bytes | null; saved: boolean }
  | { type: "vfs_mount"; path: string; bytes: Bytes | null }
);
export type Tick = {
  dispW?: number;
  dispH?: number;
  events?: HostEvent[];
  scanout?: Bytes | null;
  buttons?: number;
  dropped?: number;
  keyMods?: number;
  moveFwd?: number;
  moveRight?: number;
  lookYaw?: number;
  lookPitch?: number;
  softwareFallback?: boolean;
  dpr?: number;
};
export type ExecutorGrant = {
  library: number[];
  host: string;
  id: string;
  origin: string;
  port: number;
  digest: number[];
  ticket: number[];
  certificate: number[];
};
export type Manifest = {
  id: string;
  cart_path: string;
  cart_sha256: string;
  cart_bytes: number;
  cart_crc32: number;
  rom_bytes?: number;
  rom_crc32?: number;
  index_sha256?: string;
  release_sha256?: string;
  pack_path?: string;
  pack_bytes?: number;
  pack_sha256?: string;
  base_path?: string;
  inputs?: string;
  start_map?: string;
  launch?: Bytes;
  projection?: Manifest;
  desktop?: Manifest;
  apps?: App[];
  default_w?: number;
  default_h?: number;
};
export type App = Manifest & {
  workspace?: App[];
  title: string;
  flags: number;
  default_w: number;
  default_h: number;
  category: number;
  surface?: string;
  payload?: number;
};
export type Resume = { slab: Bytes; nextTick: number; sequence?: number };
export type Files = {
  library?: Map<string, Uint8Array>;
  bios: ArrayBuffer;
  validator: ArrayBuffer;
  cart: ArrayBuffer;
  index?: ArrayBuffer | null;
  pack?: ArrayBuffer | null;
  patch?: ArrayBuffer | null;
  document?: Bytes;
  preview?: Bytes;
};
export type Reader = {
  (file: string, at: bigint, count: number, total: bigint): Bytes;
  asyncRange?(
    file: string,
    at: bigint,
    count: number,
    total: bigint,
  ): Promise<Bytes>;
};
export type Offer = {
  gpuFeatures?: number;
  textureEdge?: number;
  storageBytes?: number;
  deviceProfile?: number[];
};
export type BootOptions = Offer & {
  onSyscall?: (op: number, request: DataView, capacity: number) => void;
  onPost?: (bytes: Bytes, stage: number) => void;
  slowBoot?: boolean;
  delayMs?: number;
  useP3?: boolean;
  hasWebGpu?: boolean;
  dispW?: number;
  dispH?: number;
  assetKiB?: number;
  ramPages?: number;
  captureTx?: boolean;
  stageBParent?: boolean;
  workstation?: boolean;
  projected?: boolean;
  readCanvas?: (patch: boolean) => Bytes | undefined;
  catalogCount?: number;
  grantedAuthority?: number;
  readMedia?: Reader;
  initialThemeBytes?: Bytes;
  resume?: Resume;
};
export type View = {
  viewport: number[] | null;
  scissor: number[] | null;
  lo: number;
  hi: number;
  state?: {
    pipeline: Bytes;
    reference: number;
    clearStencil: number;
    clearDepth: number;
    constant: number[];
    clear: number;
  };
};
export type Run = {
  program: number;
  indirect: boolean;
  samplers: number[];
  inputs: number[];
  args: number[];
  range?: number[];
  groups?: number[];
  geometry?: number[];
  primitive?: number;
  repeat?: number;
};
export type MeshDraw = {
  view: View | null;
  run: Run | null;
  sceneLighting: number[];
  indices: { offset: number; size: number; width: number } | null;
  meshId: number;
  texId: number;
  flags: number;
  layerMask: number;
  count: number;
  instances: Bytes;
};

// Root and pane workers use the same lease protocol. A stale reply may arrive
// after a port has been revoked and reused by another machine.
export type Lease = {
  session: number;
  instanceId: number;
  revocationSeq: number;
};
export type Update =
  | { port: number; clearPrev: true }
  | ({
      port: number;
      clearPrev?: false;
      epoch: number;
      present: boolean;
      rgba?: Bytes | null;
    } & Surface);
type Power = Offer & {
  power: true;
  dsp?: boolean;
  projectFields?: boolean;
  localPanel?: boolean;
  parkable?: boolean;
  bentoOutput?: boolean;
  bentoInput?: boolean;
  localProfile?: string;
  panelState?: Bytes;
  manifest?: Manifest;
  assetBase: string;
  library?: Map<string, Uint8Array>;
  invite?: string;
  roomDesktop?: boolean;
  hostedRoom?: string;
  reservation?: string;
  cartParam?: string;
  watchPatch?: boolean;
  stageBParent: boolean;
  slowBoot: boolean;
  delayMs: number;
  hasWebGpu: boolean;
  useP3: boolean;
  dispW: number;
  dispH: number;
  grantedAuthority?: number;
  initialThemeBytes?: Bytes | null;
  surface?: string;
  movable?: boolean;
};
// The existing wire tags are property names. Exclude other tags in each variant.
type Keys<T> = T extends unknown ? keyof T : never;
type Exclusive<T, K extends PropertyKey = Keys<T>> = T extends unknown
  ? T & Partial<Record<Exclude<K, keyof T>, never>>
  : never;
export type Request = Exclusive<
  | Power
  | { nickname: string }
  | { pick: number[] }
  | { save: true }
  | { move: { to: number; grant?: ExecutorGrant } }
  | { ack: true; accept: boolean; frameSeq: number }
  | { download: Readback }
  | { tick: Tick; importUpdates?: Update[] }
>;
export type Response = Lease &
  Exclusive<
    | { error: string }
    | { recovered: true }
    | { present: Uint8Array; names: Uint8Array }
    | { trip: { room?: string; reservation?: string; error?: string } }
    | { post: true; evt: number; rgba: ArrayBuffer }
    | {
        ready: true;
        processor?: WebAssembly.Module;
        processorData?: Uint8Array;
        resources?: import("./transport.ts").MediaPipe;
        earshot?: { player: number; editor: boolean; port: MessagePort };
        steps: number;
        reads: number;
        dtUnits: number;
        maxFileBytes: number;
        basePath: string;
        useRxRing: boolean;
        provFeatures: number;
        provCoproc: number;
        gpuPrograms: Program[];
        meshSources?: (Bytes | undefined)[];
        wall?: boolean;
        stageBParent: boolean;
        apps: App[];
      }
    | { picked: number[] }
    | { saved: true; bytes: ArrayBuffer | null }
    | {
        moved: {
          ok: boolean;
          owner: number;
          nextTick?: number;
          bytes?: number;
          sha?: string;
        };
      }
    | {
        checkpoint?: Bytes;
        bento?: { revision: number; bytes: Bytes };
        programId?: number;
        camera?: boolean;
        controls?: number[];
        fields?: number[];
        projected?: ProjectedFrame | null;
        frame: Frame;
        replaying: boolean;
        roomOrigin?: number;
        entityTicks?: number;
        frameSeq: number;
      }
    | { discarded: true; frameSeq: number }
    | { waiting: "room" | "media" | "guest" }
    | { idle: true }
    | {
        prepare: Lease & { frameSeq: number; creates: Surface[] };
        frameSeq: number;
      }
  >;

export type ProjectedFrame = {
  attenuation: number;
  sockets: { name: string; pin: number; image: number }[];
  w: number;
  h: number;
  dpr: number;
  frame: Frame;
  programs?: Program[];
};

export function catalogEvents(appCatalog: App[]) {
  const events: HostEvent[] = [];
  for (let i = 0; i < appCatalog.length; i++) {
    const a = appCatalog[i];
    events.push({
      type: "app_catalog",
      appIdx: i,
      totalApps: appCatalog.length,
      category: a.category >>> 0,
      defW: a.default_w >>> 0,
      defH: a.default_h >>> 0,
      flags: a.flags >>> 0,
      title: a.title || a.id,
      id: a.id || "app_" + i,
    });
  }
  return events;
}

// Local desktop event, addressed to a live pane generation.
export const RESTORE_ASSET = 0x31415343;
export const RESOURCE_REQUEST = 0x31525343;
export const graphMount = (path: string) =>
  path === "sys/graph" || path === "sys/namespace" || path === "sys/reply";
