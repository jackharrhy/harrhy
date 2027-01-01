import type { SessionExports } from "./abi.ts";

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
