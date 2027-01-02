import { Projection } from "./projection.ts";
import { loadSession } from "./guest.ts";
import type { join } from "./session.ts";
import type {
  Bytes,
  Frame,
  HostEvent,
  Lease,
  Machine,
  Reader,
  Request,
  Response,
} from "./protocol.ts";

declare const self: DedicatedWorkerGlobalScope;
function reply(message: Response, transfers: Transferable[] = []) {
  self.postMessage(message, transfers);
}

/*
 * worker.ts - Dedicated Terminable Web Worker for Host #5 Guest Execution
 *
 * Isolates manifest fetch, host_bios.wasm, host_validator.wasm, and guest
 * cartridge execution off the main thread so the external watchdog in host.ts
 * can terminate() hung or misbehaving guests cleanly.
 */
import { placement, inflateImage } from "./execution.ts";
import { boot, sha256Hex, MAX_FB_DATA_BYTES } from "./machine.ts";

async function fetchChecked(url: URL) {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error("fetch failed (" + res.status + "): " + url);
  return res;
}

async function fetchBytes(url: URL) {
  return (await fetchChecked(url)).arrayBuffer();
}

// fe_sys is synchronous. Keep range I/O inside the terminable worker and
// require a same-origin server that supports identity-encoded byte ranges.
// Only trusted host I/O may pause the cartridge clock.
function waiting(reason: "room" | "media" | "guest") {
  reply({ waiting: reason, session, instanceId, revocationSeq });
}
function readRange(request: XMLHttpRequest) {
  if (!shared) return request.send();
  waiting("media");
  try {
    request.send();
  } finally {
    waiting("guest");
  }
}
function mediaReader(cart: URL, base: string): Reader {
  const checked = new Set<string>();
  function checkedURL(name: string, total: bigint) {
    if (
      name !== "game.pack" &&
      name !== "system.pack" &&
      !/^[a-f0-9]{64}\.fbrom$/.test(name)
    )
      throw new Error("bad media filename");
    const url = new URL(name, name === "system.pack" ? base : cart);
    if (url.origin !== self.location.origin)
      throw new Error("foreign media origin");
    if (!checked.has(name)) {
      const head = new XMLHttpRequest();
      head.open("HEAD", url, false);
      readRange(head);
      if (
        head.status !== 200 ||
        head.responseURL !== url.href ||
        head.getResponseHeader("Accept-Ranges") !== "bytes" ||
        head.getResponseHeader("Content-Length") !== String(total)
      )
        throw new Error("media requires a seekable response");
      checked.add(name);
    }
    return url;
  }
  const reader: Reader = (name, offset, count, total) => {
    const url = checkedURL(name, total);
    const range = offset + "-" + (offset + BigInt(count) - 1n);
    const request = new XMLHttpRequest();
    request.open("GET", url, false);
    request.responseType = "arraybuffer";
    request.setRequestHeader("Range", "bytes=" + range);
    readRange(request);
    if (
      request.status !== 206 ||
      request.responseURL !== url.href ||
      request.getResponseHeader("Content-Range") !==
        "bytes " + range + "/" + total
    )
      throw new Error("incorrect cartridge media range");
    return new Uint8Array(request.response);
  };
  reader.asyncRange = async (name, offset, count, total) => {
    const url = checkedURL(name, total);
    const range = offset + "-" + (offset + BigInt(count) - 1n);
    const response = await fetch(url, {
      redirect: "error",
      mode: "same-origin",
      headers: { Range: "bytes=" + range },
    });
    if (
      response.status !== 206 ||
      response.url !== url.href ||
      response.headers.get("Content-Range") !==
        "bytes " + range + "/" + total ||
      response.headers.get("Content-Length") !== String(count)
    ) {
      await response.body?.cancel();
      throw new Error("incorrect cartridge media range");
    }
    return new Uint8Array(await response.arrayBuffer());
  };
  return reader;
}

async function watchPatch(target: Machine, url: URL, digest: string) {
  if (machine !== target) return;
  try {
    const raw = await fetchBytes(url);
    const next = await sha256Hex(raw);
    if (digest !== next && machine === target) {
      await target.stagePatch(raw);
      digest = next;
    }
  } catch (error) {
    console.warn("Asset update rejected", error);
  }
  if (machine === target) setTimeout(watchPatch, 500, target, url, digest);
}

// Only an explicitly live, read-only mount advertises updates. Static exports stay idle.
function followMount(target: Machine, url: URL, sha: string) {
  async function poll() {
    if (machine !== target) return;
    try {
      const res = await fetch(url, {
        cache: "no-store",
        headers: { "If-None-Match": '"' + sha + '"' },
      });
      if (res.status !== 304) {
        const tag = res.headers.get("ETag") || "";
        if (!res.ok || !/^"[0-9a-f]{64}"$/.test(tag))
          throw new Error("invalid live pack response");
        const len = Number(res.headers.get("Content-Length"));
        if (!Number.isSafeInteger(len) || len <= 0 || len > MAX_FB_DATA_BYTES)
          throw new Error("invalid live pack length");
        const bytes = await res.arrayBuffer();
        if (bytes.byteLength !== len) throw new Error("incomplete live pack");
        await target.replaceMount(bytes, tag.slice(1, -1));
        sha = tag.slice(1, -1);
      }
    } catch (err) {
      console.warn(
        "Live mount unavailable",
        err instanceof Error ? err.message : String(err),
      );
      setTimeout(poll, 5000);
      return;
    }
    setTimeout(poll, 750);
  }
  setTimeout(poll, 750);
}

function collectTransfers(res: Frame) {
  const list: ArrayBuffer[] = [];
  const add = (view?: ArrayBufferView | null) => {
    if (view && view.buffer instanceof ArrayBuffer) {
      list.push(view.buffer);
    }
  };
  if (res.slug) {
    add(res.slug.curvesDelta);
    for (const bytes of res.slug.fixed ?? []) add(bytes);
    add(res.slug.shapesDelta);
    add(res.slug.bandsDirDelta);
    add(res.slug.bandsPayDelta);
    add(res.slug.clips);
    add(res.slug.instances);
    for (let i = 0; i < res.slug.batches.length; i++) {
      add(res.slug.batches[i].pens);
    }
  }
  if (res.swFrame) add(res.swFrame.rgba);
  if (res.surfaceUploads) {
    for (let i = 0; i < res.surfaceUploads.length; i++)
      add(res.surfaceUploads[i].rgba);
  }
  for (const cmd of res.clip ?? []) add(cmd.bytes);
  if (res.rgbaUploads) {
    for (let i = 0; i < res.rgbaUploads.length; i++)
      add(res.rgbaUploads[i].rgba);
  }
  if (res.indexedUploads) {
    for (let i = 0; i < res.indexedUploads.length; i++) {
      add(res.indexedUploads[i].palette);
      add(res.indexedUploads[i].indices);
    }
  }
  if (res.audioChunks) {
    for (let i = 0; i < res.audioChunks.length; i++)
      add(res.audioChunks[i].samples);
  }
  if (res.intents) {
    for (let i = 0; i < res.intents.length; i++) add(res.intents[i].svg);
  }
  return list;
}

// A display peer never chooses a file, a cart or a recipient. The signed-in
// operator selects its slot before boot. One credit permits one complete image.
function openSurface(base: string, id: string) {
  if (!/^[a-z0-9_]{1,16}$/.test(id)) throw Error("invalid surface binding");
  const url = new URL("surface/" + id, base);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(url);
  socket.binaryType = "arraybuffer";
  let frame: Bytes | null = null;
  let receiving = false;
  let size: Extract<HostEvent, { type: "viewport" }> | null = null;
  let width = 0,
    height = 0;
  let failed = false;
  function fail(reason: string) {
    if (failed) return;
    failed = true;
    socket.close();
    reply({ error: reason, session, instanceId, revocationSeq });
  }
  socket.addEventListener("close", () => fail("display disconnected"));
  socket.addEventListener("error", () => fail("display unavailable"));
  socket.addEventListener("open", () => {
    if (size) socket.send(JSON.stringify([size]));
  });
  socket.addEventListener("message", async ({ data }) => {
    try {
      if (
        receiving ||
        frame ||
        !(data instanceof ArrayBuffer) ||
        data.byteLength <= 12 ||
        data.byteLength > 4194304
      )
        throw Error("bad surface record");
      receiving = true;
      const v = new DataView(data);
      const w = v.getUint32(0, true),
        h = v.getUint32(4, true);
      if (!w || !h || w > 1280 || h > 800 || v.getUint32(8, true))
        throw Error("invalid extent");
      frame = await inflateImage(new Uint8Array(data, 12), w, h);
      receiving = false;
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err));
    }
  });
  return {
    poll(events: HostEvent[]) {
      const batch = [];
      for (const e of events) {
        if (e.type === "viewport") size = e;
        if (e.type === "ptr" && size && width) {
          batch.push({
            ...e,
            x: (e.x * width) / size.w,
            y: (e.y * height) / size.h,
          });
        } else if (["key", "text", "viewport"].includes(e.type)) batch.push(e);
      }
      if (socket.readyState === WebSocket.OPEN) {
        if (socket.bufferedAmount > 65536) throw Error("display input stalled");
        if (batch.length) socket.send(JSON.stringify(batch));
        if (frame) socket.send("ack");
      }
      const lease = frame;
      if (lease) {
        const view = new DataView(lease.buffer);
        width = view.getUint32(0, true);
        height = view.getUint32(4, true);
      }
      frame = null;
      return lease;
    },
  };
}
let surface: ReturnType<typeof openSurface> | null = null;
let execution: ReturnType<typeof placement> | null = null;

let projection: Projection | undefined;
let machine: Machine | null = null;
let shared: Awaited<ReturnType<typeof join>> | null = null;
let session = 0;
let instanceId = 0;
let revocationSeq = 0;
let frameSeq = 0;
let hasDSP = false;
let fieldBytes = 0;
let lastFields: number[] | undefined;
let isCamera = false;
let outputsBento = false,
  receivesBento = false,
  sentRevision = 0,
  savedDocument = 0;
let parkable = false,
  savePatch = false,
  nextCheckpoint = 0;
let savedControls: number[] | undefined;
let pendingPrepare: {
  frameSeq: number;
  softwareFallback: boolean;
  dpr: number;
} | null = null;

function tagMatches(data: Lease) {
  return (
    data.session >>> 0 === session &&
    data.instanceId >>> 0 === instanceId &&
    data.revocationSeq >>> 0 === revocationSeq
  );
}

async function receive({ data }: MessageEvent<Lease & Request>) {
  try {
    if (!data || typeof data !== "object") return;

    if (data.power) {
      execution?.close();
      execution = null;
      session = data.session >>> 0 || 1;
      instanceId = data.instanceId >>> 0 || 0;
      revocationSeq = data.revocationSeq >>> 0 || 0;
      frameSeq = 0;
      pendingPrepare = null;

      const assetBase =
        data.assetBase || new URL("./", self.location.href).href;
      let manifest = data.manifest || null;
      if (!manifest) {
        let manifestRel = "boot.json";
        if (typeof data.cartParam === "string" && data.cartParam.length > 0) {
          if (!/^[a-z0-9_]+$/.test(data.cartParam)) {
            throw new Error("invalid ?cart= query parameter");
          }
          manifestRel = "boot.json?cart=" + encodeURIComponent(data.cartParam);
        }
        manifest = await (
          await fetchChecked(new URL(manifestRel, assetBase))
        ).json();
      }
      if (data.roomDesktop) {
        const room = manifest;
        if (!room?.desktop?.apps || room.desktop.cart_path !== "stitch.wasm")
          throw Error("Missing room desktop");
        manifest = {
          ...room.desktop,
          apps: room.desktop.apps.map((app) =>
            app.cart_path === "game.wasm"
              ? {
                  ...app,
                  index_sha256: room.index_sha256,
                  release_sha256: room.release_sha256,
                }
              : app,
          ),
        };
      }
      if (
        !manifest ||
        typeof manifest.cart_path !== "string" ||
        !/^(?:apps\/)?[a-z0-9_]+\.wasm$/.test(manifest.cart_path)
      ) {
        throw new Error("cart_path rejected by Host #5 allowlist");
      }

      const fetches: [
        Promise<ArrayBuffer>,
        Promise<ArrayBuffer>,
        Promise<ArrayBuffer>,
        Promise<ArrayBuffer | null>,
        Promise<ArrayBuffer | undefined>,
      ] = [
        fetchBytes(new URL("host_bios.wasm", assetBase)),
        fetchBytes(new URL("host_validator.wasm", assetBase)),
        fetchBytes(new URL(manifest.cart_path, assetBase)),
        manifest.index_sha256 === undefined
          ? Promise.resolve(null)
          : fetchBytes(new URL("game.index", assetBase)),
        Promise.resolve(undefined),
      ];
      let liveUrl: URL | null = null;
      if (manifest.pack_path) {
        if (
          typeof manifest.pack_path !== "string" ||
          !/^(?:apps\/)?[a-zA-Z0-9._-]+$/.test(manifest.pack_path)
        ) {
          throw new Error("pack_path rejected by Host #5 allowlist");
        }
        const url = new URL(manifest.pack_path, assetBase);
        fetches[4] = fetchChecked(url).then((res) => {
          if (res.headers.get("X-Footbag-Live") === "1") liveUrl = url;
          return res.arrayBuffer();
        });
      }

      const apps = (manifest.apps ?? []).map((app) => {
        if (!app.workspace?.length || manifest.cart_path !== "stitch.wasm")
          return app;
        return { ...app, projection: { ...manifest, apps: app.workspace } };
      });
      hasDSP = !!data.dsp;
      fieldBytes = data.projectFields ? (manifest?.cart_bytes ?? 0) : 0;
      lastFields = undefined;
      outputsBento = !!data.bentoOutput;
      receivesBento = !!data.bentoInput;
      sentRevision = 0;
      savedDocument = 0;
      isCamera = manifest.cart_path === "apps/camera.wasm";
      const stageBParent = data.stageBParent && apps.length > 0;
      const patchUrl =
        data.watchPatch &&
        !data.invite &&
        !data.hostedRoom &&
        manifest.index_sha256 &&
        new URL("game.patch", assetBase);
      const patch = patchUrl ? await fetchBytes(patchUrl) : null;
      const [bios, validator, cart, index, pack] = await Promise.all(fetches);
      const screen = data.hasWebGpu && manifest.projection;
      if (data.invite || data.hostedRoom) {
        if (stageBParent || manifest.cart_path !== "game.wasm")
          throw Error("Expected the game client");
        const { join } = await loadSession();
        shared = await join(
          data.invite || "",
          manifest.release_sha256 ?? manifest.cart_sha256,
          data.hostedRoom,
          data.reservation,
        );
        manifest.launch = shared.launch;
        if (shared.room) manifest.start_map = shared.room;
      }
      projection = undefined;
      if (screen) {
        if (screen.cart_path !== "stitch.wasm")
          throw Error("Invalid desktop cartridge");
        const { sessionCore } = await loadSession();
        const { gpuFeatures, textureEdge, storageBytes, deviceProfile } = data;
        projection = new Projection(
          shared?.core ?? sessionCore(),
          shared,
          screen,
          bios,
          validator,
          { gpuFeatures, textureEdge, storageBytes, deviceProfile },
          () => fetchBytes(new URL("stitch.wasm", assetBase)),
          data.library,
        );
      }
      // The main thread owns origin storage. A game, joined session or a
      // remote execution grant never restores a private desktop record.
      savePatch =
        !!data.localProfile && !shared && (stageBParent || !!data.localPanel);
      parkable = !!data.parkable;
      const state = savePatch || parkable ? data.panelState : undefined;
      const mounts = shared
        ? { document: shared.document, preview: shared.preview }
        : {};
      machine = await boot(
        {
          bios,
          validator,
          cart,
          index,
          patch,
          pack: pack || null,
          library: data.library,
          ...mounts,
        },
        manifest,
        {
          resume: state ? { slab: state, nextTick: 0 } : undefined,
          readMedia: mediaReader(
            new URL(manifest.cart_path, assetBase),
            assetBase,
          ),
          onPost: (rgba, evt) => {
            reply(
              {
                post: true,
                evt,
                rgba: rgba.buffer,
                session,
                instanceId,
                revocationSeq,
              },
              [rgba.buffer],
            );
          },
          slowBoot: data.slowBoot,
          delayMs: data.delayMs,
          hasWebGpu: data.hasWebGpu,
          gpuFeatures: data.gpuFeatures,
          textureEdge: data.textureEdge,
          storageBytes: data.storageBytes,
          deviceProfile: data.deviceProfile,
          useP3: data.useP3,
          dispW: data.dispW,
          dispH: data.dispH,
          stageBParent,
          catalogCount: apps.length,
          workstation: !!projection,
          grantedAuthority:
            shared || projection ? 8 | 4 : data.grantedAuthority,
          initialThemeBytes: data.initialThemeBytes ?? undefined,
        },
      );

      if (
        data.movable &&
        !shared &&
        !stageBParent &&
        !pack &&
        !patch &&
        !data.surface &&
        !hasDSP
      ) {
        const options = {
          library: data.library,
          readMedia: mediaReader(
            new URL(manifest.cart_path, assetBase),
            assetBase,
          ),
          dispW: data.dispW,
          dispH: data.dispH,
          hasWebGpu: data.hasWebGpu,
          gpuFeatures: data.gpuFeatures,
          textureEdge: data.textureEdge,
          storageBytes: data.storageBytes,
          deviceProfile: data.deviceProfile,
          grantedAuthority: 8,
        };
        execution = placement(machine, manifest, options, (resume) =>
          boot(
            { bios, validator, cart, index, library: data.library },
            manifest,
            {
              ...options,
              resume,
            },
          ),
        );
      }
      if (data.surface) surface = openSurface(assetBase, data.surface);
      if (patchUrl && patch)
        setTimeout(watchPatch, 500, machine, patchUrl, await sha256Hex(patch));
      if (liveUrl && !stageBParent)
        followMount(machine, liveUrl, manifest.pack_sha256!);
      const earshot = shared?.earshot;
      const resources = screen ? shared?.resources : undefined;
      reply(
        {
          ready: true,
          processorData: hasDSP ? machine.dspData : undefined,
          processor:
            hasDSP && machine.dsp
              ? await WebAssembly.compile(machine.dsp)
              : undefined,
          earshot,
          resources,
          session,
          instanceId,
          revocationSeq,
          steps: machine.steps,
          reads: machine.reads,
          dtUnits: machine.dtUnits,
          maxFileBytes: machine.maxFileBytes,
          basePath: machine.basePath,
          useRxRing: machine.useRxRing,
          provFeatures: machine.provFeatures,
          provCoproc: machine.provCoproc,
          gpuPrograms: machine.gpuPrograms,
          meshSources: receivesBento ? machine.meshSources() : undefined,
          stageBParent,
          wall: !!screen,
          apps: screen ? (screen.apps ?? []) : stageBParent ? apps : [],
        },
        [
          ...(earshot ? [earshot.port] : []),
          ...(resources ? [resources.readable, resources.writable] : []),
          ...(resources?.audio
            ? [resources.audio.readable, resources.audio.writable]
            : []),
        ],
      );
      return;
    }

    if (data.nickname) {
      if (tagMatches(data)) shared?.rename(data.nickname);
      return;
    }
    if (data.pick) {
      if (!tagMatches(data)) return;
      const [token, handle, epoch, u, v, kind] = data.pick;
      const pin = machine?.pickInput(u, v, kind) ?? 0;
      reply({
        session,
        instanceId,
        revocationSeq,
        picked: [token, handle, epoch, pin],
      });
      return;
    }

    if (data.save) {
      if (!tagMatches(data)) return;
      const bytes = execution ? execution.checkpoint() : machine?.checkpoint();
      reply(
        {
          saved: true,
          session,
          instanceId,
          revocationSeq,
          bytes: bytes ? bytes.buffer : null,
        },
        bytes ? [bytes.buffer] : [],
      );
      return;
    }

    if (data.move) {
      if (!tagMatches(data)) return;
      if (pendingPrepare || !execution)
        throw Error("move outside committed boundary");
      const moved = await execution.move(data.move.to, data.move.grant);
      if (!tagMatches(data)) return;
      machine = execution.machine;
      reply({ moved, session, instanceId, revocationSeq });
      return;
    }
    if (data.ack) {
      if (
        !machine ||
        !pendingPrepare ||
        !tagMatches(data) ||
        data.frameSeq >>> 0 !== pendingPrepare.frameSeq
      ) {
        return;
      }
      const pp = pendingPrepare;
      pendingPrepare = null;
      if (data.accept) {
        const res = machine.tickCommit({
          softwareFallback: pp.softwareFallback,
          dpr: pp.dpr,
        });
        execution?.commit();
        if (shared) {
          await shared.verify(res);
          const trip = shared.takeTrip();
          if (trip) reply({ trip, session, instanceId, revocationSeq });
        }
        let checkpoint: Uint8Array<ArrayBuffer> | undefined;
        let fields: number[] | undefined;
        if (fieldBytes) {
          const read = (i: number) => machine!.pickInput(0x31444c46, i, 1);
          const count = read(0);
          if (count * 20 > fieldBytes) throw new Error("Invalid field table");
          const next = Array.from({ length: count * 5 }, (_, i) => read(i + 1));
          if (
            next.length !== lastFields?.length ||
            next.some((v, i) => v !== lastFields?.[i])
          ) {
            fields = lastFields = next;
          }
        }
        const controls = hasDSP
          ? Array.from({ length: 5 }, (_, i) =>
              machine!.pickInput(0x31505344, i, 1),
            )
          : undefined;
        // An idle instrument may park before the next periodic checkpoint.
        const changed = controls?.some(
          (word, i) => word !== savedControls?.[i],
        );
        const bentoRevision = outputsBento
          ? machine!.pickInput(0x31544e42, 0, 1)
          : 0;
        const published =
          bentoRevision && bentoRevision !== sentRevision
            ? machine.editorOutput()
            : undefined;
        if (published) sentRevision = bentoRevision;
        // A scratch buffer or preference edit is saved without sending shader code.
        const documentRevision =
          savePatch && outputsBento ? machine!.pickInput(0x31544e42, 2, 1) : 0;
        if (
          (documentRevision && documentRevision !== savedDocument) ||
          (parkable && changed) ||
          (savePatch && (changed || performance.now() >= nextCheckpoint)) ||
          (changed && controls && controls[0]! & 0x80000000)
        ) {
          checkpoint =
            (execution ? execution.checkpoint() : machine.checkpoint()) ??
            undefined;
          if (checkpoint) {
            savedControls = controls;
            savedDocument = documentRevision;
          }
          nextCheckpoint = performance.now() + 500;
        }
        const projected = await projection?.step(res);
        const transfers = collectTransfers(res);
        if (projected) transfers.push(...collectTransfers(projected.frame));
        reply(
          {
            frame: res,
            projected,
            checkpoint,
            bento: published && { revision: bentoRevision, bytes: published },
            programId: receivesBento
              ? machine!.pickInput(0x31544e42, 1, 1) || 1
              : undefined,
            controls,
            fields,
            camera: isCamera && !!machine!.pickInput(0x31444956, 0, 1),
            replaying: shared?.replaying ?? false,
            roomOrigin: shared?.roomOrigin,
            entityTicks: shared?.entityTicks,
            session,
            instanceId,
            revocationSeq,
            frameSeq: pp.frameSeq,
          },
          transfers,
        );
      } else {
        machine.tickDiscard();
        if (execution?.remote) {
          await execution.discard();
          if (!tagMatches(data)) return;
          machine = execution.machine;
          reply({ recovered: true, session, instanceId, revocationSeq });
        }
        reply({
          discarded: true,
          session,
          instanceId,
          revocationSeq,
          frameSeq: pp.frameSeq,
        });
      }
      return;
    }

    if (data.download) {
      if (machine && tagMatches(data)) machine.completeDownload(data.download);
      return;
    }
    if (data.tick) {
      if (!machine) throw new Error("tick before boot complete");
      if (!tagMatches(data)) return;
      if (pendingPrepare) {
        throw new Error("tick received while prepare ack is still pending");
      }
      if (Array.isArray(data.importUpdates)) {
        for (let i = 0; i < data.importUpdates.length; i++) {
          const u = data.importUpdates[i];
          const parent = projection ? projection.compositor : machine;
          if (!parent) continue;
          if (u.clearPrev) {
            parent.clearImportPrev(u.port);
          } else {
            parent.setImportSurface(
              u.port,
              u.handle,
              u.epoch,
              u.w,
              u.h,
              u.present,
              u.rgba,
            );
          }
        }
      }
      projection?.route(data.tick);
      if (surface) data.tick.scanout = surface.poll(data.tick.events || []);
      if (shared) {
        // Avoid two additional messages per frame when input is already buffered.
        let stalled = false;
        const timer = setTimeout(() => {
          stalled = true;
          waiting("room");
        }, 100);
        try {
          data.tick.events = await shared.input(
            data.tick.events || [],
            machine.dtUnits,
          );
        } finally {
          clearTimeout(timer);
          if (stalled) waiting("guest");
        }
        for (const event of data.tick.events)
          if (
            event.type === "vfs_mount" &&
            event.path === "mnt/net/presence" &&
            event.bytes
          )
            reply({
              present: event.bytes,
              names: shared.names,
              session,
              instanceId,
              revocationSeq,
            });
      }
      const wasRemote = execution?.remote;
      const prep =
        execution && wasRemote
          ? await execution.prepare(data.tick)
          : machine.tickPrepare(data.tick);
      if (!prep || !tagMatches(data)) return;
      if (execution && wasRemote && !execution.remote) {
        machine = execution.machine;
        reply({ recovered: true, session, instanceId, revocationSeq });
      }
      if (prep.idle) {
        reply({ idle: true, session, instanceId, revocationSeq });
        return;
      }
      frameSeq = frameSeq === 0xffffffff ? 1 : (frameSeq + 1) >>> 0;
      pendingPrepare = {
        frameSeq,
        softwareFallback: Boolean(data.tick.softwareFallback),
        dpr: data.tick.dpr || 1,
      };
      reply({
        prepare: {
          session,
          instanceId,
          revocationSeq,
          frameSeq,
          creates: prep.creates,
        },
        session,
        instanceId,
        revocationSeq,
        frameSeq,
      });
    }
  } catch (err) {
    pendingPrepare = null;
    reply({
      error: err instanceof Error ? err.message : String(err),
      session,
      instanceId,
      revocationSeq,
    });
  }
}

self.addEventListener("message", receive);
