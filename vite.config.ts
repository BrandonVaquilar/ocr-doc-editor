import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

/**
 * Strict Content Security Policy for the production build. Everything (OCR
 * engine, fonts, language data) is served from 'self'. Not applied in dev,
 * where Vite's hot reload needs a websocket and inline styles.
 */
export const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "connect-src 'self'",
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

export default defineConfig({
  // Relative base so the static build works on GitHub Pages under /<repo>/.
  base: "./",
  server: { host: "127.0.0.1" },
  plugins: [cspPlugin()],
  test: { environment: "node", include: ["src/**/*.test.ts", "tests/**/*.test.ts"] },
});
