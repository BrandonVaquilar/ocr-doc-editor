/// <reference lib="webworker" />
import { inkComponents, type InkComponent } from "../layout/components";
import { cleanGray, grayToRgba } from "../ocr/preprocess";

/**
 * Runs OCR preprocessing off the main thread and encodes the result as PNG
 * (the format Tesseract reads fastest from a Blob), so the page never freezes.
 * Also returns the page's ink components, which layout uses to find logos,
 * seals and signatures.
 */
export interface PreprocessRequest {
  id: number;
  rgba: ArrayBuffer;
  width: number;
  height: number;
}
export type PreprocessResponse = { id: number; png: Blob; ink: InkComponent[] } | { id: number; error: string };

self.onmessage = async (e: MessageEvent<PreprocessRequest>) => {
  const { id, rgba, width, height } = e.data;
  try {
    const gray = cleanGray(new Uint8ClampedArray(rgba), width, height);
    const ink = inkComponents(gray, width, height);
    const out = grayToRgba(gray);
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext("2d")!.putImageData(new ImageData(out as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
    const png = await canvas.convertToBlob({ type: "image/png" });
    (self as unknown as Worker).postMessage({ id, png, ink } satisfies PreprocessResponse);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, error: String(err) } satisfies PreprocessResponse);
  }
};
