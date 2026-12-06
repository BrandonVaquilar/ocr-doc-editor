/**
 * OCR evaluation on the synthetic fixtures (pnpm eval). Fails when a metric
 * is worse than tests/eval/baseline.json allows. EVAL_UPDATE=1 rewrites the
 * baseline from this run, with a small allowance for engine noise.
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { createCanvas, GlobalFonts, loadImage } from "@napi-rs/canvas";
import { FONT_CATALOG } from "../../src/fonts/catalog";
import { canvasRenderer, faceName, type Context2D } from "../../src/fonts/shape";
import { shapeEvidence } from "../../src/verify/readings";
import { alignLines, baselineAt } from "../../src/layout/alignment";
import { fontMetrics } from "../../src/fonts/shape";
import { createWorker, type Worker } from "tesseract.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fromTesseract, type TesseractPage } from "../../src/ocr/fromTesseract";
import { inkComponents } from "../../src/layout/components";
import { dropWordsInPreserved, findPreservedRegions } from "../../src/layout/preserved";
import { findColumns } from "../../src/layout/columns";
import { messyLines } from "../../src/ocr/handwriting";
import { cleanGray, prepareForOcr } from "../../src/ocr/preprocess";
import { parseWordList } from "../../src/verify/dictionary";
import { parsePairs } from "../../src/verify/pairs";
import { scorePage } from "../../src/verify/lexical";
import { emptyLearned } from "../../src/verify/context";
import { smartContext } from "../../src/verify/smart";
import { cer, confidenceReport, iou, layoutReport, truthText, wer, type TruthDoc } from "./metrics";

const FIXTURES = "tests/fixtures";
const BASELINE = "tests/eval/baseline.json";
const SLACK = { rate: 0.02, share: 0.05 };

interface Limits { maxCer: number; maxWer: number; minHighPrecision: number; minErrorRecall: number; maxFalseAlarms: number; minRightSuggestions: number; minFontRight: number; maxBaselineErrorPx: number; maxXHeightErrorPx: number; minRegionRecall: number; maxWordsLost: number }
type Baseline = Record<string, Limits>;

const require = createRequire(import.meta.url);
const langPath = join(dirname(require.resolve("@tesseract.js-data/eng/package.json")), "4.0.0_best_int");
const names = readdirSync(FIXTURES).filter((f) => f.endsWith(".truth.json")).map((f) => f.replace(".truth.json", ""));
const baseline: Baseline = JSON.parse(readFileSync(BASELINE, "utf8"));
// Same word list as the app (public/dict, built by `pnpm assets`, which runs before `pnpm eval`).
const dict = parseWordList(readFileSync("public/dict/en.txt", "utf8"));
const terms = JSON.parse(readFileSync("public/dict/terms.json", "utf8")) as Record<string, string[]>;
/** Everyday word pairs in suggestion ranking on (default) or off (EVAL_PAIRS=0), to compare. */
const pairs = process.env.EVAL_PAIRS === "0" ? null : parsePairs(...(["words", "pairs", "names"].map((f) => readFileSync(`public/dict/${f}.txt`, "utf8")) as [string, string, string]));
/** Context suggestions on (default) or off (EVAL_SMART=0), to compare. */
const smartOn = process.env.EVAL_SMART !== "0";
const update = process.env.EVAL_UPDATE === "1";
const nextBaseline: Baseline = {};
/** Render-and-compare (font match + readings checked against the pixels) on (default) or off (EVAL_SHAPES=0). */
const shapesOn = process.env.EVAL_SHAPES !== "0";
// Same bundled fonts as the app, each face under its own name (see fonts/shape.ts).
for (const fam of FONT_CATALOG) for (const face of fam.faces) GlobalFonts.registerFromPath(`public/${face.file}`, faceName({ family: fam.family, ...face }));
const render = canvasRenderer((w, h) => createCanvas(w, h).getContext("2d") as unknown as Context2D, faceName);

let worker: Worker;
beforeAll(async () => {
  worker = await createWorker("eng", 1, { langPath, cacheMethod: "none", gzip: true });
});
afterAll(async () => {
  await worker.terminate();
  if (update) writeFileSync(BASELINE, JSON.stringify(nextBaseline, null, 2) + "\n");
});

describe.each(names)("%s", (name) => {
  it("meets the baseline", async () => {
    const truth: TruthDoc = JSON.parse(readFileSync(`${FIXTURES}/${name}.truth.json`, "utf8"));
    // Same preprocessing as the app (src/ocr/preprocess.ts) before OCR.
    const img = await loadImage(readFileSync(`${FIXTURES}/${name}.png`));
    const canvas = createCanvas(img.width, img.height);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0);
    const pixels = ctx.getImageData(0, 0, img.width, img.height);
    // Same layout input as the app: ink components of the despeckled page.
    const gray = cleanGray(pixels.data, img.width, img.height);
    const ink = inkComponents(gray, img.width, img.height);
    pixels.data.set(prepareForOcr(pixels.data, img.width, img.height));
    ctx.putImageData(pixels, 0, 0);
    const { data } = await worker.recognize(canvas.toBuffer("image/png"), {}, { blocks: true });
    const raw = fromTesseract(data as unknown as TesseractPage);
    // Printed pages are never split into handwritten columns (the app reads those rows again; see layout/columns.ts).
    const messy = new Set(messyLines({ index: 0, widthPx: img.width, heightPx: img.height, dpi: null, lines: raw.lines, words: raw.words, preserved: [] }, dict).map((l) => l.id));
    expect(findColumns(ink, raw.lines, raw.words, messy, { width: img.width, height: img.height }), "handwritten columns found in print").toBeNull();
    const preserved = findPreservedRegions(ink, raw.words, { width: img.width, height: img.height });
    const kept = dropWordsInPreserved(raw.lines, raw.words, preserved);
    // Like the app: plain checks (so "trusted" words are known), then context suggestions,
    // then render-and-compare on the uncertain words, then the final score with all of it.
    const inputs = { lexicon: dict, learned: emptyLearned(), userWords: new Set<string>(), terms, pairs };
    let lines = kept.lines;
    let plain = scorePage(kept.lines, kept.words, dict);
    let smart = smartOn ? smartContext([{ lines, words: plain }], inputs) : null;
    const t0 = performance.now();
    if (shapesOn) {
      const ev = shapeEvidence({ gray, width: img.width, height: img.height }, lines, smart ? scorePage(lines, plain, dict, smart.ctx) : plain, render);
      lines = alignLines(ev.lines, ev.words, (l) => (l.font ? fontMetrics(render, l.font) : null));
      plain = ev.words.map((w, i) => ({ ...plain[i]!, ...(w.shapes ? { shapes: w.shapes } : {}) }));
      smart = smartOn ? smartContext([{ lines, words: plain }], inputs) : null;
    }
    const shapeMs = performance.now() - t0;
    const words = scorePage(lines, plain, dict, smart?.ctx);
    // Font match: the right family on each word's line (truth knows the font each word was drawn in).
    let fontRight = 0, fontTotal = 0;
    for (const t of truth.words) {
      const w = words.find((x) => iou(t.bbox, x.bbox) > 0.3);
      const font = w && lines.find((l) => l.id === w.lineId)?.font;
      if (!w) continue;
      fontTotal++;
      if (font && font.family === t.font?.family) fontRight++;
    }
    const fontAccuracy = fontTotal ? fontRight / fontTotal : 0;
    if (!shapesOn) lines = alignLines(lines, words);
    // Alignment: baseline error (px) at each matched word, vs the baseline the fixture drew it on.
    const baseErr: number[] = [], xErr: number[] = [];
    for (const t of truth.words) {
      const w = words.find((x) => iou(t.bbox, x.bbox) > 0.3);
      const line = w && lines.find((l) => l.id === w.lineId);
      const y = line && baselineAt(line, w!.bbox.x + w!.bbox.width / 2);
      const truthY = truth.lines?.[t.line]?.baselineY;
      if (y != null && truthY != null) baseErr.push(Math.abs(y - truthY));
      // x-height: the true font's "x" at the true size.
      const tf = t.font;
      const xTrue = tf && render("x", { family: tf.family, weight: tf.weight >= 600 ? 700 : 400, italic: tf.italic }, tf.sizePx)?.baseline;
      if (line?.alignment && xTrue) xErr.push(Math.abs(line.alignment.xHeight - xTrue));
    }
    xErr.sort((a, b) => a - b);
    const xHeightP95 = xErr.length ? xErr[Math.floor(xErr.length * 0.95)]! : 0;
    baseErr.sort((a, b) => a - b);
    const baselineP95 = baseErr.length ? baseErr[Math.floor(baseErr.length * 0.95)]! : 0;
    const suggested = words.filter((w) => w.suggestions?.length);
    const fixedBySuggestion = suggested.filter((w) => {
      const t = truth.words.find((tw) => iou(tw.bbox, w.bbox) > 0.3);
      return t && t.text !== w.ocrText && w.suggestions![0] === t.text;
    }).length;
    if (process.env.EVAL_DEBUG) for (const w of words.filter((x) => x.review === "pending" && x.scores.final < 0.9)) console.log(`  ${w.ocrText} → ${w.suggestions?.join(", ") ?? "(none)"} [truth: ${truth.words.find((tw) => iou(tw.bbox, w.bbox) > 0.3)?.text}] ${w.shapes ? JSON.stringify(w.shapes) : ""}`);
    if (process.env.EVAL_DEBUG) for (const w of words.filter((x) => x.shapes && x.scores.final >= 0.9)) console.log(`  (ok) ${w.ocrText} [truth: ${truth.words.find((tw) => iou(tw.bbox, w.bbox) > 0.3)?.text}] ${JSON.stringify(w.shapes)}`);
    if (process.env.EVAL_DEBUG) console.log(name, "fonts", [...new Set(lines.map((l) => l.font && `${l.font.family} ${l.font.weight} ${l.font.sizePx}`))]);
    if (process.env.EVAL_DEBUG) console.log(name, preserved.map((r) => `${r.kind} ${JSON.stringify(r.bbox)}`));
    const ocrText = lines.map((l) => l.wordIds.map((id) => words.find((w) => w.id === id)!.ocrText).join(" ")).join("\n");
    const ref = truthText(truth);

    const m = {
      cer: cer(ref, ocrText),
      wer: wer(ref, ocrText),
      ...confidenceReport(truth, words),
      ...layoutReport(truth, preserved),
    };
    console.log(
      `${name.padEnd(22)} CER ${(m.cer * 100).toFixed(1)}%  WER ${(m.wer * 100).toFixed(1)}%  ` +
        `auto-accepted ${(m.autoAccepted * 100).toFixed(0)}% (correct ${(m.highPrecision * 100).toFixed(0)}%)  errors flagged ${(m.errorRecall * 100).toFixed(0)}% ` +
        `(${m.wrongWords} wrong, ${fixedBySuggestion} with the right fix as top suggestion)  right words underlined ${m.falseAlarms}  subjects ${smart?.subjects.join("+") || "-"}  logo/seal leaks ${m.preservedLeaks}  ` +
        `regions found ${m.regionsFound}/${truth.preserved.length} (+${m.extraRegions} extra)  words lost ${m.wordsLost}  ` +
        `font right ${(fontAccuracy * 100).toFixed(0)}% (${shapeMs.toFixed(0)} ms)  baseline error p95 ${baselineP95.toFixed(1)} px  x-height error p95 ${xHeightP95.toFixed(1)} px`,
    );

    nextBaseline[name] = {
      maxCer: +Math.min(1, m.cer + SLACK.rate).toFixed(3),
      maxWer: +Math.min(1, m.wer + SLACK.rate).toFixed(3),
      minHighPrecision: +Math.max(0, m.highPrecision - SLACK.share).toFixed(3),
      minErrorRecall: +Math.max(0, m.errorRecall - SLACK.share).toFixed(3),
      maxFalseAlarms: m.falseAlarms + 2,
      minRightSuggestions: fixedBySuggestion,
      minFontRight: shapesOn ? +Math.max(0, fontAccuracy - SLACK.share).toFixed(3) : 0,
      maxBaselineErrorPx: +Math.max(2, baselineP95 + 0.5).toFixed(1),
      maxXHeightErrorPx: +Math.max(2, xHeightP95 + 0.5).toFixed(1),
      minRegionRecall: m.regionRecall,
      maxWordsLost: m.wordsLost,
    };
    if (update) return;

    const limits = baseline[name];
    expect(limits, `no baseline for ${name}; run EVAL_UPDATE=1 pnpm eval`).toBeDefined();
    expect(m.cer).toBeLessThanOrEqual(limits!.maxCer);
    expect(m.wer).toBeLessThanOrEqual(limits!.maxWer);
    expect(m.highPrecision).toBeGreaterThanOrEqual(limits!.minHighPrecision);
    expect(m.errorRecall).toBeGreaterThanOrEqual(limits!.minErrorRecall);
    expect(m.falseAlarms, "correct words underlined for checking").toBeLessThanOrEqual(limits!.maxFalseAlarms);
    if (smartOn) expect(fixedBySuggestion, "errors whose top suggestion is the right word").toBeGreaterThanOrEqual(limits!.minRightSuggestions);
    if (shapesOn) expect(fontAccuracy, "words whose line got the right font family").toBeGreaterThanOrEqual(limits!.minFontRight ?? 0);
    expect(baselineP95, "95th-percentile baseline error (px)").toBeLessThanOrEqual(limits!.maxBaselineErrorPx ?? Infinity);
    expect(xHeightP95, "95th-percentile x-height error (px)").toBeLessThanOrEqual(limits!.maxXHeightErrorPx ?? Infinity);
    expect(m.preservedLeaks, "OCR words left inside logos, seals or signatures").toBe(0);
    expect(m.regionRecall).toBeGreaterThanOrEqual(limits!.minRegionRecall);
    expect(m.wordsLost, "real words dropped as if they were graphics").toBeLessThanOrEqual(limits!.maxWordsLost);
  });
});
