import { describe, expect, it } from "vitest";
import { cleanImage, type Pixels } from "./clean";

/** A grey, unevenly lit page (240 at the left → 200 at the right) with static, a word with a period, and a red seal. */
function page(): Pixels {
  const W = 400, H = 300;
  const data = new Uint8ClampedArray(W * H * 4);
  const set = (x: number, y: number, [r, g, b]: number[]) => data.set([r!, g!, b!, 255], (y * W + x) * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = Math.round(240 - (40 * x) / W);
    set(x, y, [v, v, v - 10]);
  }
  // A "word": three thick strokes (ink) and a 2×2 period after them, at 40..110 × 100..130.
  for (const sx of [40, 60, 80]) for (let y = 100; y < 130; y++) for (let x = sx; x < sx + 6; x++) set(x, y, [40, 40, 40]);
  for (let y = 127; y < 129; y++) for (let x = 100; x < 102; x++) set(x, y, [40, 40, 40]);
  // A faint stroke, like fax text (light grey).
  for (let y = 100; y < 130; y++) for (let x = 200; x < 203; x++) set(x, y, [150, 150, 150]);
  // Static: single dark pixels and a 2×2 speck, away from words.
  for (const [x, y] of [[300, 50], [320, 220], [150, 250]]) set(x!, y!, [30, 30, 30]);
  for (let y = 60; y < 62; y++) for (let x = 250; x < 252; x++) set(x, y, [30, 30, 30]);
  // A red seal with a dot inside: kept exactly as scanned.
  for (let y = 200; y < 260; y++) for (let x = 40; x < 100; x++) if ((x - 70) ** 2 + (y - 230) ** 2 < 400) set(x, y, [190, 40, 40]);
  set(70, 250, [30, 30, 30]);
  return { data, width: W, height: H };
}

const at = (img: Pixels, x: number, y: number) => [...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 3)];
const opts = { scale: 1, words: [{ x: 40, y: 100, width: 64, height: 30 }, { x: 200, y: 100, width: 3, height: 30 }], keep: [{ x: 40, y: 200, width: 60, height: 60 }] };

describe("clean up", () => {
  it("evens out the paper to white, on both the light and the dark side", () => {
    const img = page();
    cleanImage(img, opts);
    expect(at(img, 10, 10)).toEqual([255, 255, 255]);
    expect(at(img, 390, 290)).toEqual([255, 255, 255]);
  });

  it("keeps ink, faint strokes and periods, and removes static", () => {
    const img = page();
    const before = page();
    cleanImage(img, opts);
    expect(at(img, 42, 110)[0]).toBeLessThan(40); // solid ink stays (darker if anything)
    expect(at(img, 201, 110)[0]).toBeLessThan(at(before, 201, 110)[0]! + 15); // the faint stroke doesn't fade
    expect(at(img, 201, 110)[0]).toBeLessThan(200);
    expect(at(img, 100, 127)[0]).toBeLessThan(100); // the period inside the word
    for (const [x, y] of [[300, 50], [320, 220], [150, 250], [250, 60]]) expect(at(img, x!, y!)).toEqual([255, 255, 255]);
  });

  it("leaves logos, seals and signatures exactly as scanned", () => {
    const img = page();
    const before = page();
    cleanImage(img, opts);
    for (const [x, y] of [[70, 230], [45, 205], [70, 250]]) expect(at(img, x!, y!)).toEqual(at(before, x!, y!));
  });

  it("scales its sizes with the drawing (a smaller page has smaller specks)", () => {
    const img = page();
    cleanImage(img, { ...opts, scale: 0.25 });
    expect(at(img, 300, 50)).toEqual([255, 255, 255]); // a single pixel is still static
    expect(at(img, 42, 110)[0]).toBeLessThan(40);
  });
});
