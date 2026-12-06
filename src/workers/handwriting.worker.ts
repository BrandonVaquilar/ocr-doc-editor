/// <reference lib="webworker" />
import { RawImage, env, pipeline, type ImageToTextPipeline } from "@huggingface/transformers";

/**
 * Reads lines of handwriting with TrOCR (small, handwritten; quantized),
 * entirely on this device: the model and ONNX Runtime's WebAssembly files
 * are served by this site (public/models/, public/ort/) and nothing is
 * fetched from anywhere else. Loaded on first use (about 65 MB, then from the
 * browser's HTTP cache).
 */
export interface HandwritingRequest {
  id: number;
  baseUrl: string;
  /** RGBA pixels of one line. */
  rgba: ArrayBuffer;
  width: number;
  height: number;
}
export type HandwritingResponse = { id: number; text: string } | { id: number; error: string };

const MODEL = "trocr-small-handwritten";
let reader: Promise<ImageToTextPipeline> | null = null;

function load(baseUrl: string): Promise<ImageToTextPipeline> {
  if (reader) return reader;
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  // A path, not a full URL: transformers.js only checks which files a model has for local paths.
  env.localModelPath = new URL("models/", baseUrl).pathname;
  env.useBrowserCache = false; // the HTTP cache keeps the files; no second copy
  env.useWasmCache = false; // it would load the runtime from a blob: URL, which the CSP blocks
  const onnx = env.backends.onnx as { wasm?: { wasmPaths?: unknown; numThreads?: number } };
  if (onnx.wasm) {
    onnx.wasm.wasmPaths = { mjs: new URL("ort/ort-wasm-simd-threaded.mjs", baseUrl).href, wasm: new URL("ort/ort-wasm-simd-threaded.wasm", baseUrl).href };
    onnx.wasm.numThreads = 1; // threads need cross-origin isolation, which a static host can't promise
  }
  reader = pipeline("image-to-text", MODEL, { dtype: "q8", device: "wasm" }) as Promise<ImageToTextPipeline>;
  reader.catch(() => (reader = null));
  return reader;
}

self.onmessage = async (e: MessageEvent<HandwritingRequest>) => {
  const { id, baseUrl, rgba, width, height } = e.data;
  try {
    const read = await load(baseUrl);
    // Grey: the model was trained on grey scans and misreads coloured ink (a blue pen) badly.
    const image = new RawImage(new Uint8ClampedArray(rgba), width, height, 4).grayscale().rgb();
    const out = (await read(image, { max_new_tokens: 64 })) as { generated_text: string }[];
    (self as unknown as Worker).postMessage({ id, text: out[0]?.generated_text ?? "" } satisfies HandwritingResponse);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, error: String(err) } satisfies HandwritingResponse);
  }
};
