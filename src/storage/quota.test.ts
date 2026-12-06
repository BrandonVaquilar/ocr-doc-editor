import { describe, expect, it } from "vitest";
import { checkRoom, HEADROOM_BYTES, isNearlyFull } from "./quota";

const MB = 1024 * 1024;

describe("checkRoom", () => {
  it("lets an import through when there is room", () => {
    expect(checkRoom({ usage: 100 * MB, quota: 1000 * MB }, 10 * MB)).toEqual({ ok: true, nearlyFull: false });
  });
  it("warns when the import pushes usage past 80%", () => {
    expect(checkRoom({ usage: 700 * MB, quota: 1000 * MB }, 150 * MB)).toEqual({ ok: true, nearlyFull: true });
  });
  it("refuses an import that doesn't fit, keeping headroom", () => {
    const r = checkRoom({ usage: 900 * MB, quota: 1000 * MB }, 90 * MB);
    expect(r).toEqual({ ok: false, needed: 90 * MB, available: 100 * MB - HEADROOM_BYTES });
  });
  it("assumes room when the browser doesn't report a quota", () => {
    expect(checkRoom(null, 10_000 * MB).ok).toBe(true);
  });
});

describe("isNearlyFull", () => {
  it("is true from 80% usage", () => {
    expect(isNearlyFull({ usage: 80, quota: 100 })).toBe(true);
    expect(isNearlyFull({ usage: 79, quota: 100 })).toBe(false);
    expect(isNearlyFull(null)).toBe(false);
  });
});
