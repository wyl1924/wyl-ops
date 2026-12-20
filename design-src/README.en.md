# WYL Ops interface prototypes

[简体中文](README.md) · [Screenshots of the running app](../screenshots/)

These macOS, Windows and Android layouts use sample data and include some planned features. The client build skips this directory.

## Preview locally

Run these commands from the repository root with Node.js 22.12 or later.

```sh
cd design-src
npm ci
npx playwright install chromium
npm run build
npm run verify
```

If you already have Chrome, set `CHROME_PATH` to the full path of its executable and skip the Chromium installation step.

Open `dist/index.html` to browse by platform and page ID. The file `dist/页面与需求对照.md` maps features to pages. To preview a single screen, run `npm run render -- "^B01$" "^Android$"` and open `dist/Android/B01.png`.

## Edit the layouts

- Each module defines its pages in a `.cjs` file. Shared components live in [ui.cjs](ui.cjs) and layout rules in [style.css](style.css).
- Use the `refs` field to connect a page to feature IDs from [features.json](features.json).
- Remote desktop views start with a placeholder. To preview your own images locally, add `assets/rdp-guest.png` and `assets/rdp-files.png`. Git ignores these assets and the build output.
