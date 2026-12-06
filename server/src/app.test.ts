import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createApp, type AppOptions } from "./app.ts";
import { DEFAULT_LIMITS } from "./limits.ts";
import { DeadlineError, type Scorer } from "./score.ts";

const ORIGIN = "https://ocr.example.test";
/** A stand-in model: longer readings score higher. */
const fake: Scorer = async (lines) => lines.map((l) => ({ likely: l.readings.map((r) => r.length) }));

let server: Server | null = null;
const logs: string[] = [];
async function start(o: Partial<AppOptions> = {}) {
  const app = createApp({ scorer: fake, origins: [ORIGIN], log: (l) => logs.push(l), ...o });
  server = createServer((req, res) => void app(req, res));
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
afterEach(() => {
  server?.close();
  server = null;
  logs.length = 0;
});

const post = (base: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${base}/api/rank`, { method: "POST", headers: { "Content-Type": "application/json", Origin: ORIGIN, "CF-Connecting-IP": "203.0.113.9", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const page = { lines: [{ readings: ["Pay the phone bill", "Pay bit"] }] };

describe("the service", () => {
  it("scores a page and logs nothing about who sent what", async () => {
    const base = await start();
    const r = await post(base, page);
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(await r.json()).toEqual({ lines: [{ likely: [18, 7] }] });
    expect(logs.join("\n")).not.toMatch(/phone|203\.0\.113/);
  });

  it("refuses other sites, other methods and paths, non-JSON and big bodies", async () => {
    const base = await start();
    expect((await post(base, page, { Origin: "https://evil.example" })).status).toBe(403);
    expect((await fetch(`${base}/api/rank`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status).toBe(403);
    expect((await post(base, page, { "Content-Type": "text/plain" })).status).toBe(415);
    expect((await fetch(`${base}/api/rank`, { headers: { Origin: ORIGIN } })).status).toBe(405);
    expect((await fetch(`${base}/etc/passwd`)).status).toBe(404);
    expect((await fetch(`${base}/api/health`)).status).toBe(200);
    expect((await post(base, { lines: [{ readings: ["x".repeat(9000)] }, { readings: ["y".repeat(9000)] }] })).status).toBe(413);
    expect((await post(base, { lines: [{ readings: ["ok"] }], extra: 1 })).status).toBe(400);
  });

  it("slows a visitor down, but not the others", async () => {
    const base = await start({ limits: { ...DEFAULT_LIMITS, burst: 2, perMinute: 1 } });
    expect((await post(base, page)).status).toBe(200);
    expect((await post(base, page)).status).toBe(200);
    const third = await post(base, page);
    expect(third.status).toBe(429);
    expect(Number(third.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await post(base, page, { "CF-Connecting-IP": "198.51.100.4" })).status).toBe(200);
  });

  it("answers busy when a page takes too long, and never leaks error details", async () => {
    const slow: Scorer = async () => {
      throw new DeadlineError("out of time");
    };
    const base = await start({ scorer: slow });
    const r = await post(base, page);
    expect(r.status).toBe(503);
    const broken = await start({ scorer: async () => { throw new Error("/opt/ocr-model/models secret path"); } });
    const e = await post(broken, page, { "CF-Connecting-IP": "198.51.100.5" });
    expect(e.status).toBe(500);
    expect(await e.text()).not.toContain("/opt");
  });
});
