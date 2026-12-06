# Bundled fonts

Only fonts under the SIL Open Font License 1.1 go here, each folder with its license file.
They are metric-compatible stand-ins for common office fonts, so text redrawn in them
takes the same width as the original.

| Folder | Families | Stands in for | License | Source |
| --- | --- | --- | --- | --- |
| `liberation/` | Liberation Serif, Sans, Mono 2.1.5 | Times New Roman, Arial, Courier New | OFL 1.1 (`LICENSE`) | github.com/liberationfonts/liberation-fonts |
| `carlito/` | Carlito | Calibri | OFL 1.1 (`OFL.txt`) | github.com/google/fonts (ofl/carlito) |
| `caladea/` | Caladea | Cambria | OFL 1.1 (`OFL.txt`) | github.com/google/fonts (ofl/caladea) |

Never add Times New Roman, Arial, Calibri, Cambria or other commercial fonts.
The catalogue the app reads is `src/fonts/catalog.ts`; keep it in sync with this folder.
