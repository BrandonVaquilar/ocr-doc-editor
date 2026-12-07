import { afterEach, describe, expect, it, vi } from "vitest";
import { checkAnswer, lineImage, readOnServer } from "./serverCheck";

const rgba = (width: number, height: number, v = 100) => ({ width, height, data: new Uint8ClampedArray(width * height * 4).fill(v) });
afterEach(() => vi.unstubAllGlobals());
const answer = (status: number, body: unknown, type = "application/json") =>
  vi.stubGlobal("fetch", vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "Content-Type": type } })));

describe("lineImage", () => {
  it("sends grey pixels, shrunk to fit the server's limits", () => {
    const small = lineImage(rgba(300, 60))!;
    expect([small.width, small.height, small.gray.length, small.gray[0]]).toEqual([300, 60, 18000, 100]);
    const big = lineImage(rgba(3000, 400))!;
    expect(big.height).toBe(160);
    expect(big.width).toBe(1200);
    expect(lineImage(rgba(20, 4))).toBeNull();
  });
});

describe("readOnServer", () => {
  it("sends only the line's grey pixels, without cookies, and returns the reading", async () => {
    answer(200, { text: "1. change doctor -> NEXT year" });
    expect(await readOnServer(rgba(40, 10), undefined, "https://site.test/")).toBe("1. change doctor -> NEXT year");
    const [url, init] = (fetch as unknown as { mock: { calls: [URL, RequestInit][] } }).mock.calls[0]!;
    expect(String(url)).toBe("https://site.test/api/read");
    expect(init.credentials).toBe("omit");
    const body = JSON.parse(init.body as string);
    expect(Object.keys(body).sort()).toEqual(["gray", "height", "width"]);
    expect(atob(body.gray).length).toBe(400);
  });

  it("falls back (null) on errors, busy and odd answers", async () => {
    answer(503, { error: "busy" });
    expect(await readOnServer(rgba(40, 10), undefined, "https://site.test/")).toBeNull();
    answer(200, "<html>", "text/html");
    expect(await readOnServer(rgba(40, 10), undefined, "https://site.test/")).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    expect(await readOnServer(rgba(40, 10), undefined, "https://site.test/")).toBeNull();
  });
});

describe("checkAnswer", () => {
  it("accepts only {text: a short string}, cleaned", () => {
    expect(checkAnswer({ text: "vendor‮\u0000" })).toBe("vendor");
    expect(checkAnswer({ text: "" })).toBe("");
    for (const bad of [null, [], {}, { text: 5 }, { text: "x".repeat(161) }, { text: "ok", html: "<b>" }]) expect(checkAnswer(bad)).toBeNull();
  });
});
