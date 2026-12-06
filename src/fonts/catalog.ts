/** Fonts bundled in public/fonts. Keep in sync with public/fonts/README.md. */

export type FontCategory = "serif" | "sans" | "mono";

export interface FontFace {
  weight: 400 | 700;
  italic: boolean;
  /** Path relative to the app base URL. */
  file: string;
}

export interface FontFamily {
  family: string;
  category: FontCategory;
  /** The commercial font this one is metric-compatible with. */
  standsInFor: string;
  license: "OFL-1.1";
  faces: FontFace[];
}

const STYLES = [
  { suffix: "Regular", weight: 400, italic: false },
  { suffix: "Bold", weight: 700, italic: false },
  { suffix: "Italic", weight: 400, italic: true },
  { suffix: "BoldItalic", weight: 700, italic: true },
] as const;

function faces(dir: string, filePrefix: string): FontFace[] {
  return STYLES.map((s) => ({
    weight: s.weight,
    italic: s.italic,
    file: `fonts/${dir}/${filePrefix}-${s.suffix}.ttf`,
  }));
}

export const FONT_CATALOG: readonly FontFamily[] = [
  { family: "Liberation Serif", category: "serif", standsInFor: "Times New Roman", license: "OFL-1.1", faces: faces("liberation", "LiberationSerif") },
  { family: "Liberation Sans", category: "sans", standsInFor: "Arial", license: "OFL-1.1", faces: faces("liberation", "LiberationSans") },
  { family: "Liberation Mono", category: "mono", standsInFor: "Courier New", license: "OFL-1.1", faces: faces("liberation", "LiberationMono") },
  { family: "Carlito", category: "sans", standsInFor: "Calibri", license: "OFL-1.1", faces: faces("carlito", "Carlito") },
  { family: "Caladea", category: "serif", standsInFor: "Cambria", license: "OFL-1.1", faces: faces("caladea", "Caladea") },
];

/** The file of one face, e.g. Carlito bold upright; undefined if not bundled. */
export function faceFile(family: string, weight: number, italic: boolean): string | undefined {
  return FONT_CATALOG.find((f) => f.family === family)?.faces.find((f) => f.weight === weight && f.italic === italic)?.file;
}
