import { defineConfig } from "vitest/config";

export default defineConfig({
  // Relative base so the static build works on GitHub Pages under /<repo>/.
  base: "./",
  server: { host: "127.0.0.1" },
  test: { environment: "node" },
});
