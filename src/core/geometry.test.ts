import { describe, expect, it } from "vitest";
import { area, coveredBy, inflate, intersection, median, union } from "./geometry";

describe("geometry", () => {
  const a = { x: 0, y: 0, width: 10, height: 10 };
  const b = { x: 5, y: 5, width: 10, height: 10 };
  it("measures overlap", () => {
    expect(area(a)).toBe(100);
    expect(intersection(a, b)).toBe(25);
    expect(intersection(a, { x: 20, y: 0, width: 5, height: 5 })).toBe(0);
    expect(coveredBy(a, b)).toBe(0.25);
    expect(coveredBy({ x: 0, y: 0, width: 0, height: 5 }, a)).toBe(0);
  });
  it("combines and grows boxes", () => {
    expect(union(a, b)).toEqual({ x: 0, y: 0, width: 15, height: 15 });
    expect(inflate(a, 2)).toEqual({ x: -2, y: -2, width: 14, height: 14 });
  });
  it("finds medians", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNaN();
  });
});
