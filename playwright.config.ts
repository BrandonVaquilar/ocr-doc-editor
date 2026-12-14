import { defineConfig, devices } from "@playwright/test";
import { consentVersion } from "./src/ui/consent";
import { siteConsent } from "./src/ui/siteConsent";

/**
 * Real-browser tests against the production build, so the strict CSP from
 * vite.config.ts is active. `pnpm e2e` builds, serves on 127.0.0.1 and runs.
 */
const PORT = 4173;

/** Tests start with optional cookies already rejected, so the banner stays out of the way; consent.spec.ts covers it. */
const consentRejected = {
  cookies: [],
  origins: [
    {
      origin: `http://127.0.0.1:${PORT}`,
      localStorage: [
        {
          name: siteConsent.storageKey,
          value: JSON.stringify({ version: consentVersion(siteConsent.optional), savedAt: Date.now(), granted: [], source: "reject" }),
        },
      ],
    },
  ],
};

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "off",
    storageState: consentRejected,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `pnpm build && pnpm exec vite preview --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
