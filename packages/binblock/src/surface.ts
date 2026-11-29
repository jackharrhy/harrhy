export type Rgba = readonly [r: number, g: number, b: number, a: number];

export type AlphaMetric = "x" | "y" | "euclidean" | "chebyshev" | "border";
export type AlphaDirection = "in" | "out";
export type QuarterTurns = 0 | 90 | 180 | 270;

export interface AlphaFieldOptions {
  width: number;
  height: number;
  metric: AlphaMetric;
  direction?: AlphaDirection;
  centerX?: number;
  centerY?: number;
  radius?: number;
  color?: string | Rgba;
  levels?: readonly number[];
  referenceEasing?: boolean;
}

const NAMED_COLORS: Record<string, Rgba> = {
  black: [0, 0, 0, 255],
  white: [255, 255, 255, 255],
  transparent: [0, 0, 0, 0],
  "transparent-black": [0, 0, 0, 0],
  "transparent-white": [255, 255, 255, 0],
};

function clampByte(n: number): number {
  return n <= 0 ? 0 : n >= 255 ? 255 : Math.round(n);
}

export function parseColor(input: string | Rgba): Rgba {
  if (typeof input !== "string") {
    return [
      clampByte(input[0]),
      clampByte(input[1]),
      clampByte(input[2]),
      clampByte(input[3]),
    ];
  }
  const key = input.trim().toLowerCase();
  if (key in NAMED_COLORS) return NAMED_COLORS[key]!;
  const hex = key.startsWith("#") ? key.slice(1) : key;
  if (/^[0-9a-f]{3}$/.test(hex)) {
    return [
      Number.parseInt(hex[0]! + hex[0]!, 16),
      Number.parseInt(hex[1]! + hex[1]!, 16),
      Number.parseInt(hex[2]! + hex[2]!, 16),
      255,
    ];
  }
  if (/^[0-9a-f]{6}$/.test(hex)) {
    return [
      Number.parseInt(hex.slice(0, 2), 16),
      Number.parseInt(hex.slice(2, 4), 16),
      Number.parseInt(hex.slice(4, 6), 16),
      255,
    ];
  }
  if (/^[0-9a-f]{8}$/.test(hex)) {
    return [
      Number.parseInt(hex.slice(0, 2), 16),
      Number.parseInt(hex.slice(2, 4), 16),
      Number.parseInt(hex.slice(4, 6), 16),
      Number.parseInt(hex.slice(6, 8), 16),
    ];
  }
  return [255, 0, 255, 255];
}

function applyReferenceEasing(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

export class BinSurface {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;

  constructor(width: number, height: number, data?: Uint8ClampedArray) {
    this.width = Math.max(1, Math.trunc(width));
    this.height = Math.max(1, Math.trunc(height));
    this.data = data ?? new Uint8ClampedArray(this.width * this.height * 4);
  }

  static fromPixels(
    width: number,
    height: number,
    pixels: Uint8ClampedArray | Uint8Array,
  ): BinSurface {
    const out = new Uint8ClampedArray(width * height * 4);
    out.set(pixels.subarray(0, out.length));
    return new BinSurface(width, height, out);
  }

  clone(): BinSurface {
    return new BinSurface(
      this.width,
      this.height,
      new Uint8ClampedArray(this.data),
    );
  }

  /** Composite `top` over `this` using straight-alpha Porter-Duff source-over. */
  over(top: BinSurface, offsetX = 0, offsetY = 0): BinSurface {
    const out = this.clone();
    const dst = out.data;
    const src = top.data;
    for (let y = 0; y < top.height; y++) {
      const dy = y + offsetY;
      if (dy < 0 || dy >= out.height) continue;
      for (let x = 0; x < top.width; x++) {
        const dx = x + offsetX;
        if (dx < 0 || dx >= out.width) continue;
        const si = (y * top.width + x) * 4;
        const di = (dy * out.width + dx) * 4;
        const sa = src[si + 3]! / 255;
        if (sa <= 0) continue;
        const da = dst[di + 3]! / 255;
        const outA = sa + da * (1 - sa);
        if (outA <= 0) {
          dst[di] = dst[di + 1] = dst[di + 2] = dst[di + 3] = 0;
          continue;
        }
        dst[di] = clampByte((src[si]! * sa + dst[di]! * da * (1 - sa)) / outA);
        dst[di + 1] = clampByte(
          (src[si + 1]! * sa + dst[di + 1]! * da * (1 - sa)) / outA,
        );
        dst[di + 2] = clampByte(
          (src[si + 2]! * sa + dst[di + 2]! * da * (1 - sa)) / outA,
        );
        dst[di + 3] = clampByte(outA * 255);
      }
    }
    return out;
  }

  /** Modulate `this` alpha channel by `maskSurface`'s alpha channel. */
  mask(maskSurface: BinSurface): BinSurface {
    const out = this.clone();
    const dst = out.data;
    const m = maskSurface.data;
    const mw = maskSurface.width;
    const mh = maskSurface.height;
    for (let y = 0; y < out.height; y++) {
      const my = Math.min(mh - 1, Math.floor((y * mh) / out.height));
      for (let x = 0; x < out.width; x++) {
        const mx = Math.min(mw - 1, Math.floor((x * mw) / out.width));
        const di = (y * out.width + x) * 4;
        const mi = (my * mw + mx) * 4;
        dst[di + 3] = clampByte((dst[di + 3]! * m[mi + 3]!) / 255);
      }
    }
    return out;
  }

  opacity(factor: number): BinSurface {
    const clamped = Math.max(0, Math.min(1, factor));
    const out = this.clone();
    for (let i = 3; i < out.data.length; i += 4) {
      out.data[i] = clampByte(out.data[i]! * clamped);
    }
    return out;
  }

  rgb(color: string | Rgba): BinSurface {
    const [r, g, b] = parseColor(color);
    const out = this.clone();
    for (let i = 0; i < out.data.length; i += 4) {
      out.data[i] = r;
      out.data[i + 1] = g;
      out.data[i + 2] = b;
    }
    return out;
  }

  tint(color: string | Rgba, amount = 1): BinSurface {
    const [tr, tg, tb] = parseColor(color);
    const t = Math.max(0, Math.min(1, amount));
    const out = this.clone();
    for (let i = 0; i < out.data.length; i += 4) {
      out.data[i] = clampByte(
        out.data[i]! * (1 - t) + ((out.data[i]! * tr) / 255) * t,
      );
      out.data[i + 1] = clampByte(
        out.data[i + 1]! * (1 - t) + ((out.data[i + 1]! * tg) / 255) * t,
      );
      out.data[i + 2] = clampByte(
        out.data[i + 2]! * (1 - t) + ((out.data[i + 2]! * tb) / 255) * t,
      );
    }
    return out;
  }

  remap(darkColor: string | Rgba, lightColor: string | Rgba): BinSurface {
    const [dr, dg, db] = parseColor(darkColor);
    const [lr, lg, lb] = parseColor(lightColor);
    const out = this.clone();
    for (let i = 0; i < out.data.length; i += 4) {
      const lum =
        (0.299 * out.data[i]! +
          0.587 * out.data[i + 1]! +
          0.114 * out.data[i + 2]!) /
        255;
      out.data[i] = clampByte(dr + (lr - dr) * lum);
      out.data[i + 1] = clampByte(dg + (lg - dg) * lum);
      out.data[i + 2] = clampByte(db + (lb - db) * lum);
    }
    return out;
  }

  rotate(degrees: QuarterTurns): BinSurface {
    const d = ((degrees % 360) + 360) % 360;
    if (d === 0) return this.clone();
    const outW = d === 90 || d === 270 ? this.height : this.width;
    const outH = d === 90 || d === 270 ? this.width : this.height;
    const out = new BinSurface(outW, outH);
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        let nx = x;
        let ny = y;
        if (d === 90) {
          nx = this.height - 1 - y;
          ny = x;
        } else if (d === 180) {
          nx = this.width - 1 - x;
          ny = this.height - 1 - y;
        } else if (d === 270) {
          nx = y;
          ny = this.width - 1 - x;
        }
        const si = (y * this.width + x) * 4;
        const di = (ny * outW + nx) * 4;
        out.data[di] = this.data[si]!;
        out.data[di + 1] = this.data[si + 1]!;
        out.data[di + 2] = this.data[si + 2]!;
        out.data[di + 3] = this.data[si + 3]!;
      }
    }
    return out;
  }

  resize(width: number, height = width): BinSurface {
    const tw = Math.max(1, Math.trunc(width));
    const th = Math.max(1, Math.trunc(height));
    if (tw === this.width && th === this.height) return this.clone();
    const out = new BinSurface(tw, th);
    for (let y = 0; y < th; y++) {
      const sy = Math.min(
        this.height - 1,
        Math.floor(((y + 0.5) * this.height) / th),
      );
      for (let x = 0; x < tw; x++) {
        const sx = Math.min(
          this.width - 1,
          Math.floor(((x + 0.5) * this.width) / tw),
        );
        const si = (sy * this.width + sx) * 4;
        const di = (y * tw + x) * 4;
        out.data[di] = this.data[si]!;
        out.data[di + 1] = this.data[si + 1]!;
        out.data[di + 2] = this.data[si + 2]!;
        out.data[di + 3] = this.data[si + 3]!;
      }
    }
    return out;
  }

  crop(x: number, y: number, width: number, height: number): BinSurface {
    const out = new BinSurface(width, height);
    for (let oy = 0; oy < out.height; oy++) {
      const sy = y + oy;
      if (sy < 0 || sy >= this.height) continue;
      for (let ox = 0; ox < out.width; ox++) {
        const sx = x + ox;
        if (sx < 0 || sx >= this.width) continue;
        const si = (sy * this.width + sx) * 4;
        const di = (oy * out.width + ox) * 4;
        out.data[di] = this.data[si]!;
        out.data[di + 1] = this.data[si + 1]!;
        out.data[di + 2] = this.data[si + 2]!;
        out.data[di + 3] = this.data[si + 3]!;
      }
    }
    return out;
  }

  toImageData(): ImageData {
    return new ImageData(
      new Uint8ClampedArray(this.data),
      this.width,
      this.height,
    );
  }

  toCanvas(target?: HTMLCanvasElement): HTMLCanvasElement {
    const canvas = target ?? document.createElement("canvas");
    canvas.width = this.width;
    canvas.height = this.height;
    const ctx = canvas.getContext("2d");
    if (ctx) ctx.putImageData(this.toImageData(), 0, 0);
    return canvas;
  }
}

export function fill(
  color: string | Rgba,
  size = 64,
  height = size,
): BinSurface {
  const [r, g, b, a] = parseColor(color);
  const out = new BinSurface(size, height);
  const d = out.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = r;
    d[i + 1] = g;
    d[i + 2] = b;
    d[i + 3] = a;
  }
  return out;
}

export function linearGradient(
  angleDeg: number,
  fromColor: string | Rgba,
  toColor: string | Rgba,
  size = 64,
  height = size,
): BinSurface {
  const c0 = parseColor(fromColor);
  const c1 = parseColor(toColor);
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dy = Math.sin(rad);
  const out = new BinSurface(size, height);
  const d = out.data;
  const cx = (out.width - 1) / 2;
  const cy = (out.height - 1) / 2;
  const halfSpan =
    (Math.abs(dx) * (out.width - 1) + Math.abs(dy) * (out.height - 1)) / 2 || 1;

  for (let y = 0; y < out.height; y++) {
    for (let x = 0; x < out.width; x++) {
      const proj = ((x - cx) * dx + (y - cy) * dy) / halfSpan;
      const t = Math.max(0, Math.min(1, proj * 0.5 + 0.5));
      const i = (y * out.width + x) * 4;
      d[i] = clampByte(c0[0] + (c1[0] - c0[0]) * t);
      d[i + 1] = clampByte(c0[1] + (c1[1] - c0[1]) * t);
      d[i + 2] = clampByte(c0[2] + (c1[2] - c0[2]) * t);
      d[i + 3] = clampByte(c0[3] + (c1[3] - c0[3]) * t);
    }
  }
  return out;
}

export function radialGradient(
  innerColor: string | Rgba,
  outerColor: string | Rgba,
  size = 64,
  options?: {
    centerX?: number;
    centerY?: number;
    radius?: number;
    referenceEasing?: boolean;
  },
): BinSurface {
  const c0 = parseColor(innerColor);
  const c1 = parseColor(outerColor);
  const out = new BinSurface(size, size);
  const d = out.data;
  const cx = options?.centerX ?? (size - 1) / 2;
  const cy = options?.centerY ?? (size - 1) / 2;
  const radius = options?.radius ?? size / 2;
  const ease = options?.referenceEasing ?? true;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dist = Math.hypot(x - cx, y - cy);
      let t = radius > 0 ? Math.max(0, Math.min(1, dist / radius)) : 1;
      if (ease) t = applyReferenceEasing(t);
      const i = (y * size + x) * 4;
      d[i] = clampByte(c0[0] + (c1[0] - c0[0]) * t);
      d[i + 1] = clampByte(c0[1] + (c1[1] - c0[1]) * t);
      d[i + 2] = clampByte(c0[2] + (c1[2] - c0[2]) * t);
      d[i + 3] = clampByte(c0[3] + (c1[3] - c0[3]) * t);
    }
  }
  return out;
}

export function alphaField(options: AlphaFieldOptions): BinSurface {
  const {
    width,
    height,
    metric,
    direction = "in",
    centerX = 0,
    centerY = 0,
    radius = Math.max(width, height),
    color = [0, 0, 0, 255],
    levels,
    referenceEasing = true,
  } = options;
  const [r, g, b] = parseColor(color);
  const out = new BinSurface(width, height);
  const d = out.data;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let alpha = 0;
      if (metric === "border" && levels && levels.length > 0) {
        const edgeDist = Math.min(x, y, width - 1 - x, height - 1 - y);
        alpha =
          edgeDist < levels.length ? levels[levels.length - 1 - edgeDist]! : 0;
      } else {
        let norm = 0;
        if (metric === "y") {
          norm = radius === 0 ? 1 : (y - centerY) / radius;
        } else if (metric === "x") {
          norm = radius === 0 ? 1 : (x - centerX) / radius;
        } else if (metric === "euclidean") {
          norm =
            radius === 0
              ? 1
              : Math.hypot(x - centerX, y - centerY) / Math.abs(radius);
        } else if (metric === "chebyshev") {
          norm =
            radius === 0
              ? 1
              : Math.max(Math.abs(x - centerX), Math.abs(y - centerY)) /
                Math.abs(radius);
        }
        const clamped = Math.max(0, Math.min(1, norm));
        const eased = referenceEasing ? applyReferenceEasing(clamped) : clamped;
        const val = direction === "in" ? 1 - eased : eased;
        alpha = clampByte(val * 255);
      }
      const i = (y * width + x) * 4;
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = alpha;
    }
  }
  return out;
}
