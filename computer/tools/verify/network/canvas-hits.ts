import type { Page } from "playwright-core";

export type Hit = {
  k: number;
  a: number;
  b: number;
  id: number;
  x: number;
  y: number;
};

type Wall = {
  workstation: {
    hits: Hit[];
    width: number;
    layout: number[];
  };
};

// Stitch reports hit regions in desktop units. The camera centres that
// desktop in the viewport and scales it to the current display density.
export async function hit(
  p: Page,
  kind: number,
  node?: number,
  pin?: number,
  minY?: number,
) {
  const result = await p.waitForFunction(
    ([k, a, b, min]) => {
      const { hits, width, layout } = (window as unknown as Wall).workstation;
      const h = hits?.find(
        (s) =>
          s.k === k && (a == null || s.a === a) && (b == null || s.b === b),
      );
      if (!h) return null;
      const scale = width / layout[0];
      const y = innerHeight / 2 + (h.y - layout[1] / 2) * scale;
      if (min != null && y <= min) return null;
      return {
        ...h,
        x: innerWidth / 2 + (h.x - layout[0] / 2) * scale,
        y,
      };
    },
    [kind, node, pin, minY],
    { timeout: 4500 },
  );
  return (await result.jsonValue())!;
}

export async function click(p: Page, k: number, a?: number, b?: number) {
  const h = await hit(p, k, a, b);
  await p.mouse.click(h.x, h.y, { delay: 120 });
  await p.waitForTimeout(350);
}

export async function wire(p: Page, src: Hit, dst: Hit) {
  await p.mouse.move(src.x, src.y);
  await p.mouse.down();
  await p.waitForTimeout(125);
  await p.mouse.move(dst.x, dst.y, { steps: 18 });
  await p.waitForTimeout(160);
  await p.mouse.up();
  await p.waitForTimeout(450);
}
