// Energy app front end: no build step, no framework. One EventSource feeds every number.
// Rules shown on screen: only measured values in tiles (calculated and forecast numbers say so with a
// chip and "≈"), every value says whether it is live or "vandaag 00:00 – nu", and an empty value is "—"
// with a reason.
// This module (screen switch, tabs, the data stream, wall view, start) is the one the page loads; the
// rest is split by part: util.js (helpers, state), home.js (Thuis), sheets.js (the pop-ups), history.js,
// screens.js (Geld, Contracten, Meer, Batterij), detail.js (day charts), touch.js (chart values, swipe).

import { $, $$, esc, setTZ, state, TZ, wallMode, wide } from "./util.js";
import { flowSvg, renderFreshness, renderLive, renderStatus, renderToday, renderWallFoot } from "./home.js";
import { refreshParts, refreshSheet } from "./sheets.js";
import { hideTip } from "./touch.js";
import { fetchHistory, renderHistory, todayIso } from "./history.js";
import { fetchBattery, fetchContracts, fetchMeer, fetchMoney, renderBattery, renderGlossary, renderMoney } from "./screens.js";

// ---------- screens, by the address's #hash (Thuis is the default) ----------
// The five tabs, and the pages under them ([title, the tab they belong to]).
const TABS = { thuis: "Thuis", batterij: "Batterij", historie: "Historie", geld: "Geld", meer: "Meer" };
const PAGES = {
  rendement: ["Rendement", "batterij"], gezondheid: ["Gezondheid", "batterij"], stekkers: ["Stekkers", "meer"], basislast: ["Basislast", "meer"],
  contracten: ["Contracten", "meer"], records: ["Zonrecords", "meer"], status: ["Status", "meer"], uitleg: ["Uitleg", "meer"],
};
const NAMES = { ...TABS, ...Object.fromEntries(Object.entries(PAGES).map(([k, [t]]) => [k, t])) };
const TABS_OF_BATTERY = ["batterij", "rendement", "gezondheid"]; // the screens that read /api/battery
function currentScreen() { const h = location.hash.replace("#", ""); return NAMES[h] ? h : "thuis"; }
// Back returns to the screen you came from, at the height you left it. trail: the screens that led to
// this page, oldest first; empty on a tab, and on a page opened directly (then back goes to its tab).
let trail = [], shown = null;
const heights = {};
function showScreen() {
  const name = currentScreen(), back = trail.at(-1) === name;
  if (shown && shown !== name) {
    heights[shown] = scrollY;
    if (TABS[name]) trail = []; else if (back) trail.pop(); else trail.push(shown);
  }
  const same = shown === name;
  shown = name;
  if ($("#sheet").open) $("#sheet").close();
  hideTip();
  for (const key of Object.keys(NAMES)) $(`#scr-${key}`).hidden = key !== name;
  $("#page-title").textContent = NAMES[name];
  $("#back").hidden = !!TABS[name];
  document.title = name === "thuis" ? "Energie" : `${NAMES[name]} · Energie`;
  const tab = TABS[name] ? name : [...trail].reverse().find((k) => TABS[k]) || PAGES[name][1]; // the tab you came from stays lit
  $$("[data-tabs] .tab[data-screen]").forEach((a) => {
    const on = a.dataset.screen === tab;
    a.classList.toggle("on", on);
    if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  });
  startScreenData(name);
  redraw();
  if (!same) window.scrollTo(0, back ? heights[name] || 0 : 0);
}
$("#back").addEventListener("click", () => { if (trail.length) history.back(); else location.replace(`#${PAGES[currentScreen()]?.[1] || "thuis"}`); });
// a circle that opens a screen (the battery on Thuis)
const go = (e) => { const el = e.target.closest?.("[data-go]"); if (el) { e.preventDefault(); location.hash = el.dataset.go; } };
document.addEventListener("click", go);
document.addEventListener("keydown", (e) => { if (e.key === "Enter") go(e); });
// What is known already, drawn at the right width now that the screen is visible.
function redraw() {
  const name = currentScreen();
  if (name === "historie") renderHistory();
  if (name === "geld") renderMoney();
  if (TABS_OF_BATTERY.includes(name)) renderBattery();
  refreshParts();
}
// Each screen fetches its own data on a timer, only while it is shown (and the page is visible).
let timer = null;
function stopScreenData() { clearInterval(timer); timer = null; }
function startScreenData(name) {
  stopScreenData();
  if (wallMode) return;
  const every = (f, s = 60) => { f(); timer = setInterval(f, s * 1000); };
  if (["meer", "stekkers", "basislast", "records", "status"].includes(name)) every(fetchMeer);
  if (name === "uitleg") renderGlossary();
  // the parts only a tablet or computer shows: the battery and the plugs per year on Thuis, the contracts on Geld
  if (name === "thuis" && wide.matches) every(() => { fetchBattery(); fetchMeer(); });
  if (name === "contracten" || (name === "geld" && wide.matches)) fetchContracts();
  if (name === "geld") every(fetchMoney);
  if (TABS_OF_BATTERY.includes(name)) every(fetchBattery, Math.max(30, state.config.batteryInterval || 60));
  if (name === "historie") {
    if (!state.hist.anchor) state.hist.anchor = todayIso();
    fetchHistory();
    // a running period changes during the day; a past one doesn't
    timer = setInterval(() => { if (state.hist.data?.running || (state.hist.onToday && state.hist.anchor !== todayIso())) fetchHistory(); }, 60000);
  }
}
window.addEventListener("hashchange", showScreen);
wide.addEventListener("change", () => startScreenData(currentScreen()));
let resizeTimer = null;
window.addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(redraw, 200); });

// ---------- tabs ----------
const ICONS = {
  thuis: '<path d="M3 11l9-7 9 7v9H3z"/>',
  historie: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  geld: '<circle cx="12" cy="12" r="9"/><path d="M15 9a3 3 0 1 0 0 6M8 11h6M8 13h6"/>',
  batterij: '<rect x="3" y="7" width="16" height="10" rx="2"/><path d="M21 10v4"/>',
  meer: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
};
function renderTabs() {
  const L = state.config.links;
  const tab = (key, label, href) => {
    const svg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">${ICONS[key]}</svg>`;
    if (TABS[key]) return `<a class="tab" data-screen="${key}" href="#${key === "thuis" ? "" : key}">${svg}<span>${label}</span></a>`;
    if (!href) return "";
    return `<a class="tab" href="${esc(href)}" target="_blank" rel="noopener" title="${label} in Grafana">${svg}<span>${label} <span class="ext">↗</span></span></a>`;
  };
  const html = tab("thuis", "Thuis") + tab("batterij", "Batterij") + tab("historie", "Historie") + tab("geld", "Geld") + tab("meer", "Meer");
  $$("[data-tabs]").forEach((n) => { n.innerHTML = html; });
  $$("[data-link]").forEach((a) => {
    const href = L[a.dataset.link];
    a.hidden = !href;
    if (href) { a.href = href; a.target = "_blank"; a.rel = "noopener"; }
  });
}

// ---------- data: one EventSource, cache for offline ----------
function save() {
  try { localStorage.setItem("energie.last", JSON.stringify({ live: state.live, today: state.today, liveAt: state.liveAt })); } catch { /* private mode */ }
}
function restore() {
  try {
    const c = JSON.parse(localStorage.getItem("energie.last") || "null");
    if (c?.live) { state.live = c.live; state.today = c.today; state.liveAt = c.liveAt || 0; state.cached = true; }
  } catch { /* nothing cached */ }
}

async function checkAuth() {
  try {
    const r = await fetch("/api/live", { redirect: "manual", cache: "no-store", credentials: "same-origin" });
    if (r.type === "opaqueredirect" || r.status === 401 || r.status === 403 || (r.status >= 300 && r.status < 400)) return "login";
    return r.ok ? "ok" : "offline";
  } catch { return "offline"; }
}

// EventSource reconnects by itself after a dropped connection, but gives up for good when a reconnect
// gets an error reply (Traefik's 502/404 while the app restarts or redeploys, or Authelia's login page):
// then readyState is CLOSED and nothing would ever update again. So reconnect ourselves, with a
// growing delay (5 s, 10 s, … up to a minute), unless the session needs a new login.
let source = null, failures = 0, retryTimer = null, streamOpened = false;
function connect() {
  clearTimeout(retryTimer); retryTimer = null;
  if (source) source.close();
  const es = new EventSource("/api/stream");
  source = es;
  // every reconnect after the first may be to a new version (a deploy restarts the server)
  es.addEventListener("open", () => { if (streamOpened) checkBuild(); streamOpened = true; });
  es.addEventListener("live", (e) => {
    state.live = JSON.parse(e.data); state.liveAt = Date.now(); state.cached = false; failures = 0; state.auth = "ok";
    renderLive(); refreshSheet(); save();
  });
  es.addEventListener("today", (e) => {
    state.today = JSON.parse(e.data); renderToday(); renderLive(); refreshSheet(); save();
  });
  es.onerror = async () => {
    failures += 1;
    if (failures < 2 && es.readyState !== EventSource.CLOSED) return; // it retries on its own
    state.auth = await checkAuth();
    if (es !== source) return; // replaced meanwhile
    if (state.auth === "login") {
      es.close();
      if (wallMode) setTimeout(() => location.reload(), 30000);
    } else if (es.readyState === EventSource.CLOSED && !retryTimer) {
      retryTimer = setTimeout(connect, Math.min(60000, 5000 * failures));
    }
    renderStatus(); renderFreshness(); renderWallFoot();
  };
}
// After a deploy the server's build id changes (BUILD in app.py). The wall view reloads at once; a
// phone or browser not while someone is using it: when it is hidden, or the moment it comes back into
// view (an installed app kept in memory runs the old page otherwise).
let reloadPending = false;
async function checkBuild(atOnce = false) { // atOnce: the page just came into view
  try {
    const r = await fetch("/api/config", { cache: "no-store", credentials: "same-origin" });
    const b = r.ok ? (await r.json()).build : null;
    if (!b || !state.config.build || b === state.config.build) return;
  } catch { return; }
  if (atOnce || wallMode || document.visibilityState === "hidden") location.reload();
  else reloadPending = true;
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") { if (reloadPending) location.reload(); }
  else checkBuild(true);
});

// A page nobody sees (another tab, a locked phone, the app in the background) needs no live data:
// after a minute hidden the stream closes and the screen's timers stop, so the server stops reading
// the database (it reads only while a screen is connected) and nothing crosses the network. Back in
// view it reconnects and refreshes at once; a phone that comes back also skips the retry delay.
// The wall view stays live.
const HIDDEN_PAUSE_MS = 60000;
let hiddenTimer = null, paused = false;
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    if (wallMode) return;
    clearTimeout(hiddenTimer);
    hiddenTimer = setTimeout(() => {
      paused = true;
      clearTimeout(retryTimer); retryTimer = null;
      if (source) source.close();
      stopScreenData();
    }, HIDDEN_PAUSE_MS);
    return;
  }
  clearTimeout(hiddenTimer); hiddenTimer = null;
  if (state.auth === "login") return;
  if (paused) { paused = false; connect(); startScreenData(currentScreen()); }
  else if (source && source.readyState === EventSource.CLOSED) connect();
});

// ---------- wall view ----------
function startWall() {
  document.documentElement.dataset.theme = "dark";
  document.body.classList.add("walled");
  $("#wall").hidden = false;
  const tick = () => {
    const now = new Date();
    $("#w-clock").textContent = now.toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit", timeZone: TZ });
    $("#w-date").textContent = now.toLocaleDateString("nl-NL", { weekday: "short", day: "numeric", month: "long", timeZone: TZ });
    const h = Number(now.toLocaleString("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: TZ }));
    $("#wall").classList.toggle("night", h >= 23 || h < 7);
  };
  tick(); setInterval(tick, 10000);
  // Against burn-in: move everything a few pixels each minute.
  setInterval(() => {
    const dx = Math.round(Math.random() * 12 - 6), dy = Math.round(Math.random() * 12 - 6);
    $("#wall-in").style.transform = `translate(${dx}px, ${dy}px)`;
  }, 60000);
  let lock = null;
  const keepAwake = async () => { try { if ("wakeLock" in navigator && document.visibilityState === "visible") lock = await navigator.wakeLock.request("screen"); } catch { /* not allowed */ } };
  document.addEventListener("visibilitychange", keepAwake);
  keepAwake();
}

// ---------- start ----------
async function start() {
  $$("[data-flow]").forEach((n) => { n.innerHTML = flowSvg(); });
  restore();
  try {
    const r = await fetch("/api/config", { cache: "no-store" });
    if (r.ok) state.config = { ...state.config, ...(await r.json()) };
  } catch { /* offline: defaults */ }
  if (state.config.timeZone) setTZ(state.config.timeZone);
  renderTabs();
  showScreen();
  if (wallMode) startWall();
  if (state.live) { renderToday(); renderLive(); }
  connect();
  let shownDay = todayIso();
  setInterval(() => {
    renderFreshness();
    // a new day: yesterday's figures go blank even when no new data arrives (offline, wall view)
    if (todayIso() !== shownDay) { shownDay = todayIso(); renderToday(); renderLive(); }
  }, 1000);
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
  // Warm the server's cache for Geld (app_money ~0.2 s, cached 5 min) a few seconds after opening, so
  // the tab answers at once. Not on the wall screen, which never shows Geld; not when Geld is already open.
  if (!wallMode) setTimeout(() => {
    if (currentScreen() === "geld") return;
    for (const url of ["/api/money", `/api/history?${new URLSearchParams({ unit: "year", date: todayIso() })}`])
      fetch(url, { cache: "no-store", credentials: "same-origin" }).catch(() => {});
  }, 3000);
}
start();
