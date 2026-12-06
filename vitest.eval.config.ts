import { defineConfig } from "vitest/config";

/** Slow OCR evaluation on the fixtures; separate from the unit tests. */
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/eval/**/*.eval.ts"],
    testTimeout: 180_000,
    hookTimeout: 120_000,
  },
});
