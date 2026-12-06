import { mountApp } from "./app/mount";

const root = document.querySelector<HTMLDivElement>("#app");
if (!root) throw new Error("#app element missing from index.html");
void mountApp(root);
