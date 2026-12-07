// Generates synthetic test documents with ground truth for the OCR evaluation.
// All content is made up: no real people, companies or documents.
//
//   pnpm fixtures      writes tests/fixtures/<name>.png + <name>.truth.json
//
// Output is deterministic for a given font set and @napi-rs/canvas version.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { FONT_CATALOG } from "../../src/fonts/catalog.ts";

const OUT = "tests/fixtures";
const DPI = 200;
const PAGE = { width: Math.round(8.5 * DPI), height: Math.round(11 * DPI) };
const MARGIN = Math.round(0.9 * DPI);
const pt = (points) => Math.round((points / 72) * DPI);

// @napi-rs/canvas doesn't reliably pick the right face when several share a
// family name, so each face gets its own alias and is selected by name.
const faceAlias = (font) => `${font.family} ${font.weight}${font.italic ? "i" : ""}`;
for (const fam of FONT_CATALOG) {
  for (const face of fam.faces) {
    GlobalFonts.registerFromPath(`public/${face.file}`, faceAlias({ family: fam.family, ...face }));
  }
}
const cssFont = (font) => `${font.sizePx}px "${faceAlias(font)}"`;

/** Small seeded PRNG (mulberry32) so fixtures are reproducible. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const VOCAB = (
  "the tenant agrees to pay monthly rent on or before the first day of each month " +
  "this agreement covers the premises described below including parking and storage " +
  "payment shall be made by bank transfer to the account listed in section four " +
  "either party may end the agreement with sixty days written notice to the other " +
  "the landlord will keep the building in good repair and respond to requests promptly " +
  "invoice total due upon receipt net thirty late fees apply after the due date " +
  "quantity description unit price amount subtotal shipping handling reference"
).split(" ");

function sentence(rand, n) {
  const words = Array.from({ length: n }, () => VOCAB[Math.floor(rand() * VOCAB.length)]);
  words[0] = words[0][0].toUpperCase() + words[0].slice(1);
  return words.join(" ") + ".";
}

function fakeId(rand) {
  const d = (n) => Array.from({ length: n }, () => Math.floor(rand() * 10)).join("");
  const two = (n) => String(n).padStart(2, "0");
  const month = 1 + Math.floor(rand() * 12);
  const day = 1 + Math.floor(rand() * 28);
  return [`2026-${two(month)}-${two(day)}`, `$${1 + Math.floor(rand() * 9)},${d(3)}.${d(2)}`, `REF-${d(5)}`];
}

/** Draws a line of text word by word and records each word's box. */
function drawLine(ctx, truth, text, x, y, font) {
  ctx.font = cssFont(font);
  ctx.fillStyle = "#111";
  ctx.textBaseline = "alphabetic";
  const space = ctx.measureText(" ").width;
  const lineIndex = truth.lines.length;
  const wordIdx = [];
  let cx = x;
  for (const word of text.split(" ").filter(Boolean)) {
    const m = ctx.measureText(word);
    ctx.fillText(word, cx, y);
    wordIdx.push(truth.words.length);
    truth.words.push({
      text: word,
      line: lineIndex,
      bbox: {
        x: Math.round(cx - m.actualBoundingBoxLeft),
        y: Math.round(y - m.actualBoundingBoxAscent),
        width: Math.round(m.actualBoundingBoxLeft + m.actualBoundingBoxRight),
        height: Math.round(m.actualBoundingBoxAscent + m.actualBoundingBoxDescent),
      },
      font,
    });
    cx += m.width + space;
  }
  truth.lines.push({ baselineY: y, words: wordIdx });
  return cx;
}

/** Wraps a paragraph to the text width. Returns the next baseline y. */
function paragraph(ctx, truth, text, y, font, leading = 1.35) {
  ctx.font = cssFont(font);
  const maxW = PAGE.width - 2 * MARGIN;
  let line = "";
  for (const word of text.split(" ")) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxW && line) {
      drawLine(ctx, truth, line, MARGIN, y, font);
      y += Math.round(font.sizePx * leading);
      line = word;
    } else line = test;
  }
  if (line) drawLine(ctx, truth, line, MARGIN, y, font);
  return y + Math.round(font.sizePx * leading);
}

// Preserved (non-text) ink. Drawn as shapes so OCR has nothing to read in them.
function logo(ctx, truth, x, y, size) {
  ctx.save();
  ctx.fillStyle = "#1f4e8c";
  ctx.beginPath();
  ctx.moveTo(x, y + size);
  ctx.lineTo(x + size / 2, y);
  ctx.lineTo(x + size, y + size);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#e0a100";
  ctx.beginPath();
  ctx.arc(x + size / 2, y + size * 0.62, size * 0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  truth.preserved.push({ kind: "logo", bbox: { x, y, width: size, height: size } });
}

function signature(ctx, truth, rand, x, y, w, h) {
  ctx.save();
  ctx.strokeStyle = "#1a237e";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(x, y + h * 0.7);
  for (let i = 1; i <= 6; i++) {
    const px = x + (w * i) / 6;
    ctx.bezierCurveTo(px - w / 9, y + rand() * h, px - w / 18, y + h * (0.4 + rand() * 0.6), px, y + h * (0.3 + rand() * 0.5));
  }
  ctx.stroke();
  ctx.restore();
  truth.preserved.push({ kind: "signature", bbox: { x, y, width: w, height: h } });
}

function seal(ctx, truth, cx, cy, r) {
  ctx.save();
  ctx.strokeStyle = "#b71c1c";
  ctx.lineWidth = 5;
  for (const rr of [r, r * 0.78]) {
    ctx.beginPath();
    ctx.arc(cx, cy, rr, 0, Math.PI * 2);
    ctx.stroke();
  }
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r * 0.45, cy + Math.sin(a) * r * 0.45);
    ctx.lineTo(cx + Math.cos(a) * r * 0.7, cy + Math.sin(a) * r * 0.7);
    ctx.stroke();
  }
  ctx.restore();
  truth.preserved.push({ kind: "seal", bbox: { x: cx - r - 3, y: cy - r - 3, width: 2 * r + 6, height: 2 * r + 6 } });
}

function rule(ctx, truth, y) {
  ctx.fillStyle = "#333";
  ctx.fillRect(MARGIN, y, PAGE.width - 2 * MARGIN, 3);
  truth.preserved.push({ kind: "rule", bbox: { x: MARGIN, y, width: PAGE.width - 2 * MARGIN, height: 3 } });
}

/** A box drawn around text (a notice). The text inside must stay editable. */
function frame(ctx, truth, x, y, w, h) {
  ctx.strokeStyle = "#222";
  ctx.lineWidth = 4;
  ctx.strokeRect(x, y, w, h);
  truth.preserved.push({ kind: "rule", bbox: { x: x - 2, y: y - 2, width: w + 4, height: h + 4 } });
}

/** Simulates a worse scan: downsample, upsample, speckle. Text positions are unchanged. */
function degrade(canvas, rand, { scale, speckle }) {
  const small = createCanvas(Math.round(PAGE.width * scale), Math.round(PAGE.height * scale));
  small.getContext("2d").drawImage(canvas, 0, 0, small.width, small.height);
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(small, 0, 0, PAGE.width, PAGE.height);
  const img = ctx.getImageData(0, 0, PAGE.width, PAGE.height);
  for (let i = 0; i < img.data.length; i += 4) {
    if (rand() < speckle) {
      const v = rand() < 0.5 ? 0 : 255;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    }
  }
  ctx.putImageData(img, 0, 0);
}

function makeDoc({ name, seed, family, sizePt, preserved, degradeWith }) {
  const rand = rng(seed);
  const canvas = createCanvas(PAGE.width, PAGE.height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, PAGE.width, PAGE.height);
  const truth = { name, synthetic: true, dpi: DPI, page: PAGE, lines: [], words: [], preserved: [] };

  const body = { family, weight: 400, italic: false, sizePx: pt(sizePt) };
  const heading = { ...body, weight: 700, sizePx: pt(sizePt * 1.6) };

  let y = MARGIN;
  // Logo sits top-right, fully above the rule under the heading.
  if (preserved.includes("logo")) logo(ctx, truth, PAGE.width - MARGIN - pt(40), y - pt(20), pt(40));
  y += heading.sizePx;
  drawLine(ctx, truth, name.includes("invoice") ? "Sample Invoice" : "Sample Lease Agreement", MARGIN, y, heading);
  y += Math.round(heading.sizePx * 0.9);
  if (preserved.includes("rule")) rule(ctx, truth, y);
  y += Math.round(body.sizePx * 1.8);

  const [date, amount, ref] = fakeId(rand);
  drawLine(ctx, truth, `Date: ${date}   Amount: ${amount}   ${ref}`, MARGIN, y, body);
  y += Math.round(body.sizePx * 2);

  for (let p = 0; p < 4; p++) {
    const text = Array.from({ length: 3 }, () => sentence(rand, 8 + Math.floor(rand() * 8))).join(" ");
    if (p === 1 && preserved.includes("frame")) {
      // Boxed notice: the frame is kept as pixels, the words inside stay text.
      const pad = Math.round(body.sizePx * 0.6);
      const top = y - body.sizePx - pad;
      y = paragraph(ctx, truth, text, y, body);
      frame(ctx, truth, MARGIN - pad, top, PAGE.width - 2 * MARGIN + 2 * pad, y - top - Math.round(body.sizePx * 0.35) + pad);
      y += pad;
    } else y = paragraph(ctx, truth, text, y, body);
    y += Math.round(body.sizePx * 0.6);
  }
  const em = { ...body, italic: true };
  y = paragraph(ctx, truth, sentence(rand, 10), y, em);

  y += pt(30);
  if (preserved.includes("signature")) signature(ctx, truth, rand, MARGIN, y, pt(160), pt(40));
  if (preserved.includes("seal")) seal(ctx, truth, PAGE.width - MARGIN - pt(50), y + pt(30), pt(45));
  y += pt(55);
  drawLine(ctx, truth, "Authorized signature", MARGIN, y, body);

  if (degradeWith) degrade(canvas, rand, degradeWith);

  writeFileSync(`${OUT}/${name}.png`, canvas.toBuffer("image/png"));
  writeFileSync(`${OUT}/${name}.truth.json`, JSON.stringify(truth, null, 1) + "\n");
  console.log(`${name}: ${truth.words.length} words, ${truth.preserved.length} preserved regions`);
}

mkdirSync(OUT, { recursive: true });
makeDoc({ name: "lease-serif-clean", seed: 1, family: "Liberation Serif", sizePt: 11, preserved: ["logo", "rule", "signature"] });
makeDoc({ name: "invoice-carlito-scan", seed: 2, family: "Carlito", sizePt: 10, preserved: ["logo", "rule", "seal"], degradeWith: { scale: 0.55, speckle: 0.004 } });
makeDoc({ name: "notice-boxed-scan", seed: 4, family: "Carlito", sizePt: 11, preserved: ["logo", "frame", "signature"], degradeWith: { scale: 0.6, speckle: 0.003 } });
makeDoc({ name: "lease-mono-fax", seed: 3, family: "Liberation Mono", sizePt: 10, preserved: ["rule", "signature", "seal"], degradeWith: { scale: 0.38, speckle: 0.012 } });

// --- Showcase documents for the README screenshots ----------------------------
// This project's own MIT License (LICENSE) set as a scanned page, in three scan
// qualities. The MIT License has no logo, so none is drawn; the signature and
// seal show what is kept as scanned. Written to tests/fixtures/showcase/, which
// the OCR eval does not read.

function makeLicenseDoc({ name, seed, family, sizePt, preserved, degradeWith }) {
  const rand = rng(seed);
  const canvas = createCanvas(PAGE.width, PAGE.height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, PAGE.width, PAGE.height);
  const truth = { name, synthetic: true, dpi: DPI, page: PAGE, lines: [], words: [], preserved: [] };
  const body = { family, weight: 400, italic: false, sizePx: pt(sizePt) };
  const heading = { ...body, weight: 700, sizePx: pt(sizePt * 1.6) };
  const [title, ...paras] = readFileSync("LICENSE", "utf8").trim().split(/\n\s*\n/).map((p) => p.replace(/\s+/g, " ").trim());

  let y = MARGIN + heading.sizePx;
  drawLine(ctx, truth, title, MARGIN, y, heading);
  y += Math.round(heading.sizePx * 0.9);
  if (preserved.includes("rule")) rule(ctx, truth, y);
  y += Math.round(body.sizePx * 1.8);
  for (const text of paras) {
    y = paragraph(ctx, truth, text, y, body);
    y += Math.round(body.sizePx * 0.6);
  }
  y += pt(30);
  if (preserved.includes("signature")) signature(ctx, truth, rand, MARGIN, y, pt(160), pt(40));
  if (preserved.includes("seal")) seal(ctx, truth, PAGE.width - MARGIN - pt(50), y + pt(30), pt(45));
  y += pt(55);
  drawLine(ctx, truth, "Copyright holder", MARGIN, y, body);

  if (degradeWith) degrade(canvas, rand, degradeWith);
  mkdirSync(`${OUT}/showcase`, { recursive: true });
  writeFileSync(`${OUT}/showcase/${name}.png`, canvas.toBuffer("image/png"));
  writeFileSync(`${OUT}/showcase/${name}.truth.json`, JSON.stringify(truth, null, 1) + "\n");
  console.log(`showcase/${name}: ${truth.words.length} words`);
}

makeLicenseDoc({ name: "mit-license-clean", seed: 11, family: "Liberation Serif", sizePt: 11, preserved: ["rule", "signature"] });
makeLicenseDoc({ name: "mit-license-scan", seed: 12, family: "Carlito", sizePt: 11, preserved: ["rule", "seal"], degradeWith: { scale: 0.55, speckle: 0.004 } });
makeLicenseDoc({ name: "mit-license-fax", seed: 13, family: "Liberation Mono", sizePt: 10, preserved: ["rule", "signature", "seal"], degradeWith: { scale: 0.38, speckle: 0.012 } });

// --- PDFs for the viewer and (later) PDF OCR ----------------------------------
// Built with pdf-lib. A scanned PDF (page images) and a text PDF (real text in a
// standard font, which pdf.js only renders if its self-hosted font data loads).

const LETTER = [612, 792];
// Fixed dates so the PDFs are byte-for-byte reproducible.
const FIXED_DATE = new Date("2026-01-01T00:00:00Z");
const stamp = (pdf, title) => {
  pdf.setTitle(title);
  pdf.setProducer("ocr-doc-editor fixtures");
  pdf.setCreator("ocr-doc-editor fixtures");
  pdf.setCreationDate(FIXED_DATE);
  pdf.setModificationDate(FIXED_DATE);
};

async function scannedPdf() {
  const pdf = await PDFDocument.create();
  stamp(pdf, "Synthetic scanned document");
  for (const name of ["lease-serif-clean", "invoice-carlito-scan"]) {
    const png = await pdf.embedPng(readFileSync(`${OUT}/${name}.png`));
    pdf.addPage(LETTER).drawImage(png, { x: 0, y: 0, width: LETTER[0], height: LETTER[1] });
  }
  writeFileSync(`${OUT}/scan-2-pages.pdf`, await pdf.save({ useObjectStreams: false }));
  console.log("scan-2-pages.pdf: 2 image pages");
}

async function textPdf() {
  const pdf = await PDFDocument.create();
  stamp(pdf, "Synthetic text document");
  const font = await pdf.embedFont(StandardFonts.TimesRoman);
  const bold = await pdf.embedFont(StandardFonts.TimesRomanBold);
  const page = pdf.addPage(LETTER);
  page.drawText("Sample Notice", { x: 72, y: 700, size: 22, font: bold });
  page.drawRectangle({ x: 72, y: 688, width: 468, height: 1.5, color: rgb(0.2, 0.2, 0.2) });
  const rand = rng(7);
  let y = 660;
  for (let i = 0; i < 12; i++) {
    page.drawText(sentence(rand, 9), { x: 72, y, size: 12, font });
    y -= 20;
  }
  writeFileSync(`${OUT}/text-letter.pdf`, await pdf.save({ useObjectStreams: false }));
  console.log("text-letter.pdf: 1 text page (Times)");
}

await scannedPdf();
await textPdf();
