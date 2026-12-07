import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { expect, test, type Page } from "@playwright/test";
import { watchProblems } from "./helpers";

/**
 * A folder with the clean lease scanned 1.5° crooked (a synthetic fixture, turned here):
 * under the 2° that reading levels by itself, so the page opens as scanned.
 */
async function crookedScan(): Promise<string> {
  const img = await loadImage("tests/fixtures/lease-serif-clean.png");
  const c = createCanvas(img.width, img.height);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((1.5 * Math.PI) / 180);
  ctx.translate(-c.width / 2, -c.height / 2);
  ctx.drawImage(img, 0, 0);
  const root = join(mkdtempSync(join(tmpdir(), "ocr-e2e-")), "Scans");
  mkdirSync(root);
  writeFileSync(join(root, "crooked.png"), c.toBuffer("image/png"));
  return root;
}

/**
 * How sharply the ink falls into rows (variance of ink per pixel row over the
 * text area): level text gives tall, separate peaks; tilted text smears them.
 */
function rowSharpness(page: Page): Promise<number> {
  return page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>(".viewer-canvas")!;
    const x0 = Math.round(c.width * 0.1), w = Math.round(c.width * 0.8);
    const d = c.getContext("2d")!.getImageData(x0, Math.round(c.height * 0.08), w, Math.round(c.height * 0.4)).data;
    const rows: number[] = [];
    for (let y = 0; y < d.length / 4 / w; y++) {
      let n = 0;
      for (let x = 0; x < w; x++) if (d[(y * w + x) * 4]! < 128) n++;
      rows.push(n);
    }
    const mean = rows.reduce((a, b) => a + b, 0) / rows.length;
    return rows.reduce((a, b) => a + (b - mean) ** 2, 0) / rows.length / (mean * mean || 1);
  });
}

test("straighten levels a crooked scan, keeps the underlines on their words, and is noted in the PDF", async ({ page }) => {
  test.setTimeout(120_000);
  const problems = await watchProblems(page);
  await page.goto("/");
  await page.locator("input[webkitdirectory]").setInputFiles(await crookedScan());
  const chip = page.locator('li[data-path="Scans/crooked.png"] .status');
  await expect(chip).toHaveText(/^(\d+ to check|ready)$/, { timeout: 90_000 });
  await chip.click();
  const viewer = page.getByRole("dialog", { name: "Viewer: crooked.png" });
  await expect(viewer.locator(".viewer-canvas")).toBeVisible();
  await expect.poll(() => rowSharpness(page)).toBeGreaterThan(0);
  const crooked = await rowSharpness(page);

  await viewer.getByRole("button", { name: "Edit text" }).click();
  const marksBefore = await viewer.locator(".mark").evaluateAll((els) => els.map((e) => (e as HTMLElement).style.top));
  await viewer.getByRole("button", { name: "Straighten" }).click();
  await expect(viewer.getByRole("button", { name: "Straighten" })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => rowSharpness(page)).toBeGreaterThan(crooked * 1.5);
  // The word targets moved with the words.
  const marksAfter = await viewer.locator(".mark").evaluateAll((els) => els.map((e) => (e as HTMLElement).style.top));
  expect(marksAfter).not.toEqual(marksBefore);
  // Each word target sits on ink.
  const onInk = await page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>(".viewer-canvas")!;
    const k = c.width / c.getBoundingClientRect().width;
    const ctx = c.getContext("2d")!;
    return [...document.querySelectorAll<HTMLElement>(".mark")].filter((m) => {
      const [x, y, w, h] = ["left", "top", "width", "height"].map((p) => parseFloat(m.style[p as "left"]) * k);
      const d = ctx.getImageData(Math.round(x!), Math.round(y!), Math.max(1, Math.round(w!)), Math.max(1, Math.round(h!))).data;
      for (let i = 0; i < d.length; i += 4) if (d[i]! < 100) return true;
      return false;
    }).length / document.querySelectorAll(".mark").length;
  });
  expect(onInk).toBeGreaterThan(0.95);

  const [download] = await Promise.all([page.waitForEvent("download"), viewer.getByRole("button", { name: "Download PDF" }).click()]);
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const { readFile } = await import("node:fs/promises");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await readFile((await download.path())!)), standardFontDataUrl: "node_modules/pdfjs-dist/standard_fonts/" }).promise;
  const log = (await (await doc.getPage(doc.numPages)).getTextContent()).items.map((it) => ("str" in it ? it.str : "")).join(" ");
  expect(log).toContain("Straightened");
  expect(problems).toEqual([]);
});
