import type { BiosExports } from "./abi.ts";

export type ResourcePort = Pick<
  BiosExports,
  "memory" | Extract<keyof BiosExports, `guest_${string}`>
>;

// The session module awaits a Wasm codec. Workers must register their
// handlers before loading it or they can miss the first power message.
export function loadSession(): Promise<typeof import("./session.ts")> {
  const source = new URL(import.meta.url).pathname.endsWith(".ts");
  const url = source ? "./session.ts" : "./session.js";
  return import(/* @vite-ignore */ url);
}

// Refresh the view after each call. Both allocation and dispatch can grow
// host memory. The guest never sees an address in that memory.
export function guestCall(
  core: ResourcePort,
  scope: number,
  request: Uint8Array,
  response: Uint8Array,
) {
  const ptr = core.guest_buffer(request.length + response.length);
  if (!ptr) return -2;
  new Uint8Array(core.memory.buffer, ptr, request.length).set(request);
  const n = core.guest_call(scope, request.length, response.length);
  if (n > response.length) return -1;
  if (n > 0)
    response.set(new Uint8Array(core.memory.buffer, ptr + request.length, n));
  return n;
}

export function provide(
  core: ResourcePort,
  name: Uint8Array,
  rights: 0 | 1 | 2,
  data?: Uint8Array,
) {
  const ptr = core.guest_buffer(name.length + (data?.length ?? 0));
  if (!ptr) return false;
  const memory = new Uint8Array(core.memory.buffer);
  memory.set(name, ptr);
  if (data) memory.set(data, ptr + name.length);
  return !!core.guest_provide(name.length, rights);
}

export function output(core: ResourcePort, name: Uint8Array) {
  const ptr = core.guest_buffer(name.length);
  if (!ptr) return;
  new Uint8Array(core.memory.buffer, ptr, name.length).set(name);
  const n = core.guest_output();
  if (n < 0) return;
  if (!n) return new Uint8Array();
  const at = core.guest_buffer(n);
  return new Uint8Array(core.memory.buffer, at, n).slice();
}
