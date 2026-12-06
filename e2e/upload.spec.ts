import { expect, test } from "@playwright/test";
import { makeFolder, watchProblems } from "./helpers";

test.describe("upload into the library", () => {
  test("folder picker imports nested folders and keeps their structure", async ({ page }) => {
    const problems = await watchProblems(page);
    await page.goto("/");
    const folder = makeFolder("Clients", {
      "Acme/2026/lease.png": "fixture:lease-serif-clean.png",
      "Acme/invoice.png": "fixture:invoice-carlito-scan.png",
      "Beta/fax.png": "fixture:lease-mono-fax.png",
      "Beta/notes.txt": "not a document",
      ".DS_Store": "junk",
    });

    await page.locator("input[webkitdirectory]").setInputFiles(folder);

    await expect(page.getByRole("status").filter({ hasText: "Imported" })).toContainText("Imported 3 documents from 4 folders.");
    await expect(page.getByText("Skipped 2 files")).toBeVisible();
    await expect(page.getByText("3 documents in 4 folders")).toBeVisible();

    // Top-level folders are opened; nested "2026" can be expanded by the user.
    await expect(page.locator(".doc", { hasText: "invoice.png" })).toBeVisible();
    await page.locator("summary", { hasText: "2026" }).click();
    await expect(page.locator('.doc[data-path="Clients/Acme/2026/lease.png"]')).toBeVisible();

    expect(problems).toEqual([]);
  });

  test("dropping files anywhere on the page imports them", async ({ page }) => {
    const problems = await watchProblems(page);
    await page.goto("/");

    // Browsers don't let scripts build folder entries, so this drops loose files.
    // Nested-folder drops are covered by unit tests with fake directory entries.
    const dataTransfer = await page.evaluateHandle(() => {
      const dt = new DataTransfer();
      dt.items.add(new File(["%PDF-1.7 a"], "contract.pdf", { type: "application/pdf" }));
      dt.items.add(new File(["%PDF-1.7 b"], "lease.pdf", { type: "application/pdf" }));
      dt.items.add(new File(["hello"], "readme.md", { type: "text/markdown" }));
      return dt;
    });
    await page.dispatchEvent("main", "dragenter", { dataTransfer });
    await expect(page.locator(".drop-overlay")).toBeVisible();
    await page.dispatchEvent("main", "drop", { dataTransfer });

    await expect(page.locator(".drop-overlay")).toBeHidden();
    await expect(page.getByText("Imported 2 documents.")).toBeVisible();
    await expect(page.locator(".doc")).toHaveCount(2);
    expect(problems).toEqual([]);
  });

  test("re-importing the same folder adds nothing new", async ({ page }) => {
    await page.goto("/");
    const folder = makeFolder("Cases", { "a.png": "fixture:lease-serif-clean.png" });
    const input = page.locator("input[webkitdirectory]");
    await input.setInputFiles(folder);
    await expect(page.getByText("Imported 1 document from 1 folder.")).toBeVisible();
    await input.setInputFiles(folder);
    await expect(page.getByText("1 file already in the library.")).toBeVisible();
    await expect(page.locator(".doc")).toHaveCount(1);
  });
});
