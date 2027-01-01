import type { SessionExports } from "./abi.ts";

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
  core: SessionExports,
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
