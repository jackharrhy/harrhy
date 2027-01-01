import { expect, test, vi } from "vitest";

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
