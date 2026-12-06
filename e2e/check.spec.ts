import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { makeFolder, watchProblems } from "./helpers";

const chip = (page: Page) => page.locator('li[data-path="Scans/fax.png"] .status');
const uncertain = (page: Page) => page.locator(".viewer .mark:not(.mark-corrected)");

test.describe("checking uncertain words", () => {
  test.setTimeout(120_000);

  test("uncertain words are underlined in the document and fixed in place", async ({ page }) => {
    const problems = await watchProblems(page);
    await page.goto("/");
    await page.locator("input[webkitdirectory]").setInputFiles(makeFolder("Scans", { "fax.png": "fixture:lease-mono-fax.png" }));
    await expect(chip(page)).toHaveText(/^\d+ to check$/, { timeout: 90_000 });
    const n = Number((await chip(page).textContent())!.split(" ")[0]);

    // The chip opens the document itself, with every uncertain word underlined.
    await chip(page).click();
    const viewer = page.getByRole("dialog", { name: "Viewer: fax.png" });
    await expect(viewer.getByText(`${n} words to check`)).toBeVisible();
    await expect(uncertain(page)).toHaveCount(n);

    // Underlines sit on the page, not off to the side.
    const sheet = (await viewer.locator(".viewer-sheet").boundingBox())!;
    const first = (await uncertain(page).first().boundingBox())!;
    expect(first.x).toBeGreaterThanOrEqual(sheet.x);
    expect(first.y + first.height).toBeLessThanOrEqual(sheet.y + sheet.height);

    // Esc closes the fix box, not the viewer.
    await uncertain(page).first().click();
    const box = viewer.locator(".fix-box");
    await expect(box.getByLabel("Correct text")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(box).toHaveCount(0);
    await expect(viewer).toBeVisible();

    // Fix one word: its underline turns into a "corrected" mark.
    await uncertain(page).first().click();
    await box.getByLabel("Correct text").fill("corrected");
    await box.getByLabel("Correct text").press("Enter");
    await expect(viewer.getByText(`${n - 1} words to check`)).toBeVisible();
    await expect(uncertain(page)).toHaveCount(n - 1);
    await expect(viewer.locator(".mark-corrected")).toHaveCount(1);
    await expect(viewer.locator(".mark-corrected")).toHaveAttribute("title", /→ “corrected”/);

    // Confirm one as read (Enter without changes): the underline goes away.
    await uncertain(page).first().click();
    await box.getByLabel("Correct text").press("Enter");
    await expect(uncertain(page)).toHaveCount(n - 2);

    // Optional keys to move between words: → / Tab / F7 next, ← / Shift+Tab previous.
    const word = () => box.getAttribute("aria-label");
    await page.keyboard.press("ArrowRight");
    await expect(box.getByLabel("Correct text")).toBeFocused();
    const a = await word();
    await page.keyboard.press("Tab");
    await expect(box).not.toHaveAttribute("aria-label", a!);
    const b = await word();
    await page.keyboard.press("Shift+Tab");
    await expect(box).toHaveAttribute("aria-label", a!);
    // While typing, arrows move the cursor, not to another word.
    await page.keyboard.press("ArrowRight");
    await expect(box).toHaveAttribute("aria-label", a!);
    await page.keyboard.press("F7");
    await expect(box).toHaveAttribute("aria-label", b!);
    await page.keyboard.press("Escape");
    await page.keyboard.press("ArrowLeft");
    await expect(box).toHaveAttribute("aria-label", a!);
    await page.keyboard.press("Escape");
    await expect(viewer).toBeVisible();
    await viewer.getByRole("button", { name: "Next word to check" }).click();
    await expect(box).toHaveCount(1);
    await page.keyboard.press("Escape");

    // Underlines can be hidden.
    await viewer.getByRole("button", { name: "Underlines on" }).click();
    await expect(viewer.locator(".mark")).toHaveCount(0);
    await viewer.getByRole("button", { name: "Underlines off" }).click();
    await expect(uncertain(page)).toHaveCount(n - 2);

    await viewer.getByRole("button", { name: "Close viewer" }).click();
    await expect(chip(page)).toHaveText(`${n - 2} to check`);

    // Saved across a reload.
    await page.reload();
    await expect(chip(page)).toHaveText(`${n - 2} to check`);
    await page.locator('li[data-path="Scans"] > details > summary').click(); // folders start closed after a reload
    await chip(page).click();
    await expect(uncertain(page)).toHaveCount(n - 2);
    await expect(viewer.locator(".mark-corrected")).toHaveCount(1);
    expect(problems).toEqual([]);
  });

  test("words added to the dictionary are remembered", async ({ page }) => {
    const problems = await watchProblems(page);
    await page.goto("/");
    await page.locator("input[webkitdirectory]").setInputFiles(makeFolder("Scans", { "fax.png": "fixture:lease-mono-fax.png" }));
    await expect(chip(page)).toHaveText(/^\d+ to check$/, { timeout: 90_000 });
    const n = Number((await chip(page).textContent())!.split(" ")[0]);
    await chip(page).click();
    const viewer = page.getByRole("dialog", { name: "Viewer: fax.png" });
    const box = viewer.locator(".fix-box");
    const input = box.getByLabel("Correct text");

    await uncertain(page).first().click();
    await input.fill("the");
    await expect(box.getByRole("button", { name: /to dictionary/ })).toBeHidden();
    await input.fill("Zentrovia");
    await box.getByRole("button", { name: "Add “Zentrovia” to dictionary" }).click();
    await expect(viewer.getByText(`${n - 1} words to check`)).toBeVisible();

    // Remembered after a reload: the same name is no longer offered for the dictionary.
    await page.reload();
    await page.locator('li[data-path="Scans"] > details > summary').click();
    await chip(page).click();
    await uncertain(page).first().click();
    await input.fill("Zentrovia");
    await expect(box.getByRole("button", { name: /to dictionary/ })).toBeHidden();
    await input.fill("Zentrovias");
    await expect(box.getByRole("button", { name: "Add “Zentrovias” to dictionary" })).toBeVisible();
    expect(problems).toEqual([]);
  });
});

test.describe("suggestions", () => {
  test.setTimeout(120_000);

  test("suggests fixes, learns from them, and the dictionary can be managed", async ({ page }) => {
    const problems = await watchProblems(page);
    page.on("dialog", (d) => d.accept());
    const fallbacks: string[] = [];
    page.on("console", (m) => /Re-scoring in the background failed|Render-and-compare skipped/.test(m.text()) && fallbacks.push(m.text()));
    await page.goto("/");
    await page.locator("input[webkitdirectory]").setInputFiles(makeFolder("Scans", { "fax.png": "fixture:lease-mono-fax.png" }));
    await expect(chip(page)).toHaveText(/^\d+ to check$/, { timeout: 90_000 });
    await chip(page).click();
    const viewer = page.getByRole("dialog", { name: "Viewer: fax.png" });
    const box = viewer.locator(".fix-box");
    const input = box.getByLabel("Correct text");

    // The document's subject is shown, and favours its terms.
    await expect(viewer.locator(".check-subject")).toHaveText(/Real estate/);

    // "cach" is underlined with the right word as the first suggestion; Alt+1 takes it.
    const cach = viewer.locator('.mark[aria-label*="Did you mean “each”"]').first();
    await cach.click();
    await expect(box.locator(".fix-suggestion").first()).toHaveText("each");
    await input.press("Alt+1");
    await expect(input).toHaveValue("each");
    await input.press("Enter");
    await expect(viewer.locator('.mark-corrected[title*="→ “each”"]')).not.toHaveCount(0);

    // A clicked suggestion fills the box too.
    await uncertain(page).first().click();
    const first = box.locator(".fix-suggestion").first();
    if (await first.count()) {
      const text = (await first.textContent())!;
      await first.click();
      await expect(input).toHaveValue(text);
    }
    await input.fill("Zentrovia");
    await box.getByRole("button", { name: "Add “Zentrovia” to dictionary" }).click();
    await expect(box).toHaveCount(0);
    await viewer.getByRole("button", { name: "Close viewer" }).click();

    // What was learned survives a reload; added words can be removed.
    await page.reload();
    await page.getByRole("button", { name: "My dictionary" }).click();
    const dict = page.getByRole("dialog", { name: "My dictionary" });
    await expect(dict.getByText("Zentrovia")).toBeVisible();
    await expect(dict.getByText(/Suggestions use \d+ things? learned/)).toBeVisible();
    // Save to a file, then load it back after forgetting: words and learning return.
    const [download] = await Promise.all([page.waitForEvent("download"), dict.getByRole("button", { name: "Save to a file" }).click()]);
    expect(download.suggestedFilename()).toMatch(/^ocr-doc-editor-learning-\d{4}-\d{2}-\d{2}\.json$/);
    const saved = readFileSync((await download.path())!);
    await dict.getByRole("button", { name: "Remove Zentrovia" }).click();
    await expect(dict.getByText(/No words yet/)).toBeVisible();
    await dict.getByRole("button", { name: "Forget what was learned" }).click();
    await expect(dict.getByText(/Nothing learned yet/)).toBeVisible();
    await dict.getByLabel("Learning file").setInputFiles({ name: "learning.json", mimeType: "application/json", buffer: saved });
    await expect(dict.getByRole("status")).toHaveText("Added 1 word and what was learned.");
    await expect(dict.getByText("zentrovia")).toBeVisible();
    await expect(dict.getByText(/Suggestions use \d+ things? learned/)).toBeVisible();
    await dict.getByLabel("Learning file").setInputFiles({ name: "other.json", mimeType: "application/json", buffer: Buffer.from("{}") });
    await expect(dict.getByRole("status")).toHaveText("That isn't a learning file saved by this app.");
    await dict.getByRole("button", { name: "Close dictionary" }).click();
    await expect(dict).toHaveCount(0);
    expect(fallbacks, "re-scoring and render-and-compare run in their workers").toEqual([]);
    expect(problems).toEqual([]);
  });
});
