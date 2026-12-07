import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { makeFolder, watchProblems } from "./helpers";

/** Enter saves the line and opens the next line to check (if any); this waits for that, then closes it. */
async function saveAndClose(box: Locator, enter: () => Promise<void>) {
  const before = await box.getAttribute("aria-label");
  await enter();
  await expect.poll(async () => ((await box.count()) ? await box.getAttribute("aria-label") : null)).not.toBe(before);
  if (await box.count()) await box.press("Escape");
  await expect(box).toHaveCount(0);
}


const chip = (page: Page) => page.locator('li[data-path="Scans/fax.png"] .status');
const uncertain = (page: Page) => page.locator(".viewer .mark:not(.mark-corrected)");

/** Lines with underlined words, and how many words each has. */
async function linesWithMarks(page: Page): Promise<Map<string, number>> {
  const ids = await uncertain(page).evaluateAll((els) => els.map((e) => e.getAttribute("data-line")!));
  const out = new Map<string, number>();
  for (const id of ids) out.set(id, (out.get(id) ?? 0) + 1);
  return out;
}

test.describe("checking uncertain words", () => {
  test.setTimeout(120_000);

  test("uncertain words are underlined, and a whole line is fixed at once", async ({ page }) => {
    const problems = await watchProblems(page);
    await page.goto("/");
    await page.locator("input[webkitdirectory]").setInputFiles(makeFolder("Scans", { "fax.png": "fixture:lease-mono-fax.png" }));
    await expect(chip(page)).toHaveText(/^\d+ to check$/, { timeout: 90_000 });
    const n = Number((await chip(page).textContent())!.split(" ")[0]);

    // The chip opens the document itself, with every uncertain word underlined; the count is in lines.
    await chip(page).click();
    const viewer = page.getByRole("dialog", { name: "Viewer: fax.png" });
    await expect(uncertain(page)).toHaveCount(n);
    const lines = await linesWithMarks(page);
    await expect(viewer.getByText(`${lines.size} lines to check`)).toBeVisible();

    // Underlines sit on the page, not off to the side.
    const sheet = (await viewer.locator(".viewer-sheet").boundingBox())!;
    const first = (await uncertain(page).first().boundingBox())!;
    expect(first.x).toBeGreaterThanOrEqual(sheet.x);
    expect(first.y + first.height).toBeLessThanOrEqual(sheet.y + sheet.height);

    // Clicking a word opens its whole line, with the word to check selected. Esc closes the box, not the viewer.
    await uncertain(page).first().click();
    const box = viewer.locator(".fix-box");
    const input = box.getByLabel("Line text");
    await expect(input).toBeFocused();
    const firstWord = (await uncertain(page).first().getAttribute("aria-label"))!.match(/“([^”]+)”/)![1]!;
    expect(await input.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart!, el.selectionEnd!))).toBe(firstWord);
    expect((await input.inputValue()).split(" ").length).toBeGreaterThan(1);
    await expect(box.locator(".fix-word")).toHaveCount(lines.get((await uncertain(page).first().getAttribute("data-line"))!)!);
    await page.keyboard.press("Escape");
    await expect(box).toHaveCount(0);
    await expect(viewer).toBeVisible();

    // Fix a line: the word typed is corrected, the rest of the line counts as checked.
    const lineA = (await uncertain(page).first().getAttribute("data-line"))!;
    await uncertain(page).first().click();
    await page.keyboard.type("corrected");
    await page.keyboard.press("Enter");
    // Saved, and straight on to the next line to check, ready to type.
    await expect(box).toHaveCount(1);
    await expect(input).toBeFocused();
    await expect(box).not.toHaveAttribute("aria-label", new RegExp(`“[^”]*corrected`));
    await page.keyboard.press("Escape");
    const left = n - lines.get(lineA)!;
    await expect(uncertain(page)).toHaveCount(left);
    await expect(viewer.getByText(`${lines.size - 1} lines to check`)).toBeVisible();
    await expect(viewer.locator(".mark-corrected")).toHaveCount(1);
    await expect(viewer.locator(".mark-corrected")).toHaveAttribute("title", /→ “corrected”/);

    // Confirm a line as read (Enter without changes): its underlines go away.
    const lineB = (await uncertain(page).first().getAttribute("data-line"))!;
    await uncertain(page).first().click();
    await input.press("Enter");
    const left2 = left - lines.get(lineB)!;
    await expect(uncertain(page)).toHaveCount(left2);
    await expect(input).toBeFocused(); // the next line's box
    await page.keyboard.press("Escape");

    // Optional keys to move between lines: → / Tab / F7 next, ← / Shift+Tab previous.
    const line = () => box.getAttribute("aria-label");
    await page.keyboard.press("ArrowRight");
    await expect(input).toBeFocused();
    const a = await line();
    await page.keyboard.press("Tab");
    await expect(box).not.toHaveAttribute("aria-label", a!);
    const b = await line();
    await page.keyboard.press("Shift+Tab");
    await expect(box).toHaveAttribute("aria-label", a!);
    // While typing, arrows move the cursor, not to another line.
    await page.keyboard.press("ArrowRight");
    await expect(box).toHaveAttribute("aria-label", a!);
    await page.keyboard.press("F7");
    await expect(box).toHaveAttribute("aria-label", b!);
    await page.keyboard.press("Escape");
    await page.keyboard.press("ArrowLeft");
    await expect(box).toHaveAttribute("aria-label", a!);
    await page.keyboard.press("Escape");
    await expect(viewer).toBeVisible();
    await viewer.getByRole("button", { name: "Next line to check" }).click();
    await expect(box).toHaveCount(1);
    await page.keyboard.press("Escape");

    // Underlines can be hidden.
    const underlines = viewer.getByRole("button", { name: "Underlines", exact: true });
    await expect(underlines).toHaveAttribute("aria-pressed", "true");
    await underlines.click();
    await expect(underlines).toHaveAttribute("aria-pressed", "false"); // shown as off (plain, not filled)
    await expect(viewer.locator(".mark")).toHaveCount(0);
    await underlines.click();
    await expect(underlines).toHaveAttribute("aria-pressed", "true");
    await expect(uncertain(page)).toHaveCount(left2);

    await viewer.getByRole("button", { name: "Close viewer" }).click();
    await expect(chip(page)).toHaveText(`${left2} to check`);

    // Saved across a reload.
    await page.reload();
    await expect(chip(page)).toHaveText(`${left2} to check`);
    await page.locator('li[data-path="Scans"] > details > summary').click(); // folders start closed after a reload
    await chip(page).click();
    await expect(uncertain(page)).toHaveCount(left2);
    await expect(viewer.locator(".mark-corrected")).toHaveCount(1);
    expect(problems).toEqual([]);
  });

  test("words added to the dictionary are remembered", async ({ page }) => {
    const problems = await watchProblems(page);
    await page.goto("/");
    await page.locator("input[webkitdirectory]").setInputFiles(makeFolder("Scans", { "fax.png": "fixture:lease-mono-fax.png" }));
    await expect(chip(page)).toHaveText(/^\d+ to check$/, { timeout: 90_000 });
    await chip(page).click();
    const viewer = page.getByRole("dialog", { name: "Viewer: fax.png" });
    const box = viewer.locator(".fix-box");

    // Find a line with a word the word list doesn't know, and add it.
    const add = box.getByRole("button", { name: /^Add “.+” to dictionary$/ }).first();
    for (let i = 0; i < 12 && !(await add.count()); i++) await viewer.getByRole("button", { name: "Next line to check" }).click();
    const name = (await add.textContent())!.match(/“(.+)”/)![1]!;
    await add.click();
    await expect(box.getByText(`“${name}” added`)).toBeVisible();
    await saveAndClose(box, () => box.getByLabel("Line text").press("Enter"));
    await viewer.getByRole("button", { name: "Close viewer" }).click();

    // Remembered after a reload.
    await page.reload();
    await page.getByRole("button", { name: "My dictionary" }).click();
    await expect(page.getByRole("dialog", { name: "My dictionary" }).getByText(name, { exact: false })).toBeVisible();
    expect(problems).toEqual([]);
  });
});

test("“Not text” stops underlining what isn't words (a word, or a whole line), and can be undone", async ({ page }) => {
  test.setTimeout(120_000);
  const problems = await watchProblems(page);
  await page.goto("/");
  await page.locator("input[webkitdirectory]").setInputFiles(makeFolder("Scans", { "fax.png": "fixture:lease-mono-fax.png" }));
  await expect(chip(page)).toHaveText(/^\d+ to check$/, { timeout: 90_000 });
  const n = Number((await chip(page).textContent())!.split(" ")[0]);
  await chip(page).click();
  const viewer = page.getByRole("dialog", { name: "Viewer: fax.png" });
  const box = viewer.locator(".fix-box");

  // The box shows the scanned line, so what OCR read stays in view while typing.
  await uncertain(page).first().click();
  await expect(box.locator(".fix-scan-image")).toBeVisible();
  const lit = await box.locator(".fix-scan-image").evaluate((c: HTMLCanvasElement) => {
    const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
    let dark = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i]! < 128) dark++;
    return dark;
  });
  expect(lit).toBeGreaterThan(50); // ink, not a blank picture

  // One word: gone from the underlines and from the line's text.
  const word = (await uncertain(page).first().getAttribute("aria-label"))!.match(/“([^”]+)”/)![1]!;
  const lineBefore = await box.getByLabel("Line text").inputValue();
  await box.locator(".fix-word").first().getByRole("button", { name: "Not text" }).click();
  await expect(box).toHaveCount(0);
  await expect(uncertain(page)).toHaveCount(n - 1);
  await viewer.getByRole("button", { name: "Edit text" }).click();
  const shorter = viewer.getByRole("button", { name: `Edit line “${lineBefore.split(" ").filter((t) => t !== word).join(" ")}”` });
  await expect(shorter).toHaveCount(1);
  await viewer.getByRole("button", { name: "Edit text" }).click();

  // A whole line.
  const lineId = (await uncertain(page).first().getAttribute("data-line"))!;
  const inLine = await viewer.locator(`.mark[data-line="${lineId}"]:not(.mark-corrected)`).count();
  await uncertain(page).first().click();
  await box.getByRole("button", { name: "Line is not text" }).click();
  await expect(uncertain(page)).toHaveCount(n - 1 - inLine);
  await expect(viewer.locator(`.mark[data-line="${lineId}"]`)).toHaveCount(0);

  // Undo brings it back.
  await viewer.getByRole("button", { name: "Undo" }).click();
  await expect(uncertain(page)).toHaveCount(n - 1);
  await viewer.getByRole("button", { name: "Close viewer" }).click();
  await expect(chip(page)).toHaveText(`${n - 1} to check`);
  expect(problems).toEqual([]);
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
    const input = box.getByLabel("Line text");

    // The document's subject is shown, and favours its terms.
    await expect(viewer.locator(".check-subject")).toHaveText(/Real estate/);

    // "cach" is underlined with the right word as its first suggestion; one tap puts it in the line.
    const cach = viewer.locator('.mark[aria-label*="Did you mean “each”"]').first();
    await cach.click();
    const row = box.locator(".fix-word", { hasText: "“cach”" });
    await expect(row.locator(".fix-suggestion").first()).toHaveText("each");
    await row.locator(".fix-suggestion").first().click();
    await expect(input).toHaveValue(/(^|\s)each(\s|$)/);
    await expect(input).not.toHaveValue(/(^|\s)cach(\s|$)/);
    await input.press("Enter");
    await expect(viewer.locator('.mark-corrected[title*="→ “each”"]')).not.toHaveCount(0);

    // Alt+1 takes the first suggestion for the line's first word to check.
    for (let i = 0; i < 12; i++) {
      await viewer.getByRole("button", { name: "Next line to check" }).click();
      if (await box.locator(".fix-word").first().locator(".fix-suggestion").count()) break;
    }
    const firstRow = box.locator(".fix-word").first();
    const suggestion = (await firstRow.locator(".fix-suggestion").first().textContent())!;
    await input.press("Alt+1");
    await expect(input).toHaveValue(new RegExp(`(^|\\s)${suggestion.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s|$)`));
    await saveAndClose(box, () => input.press("Enter"));

    // A name typed into a line that the word list doesn't know can be added to the dictionary.
    await uncertain(page).first().click();
    await input.press("Control+End");
    await page.keyboard.type(" Zentrovia");
    await box.getByRole("button", { name: "Add “Zentrovia” to dictionary" }).click();
    await expect(box.getByText("“Zentrovia” added")).toBeVisible();
    await saveAndClose(box, () => input.press("Enter"));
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
