# Project visuals

- `overview.svg` is the editable banner displayed at the top of the repository README.
- `social-preview.svg` is the editable source for the repository's share image.
- `social-preview.png` is a 1280 by 640 PNG export for GitHub's Social preview setting.
- `card.webp` is the project card on the GitHub profile page and matches the portfolio's project cover: a real screenshot of the fix box in a browser frame, on the portfolio's dark green. It is rendered from `card.html` (1600 by 800) with the same Chromium command as below, using the app's own fonts and `docs/images/2-check.jpg`.

The SVG files use local text and vector shapes, with no scripts, external fonts, or tracking services. They follow the portfolio's blue, paper, and ink colors; the red wave is the app's underline for words to check. The screenshots in `docs/images/` are the real app, made by `SHOTS=1 pnpm e2e e2e/readme-shots.spec.ts` from the made-up test documents.

After editing the share image, export it with Chromium (Playwright, already a dev dependency):

```bash
node -e 'const{chromium}=require("@playwright/test");(async()=>{const b=await chromium.launch(),p=await b.newPage({viewport:{width:1280,height:640}});await p.goto("file://"+process.cwd()+"/docs/branding/social-preview.svg");await p.screenshot({path:"docs/branding/social-preview.png"});await b.close()})()'
```
