import { expect, test } from "@playwright/test";
import { watchProblems } from "./helpers";

test.describe("Content Security Policy (production build)", () => {
  test("is present and the app loads its own CSS and JS without violations", async ({ page }) => {
    const problems = await watchProblems(page);
    await page.goto("/");

    const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");

    // The stylesheet applied: the drop zone has its dashed border.
    await expect(page.locator(".dropzone")).toHaveCSS("border-top-style", "dashed");
    await expect(page.getByRole("heading", { name: "OCR Doc Editor" })).toBeVisible();
    expect(problems).toEqual([]);
  });

  test("allows the self-hosted OCR worker and blocks other origins", async ({ page }) => {
    const problems = await watchProblems(page);
    await page.goto("/");

    const ok = await page.evaluate(async () => {
      const res = await fetch("ocr/worker.min.js", { method: "HEAD" });
      return res.ok;
    });
    expect(ok).toBe(true);

    // A worker from our own origin starts without a CSP violation.
    await page.evaluate(() => new Worker("ocr/worker.min.js").terminate());

    // A request to another origin is refused by connect-src.
    const blocked = await page.evaluate(async () => {
      try {
        await fetch("https://example.com/");
        return false;
      } catch {
        return true;
      }
    });
    expect(blocked).toBe(true);
    // The violation is reported asynchronously, after fetch() has already failed.
    await expect.poll(() => problems.some((p) => p.includes("connect-src"))).toBe(true);
    expect(problems.filter((p) => !p.includes("example.com"))).toEqual([]);
  });
});
