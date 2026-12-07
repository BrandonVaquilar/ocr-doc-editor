import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkAnswer, lineImage, readOnServer, resetServerCheck } from "./serverCheck";

const rgba = (width: number, height: number, v = 100) => ({ width, height, data: new Uint8ClampedArray(width * height * 4).fill(v) });
const json = (status: number, body: unknown, type = "application/json") => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "Content-Type": type } });
beforeEach(() => resetServerCheck());
afterEach(() => vi.unstubAllGlobals());
/** A stand-in site: `health` answers api/health, `read` answers api/read. */
function site(read: () => Response | Promise<Response>, health: () => Response = () => json(200, { ok: true })) {
  const f = vi.fn(async (url: URL) => (String(url).endsWith("/api/health") ? health() : read()));
  vi.stubGlobal("fetch", f);
  return { reads: () => f.mock.calls.filter(([u]) => String(u).endsWith("/api/read")) as unknown as [URL, RequestInit][] };
}
const answer = (status: number, body: unknown, type?: string) => site(() => json(status, body, type));
const READ = () => readOnServer(rgba(40, 10), undefined, "https://site.test/");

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
    const s = answer(200, { text: "1. change doctor -> NEXT year" });
    expect(await READ()).toBe("1. change doctor -> NEXT year");
    const [url, init] = s.reads()[0]!;
    expect(String(url)).toBe("https://site.test/api/read");
    expect(init.credentials).toBe("omit");
    const body = JSON.parse(init.body as string);
    expect(Object.keys(body).sort()).toEqual(["gray", "height", "width"]);
    expect(atob(body.gray).length).toBe(400);
  });

  it("falls back (null) when busy, and asks again for the next line", async () => {
    const s = answer(503, { error: "busy" });
    expect(await READ()).toBeNull();
    expect(await READ()).toBeNull();
    expect(s.reads()).toHaveLength(2);
  });

  it("falls back on odd answers or errors, and then stops asking for a while", async () => {
    for (const fail of [() => json(200, "<html>", "text/html"), () => json(500, "oops", "text/plain"), () => Promise.reject(new TypeError("offline"))]) {
      resetServerCheck();
      const s = site(fail);
      expect(await READ()).toBeNull();
      expect(await READ()).toBeNull();
      expect(s.reads()).toHaveLength(1);
    }
  });

  it("asks nothing where the site has no reader (a copy, or the tests)", async () => {
    for (const health of [() => json(404, "not found", "text/plain"), () => json(200, "<!doctype html>", "text/html"), () => json(200, { ok: false })]) {
      resetServerCheck();
      const s = site(() => json(200, { text: "never" }), health);
      expect(await READ()).toBeNull();
      expect(s.reads()).toHaveLength(0);
    }
  });
});

describe("checkAnswer", () => {
  it("accepts only {text: a short string}, cleaned", () => {
    expect(checkAnswer({ text: "vendor‮\u0000" })).toBe("vendor");
    expect(checkAnswer({ text: "" })).toBe("");
    for (const bad of [null, [], {}, { text: 5 }, { text: "x".repeat(161) }, { text: "ok", html: "<b>" }]) expect(checkAnswer(bad)).toBeNull();
  });
});
