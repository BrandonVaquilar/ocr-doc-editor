# editor

Draws edits over the original page. `patch.ts` (no DOM) plans each line with an edit: paper over the old ink, the rest of the line moved as original pixels, the new text in the line's matched font on its baseline and tilt; logos, seals and signatures are kept out. `painter.ts` paints the plan on the viewer's canvas with the sampled paper and ink colours. Imports: `core`, `fonts`, `layout`.
