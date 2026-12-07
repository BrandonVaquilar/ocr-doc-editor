import { expect, test } from "@playwright/test";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { watchProblems } from "./helpers";

/** A folder with the clean lease turned by each angle (clockwise degrees). */
async function turnedFolder(angles: number[]): Promise<string> {
  const img = await loadImage(readFileSync("tests/fixtures/lease-serif-clean.png"));
  const root = join(mkdtempSync(join(tmpdir(), "ocr-e2e-")), "Turned");
  mkdirSync(root);
  for (const a of angles) {
    const side = a % 180 !== 0;
    const c = createCanvas(side ? img.height : img.width, side ? img.width : img.height);
    const g = c.getContext("2d");
    g.translate(c.width / 2, c.height / 2);
    g.rotate((a * Math.PI) / 180);
    g.drawImage(img, -img.width / 2, -img.height / 2);
    writeFileSync(join(root, `turned-${a}.png`), c.toBuffer("image/png"));
  }
  return root;
}

test("pages scanned sideways or upside down are read, shown and checked upright", async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watchProblems(page);
  await page.goto("/");
  await page.locator("input[webkitdirectory]").setInputFiles(await turnedFolder([90, 180, 270]));
  for (const a of [90, 180, 270]) {
    const name = `turned-${a}.png`;
    await expect(page.locator(`li[data-path="Turned/${name}"] .status`)).toHaveText(/^(\d+ to check|ready)$/, { timeout: 200_000 });
    await page.getByRole("button", { name, exact: true }).click();
    const viewer = page.getByRole("dialog", { name: `Viewer: ${name}` });
    // The text reads as it should…
    await expect(viewer.locator(".doc-page")).toContainText("Sample Lease Agreement");
    await expect(viewer.locator(".doc-page")).toContainText("Authorized signature");
    // …and the scan is shown upright (a portrait page), with its words where the marks are.
    await viewer.getByRole("button", { name: "Scan", exact: true }).click();
    const canvas = viewer.locator(".viewer-canvas");
    await expect.poll(async () => { const b = await canvas.boundingBox(); return b ? b.height > b.width : false; }).toBe(true);
    await viewer.getByRole("button", { name: "Edit text" }).click();
    const title = viewer.getByRole("button", { name: /^Edit line “Sample Lease Agreement/ });
    const t = (await title.boundingBox())!, c = (await canvas.boundingBox())!;
    expect(t.y - c.y).toBeLessThan(c.height * 0.2); // the title line is at the top of the page
    await viewer.getByRole("button", { name: "Close viewer" }).click();
  }
  expect(problems).toEqual([]);
});
