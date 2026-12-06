/** Text-shape facts used to measure lines from word boxes. No DOM. */

/** Characters whose ink goes below the baseline in common fonts. */
const DESCENDS = /[gjpqyQJ,;()[\]{}$/@|_]/;

/** True if any letter of `text` reaches below the baseline, so its box bottom isn't the baseline. */
export const hasDescender = (text: string): boolean => DESCENDS.test(text);

/** Only x-height letters (no ascenders, capitals, digits or descenders): its box height is the x-height. */
export const isXHeightOnly = (text: string): boolean => /^[acemnorsuvwxz]+$/.test(text);
