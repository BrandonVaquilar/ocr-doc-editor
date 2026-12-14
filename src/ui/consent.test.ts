import { describe, expect, it } from "vitest";
import { CONSENT_MAX_AGE_MS, consentVersion, hasConsent, initConsent, parseStoredConsent, whenAllowed } from "./consent";
import { CSP } from "../../vite.config";
import { siteConsent } from "./siteConsent";

const version = consentVersion(siteConsent.optional);
const stored = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({ version, savedAt: Date.now(), granted: ["analytics"], source: "accept", ...overrides });

describe("consent", () => {
  it("honours a saved choice only for the same services and for 12 months", () => {
    const now = Date.now();
    expect(parseStoredConsent(stored(), version, now)?.granted).toEqual(["analytics"]);
    expect(parseStoredConsent(stored({ savedAt: now - CONSENT_MAX_AGE_MS - 1 }), version, now)).toBeNull();
    expect(parseStoredConsent(stored({ version: "old" }), version, now)).toBeNull();
    expect(parseStoredConsent("{", version, now)).toBeNull();
  });

  it("asks again when an optional service is added", () => {
    const changed = siteConsent.optional.map((category) => ({ ...category, services: [{ name: "Example", purpose: "counts visits" }] }));
    expect(consentVersion(changed)).not.toBe(version);
  });

  it("lists Cloudflare Web Analytics as the only optional service, and the CSP refuses its auto-injected copy", () => {
    expect(siteConsent.optional.map((c) => [c.id, c.services.map((s) => s.name)])).toEqual([["analytics", ["Cloudflare Web Analytics"]]]);
    expect(CSP).toContain("script-src 'self' 'wasm-unsafe-eval' https://static.cloudflareinsights.com/beacon.min.js;");
    expect(CSP).toContain("connect-src 'self' https://cloudflareinsights.com;");
  });

  it("keeps optional tasks waiting until accepted, and never runs them after a reject", () => {
    const store = new Map<string, string>();
    Object.assign(globalThis, { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) } });
    let ran = 0;
    store.set(siteConsent.storageKey, stored({ granted: [], source: "reject" }));
    initConsent(siteConsent);
    whenAllowed("analytics", () => ran++);
    expect(hasConsent("analytics")).toBe(false);
    expect(ran).toBe(0);
    store.set(siteConsent.storageKey, stored());
    initConsent(siteConsent);
    whenAllowed("analytics", () => ran++);
    expect(ran).toBe(1);
    expect(() => whenAllowed("ads", () => ran++)).toThrow(/isn't a listed consent category/);
  });
});
