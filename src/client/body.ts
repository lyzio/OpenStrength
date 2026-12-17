import * as shapes from "./body-shapes.ts";
import { tr } from "./i18n.ts";

/** muscle key -> CSS class that colours it; muscles not listed stay empty. */
export type Fills = Record<string, string>;

function side(label: string, fill: string, outline: string, head: string, parts: [string, string][], fills: Fills) {
  const half =
    `<path class="skin" d="${fill}"/><path class="outline" d="${outline}"/>` +
    parts.map(([muscle, d]) => `<path class="${fills[muscle] ?? "skin"} part" d="${d}"/>`).join("");
  return `<figure><svg viewBox="0 0 200 436" role="img" aria-label="${label === "Framsida" ? tr("Kroppen framifrån") : tr("Kroppen bakifrån")}">
    <g>${half}</g><g transform="translate(200 0) scale(-1 1)">${half}</g><path class="skin head" d="${head}"/></svg>
    <figcaption>${tr(label)}</figcaption></figure>`;
}

export const bodyDrawing = (fills: Fills) =>
  `<div class="body">${side("Framsida", shapes.FRONT_FILL, shapes.FRONT_OUTLINE, shapes.FRONT_HEAD, shapes.FRONT, fills)}
  ${side("Baksida", shapes.BACK_FILL, shapes.BACK_OUTLINE, shapes.BACK_HEAD, shapes.BACK, fills)}</div>`;

export const legend = (items: [string, string][]) =>
  `<div class="legend">${items.map(([cls, text]) => `<span><i class="${cls}"></i>${text}</span>`).join("")}</div>`;
