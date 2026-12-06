import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { makeFolder, watchProblems } from "./helpers";

test.describe("storage and backup", () => {
  test("download a backup, delete everything, restore it by uploading the zip", async ({ page }, info) => {
    const problems = await watchProblems(page);
    await page.goto("/");
    const folder = makeFolder("Clients", {
      "Acme/2026/lease.png": "fixture:lease-serif-clean.png",
      "Beta/fax.png": "fixture:lease-mono-fax.png",
    });
    await page.locator("input[webkitdirectory]").setInputFiles(folder);
    await expect(page.getByText("Imported 2 documents")).toBeVisible();
    await page.getByRole("button", { name: "New folder", exact: true }).click();
    await page.getByRole("textbox", { name: "New name for New folder" }).fill("Empty archive");
    await page.keyboard.press("Enter");
    await expect(page.locator(".storage-use")).toContainText("Using");

    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download backup" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^ocr-doc-editor-backup-\d{4}-\d{2}-\d{2}\.zip$/);
    const zipPath = info.outputPath("backup.zip");
    await download.saveAs(zipPath);
    expect(readFileSync(zipPath).subarray(0, 2).toString()).toBe("PK");

    // Delete everything.
    page.on("dialog", (d) => d.accept());
    for (const name of ["Clients", "Empty archive"]) {
      await page.locator("summary", { hasText: name }).first().hover();
      await page.getByRole("button", { name: `Delete folder ${name}` }).click();
    }
    await expect(page.getByText("No documents yet")).toBeVisible();

    // Restore: the backup is just another upload.
    await page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles(zipPath);
    await expect(page.getByText("Restored 1 backup; every file matched its saved hash.")).toBeVisible();
    await expect(page.getByText("2 documents in 5 folders")).toBeVisible();
    await expect(page.locator('li[data-path="Empty archive"]')).toBeAttached();
    expect(await page.locator(".doc").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.path).sort())).toEqual([
      "Clients/Acme/2026/lease.png",
      "Clients/Beta/fax.png",
    ]);
    expect(problems).toEqual([]);
  });

  test("refuses an import that won't fit in browser storage", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "storage", {
        value: { estimate: async () => ({ usage: 990 * 1024 * 1024, quota: 1000 * 1024 * 1024 }), persist: async () => false },
      });
    });
    await page.goto("/");
    const folder = makeFolder("Big", { "a.png": "fixture:lease-mono-fax.png" });
    await page.locator("input[webkitdirectory]").setInputFiles(folder);
    await expect(page.getByRole("alert")).toContainText("Not enough browser storage");
    await expect(page.locator(".doc")).toHaveCount(0);
    await expect(page.locator(".storage-use")).toContainText("Almost full");
  });
});
