import type { LineImage } from "./validate.ts";
import { cleanText, LIMITS } from "./validate.ts";

/**
 * Reads one line of handwriting from its pixels with a vision-language model
 * (Qwen3-VL-2B-Instruct, 4-bit, on the CPU). The instruction is fixed here;
 * the request carries only pixels. The answer is cut to its first line, a
 * phrase the model repeats is kept once, and a reading stuck in a loop
 * ("dakdakdak…") is dropped.
 *
 * Measured on 65 lines of a real handwritten note (a scan and a phone photo):
 * 63% of the words read right and 64% of the words it gave right, against 26%
 * and 18% for the in-browser handwriting model (TrOCR small); about 2.7 s a
 * line on a 4-core server. Florence-2-large: 22% and 21%.
 */
export type Reader = (image: LineImage, deadline: number) => Promise<string>;

const INSTRUCTION = "Transcribe the handwritten text in this image exactly as written. Output only the text. If there is no text, output nothing.";
const MAX_NEW_TOKENS = 32;

export class DeadlineError extends Error {}

/** The model's answer as one clean line, or "" when it's a loop. */
export function tidyReading(raw: string): string {
  let t = cleanText(raw.split("\n")[0] ?? "");
  if (/(.{2,6}?)\1{4,}/u.test(t.replace(/\s/g, ""))) return "";
  const w = t.split(" ");
  for (let n = 1; n <= 4; n++)
    for (let i = 0; i + 2 * n <= w.length; i++)
      if (w.slice(i, i + n).join(" ") === w.slice(i + n, i + 2 * n).join(" ")) return w.slice(0, i + n).join(" ");
  t = t.slice(0, LIMITS.maxChars);
  return t;
}

export async function loadReader(modelDir: string, name: string): Promise<Reader> {
  const T = await import("@huggingface/transformers");
  T.env.allowRemoteModels = false; // installed with the service; nothing is fetched
  T.env.allowLocalModels = true;
  T.env.localModelPath = modelDir.endsWith("/") ? modelDir : `${modelDir}/`;
  T.env.useBrowserCache = false;
  T.env.useFSCache = false;
  const processor = await T.AutoProcessor.from_pretrained(name);
  const model = await T.Qwen3VLForConditionalGeneration.from_pretrained(name, {
    dtype: { embed_tokens: "q4", vision_encoder: "q4", decoder_model_merged: "q4" },
    device: "cpu",
  });
  const prompt = processor.apply_chat_template([{ role: "user", content: [{ type: "image" }, { type: "text", text: INSTRUCTION }] }], { add_generation_prompt: true });

  return async (image, deadline) => {
    if (Date.now() > deadline) throw new DeadlineError("out of time");
    // Grey pixels straight from the request: no image file is ever decoded here.
    const raw = new T.RawImage(new Uint8ClampedArray(image.pixels), image.width, image.height, 1).rgb();
    const inputs = await processor(prompt, raw);
    const out = (await model.generate({ ...inputs, max_new_tokens: MAX_NEW_TOKENS, do_sample: false })) as { slice: (...a: unknown[]) => unknown };
    const promptLength = (inputs as { input_ids: { dims: number[] } }).input_ids.dims.at(-1)!;
    const [text] = processor.batch_decode(out.slice(null, [promptLength, null]) as never, { skip_special_tokens: true }) as string[];
    return tidyReading(text ?? "");
  };
}
