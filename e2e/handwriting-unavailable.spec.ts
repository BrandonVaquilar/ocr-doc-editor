import { expect, test } from "@playwright/test";
import { handwritingFolder } from "./handwriting.fixture";

test("says so when the handwriting reader can't run, instead of quietly showing print OCR", async ({ page }) => {
  test.setTimeout(150_000);
  // As on a device where the model can't load: its files don't arrive.
  await page.route("**/models/**", (r) => r.abort());
  await page.goto("/");
  await page.locator("input[webkitdirectory]").setInputFiles(handwritingFolder(["messy"]));
  await expect(page.locator('li[data-path="Notes/messy.png"] .status')).toHaveText(/^(\d+ to check|ready)$/, { timeout: 120_000 });
  await expect(page.getByRole("alert")).toContainText("The handwriting reader couldn't run in this browser");
});
