import { expect, test, type Page } from "@playwright/test";
import { makeFolder, watchProblems } from "./helpers";

/** Share of canvas pixels that are dark: proves a page actually rendered. */
const inkShare = (page: Page) =>
  page.locator(".viewer-canvas").evaluate((c: HTMLCanvasElement) => {
    const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
    let dark = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i]! < 128) dark++;
    return dark / (d.length / 4);
  });

/** Opens a document on its scan: once OCR has read it, it opens as text with the scan a tab away. */
async function openScan(page: Page, name: string) {
  await page.getByRole("button", { name, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: `Viewer: ${name}` });
  await expect(dialog).toBeVisible();
  const scan = dialog.getByRole("button", { name: "Scan", exact: true });
  if (await scan.count()) await scan.click();
}

async function importDocs(page: Page) {
  const folder = makeFolder("Docs", {
    "scan-2-pages.pdf": "fixture:scan-2-pages.pdf",
    "text-letter.pdf": "fixture:text-letter.pdf",
    "photo.png": "fixture:lease-serif-clean.png",
    "broken.pdf": "%PDF-1.7 this is not really a pdf",
  });
  await page.locator("input[webkitdirectory]").setInputFiles(folder);
  await expect(page.getByText("Imported 4 documents")).toBeVisible();
}

test.describe("viewer", () => {
  test("shows a multi-page PDF with page navigation, zoom and keyboard shortcuts", async ({ page }) => {
    const problems = await watchProblems(page);
    await page.goto("/");
    await importDocs(page);

    await openScan(page, "scan-2-pages.pdf");
    const dialog = page.getByRole("dialog", { name: "Viewer: scan-2-pages.pdf" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("Page 1 of 2")).toBeVisible();
    expect(await inkShare(page)).toBeGreaterThan(0.005);
    await expect(dialog.getByRole("button", { name: "Previous page" })).toBeDisabled();

    await dialog.getByRole("button", { name: "Next page" }).click();
    await expect(dialog.getByText("Page 2 of 2")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Next page" })).toBeDisabled();
    await page.keyboard.press("ArrowLeft");
    await expect(dialog.getByText("Page 1 of 2")).toBeVisible();

    // Zoom in from "fit": the page gets wider than the view, so it scrolls (pans).
    const canvas = page.locator(".viewer-canvas");
    const fitWidth = (await canvas.boundingBox())!.width;
    await dialog.getByRole("button", { name: "Zoom in" }).click();
    await dialog.getByRole("button", { name: "Zoom in" }).click();
    await expect.poll(async () => (await canvas.boundingBox())!.width).toBeGreaterThan(fitWidth * 1.2);
    await expect(dialog.locator(".viewer-zoom")).toHaveText(/%$/);
    await page.keyboard.press("0");
    await expect(dialog.locator(".viewer-zoom")).toHaveText("Fit");

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    expect(problems).toEqual([]);
  });

  test("renders real text with the self-hosted PDF fonts under the CSP", async ({ page }) => {
    const problems = await watchProblems(page);
    await page.goto("/");
    await importDocs(page);
    await openScan(page, "text-letter.pdf");
    await expect(page.getByText("Page 1 of 1")).toBeVisible();
    expect(await inkShare(page)).toBeGreaterThan(0.002);
    expect(problems).toEqual([]);
  });

  test("shows an image as a single page", async ({ page }) => {
    await page.goto("/");
    await importDocs(page);
    await openScan(page, "photo.png");
    await expect(page.getByText("Page 1 of 1")).toBeVisible();
    expect(await inkShare(page)).toBeGreaterThan(0.005);
    await page.getByRole("button", { name: "Close viewer" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
  });

  test("explains when a file can't be displayed", async ({ page }) => {
    await page.goto("/");
    await importDocs(page);
    await openScan(page, "broken.pdf");
    await expect(page.getByText("This document couldn't be displayed")).toBeVisible();
  });
});
