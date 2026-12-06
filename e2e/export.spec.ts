import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { makeFolder, watchProblems } from "./helpers";

test("download PDF: the page with the edit, a searchable text layer and a change log", async ({ page }) => {
  test.setTimeout(120_000);
  const problems = await watchProblems(page);
  await page.goto("/");
  await page.locator("input[webkitdirectory]").setInputFiles(makeFolder("Scans", { "fax.png": "fixture:lease-mono-fax.png" }));
  const chip = page.locator('li[data-path="Scans/fax.png"] .status');
  await expect(chip).toHaveText(/^\d+ to check$/, { timeout: 90_000 });
  await chip.click();
  const viewer = page.getByRole("dialog", { name: "Viewer: fax.png" });

  await viewer.getByRole("button", { name: "Edit text" }).click();
  await viewer.getByRole("button", { name: /^Edit line “.*\btenant\b/ }).first().click();
  const input = viewer.locator(".fix-box").getByLabel("Line text");
  await input.fill((await input.inputValue()).replace(/\btenant\b/, "Lessee"));
  await input.press("Enter");
  await expect(viewer.locator('.mark-corrected[title*="→ “Lessee”"]').first()).toBeVisible();

  const [download] = await Promise.all([page.waitForEvent("download"), viewer.getByRole("button", { name: "Download PDF" }).click()]);
  expect(download.suggestedFilename()).toBe("fax (edited).pdf");
  const bytes = new Uint8Array(await readFile((await download.path())!));

  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: bytes, standardFontDataUrl: "node_modules/pdfjs-dist/standard_fonts/" }).promise;
  expect(doc.numPages).toBe(2); // the page + the change log
  const text = async (n: number) => (await (await doc.getPage(n)).getTextContent()).items.map((it) => ("str" in it ? it.str : "")).join(" ");
  const first = await text(1);
  expect(first).toContain("Lessee"); // searchable, with the correction
  expect(first).toContain("landlord");
  expect(first).toContain("Edited copy");
  expect(await text(2)).toMatch(/"tenant" -> "Lessee"/);
  await expect(viewer.getByRole("button", { name: "Download PDF" })).toBeEnabled();
  expect(problems).toEqual([]);
});
