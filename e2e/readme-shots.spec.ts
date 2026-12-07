import { expect, test } from "@playwright/test";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeFolder } from "./helpers";

/**
 * The README's screenshots (docs/images/), from the made-up test documents.
 * Not part of the normal run: `SHOTS=1 pnpm e2e e2e/readme-shots.spec.ts`.
 */
test.skip(!process.env.SHOTS, "only when making the README screenshots");
test.use({ viewport: { width: 1200, height: 820 }, deviceScaleFactor: 2 });

test("README screenshots: upload, check, edit, document", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/");
  await page.locator("input[webkitdirectory]").setInputFiles(makeFolder("Leases", { "fax.png": "fixture:lease-mono-fax.png", "boxed.png": "fixture:notice-boxed-scan.png", "invoice.png": "fixture:invoice-carlito-scan.png", "lease.png": "fixture:lease-serif-clean.png" }));
  // Wait until the bars have moved.
  await expect.poll(async () => Math.max(0, ...(await page.getByRole("progressbar").evaluateAll((bars) => bars.map((b) => Number(b.getAttribute("value")))))), { timeout: 60_000 }).toBeGreaterThanOrEqual(30);
  await page.locator("main").screenshot({ path: "docs/images/1-upload.jpg", quality: 80 });

  const chip = page.locator('li[data-path="Leases/fax.png"] .status');
  await expect(chip).toHaveText(/^\d+ to check$/, { timeout: 120_000 });
  await chip.click();
  const viewer = page.getByRole("dialog", { name: "Viewer: fax.png" });
  await viewer.getByRole("button", { name: "Next line to check" }).click();
  await expect(viewer.locator(".fix-box")).toBeVisible();
  await page.mouse.move(5, 5); // no hover highlight in the picture
  await page.waitForTimeout(800); // the sharp close-up of the line
  await viewer.screenshot({ path: "docs/images/2-check.jpg", quality: 80 });

  await page.keyboard.press("Escape");
  await viewer.getByRole("button", { name: "Edit text" }).click();
  const line = viewer.getByRole("button", { name: /^Edit line “.*\btenant\b/ }).first();
  await line.click();
  const input = viewer.locator(".fix-box").getByLabel("Line text");
  await input.fill((await input.inputValue()).replace(/\btenant\b/, "Lessee"));
  await input.press("Enter");
  await expect(viewer.locator('.mark-corrected[title*="Lessee"]').first()).toBeAttached();
  await page.waitForTimeout(800); // Enter opens the next line to check: close it
  if (await viewer.locator(".fix-box").count()) await page.keyboard.press("Escape");
  await expect(viewer.locator(".fix-box")).toHaveCount(0);
  await viewer.getByRole("button", { name: "Edit text" }).click();
  await viewer.locator('.mark-corrected[title*="Lessee"]').first().scrollIntoViewIfNeeded();
  await page.mouse.move(5, 5);
  await page.waitForTimeout(500);
  await viewer.screenshot({ path: "docs/images/3-edit.jpg", quality: 80 });

  await viewer.getByRole("button", { name: "Close viewer" }).click();
  await expect(page.locator('li[data-path="Leases/lease.png"] .status')).toHaveText(/^(\d+ to check|ready)$/, { timeout: 120_000 });
  await page.getByRole("button", { name: "lease.png", exact: true }).click();
  const clean = page.getByRole("dialog", { name: "Viewer: lease.png" });
  await clean.getByRole("button", { name: "Document", exact: true }).click();
  await page.mouse.move(5, 5);
  await page.waitForTimeout(500);
  await clean.screenshot({ path: "docs/images/4-document.jpg", quality: 80 });
});

test("README screenshot: a page photographed upside down and crooked is read upright", async ({ page }) => {
  test.setTimeout(180_000);
  // The invoice turned 180° and then 6° more, as a phone might take it.
  const img = await loadImage(readFileSync("tests/fixtures/invoice-carlito-scan.png"));
  const c = createCanvas(img.width, img.height);
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  g.translate(c.width / 2, c.height / 2);
  g.rotate((186 * Math.PI) / 180);
  g.drawImage(img, -img.width / 2, -img.height / 2);
  const root = join(mkdtempSync(join(tmpdir(), "ocr-shots-")), "Photos");
  mkdirSync(root);
  const turned = c.toBuffer("image/png");
  writeFileSync(join(root, "invoice.png"), turned);

  await page.goto("/");
  await page.locator("input[webkitdirectory]").setInputFiles(root);
  await expect(page.locator('li[data-path="Photos/invoice.png"] .status')).toHaveText(/^(\d+ to check|ready)$/, { timeout: 120_000 });
  await page.getByRole("button", { name: "invoice.png", exact: true }).click();
  const viewer = page.getByRole("dialog", { name: "Viewer: invoice.png" });
  await viewer.getByRole("button", { name: "Scan", exact: true }).click();
  await viewer.locator(".viewer-canvas").waitFor();
  await page.mouse.move(5, 5);
  await page.waitForTimeout(800);
  const shot = await loadImage(await viewer.screenshot());

  // Side by side: the file as uploaded, then the app showing it upright.
  const h = shot.height, w = Math.round((img.width / img.height) * h), gap = 48;
  const out = createCanvas(w + gap + shot.width, h);
  const o = out.getContext("2d");
  o.fillStyle = "#f6f5f0";
  o.fillRect(0, 0, out.width, out.height);
  o.drawImage(await loadImage(turned), 0, 0, w, h);
  o.fillStyle = "#4069c8";
  o.beginPath();
  o.moveTo(w + 12, h / 2 - 14);
  o.lineTo(w + gap - 12, h / 2);
  o.lineTo(w + 12, h / 2 + 14);
  o.fill();
  o.drawImage(shot, w + gap, 0);
  writeFileSync("docs/images/5-turned.jpg", out.toBuffer("image/jpeg", 80));
});
