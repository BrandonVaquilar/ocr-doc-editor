import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GlobalFonts, createCanvas } from "@napi-rs/canvas";

/** The lines written on the synthetic note. */
export const NOTE_LINES = ["Please call the plumber about the kitchen sink", "Meet me at the park on Friday morning", "Bring the signed forms back by noon"];

/**
 * A synthetic handwritten note (no real person's writing): a printed heading,
 * then lines in the Caveat handwriting font (OFL), each letter wobbled in
 * size, angle and height the way a pen does. Seeded, so every run is the same.
 */
export function handwrittenNote(): string {
  GlobalFonts.registerFromPath("node_modules/@fontsource/caveat/files/caveat-latin-400-normal.woff2", "Caveat");
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const c = createCanvas(1700, 1100), g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = "#111";
  g.font = "44px serif";
  g.fillText("Visitor Notes", 120, 140);
  g.fillStyle = "#1a2a6c";
  NOTE_LINES.forEach((text, i) => {
    let x = 130;
    const y = 300 + i * 130;
    for (const ch of text) {
      const size = 62 + rand() * 6;
      g.font = `${size.toFixed(1)}px Caveat`;
      g.save();
      g.translate(x, y + rand() * 5 + (x - 130) * 0.012);
      g.rotate(rand() * 0.14);
      g.fillText(ch, 0, 0);
      g.restore();
      x += g.measureText(ch).width + rand() * 2;
    }
  });
  const root = join(mkdtempSync(join(tmpdir(), "ocr-e2e-")), "Notes");
  mkdirSync(root);
  writeFileSync(join(root, "note.png"), c.toBuffer("image/png"));
  return root;
}
