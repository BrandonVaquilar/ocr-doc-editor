import { expect, test, type Page } from "@playwright/test";
import { handwritingFolder } from "./handwriting.fixture";
import { watchProblems } from "./helpers";

/** What the page sent to /api/rank; the server is stood in for here (its own tests are in server/). */
async function standIn(page: Page, prefer: 0 | 1) {
  const sent: { lines: { readings: string[] }[] }[] = [];
  await page.route("**/api/rank", async (route) => {
    const body = route.request().postDataJSON() as { lines: { readings: string[] }[] };
    sent.push(body);
    await route.fulfill({ json: { lines: body.lines.map((l) => ({ likely: l.readings.map((_, i) => (i === prefer ? 10 : -10)) })) } });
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

test("sends nothing to the server unless the visitor turns the check on", async ({ page }) => {
  test.setTimeout(150_000);
  const problems = await watchProblems(page);
  const sent = await standIn(page, 1);
  await page.goto("/");
  await expect(page.getByLabel("Check handwriting on this site's server")).not.toBeChecked();
  await readMessy(page);
  expect(sent).toEqual([]);
  expect(problems).toEqual([]);
});

test("when on, sends only the two readings of unsure lines, and takes the one the server finds likelier", async ({ page }) => {
  test.setTimeout(150_000);
  const problems = await watchProblems(page);
  const sent = await standIn(page, 1);
  await page.goto("/");
  await page.getByLabel("Check handwriting on this site's server").check();
  await page.reload(); // remembered in this browser
  await expect(page.getByLabel("Check handwriting on this site's server")).toBeChecked();
  const lines = await readMessy(page);
  expect(sent.length).toBe(1); // one request for the page
  const asked = sent[0]!.lines;
  expect(asked.length).toBeGreaterThan(0);
  for (const l of asked) {
    expect(Object.keys(l)).toEqual(["readings"]);
    expect(l.readings).toHaveLength(2);
    expect(l.readings.every((r) => typeof r === "string" && r.length <= 160)).toBe(true);
  }
  // The server preferred the handwriting reading every time: each is now a line.
  for (const l of asked) expect(lines).toContain(l.readings[1]);
  expect(problems).toEqual([]);
});

test("falls back to the browser's own checks when the server is down", async ({ page }) => {
  test.setTimeout(150_000);
  const problems = await watchProblems(page);
  await page.route("**/api/rank", (route) => route.fulfill({ status: 502, body: "Bad Gateway" }));
  await page.goto("/");
  await page.getByLabel("Check handwriting on this site's server").check();
  const lines = await readMessy(page);
  expect(lines.length).toBeGreaterThan(0);
  expect(problems.filter((p) => !p.includes("502"))).toEqual([]);
});
