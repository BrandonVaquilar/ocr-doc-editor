import { expect, test } from "@playwright/test";
import { CASES, FIRST_LIST, handwritingFolder, wordAccuracy, type CaseName } from "./handwriting.fixture";
import { watchProblems } from "./helpers";

/**
 * Handwriting in hard conditions, through the whole app: messy writing, a
 * dim room with a shadow and grain, wide gaps between words and lines, and a
 * phone photo from arm's length (page a third of the frame, perspective,
 * JPEG), and two to-do lists side by side that don't line up, with a
 * crossed-out item and a pencil doodle behind. Bars are the measured
 * accuracy, now 100 / 83 / 87 / 90 / 100 / 87% of words (print OCR alone,
 * before the handwriting re-read and light levelling: 78 / 9 / 48 / 76 / 89%;
 * the lists before reading by columns: 47%, with the lists mixed
 * line by line).
 * Bars only go up.
 */
const BARS: Record<CaseName, { recall: number; precision: number }> = {
  neat: { recall: 0.95, precision: 0.95 },
  messy: { recall: 0.8, precision: 0.8 },
  dim: { recall: 0.85, precision: 0.9 },
  spaced: { recall: 0.85, precision: 0.85 },
  arms: { recall: 0.95, precision: 0.95 },
  lists: { recall: 0.85, precision: 0.85 },
};

/** Words only one of the two lists has: a line holding words of both mixes the lists. */
const listWords = (lines: string[]) => new Set(lines.join(" ").toLowerCase().split(" "));
const FIRST = listWords(CASES.lists.lines.slice(0, FIRST_LIST)), SECOND = listWords(CASES.lists.lines.slice(FIRST_LIST));
const mixesLists = (line: string) => {
  const ws = line.toLowerCase().split(/\s+/);
  return ws.some((w) => FIRST.has(w) && !SECOND.has(w)) && ws.some((w) => SECOND.has(w) && !FIRST.has(w));
};

test("handwriting is read in bad light, messy, widely spaced, and from arm's length", async ({ page }) => {
  test.setTimeout(300_000);
  const problems = await watchProblems(page);
  await page.goto("/");
  await page.locator("input[webkitdirectory]").setInputFiles(handwritingFolder());
  const results: string[] = [];
  for (const name of Object.keys(CASES) as CaseName[]) {
    const file = CASES[name].file;
    await expect(page.locator(`li[data-path="Notes/${file}"] .status`)).toHaveText(/^(\d+ to check|ready)$/, { timeout: 240_000 });
    await page.getByRole("button", { name: file, exact: true }).click();
    const viewer = page.getByRole("dialog", { name: `Viewer: ${file}` });
    await viewer.getByRole("button", { name: "Scan", exact: true }).click(); // a read document opens as text
    await viewer.locator(".viewer-canvas").waitFor();
    const edit = viewer.getByRole("button", { name: "Edit text" });
    if ((await edit.getAttribute("aria-pressed")) !== "true") await edit.click();
    await expect(viewer.locator("[aria-label^='Edit line']").first()).toBeVisible();
    const lines = await viewer.locator("[aria-label^='Edit line']").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")!.slice("Edit line “".length, -1)));
    const written = lines.filter((l) => l.toLowerCase() !== "visitor notes"); // the printed heading
    const a = wordAccuracy(CASES[name].lines, written.join(" "));
    // On failure, what OCR was unsure of (underlined words, with confidence), to see why.
    const doubts = await viewer.locator(".mark[data-word]").evaluateAll((els) => els.map((e) => `${e.getAttribute("data-line")}: ${e.getAttribute("title")}`).join("; "));
    if (name === "lists") expect.soft(written.filter(mixesLists), "lines mixing the two lists").toEqual([]);
    results.push(`${name}: ${Math.round(a.recall * 100)}% of words read, ${Math.round(a.precision * 100)}% of what was read right | ${written.join(" / ")}`);
    expect.soft(a.recall, `${name} recall: ${written.join(" / ")} | unsure: ${doubts}`).toBeGreaterThanOrEqual(BARS[name].recall);
    expect.soft(a.precision, `${name} precision: ${written.join(" / ")} | unsure: ${doubts}`).toBeGreaterThanOrEqual(BARS[name].precision);
    await viewer.getByRole("button", { name: "Close" }).click();
  }
  console.log(results.join("\n"));
  expect(problems).toEqual([]);
});
