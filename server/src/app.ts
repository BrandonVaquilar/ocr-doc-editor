import type { IncomingMessage, ServerResponse } from "node:http";
import { createLimits, DEFAULT_LIMITS, type LimitOptions } from "./limits.ts";
import { DeadlineError, type Reader } from "./read.ts";
import { LIMITS, parseRequest } from "./validate.ts";

/**
 * The HTTP side: POST /api/read (one line's grey pixels in, its text out) and GET /api/health.
 * Checks run cheapest first: path and method, origin, type and size, then the
 * visitor's limits, and only then is the body read and the model run.
 */
export interface AppOptions {
  reader: Reader;
  /** Origins allowed to call (the site itself). */
  origins: readonly string[];
  limits?: LimitOptions;
  /** Compute time per request, ms. */
  computeMs?: number;
  log?: (line: string) => void;
}

const SECURITY_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
};

export function createApp(o: AppOptions) {
  const limits = createLimits(o.limits ?? DEFAULT_LIMITS);
  const computeMs = o.computeMs ?? 30_000;
  const log = o.log ?? ((l: string) => console.log(l));

  function send(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}) {
    if (res.headersSent) return;
    const json = JSON.stringify(body);
    res.writeHead(status, { ...SECURITY_HEADERS, "Content-Length": Buffer.byteLength(json), ...extra });
    res.end(json);
  }

  /** The body as text, or null if it's over the limit (the connection is then closed). */
  function readBody(req: IncomingMessage): Promise<string | null> {
    return new Promise((resolve) => {
      const chunks: Buffer[] = [];
      let size = 0;
      req.on("data", (c: Buffer) => {
        size += c.length;
        if (size > LIMITS.maxBody) {
          resolve(null);
          req.destroy();
        } else chunks.push(c);
      });
      req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      req.on("error", () => resolve(null));
    });
  }

  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const started = Date.now();
    const done = (status: number, body: unknown, extra?: Record<string, string>) => {
      send(res, status, body, extra);
      log(`${status} ${Date.now() - started} ms`); // never the image, the text or who sent it
    };
    const path = (req.url ?? "").split("?")[0];
    if (path === "/api/health" && req.method === "GET") return done(200, { ok: true });
    if (path !== "/api/read") return done(404, { error: "not found" });
    if (req.method !== "POST") return done(405, { error: "POST only" }, { Allow: "POST" });
    const origin = req.headers.origin;
    if (!origin || !o.origins.includes(origin)) return done(403, { error: "not from this site" });
    if (!/^application\/json(;|$)/i.test(req.headers["content-type"] ?? "")) return done(415, { error: "JSON only" });
    const length = Number(req.headers["content-length"]);
    if (!Number.isFinite(length) || length > LIMITS.maxBody) return done(413, { error: "too large" });

    // Who is asking: the address Cloudflare reports. The service listens on 127.0.0.1 only, behind Caddy and the tunnel.
    const visitor = String(req.headers["cf-connecting-ip"] ?? req.socket.remoteAddress ?? "?").slice(0, 64);
    const verdict = limits.admit(visitor);
    if (!verdict.ok) return done(verdict.status, { error: verdict.reason }, { "Retry-After": String(verdict.retryAfter) });

    const body = await readBody(req);
    if (body === null) return done(413, { error: "too large" });
    const request = parseRequest(body);
    if ("error" in request) return done(400, { error: request.error });

    try {
      const deadline = Date.now() + computeMs; // includes the wait in the queue
      const text = await limits.run(() => o.reader(request, deadline));
      if (text === "busy") return done(503, { error: "busy" }, { "Retry-After": "10" });
      return done(200, { text });
    } catch (err) {
      if (err instanceof DeadlineError) return done(503, { error: "busy" }, { "Retry-After": "10" });
      log(`error ${err instanceof Error ? err.name : "unknown"}`);
      return done(500, { error: "failed" });
    }
  };
}
