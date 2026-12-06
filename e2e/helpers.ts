import { mkdirSync, mkdtempSync, writeFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Page } from "@playwright/test";

/** Builds a throwaway nested folder on disk: { "Clients/Acme/a.png": "fixture:lease-serif-clean.png" | "text" }. */
export function makeFolder(rootName: string, files: Record<string, string>): string {
  const base = mkdtempSync(join(tmpdir(), "ocr-e2e-"));
  const root = join(base, rootName);
  for (const [rel, content] of Object.entries(files)) {
    const target = join(root, rel);
    mkdirSync(dirname(target), { recursive: true });
    if (content.startsWith("fixture:")) copyFileSync(join("tests/fixtures", content.slice(8)), target);
    else writeFileSync(target, content);
  }
  return root;
}

/** Records CSP violations and console errors so each test can assert there were none. */
export async function watchProblems(page: Page): Promise<string[]> {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(`console: ${m.text()}`);
  });
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      console.error(`CSP violation: ${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  return problems;
}
