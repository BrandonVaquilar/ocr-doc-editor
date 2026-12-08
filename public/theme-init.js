// Apply the saved or system theme before the page paints. No cookies or network.
(() => {
  let saved = null;
  try {
    saved = localStorage.getItem("ocr-doc-editor-theme");
  } catch {}
  const theme =
    saved === "dark" || saved === "light"
      ? saved
      : matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
  document.documentElement.dataset.theme = theme;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", theme === "dark" ? "#16170f" : "#f8f0e4");
})();
