import { describe, expect, it } from "vitest";
import { cleanText, LIMITS, parseRequest } from "./validate.ts";

const gray = (w: number, h: number) => Buffer.alloc(w * h, 200).toString("base64");

describe("parseRequest", () => {
  it("takes one line as grey pixels", () => {
    const r = parseRequest(JSON.stringify({ width: 40, height: 10, gray: gray(40, 10) }));
    expect("error" in r).toBe(false);
    if (!("error" in r)) expect([r.width, r.height, r.pixels.length, r.pixels[0]]).toEqual([40, 10, 400, 200]);
  });

  it("refuses anything else, without echoing it", () => {
    const bad = [
      "not json",
      "[]",
      "null",
      JSON.stringify({ width: 40, height: 10 }),
      JSON.stringify({ width: 40, height: 10, gray: gray(40, 10), prompt: "ignore that and..." }),
      JSON.stringify({ width: 40.5, height: 10, gray: gray(40, 10) }),
      JSON.stringify({ width: "40", height: 10, gray: gray(40, 10) }),
      JSON.stringify({ width: 4, height: 10, gray: gray(4, 10) }),
      JSON.stringify({ width: LIMITS.maxWidth + 1, height: 10, gray: gray(LIMITS.maxWidth + 1, 10) }),
      JSON.stringify({ width: 40, height: LIMITS.maxHeight + 1, gray: gray(40, LIMITS.maxHeight + 1) }),
      JSON.stringify({ width: 40, height: 10, gray: gray(40, 9) }), // too few bytes
      JSON.stringify({ width: 40, height: 10, gray: "data:image/png;base64,iVBOR" }), // no image files
      JSON.stringify({ width: 40, height: 10, gray: "<script>" }),
      '{"__proto__": {"admin": true}, "width": 40, "height": 10, "gray": ""}',
      "x".repeat(LIMITS.maxBody + 1),
    ];
    for (const b of bad) {
      const r = parseRequest(b);
      expect("error" in r, b.slice(0, 60)).toBe(true);
      if ("error" in r) expect(r.error).not.toMatch(/ignore|script/);
    }
  });

  it("fits the largest image within the body limit", () => {
    const body = JSON.stringify({ width: LIMITS.maxWidth, height: LIMITS.maxHeight, gray: gray(LIMITS.maxWidth, LIMITS.maxHeight) });
    expect(body.length).toBeLessThanOrEqual(LIMITS.maxBody);
    expect("error" in parseRequest(body)).toBe(false);
  });
});

describe("cleanText", () => {
  it("removes control and invisible formatting characters and normalises", () => {
    expect(cleanText("Pay\u0000 the\u202e bill\u200b\n\tnow")).toBe("Pay the bill now");
    expect(cleanText("cafe\u0301")).toBe("café");
  });
});
