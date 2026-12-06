import { expect, test, type Page } from "@playwright/test";
import { makeFolder, watchProblems } from "./helpers";

const chip = (page: Page, path: string) => page.locator(`li[data-path="${path}"] .status`);

test.describe("background text recognition", () => {
  test.setTimeout(120_000);

  test("reads every imported document, keeps the result across reloads, and reports files it can't open", async ({ page }) => {
    const problems = await watchProblems(page);
    await page.goto("/");
    const folder = makeFolder("Docs", {
      "scan-2-pages.pdf": "fixture:scan-2-pages.pdf",
      "photo.png": "fixture:lease-serif-clean.png",
      "broken.pdf": "%PDF-1.7 this is not really a pdf",
    });
    await page.locator("input[webkitdirectory]").setInputFiles(folder);
    await expect(page.getByText("Imported 3 documents")).toBeVisible();

    for (const path of ["Docs/scan-2-pages.pdf", "Docs/photo.png"]) {
      await expect(chip(page, path)).toHaveAttribute("data-status", "ready", { timeout: 90_000 });
      await expect(chip(page, path)).toHaveText(/ready|\d+ to review/);
      await expect(chip(page, path)).toHaveAttribute("title", /\d+ words on \d+ pages?, average confidence \d+%/);
    }
    await expect(chip(page, "Docs/scan-2-pages.pdf")).toHaveAttribute("title", /on 2 pages/);
    // The photo's logo, rule and signature are found; the rule doesn't count as a graphic.
    await expect(chip(page, "Docs/photo.png")).toHaveAttribute("title", /2 logos, seals or signatures kept as original/);
    await expect(chip(page, "Docs/broken.pdf")).toHaveAttribute("data-status", "failed");
    await expect(page.getByRole("button", { name: "Retry text recognition for broken.pdf" })).toBeVisible();
    await expect(page.locator(".ocr-status")).toContainText("1 document failed");

    const titleBefore = await chip(page, "Docs/photo.png").getAttribute("title");
    await page.reload();
    await expect(chip(page, "Docs/photo.png")).toHaveAttribute("data-status", "ready");
    await expect(chip(page, "Docs/photo.png")).toHaveAttribute("title", titleBefore!);
    // Nothing is read again after a reload.
    await expect(page.locator('[data-status="processing"], [data-status="queued"]')).toHaveCount(0);
    expect(problems).toEqual([]);
  });
});
