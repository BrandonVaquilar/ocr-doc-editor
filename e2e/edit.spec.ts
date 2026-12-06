import { expect, test, type Locator, type Page } from "@playwright/test";
import { makeFolder, watchProblems } from "./helpers";

/** Sum of the canvas pixels under an element (a word), so changes on the page can be compared. */
async function inkUnder(page: Page, el: Locator): Promise<number> {
  const box = (await el.boundingBox())!;
  return page.evaluate((b) => {
    const c = document.querySelector<HTMLCanvasElement>(".viewer-canvas")!;
    const r = c.getBoundingClientRect();
    const k = c.width / r.width;
    const d = c.getContext("2d")!.getImageData(Math.round((b.x - r.left) * k), Math.round((b.y - r.top) * k), Math.max(1, Math.round(b.width * k)), Math.max(1, Math.round(b.height * k))).data;
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += d[i]! + d[i + 1]! + d[i + 2]!;
    return s;
  }, box);
}

test("edit any word: it is redrawn on the page, the rest stays the original scan, and edits can be undone", async ({ page }) => {
  test.setTimeout(120_000);
  const problems = await watchProblems(page);
  await page.goto("/");
  await page.locator("input[webkitdirectory]").setInputFiles(makeFolder("Scans", { "fax.png": "fixture:lease-mono-fax.png" }));
  const chip = page.locator('li[data-path="Scans/fax.png"] .status');
  await expect(chip).toHaveText(/^\d+ to check$/, { timeout: 90_000 });
  await chip.click();
  const viewer = page.getByRole("dialog", { name: "Viewer: fax.png" });
  await expect(viewer.locator(".mark").first()).toBeVisible();

  // Any word can be edited, not just underlined ones.
  await viewer.getByRole("button", { name: "Edit text" }).click();
  const target = viewer.getByRole("button", { name: "Edit “tenant”" }).first();
  const other = viewer.getByRole("button", { name: "Edit “landlord”" }).first();
  await expect(target).toBeVisible();
  const before = await inkUnder(page, target);
  const otherBefore = await inkUnder(page, other);

  await target.click();
  const input = viewer.locator(".fix-box").getByLabel("Correct text");
  await input.fill("Lessee");
  await input.press("Enter");
  const word = viewer.locator('.mark-corrected[title*="→ “Lessee”"]').first();
  await expect(word).toBeVisible();

  // The word's pixels changed; another word's didn't.
  await expect.poll(() => inkUnder(page, word)).not.toBe(before);
  expect(await inkUnder(page, other)).toBe(otherBefore);
  const edited = await inkUnder(page, word);

  // "Show original" shows the untouched scan, and back.
  await viewer.getByRole("button", { name: "Show original" }).click();
  await expect.poll(() => inkUnder(page, word)).toBe(before);
  await viewer.getByRole("button", { name: "Show original" }).click();
  await expect.poll(() => inkUnder(page, word)).toBe(edited);

  // Undo / redo, with buttons and keys.
  await viewer.getByRole("button", { name: "Undo" }).click();
  await expect(viewer.locator('.mark-corrected[title*="→ “Lessee”"]')).toHaveCount(0);
  await expect.poll(() => inkUnder(page, target)).toBe(before);
  await viewer.locator(".viewer-scroll").focus();
  await page.keyboard.press("Control+Shift+Z");
  await expect(word).toBeVisible();
  await expect.poll(() => inkUnder(page, word)).toBe(edited);
  await page.keyboard.press("Control+Z");
  await expect(viewer.locator('.mark-corrected[title*="→ “Lessee”"]')).toHaveCount(0);
  await page.keyboard.press("Control+Y");
  await expect(word).toBeVisible();

  // Saved: still edited after closing and reopening.
  await viewer.getByRole("button", { name: "Close viewer" }).click();
  await chip.click();
  await expect(viewer.locator('.mark-corrected[title*="→ “Lessee”"]')).toHaveCount(1);
  await expect.poll(() => inkUnder(page, viewer.locator('.mark-corrected[title*="→ “Lessee”"]'))).toBe(edited);
  expect(problems).toEqual([]);
});
