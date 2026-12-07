/** Shared domain model. Every pipeline stage reads and writes these types. No DOM here. */

/** Axis-aligned box in page pixel coordinates (origin top-left). */
export interface BBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Fraction from 0 to 1. */
export type Probability = number;

export type ConfidenceBucket = "high" | "medium-high" | "medium" | "low";

export interface FontMatch {
  family: string; // e.g. "Liberation Serif"
  weight: number; // 400 regular, 700 bold
  italic: boolean;
  sizePx: number;
  /** How well the rendered font matched the original crop. */
  score: Probability;
}

/** Per-line geometry used to place edited text exactly where the original sat. */
export interface LineAlignment {
  baselineY: number;
  xHeight: number;
  capHeight: number;
  /** Rotation of the line in degrees, positive = clockwise. */
  skewDeg: number;
}

export interface WordScores {
  /** Confidence reported by the OCR engine. */
  ocr: Probability;
  /** Similarity of the OCR text re-rendered in the matched font vs. the original crop (Phase 6). */
  render?: Probability;
  /** Dictionary / pattern checks (dates, amounts). */
  lexical?: Probability;
  /** Combined score that decides the review bucket. */
  final: Probability;
}

export type ReviewStatus = "pending" | "accepted" | "corrected";

export interface Word {
  id: string;
  lineId: string;
  bbox: BBox;
  /** Text as read by OCR. Never overwritten; corrections go in `correctedText`. */
  ocrText: string;
  /** Other readings from the OCR engine or the verifier, best first. */
  alternatives: string[];
  correctedText?: string;
  /** When the correction was made (ISO time), for the change log in exports. */
  correctedAt?: string;
  /** Likely corrections from the word checks (dictionary + context), best first. */
  suggestions?: string[];
  /**
   * How well each candidate reading, drawn in the line's font, matches the
   * scan (0–1), e.g. { "due,": 0.81, "due.": 0.93 }. Only for uncertain words.
   */
  shapes?: Record<string, number>;
  scores: WordScores;
  review: ReviewStatus;
  /** Read by the handwriting model (the line read badly as print). */
  handwritten?: boolean;
}

export interface Line {
  id: string;
  bbox: BBox;
  wordIds: string[];
  alignment?: LineAlignment;
  font?: FontMatch;
  /** Read again as handwriting, and that reading kept. */
  handwritten?: boolean;
}

/** Ink that is not text and must stay as original pixels. */
export type PreservedKind = "logo" | "seal" | "stamp" | "signature" | "rule" | "graphic";

export interface PreservedRegion {
  id: string;
  kind: PreservedKind;
  bbox: BBox;
  /** Preserved regions are always locked; the flag is explicit so the editor can check it. */
  locked: true;
}

export interface Page {
  index: number;
  widthPx: number;
  heightPx: number;
  dpi: number;
  /** Key of the original, read-only page bitmap in project storage. */
  originalImageKey: string;
  lines: Line[];
  words: Word[];
  preserved: PreservedRegion[];
}

/** One entry in the change log shipped with exports. */
export interface ChangeLogEntry {
  at: string; // ISO timestamp
  pageIndex: number;
  wordId: string;
  from: string;
  to: string;
}

export interface Project {
  id: string;
  createdAt: string;
  source: {
    fileName: string;
    mimeType: string;
    /** SHA-256 of the uploaded file, hex. Proves which original the edits are based on. */
    sha256: string;
  };
  pages: Page[];
  changeLog: ChangeLogEntry[];
  /** Page-wide changes to how the pages look (e.g. cleaned up), in words. */
  adjustments?: string[];
}

/** OCR output for one page, in pixel coordinates of the image OCR saw. */
export interface PageOcr {
  index: number;
  widthPx: number;
  heightPx: number;
  /** 300 for PDFs (rendered at OCR_DPI); null for images, whose DPI is unknown. */
  dpi: number | null;
  /** How far the page was turned (clockwise degrees) to read it upright: scanned sideways, upside down or crooked. Boxes are on the turned page. */
  rotation?: number;
  /** The page was a mirror image (e.g. a front-camera photo) and was read flipped back, before turning. */
  mirrored?: boolean;
  lines: Line[];
  words: Word[];
  /** Logos, seals, signatures, rules and frames: kept as original pixels. Words OCR read inside them are removed. */
  preserved: PreservedRegion[];
}

/** OCR output for a whole document, stored next to its original file. */
export interface DocumentOcr {
  docId: string;
  /** Engine and model, so results can be redone when either changes. */
  engine: string;
  preprocess: string;
  /** Layout (preserved-region) method. */
  layout: string;
  /** Word checks (dictionary, patterns) that adjusted the scores; missing if none ran. */
  verify?: string;
  /** Detected subjects, most likely first (e.g. ["legal"]). */
  subjects?: string[];
  createdAt: string;
  pages: PageOcr[];
  /** How the pages are shown and exported (the original file never changes). */
  look?: PageLook;
  /**
   * The text as an editable document (headings and paragraphs), once the
   * user has edited it there. Until then it is built from the OCR words.
   */
  text?: TextDocument;
}

/** A document of text only, like a word processor's: no logos, seals or signatures. */
export interface TextDocument {
  blocks: TextBlock[];
  /** When the user last changed it (ISO time). */
  editedAt: string;
}

export interface TextBlock {
  kind: "heading" | "paragraph";
  align?: "center";
  runs: TextRun[];
}

export interface TextRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  /** A word OCR wasn't sure of (still as read): underlined until the user changes it. */
  check?: { page: number; wordId: string };
}

/** Page appearance options, saved per document. */
export interface PageLook {
  /** Background evened out to white and specks removed (editor/clean.ts). */
  clean?: boolean;
  /** Page turned so its lines run level, and tilted lines levelled (layout/straighten.ts). */
  straighten?: boolean;
}

/** Small summary kept on the library entry, so the tree can show it without loading results. */
export interface OcrSummary {
  pages: number;
  words: number;
  /** Pending words below the "high" bucket: what the review stage still has to ask about. */
  toReview: number;
  /** Mean OCR confidence, 0–1. */
  meanConfidence: number;
  /** Logos, seals and signatures kept as original pixels (missing in results saved before layout existed). */
  graphics?: number;
  /** Detected subjects, e.g. ["legal"]. */
  subjects?: string[];
}
