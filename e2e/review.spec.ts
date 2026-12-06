import { expect, test, type Page } from "@playwright/test";
import { makeFolder, watchProblems } from "./helpers";

const chip = (page: Page) => page.locator('li[data-path="Scans/fax.png"] .status');
const toReview = async (page: Page) => Number((await chip(page).textContent())!.match(/^(\d+) to review$/)![1]);

test.describe("review stage", () => {
  test.setTimeout(120_000);

  test("step through uncertain words with the scan beside them; answers are saved", async ({ page }) => {
    const problems = await watchProblems(page);
    await page.goto("/");
    await page.locator("input[webkitdirectory]").setInputFiles(makeFolder("Scans", { "fax.png": "fixture:lease-mono-fax.png" }));
    await expect(chip(page)).toHaveText(/^\d+ to review$/, { timeout: 90_000 });
    const before = await toReview(page);
    expect(before).toBeGreaterThan(2);

    await chip(page).click();
    const dialog = page.getByRole("dialog", { name: "Review: fax.png" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(`word 1 of ${before}`)).toBeVisible();
    // The crop of the scan is drawn and has ink in it.
    const crop = dialog.getByRole("img", { name: /outlined word as scanned/ });
    await expect(crop).toBeVisible();
    await expect
      .poll(() =>
        crop.evaluate((c: HTMLCanvasElement) => {
          const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
          let dark = 0;
          for (let i = 0; i < d.length; i += 4) if (d[i]! < 100) dark++;
          return dark;
        }),
      )
      .toBeGreaterThan(50);

    const input = dialog.getByLabel("What does the outlined word say?");
    await expect(input).toBeFocused();
    // Correct the first word, skip the second, go back to it, accept it as read.
    await input.fill("corrected");
    await input.press("Enter");
    await expect(dialog.getByText(`word 2 of ${before}`)).toBeVisible();
    const second = await input.inputValue();
    await input.press("Tab");
    await expect(input).not.toHaveValue(second);
    await input.press("Shift+Tab");
    await expect(dialog.getByText(`word 1 of ${before}`)).toBeVisible();
    await expect(input).toHaveValue("corrected");
    await dialog.getByRole("button", { name: "Close review" }).click();
    await expect(chip(page)).toHaveText(`${before - 1} to review`);

    // Saved: still one fewer after a reload, and the review picks up where it was.
    await page.reload();
    await expect(chip(page)).toHaveText(`${before - 1} to review`);
    await page.locator('li[data-path="Scans"] > details > summary').click(); // folders start closed after a reload
    await chip(page).click();
    await expect(dialog.getByText(`of ${before - 1}`)).toBeVisible();
    for (let i = 1; i < before; i++) {
      await expect(dialog.getByText(`word ${i} of ${before - 1}`)).toBeVisible(); // each answer is saved before the next word
      await dialog.getByLabel("What does the outlined word say?").press("Enter");
    }
    await expect(dialog.getByText(`All ${before - 1} words reviewed`)).toBeVisible();
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(chip(page)).toHaveText("ready");
    expect(problems).toEqual([]);
  });
});
