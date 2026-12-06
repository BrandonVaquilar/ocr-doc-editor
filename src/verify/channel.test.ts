import { describe, expect, it } from "vitest";
import { channelCost, diffChunks } from "./channel";

describe("channelCost", () => {
  it("is cheap for typical OCR confusions and full price otherwise", () => {
    expect(channelCost("month", "rnonth")).toBeCloseTo(0.35);
    expect(channelCost("the", "Lhe")).toBeCloseTo(0.35);
    expect(channelCost("10107", "1o1o7")).toBeCloseTo(0.7);
    expect(channelCost("cat", "cab")).toBe(1);
    expect(channelCost("cat", "cat")).toBe(0);
    expect(channelCost("from", "form")).toBeCloseTo(0.8);
  });

  it("gets cheaper for confusions the user has corrected before", () => {
    expect(channelCost("cat", "cab", { "t>b": 1 })).toBeCloseTo(0.3);
    expect(channelCost("cat", "cab", { "t>b": 20 })).toBeCloseTo(0.05);
  });

  it("gives up beyond the limit", () => {
    expect(channelCost("agreement", "xyz")).toBe(Infinity);
    expect(channelCost("abc", "xyz", {}, 2)).toBe(Infinity);
  });
});

describe("diffChunks", () => {
  it("finds what OCR got wrong, grouped", () => {
    expect(diffChunks("the", "Lhe")).toEqual(["t>l"]);
    expect(diffChunks("month", "rnonth")).toEqual(["m>rn"]);
    expect(diffChunks("quantity", "guantily")).toEqual(["q>g", "t>l"]);
    expect(diffChunks("same", "same")).toEqual([]);
  });
});
