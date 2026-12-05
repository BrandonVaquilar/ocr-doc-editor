/** Bootstraps the UI. Stages (upload → review → edit → export) are added per roadmap phase. */
export function mountApp(root: HTMLElement): void {
  root.innerHTML = `
    <main>
      <h1>OCR Doc Editor</h1>
      <p>Upload a scanned document to make it editable. Everything stays in your browser.</p>
      <p><em>Upload arrives in Phase 1. See docs/ROADMAP.md.</em></p>
    </main>
  `;
}
