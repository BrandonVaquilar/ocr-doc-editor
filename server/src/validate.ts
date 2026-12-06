/**
 * The only request the service takes, checked strictly: the readings of a
 * page's unsure handwritten lines, in order. Anything else is refused with a
 * short reason (never echoing the input back).
 */
export interface RankRequest {
  lines: { readings: string[] }[];
}

export const LIMITS = {
  /** Bytes of JSON. */
  maxBody: 16_384,
  maxLines: 40,
  maxReadings: 3,
  /** Characters per reading, after cleaning. */
  maxChars: 160,
} as const;

/** NFC, no control or format characters (zero-width, bidi overrides), single spaces. */
export function cleanText(s: string): string {
  return s.normalize("NFC").replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cs}]/gu, " ").replace(/\s+/g, " ").trim();
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const onlyKeys = (o: Record<string, unknown>, keys: string[]) => Object.keys(o).every((k) => keys.includes(k));

export function parseRequest(body: string): RankRequest | { error: string } {
  if (body.length > LIMITS.maxBody) return { error: "too large" };
  let v: unknown;
  try {
    v = JSON.parse(body);
  } catch {
    return { error: "not JSON" };
  }
  if (!isPlainObject(v) || !onlyKeys(v, ["lines"]) || !Array.isArray(v.lines)) return { error: "expected {lines: [...]}" };
  if (v.lines.length < 1 || v.lines.length > LIMITS.maxLines) return { error: `1 to ${LIMITS.maxLines} lines` };
  const lines: RankRequest["lines"] = [];
  for (const line of v.lines) {
    if (!isPlainObject(line) || !onlyKeys(line, ["readings"]) || !Array.isArray(line.readings)) return { error: "each line is {readings: [...]}" };
    if (line.readings.length < 1 || line.readings.length > LIMITS.maxReadings) return { error: `1 to ${LIMITS.maxReadings} readings a line` };
    const readings: string[] = [];
    for (const r of line.readings) {
      if (typeof r !== "string") return { error: "readings are text" };
      const t = cleanText(r);
      if (!t || t.length > LIMITS.maxChars) return { error: `readings are 1 to ${LIMITS.maxChars} characters` };
      readings.push(t);
    }
    lines.push({ readings });
  }
  return { lines };
}
