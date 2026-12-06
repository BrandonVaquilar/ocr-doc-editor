import { describe, expect, it } from "vitest";
import { median3, prepareForOcr, toGray } from "./preprocess";

const W = 9;
const H = 9;
const white = () => new Uint8ClampedArray(W * H).fill(255);
const at = (img: Uint8ClampedArray, x: number, y: number) => img[y * W + x];

describe("median3", () => {
  it("removes isolated specks", () => {
    const img = white();
    img[4 * W + 4] = 0; // a single black pixel
    img[1 * W + 7] = 0;
    const out = median3(img, W, H);
    expect(at(out, 4, 4)).toBe(255);
    expect(at(out, 7, 1)).toBe(255);
  });

  it("keeps strokes 2 px wide or more", () => {
    const img = white();
    for (let y = 0; y < H; y++) img[y * W + 3] = img[y * W + 4] = 0; // vertical 2 px stroke
    const out = median3(img, W, H);
    for (let y = 1; y < H - 1; y++) {
      expect(at(out, 3, y)).toBe(0);
      expect(at(out, 4, y)).toBe(0);
    }
  });

  it("matches a sort-based median on random data", () => {
    const img = new Uint8ClampedArray(W * H).map((_, i) => (i * 7919) % 256);
    const out = median3(img, W, H);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const win: number[] = [];
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const yy = Math.min(H - 1, Math.max(0, y + dy));
            const xx = Math.min(W - 1, Math.max(0, x + dx));
            win.push(img[yy * W + xx]!);
          }
        win.sort((a, b) => a - b);
        expect(at(out, x, y)).toBe(win[4]);
      }
  });
});

describe("prepareForOcr", () => {
  it("returns opaque gray RGBA of the same size", () => {
    const rgba = new Uint8ClampedArray(W * H * 4).fill(200);
    const out = prepareForOcr(rgba, W, H);
    expect(out.length).toBe(rgba.length);
    expect([out[0], out[1], out[2], out[3]]).toEqual([200, 200, 200, 255]);
    expect(toGray(new Uint8ClampedArray([255, 0, 0, 255]), 1, 1)[0]).toBe(76);
  });
});
