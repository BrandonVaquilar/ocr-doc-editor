# Word pairs and names: sources

Built by `node scripts/build-pairs.mjs` on 2026-12-06.

- **words.txt, pairs.txt**: counted from the English sentences of
  [Tatoeba](https://tatoeba.org) (2,042,529 sentences; export SHA-256 `06f0fe7ea94fb93fda0d5d75822890cfd0e7160ae5f535c6b8fea7e2c04db1fd`).
  Tatoeba's sentences are licensed [CC BY 2.0 FR](https://creativecommons.org/licenses/by/2.0/fr/);
  these counts are derived from them. Credit: Tatoeba contributors, https://tatoeba.org.
  Words seen fewer than 2 times and pairs seen fewer than 5 times are left out.
- **names.txt**: US Census Bureau first names (1990) and the 5,000 most common
  surnames (2010). Public domain (works of the US federal government).
