/** Line icons drawn like the ones on brandonvaquilar.com (24-unit grid, 1.6 stroke). */
const SVG = "http://www.w3.org/2000/svg";

const paths = {
  "arrow-left": ["M20 12H4m6-6-6 6 6 6"],
  "arrow-up-right": ["M6 18 18 6M6 6h12v12"],
  github: [
    "M9 19c-4 1-4-2-6-2m12 5v-4c0-1 .1-2-.5-3 3-.3 6-1.5 6-6a5 5 0 0 0-1.4-3.5A5 5 0 0 0 19 2s-1.2-.4-4 1.5a13 13 0 0 0-6 0C6.2 1.6 5 2 5 2a5 5 0 0 0-.1 3.5A5 5 0 0 0 3.5 9c0 4.5 3 5.7 6 6-.6.6-.6 1.5-.5 3v4",
  ],
  sun: ["M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z", "M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"],
  moon: ["M20.5 14.1A8.5 8.5 0 0 1 9.9 3.5 8.5 8.5 0 1 0 20.5 14.1Z"],
  folder: ["M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"],
  pdf: ["M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z", "M14 3v5h5M9 13h6m-6 4h4"],
  image: ["M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z", "m3 16 5-5 4 4 3-3 6 6", "M15.5 8.5h.01"],
  upload: ["M12 15V4m-5 5 5-5 5 5", "M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"],
} as const;

export type IconName = keyof typeof paths;

export function icon(name: IconName, size = 18, className = ""): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  for (const [k, v] of Object.entries({
    width: String(size),
    height: String(size),
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1.6",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
    focusable: "false",
  })) svg.setAttribute(k, v);
  svg.setAttribute("class", `svg-icon ${className}`.trim());
  for (const d of paths[name]) {
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}
