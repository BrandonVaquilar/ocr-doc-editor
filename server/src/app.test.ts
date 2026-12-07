import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createApp, type AppOptions } from "./app.ts";
import { DEFAULT_LIMITS } from "./limits.ts";
import { DeadlineError, type Reader } from "./read.ts";

const ORIGIN = "https://ocr.example.test";
/** A stand-in model: says how big the image was. */
const fake: Reader = async (img) => `line ${img.width}x${img.height}`;

let server: Server | null = null;
const logs: string[] = [];
async function start(o: Partial<AppOptions> = {}) {
  const app = createApp({ reader: fake, origins: [ORIGIN], log: (l) => logs.push(l), ...o });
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
  fetch(`${base}/api/read`, { method: "POST", headers: { "Content-Type": "application/json", Origin: ORIGIN, "CF-Connecting-IP": "203.0.113.9", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const page = { width: 40, height: 10, gray: Buffer.alloc(400, 255).toString("base64") };

describe("the service", () => {
  it("reads a line and logs nothing about who sent what", async () => {
    const base = await start();
    const r = await post(base, page);
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(await r.json()).toEqual({ text: "line 40x10" });
    expect(logs.join("\n")).not.toMatch(/line 40|203\.0\.113/);
  });

  it("refuses other sites, other methods and paths, non-JSON and big bodies", async () => {
    const base = await start();
    expect((await post(base, page, { Origin: "https://evil.example" })).status).toBe(403);
    expect((await fetch(`${base}/api/read`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status).toBe(403);
    expect((await post(base, page, { "Content-Type": "text/plain" })).status).toBe(415);
    expect((await fetch(`${base}/api/read`, { headers: { Origin: ORIGIN } })).status).toBe(405);
    expect((await fetch(`${base}/etc/passwd`)).status).toBe(404);
    expect((await fetch(`${base}/api/health`)).status).toBe(200);
    expect((await post(base, { width: 40, height: 10, gray: "A".repeat(400_000) })).status).toBe(413);
    expect((await post(base, { ...page, extra: 1 })).status).toBe(400);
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
    const slow: Reader = async () => {
      throw new DeadlineError("out of time");
    };
    const base = await start({ reader: slow });
    const r = await post(base, page);
    expect(r.status).toBe(503);
    const broken = await start({ reader: async () => { throw new Error("/opt/ocr-model/models secret path"); } });
    const e = await post(broken, page, { "CF-Connecting-IP": "198.51.100.5" });
    expect(e.status).toBe(500);
    expect(await e.text()).not.toContain("/opt");
  });
});
