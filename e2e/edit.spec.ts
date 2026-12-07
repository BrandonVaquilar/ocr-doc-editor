import { expect, test, type Page } from "@playwright/test";
import { makeFolder, watchProblems } from "./helpers";

type Box = { x: number; y: number; width: number; height: number };

/** Sum of the canvas pixels under a box on screen (a word or a line), so changes on the page can be compared. */
async function inkAt(page: Page, b: Box): Promise<number> {
  return page.evaluate((b) => {
    const c = document.querySelector<HTMLCanvasElement>(".viewer-canvas")!;
    const r = c.getBoundingClientRect();
    const k = c.width / r.width;
    const d = c.getContext("2d")!.getImageData(Math.round((b.x - r.left) * k), Math.round((b.y - r.top) * k), Math.max(1, Math.round(b.width * k)), Math.max(1, Math.round(b.height * k))).data;
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += d[i]! + d[i + 1]! + d[i + 2]!;
    return s;
  }, b);
}

test("edit a whole line: the changed word is redrawn, other lines stay the original scan, and edits can be undone", async ({ page }) => {
  test.setTimeout(120_000);
  const problems = await watchProblems(page);
  await page.goto("/");
  await page.locator("input[webkitdirectory]").setInputFiles(makeFolder("Scans", { "fax.png": "fixture:lease-mono-fax.png" }));
  const chip = page.locator('li[data-path="Scans/fax.png"] .status');
  await expect(chip).toHaveText(/^\d+ to check$/, { timeout: 90_000 });
  await chip.click();
  const viewer = page.getByRole("dialog", { name: "Viewer: fax.png" });
  await expect(viewer.locator(".mark").first()).toBeVisible();

  // Any line can be edited, not just ones with underlined words.
  await viewer.getByRole("button", { name: "Edit text" }).click();
  const target = viewer.getByRole("button", { name: /^Edit line “.*\btenant\b/ }).first();
  const other = viewer.getByRole("button", { name: /^Edit line “.*\blandlord\b/ }).first();
  await expect(target).toBeVisible();
  const lineBox = (await target.boundingBox())!;
  const otherBox = (await other.boundingBox())!;
  const before = await inkAt(page, lineBox);
  const otherBefore = await inkAt(page, otherBox);

  await target.click();
  const input = viewer.locator(".fix-box").getByLabel("Line text");
  const text = await input.inputValue();
  expect(text).toMatch(/\btenant\b/);
  await input.fill(text.replace(/\btenant\b/, "Lessee"));
  const scrolled = await viewer.locator(".viewer-scroll").evaluate((el) => [el.scrollLeft, el.scrollTop]);
  await input.press("Enter");
  const word = viewer.locator('.mark-corrected[title*="→ “Lessee”"]').first();
  await expect(word).toBeVisible();
  await expect(viewer.locator(".mark-corrected")).toHaveCount(1); // only the changed word, not the whole line
  // Enter went on to the next line to check (if any): close it to see the page.
  if (await viewer.locator(".fix-box").count()) await page.keyboard.press("Escape");
  await expect(viewer.locator(".fix-box")).toHaveCount(0);
  // …which may have scrolled the page: back to where the boxes were measured.
  await viewer.locator(".viewer-scroll").evaluate((el, [x, y]) => el.scrollTo(x!, y!), scrolled);

  // The line's pixels changed; another line's didn't.
  await expect.poll(() => inkAt(page, lineBox)).not.toBe(before);
  expect(await inkAt(page, otherBox)).toBe(otherBefore);
  const edited = await inkAt(page, lineBox);

  // "Show original" shows the untouched scan, and back.
  await viewer.getByRole("button", { name: "Show original" }).click();
  await expect.poll(() => inkAt(page, lineBox)).toBe(before);
  await viewer.getByRole("button", { name: "Show original" }).click();
  await expect.poll(() => inkAt(page, lineBox)).toBe(edited);

  // Undo / redo, with buttons and keys.
  await viewer.getByRole("button", { name: "Undo" }).click();
  await expect(viewer.locator('.mark-corrected[title*="→ “Lessee”"]')).toHaveCount(0);
  await expect.poll(() => inkAt(page, lineBox)).toBe(before);
  await viewer.locator(".viewer-scroll").focus();
  await page.keyboard.press("Control+Shift+Z");
  await expect(word).toBeVisible();
  await expect.poll(() => inkAt(page, lineBox)).toBe(edited);
  await page.keyboard.press("Control+Z");
  await expect(viewer.locator('.mark-corrected[title*="→ “Lessee”"]')).toHaveCount(0);
  await page.keyboard.press("Control+Y");
  await expect(word).toBeVisible();

  // Removing a word closes up the line.
  await viewer.getByRole("button", { name: /^Edit line “.*\bLessee\b/ }).first().click();
  await input.fill((await input.inputValue()).replace(/\s*\bLessee\b/, ""));
  await input.press("Enter");
  await expect(viewer.locator(".mark-corrected[title*='→ “”']")).toHaveCount(1);
  await expect(viewer.getByRole("button", { name: /^Edit line “.*\bLessee\b/ })).toHaveCount(0);
  if (await viewer.locator(".fix-box").count()) await page.keyboard.press("Escape");
  await page.keyboard.press("Control+Z");
  await expect(viewer.getByRole("button", { name: /^Edit line “.*\bLessee\b/ })).toHaveCount(1);

  // An empty line removes the whole line from the page; Undo brings it back.
  await viewer.locator(".viewer-scroll").evaluate((el, [x, y]) => el.scrollTo(x!, y!), scrolled);
  await other.click();
  await input.fill("");
  await input.press("Enter");
  await expect(viewer.getByRole("button", { name: /^Edit line “.*\blandlord\b/ })).toHaveCount(0);
  if (await viewer.locator(".fix-box").count()) await page.keyboard.press("Escape");
  await viewer.locator(".viewer-scroll").evaluate((el, [x, y]) => el.scrollTo(x!, y!), scrolled);
  await expect.poll(() => inkAt(page, otherBox)).toBeGreaterThan(otherBefore); // paper where the words were
  await expect.poll(async () => (await inkAt(page, otherBox)) / (otherBox.width * otherBox.height * 4 * 765)).toBeGreaterThan(0.9 / 4); // nearly blank
  await viewer.locator(".viewer-scroll").focus();
  await page.keyboard.press("Control+Z");
  await expect.poll(() => inkAt(page, otherBox)).toBe(otherBefore);

  // Saved: still edited after closing and reopening.
  await viewer.getByRole("button", { name: "Close viewer" }).click();
  await chip.click();
  await expect(viewer.locator('.mark-corrected[title*="→ “Lessee”"]')).toHaveCount(1);
  await expect.poll(() => inkAt(page, lineBox)).toBe(edited);
  expect(problems).toEqual([]);
});
