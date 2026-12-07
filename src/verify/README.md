# verify

Re-renders OCR text and its alternatives in the matched font and compares them with the original crop to produce each word's final score. Imports: `core`, `fonts`.

## Word pairs (`pairs.ts`)

**Why.** Handwriting gives two readings of a line (print OCR and the
handwriting model), and both are often real words: "Pay the phone bit" and
"Pay the phone bill". The word list can't tell them apart; how people write
can. A language model could, but it is a large download, and everything has
to stay on the device.

**What.** A table of how often each word follows another in everyday English,
counted from [Tatoeba](https://tatoeba.org)'s English sentences (CC BY 2.0 FR,
2 million short sentences), with the US Census name lists. Built by
`scripts/build-pairs.mjs` into `data/pairs/` (committed, with credit in
`SOURCES.md`), served from `public/dict/` (about 4 MB, 1 MB compressed), loaded
with the word list. If it can't be loaded, everything works as before.

**Scoring a reading.** Sum of log P(word | previous word), backing off to the
word's own frequency (×0.4) for pairs never seen, plus a little for each
letter read (so splitting "haircut" or stopping early doesn't win). Words the
table never saw score lower the longer they are (letter salad loses). "Helen's"
is looked up as "helen"; a name that isn't also a dictionary word is preferred
with a capital. On 40 made-up note lines with typical wrong readings
(`pairs.cases.ts`) it picks the true line 36 times; the test fails below 34.
The misses are real words read as other real words ("form" / "farm").

**Where it's used.**
- *Choosing a line's reading* (`ocr/handwriting.ts`, `preferHandwriting`): when
  one reading is clearly ahead (by `PAIRS_MARGIN`), it settles the choice; OCR's
  reading is kept when the model's is real words in an order nobody writes.
  Otherwise the word-list rule decides, as before. The chosen words stay
  underlined until the user confirms them.
- *Ranking "Did you mean"* (`suggest.ts`, `fit`): a small extra weight for
  words that usually follow the previous word or precede the next one, next to
  the document's own word pairs ("the fcrm" → "form", not "farm").

**Measured.** Printed fixtures (eval) and the synthetic handwriting cases (e2e)
are unchanged with the table on or off: on those, the readings it would choose
between already differ in word-likeness. It matters on real notes where both
readers return real words.

