/* Headless Chromium E2E & CSP smoke test for Monthly Budget Planner.
   Serves the repo root locally and verifies zero JS/console/CSP errors across all 5 hubs, sub-tabs, and key modals.
   Usage: node tests/e2e.mjs (requires `playwright` or `playwright-core` + Chrome/Chromium). */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const cleanUrl = (req.url || '/').split('?')[0];
      let rel = cleanUrl === '/' ? 'index.html' : cleanUrl.replace(/^\/+/, '');
      const full = path.resolve(ROOT, rel);
      if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(full).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(full).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}/index.html` });
    });
  });
}

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
function loadChromium() {
  for (const mod of ['playwright', 'playwright-core']) {
    try { return require(mod).chromium; } catch {}
  }
  throw new Error('Could not resolve playwright or playwright-core (set NODE_PATH if installed outside repo).');
}

function findChromeBinary() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  for (const p of ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

const { server, url } = await startServer();
const chromium = await loadChromium();
const launchOpts = { headless: true };
if (process.env.USE_SYSTEM_CHROME === '1') {
  const bin = findChromeBinary();
  if (bin) launchOpts.executablePath = bin;
}

const browser = await chromium.launch(launchOpts);
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();

const pageErrors = [];
const consoleErrors = [];
const cspViolations = [];

await page.addInitScript(() => {
  window.__cspViolations = [];
  document.addEventListener('securitypolicyviolation', (e) => {
    window.__cspViolations.push({
      directive: e.violatedDirective,
      blockedURI: e.blockedURI,
    });
  });
});

page.on('pageerror', (err) => pageErrors.push(err.message || String(err)));
page.on('console', (msg) => {
  if (msg.type() === 'error') {
    const txt = msg.text();
    // Ignore expected offline external font / network failures in airgapped sandboxes
    if (/fonts\.googleapis|fonts\.gstatic|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|Failed to load resource/i.test(txt)) return;
    consoleErrors.push(txt);
  }
});

// Block external Google Fonts & Supabase network calls so E2E is fast & deterministic offline
await page.route('**/*', (route) => {
  const reqUrl = route.request().url();
  if (reqUrl.startsWith('http://127.0.0.1:') || reqUrl.startsWith('data:') || reqUrl.startsWith('blob:')) {
    route.continue();
  } else {
    route.abort();
  }
});

try {
  const waitVisible = (loc, timeout = 3000) => loc.waitFor({ state: 'visible', timeout }).then(() => true).catch(() => false);

  // 1. Cold load -> Welcome screen -> Use without an account -> dismiss onboarding & load sample budget
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#main', { timeout: 10000 });

  const localBtn = page.locator('[data-wel="local"]');
  if (await waitVisible(localBtn, 3000)) {
    await localBtn.click();
  }
  const skipBtn = page.locator('#obskip');
  if (await waitVisible(skipBtn, 3000)) {
    await skipBtn.click();
    await page.waitForSelector('#ob[hidden]', { state: 'attached', timeout: 3000 });
  }
  // Load sample budget if empty home card has a Load example button
  const loadEx = page.locator('[data-act="seed"]');
  if (await waitVisible(loadEx, 1500)) {
    await loadEx.click();
    await page.waitForTimeout(100);
  }

  await page.waitForSelector('#tabs [data-tab="home"]', { timeout: 5000 });

  // 2. Navigate all 5 main hubs
  for (const hub of ['home', 'daily', 'plan', 'forecast', 'insights']) {
    await page.click(`#tabs [data-tab="${hub}"]`);
    await page.waitForTimeout(100);
  }

  // 3. Test Daily Quick-Add + Search + Bulk toolbar
  await page.click('#tabs [data-tab="daily"]');
  await page.fill('#qa input[name="amt"]', '19.75');
  await page.fill('#qa input[name="note"]', 'E2E Smoke Cafe');
  await page.click('#qa button.primary');
  await page.fill('[data-dsearch="1"]', 'E2E Smoke Cafe');
  await page.waitForSelector('.dbulk-bar', { timeout: 3000 });
  await page.click('[data-dbulk-all="1"]');
  await page.waitForSelector('[data-act="dbulk-move"]', { timeout: 3000 });

  // 4. Test Plan sub-tabs
  await page.click('#tabs [data-tab="plan"]');
  for (const sub of ['expenses', 'income', 'paychecks']) {
    await page.click(`.subnav [data-sub="${sub}"]`);
    await page.waitForTimeout(60);
  }

  // 5. Test Forecast sub-tabs + What-If simulator + Goals board
  await page.click('#tabs [data-tab="forecast"]');
  await page.click('.subnav [data-sub="cashflow"]');
  const wfToggle = page.locator('[data-act="wf-toggle"]');
  if (await wfToggle.isVisible({ timeout: 1500 }).catch(() => false)) {
    await wfToggle.click();
    await page.click('[data-act="wf-preset"][data-id="inc-500"]');
    const wfText = await page.locator('#wfOut').textContent();
    assert.ok(wfText && wfText.length > 5, 'What-If output rendered');
  }
  for (const sub of ['calendar', 'goals', 'debts', 'accounts']) {
    await page.click(`.subnav [data-sub="${sub}"]`);
    await page.waitForTimeout(80);
  }

  // 6. Test Insights + Printable Annual/Tax Summary modal
  await page.click('#tabs [data-tab="insights"]');
  await page.waitForTimeout(150);
  const sankeyNodes = await page.locator('#sankeySvg .sk-node[tabindex="0"]').count();
  if ((await page.locator('#sankeySvg .sk-node').count()) > 0) {
    assert.ok(sankeyNodes > 0, 'Sankey nodes are keyboard-focusable');
  }
  await page.click('#main [data-act="summary"]');
  await page.waitForSelector('[data-smode="annual"]', { timeout: 3000 });
  await page.click('[data-smode="annual"]');
  const annualText = await page.locator('.psprev').textContent();
  assert.ok(annualText && /Annual|Resumen|Годовой|Bilan|Resumo/i.test(annualText), 'Annual summary rendered');
  await page.click('#modal [data-close]');

  // 7. Test Settings modal tabs
  await page.click('#setBtn');
  await page.waitForSelector('.settabs', { timeout: 3000 });
  for (const st of ['look', 'daily', 'budget', 'data', 'cloud']) {
    const tab = page.locator(`.settabs [data-st="${st}"]`);
    if (await tab.isVisible()) {
      await tab.click();
      await page.waitForTimeout(60);
    }
  }
  await page.click('#modal [data-close]');

  // 8. Reload & verify persistence
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#main', { timeout: 5000 });
  const persisted = await page.evaluate(() => localStorage.getItem('monthly-budget-planner-v1') || '');
  assert.ok(persisted.includes('E2E Smoke Cafe'), 'Daily entry persisted across reload');

  // 9. Assert zero runtime errors and zero CSP violations
  const violations = await page.evaluate(() => window.__cspViolations || []);
  cspViolations.push(...violations);
  assert.deepEqual(pageErrors, [], `Uncaught page errors: ${pageErrors.join('; ')}`);
  assert.deepEqual(consoleErrors, [], `Console errors: ${consoleErrors.join('; ')}`);
  assert.deepEqual(cspViolations, [], `CSP violations: ${JSON.stringify(cspViolations)}`);

  console.log('E2E & CSP smoke test passed cleanly!');
} finally {
  await browser.close();
  server.close();
}
