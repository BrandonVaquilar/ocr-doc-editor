import { h } from "./dom";
import { icon } from "./icons";
import { openConsentSettings } from "./consent";

/** Header and footer that tie the app back to the portfolio it belongs to. */
export const PORTFOLIO_URL = "https://brandonvaquilar.com";
export const PROJECT_URL = `${PORTFOLIO_URL}/work/ocr-doc-editor/`;
export const SOURCE_URL = "https://github.com/BrandonVaquilar/ocr-doc-editor";
export const PRIVACY_URL = `${PORTFOLIO_URL}/privacy/#ocr`;

type Theme = "light" | "dark";
const THEME_KEY = "ocr-doc-editor-theme";

function currentTheme(): Theme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#16170f" : "#f8f0e4");
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* The toggle still works when storage is blocked. */
  }
}

function themeToggle(): HTMLButtonElement {
  const button = h("button", { type: "button", class: "theme-toggle icon-button" });
  const sync = () => {
    const dark = currentTheme() === "dark";
    const label = dark ? "Switch to light mode" : "Switch to dark mode";
    button.setAttribute("aria-label", label);
    button.title = label;
    button.setAttribute("aria-pressed", String(dark));
    button.replaceChildren(icon(dark ? "sun" : "moon", 19));
  };
  button.addEventListener("click", () => {
    applyTheme(currentTheme() === "dark" ? "light" : "dark");
    sync();
  });
  sync();
  return button;
}

function brandMark(): HTMLImageElement {
  return h("img", { class: "brand-mark", src: "./brand-icon.png", width: "128", height: "128", alt: "", "aria-hidden": "true", draggable: "false" });
}

export function siteHeader(): HTMLElement {
  const wordmark = h("a", { class: "wordmark", href: PORTFOLIO_URL, "aria-label": "Brandon, portfolio home" }, brandMark(), "brandon", h("span", {}, "."));
  const back = h("a", { class: "back-link", href: PROJECT_URL }, icon("arrow-left", 16), h("span", {}, "Back to portfolio"));
  const source = h("a", { class: "icon-button", href: SOURCE_URL, target: "_blank", rel: "noopener noreferrer", "aria-label": "Source on GitHub (opens in a new tab)", title: "Source on GitHub" }, icon("github", 19));
  return h(
    "header",
    { class: "site-header" },
    h("div", { class: "site-header-inner" }, wordmark, h("nav", { class: "site-nav", "aria-label": "Site" }, back, source, themeToggle())),
  );
}

export function siteFooter(): HTMLElement {
  const cookieSettings = h("button", { type: "button", class: "consent-settings-link" }, "Cookie settings");
  cookieSettings.addEventListener("click", () => openConsentSettings());
  return h(
    "footer",
    { class: "site-footer" },
    h("p", {}, "A project by ", h("a", { href: PORTFOLIO_URL }, "Brandon Vaquilar"), "."),
    h(
      "div",
      { class: "footer-links" },
      h("a", { href: PROJECT_URL }, "About this project ", icon("arrow-up-right", 14)),
      h("a", { href: PORTFOLIO_URL }, "Portfolio ", icon("arrow-up-right", 14)),
      h("a", { href: SOURCE_URL, target: "_blank", rel: "noopener noreferrer" }, "GitHub ", icon("arrow-up-right", 14)),
      h("a", { href: PRIVACY_URL }, "Privacy"),
      cookieSettings,
    ),
  );
}
