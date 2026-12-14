import { expect, test } from "@playwright/test";

test.use({ storageState: { cookies: [], origins: [] } });

test("asks before anything optional, keeps essentials locked on, and remembers a reject", async ({ page, context }) => {
  await page.goto("/");
  const banner = page.locator(".consent-banner");
  await expect(banner).toBeVisible();
  await expect(banner.getByRole("button", { name: "Reject non-essential" })).toBeVisible();
  await expect(banner.getByRole("button", { name: "Accept all" })).toBeVisible();

  await banner.getByRole("button", { name: "Customize" }).click();
  const dialog = page.locator(".consent-dialog");
  await expect(dialog.locator("input[disabled]")).toBeChecked();
  await expect(dialog.locator('input[name="analytics"]')).not.toBeChecked();
  await dialog.getByRole("button", { name: "Reject non-essential" }).click();
  await expect(banner).toHaveCount(0);

  await page.reload();
  await expect(page.locator(".consent-banner")).toHaveCount(0);
  await page.locator("footer").getByRole("button", { name: "Cookie settings" }).click();
  await expect(page.locator(".consent-dialog")).toBeVisible();
  expect(await context.cookies()).toEqual([]);
});

test("a Global Privacy Control signal counts as a reject", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "globalPrivacyControl", { value: true }));
  await page.goto("/");
  await expect(page.locator(".consent-banner")).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("ocr-doc-editor-consent") ?? "{}").source)).toBe("gpc");
});
