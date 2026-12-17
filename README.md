# Monthly Budget Planner

A calm, offline-first household budget planner with optional cloud sign-in (sync across devices, shared partner budgets, long-term trends and change history via Supabase), paycheck envelopes, per-line envelope rollover, 3-month average auto-fill, visual Bills & Paychecks calendar, daily-spending calendar & search, foreign-currency conversion, refunds & split transactions, live merchant autocomplete & custom auto-category rules, spending pace markers, bank CSV/OFX/QFX/QIF statement import, receipt storage & pruning, cash-flow forecasting, interactive Sankey & Net Worth SVG charts, Emergency Fund Runway, Avalanche/Snowball debt simulator, multi-step Undo/Redo & keyboard shortcuts, optional local PIN lock, passphrase-encrypted backups, 5 languages (English, Spanish, Russian, French, Portuguese), and 12 currencies (USD, EUR, RUB, GBP, MXN, BRL, CAD, CHF, PLN, UAH, COP, ARS). Built with zero-build standard ES modules and ready for GitHub Pages.

Without signing in, all data stays on your device: no servers, no tracking. Signing in (Settings → Account & sync) is optional and stores your budget in a private Supabase database that only you and the people you invite can read. Receipt photos and device settings never leave the device. Setup details: [supabase/README.md](supabase/README.md).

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

Run the zero-dependency unit, i18n, OFX/CSV, and crypto test suite with Node.js:

```bash
node --test tests/*.test.mjs
```

## Install on a phone

No app store needed. The Welcome screen has a **Get the app** button (also in **Settings → Backup & data**) that shows the steps for the device in use, or installs in one tap where the browser allows it.

- **iPhone:** open the GitHub Pages URL in Safari, then tap **Share → Add to Home Screen**. The installed app starts with empty storage on iPhone, so sign in there (or open a backup file).
- **Android:** open the URL in Chrome, then tap **Install** when offered, or **⋮ → Install app** (or **Add to Home screen**).
- **Computer:** Chrome or Edge show an install icon in the address bar. Safari on a Mac: **File → Add to Dock**.

To move data between devices, use **Settings → Backup & data → Save backup file** (includes all receipts), then **Open backup file** on the other device.
