import type { BBox } from "./types";

export const area = (b: BBox): number => Math.max(0, b.width) * Math.max(0, b.height);

export function intersection(a: BBox, b: BBox): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** Share of `inner`'s area that lies inside `outer` (0–1). */
export const coveredBy = (inner: BBox, outer: BBox): number => (area(inner) ? intersection(inner, outer) / area(inner) : 0);

export function union(a: BBox, b: BBox): BBox {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
}

/** Grows a box by `d` on every side. */
export const inflate = (b: BBox, d: number): BBox => ({ x: b.x - d, y: b.y - d, width: b.width + 2 * d, height: b.height + 2 * d });

export function median(values: readonly number[]): number {
  if (!values.length) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}
