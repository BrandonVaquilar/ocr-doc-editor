import { devices, expect, test, type Page } from "@playwright/test";
import { makeFolder, watchProblems } from "./helpers";

const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices["iPhone 13"];
test.use({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });

/** A two-finger pinch around (x, y), spreading the fingers from `from` to `to` px apart. */
async function pinch(page: Page, x: number, y: number, from: number, to: number) {
  const cdp = await page.context().newCDPSession(page);
  const points = (d: number) => [{ x: x - d / 2, y, id: 1 }, { x: x + d / 2, y, id: 2 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(from) });
  for (let i = 1; i <= 8; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: points(from + ((to - from) * i) / 8) });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

test("on a phone: nothing runs off the screen, the viewer fits, words can be fixed, and pinch zooms", async ({ page }) => {
  test.setTimeout(120_000);
  const problems = await watchProblems(page);
  await page.goto("/");
  await page.locator("input[webkitdirectory]").setInputFiles(makeFolder("Scans", { "fax.png": "fixture:lease-mono-fax.png" }));
  const chip = page.locator('li[data-path="Scans/fax.png"] .status');
  await expect(chip).toHaveText(/^\d+ to check$/, { timeout: 90_000 });
  const width = () => page.evaluate(() => document.documentElement.scrollWidth);
  expect(await width()).toBeLessThanOrEqual(viewport.width);

  await chip.tap();
  const viewer = page.getByRole("dialog", { name: "Viewer: fax.png" });
  const close = viewer.getByRole("button", { name: "Close viewer" });
  await expect(viewer.locator(".mark").first()).toBeVisible();
  // Full screen, page fitted to the width, Close on screen.
  const sheet = (await viewer.locator(".viewer-sheet").boundingBox())!;
  expect(sheet.x).toBeGreaterThanOrEqual(0);
  expect(sheet.x + sheet.width).toBeLessThanOrEqual(viewport.width);
  const c = (await close.boundingBox())!;
  expect(c.x + c.width).toBeLessThanOrEqual(viewport.width);
  await expect(viewer.locator(".viewer-zoom")).toHaveText("Fit");

  // Tapping a word opens the fix box as a sheet along the bottom, on screen.
  await viewer.locator(".mark").first().tap();
  const box = viewer.locator(".fix-box");
  await expect(box).toBeVisible();
  const b = (await box.boundingBox())!;
  expect(b.x).toBe(0);
  expect(b.width).toBe(viewport.width);
  expect(b.y + b.height).toBeLessThanOrEqual(viewport.height + 1);
  // The scanned line is in the sheet, above where you type, so it stays in view with the keyboard up.
  const scan = (await box.locator(".fix-scan").boundingBox())!;
  const field = (await box.getByLabel("Line text").boundingBox())!;
  expect(scan.y + scan.height).toBeLessThanOrEqual(field.y);
  expect(scan.y).toBeGreaterThanOrEqual(b.y);
  const before = await viewer.locator(".mark:not(.mark-corrected)").count();
  await page.keyboard.type("fixed"); // replaces the word to check, selected in the line
  const fixing = await box.getAttribute("aria-label");
  await box.getByRole("button", { name: "OK" }).tap();
  // Saved, and on to the next line to check (if any); Cancel closes it.
  await expect.poll(async () => ((await box.count()) ? await box.getAttribute("aria-label") : null)).not.toBe(fixing);
  if (await box.count()) await box.getByRole("button", { name: "Cancel" }).tap();
  await expect(box).toHaveCount(0);
  await expect.poll(() => viewer.locator(".mark:not(.mark-corrected)").count()).toBeLessThan(before);
  await expect(viewer.locator('.mark-corrected[title*="→ “fixed”"]')).toHaveCount(1);

  // Pinch to zoom in: redrawn at a higher zoom, wider than the screen (pans by scrolling).
  const view = (await viewer.locator(".viewer-scroll").boundingBox())!;
  await pinch(page, view.x + view.width / 2, view.y + view.height / 2, 60, 240);
  await expect(viewer.locator(".viewer-zoom")).toHaveText(/^\d+%$/);
  expect(await viewer.locator(".viewer-scroll").evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  expect(await width()).toBeLessThanOrEqual(viewport.width);
  await close.tap();
  expect(problems).toEqual([]);
});
