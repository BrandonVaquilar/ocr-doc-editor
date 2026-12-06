import type { RankRequest } from "./validate.ts";

/**
 * Scores readings of handwritten lines with a small language model
 * (SmolLM2-360M-Instruct, int8, on the CPU). It never generates text: for each
 * reading it measures how likely the model finds it as the next line of a
 * person's notes, after the lines chosen before it on the page:
 *
 *   likely = log P(reading) + 2 per letter
 *
 * (the letter credit keeps short or split readings from winning). Measured on
 * src/verify/pairs.cases.ts: the true reading is chosen 39 of 40 times. A
 * per-token score to flag nonsense was tried and dropped: OCR's letter salad
 * scored as fluent as real lines.
 */
export interface LineScores {
  likely: number[];
}
export type Scorer = (lines: RankRequest["lines"], deadline: number) => Promise<LineScores[]>;

const PROMPT = "My handwritten notes:\n";
/** Lines of the page given as context: the readings chosen just before. */
const CONTEXT_LINES = 3;
const LETTER_CREDIT = 2;

export class DeadlineError extends Error {}

export async function loadScorer(modelDir: string, name: string): Promise<Scorer> {
  const T = await import("@huggingface/transformers");
  T.env.allowRemoteModels = false; // the files are installed with the service; nothing is fetched
  T.env.allowLocalModels = true;
  T.env.localModelPath = modelDir.endsWith("/") ? modelDir : `${modelDir}/`;
  T.env.useBrowserCache = false;
  T.env.useFSCache = false;
  const tokenizer = await T.AutoTokenizer.from_pretrained(name);
  const model = await T.AutoModelForCausalLM.from_pretrained(name, { dtype: "q8", device: "cpu" });

  /** Sum of log-probabilities of `text` (and the line break after it) following `prefix`. */
  async function logProb(prefix: string, text: string): Promise<number> {
    const pre = tokenizer.encode(prefix, { add_special_tokens: false });
    const all = tokenizer.encode(prefix + text + "\n", { add_special_tokens: false });
    const ids = new T.Tensor("int64", BigInt64Array.from(all.map(BigInt)), [1, all.length]);
    const mask = new T.Tensor("int64", new BigInt64Array(all.length).fill(1n), [1, all.length]);
    const { logits } = (await model({ input_ids: ids, attention_mask: mask })) as { logits: { dims: number[]; data: Float32Array } };
    const vocab = logits.dims[2]!, d = logits.data;
    let sum = 0;
    for (let i = pre.length; i < all.length; i++) {
      const off = (i - 1) * vocab;
      let max = -Infinity;
      for (let v = 0; v < vocab; v++) if (d[off + v]! > max) max = d[off + v]!;
      let z = 0;
      for (let v = 0; v < vocab; v++) z += Math.exp(d[off + v]! - max);
      sum += d[off + all[i]!]! - max - Math.log(z);
    }
    return sum;
  }

  return async (lines, deadline) => {
    const chosen: string[] = [];
    const out: LineScores[] = [];
    for (const line of lines) {
      const prefix = PROMPT + chosen.slice(-CONTEXT_LINES).map((l) => `- ${l}\n`).join("") + "- ";
      const likely: number[] = [];
      for (const r of line.readings) {
        if (Date.now() > deadline) throw new DeadlineError("out of time");
        likely.push((await logProb(prefix, r)) + LETTER_CREDIT * r.replace(/[^\p{L}]/gu, "").length);
      }
      chosen.push(line.readings[likely.indexOf(Math.max(...likely))]!);
      out.push({ likely });
    }
    return out;
  };
}
