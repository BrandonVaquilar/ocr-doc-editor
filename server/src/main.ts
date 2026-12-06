import { createServer } from "node:http";
import { createApp } from "./app.ts";
import { loadReader } from "./read.ts";

/**
 * Starts the service on 127.0.0.1 (never another address): Caddy forwards
 * /api/* from the Cloudflare tunnel. Settings come from the environment
 * (see deploy/ocr-model.service); none of them are secrets.
 */
const PORT = Number(process.env.PORT ?? 4181);
const MODEL_DIR = process.env.MODEL_DIR ?? "/opt/ocr-model/models";
const MODEL = process.env.MODEL ?? "Qwen3-VL-2B-Instruct-ONNX";
const ORIGINS = (process.env.ALLOWED_ORIGINS ?? "https://ocr.brandonvaquilar.com").split(",").map((s) => s.trim()).filter(Boolean);

const reader = await loadReader(MODEL_DIR, MODEL);
const app = createApp({ reader, origins: ORIGINS });
const server = createServer({ maxHeaderSize: 8192, requestTimeout: 15_000, headersTimeout: 5_000, keepAliveTimeout: 5_000 }, (req, res) => {
  app(req, res).catch(() => {
    if (!res.headersSent) res.writeHead(500).end();
  });
});
server.maxHeadersCount = 40;
server.maxRequestsPerSocket = 20;
server.listen(PORT, "127.0.0.1", () => console.log(`ocr-model listening on 127.0.0.1:${PORT}, ${MODEL}`));
for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => server.close(() => process.exit(0)));
