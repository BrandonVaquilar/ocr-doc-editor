/**
 * The only request the service takes, checked strictly: one line of a page,
 * as grey pixels (one byte each, row by row), base64. No image file format is
 * accepted, so no image decoder ever sees what a visitor sends. Anything else
 * is refused with a short reason (never echoing the input back).
 */
export interface LineImage {
  width: number;
  height: number;
  pixels: Uint8Array;
}

export const LIMITS = {
  /** Bytes of JSON: the largest image as base64, plus a little. */
  maxBody: 360_000,
  maxWidth: 1600,
  maxHeight: 160,
  minSide: 8,
  /** Characters of a reading sent back. */
  maxChars: 160,
} as const;

/** NFC, no control or format characters (zero-width, bidi overrides), single spaces. */
export function cleanText(s: string): string {
  return s.normalize("NFC").replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cs}]/gu, " ").replace(/\s+/g, " ").trim();
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

export function parseRequest(body: string): LineImage | { error: string } {
  if (body.length > LIMITS.maxBody) return { error: "too large" };
  let v: unknown;
  try {
    v = JSON.parse(body);
  } catch {
    return { error: "not JSON" };
  }
  if (!isPlainObject(v) || Object.keys(v).sort().join() !== "gray,height,width") return { error: "expected {width, height, gray}" };
  const { width, height, gray } = v;
  if (!Number.isInteger(width) || !Number.isInteger(height)) return { error: "width and height are whole numbers" };
  const w = width as number, h = height as number;
  if (w < LIMITS.minSide || h < LIMITS.minSide || w > LIMITS.maxWidth || h > LIMITS.maxHeight) return { error: `${LIMITS.minSide} to ${LIMITS.maxWidth} × ${LIMITS.maxHeight} pixels` };
  if (typeof gray !== "string" || !BASE64.test(gray)) return { error: "gray is base64" };
  const pixels = Buffer.from(gray, "base64");
  if (pixels.length !== w * h) return { error: "gray has one byte per pixel" };
  return { width: w, height: h, pixels: new Uint8Array(pixels) };
}
