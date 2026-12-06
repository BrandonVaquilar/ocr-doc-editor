import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { beforeAll, describe, expect, it } from "vitest";
import type { Line, Word } from "../core/types";
import { FONT_CATALOG } from "./catalog";
import { canvasRenderer, compareReadings, faceName, matchPageFonts, scanMask, similarity, type Context2D, type FaceId } from "./shape";

const render = canvasRenderer((w, h) => createCanvas(w, h).getContext("2d") as unknown as Context2D, faceName);
beforeAll(() => {
  for (const fam of FONT_CATALOG) for (const face of fam.faces) GlobalFonts.registerFromPath(`public/${face.file}`, faceName({ family: fam.family, ...face }));
});

/** Draws words on a white page like a scan, and returns the page with OCR-like words and a line. */
function page(texts: string[], face: FaceId, size: number) {
  const W = 1400, H = 160, base = 100;
  const c = createCanvas(W, H);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#222";
  ctx.font = `${size}px "${faceName(face)}"`;
  const words: Word[] = [];
  let x = 20;
  texts.forEach((t, i) => {
    const m = ctx.measureText(t);
    ctx.fillText(t, x, base);
    words.push({
      id: `w${i}`, lineId: "l0", ocrText: t, alternatives: [], review: "pending", scores: { ocr: 0.95, final: 0.95 },
      bbox: { x: Math.round(x - m.actualBoundingBoxLeft), y: Math.round(base - m.actualBoundingBoxAscent), width: Math.round(m.actualBoundingBoxLeft + m.actualBoundingBoxRight), height: Math.round(m.actualBoundingBoxAscent + m.actualBoundingBoxDescent) },
    });
    x += m.width + size * 0.4;
  });
  const rgba = ctx.getImageData(0, 0, W, H).data;
  const gray = new Uint8Array(W * H);
  for (let i = 0; i < gray.length; i++) gray[i] = rgba[i * 4]!;
  const line: Line = { id: "l0", bbox: { x: 0, y: 0, width: W, height: H }, wordIds: words.map((w) => w.id) };
  return { page: { gray, width: W, height: H }, words, lines: [line], base };
}

describe("render and compare", () => {
  const carlito: FaceId = { family: "Carlito", weight: 400, italic: false };

  it("a word drawn the same way matches almost perfectly; another word doesn't", () => {
    const { page: p, words, base } = page(["Payment"], carlito, 40);
    const scan = scanMask(p, { x: 10, y: 40, width: 220, height: 80 }, base);
    expect(similarity(scan, render("Payment", carlito, 40)!)).toBeGreaterThan(0.92);
    expect(similarity(scan, render("Pavement", carlito, 40)!)).toBeLessThan(0.85);
    expect(words).toHaveLength(1);
  });

  it("finds the family, weight and size of a line", () => {
    const { page: p, words, lines } = page(["The", "tenant", "shall", "pay", "monthly", "rent", "before", "noon"], { family: "Liberation Serif", weight: 700, italic: false }, 36);
    const f = matchPageFonts(p, lines, words, render).lines.get("l0")!;
    expect(f).toMatchObject({ family: "Liberation Serif", weight: 700, italic: false });
    expect(f.sizePx).toBeGreaterThan(33);
    expect(f.sizePx).toBeLessThan(39);
  });

  it("tells a capital from a lowercase letter that spelling can't", () => {
    const { page: p, words, lines } = page(["payment", "is", "due", "Will", "the", "tenant", "agree"], carlito, 40);
    const fonts = matchPageFonts(p, lines, words, render);
    const will = words.find((w) => w.ocrText === "Will")!;
    const scores = compareReadings(p, lines, words, fonts, new Map([[will.id, ["will", "Will", "wilt"]]]), render).get(will.id)!;
    expect(scores["Will"]).toBeGreaterThan(scores["will"]! + 0.02);
    expect(scores["Will"]).toBeGreaterThan(scores["wilt"]!);
  });
});
