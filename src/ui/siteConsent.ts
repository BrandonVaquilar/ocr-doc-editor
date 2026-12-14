import { loadScript, type ConsentConfig } from "./consent";

/**
 * Everything this app stores in a visitor's browser, and every optional
 * service. Adding analytics, tracking, ads, or a tracking embed means adding
 * it under `optional` (which asks everyone again), loading it only through
 * `loadScript`/`whenAllowed`, and updating the privacy notice it links to.
 */
export const siteConsent: ConsentConfig = {
  storageKey: "ocr-doc-editor-consent",
  policyUrl: "https://brandonvaquilar.com/privacy/#ocr",
  essential: [
    {
      name: "Your documents",
      purpose: "files you add, their text, and your edits stay in this browser until you delete them.",
    },
    {
      name: "Reading data",
      purpose: "OCR language data and the handwriting model, saved so they don't download again.",
    },
    {
      name: "Theme",
      purpose: "remembers light or dark mode, if you pick one.",
    },
    {
      name: "Cookie choice",
      purpose: "remembers what you chose here, for up to 12 months.",
    },
    {
      name: "Security",
      purpose: "Cloudflare, which delivers this site, may set a short-lived security cookie when traffic looks automated.",
    },
  ],
  optional: [
    {
      id: "analytics",
      label: "Analytics",
      description: "Counts visits and pages viewed, so I can see what's useful.",
      services: [
        {
          name: "Cloudflare Web Analytics",
          purpose:
            "counts visits, pages viewed, and rough location and device type. It sets no cookies and doesn't follow you to other sites.",
        },
      ],
    },
  ],
};

/** The manual Web Analytics snippet; Cloudflare's automatic injection must stay off. */
export const ANALYTICS_BEACON = "https://static.cloudflareinsights.com/beacon.min.js";
/** Set at build time from the git-ignored .env (see .env.example). */
// import.meta.env is undefined outside Vite (e.g. when playwright.config.ts imports this file).
const ANALYTICS_TOKEN = import.meta.env?.VITE_CF_ANALYTICS_TOKEN?.trim();

/** Optional services, each loaded only through the consent gate. */
export function loadOptionalServices(): void {
  // Builds without a token (local dev, CI) simply never load analytics.
  if (!ANALYTICS_TOKEN) return;
  loadScript("analytics", ANALYTICS_BEACON, {
    defer: "",
    "data-cf-beacon": JSON.stringify({ token: ANALYTICS_TOKEN, spa: true }),
  });
}
