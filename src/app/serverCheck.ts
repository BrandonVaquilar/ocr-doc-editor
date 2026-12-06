/**
 * The optional language-model check on the site's server (docs/SERVER.md).
 * Off unless the visitor turns it on. Sends only the text of a page's unsure
 * handwritten lines (two readings each), never images. The answer is checked
 * strictly; anything unexpected, a timeout or an error gives null, and the
 * browser's own checks decide instead.
 */
const KEY = "ocr.serverCheck";
const TIMEOUT_MS = 45_000;
/** The service's limits (server/src/validate.ts): readings beyond them aren't sent. */
export const SERVER_LIMITS = { maxLines: 40, maxReadings: 3, maxChars: 160 } as const;

export function serverCheckOn(): boolean {
  try {
    return localStorage.getItem(KEY) === "on";
  } catch {
    return false;
  }
}
export function setServerCheck(on: boolean): void {
  try {
    if (on) localStorage.setItem(KEY, "on");
    else localStorage.removeItem(KEY);
  } catch {
    // storage blocked: stays off
  }
}

/** A sendable reading: trimmed, within the service's length limit. */
export const sendable = (t: string) => {
  const s = t.replace(/\s+/g, " ").trim();
  return s && s.length <= SERVER_LIMITS.maxChars ? s : null;
};

/**
 * How likely each reading is as a line of notes (higher is better), per line,
 * in the order given; null when the check is off, unavailable or answers
 * anything but the right shape.
 */
export async function rankOnServer(lines: readonly (readonly string[])[], signal?: AbortSignal, baseUrl: string = document.baseURI): Promise<number[][] | null> {
  if (!lines.length || lines.length > SERVER_LIMITS.maxLines || lines.some((l) => !l.length || l.length > SERVER_LIMITS.maxReadings || l.some((r) => !sendable(r)))) return null;
  try {
    const res = await fetch(new URL("api/rank", baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lines: lines.map((readings) => ({ readings })) }),
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok || !/^application\/json/.test(res.headers.get("content-type") ?? "")) return null;
    return checkAnswer(await res.json(), lines);
  } catch {
    return null;
  }
}

/** The answer, if it is exactly one finite, sane number per reading sent; else null. */
export function checkAnswer(body: unknown, lines: readonly (readonly string[])[]): number[][] | null {
  if (typeof body !== "object" || body === null || !Array.isArray((body as { lines?: unknown }).lines)) return null;
  const got = (body as { lines: unknown[] }).lines;
  if (got.length !== lines.length) return null;
  const out: number[][] = [];
  for (let i = 0; i < got.length; i++) {
    const likely = (got[i] as { likely?: unknown } | null)?.likely;
    if (!Array.isArray(likely) || likely.length !== lines[i]!.length) return null;
    if (!likely.every((x) => typeof x === "number" && Number.isFinite(x) && Math.abs(x) < 10_000)) return null;
    out.push(likely as number[]);
  }
  return out;
}
