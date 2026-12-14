/**
 * Cookie and storage consent.
 *
 * The rule for this site:
 * - Essential storage (what the site needs to work, or what a visitor asked
 *   for, like a theme choice) is listed openly and can't be turned off.
 * - Everything else (analytics, tracking, ads, embeds that track) is
 *   "optional": it must be listed in a category below and may only run
 *   through `whenAllowed` / `loadScript`, which wait for the visitor to
 *   accept that category. Rejecting is as easy as accepting.
 * - Consent covers only the services listed when it was given: changing the
 *   optional list changes the consent version, and everyone is asked again.
 * - A browser's Global Privacy Control signal counts as "reject".
 * - Choices expire after 12 months, and can be changed any time from the
 *   "Cookie settings" link in the footer.
 *
 * Framework-free; the same file is used by the portfolio site.
 */

export type ConsentService = { name: string; purpose: string };
export type OptionalCategory = {
  id: string;
  label: string;
  description: string;
  /** What actually runs in this category. Empty means nothing is in use. */
  services: ConsentService[];
};
export type EssentialItem = { name: string; purpose: string };
export type ConsentConfig = {
  /** localStorage key for the visitor's choice. */
  storageKey: string;
  /** The privacy and cookie notice. */
  policyUrl: string;
  essential: EssentialItem[];
  optional: OptionalCategory[];
};
export type ConsentSource = "accept" | "reject" | "custom" | "gpc";
export type StoredConsent = {
  version: string;
  savedAt: number;
  granted: string[];
  source: ConsentSource;
};

export const CONSENT_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;

/** Changes whenever the optional categories or their services change. */
export function consentVersion(optional: OptionalCategory[]): string {
  const text = JSON.stringify(
    optional.map((category) => [
      category.id,
      category.services.map((service) => service.name),
    ]),
  );
  let hash = 5381;
  for (let i = 0; i < text.length; i++)
    hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0;
  return hash.toString(36);
}

/** A stored choice, if it's still valid for this version and not expired. */
export function parseStoredConsent(
  raw: string | null,
  version: string,
  now: number,
): StoredConsent | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<StoredConsent>;
    if (
      value.version !== version ||
      typeof value.savedAt !== "number" ||
      !Array.isArray(value.granted) ||
      now - value.savedAt > CONSENT_MAX_AGE_MS ||
      value.savedAt > now + 60_000
    )
      return null;
    return {
      version,
      savedAt: value.savedAt,
      granted: value.granted.filter((id): id is string => typeof id === "string"),
      source: value.source ?? "custom",
    };
  } catch {
    return null;
  }
}

let config: ConsentConfig | null = null;
let state: StoredConsent | null = null;
const waiting = new Map<string, Array<() => void>>();
const started = new Set<string>();
let banner: HTMLElement | null = null;

export function hasConsent(category: string): boolean {
  return Boolean(state?.granted.includes(category));
}

/** Run `task` once the visitor allows `category`: now, or after they accept. */
export function whenAllowed(category: string, task: () => void): void {
  if (!config?.optional.some((item) => item.id === category))
    throw new Error(
      `"${category}" isn't a listed consent category; add it and its services to the consent config first.`,
    );
  if (hasConsent(category)) {
    started.add(category);
    task();
    return;
  }
  const queue = waiting.get(category) ?? [];
  queue.push(task);
  waiting.set(category, queue);
}

/** Add a third-party script only after `category` is allowed. */
export function loadScript(
  category: string,
  src: string,
  attributes: Record<string, string> = {},
): void {
  whenAllowed(category, () => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    for (const [name, value] of Object.entries(attributes))
      script.setAttribute(name, value);
    document.head.append(script);
  });
}

function save(granted: string[], source: ConsentSource): void {
  if (!config) return;
  const allowed = granted.filter((id) =>
    config!.optional.some((category) => category.id === id),
  );
  const revoked = (state?.granted ?? []).filter(
    (id) => !allowed.includes(id) && started.has(id),
  );
  state = {
    version: consentVersion(config.optional),
    savedAt: Date.now(),
    granted: allowed,
    source,
  };
  try {
    localStorage.setItem(config.storageKey, JSON.stringify(state));
  } catch {
    // Storage blocked: the choice holds for this page view only.
  }
  // Something already running can't be unloaded; reload so it's gone.
  if (revoked.length) {
    window.location.reload();
    return;
  }
  for (const id of allowed) {
    const queue = waiting.get(id);
    waiting.delete(id);
    if (queue?.length) started.add(id);
    queue?.forEach((task) => task());
  }
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, string> = {},
  ...children: Array<Node | string>
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name === "text") node.textContent = value;
    else node.setAttribute(name, value);
  }
  node.append(...children);
  return node;
}

function noneInUse(): boolean {
  return !config?.optional.some((category) => category.services.length);
}

function closeBanner(): void {
  banner?.remove();
  banner = null;
}

function showBanner(): void {
  if (!config || banner) return;
  const reject = element("button", {
    type: "button",
    class: "consent-button",
    text: "Reject non-essential",
  });
  const accept = element("button", {
    type: "button",
    class: "consent-button",
    text: "Accept all",
  });
  const customize = element("button", {
    type: "button",
    class: "consent-link",
    text: "Customize",
  });
  reject.addEventListener("click", () => {
    save([], "reject");
    closeBanner();
  });
  accept.addEventListener("click", () => {
    save(config!.optional.map((category) => category.id), "accept");
    closeBanner();
  });
  customize.addEventListener("click", () => openConsentSettings());
  banner = element(
    "section",
    { class: "consent-banner", "aria-label": "Cookie choices" },
    element("h2", { class: "consent-title", text: "Cookies and storage" }),
    element(
      "p",
      {},
      "Essential storage keeps this site working and is always on. Optional cookies, like analytics, stay off unless you accept them",
      noneInUse() ? ", and none are in use right now. " : ". ",
      element("a", { href: config.policyUrl, text: "Privacy & cookies" }),
    ),
    element("div", { class: "consent-actions" }, reject, accept, customize),
  );
  document.body.append(banner);
}

/** Open the settings dialog (the footer's "Cookie settings" link). */
export function openConsentSettings(): void {
  if (!config) return;
  const current = state?.granted ?? [];
  const dialog = element("dialog", {
    class: "consent-dialog",
    "aria-labelledby": "consent-dialog-title",
  });
  const toggles = new Map<string, HTMLInputElement>();

  const essential = element(
    "fieldset",
    { class: "consent-category" },
    element(
      "legend",
      {},
      element("span", { text: "Essential" }),
      element("span", { class: "consent-locked", text: "Always on" }),
    ),
    element(
      "label",
      { class: "consent-switch" },
      element("input", {
        type: "checkbox",
        checked: "",
        disabled: "",
        "aria-describedby": "consent-essential-note",
      }),
      element("span", { text: "Essential storage" }),
    ),
    element("p", {
      id: "consent-essential-note",
      text: "Needed for the site to work or to remember something you chose. It can't be turned off, and none of it tracks you.",
    }),
    element(
      "ul",
      {},
      ...config.essential.map((item) =>
        element("li", {}, element("b", { text: `${item.name}: ` }), item.purpose),
      ),
    ),
  );

  const optional = config.optional.map((category) => {
    const input = element("input", { type: "checkbox", name: category.id });
    input.checked = current.includes(category.id);
    toggles.set(category.id, input);
    return element(
      "fieldset",
      { class: "consent-category" },
      element("legend", {}, element("span", { text: category.label })),
      element(
        "label",
        { class: "consent-switch" },
        input,
        element("span", { text: `Allow ${category.label.toLowerCase()}` }),
      ),
      element("p", { text: category.description }),
      category.services.length
        ? element(
            "ul",
            {},
            ...category.services.map((service) =>
              element(
                "li",
                {},
                element("b", { text: `${service.name}: ` }),
                service.purpose,
              ),
            ),
          )
        : element("p", { class: "consent-none", text: "Nothing in this category is in use right now." }),
    );
  });

  const finish = (granted: string[], source: ConsentSource) => {
    save(granted, source);
    dialog.close();
    closeBanner();
  };
  const reject = element("button", { type: "button", class: "consent-button", text: "Reject non-essential" });
  const accept = element("button", { type: "button", class: "consent-button", text: "Accept all" });
  const saveChoices = element("button", { type: "button", class: "consent-button consent-button--save", text: "Save choices" });
  const close = element("button", { type: "button", class: "consent-close", "aria-label": "Close", text: "×" });
  reject.addEventListener("click", () => finish([], "reject"));
  accept.addEventListener("click", () =>
    finish(config!.optional.map((category) => category.id), "accept"),
  );
  saveChoices.addEventListener("click", () =>
    finish(
      [...toggles].filter(([, input]) => input.checked).map(([id]) => id),
      "custom",
    ),
  );
  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => dialog.remove());

  dialog.append(
    close,
    element("h2", { id: "consent-dialog-title", class: "consent-title", text: "Cookie settings" }),
    element(
      "p",
      {},
      "Choose which optional cookies to allow. You can change this any time from “Cookie settings” at the bottom of every page. ",
      element("a", { href: config.policyUrl, text: "Privacy & cookies" }),
    ),
    essential,
    ...optional,
    element("div", { class: "consent-actions" }, reject, accept, saveChoices),
  );
  document.body.append(dialog);
  dialog.showModal();
}

/** Start consent: restore a saved choice, honour Global Privacy Control, or ask. */
export function initConsent(next: ConsentConfig): void {
  config = next;
  const version = consentVersion(next.optional);
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(next.storageKey);
  } catch {
    // Storage blocked: ask on every page view.
  }
  state = parseStoredConsent(raw, version, Date.now());
  if (state) return;
  const gpc = (navigator as Navigator & { globalPrivacyControl?: boolean })
    .globalPrivacyControl;
  if (gpc === true) {
    save([], "gpc");
    return;
  }
  showBanner();
}
