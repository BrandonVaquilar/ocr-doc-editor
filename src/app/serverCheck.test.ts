import { afterEach, describe, expect, it, vi } from "vitest";
import { checkAnswer, rankOnServer, sendable } from "./serverCheck";

const lines = [["Pay the phone bill", "Pay tho phono bit"], ["vendor", "vendow"]];
afterEach(() => vi.unstubAllGlobals());
const answer = (status: number, body: unknown, type = "application/json") =>
  vi.stubGlobal("fetch", vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "Content-Type": type } })));

describe("rankOnServer", () => {
  it("sends only the readings, as JSON, without cookies, and returns the scores", async () => {
    answer(200, { lines: [{ likely: [3, -20] }, { likely: [7, -7] }] });
    expect(await rankOnServer(lines, undefined, "https://site.test/")).toEqual([[3, -20], [7, -7]]);
    const [url, init] = (fetch as unknown as { mock: { calls: [URL, RequestInit][] } }).mock.calls[0]!;
    expect(String(url)).toBe("https://site.test/api/rank");
    expect(init.credentials).toBe("omit");
    expect(JSON.parse(init.body as string)).toEqual({ lines: lines.map((readings) => ({ readings })) });
  });

  it("falls back (null) on errors, busy, odd answers and unsendable input", async () => {
    answer(503, { error: "busy" });
    expect(await rankOnServer(lines, undefined, "https://site.test/")).toBeNull();
    answer(200, "<html>", "text/html");
    expect(await rankOnServer(lines, undefined, "https://site.test/")).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    expect(await rankOnServer(lines, undefined, "https://site.test/")).toBeNull();
    expect(await rankOnServer([["x".repeat(161), "y"]], undefined, "https://site.test/")).toBeNull();
    expect(await rankOnServer([], undefined, "https://site.test/")).toBeNull();
  });
});

describe("checkAnswer", () => {
  it("accepts exactly one finite number per reading, nothing else", () => {
    expect(checkAnswer({ lines: [{ likely: [1, 2] }, { likely: [3, 4] }] }, lines)).toEqual([[1, 2], [3, 4]]);
    for (const bad of [null, {}, { lines: [] }, { lines: [{ likely: [1] }, { likely: [3, 4] }] }, { lines: [{ likely: [1, "2"] }, { likely: [3, 4] }] }, { lines: [{ likely: [1, NaN] }, { likely: [3, 4] }] }, { lines: [{ likely: [1, 1e9] }, { likely: [3, 4] }] }, { lines: [{ text: "<script>" }, { likely: [3, 4] }] }])
      expect(checkAnswer(bad, lines)).toBeNull();
  });
});

describe("sendable", () => {
  it("trims and keeps readings within the service's limit", () => {
    expect(sendable("  Pay  toll ")).toBe("Pay toll");
    expect(sendable("x".repeat(161))).toBeNull();
    expect(sendable("  ")).toBeNull();
  });
});
