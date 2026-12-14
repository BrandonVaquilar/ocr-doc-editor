import { mountApp } from "./app/mount";
import "./ui/consent.css";
import { initConsent } from "./ui/consent";
import { loadOptionalServices, siteConsent } from "./ui/siteConsent";

// Before anything optional could load: nothing non-essential runs until accepted.
initConsent(siteConsent);
loadOptionalServices();

const root = document.querySelector<HTMLDivElement>("#app");
if (!root) throw new Error("#app element missing from index.html");
void mountApp(root);
