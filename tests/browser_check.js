// Headless-browser check: opens every screen and page, every choice on them (period, measure), every
// sheet and the wall view of the app, walks the back button, and fails on any JavaScript error. Run by smoke_test.sh inside the puppeteer image:
//   node browser_check.js http://app:8080
// What counts as an error: console.error, uncaught page errors, failed requests, HTTP >= 400.
// Nothing is ignored (the page declares its icons, so no favicon noise has been seen). Pop-ups are
// <dialog id="sheet">; they are found by [data-sheet] (contract rows: [data-cid]) and closed with Escape.
const puppeteer = require('puppeteer');

const BASE = process.argv[2] || 'http://127.0.0.1:8080';
const SCREENS = ['thuis', 'batterij', 'rendement', 'gezondheid', 'historie', 'geld', 'contracten', 'meer', 'stekkers', 'basislast', 'records', 'status', 'uitleg'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
let sheets = 0, screens = 0, wideScreens = 0;

// The parts don't depend on each other: each walks its own browser, a few side by side.
const PARTS = ['screens', 'historie day', 'historie week', 'historie month', 'historie year', 'back', '768', '1280', 'kiosk'];
const run = async (part) => {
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

  // Choose something on a screen: the button must end up pressed, and nothing may read undefined or NaN.
  const press = async (sel) => {
    await page.evaluate((q) => document.querySelector(q).click(), sel);
    await sleep(150);
    const r = await page.evaluate((q) => ({ on: document.querySelector(q)?.getAttribute('aria-pressed'), bad: document.querySelector('main:not([hidden])').textContent.match(/undefined|NaN|\[object/)?.[0] }), sel);
    if (r.on !== 'true') errors.push(`[${where}] not chosen after a click`);
    if (r.bad) errors.push(`[${where}] the screen shows "${r.bad}"`);
  };
  // Vergelijk: all rows on, a strip per unit whose slots line up; all but one off again, and back to one row.
  const compare = async (name, rows, strips = 3) => {
    where = `${name} vergelijk`;
    await page.evaluate(() => document.getElementById('hist-cmp').click());
    const on = () => page.evaluate(() => [...document.querySelectorAll('[data-hm][aria-pressed="true"]')].map((b) => b.dataset.hm));
    const toggle = async (list) => { for (const m of list) { await page.evaluate((m) => document.querySelector(`[data-hm="${CSS.escape(m)}"]`).click(), m); await sleep(60); } };
    const first = await on();
    if (first.length !== 1) errors.push(`[${where}] starts with ${first.length} rows`);
    await toggle(rows.filter((m) => m !== first[0]));
    const r = await page.evaluate(() => {
      const svgs = [...document.querySelectorAll('[data-hchart] svg')];
      return { slots: svgs.map((s) => s.querySelectorAll('title, [data-tip]').length), bad: document.getElementById('hist-card').textContent.match(/undefined|NaN|\[object/)?.[0] };
    });
    if ((await on()).length !== rows.length) errors.push(`[${where}] ${(await on()).length} of ${rows.length} rows chosen`);
    if (r.slots.length < strips || !r.slots[0] || new Set(r.slots).size !== 1) errors.push(`[${where}] slots per strip: ${r.slots}`);
    if (r.bad) errors.push(`[${where}] the chart shows "${r.bad}"`);
    await toggle(rows);
    if ((await on()).length !== 1) errors.push(`[${where}] one row must stay chosen`);
    await page.evaluate(() => document.getElementById('hist-cmp').click());
    if (await page.evaluate(() => document.getElementById('hist-card').classList.contains('multi'))) errors.push(`[${where}] did not close`);
  };
  // The car's legend is a filter: a place left out changes the value and the row's name, and one place stays.
  const carPlaces = async () => {
    const tap = async (id) => { await page.evaluate((id) => document.querySelector(`[data-hplace="${id}"]`).click(), id); await sleep(60); };
    const read = () => page.evaluate(() => ({ shown: !document.getElementById('hist-places').hidden, on: [...document.querySelectorAll('[data-hplace][aria-pressed="true"]')].map((b) => b.dataset.hplace).join(), val: document.querySelector('[data-v="h-val"]').textContent, row: document.querySelector('[data-hm="car"]').textContent, card: document.getElementById('hist-card').textContent }));
    const all = await read();
    if (!all.shown || all.on !== 'home,work,public') errors.push(`[${where}] the places start as "${all.on}", shown: ${all.shown}`);
    await tap('home');
    const some = await read();
    if (some.on !== 'work,public' || some.val === all.val || !some.row.includes('werk en onderweg')) errors.push(`[${where}] without home: "${some.on}", ${all.val} -> ${some.val}, row "${some.row}"`);
    await tap('public'); await tap('work');
    const one = await read();
    if (one.on !== 'work') errors.push(`[${where}] one place must stay, now "${one.on}"`);
    if (/undefined|NaN/.test(some.card + one.card)) errors.push(`[${where}] a filtered chart shows undefined or NaN`);
    await tap('home'); await tap('public');
    if ((await read()).val !== all.val) errors.push(`[${where}] all places back, but not the same value`);
  };
  // Vergelijk met: another year is asked for, named under the value and kept on the period before; then last year again.
  const otherYear = async (name) => {
    where = `${name} year`;
    const pick = async (i) => { await page.evaluate((i) => { const s = document.getElementById('hist-vs'); s.selectedIndex = i; s.dispatchEvent(new Event('change')); }, i); await sleep(900); };
    const read = () => page.evaluate(() => ({ year: document.getElementById('hist-vs').value, n: document.getElementById('hist-vs').options.length, card: document.getElementById('hist-card').textContent }));
    await page.evaluate(() => document.querySelector('[data-hm="sun"]').click()); // battery and car don't name the year
    const first = await read();
    if (first.n < 3) { errors.push(`[${where}] ${first.n} years to choose from`); return; }
    await pick(2);
    const a = await read();
    if (Number(a.year) !== Number(first.year) - 2) errors.push(`[${where}] chose ${Number(first.year) - 2}, shows ${a.year}`);
    if (!a.card.includes(a.year) || /undefined|NaN|vorig jaar/.test(a.card)) errors.push(`[${where}] the chart's card doesn't name ${a.year}`);
    await page.evaluate(() => document.getElementById('hist-prev').click());
    await sleep(900);
    if ((await read()).year !== a.year) errors.push(`[${where}] the year is not kept on the period before`);
    await page.evaluate(() => document.getElementById('hist-next').click());
    await sleep(900);
    await pick(0);
    if ((await read()).year !== first.year) errors.push(`[${where}] not back to ${first.year}`);
  };
  // Back returns to the screen you came from; a page opened directly goes to the tab it belongs to.
  const at = () => page.evaluate(() => ({ screen: document.querySelector('main:not([hidden])').id.slice(4), tab: document.querySelector('.tab.on')?.dataset.screen, back: !document.getElementById('back').hidden }));
  const step = async (what, sel, screen, tab, back) => {
    await page.evaluate((q) => [...document.querySelectorAll(q)].find((e) => e.getClientRects().length).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })), sel);
    await sleep(300);
    const a = await at();
    if (a.screen !== screen || a.tab !== tab || a.back !== back) errors.push(`[back button] ${what}: ${JSON.stringify(a)}, expected ${screen}, tab ${tab}, back ${back}`);
  };
  const walkBack = async () => {
    where = 'back button';
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle2', timeout: 60000 });
    await step('Thuis to Stekkers', '#scr-thuis a[href="#stekkers"]', 'stekkers', 'thuis', true);
    await step('back to Thuis', '#back', 'thuis', 'thuis', false);
    await step('Thuis to Batterij', '[data-go="#batterij"]', 'batterij', 'batterij', false);
    await step('Batterij to Rendement', '#scr-batterij a[href="#rendement"]', 'rendement', 'batterij', true);
    await step('back to Batterij', '#back', 'batterij', 'batterij', false);
    await step('Geld', '.tab[data-screen="geld"]', 'geld', 'geld', false);
    await step('Geld to Contracten', '#scr-geld a[href="#contracten"]', 'contracten', 'geld', true);
    await step('back to Geld', '#back', 'geld', 'geld', false);
    // a plug's pop-up leads to its history
    await step('Thuis', '.tab[data-screen="thuis"]', 'thuis', 'thuis', false);
    await step('Stekkers', '#scr-thuis a[href="#stekkers"]', 'stekkers', 'thuis', true);
    await page.evaluate(() => document.querySelector('main:not([hidden]) [data-sheet="plug:tv"]').click());
    await sleep(300);
    await step('a plug to Historie', '#sheet a[data-hplug]', 'historie', 'historie', false);
    await sleep(1200);
    const row = await page.evaluate(() => document.querySelector('[data-hm][aria-pressed="true"]')?.dataset.hm);
    if (row !== 'p:tv') errors.push(`[${where}] Historie shows ${row}, not the plug`);
    await page.goto('about:blank');
    await page.goto(`${BASE}/#contracten`, { waitUntil: 'networkidle2', timeout: 60000 });
    await step('back from a page opened directly', '#back', 'meer', 'meer', false);
  };

  const [name, only] = part.split(' ');
  if (['screens', 'historie'].includes(name)) {
    await page.goto(`${BASE}/#thuis`, { waitUntil: 'networkidle2', timeout: 60000 });
    await sleep(2500); // first live/today/money events
  }
  for (const s of name === 'historie' ? ['historie'] : name === 'screens' ? SCREENS.filter((x) => x !== 'historie') : []) {
    where = s;
    await page.evaluate((h) => { location.hash = h; }, s);
    await sleep(1200);
    screens++;
    if (s === 'historie') {
      const units = await page.evaluate(() => [...document.querySelectorAll('[data-hunit]')].map((b) => b.dataset.hunit));
      const parts = PARTS.filter((p) => p.startsWith('historie ')).map((p) => p.split(' ')[1]);
      if (String(units) !== String(parts)) errors.push(`[historie] the [data-hunit] buttons are ${units}, this check walks ${parts}`);
      for (const u of units.filter((x) => x === only)) {
        where = `historie ${u}`;
        await page.evaluate((u) => document.querySelector(`[data-hunit="${u}"]`).click(), u);
        await sleep(1200);
        // every row puts its own subject in the chart, and "Meer over ..." opens that subject's sheet
        const rows = await page.evaluate(() => [...document.querySelectorAll('[data-hm]')].map((b) => b.dataset.hm));
        if (!rows.length) errors.push(`[${where}] no [data-hm] rows found`);
        for (const m of rows) {
          where = `historie ${u} ${m}`;
          await press(`[data-hm="${m}"]`);
          await openAll('#hist-more');
          if (m === 'car') await carPlaces();
        }
        await compare(`historie ${u}`, rows);
        await otherYear(`historie ${u}`);
        // the plugs: the same period, their own rows, charts and sheets; and back to the house
        where = `historie ${u} stekkers`;
        await press('[data-hwhat="plugs"]');
        const plugs = await page.evaluate(() => [...document.querySelectorAll('[data-hm]')].map((b) => b.dataset.hm));
        const known = await page.evaluate(async (u) => (await (await fetch(`/api/history?unit=${u}`)).json()).data.plugs.plugs.length, u);
        if (known < 2 || plugs.length !== known + 1 || plugs[0] !== 'all') errors.push(`[${where}] ${known} plugs, rows: ${plugs}`);
        for (const m of plugs) {
          where = `historie ${u} ${m}`;
          await press(`[data-hm="${m}"]`);
          if (!(await page.evaluate(() => document.querySelector('[data-hchart] svg')))) errors.push(`[${where}] no chart`);
          await openAll('#hist-more');
        }
        await compare(`historie ${u} stekkers`, plugs, 1);
        where = `historie ${u} stekkers`;
        await press('[data-hwhat="home"]');
        if ((await page.evaluate(() => document.querySelectorAll('[data-hm]').length)) !== rows.length) errors.push(`[${where}] the rows of the house are not back`);
      }
      continue;
    }
    for (const b of await page.evaluate(() => [...document.querySelectorAll('main:not([hidden]) :is([data-bseg], [data-eseg])')].map((e) => (e.dataset.bseg ? `[data-bseg="${e.dataset.bseg}"]` : `[data-eseg="${e.dataset.eseg}"]`)))) {
      where = `${s} ${b}`;
      await press(b);
    }
    where = s;
    for (let i = await page.evaluate(() => document.querySelectorAll('main:not([hidden]) .fold-btn').length) - 1; i >= 0; i--) {
      await page.evaluate((i) => document.querySelectorAll('main:not([hidden]) .fold-btn')[i].click(), i);
      await sleep(60);
      if (!(await page.evaluate((i) => document.querySelectorAll('main:not([hidden]) .fold-btn')[i].getAttribute('aria-expanded') === 'true', i))) errors.push(`[${s}] fold ${i} did not open`);
    }
    await openAll(s === 'contracten' ? '[data-cid], [data-sheet]' : '[data-sheet]');
  }
  if (name === 'back') await walkBack();
  // A tablet and a computer: the parts a phone keeps behind a tap are drawn in place, and nothing sticks out.
  for (const [w, h] of [[768, 1024], [1280, 900]].filter(([w]) => name === String(w))) {
    where = `${w} px`;
    await page.setViewport({ width: w, height: h });
    await page.goto('about:blank');
    await page.goto(`${BASE}/#thuis`, { waitUntil: 'networkidle2', timeout: 60000 });
    await sleep(2000);
    for (const s of SCREENS) {
      where = `${s} ${w} px`;
      await page.evaluate((x) => { location.hash = x; }, s);
      await sleep(1000);
      wideScreens++;
      const r = await page.evaluate(() => {
        const main = document.querySelector('main:not([hidden])'), seen = (e) => e.getClientRects().length > 0;
        return { over: document.documentElement.scrollWidth - innerWidth, bad: main.innerText.match(/undefined|NaN|\[object/)?.[0],
          empty: [...main.querySelectorAll('[data-part], .chart')].filter((e) => seen(e) && !e.innerHTML.trim()).map((e) => e.dataset.part || 'chart'),
          phone: [...main.querySelectorAll('.n')].filter(seen).length };
      });
      if (r.over > 0) errors.push(`[${where}] ${r.over} px too wide`);
      if (r.bad) errors.push(`[${where}] the screen shows "${r.bad}"`);
      if (r.empty.length) errors.push(`[${where}] empty: ${r.empty}`);
      if (r.phone) errors.push(`[${where}] ${r.phone} parts meant for a phone`);
      // the method opens as a pop-up here, so the cards keep their size
      if (await page.evaluate(() => [...document.querySelectorAll('main:not([hidden]) .fold-btn[data-fold$="/how"]')].some((e) => e.getClientRects().length))) errors.push(`[${where}] "Hoe berekend" unfolds in the page`);
      await openAll('main:not([hidden]) [data-sheet^="how:"]');
      if (['thuis', 'stekkers'].includes(s)) await openAll('main:not([hidden]) .head[data-sheet]');
    }
  }
  if (name === 'kiosk') {
    where = 'kiosk';
    await page.goto(`${BASE}/?kiosk#thuis`, { waitUntil: 'networkidle2', timeout: 60000 });
    await sleep(3000);
    screens++;
    await openAll('[data-sheet]');
  }
  await browser.close();
};

(async () => {
  const todo = [...PARTS].sort((a, b) => b.startsWith('historie') - a.startsWith('historie')); // the long ones first
  const worker = async () => { for (let p = todo.shift(); p; p = todo.shift()) await run(p); };
  await Promise.all([worker(), worker(), worker()]);
  console.log(`browser check: ${screens} screens (incl. 4 history units and the wall view), ${wideScreens} on a tablet and a computer, ${sheets} sheets, ${errors.length} errors`);
  if (errors.length) { [...new Set(errors)].forEach((e) => console.log('  ' + e)); process.exit(1); }
})().catch((e) => { console.log('browser check crashed: ' + e); process.exit(1); });
