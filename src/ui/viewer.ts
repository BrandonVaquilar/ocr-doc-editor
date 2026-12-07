import type { DocumentKind } from "../library/classify";
import type { PageSource } from "../render/pages";
import { h, buttonGroup } from "./dom";

/**
 * Page viewer in a native modal <dialog>: focus stays inside, Esc closes, and
 * focus returns to the library afterwards. Pages are drawn at the screen's
 * pixel density so text is sharp; zooming in scrolls, which also pans.
 */
export interface ViewerOptions {
  name: string;
  kind: DocumentKind;
  source: Promise<PageSource>;
  /** Extra controls for the toolbar (e.g. the "words to check" counter). */
  tools?: HTMLElement;
  /**
   * Called after each page is drawn with an empty layer laid over it, sized
   * like the page on screen. Used for the uncertain-word underlines.
   */
  decorate?: (page: number, layer: HTMLElement, size: { width: number; height: number }) => void;
  /** Called after each page is drawn, to paint over it (edited words). The original stays kept for repaints. */
  paint?: (page: number, canvas: HTMLCanvasElement) => Promise<void>;
  /**
   * The document as editable text, shown under a "Document" tab next to the
   * "Scan" tab. `first` opens the viewer on it.
   */
  text?: { pane: HTMLElement; tools: HTMLElement; first: boolean };
}

export type ViewerMode = "document" | "scan";

const ZOOM_STEPS = [25, 50, 75, 100, 125, 150, 200, 300, 400];

/** Largest canvas the viewer draws (pixels): iOS Safari shows nothing above ~16.7 MP. Zoomed past it, the page is upscaled a little instead. */
const VIEW_MAX_AREA = 16_000_000;

/** Width available for the page inside the scroller (its padding is smaller on phones). */
function pageRoom(scroller: HTMLElement): number {
  const s = getComputedStyle(scroller);
  return scroller.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
}

export function openViewer({ name, kind, source, tools, decorate, paint, text }: ViewerOptions): HTMLDialogElement {
  // 100% means real size: PDF points are 1/72 inch, CSS pixels 1/96 inch. Images show 1 pixel per CSS pixel.
  const unitToCss = kind === "pdf" ? 96 / 72 : 1;

  const title = h("h2", { class: "viewer-title" }, name);
  const prev = h("button", { type: "button", class: "btn btn-small", "aria-label": "Previous page" }, "‹");
  const next = h("button", { type: "button", class: "btn btn-small", "aria-label": "Next page" }, "›");
  const pageLabel = h("span", { class: "viewer-page", "aria-live": "polite" }, "Loading…");
  const zoomOut = h("button", { type: "button", class: "btn btn-small", "aria-label": "Zoom out" }, "−");
  const zoomLabel = h("button", { type: "button", class: "btn btn-small viewer-zoom", title: "Fit to width" }, "Fit");
  const zoomIn = h("button", { type: "button", class: "btn btn-small", "aria-label": "Zoom in" }, "+");
  const close = h("button", { type: "button", class: "btn btn-small", "aria-label": "Close viewer" }, "Close");
  const canvas = h("canvas", { class: "viewer-canvas", role: "img" });
  const message = h("p", { class: "muted viewer-message" }, "Loading…");
  const layer = h("div", { class: "viewer-layer" });
  const sheet = h("div", { class: "viewer-sheet" }, canvas, layer);
  const scroller = h("div", { class: "viewer-scroll", tabindex: "0" }, message, sheet);

  const tabDoc = h("button", { type: "button", class: "btn btn-small viewer-mode", "aria-pressed": "false" }, "Document");
  const tabScan = h("button", { type: "button", class: "btn btn-small viewer-mode", "aria-pressed": "false" }, "Scan");
  const modes = text ? h("div", { class: "viewer-modes btn-group", role: "group", "aria-label": "View" }, tabDoc, tabScan) : null;
  const scanControls = h("div", { class: "scan-controls" }, tools ?? null, buttonGroup("Pages", prev, pageLabel, next), buttonGroup("Zoom", zoomOut, zoomLabel, zoomIn));

  const dialog = h(
    "dialog",
    { class: "viewer", "aria-label": `Viewer: ${name}` },
    h("header", { class: "viewer-bar" }, title, h("div", { class: "viewer-controls" }, modes, scanControls, text?.tools ?? null), close),
    scroller,
    text?.pane ?? null,
  );
  let mode: ViewerMode = text?.first ? "document" : "scan";
  /** Switches between the editable document and the scan; the scan is drawn the first time it shows. */
  function setMode(m: ViewerMode) {
    mode = m;
    dialog.classList.toggle("mode-document", m === "document");
    tabDoc.setAttribute("aria-pressed", String(m === "document"));
    tabScan.setAttribute("aria-pressed", String(m === "scan"));
    if (m === "scan" && doc && scroller.clientWidth !== lastWidth) void draw().catch(showError);
    dialog.dispatchEvent(new CustomEvent("viewer:mode", { detail: { mode: m } }));
  }
  tabDoc.addEventListener("click", () => setMode("document"));
  tabScan.addEventListener("click", () => setMode("scan"));

  let doc: PageSource | null = null;
  let page = 0;
  let zoom: number | "fit" = "fit";
  let renderId = 0;
  /** Width the page was last fitted to. */
  let lastWidth = -1;
  /** The current page as rendered, before anything was painted over it. */
  let original: HTMLCanvasElement | null = null;
  /** Zoom of the page on screen, in percent. */
  let shownPct = 100;

  /** The current page drawn at full resolution with its paint, for close-ups (kept until the next repaint). */
  let closeUp: { page: number; canvas: Promise<HTMLCanvasElement> } | null = null;

  /** Puts the original page back on screen, then the caller's paint on top. */
  async function repaint() {
    closeUp = null;
    if (!original) return;
    canvas.getContext("2d")!.drawImage(original, 0, 0);
    try {
      await paint?.(page, canvas);
    } catch (err) {
      console.warn("Edits couldn't be drawn; showing the original page", err);
      canvas.getContext("2d")!.drawImage(original, 0, 0);
    }
  }

  const setDisabled = () => {
    prev.disabled = !doc || page === 0;
    next.disabled = !doc || page >= doc.pageCount - 1;
    zoomOut.disabled = zoomIn.disabled = zoomLabel.disabled = !doc;
    // A focused button that becomes disabled drops focus out of the dialog; keep it on the page.
    if (document.activeElement instanceof HTMLButtonElement && document.activeElement.disabled) scroller.focus();
  };

  async function draw() {
    if (!doc) return;
    const id = ++renderId;
    const size = await doc.pageSize(page);
    lastWidth = scroller.clientWidth;
    const fitPct = (pageRoom(scroller) / (size.width * unitToCss)) * 100;
    const pct = zoom === "fit" ? Math.max(10, fitPct) : zoom;
    const cssScale = (pct / 100) * unitToCss;
    const off = document.createElement("canvas");
    const sharp = cssScale * (window.devicePixelRatio || 1);
    await doc.render(page, off, Math.min(sharp, Math.sqrt(VIEW_MAX_AREA / (size.width * size.height))));
    if (id !== renderId) return; // a newer page or zoom was requested meanwhile
    canvas.width = off.width;
    canvas.height = off.height;
    original = off;
    await repaint();
    if (id !== renderId) return;
    const cssW = Math.round(size.width * cssScale), cssH = Math.round(size.height * cssScale);
    canvas.style.width = sheet.style.width = `${cssW}px`;
    canvas.style.height = sheet.style.height = `${cssH}px`;
    layer.replaceChildren();
    decorate?.(page, layer, { width: cssW, height: cssH });
    canvas.setAttribute("aria-label", `Page ${page + 1} of ${doc.pageCount}`);
    pageLabel.textContent = `Page ${page + 1} of ${doc.pageCount}`;
    zoomLabel.textContent = zoom === "fit" ? "Fit" : `${Math.round(pct)}%`;
    shownPct = pct;
    message.hidden = true;
    setDisabled();
  }

  const go = (to: number) => {
    if (!doc) return;
    const target = Math.max(0, Math.min(doc.pageCount - 1, to));
    if (target === page) return;
    page = target;
    scroller.scrollTop = 0;
    void draw();
  };
  const currentPct = async () => {
    if (zoom !== "fit" || !doc) return zoom === "fit" ? 100 : zoom;
    const size = await doc.pageSize(page);
    return (pageRoom(scroller) / (size.width * unitToCss)) * 100;
  };
  const step = async (dir: 1 | -1) => {
    const pct = await currentPct();
    const nextStep = dir > 0 ? ZOOM_STEPS.find((z) => z > pct + 1) : [...ZOOM_STEPS].reverse().find((z) => z < pct - 1);
    zoom = nextStep ?? (dir > 0 ? ZOOM_STEPS.at(-1)! : ZOOM_STEPS[0]!);
    void draw();
  };

  prev.addEventListener("click", () => go(page - 1));
  next.addEventListener("click", () => go(page + 1));
  zoomIn.addEventListener("click", () => void step(1));
  zoomOut.addEventListener("click", () => void step(-1));
  zoomLabel.addEventListener("click", () => {
    zoom = "fit";
    void draw();
  });
  close.addEventListener("click", () => dialog.close());

  // Pinch to zoom (touch screens): the page scales live, then redraws sharp at
  // the new zoom with the spot under the fingers kept in place.
  let pinch: { dist: number; pct: number; x: number; y: number; k: number } | null = null;
  const spread = (t: TouchList) => Math.hypot(t[0]!.clientX - t[1]!.clientX, t[0]!.clientY - t[1]!.clientY);
  const middle = (t: TouchList) => ({ x: (t[0]!.clientX + t[1]!.clientX) / 2, y: (t[0]!.clientY + t[1]!.clientY) / 2 });
  scroller.addEventListener("touchstart", (e) => {
    if (e.touches.length !== 2 || !doc) return;
    pinch = { dist: spread(e.touches), pct: shownPct, ...middle(e.touches), k: 1 };
  }, { passive: true });
  scroller.addEventListener("touchmove", (e) => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    const r = sheet.getBoundingClientRect();
    sheet.style.transformOrigin = `${pinch.x - r.left}px ${pinch.y - r.top}px`;
    pinch.k = spread(e.touches) / pinch.dist;
    sheet.style.transform = `scale(${pinch.k})`;
  }, { passive: false });
  scroller.addEventListener("touchend", (e) => {
    if (!pinch || e.touches.length > 1) return;
    const { pct, x, y, k } = pinch;
    pinch = null;
    sheet.style.transform = "";
    const target = Math.max(ZOOM_STEPS[0]!, Math.min(ZOOM_STEPS.at(-1)!, pct * k));
    if (Math.abs(target - pct) < 2) return;
    // The page point under the fingers, as a share of the page, before redrawing.
    const before = sheet.getBoundingClientRect();
    const fx = (x - before.left) / before.width, fy = (y - before.top) / before.height;
    zoom = target;
    void draw().then(() => {
      const after = sheet.getBoundingClientRect();
      scroller.scrollLeft += after.left + fx * after.width - x;
      scroller.scrollTop += after.top + fy * after.height - y;
    });
  });
  // iOS Safari: stop the whole page zooming while pinching the document.
  scroller.addEventListener("gesturestart", (e) => e.preventDefault());
  // On the document, not the dialog, so shortcuts work wherever focus is while the viewer is open.
  const onKey = (e: KeyboardEvent) => {
    if (!dialog.open || mode !== "scan" || e.target instanceof HTMLInputElement || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target instanceof HTMLElement && e.target.isContentEditable) return;
    // Zoomed in wider than the view: arrows pan (native scrolling); PageUp/PageDown still turn pages.
    const pans = scroller.scrollWidth > scroller.clientWidth;
    if (e.key === "PageDown" || (e.key === "ArrowRight" && !pans)) (e.preventDefault(), go(page + 1));
    else if (e.key === "PageUp" || (e.key === "ArrowLeft" && !pans)) (e.preventDefault(), go(page - 1));
    else if (e.key === "Home") (e.preventDefault(), go(0));
    else if (e.key === "End") (e.preventDefault(), go((doc?.pageCount ?? 1) - 1));
    else if (e.key === "+" || e.key === "=") (e.preventDefault(), void step(1));
    else if (e.key === "-") (e.preventDefault(), void step(-1));
    else if (e.key === "0") (e.preventDefault(), (zoom = "fit"), void draw());
  };
  document.addEventListener("keydown", onKey);
  // Only a new width changes "fit"; a height change (e.g. a phone keyboard opening) must not redraw and close the fix box.
  const onResize = () => {
    if (mode !== "scan" || scroller.clientWidth === lastWidth) return;
    lastWidth = scroller.clientWidth;
    if (zoom === "fit") void draw();
  };
  window.addEventListener("resize", onResize);
  dialog.addEventListener("close", () => {
    window.removeEventListener("resize", onResize);
    document.removeEventListener("keydown", onKey);
    renderId++;
    doc?.close();
    dialog.remove();
  });

  setDisabled();
  document.body.append(dialog);
  dialog.showModal();
  setMode(mode);
  if (mode === "scan") scroller.focus();

  source.then(
    (d) => {
      doc = d;
      if (!dialog.open) return d.close();
      if (mode === "scan") void draw().catch(showError);
    },
    showError,
  );
  function showError(err: unknown) {
    console.error(err);
    message.hidden = false;
    message.textContent = "This document couldn't be displayed. The file may be damaged or password-protected.";
    pageLabel.textContent = "";
    canvas.hidden = true;
  }

  // Lets the caller turn the page (e.g. "next word to check" on another page).
  dialog.addEventListener("viewer:goto", (e) => {
    const target = (e as CustomEvent<{ page: number }>).detail.page;
    if (target === page) dialog.dispatchEvent(new Event("viewer:redecorate"));
    else go(target);
  });
  // Lets the caller redraw its paint (e.g. after an edit or undo) without re-rendering the page.
  dialog.addEventListener("viewer:repaint", () => {
    if (!doc || canvas.hidden || !original) return;
    const id = renderId;
    void repaint().then(() => {
      if (id !== renderId) return;
      layer.replaceChildren();
      decorate?.(page, layer, { width: parseFloat(sheet.style.width), height: parseFloat(sheet.style.height) });
    });
  });
  // Lets the caller get a sharp close-up of the page (e.g. one line in the fix box):
  // the page drawn with `unitsToPx` pixels per page unit (capped), with its paint.
  dialog.addEventListener("viewer:closeup", (e) => {
    const { page: p, unitsToPx, done } = (e as CustomEvent<{ page: number; unitsToPx: number; done: (c: HTMLCanvasElement) => void }>).detail;
    const d = doc;
    if (!d) return;
    if (!closeUp || closeUp.page !== p)
      closeUp = {
        page: p,
        canvas: (async () => {
          const c = document.createElement("canvas");
          const size = await d.pageSize(p);
          await d.render(p, c, Math.min(unitsToPx, Math.sqrt(VIEW_MAX_AREA / (size.width * size.height))));
          await paint?.(p, c);
          return c;
        })(),
      };
    closeUp.canvas.then(done, (err: unknown) => console.warn("Close-up couldn't be drawn", err));
  });
  // Lets the caller redraw its layer (e.g. after a word was fixed) without re-rendering the page.
  dialog.addEventListener("viewer:redecorate", () => {
    if (!doc || canvas.hidden) return;
    layer.replaceChildren();
    decorate?.(page, layer, { width: parseFloat(sheet.style.width), height: parseFloat(sheet.style.height) });
  });
  return dialog;
}
