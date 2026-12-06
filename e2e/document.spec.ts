import { readFile } from "node:fs/promises";
import { unzipSync, strFromU8 } from "fflate";
import { expect, test } from "@playwright/test";
import { makeFolder, watchProblems } from "./helpers";

test("a read document opens as editable text: paragraphs only, edits saved, downloads as Word and PDF", async ({ page }) => {
  test.setTimeout(150_000);
  const problems = await watchProblems(page);
  await page.goto("/");
  await page.locator("input[webkitdirectory]").setInputFiles(makeFolder("Scans", { "lease.png": "fixture:lease-serif-clean.png" }));
  const status = page.locator('li[data-path="Scans/lease.png"] .status');
  await expect(status).toHaveText(/^(\d+ to check|ready)$/, { timeout: 120_000 });

  // Opening by name shows the document, not the scan.
  await page.getByRole("button", { name: "lease.png", exact: true }).click();
  const viewer = page.getByRole("dialog", { name: "Viewer: lease.png" });
  const doc = viewer.getByRole("textbox", { name: "Document text" });
  await expect(doc).toBeVisible();
  await expect(viewer.getByRole("button", { name: "Document", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(viewer.locator(".viewer-canvas")).toBeHidden();

  // A heading and paragraphs made of joined lines; the signature line is a rule, so it's gone.
  await expect(doc.locator("h2").first()).toHaveText("Sample Lease Agreement");
  const paragraphs = await doc.locator("p").allTextContents();
  expect(paragraphs.length).toBeGreaterThan(2);
  expect(paragraphs.some((p) => p.split(" ").length > 25)).toBe(true); // lines joined, not one paragraph per line
  expect(paragraphs.join("\n")).not.toMatch(/_{3,}/);

  // Type at the end and make the new words bold: saved a moment later.
  await doc.locator("p").last().click();
  await page.keyboard.press("End");
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Keys are returned on the last day.");
  await page.keyboard.down("Shift");
  for (let i = 0; i < 4; i++) await page.keyboard.press("Control+ArrowLeft");
  await page.keyboard.up("Shift");
  await viewer.getByRole("button", { name: "Bold" }).click();
  await expect(viewer.getByRole("button", { name: "Bold" })).toHaveAttribute("aria-pressed", "true");
  await expect(viewer.getByText("Saved")).toBeVisible();

  // Word: the edit is there, with the heading style and the bold run.
  const [word] = await Promise.all([page.waitForEvent("download"), viewer.getByRole("button", { name: "Download Word" }).click()]);
  expect(word.suggestedFilename()).toBe("lease.docx");
  const parts = unzipSync(new Uint8Array(await readFile((await word.path())!)));
  const xml = strFromU8(parts["word/document.xml"]!);
  expect(xml).toContain('<w:pStyle w:val="Heading1"/>');
  expect(xml).toContain("Sample Lease Agreement");
  expect(xml).toMatch(/<w:r><w:rPr><w:b\/><\/w:rPr><w:t xml:space="preserve">[^<]*last day\.<\/w:t><\/w:r>/);
  expect(xml).toContain("Keys are returned");

  // PDF: real text, no scan.
  const [pdf] = await Promise.all([page.waitForEvent("download"), viewer.getByRole("button", { name: "Download PDF" }).click()]);
  expect(pdf.suggestedFilename()).toBe("lease (text).pdf");
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const file = await pdfjs.getDocument({ data: new Uint8Array(await readFile((await pdf.path())!)), standardFontDataUrl: "node_modules/pdfjs-dist/standard_fonts/" }).promise;
  const first = await file.getPage(1);
  const text = (await first.getTextContent()).items.map((it) => ("str" in it ? it.str : "")).join(" ");
  expect(text).toContain("Sample Lease Agreement");
  expect(text).toContain("last day.");
  const ops = await first.getOperatorList();
  expect(ops.fnArray).not.toContain(pdfjs.OPS.paintImageXObject);

  // The scan is a tab away.
  await viewer.getByRole("button", { name: "Scan", exact: true }).click();
  await expect(viewer.locator(".viewer-canvas")).toBeVisible();
  await expect(doc).toBeHidden();
  await viewer.getByRole("button", { name: "Close viewer" }).click();

  // Reopened, the edit is still there; "Rebuild from scan" throws it away.
  await page.getByRole("button", { name: "lease.png", exact: true }).click();
  await expect(doc).toContainText("Keys are returned on the last day.");
  await expect(doc.locator("p strong").last()).toHaveText(/last day\./);
  page.once("dialog", (d) => void d.accept());
  await viewer.getByRole("button", { name: "Rebuild from scan" }).click();
  await expect(viewer.getByText("Rebuilt from the scan.")).toBeVisible();
  await expect(doc).not.toContainText("Keys are returned");
  await expect(viewer.getByRole("button", { name: "Rebuild from scan" })).toBeHidden();
  await viewer.getByRole("button", { name: "Close viewer" }).click();

  // The "to check" chip still opens the scan.
  if (/to check/.test((await status.textContent()) ?? "")) {
    await status.click();
    await expect(viewer.getByRole("button", { name: "Scan", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(viewer.locator(".viewer-canvas")).toBeVisible();
  }
  expect(problems).toEqual([]);
});
