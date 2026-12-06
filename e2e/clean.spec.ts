import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { makeFolder, watchProblems } from "./helpers";

/** Dark pixels (static) in the empty lower part of the page on screen. */
function staticBelowText(page: Page): Promise<number> {
  return page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>(".viewer-canvas")!;
    const d = c.getContext("2d")!.getImageData(0, Math.round(c.height * 0.65), c.width, Math.round(c.height * 0.3)).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i]! + d[i + 1]! + d[i + 2]! < 600) n++;
    return n;
  });
}

test("clean up removes static from the page, is saved, and is noted in the exported PDF", async ({ page }) => {
  test.setTimeout(120_000);
  const problems = await watchProblems(page);
  await page.goto("/");
  await page.locator("input[webkitdirectory]").setInputFiles(makeFolder("Scans", { "fax.png": "fixture:lease-mono-fax.png" }));
  const chip = page.locator('li[data-path="Scans/fax.png"] .status');
  await expect(chip).toHaveText(/^\d+ to check$/, { timeout: 90_000 });
  await chip.click();
  const viewer = page.getByRole("dialog", { name: "Viewer: fax.png" });
  await expect(viewer.locator(".mark").first()).toBeVisible();
  const noisy = await staticBelowText(page);
  expect(noisy).toBeGreaterThan(100);

  const clean = viewer.getByRole("button", { name: "Clean up" });
  await clean.click();
  await expect(clean).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => staticBelowText(page)).toBeLessThan(noisy / 20);
  // "Show original" is the page as scanned.
  await viewer.getByRole("button", { name: "Show original" }).click();
  await expect.poll(() => staticBelowText(page)).toBe(noisy);
  await viewer.getByRole("button", { name: "Show original" }).click();

  // Saved with the document.
  await viewer.getByRole("button", { name: "Close viewer" }).click();
  await chip.click();
  await expect(viewer.getByRole("button", { name: "Clean up" })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => staticBelowText(page)).toBeLessThan(noisy / 20);

  const [download] = await Promise.all([page.waitForEvent("download"), viewer.getByRole("button", { name: "Download PDF" }).click()]);
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await readFile((await download.path())!)), standardFontDataUrl: "node_modules/pdfjs-dist/standard_fonts/" }).promise;
  expect(doc.numPages).toBe(2);
  const log = (await (await doc.getPage(2)).getTextContent()).items.map((it) => ("str" in it ? it.str : "")).join(" ");
  expect(log).toContain("Cleaned up");
  expect(problems).toEqual([]);
});
