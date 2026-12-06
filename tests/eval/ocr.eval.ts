/**
 * OCR evaluation on the synthetic fixtures (pnpm eval). Fails when a metric
 * is worse than tests/eval/baseline.json allows. EVAL_UPDATE=1 rewrites the
 * baseline from this run, with a small allowance for engine noise.
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { createWorker, type Worker } from "tesseract.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fromTesseract, type TesseractPage } from "../../src/ocr/fromTesseract";
import { inkComponents } from "../../src/layout/components";
import { dropWordsInPreserved, findPreservedRegions } from "../../src/layout/preserved";
import { cleanGray, prepareForOcr } from "../../src/ocr/preprocess";
import { parseWordList } from "../../src/verify/dictionary";
import { scorePage } from "../../src/verify/lexical";
import { cer, confidenceReport, layoutReport, truthText, wer, type TruthDoc } from "./metrics";

const FIXTURES = "tests/fixtures";
const BASELINE = "tests/eval/baseline.json";
const SLACK = { rate: 0.02, share: 0.05 };

interface Limits { maxCer: number; maxWer: number; minHighPrecision: number; minErrorRecall: number; maxFalseAlarms: number; minRegionRecall: number; maxWordsLost: number }
type Baseline = Record<string, Limits>;

const require = createRequire(import.meta.url);
const langPath = join(dirname(require.resolve("@tesseract.js-data/eng/package.json")), "4.0.0_best_int");
const names = readdirSync(FIXTURES).filter((f) => f.endsWith(".truth.json")).map((f) => f.replace(".truth.json", ""));
const baseline: Baseline = JSON.parse(readFileSync(BASELINE, "utf8"));
// Same word list as the app (public/dict, built by `pnpm assets`, which runs before `pnpm eval`).
const dict = parseWordList(readFileSync("public/dict/en.txt", "utf8"));
const update = process.env.EVAL_UPDATE === "1";
const nextBaseline: Baseline = {};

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
    const ink = inkComponents(cleanGray(pixels.data, img.width, img.height), img.width, img.height);
    pixels.data.set(prepareForOcr(pixels.data, img.width, img.height));
    ctx.putImageData(pixels, 0, 0);
    const { data } = await worker.recognize(canvas.toBuffer("image/png"), {}, { blocks: true });
    const raw = fromTesseract(data as unknown as TesseractPage);
    const preserved = findPreservedRegions(ink, raw.words, { width: img.width, height: img.height });
    const kept = dropWordsInPreserved(raw.lines, raw.words, preserved);
    const lines = kept.lines;
    const words = scorePage(kept.lines, kept.words, dict);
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
        `(${m.wrongWords} wrong)  right words underlined ${m.falseAlarms}  logo/seal leaks ${m.preservedLeaks}  ` +
        `regions found ${m.regionsFound}/${truth.preserved.length} (+${m.extraRegions} extra)  words lost ${m.wordsLost}`,
    );

    nextBaseline[name] = {
      maxCer: +Math.min(1, m.cer + SLACK.rate).toFixed(3),
      maxWer: +Math.min(1, m.wer + SLACK.rate).toFixed(3),
      minHighPrecision: +Math.max(0, m.highPrecision - SLACK.share).toFixed(3),
      minErrorRecall: +Math.max(0, m.errorRecall - SLACK.share).toFixed(3),
      maxFalseAlarms: m.falseAlarms + 2,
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
    expect(m.preservedLeaks, "OCR words left inside logos, seals or signatures").toBe(0);
    expect(m.regionRecall).toBeGreaterThanOrEqual(limits!.minRegionRecall);
    expect(m.wordsLost, "real words dropped as if they were graphics").toBeLessThanOrEqual(limits!.maxWordsLost);
  });
});
