import { expect, test, type Page } from "@playwright/test";
import { handwritingFolder } from "./handwriting.fixture";
import { watchProblems } from "./helpers";

const LABEL = "Read handwriting on this site's server";
type Sent = { width: number; height: number; gray: string };

/** What the page sent to /api/read; the server is stood in for here (its own tests are in server/). */
async function standIn(page: Page, answer: (i: number) => string) {
  const sent: Sent[] = [];
  await page.route("**/api/read", async (route) => {
    const body = route.request().postDataJSON() as Sent;
    sent.push(body);
    await route.fulfill({ json: { text: answer(sent.length - 1) } });
  });
  return sent;
}

async function readMessy(page: Page) {
  await page.locator("input[webkitdirectory]").setInputFiles(handwritingFolder(["messy"]));
  await expect(page.locator('li[data-path="Notes/messy.png"] .status')).toHaveText(/^(\d+ to check|ready)$/, { timeout: 120_000 });
  await page.getByRole("button", { name: "messy.png", exact: true }).click();
  const viewer = page.getByRole("dialog", { name: "Viewer: messy.png" });
  await viewer.getByRole("button", { name: "Scan", exact: true }).click();
  const edit = viewer.getByRole("button", { name: "Edit text" });
  if ((await edit.getAttribute("aria-pressed")) !== "true") await edit.click();
  await viewer.locator("[aria-label^='Edit line']").first().waitFor();
  return viewer.locator("[aria-label^='Edit line']").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")!.slice("Edit line “".length, -1)));
}

test("sends nothing to the server unless the visitor turns it on", async ({ page }) => {
  test.setTimeout(150_000);
  const problems = await watchProblems(page);
  const sent = await standIn(page, () => "x");
  await page.goto("/");
  await expect(page.getByLabel(LABEL)).not.toBeChecked();
  await readMessy(page);
  expect(sent).toEqual([]);
  expect(problems).toEqual([]);
});

test("when on, sends only small grey images of unsure lines, and uses the server's reading", async ({ page }) => {
  test.setTimeout(150_000);
  const problems = await watchProblems(page);
  const sent = await standIn(page, (i) => `Server line number ${["one", "two", "three", "four", "five", "six"][i] ?? "more"}`);
  await page.goto("/");
  await page.getByLabel(LABEL).check();
  await page.reload(); // remembered in this browser
  await expect(page.getByLabel(LABEL)).toBeChecked();
  const lines = await readMessy(page);
  expect(sent.length).toBeGreaterThan(0);
  for (const s of sent) {
    expect(Object.keys(s).sort()).toEqual(["gray", "height", "width"]);
    expect(s.height).toBeLessThanOrEqual(160);
    expect(s.width).toBeLessThanOrEqual(1600);
    expect(Buffer.from(s.gray, "base64").length).toBe(s.width * s.height); // one grey byte per pixel: no colour, no file
  }
  expect(lines).toContain("Server line number one");
  expect(problems).toEqual([]);
});

test("falls back to the on-device reader when the server is down", async ({ page }) => {
  test.setTimeout(150_000);
  const problems = await watchProblems(page);
  await page.route("**/api/read", (route) => route.fulfill({ status: 502, body: "Bad Gateway" }));
  await page.goto("/");
  await page.getByLabel(LABEL).check();
  const lines = await readMessy(page);
  expect(lines.length).toBeGreaterThan(0);
  expect(problems.filter((p) => !p.includes("502"))).toEqual([]);
});
