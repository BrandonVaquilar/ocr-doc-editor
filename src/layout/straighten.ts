import { intersection } from "../core/geometry";
import type { BBox, Line, PageOcr, Word } from "../core/types";

/**
 * "Straighten": how to turn a page so its text runs level, from the line
 * alignment (no pixels here; editor/painter.ts draws it):
 * 1. the whole page turns by its skew (the width-weighted median of the
 *    lines' tilt) about its centre;
 * 2. a line that still tilts after that (a pasted-in line, a curled page
 *    edge) is levelled on its own, about the start of its baseline.
 * Lines that cross a logo, seal or signature are left with the page turn
 * only. `straightenPage` moves the OCR boxes the same way, so underlines,
 * edits and the PDF text layer stay on the words.
 */
export interface LineLevel {
  lineId: string;
  /** Start of the line's baseline after the page turn: the line turns about it. */
  origin: { x: number; y: number };
  /** Tilt left after the page turn, in degrees (positive = clockwise); the line turns back by it. */
  angleDeg: number;
  /** The line's area after the page turn (where its pixels are taken from). */
  band: BBox;
}

export interface StraightenPlan {
  /** Page skew in degrees (positive = clockwise); the page turns back by it about its centre. */
  angleDeg: number;
  cx: number;
  cy: number;
  lines: LineLevel[];
}

/** Tilt smaller than this (degrees) is left alone: under a pixel across a page line. */
const MIN_PAGE = 0.05;
const MIN_LINE = 0.12;
/** Lines this short (page px) don't have a reliable tilt of their own. */
const MIN_LINE_WIDTH = 200;

export const STRAIGHTEN_ID = "straighten-v1";

/** Null when the page is already straight. */
export function planStraighten(page: PageOcr): StraightenPlan | null {
  const measured = page.lines.filter((l) => l.alignment && l.wordIds.length >= 2);
  if (!measured.length) return null;
  const angle = weightedMedian(measured.map((l) => ({ v: l.alignment!.skewDeg, w: l.bbox.width })));
  const plan: StraightenPlan = { angleDeg: Math.abs(angle) >= MIN_PAGE ? angle : 0, cx: page.widthPx / 2, cy: page.heightPx / 2, lines: [] };
  for (const l of measured) {
    const rest = l.alignment!.skewDeg - plan.angleDeg;
    if (Math.abs(rest) < MIN_LINE || l.bbox.width < MIN_LINE_WIDTH) continue;
    const band = turnBox(plan, pad(l.bbox, 2));
    if (page.preserved.some((r) => intersection(turnBox(plan, r.bbox), band) > 0)) continue;
    plan.lines.push({ lineId: l.id, origin: turn(plan, l.bbox.x, l.alignment!.baselineY), angleDeg: rest, band });
  }
  return plan.angleDeg || plan.lines.length ? plan : null;
}

/** Where a page point ends up: turned with the page, then levelled with its line (if it has one that is levelled). */
export function mapPoint(plan: StraightenPlan, x: number, y: number, lineId?: string): { x: number; y: number } {
  const p = turn(plan, x, y);
  const level = lineId ? plan.lines.find((l) => l.lineId === lineId) : undefined;
  return level ? rotate(p.x, p.y, level.origin.x, level.origin.y, -level.angleDeg) : p;
}

/** The box around a page box once moved (corners mapped, then the box around them). */
export function mapBox(plan: StraightenPlan, b: BBox, lineId?: string): BBox {
  const corners = [
    mapPoint(plan, b.x, b.y, lineId),
    mapPoint(plan, b.x + b.width, b.y, lineId),
    mapPoint(plan, b.x, b.y + b.height, lineId),
    mapPoint(plan, b.x + b.width, b.y + b.height, lineId),
  ];
  const xs = corners.map((c) => c.x), ys = corners.map((c) => c.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/**
 * The page's OCR as it sits on the straightened page: words, lines and
 * preserved regions moved, lines level (skew 0). Ids are unchanged.
 */
export function straightenPage(page: PageOcr, plan: StraightenPlan | null = planStraighten(page)): PageOcr {
  if (!plan) return page;
  // A word's box is moved by its centre, so the box keeps its size (rotating corners would grow it).
  const moveWord = (w: Word): Word => {
    const c = mapPoint(plan, w.bbox.x + w.bbox.width / 2, w.bbox.y + w.bbox.height / 2, w.lineId);
    return { ...w, bbox: { ...w.bbox, x: c.x - w.bbox.width / 2, y: c.y - w.bbox.height / 2 } };
  };
  const moveLine = (l: Line): Line => {
    const box = mapBox(plan, l.bbox, l.id);
    if (!l.alignment) return { ...l, bbox: box };
    const start = mapPoint(plan, l.bbox.x, l.alignment.baselineY, l.id);
    // Level after the move: whatever tilt the page turn and the line's own levelling took out.
    const level = plan.lines.find((x) => x.lineId === l.id);
    const skewDeg = +(l.alignment.skewDeg - plan.angleDeg - (level?.angleDeg ?? 0)).toFixed(2);
    return { ...l, bbox: box, alignment: { ...l.alignment, baselineY: start.y + Math.tan((skewDeg * Math.PI) / 180) * (box.x - start.x), skewDeg } };
  };
  return {
    ...page,
    words: page.words.map(moveWord),
    lines: page.lines.map(moveLine),
    preserved: page.preserved.map((r) => ({ ...r, bbox: turnBox(plan, r.bbox) })),
  };
}

function turn(plan: StraightenPlan, x: number, y: number) {
  return plan.angleDeg ? rotate(x, y, plan.cx, plan.cy, -plan.angleDeg) : { x, y };
}

function turnBox(plan: StraightenPlan, b: BBox): BBox {
  return mapBox({ ...plan, lines: [] }, b);
}

/** Rotates (x, y) about (cx, cy) by `deg` (positive = clockwise on screen, y down). */
function rotate(x: number, y: number, cx: number, cy: number, deg: number) {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const dx = x - cx, dy = y - cy;
  return { x: cx + dx * c - dy * s, y: cy + dx * s + dy * c };
}

function weightedMedian(items: { v: number; w: number }[]): number {
  const sorted = [...items].sort((a, b) => a.v - b.v);
  const total = sorted.reduce((s, i) => s + i.w, 0);
  let acc = 0;
  for (const i of sorted) if ((acc += i.w) >= total / 2) return i.v;
  return sorted.at(-1)!.v;
}

const pad = (b: BBox, p: number): BBox => ({ x: b.x - p, y: b.y - p, width: b.width + 2 * p, height: b.height + 2 * p });
