import { expect, test, type Page } from "@playwright/test";
import { makeFolder, watchProblems } from "./helpers";

async function importCases(page: Page) {
  const folder = makeFolder("Cases", {
    "2026/lease.png": "fixture:lease-serif-clean.png",
    "Open/invoice.png": "fixture:invoice-carlito-scan.png",
  });
  await page.locator("input[webkitdirectory]").setInputFiles(folder);
  await expect(page.getByText("Imported 2 documents")).toBeVisible();
}

const docPaths = (page: Page) => page.locator(".doc").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.path).sort());

test.describe("saved library", () => {
  test("survives a reload", async ({ page }) => {
    const problems = await watchProblems(page);
    await page.goto("/");
    await importCases(page);
    await page.reload();
    await expect(page.getByText("2 documents in 3 folders")).toBeVisible();
    await expect.poll(() => docPaths(page)).toEqual(["Cases/2026/lease.png", "Cases/Open/invoice.png"]);
    expect(problems).toEqual([]);
  });

  test("rename, drag to move, and delete are saved", async ({ page }) => {
    await page.goto("/");
    await importCases(page);

    // Rename a folder inline.
    await page.locator("summary", { hasText: "Open" }).hover();
    await page.getByRole("button", { name: "Rename folder Open" }).click();
    await page.getByRole("textbox", { name: "New name for Open" }).fill("Active");
    await page.keyboard.press("Enter");
    await expect(page.locator('.doc[data-path="Cases/Active/invoice.png"]')).toBeAttached();

    // Drag a document onto another folder ("2026" is already open: imports open two levels).
    await page.locator('.doc[data-path="Cases/2026/lease.png"]').dragTo(page.locator("summary", { hasText: "Active" }));
    await expect(page.locator('.doc[data-path="Cases/Active/lease.png"]')).toBeAttached();

    // Delete the now-empty folder, accepting the confirmation.
    page.once("dialog", (d) => d.accept());
    await page.locator("summary", { hasText: "2026" }).hover();
    await page.getByRole("button", { name: "Delete folder 2026" }).click();
    await expect(page.locator("summary", { hasText: "2026" })).toHaveCount(0);

    await page.reload();
    await expect.poll(() => docPaths(page)).toEqual(["Cases/Active/invoice.png", "Cases/Active/lease.png"]);
  });

  test("a new folder starts in rename mode", async ({ page }) => {
    await page.goto("/");
    await importCases(page);
    await page.getByRole("button", { name: "New folder", exact: true }).click();
    const input = page.getByRole("textbox", { name: "New name for New folder" });
    await expect(input).toBeFocused();
    await input.fill("Archive");
    await page.keyboard.press("Enter");
    await expect(page.locator("summary", { hasText: "Archive" })).toBeVisible();
  });
});

test("folders toggle on click and can be dragged onto other folders", async ({ page }) => {
  await page.goto("/");
  await importCases(page);
  const details = page.locator('li[data-path="Cases/2026"] > details');
  await expect(details).toHaveJSProperty("open", true); // opened by the import
  await page.locator("summary", { hasText: "2026" }).click();
  await expect(details).toHaveJSProperty("open", false);
  await page.locator("summary", { hasText: "2026" }).click();
  await expect(details).toHaveJSProperty("open", true);

  await page.locator("summary", { hasText: "2026" }).dragTo(page.locator("summary", { hasText: "Open" }));
  await expect(page.locator('.doc[data-path="Cases/Open/2026/lease.png"]')).toBeAttached();
});
