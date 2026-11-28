// Headless-browser check: opens every screen, every sheet and the wall view of the app and fails
// on any JavaScript error. Run by smoke_test.sh inside the puppeteer image:
//   node browser_check.js http://app:8080
// What counts as an error: console.error, uncaught page errors, failed requests, HTTP >= 400.
// Nothing is ignored (the page declares its icons, so no favicon noise has been seen). Pop-ups are
// <dialog id="sheet">; they are found by [data-sheet] (contract rows: [data-cid]) and closed with Escape.
const puppeteer = require('puppeteer');

const BASE = process.argv[2] || 'http://127.0.0.1:8080';
const SCREENS = ['thuis', 'batterij', 'historie', 'geld', 'meer', 'contracten'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
let sheets = 0, screens = 0;

(async () => {
  const browser = await puppeteer.launch({ args: ['--no-sandbox', '--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 420, height: 900 });
  let where = 'load';
  page.on('console', (m) => m.type() === 'error' && errors.push(`[${where}] console: ${m.text()}`));
  page.on('pageerror', (e) => errors.push(`[${where}] pageerror: ${e.message || e}`));
  page.on('requestfailed', (r) => errors.push(`[${where}] request failed: ${r.url()} ${r.failure()?.errorText}`));
  page.on('response', (r) => r.status() >= 400 && errors.push(`[${where}] HTTP ${r.status()} ${r.url()}`));

  const closeSheet = async () => {
    await page.keyboard.press('Escape');
    await sleep(80);
    if (await page.evaluate(() => document.getElementById('sheet')?.open)) errors.push(`[${where}] sheet did not close on Escape`);
  };
  // Click every visible element matching sel, one at a time (the list is re-queried because opening a sheet may re-render).
  const openAll = async (sel) => {
    const n = await page.evaluate((s) => [...document.querySelectorAll(s)].filter((e) => e.getClientRects().length).length, sel);
    for (let i = 0; i < n; i++) {
      const label = await page.evaluate((s, i) => {
        const el = [...document.querySelectorAll(s)].filter((e) => e.getClientRects().length)[i];
        return el ? el.dataset.sheet || el.dataset.cid : null;
      }, sel, i);
      if (label === null) continue;
      where = `${where.split(' > ')[0]} > ${label}`; // set before the click, so an error is named after its sheet
      await page.evaluate((s, i) => {
        const el = [...document.querySelectorAll(s)].filter((e) => e.getClientRects().length)[i];
        el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); // SVG elements have no .click()
      }, sel, i);
      await sleep(200);
      if (!(await page.evaluate(() => document.getElementById('sheet')?.open))) errors.push(`[${where}] sheet did not open`);
      sheets++;
      await closeSheet();
    }
  };

  await page.goto(`${BASE}/#thuis`, { waitUntil: 'networkidle2', timeout: 60000 });
  await sleep(2500); // first live/today/money events
  for (const s of SCREENS) {
    where = s;
    await page.evaluate((h) => { location.hash = h; }, s);
    await sleep(1200);
    screens++;
    if (s === 'historie') {
      const units = await page.evaluate(() => [...document.querySelectorAll('[data-hunit]')].map((b) => b.dataset.hunit));
      if (!units.length) errors.push('[historie] no [data-hunit] buttons found');
      for (const u of units) {
        where = `historie ${u}`;
        await page.evaluate((u) => document.querySelector(`[data-hunit="${u}"]`).click(), u);
        await sleep(1200);
        await openAll('[data-sheet]');
      }
      continue;
    }
    await openAll(s === 'contracten' ? '[data-cid], [data-sheet]' : '[data-sheet]');
  }
  where = 'kiosk';
  await page.goto(`${BASE}/?kiosk#thuis`, { waitUntil: 'networkidle2', timeout: 60000 });
  await sleep(3000);
  screens++;
  await openAll('[data-sheet]');
  await browser.close();

  console.log(`browser check: ${screens} screens (incl. 4 history units and the wall view), ${sheets} sheets, ${errors.length} errors`);
  if (errors.length) { [...new Set(errors)].forEach((e) => console.log('  ' + e)); process.exit(1); }
})().catch((e) => { console.log('browser check crashed: ' + e); process.exit(1); });
