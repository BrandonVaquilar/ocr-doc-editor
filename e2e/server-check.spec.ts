import { expect, test, type Page } from "@playwright/test";
import { handwritingFolder } from "./handwriting.fixture";
import { watchProblems } from "./helpers";

type Sent = { width: number; height: number; gray: string };

/** A stand-in for the site's reader (its own tests are in server/): what the page sent to /api/read. */
async function standIn(page: Page, answer: (i: number) => string, delayMs = 0) {
  const sent: Sent[] = [];
  await page.route("**/api/health", (route) => route.fulfill({ json: { ok: true } }));
  await page.route("**/api/read", async (route) => {
    const body = route.request().postDataJSON() as Sent;
    sent.push(body);
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    await route.fulfill({ json: { text: answer(sent.length - 1) } });
  });
  return sent;
}

async function readMessy(page: Page, upload = true) {
  if (upload) await page.locator("input[webkitdirectory]").setInputFiles(handwritingFolder(["messy"]));
  await expect(page.locator('li[data-path="Notes/messy.png"] .status')).toHaveText(/^(\d+ to check|ready)$/, { timeout: 120_000 });
  await page.getByRole("button", { name: "messy.png", exact: true }).click();
  const viewer = page.getByRole("dialog", { name: "Viewer: messy.png" });
  await viewer.getByRole("button", { name: "Scan", exact: true }).click();
  const edit = viewer.getByRole("button", { name: "Edit text" });
  if ((await edit.getAttribute("aria-pressed")) !== "true") await edit.click();
  await viewer.locator("[aria-label^='Edit line']").first().waitFor();
  return viewer.locator("[aria-label^='Edit line']").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")!.slice("Edit line “".length, -1)));
}

test("where the site has no reader, nothing is sent and lines are read in the browser", async ({ page }) => {
  test.setTimeout(150_000);
  const problems = await watchProblems(page);
  const reads: string[] = [];
  page.on("request", (r) => void (r.url().includes("/api/read") && reads.push(r.url())));
  await page.goto("/");
  const lines = await readMessy(page);
  expect(lines.length).toBeGreaterThan(0);
  expect(reads).toEqual([]);
  expect(problems).toEqual([]);
});

test("sends only small grey images of unsure lines, uses the server's reading, and shows progress", async ({ page }) => {
  test.setTimeout(150_000);
  const problems = await watchProblems(page);
  const sent = await standIn(page, (i) => `Server line number ${["one", "two", "three", "four", "five", "six"][i] ?? "more"}`, 400);
  await page.goto("/");
  await expect(page.getByText(/Handwriting is read by a stronger model on this site's server/)).toBeVisible();
  await page.locator("input[webkitdirectory]").setInputFiles(handwritingFolder(["messy"]));
  // Each file has a bar while it's read, saying what it's doing.
  const bar = page.getByRole("progressbar", { name: /^Reading messy\.png: \d+%, handwriting, line \d+ of \d+$/ });
  await expect(bar).toBeVisible({ timeout: 120_000 });
  expect(Number(await bar.getAttribute("value"))).toBeGreaterThanOrEqual(30);
  const lines = await readMessy(page, false);
  await expect(page.getByRole("progressbar")).toHaveCount(0); // gone once read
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
  await page.route("**/api/health", (route) => route.fulfill({ json: { ok: true } }));
  let reads = 0;
  await page.route("**/api/read", (route) => (reads++, route.fulfill({ status: 502, body: "Bad Gateway" })));
  await page.goto("/");
  const lines = await readMessy(page);
  expect(lines.length).toBeGreaterThan(0);
  expect(reads).toBe(1); // then it stops asking for a while
  expect(problems.filter((p) => !p.includes("502"))).toEqual([]);
});
