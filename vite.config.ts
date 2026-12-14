import { realpathSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

/**
 * Strict Content Security Policy for the production build. Everything (OCR
 * engine, fonts, language data) is served from 'self'. Not applied in dev,
 * where Vite's hot reload needs a websocket and inline styles.
 */
export const CSP = [
  "default-src 'self'",
  // Exact path: allows the consent-gated analytics snippet, not Cloudflare's auto-injected copy.
  "script-src 'self' 'wasm-unsafe-eval' https://static.cloudflareinsights.com/beacon.min.js",
  "worker-src 'self'",
  "connect-src 'self' https://cloudflareinsights.com",
  "img-src 'self' blob: data:",
  "font-src 'self'",
  "style-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join("; ");

function cspPlugin(): Plugin {
  return {
    name: "csp-meta",
    apply: "build",
    transformIndexHtml: () => [
      { tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: CSP }, injectTo: "head-prepend" },
    ],
  };
}

/**
 * The handwriting model runs on ONNX Runtime's plain WebAssembly build (CPU),
 * not the WebGPU build transformers.js asks for: half the download, and its
 * runtime files are self-hosted in public/ort/ (scripts/copy-assets.mjs).
 */
const ortWasm = join(realpathSync("node_modules/@huggingface/transformers"), "../../onnxruntime-web/dist/ort.wasm.min.mjs");

export default defineConfig({
  // Relative base so the static build works on GitHub Pages under /<repo>/.
  base: "./",
  resolve: { alias: [{ find: /^onnxruntime-web\/webgpu$/, replacement: ortWasm }] },
  server: { host: "127.0.0.1" },
  plugins: [cspPlugin()],
  test: { environment: "node", include: ["src/**/*.test.ts", "tests/**/*.test.ts"] },
});
