import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GlobalFonts, createCanvas, type Canvas, type SKRSContext2D } from "@napi-rs/canvas";

/**
 * Synthetic handwriting (no real person's writing): lines set in handwriting
 * fonts (all OFL), each letter wobbled the way a pen does, then put through
 * what phones and bad conditions do to a page. Seeded: every run is the same.
 */
export interface HandwritingCase {
  file: string;
  /** What is written, line by line (the printed heading is not included). */
  lines: string[];
}

const FONTS = {
  Caveat: "node_modules/@fontsource/caveat/files/caveat-latin-400-normal.woff2",
  ReenieBeanie: "node_modules/@fontsource/reenie-beanie/files/reenie-beanie-latin-400-normal.woff2",
  GochiHand: "node_modules/@fontsource/gochi-hand/files/gochi-hand-latin-400-normal.woff2",
};
let registered = false;
function registerFonts() {
  if (registered) return;
  for (const [name, path] of Object.entries(FONTS)) GlobalFonts.registerFromPath(path, name);
  registered = true;
}

function rng(seed: number) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647) * 2 - 1;
}

interface Pen {
  font: keyof typeof FONTS;
  size: number;
  color: string;
  /** Wobble per letter: size (px), angle (rad), baseline (px), extra spacing (px). */
  wobble: { size: number; angle: number; baseline: number; spacing: number };
  /** Baseline rise per px along the line, and how much it drifts line to line. */
  slope: number;
  slopeDrift: number;
  /** Pen pressure: letter opacity from 1 - pressure to 1. */
  pressure: number;
  /** Space between words: a factor of a space, randomly between these. */
  wordGapMin: number;
  wordGapMax: number;
  lineGap: number;
  /** Random indent per line, px. */
  indent: number;
}

const NEAT: Pen = { font: "Caveat", size: 62, color: "#1a2a6c", wobble: { size: 6, angle: 0.14, baseline: 5, spacing: 2 }, slope: 0.012, slopeDrift: 0, pressure: 0, wordGapMin: 1, wordGapMax: 1, lineGap: 130, indent: 0 };
const MESSY: Pen = { ...NEAT, font: "ReenieBeanie", size: 70, color: "#222", wobble: { size: 14, angle: 0.28, baseline: 9, spacing: 4 }, slope: -0.02, slopeDrift: 0.03, pressure: 0.45, wordGapMin: 0.6, wordGapMax: 1.6, lineGap: 125, indent: 40 };
const DIM: Pen = { ...NEAT, font: "GochiHand", size: 54, color: "#2b2b3a", lineGap: 120 };
const SPACED: Pen = { ...NEAT, size: 60, wordGapMin: 2.5, wordGapMax: 6, lineGap: 260, indent: 220 };

/** Writes a page: printed heading, then the lines with the pen. */
function writePage(lines: string[], pen: Pen, seed: number, size = { width: 1700, height: 1100 }): Canvas {
  registerFonts();
  const rand = rng(seed);
  const c = createCanvas(size.width, size.height), g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = "#111";
  g.font = "44px serif";
  g.fillText("Visitor Notes", 120, 140);
  g.fillStyle = pen.color;
  lines.forEach((text, i) => {
    const x0 = 130 + Math.abs(rand()) * pen.indent;
    const y0 = 300 + i * pen.lineGap;
    const slope = pen.slope + rand() * pen.slopeDrift;
    let x = x0;
    text.split(" ").forEach((word, k) => {
      if (k) {
        g.font = `${pen.size}px ${pen.font}`;
        x += g.measureText(" ").width * (pen.wordGapMin + Math.abs(rand()) * (pen.wordGapMax - pen.wordGapMin));
      }
      for (const ch of word) x += drawLetter(g, ch, x, y0 + (x - x0) * slope, pen, rand);
    });
  });
  return c;
}

/** Draws one wobbly letter; returns how far the pen moves on. */
function drawLetter(g: SKRSContext2D, ch: string, x: number, y: number, pen: Pen, rand: () => number): number {
  const size = pen.size + rand() * pen.wobble.size;
  g.font = `${size.toFixed(1)}px ${pen.font}`;
  g.save();
  g.globalAlpha = 1 - Math.abs(rand()) * pen.pressure;
  g.translate(x, y + rand() * pen.wobble.baseline);
  g.rotate(rand() * pen.wobble.angle);
  g.fillText(ch, 0, 0);
  g.restore();
  return g.measureText(ch).width + rand() * pen.wobble.spacing;
}

/**
 * A to-do list with a second list beside it, the way people jot them down:
 * the two lists don't line up row for row, one item is crossed out, and a
 * light pencil doodle sits behind part of the first list. On paper lit from
 * behind and a little grey.
 */
function writeLists(left: string[], right: string[], pen: Pen, seed: number): Canvas {
  registerFonts();
  const rand = rng(seed);
  const c = createCanvas(1700, 1300), g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  // The doodle first, in pencil: a tree of loops behind the first list.
  g.strokeStyle = "rgba(120,120,120,0.55)";
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(560, 260);
  g.lineTo(380, 760);
  g.lineTo(740, 760);
  g.closePath();
  for (let k = 0; k < 6; k++) g.moveTo(470 + k * 40 + 14, 520 + (k % 3) * 60), g.arc(470 + k * 40, 520 + (k % 3) * 60, 14, 0, Math.PI * 2);
  g.stroke();
  const write = (lines: string[], x0: number, y0: number, gap: number) =>
    lines.map((text, i) => {
      const y = y0 + i * gap + rand() * 8;
      let x = x0 + Math.abs(rand()) * pen.indent;
      const start = x;
      g.fillStyle = pen.color;
      text.split(" ").forEach((word, k) => {
        if (k) {
          g.font = `${pen.size}px ${pen.font}`;
          x += g.measureText(" ").width * (pen.wordGapMin + Math.abs(rand()) * (pen.wordGapMax - pen.wordGapMin));
        }
        for (const ch of word) x += drawLetter(g, ch, x, y + (x - start) * pen.slope, pen, rand);
      });
      return { start, end: x, y };
    });
  const drawn = write(left, 110, 260, 150);
  write(right, 800, 330, 135);
  // The third item is done: crossed out with the same pen.
  const done = drawn[2]!;
  g.strokeStyle = pen.color;
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(done.start - 6, done.y - pen.size * 0.28);
  g.lineTo(done.end + 6, done.y - pen.size * 0.3);
  g.stroke();
  badLighting(c, seed + 1, 0.35);
  return c;
}

/** A dim room: a shadow over one corner, soft focus, low contrast, warm tint, grain. */
function badLighting(c: Canvas, seed: number, strength = 1): void {
  const g = c.getContext("2d");
  const shadow = g.createRadialGradient(c.width * 0.95, c.height * 1.05, c.width * 0.1, c.width * 0.95, c.height * 1.05, c.width * 0.9);
  shadow.addColorStop(0, `rgba(40,30,20,${0.75 * strength})`);
  shadow.addColorStop(1, "rgba(40,30,20,0)");
  g.fillStyle = shadow;
  g.fillRect(0, 0, c.width, c.height);
  softFocus(c, 1.6);
  const img = g.getImageData(0, 0, c.width, c.height), d = img.data;
  const rand = rng(seed);
  const k = 1 - 0.45 * strength;
  for (let i = 0; i < d.length; i += 4) {
    const n = rand() * 22 * strength;
    d[i] = 60 * strength + d[i]! * k + n;
    d[i + 1] = 50 * strength + d[i + 1]! * k * 0.95 + n;
    d[i + 2] = 35 * strength + d[i + 2]! * k * 0.8 + n;
  }
  g.putImageData(img, 0, 0);
}

/** Blur: drawn smaller and back up (the phone focused a little off). */
function softFocus(c: Canvas, factor: number): void {
  const small = createCanvas(Math.round(c.width / factor), Math.round(c.height / factor));
  small.getContext("2d").drawImage(c, 0, 0, small.width, small.height);
  c.getContext("2d").drawImage(small, 0, 0, c.width, c.height);
}

/**
 * A 12 MP phone photo of the page from arm's length: the sheet is about a
 * third of the frame on a table, leaning away (perspective), turned a little,
 * lit unevenly, slightly soft, saved as JPEG.
 */
function armsLength(page: Canvas, seed: number): Buffer {
  const W = 3024, H = 4032;
  const photo = createCanvas(W, H), g = photo.getContext("2d");
  const table = g.createLinearGradient(0, 0, W, H);
  table.addColorStop(0, "#6b5a48");
  table.addColorStop(1, "#4a3d30");
  g.fillStyle = table;
  g.fillRect(0, 0, W, H);
  // The page leans away: rows further up are narrower and closer together.
  const sheet = createCanvas(W, H), s = sheet.getContext("2d");
  const bottomWidth = 1150, topWidth = 980, top = 1350, height = 1300;
  for (let y = 0; y < page.height; y += 2) {
    const t = y / page.height;
    const v = t * t * 0.15 + t * 0.85;
    const w = topWidth + (bottomWidth - topWidth) * t;
    s.drawImage(page, 0, y, page.width, 2, (W - w) / 2, top + v * height, w, (height / page.height) * 2 * (0.9 + 0.2 * t) + 1);
  }
  g.save();
  g.translate(W / 2, H / 2);
  g.rotate((-4 * Math.PI) / 180);
  g.translate(-W / 2, -H / 2);
  g.drawImage(sheet, 0, 0);
  g.restore();
  badLighting(photo, seed, 0.45);
  softFocus(photo, 1.3);
  return photo.toBuffer("image/jpeg", 72);
}

export const CASES = {
  neat: {
    file: "neat.png",
    lines: ["Please call the plumber about the kitchen sink", "Meet me at the park on Friday morning", "Bring the signed forms back by noon"],
  },
  messy: {
    file: "messy.png",
    lines: ["Remember to water the garden before lunch", "The meeting moved to the small room upstairs", "Call your sister when you get home tonight"],
  },
  dim: {
    file: "dim.png",
    lines: ["Pick up milk and bread on the way home", "The keys are under the blue flower pot", "Dinner will be ready around seven"],
  },
  spaced: {
    file: "spaced.png",
    lines: ["Tickets for the show are on the table", "Feed the cat twice a day", "Leave the porch light on for me"],
  },
  arms: {
    file: "arms-length.jpg",
    lines: ["Return the library books by Monday", "The doctor called about your appointment", "Please lock the back door tonight"],
  },
  lists: {
    file: "lists.png",
    // Read in order: the first list, then the second.
    lines: ["Call the dentist", "Buy stamps and envelopes", "Return the blue jacket", "Water the plants", "Pay the phone bill", "Book the train tickets", "Fix the bike light", "Send the birthday card"],
  },
} satisfies Record<string, HandwritingCase>;

/** Which lines of `lists` are the first list (the rest are the second). */
export const FIRST_LIST = 4;
export type CaseName = keyof typeof CASES;

/** Each case's file bytes. */
export function handwritingFiles(): Record<CaseName, Buffer> {
  const dim = writePage(CASES.dim.lines, DIM, 11);
  badLighting(dim, 12);
  return {
    neat: writePage(CASES.neat.lines, NEAT, 7).toBuffer("image/png"),
    messy: writePage(CASES.messy.lines, MESSY, 21).toBuffer("image/png"),
    dim: dim.toBuffer("image/png"),
    spaced: writePage(CASES.spaced.lines, SPACED, 31, { width: 1700, height: 1200 }).toBuffer("image/png"),
    lists: writeLists(CASES.lists.lines.slice(0, FIRST_LIST), CASES.lists.lines.slice(FIRST_LIST), { ...NEAT, size: 58, color: "#202020", indent: 30 }, 51).toBuffer("image/png"),
    arms: armsLength(writePage(CASES.arms.lines, { ...NEAT, color: "#15204f" }, 41, { width: 1700, height: 2200 }), 42),
  };
}

/** A folder "Notes" holding the given cases (default: all). */
export function handwritingFolder(names: CaseName[] = Object.keys(CASES) as CaseName[]): string {
  const files = handwritingFiles();
  const root = join(mkdtempSync(join(tmpdir(), "ocr-e2e-")), "Notes");
  mkdirSync(root);
  for (const n of names) writeFileSync(join(root, CASES[n].file), files[n]);
  return root;
}

/** Words read right (in order), as a share of the words written (recall) and of the words read (precision). */
export function wordAccuracy(truth: readonly string[], read: string): { recall: number; precision: number } {
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "").split(/\s+/).filter(Boolean);
  const a = norm(truth.join(" ")), b = norm(read);
  const L = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) L[i]![j] = a[i] === b[j] ? L[i + 1]![j + 1]! + 1 : Math.max(L[i + 1]![j]!, L[i]![j + 1]!);
  const same = L[0]![0]!;
  return { recall: same / a.length, precision: b.length ? same / b.length : 0 };
}
