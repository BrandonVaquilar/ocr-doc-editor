import type { BBox } from "../core/types";

/**
 * Connected blobs of ink on a page. Text is made of many small blobs (one or a
 * few per letter); logos, seals, signatures and rules show up as big or long
 * ones. The layout stage uses this to find what must stay as original pixels.
 */
export interface InkComponent {
  bbox: BBox;
  /** Number of ink pixels (approximate, counted on the downsampled grid). */
  ink: number;
}

export interface InkOptions {
  /** Gray values below this count as ink. */
  threshold?: number;
  /** Cells of scale×scale pixels are labeled together (any ink in a cell counts), for speed. */
  scale?: number;
  /** Components with fewer cells than this are dropped as noise. */
  minCells?: number;
}

/**
 * Labels 8-connected ink components of a grayscale page (one byte per pixel).
 * Union-find over a downsampled grid: about 2 million cells for a letter page
 * at 300 DPI, linear time, no recursion.
 */
export function inkComponents(gray: ArrayLike<number>, width: number, height: number, opts: InkOptions = {}): InkComponent[] {
  const { threshold = 128, scale = 2, minCells = 2 } = opts;
  const gw = Math.ceil(width / scale);
  const gh = Math.ceil(height / scale);

  const ink = new Uint8Array(gw * gh);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const grow = ((y / scale) | 0) * gw;
    for (let x = 0; x < width; x++) if (gray[row + x]! < threshold) ink[grow + ((x / scale) | 0)] = 1;
  }

  const parent = new Int32Array(gw * gh).fill(-1);
  const find = (i: number): number => {
    let r = i;
    while (parent[r]! !== r) r = parent[r]!;
    while (parent[i]! !== r) {
      const next = parent[i]!;
      parent[i] = r;
      i = next;
    }
    return r;
  };
  const union = (a: number, b: number) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  };

  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const i = y * gw + x;
      if (!ink[i]) continue;
      parent[i] = i;
      // Already-visited neighbours: left, up-left, up, up-right.
      if (x > 0 && ink[i - 1]) union(i, i - 1);
      if (y > 0) {
        const up = i - gw;
        if (ink[up]) union(i, up);
        if (x > 0 && ink[up - 1]) union(i, up - 1);
        if (x < gw - 1 && ink[up + 1]) union(i, up + 1);
      }
    }
  }

  const boxes = new Map<number, { x0: number; y0: number; x1: number; y1: number; n: number }>();
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const i = y * gw + x;
      if (!ink[i]) continue;
      const r = find(i);
      const b = boxes.get(r);
      if (!b) boxes.set(r, { x0: x, y0: y, x1: x, y1: y, n: 1 });
      else {
        if (x < b.x0) b.x0 = x;
        if (x > b.x1) b.x1 = x;
        if (y > b.y1) b.y1 = y; // rows are visited top-down, so y0 is already the minimum
        b.n++;
      }
    }
  }

  const out: InkComponent[] = [];
  for (const b of boxes.values()) {
    if (b.n < minCells) continue;
    const x = b.x0 * scale, y = b.y0 * scale;
    out.push({
      bbox: { x, y, width: Math.min(width, (b.x1 + 1) * scale) - x, height: Math.min(height, (b.y1 + 1) * scale) - y },
      ink: b.n * scale * scale,
    });
  }
  return out;
}
