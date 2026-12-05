import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FONT_CATALOG } from "./catalog";

describe("FONT_CATALOG", () => {
  it("points only at font files that exist in public/", () => {
    for (const fam of FONT_CATALOG) {
      for (const face of fam.faces) expect(existsSync(`public/${face.file}`), face.file).toBe(true);
    }
  });

  it("ships a license file next to every font folder", () => {
    const dirs = new Set(FONT_CATALOG.flatMap((f) => f.faces.map((x) => x.file.split("/")[1])));
    for (const dir of dirs) {
      expect(existsSync(`public/fonts/${dir}/OFL.txt`) || existsSync(`public/fonts/${dir}/LICENSE`), dir).toBe(true);
    }
  });
});
