# Monthly Budget Planner

A calm, offline-first household budget planner with paycheck envelopes, daily-spending calendar & search, refunds & split transactions, live merchant autocomplete, spending pace markers, bank CSV statement import, receipt storage, cash-flow forecasting & interactive Sankey flow diagram, Avalanche/Snowball debt simulator, passphrase-encrypted backups, 5 languages (English, Spanish, Russian, French, Portuguese), and 12 currencies (USD, EUR, RUB, GBP, MXN, BRL, CAD, CHF, PLN, UAH, COP, ARS). Built with zero-build standard ES modules and ready for GitHub Pages.

All data stays locally on your device (with a clean `StorageAdapter` boundary in `js/storage.js` ready for future sync).

## Deploy free on GitHub Pages

1. Push the repository files (`index.html`, `manifest.webmanifest`, `sw.js`, `css/`, `js/`, and `icons/`) to your repository's `main` branch.
2. In your GitHub repository, open **Settings → Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**, select **main** and **/ (root)**, and save.
4. Your app will be live at `https://richardalonso.github.io/BudgetApp/`.

## Run locally & run tests

Because the app uses native ES modules and a Service Worker, serve it over HTTP (not `file://`):

```bash
python3 -m http.server 8080
```

Run the zero-dependency financial math & CSV unit tests with Node.js:

```bash
node --test tests/math.test.mjs
```

## Install on a phone

- **iPhone:** open the GitHub Pages URL in Safari, then tap **Share → Add to Home Screen**.
- **Android:** open the URL in Chrome, then tap **⋮ → Install app** (or **Add to Home screen**).

To move data between devices, use **Settings → Backup & data → Save backup file** (includes all receipts), then **Open backup file** on the other device.
