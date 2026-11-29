export function unwrapTick32(tick: number, reference: number): number {
  assertTick32(tick, "tick");
  if (!Number.isSafeInteger(reference))
    throw new Error("tick reference must be a safe integer");
  const referenceLow = reference >>> 0;
  const difference = (tick - referenceLow) | 0;
  return reference + difference;
}

function assertTick32(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 0 || value > 0xffff_ffff)
    throw new Error(`${label} must be an unsigned 32-bit integer`);
}
