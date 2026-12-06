/**
 * The optional server reader (docs/SERVER.md): a stronger handwriting model
 * on the site's own server. Off unless the visitor turns it on. Sends one
 * line at a time, as small grey pixels (never the page, the file or its
 * name). The answer is checked strictly; anything unexpected, a timeout or an
 * error gives null, and the browser reads the line itself instead.
 */
const KEY = "ocr.serverRead";
const TIMEOUT_MS = 60_000;
/** The service's limits (server/src/validate.ts). */
export const SERVER_LIMITS = { maxWidth: 1600, maxHeight: 160, minSide: 8, maxChars: 160 } as const;

export function serverReadOn(): boolean {
  try {
    return localStorage.getItem(KEY) === "on";
  } catch {
    return false;
  }
}
export function setServerRead(on: boolean): void {
  try {
    if (on) localStorage.setItem(KEY, "on");
    else localStorage.removeItem(KEY);
  } catch {
    // storage blocked: stays off
  }
}

/**
 * The line as grey pixels (one byte each), shrunk to fit the service's
 * limits by averaging; null if it's too small to read.
 */
export function lineImage(img: { width: number; height: number; data: Uint8ClampedArray }): { width: number; height: number; gray: Uint8Array } | null {
  const s = Math.min(1, SERVER_LIMITS.maxHeight / img.height, SERVER_LIMITS.maxWidth / img.width);
  const width = Math.round(img.width * s), height = Math.round(img.height * s);
  if (width < SERVER_LIMITS.minSide || height < SERVER_LIMITS.minSide) return null;
  const gray = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y / s), y1 = Math.max(y0 + 1, Math.min(img.height, Math.floor((y + 1) / s)));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x / s), x1 = Math.max(x0 + 1, Math.min(img.width, Math.floor((x + 1) / s)));
      let sum = 0;
      for (let yy = y0; yy < y1; yy++)
        for (let xx = x0; xx < x1; xx++) {
          const p = (yy * img.width + xx) * 4;
          sum += 0.299 * img.data[p]! + 0.587 * img.data[p + 1]! + 0.114 * img.data[p + 2]!;
        }
      gray[y * width + x] = Math.round(sum / ((y1 - y0) * (x1 - x0)));
    }
  }
  return { width, height, gray };
}

function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** The server's reading of one line, or null (off, busy, down, or an answer of the wrong shape). */
export async function readOnServer(img: { width: number; height: number; data: Uint8ClampedArray }, signal?: AbortSignal, baseUrl: string = document.baseURI): Promise<string | null> {
  const line = lineImage(img);
  if (!line) return null;
  try {
    const res = await fetch(new URL("api/read", baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ width: line.width, height: line.height, gray: base64(line.gray) }),
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok || !/^application\/json/.test(res.headers.get("content-type") ?? "")) return null;
    return checkAnswer(await res.json());
  } catch {
    return null;
  }
}

/** The reading, if the answer is exactly {text: a short string}; cleaned of control characters. Else null. */
export function checkAnswer(body: unknown): string | null {
  if (typeof body !== "object" || body === null || Array.isArray(body) || Object.keys(body).join() !== "text") return null;
  const text = (body as { text: unknown }).text;
  if (typeof text !== "string" || text.length > SERVER_LIMITS.maxChars) return null;
  return text.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim();
}
