// Thuis screen: the flow picture, the tiles and the status lines.

import { $, $$, ago, eur, fmt, hm, isNum, kwh, num, pct, plain, power, socColor, state, todayData,
  unit, wallMode, ymd } from "./util.js";
import { renderBattery } from "./screens.js";
import { STRINGS } from "./detail.js";

// ---------- flow picture: who feeds whom (app_live.flow_*_w, derived in SQL from measurements) ----------
// Laid out like Grafana's Stroomschema: sun on top, grid left, house right, battery at the bottom, gas and
// the outdoor temperature (plain text) in the top corners. Every pair has its own line; idle routes stay as faint grey
// dashes so the picture keeps its shape. A line has the colour of where the power comes from: sun, battery
// or grid. Each circle: what it does (a word), the live value, today's figures.
const FLOW_R = 54;
const FLOW_LINES = [
  // name, path (source -> target), label x, y, anchor
  ["sun-bat", "M180 119 L180 230", 188, 146, "start"],
  ["sun-house", "M222 104 Q224 146 243 147", 233, 120, "start"],
  ["sun-grid", "M138 104 Q136 146 117 147", 127, 120, "end"],
  ["bat-house", "M222 246 Q224 204 243 203", 233, 242, "start"],
  ["bat-grid", "M138 246 Q136 204 117 203", 127, 242, "end"],
  ["grid-house", "M119 175 L240 175", 146, 167, "middle"],
];
const FLOW_ICONS = {
  zon: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/>',
  huis: '<path d="M3 11 12 3.5 21 11"/><path d="M5.5 9.5V20h13V9.5"/><path d="M10 20v-5.5h4V20"/>',
  net: '<path d="M13 2.5 4.5 13.5H11L10 21.5l8.5-11H12z"/>',
  bat: '<rect x="2.5" y="7" width="16.5" height="10" rx="2"/><path d="M21.5 10.5v3"/><path d="M11.5 8.8 9 12.2h3.5L10 15.6"/>',
  gas: '<path d="M12 2.5c.8 3.3 5.5 5.6 5.5 10.6a5.5 5.5 0 0 1-11 0c0-2.6 1.4-4.3 2.6-5.4.2 1.6.9 2.7 1.9 3.3.1-3.2 1-5.6 1-8.5z"/>',
};
const icon = (key, x, y, size) =>
  `<svg x="${x - size / 2}" y="${y}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${FLOW_ICONS[key]}</svg>`;

// One main circle: icon, a word (what it does now), the live value with its unit, two small lines.
// href: the circle opens a screen instead of a sheet.
function flowNode(key, sheet, label, cx, cy, color, subs, href) {
  const txt = (k, dy, cls, size) => `<text data-t="${k}" x="${cx}" y="${cy + dy}" text-anchor="middle" class="${cls}" font-size="${size}"></text>`;
  return `<g class="node" ${href ? `data-go="${href}" role="link"` : `data-sheet="${sheet}" role="button"`} data-node="${key}" tabindex="0" aria-label="${label}" style="--c:${color}">
      <circle class="ring" cx="${cx}" cy="${cy}" r="${FLOW_R}"/>
      <g class="ic">${icon(key, cx, cy - (subs.word ? 49 : 42), 18)}</g>${subs.word ? txt(subs.word, -17, "word", 13) : ""}
      <text x="${cx}" y="${cy + 5}" text-anchor="middle" class="fnum" font-size="23" fill="var(--fg)"><tspan data-t="${key}">—</tspan><tspan data-t="${key}-u" class="u" font-size="13" dx="2"></tspan></text>
      ${subs.lines.map((k, i) => txt(k, 22 + 16 * i, "u", 13)).join("")}
    </g>`;
}

let flowCount = 0;
export function flowSvg() {
  const id = `f${flowCount++}`; // marker ids per picture: the wall view has its own copy of the SVG
  const marker = (name, color) => `<marker id="${id}-${name}" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0 0.5 10 5 0 9.5z" fill="${color}"/></marker>`;
  const lines = FLOW_LINES.map(([n, d]) => `<path class="line off" data-line="${n}" d="${d}"/>`).join("");
  const labels = FLOW_LINES.map(([n, , x, y, anchor]) => `<text data-t="${n}-line" class="lbl" x="${x}" y="${y}" font-size="13" fill="var(--muted)" text-anchor="${anchor}" stroke="var(--card)" stroke-width="5" stroke-linejoin="round" paint-order="stroke"></text>`).join("");
  return `
  <svg viewBox="0 0 360 350" data-id="${id}" aria-label="Stroomschema: waar de stroom nu vandaan komt en heen gaat">
    <defs>${["zon", "bat", "uit"].map((c) => marker(c, `var(--${c})`)).join("")}</defs>
    ${lines}
    ${labels}
    ${flowNode("zon", "zon", "Zon", 180, 60, "var(--zon)", { lines: ["zon-k", "zon-v"] })}
    ${flowNode("net", "net", "Net", 60, 175, "var(--ref)", { word: "net-s", lines: ["net-in", "net-out"] })}
    ${flowNode("huis", "huis", "Huis", 300, 175, "var(--huis)", { lines: ["huis-k", "huis-v"] })}
    ${flowNode("bat", "", "Batterij", 180, 290, "var(--bat)", { word: "bat-state", lines: ["bat-k"] }, "#batterij")}
    <g class="node" data-sheet="gas" tabindex="0" role="button" aria-label="Gas vandaag" style="--c:var(--gas)">
      <rect width="104" height="52" fill="transparent"/><!-- tap area -->
      <g class="ic">${icon("gas", 11, 7, 20)}</g>
      <text x="26" y="23" class="fnum" font-size="16" fill="var(--fg)"><tspan data-t="gas">—</tspan><tspan data-t="gas-u" class="u" font-size="13" dx="3"></tspan></text>
      <text x="26" y="40" class="u" font-size="13">vandaag</text>
    </g>
    <g class="node" data-sheet="gas" tabindex="0" role="button" aria-label="Buitentemperatuur">
      <rect x="284" width="76" height="52" fill="transparent"/>
      <text x="358" y="23" class="fnum" font-size="16" fill="var(--fg)" text-anchor="end"><tspan data-t="buiten">—</tspan><tspan data-t="buiten-u" class="u" font-size="13" dx="3"></tspan></text>
      <text x="358" y="40" class="u" font-size="13" text-anchor="end">buiten</text>
    </g>
  </svg>`;
}

// source: whose colour the line has ("zon", "bat" or "uit" for the grid)
function setLine(svg, name, watts, reverse, source) {
  const line = $(`[data-line="${name}"]`, svg);
  const on = isNum(watts) && Math.abs(watts) >= 10;
  line.classList.toggle("off", !on);
  line.classList.toggle("rev", !!reverse);
  line.setAttribute("stroke", `var(--${source})`);
  const m = on ? `url(#${svg.dataset.id}-${source})` : "none";
  line.setAttribute("marker-end", on && !reverse ? m : "none");
  line.setAttribute("marker-start", on && reverse ? m : "none");
  line.style.strokeWidth = on ? `${2 + Math.min(4, Math.abs(watts) / 700)}px` : "";
  $(`[data-t="${name}-line"]`, svg).textContent = on ? plain(power(Math.abs(watts))) : "";
}

// Value in a circle: W below 1000, kW above; the unit is a smaller tspan after the number.
function circleValue(t, key, w) {
  if (!isNum(w)) { t(key, "—"); t(`${key}-u`, ""); return; }
  const a = Math.abs(w);
  t(key, a < 1000 ? fmt[0].format(a) : fmt[2].format(a / 1000));
  t(`${key}-u`, a < 1000 ? "W" : "kW");
}

function renderFlow(svg, d, today) {
  const t = (k, v) => { const el = $(`[data-t="${k}"]`, svg); if (el) el.textContent = v; };
  const color = (node, c) => { const g = $(`[data-node="${node}"]`, svg); if (g) g.style.setProperty("--c", c); };
  const has = d && d.flow_time;
  const GREEN = "var(--eigen)", RED = "var(--uit)";
  const kwhToday = (key, x) => { const ok = today && isNum(x); t(`${key}-k`, ok ? `${fmt[1].format(x)} kWh` : ""); t(`${key}-v`, ok ? "vandaag" : ""); };

  circleValue(t, "zon", has ? d.solar_w : null);
  kwhToday("zon", today?.generated_kwh);
  // house use below 0 is a sampling artefact (P1 and battery read at different instants): show 0
  circleValue(t, "huis", has ? Math.max(0, d.house_w) : null);
  kwhToday("huis", today?.consumption_kwh);

  const cw = d ? d.battery_cells_w : null;
  circleValue(t, "bat", isNum(cw) ? cw : null);
  const soc = d && isNum(d.soc) ? `${fmt[0].format(d.soc)} %` : "—";
  t("bat-k", d && isNum(d.battery_temp_c) ? `${soc} · ${fmt[0].format(d.battery_temp_c)} °C` : soc);
  const idle = !d || !isNum(cw) || Math.abs(cw) <= 10;
  t("bat-state", !d || !isNum(cw) ? "" : idle ? "rust" : cw > 0 ? "ontlaadt" : "laadt");

  const f = (k) => (has ? d[`flow_${k}_w`] : null);
  setLine(svg, "sun-bat", f("sun_bat"), false, "zon");
  setLine(svg, "sun-house", f("sun_house"), false, "zon");
  setLine(svg, "sun-grid", f("sun_grid"), false, "zon");
  setLine(svg, "bat-house", f("bat_house"), false, "bat");
  setLine(svg, "grid-house", f("grid_house"), false, "uit");
  // One line between battery and grid: battery -> grid (export from the cells, rare) or the battery
  // charging from the socket (grid -> battery), whichever is larger.
  const bg = f("bat_grid") ?? 0, gb = f("grid_bat") ?? 0;
  if (gb >= 10 && gb >= bg) setLine(svg, "bat-grid", gb, true, "uit");
  else setLine(svg, "bat-grid", bg, false, "bat");

  // Grid: ring and word follow the direction (red = afname, green = teruglevering, grey = about zero);
  // today's import and export inside.
  const g = has ? d.grid_w : null;
  circleValue(t, "net", isNum(g) && Math.abs(g) >= 10 ? g : isNum(g) ? 0 : null);
  if (isNum(g) && g >= 10) { color("net", RED); t("net-s", "afname"); }
  else if (isNum(g) && g <= -10) { color("net", GREEN); t("net-s", "terug"); }
  else { color("net", "var(--ref)"); t("net-s", ""); }
  t("net-in", today && isNum(today.import_kwh) ? `→ ${fmt[1].format(today.import_kwh)} kWh` : "");
  t("net-out", today && isNum(today.export_kwh) ? `← ${fmt[1].format(today.export_kwh)} kWh` : "");

  const gas = today && isNum(today.gas_m3), oc = d ? d.outdoor_c : null;
  t("gas", gas ? fmt[2].format(today.gas_m3) : "—"); t("gas-u", gas ? "m³" : "");
  t("buiten", isNum(oc) ? fmt[1].format(oc) : "—"); t("buiten-u", isNum(oc) ? "°C" : "");
}

// ---------- rendering ----------
export const setV = (key, html) => $$(`[data-v="${key}"]`).forEach((el) => { el.innerHTML = html; });
export const plugLabel = (name) => state.config.plugLabels[name] || (name ? name[0].toUpperCase() + name.slice(1) : "?");
export const secondsBetween = (later, earlier) => (later && earlier ? (new Date(later) - new Date(earlier)) / 1000 : null);

function liveAge() {
  const d = state.live?.data;
  if (!d || !d.flow_time) return null;
  // age at the server when read, plus how long ago we received it
  return secondsBetween(d.db_now, d.flow_time) + (Date.now() - state.liveAt) / 1000;
}

// "Goed moment": the battery is (nearly) full and power still goes to the grid, so a machine or the
// car started now runs on own solar. From 2027 a kWh used at home saves about 12x what it earns
// exported. Live readings only; the thresholds keep it from flickering on a passing cloud edge.
const HINT_SOC = 95, HINT_EXPORT_W = 500;
function renderHint(d) {
  const el = $("[data-hint]");
  if (!el) return;
  const exp = d && isNum(d.grid_w) ? -d.grid_w : null;
  const on = !state.cached && isNum(d?.soc) && d.soc >= HINT_SOC && isNum(exp) && exp >= HINT_EXPORT_W;
  el.hidden = !on;
  if (on) el.innerHTML = `☀︎ <b>Goed moment</b>: de batterij is vol en er gaat ${plain(power(exp))} naar het net. Wasmachine, vaatwasser of de auto draaien nu op eigen zon.`;
}

export function renderLive() {
  const d = state.live?.data || null;
  const today = todayData() || null;
  renderHint(d);
  $$("[data-flow] > svg").forEach((svg) => renderFlow(svg, d, today));

  const list = (d?.plugs || []).filter((p) => isNum(p.w));
  setV("plugs-sum", list.length ? power(list.reduce((a, p) => a + p.w, 0)) : "—");

  // Batterij: how full, how warm, and what it does now in one sentence
  const soc = d?.soc, cw = d?.battery_cells_w;
  $$("[data-bar]").forEach((bar) => {
    bar.style.width = isNum(soc) ? `${Math.max(0, Math.min(100, soc))}%` : "0";
    bar.style.background = `var(${socColor(soc)})`;
  });
  $$("[data-lim]").forEach((lim) => {
    if (isNum(soc) && isNum(d?.discharge_limit_soc)) { lim.style.display = "block"; lim.style.left = `${d.discharge_limit_soc}%`; } else lim.style.display = "none";
  });
  setV("soc", isNum(soc) ? unit(fmt[0].format(soc), "%") : "—");
  setV("bat-temp", d && isNum(d.battery_temp_c) ? unit(fmt[0].format(d.battery_temp_c), "°C") : "—");
  const doing = !isNum(cw) ? "" : Math.abs(cw) <= 10 ? "Staat nu stil." : `${cw > 0 ? "Ontlaadt" : "Laadt"} nu met ${plain(power(Math.abs(cw)))}.`;
  setV("bat-line", !d?.battery_time && !isNum(soc) ? "Geen meting in de laatste 5 minuten."
    : `${isNum(d?.available_kwh) ? `Nog <b>${plain(kwh(d.available_kwh))}</b> beschikbaar. ` : ""}${doing}`);
  renderFreshness();
  renderStatus();
  renderWallFoot();
}

export function renderToday() {
  const t = todayData() || null;
  const note = $('[data-note="today"]');
  if (note) note.hidden = !!(t && isNum(t.consumption_kwh));
  setV("benut", pct(t?.self_consumption));
  setV("rekening", eur(t?.net_eur));
  // the wall view's own figures
  setV("opgewekt", t && isNum(t.generated_kwh)
    ? `${num(t.generated_kwh)}<small>kWh${isNum(t.self_consumption) ? ` · ${fmt[0].format(t.self_consumption * 100)} %` : ""}</small>` : "—");
  setV("verbruik", kwh(t?.consumption_kwh));
  setV("zelfvoorzienend", pct(t?.self_sufficiency));
  $$("[data-flow] > svg").forEach((svg) => renderFlow(svg, state.live?.data, t));
  renderForecast();
  if (state.battery) renderBattery();
}

// the calendar day offsetDays from today in the app's time zone (not now + 24 h, which lands on the
// wrong day on the evening before the spring clock change)
export const weekday = (offsetDays) => {
  const [y, m, d] = ymd(new Date().toISOString());
  return new Date(Date.UTC(y, m - 1, d + offsetDays, 12)).toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" });
};
export const approx = (x) => (isNum(x) ? `≈ ${kwh(x)}` : "—");

function forecastAge() {
  const f = state.today?.forecast;
  return f?.fetched_at ? (Date.now() - new Date(f.fetched_at)) / 1000 : null;
}

function renderForecast() {
  const f = state.today?.forecast;
  setV("fc-morgen", f && f.tomorrow_hours >= 24 ? approx(f.tomorrow_kwh) : "—");
}

// Old numbers: no reading, none lately, or the ones kept from the last visit.
const isStale = () => !state.live?.data?.flow_time || liveAge() > Math.max(30, state.config.liveInterval * 4) || state.live?.ok === false || state.cached;
const staleText = () => { const d = state.live?.data; return d?.flow_time ? `Verouderd, laatste meting ${hm(d.flow_time)}` : "Geen meting in de laatste 5 minuten"; };
let wasStale = null;
export function renderFreshness() {
  const label = $("#live-label");
  const d = state.live?.data;
  const stale = isStale();
  if (stale !== wasStale) { wasStale = stale; renderStatus(); } // the dot in the header is on every screen
  // live is the normal case and says nothing; only old numbers get a line
  label.hidden = !stale || !state.live;
  label.textContent = staleText();
  // The wall view: from across the room, old numbers must not look live (audit #32). Dimmed, the
  // lines stand still, and "verouderd · 17:03" under the clock.
  if (wallMode) {
    $("#wall").classList.toggle("stale", stale);
    const ws = $("#w-stale");
    ws.hidden = !stale;
    ws.textContent = !stale ? "" : d?.flow_time ? `verouderd · ${hm(d.flow_time)}` : "geen meting";
  }
}

// ---------- status ----------
export function sources() {
  const d = state.live?.data || {};
  const now = d.db_now;
  const st = state.config.staleAfter || {};
  const expected = Object.keys(state.config.plugLabels || {});
  const seen = new Set((d.plugs || []).map((p) => p.name));
  const plugCount = expected.length ? expected.filter((k) => seen.has(k)).length : seen.size;
  const plugTotal = expected.length || seen.size;
  const out = [
    { name: "Slimme meter", age: secondsBetween(now, d.p1_time), limit: st.p1 ?? 60 },
    { name: "Thuisbatterij", age: secondsBetween(now, d.battery_last_time), limit: st.battery ?? 60 },
    { name: "Gasmeter", age: secondsBetween(now, d.gas_time), limit: st.gas ?? 1200 },
  ];
  out.push({ name: "Buitentemperatuur", age: secondsBetween(now, d.outdoor_time), limit: st.outdoor ?? 10800 });
  out.push({ name: "Zonverwachting", age: forecastAge(), limit: st.forecast ?? 10800 });
  out.forEach((s) => { s.ok = isNum(s.age) && s.age <= s.limit; s.text = ago(s.age); });
  out.push({ name: "Stekkers", ok: plugTotal > 0 && plugCount === plugTotal, text: plugTotal ? `${plugCount} van ${plugTotal} meldden zich in 15 min` : "geen stekkers gezien" });
  return out;
}

export function warnings() {
  const out = [];
  if (state.auth === "login") out.push({ level: "bad", text: "Je bent uitgelogd. Laad de pagina opnieuw om in te loggen." });
  if (state.live?.ok === false || state.today?.ok === false) out.push({ level: "bad", text: "De app kan de database nu niet lezen; je ziet de laatste waarden." });
  if (state.auth === "offline") out.push({ level: "warn", text: "Geen verbinding met de server; je ziet de laatste waarden." });
  if (!out.length && state.live && !state.cached && isStale()) out.push({ level: "warn", text: `${staleText()}.` });
  for (const s of sources()) if (!s.ok) out.push({ level: "warn", text: `${s.name}: ${s.text}.` });
  const d = state.live?.data;
  if (d && isNum(d.grid_w) && isNum(d.battery_cells_w) && d.grid_w > 50 && d.battery_cells_w < -50 && !(d.socket_in_w > 50)) { // charging from the socket on purpose is no CT-meter problem
    out.push({ level: "warn", text: `Het huis neemt ${plain(power(d.grid_w))} van het net terwijl de batterij ${plain(power(-d.battery_cells_w))} laadt. Waarschijnlijk ziet de CT-meter van de batterij fase 2 niet, zodat hij te weinig aan het huis levert.` });
  }
  const s = state.live?.strings;
  for (const [k, name] of STRINGS) {
    if (s?.[`${k}_stuck`] && !state.cached) out.push({ level: "warn", text: `Zonnepanelen ${name.toLowerCase()}: de string hangt op lage spanning (${num(s[`${k}_v`], 0)} V bij ${num(s[`${k}_a`], 2)} A) en levert minder dan hij kan. Tik op Thuis op de zon voor de details.` });
  }
  return out;
}

export function renderStatus() {
  const pill = $("#status-pill");
  const w = warnings();
  const bad = w.some((x) => x.level === "bad");
  const loading = !state.live || (state.cached && !w.length); // only the last visit's numbers so far
  pill.className = `pill ${loading ? "" : bad ? "bad" : w.length ? "warn" : "ok"}`;
  $("span", pill).textContent = loading ? "Laden…" : bad ? "Storing" : w.length ? `${w.length} ${w.length === 1 ? "melding" : "meldingen"}` : "Alles werkt";
  const banner = $("#banner");
  if (state.auth === "login") {
    banner.hidden = false;
    banner.innerHTML = 'Je bent uitgelogd.<button type="button" id="relogin">Opnieuw inloggen</button>';
    $("#relogin").onclick = () => location.reload();
  } else banner.hidden = true;
}

export function renderWallFoot() {
  if (!wallMode) return;
  const w = warnings();
  const el = $("#w-status");
  el.textContent = w.length ? `● ${w.length} ${w.length === 1 ? "melding" : "meldingen"}` : "● Alles werkt";
  el.className = w.length ? "warn" : "";
  const d = state.live?.data;
  $("#w-bat").textContent = d && isNum(d.available_kwh) ? `Batterij ${fmt[0].format(d.soc)}% · ${fmt[1].format(d.available_kwh)} kWh beschikbaar` : "Batterij —";
}
