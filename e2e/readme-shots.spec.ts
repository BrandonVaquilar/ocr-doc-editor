import { expect, test } from "@playwright/test";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeFolder } from "./helpers";

/**
 * The README's screenshots (docs/images/), from this project's MIT License set
 * as scanned pages (tests/fixtures/showcase/, made by `pnpm fixtures`).
 * Not part of the normal run: `SHOTS=1 pnpm e2e e2e/readme-shots.spec.ts`.
 */
test.skip(!process.env.SHOTS, "only when making the README screenshots");
test.use({ viewport: { width: 1200, height: 820 }, deviceScaleFactor: 2 });

test("README screenshots: upload, check, edit, document", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/");
  await page.locator("input[webkitdirectory]").setInputFiles(makeFolder("Licenses", { "license-fax.png": "fixture:showcase/mit-license-fax.png", "license-scan.png": "fixture:showcase/mit-license-scan.png", "license.png": "fixture:showcase/mit-license-clean.png" }));
  // Wait until the bars have moved.
  await expect.poll(async () => Math.max(0, ...(await page.getByRole("progressbar").evaluateAll((bars) => bars.map((b) => Number(b.getAttribute("value")))))), { timeout: 60_000 }).toBeGreaterThanOrEqual(30);
  await page.locator("main").screenshot({ path: "docs/images/1-upload.jpg", quality: 80 });

  const chip = page.locator('li[data-path="Licenses/license-fax.png"] .status');
  await expect(chip).toHaveText(/^\d+ to check$/, { timeout: 120_000 });
  await chip.click();
  const viewer = page.getByRole("dialog", { name: "Viewer: license-fax.png" });
  // The copyright line, where the fax ran the name together (and misread an o).
  await viewer.getByRole("button", { name: /^Check “Brand.nVaquilar/ }).first().click();
  await expect(viewer.locator(".fix-box")).toBeVisible();
  await page.mouse.move(5, 5); // no hover highlight in the picture
  await page.waitForTimeout(800); // the sharp close-up of the line
  await viewer.screenshot({ path: "docs/images/2-check.jpg", quality: 80 });

  await page.keyboard.press("Escape");
  await viewer.getByRole("button", { name: "Edit text" }).click();
  // The copyright line: "BrandonVaquilar" gets its space.
  const line = viewer.getByRole("button", { name: /^Edit line “Copyright/ }).first();
  await line.click();
  const input = viewer.locator(".fix-box").getByLabel("Line text");
  await input.fill("Copyright (c) 2026 Brandon Vaquilar");
  await input.press("Enter");
  await expect(viewer.locator('.mark-corrected[title*="Vaquilar"]').first()).toBeAttached();
  await page.waitForTimeout(800); // Enter opens the next line to check: close it
  if (await viewer.locator(".fix-box").count()) await page.keyboard.press("Escape");
  await expect(viewer.locator(".fix-box")).toHaveCount(0);
  await viewer.getByRole("button", { name: "Edit text" }).click();
  await viewer.locator('.mark-corrected[title*="Vaquilar"]').first().scrollIntoViewIfNeeded();
  await page.mouse.move(5, 5);
  await page.waitForTimeout(500);
  await viewer.screenshot({ path: "docs/images/3-edit.jpg", quality: 80 });

  await viewer.getByRole("button", { name: "Close viewer" }).click();
  await expect(page.locator('li[data-path="Licenses/license.png"] .status')).toHaveText(/^(\d+ to check|ready)$/, { timeout: 120_000 });
  await page.getByRole("button", { name: "license.png", exact: true }).click();
  const clean = page.getByRole("dialog", { name: "Viewer: license.png" });
  await clean.getByRole("button", { name: "Document", exact: true }).click();
  await page.mouse.move(5, 5);
  await page.waitForTimeout(500);
  await clean.screenshot({ path: "docs/images/4-document.jpg", quality: 80 });
});

test("README screenshot: a page photographed upside down and crooked is read upright", async ({ page }) => {
  test.setTimeout(180_000);
  // The license scan turned 180° and then 6° more, as a phone might take it.
  const img = await loadImage(readFileSync("tests/fixtures/showcase/mit-license-scan.png"));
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
  writeFileSync(join(root, "license.png"), turned);

  await page.goto("/");
  await page.locator("input[webkitdirectory]").setInputFiles(root);
  await expect(page.locator('li[data-path="Photos/license.png"] .status')).toHaveText(/^(\d+ to check|ready)$/, { timeout: 120_000 });
  await page.getByRole("button", { name: "license.png", exact: true }).click();
  const viewer = page.getByRole("dialog", { name: "Viewer: license.png" });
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
  o.strokeStyle = "#ddddd3";
  o.lineWidth = 2;
  o.strokeRect(1, 1, w - 2, h - 2);
  o.fillStyle = "#4069c8";
  o.beginPath();
  o.moveTo(w + 12, h / 2 - 14);
  o.lineTo(w + gap - 12, h / 2);
  o.lineTo(w + 12, h / 2 + 14);
  o.fill();
  o.drawImage(shot, w + gap, 0);
  writeFileSync("docs/images/5-turned.jpg", out.toBuffer("image/jpeg", 80));
});

/**
 * The README's walkthrough GIF. Records the real app as lossless frames (Chrome
 * sends one only when the screen changes), then scripts/walkthrough-gif.sh
 * speeds up the reading wait and makes the GIF.
 */
test("README walkthrough: read three scans, fix a line, open the document", async ({ browser, baseURL }) => {
  test.setTimeout(240_000);
  const dir = "docs/images/walkthrough-frames";
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const context = await browser.newContext({ viewport: { width: 1200, height: 675 } });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const frames: { file: string; at: number }[] = [];
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    const file = `${String(frames.length).padStart(5, "0")}.png`;
    writeFileSync(join(dir, file), Buffer.from(data, "base64"));
    frames.push({ file, at: metadata.timestamp ?? Date.now() / 1000 });
    void cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  const marks = { start: 0, readStart: 0, readDone: 0, end: 0 };
  const mark = (name: keyof typeof marks) => (marks[name] = Date.now() / 1000);

  await page.goto(baseURL ?? "/");
  await cdp.send("Page.startScreencast", { format: "png", maxWidth: 1200, maxHeight: 675 });
  mark("start");
  await page.waitForTimeout(1200);
  await page.locator("input[webkitdirectory]").setInputFiles(makeFolder("Licenses", { "license-fax.png": "fixture:showcase/mit-license-fax.png", "license-scan.png": "fixture:showcase/mit-license-scan.png", "license.png": "fixture:showcase/mit-license-clean.png" }));
  await page.locator(".library").scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  mark("readStart");
  const chip = page.locator('li[data-path="Licenses/license-fax.png"] .status');
  await expect(chip).toHaveText(/^\d+ to check$/, { timeout: 120_000 });
  await expect(page.locator('li[data-path="Licenses/license.png"] .status')).toHaveText(/^(\d+ to check|ready)$/, { timeout: 120_000 });
  mark("readDone");
  await page.waitForTimeout(800);
  await chip.click();
  const viewer = page.getByRole("dialog", { name: "Viewer: license-fax.png" });
  await page.waitForTimeout(1200);
  await viewer.getByRole("button", { name: /^Check “Brand.nVaquilar/ }).first().click();
  await page.waitForTimeout(1600);
  const input = viewer.locator(".fix-box").getByLabel("Line text");
  await input.evaluate((el: HTMLTextAreaElement | HTMLInputElement) => el.setSelectionRange(el.value.length, el.value.length));
  for (let i = 0; i < "BrandanVaquilar".length; i++) await input.press("Backspace", { delay: 25 });
  await input.pressSequentially("Brandon Vaquilar", { delay: 70 });
  await page.waitForTimeout(700);
  await input.press("Enter");
  await page.waitForTimeout(600);
  if (await viewer.locator(".fix-box").count()) await page.keyboard.press("Escape");
  await page.mouse.move(5, 5);
  await page.waitForTimeout(1800);
  await viewer.getByRole("button", { name: "Close viewer" }).click();
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: "license.png", exact: true }).click();
  const clean = page.getByRole("dialog", { name: "Viewer: license.png" });
  await clean.getByRole("button", { name: "Document", exact: true }).click();
  await page.waitForTimeout(2500);
  mark("end");
  await cdp.send("Page.stopScreencast");
  await context.close();

  // An ffmpeg concat list: each frame shows until the next; the reading wait plays 5x faster.
  const shown = frames.filter((f) => f.at <= marks.end);
  const lines = ["ffconcat version 1.0"];
  shown.forEach((f, i) => {
    const next = shown[i + 1]?.at ?? marks.end;
    const start = Math.max(f.at, marks.start);
    if (next <= start) return;
    const fast = start >= marks.readStart && start < marks.readDone;
    lines.push(`file '${f.file}'`, `duration ${((next - start) / (fast ? 5 : 1)).toFixed(3)}`);
  });
  const last = shown.at(-1);
  if (last) lines.push(`file '${last.file}'`);
  writeFileSync(join(dir, "frames.txt"), lines.join("\n") + "\n");
});
