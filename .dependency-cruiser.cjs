/**
 * Module boundaries from docs/ARCHITECTURE.md, checked in CI (`pnpm lint:deps`).
 * Pipeline modules must stay free of UI code so they can run in Node and in workers.
 */
const PIPELINE = "^src/(ingest|ocr|layout|fonts|verify|export|library|storage|render|document)/";
const UI = "^src/(review|editor|ui|app)/";

module.exports = {
  forbidden: [
    {
      name: "core-is-independent",
      comment: "core holds shared types and pure helpers; it imports no other module.",
      severity: "error",
      from: { path: "^src/core/" },
      to: { path: "^src/", pathNot: "^src/core/" },
    },
    {
      name: "pipeline-not-ui",
      comment: "Pipeline modules never import UI or app code.",
      severity: "error",
      from: { path: PIPELINE },
      to: { path: UI },
    },
    {
      name: "only-app-imports-app",
      severity: "error",
      from: { path: "^src/", pathNot: "^src/(app/|main\\.ts$)" },
      to: { path: "^src/app/" },
    },
    {
      name: "verify-imports-only-core-and-fonts",
      severity: "error",
      from: { path: "^src/verify/" },
      to: { path: "^src/", pathNot: "^src/(core|fonts|verify)/" },
    },
    {
      name: "no-circular",
      severity: "error",
      from: {},
      to: { circular: true },
    },
    {
      name: "app-code-does-not-import-tests",
      comment: "Test files must not be imported by app code.",
      severity: "error",
      from: { pathNot: "\\.test\\.ts$" },
      to: { path: "\\.test\\.ts$" },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    // TypeScript 7 has no JS API for dependency-cruiser, so parse with swc.
    // Imports are relative, so no tsconfig path resolution is needed.
    parser: "swc",
  },
};
