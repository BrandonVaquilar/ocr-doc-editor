import { h } from "./dom";

export function progressBar(label: string, done: number, total: number): HTMLElement {
  return h(
    "div",
    { class: "progress", role: "status" },
    h("label", {}, `${label} ${done} / ${total}`, h("progress", { max: String(total), value: String(done) })),
  );
}
