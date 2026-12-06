# fonts

Catalogue of bundled OFL fonts (`catalog.ts`) and render-and-compare (`shape.ts`):

- **Page fonts:** a sample of confidently read words is drawn in every bundled upright face, sized to each word's width; the face that also matches the height and the ink best is the page's family. Each line then gets its weight and size from its own words. Measured: the right family for 100% of words in the four fixtures (`pnpm eval`, "font right").
- **Readings:** an uncertain word's possible readings are drawn in its line's font and compared with the scan (soft overlap of blurred ink, contrast-normalized for faint print, ink-calibrated per page). Readings that differ only in their first letters are compared on just those letters.
- Pure and canvas-agnostic: callers pass a `TextRenderer` (OffscreenCanvas in the preprocess worker, @napi-rs/canvas in tests and the eval).

Imports: `core`.
