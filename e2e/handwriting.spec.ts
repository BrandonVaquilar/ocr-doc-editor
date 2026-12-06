import { expect, test } from "@playwright/test";
import { handwritingFolder } from "./handwriting.fixture";
import { watchProblems } from "./helpers";

test("messy handwritten lines are read again with the on-device handwriting model", async ({ page }) => {
  test.setTimeout(180_000);
  const problems = await watchProblems(page);
  // Nothing may leave the site: the model and its runtime are served from here.
  const elsewhere: string[] = [];
  page.on("request", (r) => {
    if (!r.url().startsWith("http://127.0.0.1:") && !/^(data|blob):/.test(r.url())) elsewhere.push(r.url());
  });
  await page.goto("/");
  await page.locator("input[webkitdirectory]").setInputFiles(handwritingFolder(["neat"]));
  const chip = page.locator('li[data-path="Notes/neat.png"] .status');
  await expect(chip).toHaveText(/^(\d+ to check|ready)$/, { timeout: 150_000 });
  await chip.click();
  const viewer = page.getByRole("dialog", { name: "Viewer: neat.png" });
  await viewer.getByRole("button", { name: "Edit text" }).click();

  // Print OCR misreads these lines ("fot ms bak"); the handwriting model reads them right.
  const line = viewer.getByRole("button", { name: "Edit line “Bring the signed forms back by noon”" });
  await expect(line).toBeVisible();
  await expect(viewer.getByRole("button", { name: "Edit line “Meet me at the park on Friday morning”" })).toBeVisible();
  // The printed heading keeps its print reading.
  await expect(viewer.getByRole("button", { name: "Edit line “Visitor Notes”" })).toBeVisible();

  // The line box says where the reading came from.
  await line.click();
  await expect(viewer.getByText("Handwritten line: read by the handwriting model.")).toBeVisible();
  await expect(viewer.getByRole("textbox", { name: "Line text" })).toHaveValue("Bring the signed forms back by noon");

  expect(elsewhere).toEqual([]);
  expect(problems).toEqual([]);
});
