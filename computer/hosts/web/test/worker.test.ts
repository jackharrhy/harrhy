import { expect, test, vi } from "vitest";

test("local routers do not allocate a room codec", async () => {
  const instances = vi.spyOn(WebAssembly, "Instance");
  try {
    const { sessionCore, packet, READ } = await import("../src/session.ts");
    const child = sessionCore();
    expect(instances).toHaveBeenCalledTimes(1);
    const sibling = sessionCore();
    expect(child.memory).not.toBe(sibling.memory);
    packet(READ);
    packet(READ);
    expect(instances).toHaveBeenCalledTimes(3);
  } finally {
    instances.mockRestore();
    vi.resetModules();
  }
});

test("panes accept power messages before the session codec loads", async () => {
  const addEventListener = vi.fn();
  vi.stubGlobal("self", { addEventListener });
  vi.doMock("../src/session.ts", () => {
    throw Error("worker requested the session codec before receiving power");
  });
  try {
    await import("../src/worker.ts");
    expect(addEventListener).toHaveBeenCalledWith(
      "message",
      expect.any(Function),
    );
  } finally {
    vi.doUnmock("../src/session.ts");
    vi.unstubAllGlobals();
  }
});
