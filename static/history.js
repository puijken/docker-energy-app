// Historie screen (one chart, the row you tap decides which) and the period charts in its sheets.

import { $, $$, esc, eur, fmt, isNum, kwh, pct, SOC_GREEN, SOC_RED, state, unit, wide, ymd } from "./util.js";
import { plugLabel, setV } from "./home.js";
import { refreshSheet } from "./sheets.js";
import { cellsChart, dmyTs, socChart } from "./screens.js";
import { dash, lineLg, sq } from "./detail.js";
import { hideTip } from "./touch.js";

// ---------- Historie screen (/api/history: app_history(unit, date), rules in SQL) ----------
export const MONTHS = ["jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
const DAYS = ["ma", "di", "wo", "do", "vr", "za", "zo"];
// what: "home" or "plugs"; measure and plug: the row shown of each
// picks: the rows chosen in Meer waarden, or null when one row is shown
// places: where the car was charged, chosen in the legend of its chart (all three, or fewer)
// vs: the year chosen in "Vergelijk met", or null for the year before the shown period
state.hist = { what: "home", measure: "use", plug: "all", picks: null, places: new Set(["home", "work", "public"]), vs: null, unit: "month", anchor: null, onToday: true, data: null, loading: false }; // onToday: the anchor follows the date (past midnight too)

// Calendar date of an instant in the app's time zone, as [y, m (1-12), d].
const isoDate = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.toISOString().slice(0, 10); };
export const todayIso = () => { const [y, m, d] = ymd(new Date().toISOString()); return isoDate(y, m, d); };
function isoWeek(y, m, d) {
  const t = new Date(Date.UTC(y, m - 1, d)); const day = (t.getUTCDay() + 6) % 7;
  t.setUTCDate(t.getUTCDate() - day + 3);
  const first = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((t - first) / 86400000 - 3 + ((first.getUTCDay() + 6) % 7)) / 7);
}
export function histLabel(h) {
  const [y, m, d] = ymd(h.start);
  if (h.unit === "year") return String(y);
  if (h.unit === "day") return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  if (h.unit === "month") return `${new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString("nl-NL", { month: "long", timeZone: "UTC" })} ${y}`;
  const [ey, em, ed] = ymd(new Date(new Date(h.end).getTime() - 3600000).toISOString()); // the last day
  const range = em === m ? `${d}–${ed} ${MONTHS[m - 1]}` : `${d} ${MONTHS[m - 1]} – ${ed} ${MONTHS[em - 1]}`;
  return `week ${isoWeek(y, m, d)} · ${range} ${ey}`;
}
// ---------- the year to compare with: ly_* in the data is the same period h.back years earlier ----------
// The year a period belongs to (a week: the year of its Thursday), from any of its days.
function yearOf(unit, [y, m, d]) {
  if (unit !== "week") return y;
  const t = new Date(Date.UTC(y, m - 1, d));
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7) + 3);
  return t.getUTCFullYear();
}
// How many years back there is something to compare with: always 1, further only whole periods with meter data.
function yearsBack(unit, [y, m, d], first) {
  const from = unit === "year" ? [1, 1] : unit === "month" ? [m, 1] : [m, d], list = [1];
  for (let n = 2; first && isoDate(y - n, ...from) >= isoDate(...ymd(first)); n++) list.push(n);
  return list;
}
// "2023" on Historie; Geld's own year has no choice and says "vorig jaar".
export const lyName = (h) => (h?.back ? String(yearOf(h.unit, ymd(h.start)) - h.back) : "vorig jaar");
// Is the other year there for the days this period has? Sun is measured since March 2022, costs since April
// 2021: a total over part of the period would look like a big change. An odd missing day doesn't matter.
const SAME_DAYS = { self_consumption: "generated_kwh", self_sufficiency: "consumption_kwh", import_kwh: "gas_m3", export_kwh: "generated_kwh" }; // not in ly_buckets
export function lyWhole(h, key) {
  if (isNum(h?.whole)) return h.whole === 1; // the plugs together (plugPeriod)
  if (!h || h.bucket === "hour") return true;
  const k = SAME_DAYS[key] || key, now = histSlots(h, h.buckets, h.start, (b) => b[k]), ly = histSlots(h, h.ly_buckets, h.ly_start, (b) => b[k]);
  const days = now.map((v, i) => i).filter((i) => isNum(now[i]));
  return days.filter((i) => !isNum(ly[i])).length <= days.length * 0.1;
}
// The anchor date one period before or after the shown one.
function histShift(h, step) {
  const [y, m, d] = ymd(h.start);
  if (h.unit === "year") return isoDate(y + step, 1, 1);
  if (h.unit === "month") return isoDate(y, m + step, 1);
  if (h.unit === "day") return isoDate(y, m, d + step);
  return isoDate(y, m, d + 7 * step);
}

// Slot index of a bucket: day number within the period, or month number for a year.
function slotOf(h, t, start) {
  if (h.bucket === "month") return ymd(t)[1] - 1;
  if (h.bucket === "hour") return Math.round((new Date(t) - new Date(start)) / 3600000);
  return Math.round((new Date(t) - new Date(start)) / 86400000);
}
function slotCount(h) {
  if (h.bucket === "month") return 12;
  if (h.bucket === "hour") return Math.round((new Date(h.end) - new Date(h.start)) / 3600000); // 23 or 25 on a clock change
  return Math.round((new Date(h.end) - new Date(h.start)) / 86400000);
}
function slotLabel(h, i) {
  if (h.bucket === "month") return MONTHS[i];
  if (h.bucket === "hour") return String(i).padStart(2, "0");
  const [y, m, d] = ymd(h.start);
  if (h.unit === "week") return DAYS[i];
  return String(new Date(Date.UTC(y, m - 1, d + i)).getUTCDate());
}

// Charged (above the line) and discharged (below, lighter) kWh per slot, as a strip under
// socRangeChart: same margins and slots, so each day's bars sit under its charge-level bar. Up is
// into the battery, as in the Batterij screen's power strip. rows: [{t, charged, discharged}].
export function kwhStrip(h, rows, width, opts = {}) {
  const n = slotCount(h);
  const W = Math.max(300, Math.round(width || 600)), H = opts.low ? Math.round(Math.min(105, Math.max(95, W * 0.18))) : Math.round(Math.min(140, Math.max(110, W * 0.22)));
  const L = 38, R = 6, T = 8, B = 24;
  const nice = (v) => [0.5, 1, 2, 3, 5, 7.5, 10, 15, 20, 30, 50, 75, 100, 150, 200, 300].find((s) => s >= v) ?? Math.ceil(v / 100) * 100;
  const top = nice(Math.max(0.5, ...rows.map((r) => r.charged || 0))), bot = nice(Math.max(0.5, ...rows.map((r) => r.discharged || 0)));
  const y = (v) => T + ((top - v) / (top + bot)) * (H - T - B);
  const slotW = (W - L - R) / n, cx = (i) => L + slotW * (i + 0.5), bw = Math.max(3, Math.min(18, slotW * 0.55));
  const lab = (v) => fmt[v < 1 ? 1 : 0].format(v);
  const grid = [[top, lab(top)], [0, "0"], [-bot, lab(bot)]].map(([v, t]) => `<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="g"${v === 0 ? ' style="stroke:var(--muted)"' : ""}/><text x="${L - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end" class="ax">${t}</text>`).join("");
  const bars = rows.map((r) => {
    const i = slotOf(h, r.t, h.start);
    if (i < 0 || i >= n) return "";
    const x = (cx(i) - bw / 2).toFixed(1), rx = Math.min(3, bw / 3).toFixed(1);
    const up = isNum(r.charged) && r.charged > 0 ? `<rect x="${x}" y="${y(r.charged).toFixed(1)}" width="${bw.toFixed(1)}" height="${(y(0) - y(r.charged)).toFixed(1)}" rx="${rx}" fill="var(--bat)"/>` : "";
    const dn = isNum(r.discharged) && r.discharged > 0 ? `<rect x="${x}" y="${y(0).toFixed(1)}" width="${bw.toFixed(1)}" height="${(y(-r.discharged) - y(0)).toFixed(1)}" rx="${rx}" fill="var(--bat-uit)"/>` : "";
    const hit = `<rect x="${(cx(i) - slotW / 2).toFixed(1)}" y="${T}" width="${slotW.toFixed(1)}" height="${H - T - B}" fill="transparent"><title>${slotLabel(h, i)}: geladen ${fmt[1].format(r.charged ?? 0)} · ontladen ${fmt[1].format(r.discharged ?? 0)} kWh</title></rect>`;
    return up + dn + hit;
  }).join("");
  return `<svg viewBox="0 0 ${W} ${H}" role="img">${grid}${bars}${slotTicks(h, n, cx, W, H)}</svg>`;
}

// The battery's charge level over a week, month or year: per day (per month for a year) a bar from
// the lowest to the highest level, coloured by height like the Batterij chart (socColor).
// opts.axis false: no slot labels (kwhStrip under it carries them); opts.low: a lower chart (Batterij's 30 days)
let socSeq = 0; // a gradient per picture: each has its own height
export function socRangeChart(h, ranges, width, opts = {}) {
  const axis = opts.axis !== false;
  const n = slotCount(h);
  const W = Math.max(300, Math.round(width || 600)), H = opts.low ? Math.round(Math.min(115, Math.max(100, W * 0.2))) : Math.round(Math.min(200, Math.max(150, W * 0.3)));
  const L = 38, R = 6, T = 10, B = axis ? 24 : 8;
  const y = (v) => T + (1 - v / 100) * (H - T - B);
  const slotW = (W - L - R) / n, cx = (i) => L + slotW * (i + 0.5);
  const bw = Math.max(3, Math.min(18, slotW * 0.55));
  const grid = [0, 25, 50, 75, 100].map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="g"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" class="ax">${v}%</text>`).join("");
  const every = h.bucket === "month" ? (W < 420 ? 2 : 1) : h.unit === "week" ? 1 : W < 420 ? 7 : 5;
  const ticks = !axis ? "" : slotTicks(h, n, cx, W, H);
  const off = (v) => ((1 - v / 100) * 100).toFixed(1);
  const st = (o, c) => `<stop offset="${o}%" stop-color="var(${c})"/>`;
  const grad = `<linearGradient id="hsocg${++socSeq}" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${y(100)}" y2="${y(0)}">${st(0, "--ok")}${st(off(SOC_GREEN), "--ok")}${st(off(SOC_GREEN), "--warn")}${st(off(SOC_RED), "--warn")}${st(off(SOC_RED), "--bad")}${st(100, "--bad")}</linearGradient>`;
  const bars = ranges.map((r) => {
    const i = slotOf(h, r.t, h.start);
    if (i < 0 || i >= n || !isNum(r.min) || !isNum(r.max)) return "";
    const top = y(r.max), hgt = Math.max(3, y(r.min) - top);   // a day at one level still shows a stub
    return `<rect x="${(cx(i) - bw / 2).toFixed(1)}" y="${(top - (hgt === 3 ? 1.5 : 0)).toFixed(1)}" width="${bw.toFixed(1)}" height="${hgt.toFixed(1)}" rx="${Math.min(4, bw / 3).toFixed(1)}" fill="url(#hsocg${socSeq})"><title>${slotLabel(h, i)}: ${fmt[0].format(r.min)}–${fmt[0].format(r.max)}%</title></rect>`;
  }).join("");
  return `<svg viewBox="0 0 ${W} ${H}" role="img"><defs>${grad}</defs>${grid}${bars}${ticks}</svg>`;
}

// The charge level and, under it, the cells' power (a day) or charged/discharged kWh per slot
// (app_history_soc, 078).
function histSocSvg(h, width) {
  const s = h?.soc;
  if (s?.unit === "day" && s.points?.length) return socChart(s.points, s.start, s.end, width, { axis: false }) + cellsChart(s.points, s.start, s.end, width, { strip: true });
  if (s && s.unit !== "day" && s.ranges?.length) return socRangeChart(h, s.ranges, width, { axis: false }) + kwhStrip(h, s.kwh || [], width);
  const before = s?.first && new Date(s.end) <= new Date(s.first);
  return `<p class="empty">${!s ? "—" : before ? `Geen batterijgegevens: de metingen beginnen op ${dmyTs(s.first)}.` : "Geen batterijgegevens in deze periode."}</p>`;
}
// The least height of a period chart: more where it stands beside something taller (a wide screen).
let minH = 160;
export function atLeast(h, draw) { minH = Math.max(160, h); try { return draw(); } finally { minH = 160; } }
// Bars for this period, last year's same period as a grey line with dots.
export function histChart(h, key, color, width, digits) {
  const val = (x) => (key.endsWith("_eur") ? eur(x, 2) : `${fmt[digits].format(x)} ${key === "gas_m3" ? "m³" : "kWh"}`);
  const n = slotCount(h);
  const now = new Array(n).fill(null), ly = new Array(n).fill(null);
  for (const b of h.buckets) { const i = slotOf(h, b.t, h.start); if (i >= 0 && i < n && isNum(b[key])) now[i] = b[key]; }
  for (const b of h.ly_buckets) { const i = slotOf(h, b.t, h.ly_start); if (i >= 0 && i < n && isNum(b[key])) ly[i] = b[key]; }
  const W = Math.max(300, Math.round(width || 600)), H = Math.round(Math.max(minH, Math.min(280, W * 0.34)));
  const L = 44, R = 6, T = 10, B = 24;
  const vals = [...now, ...ly].filter(isNum);
  const { step, dg, top, floor } = niceAxis(Math.min(0, ...vals), Math.max(0.1, ...vals));
  const y = (v) => T + ((top - v) / (top - floor)) * (H - T - B);
  const slotW = (W - L - R) / n, cx = (i) => L + slotW * (i + 0.5);
  const bw = Math.max(2, Math.min(28, slotW * 0.62));
  let grid = "";
  for (let v = floor; v <= top + 1e-9; v += step) grid += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="g"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" class="ax">${fmt[dg].format(v)}</text>`;
  const every = h.bucket === "month" ? (W < 420 ? 2 : 1) : h.bucket === "hour" ? (W < 420 ? 6 : 3) : h.unit === "week" ? 1 : W < 420 ? 7 : 5;
  const ticks = Array.from({ length: n }, (_, i) => i).filter((i) => h.unit === "month" ? (i === 0 || (i + 1) % every === 0) : i % every === 0)
    .map((i) => `<text x="${cx(i)}" y="${H - 6}" text-anchor="middle" class="ax">${slotLabel(h, i)}</text>`).join("");
  const bars = now.map((v, i) => isNum(v) && v !== 0 ? `<rect x="${(cx(i) - bw / 2).toFixed(1)}" y="${Math.min(y(v), y(0)).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.abs(y(0) - y(v)).toFixed(1)}" rx="${Math.min(4, bw / 3).toFixed(1)}" fill="${color}"><title>${slotLabel(h, i)}: ${val(v)}${isNum(ly[i]) ? ` (${lyName(h)} ${val(ly[i])})` : ""}</title></rect>` : "").join("");
  let line = "", dots = "";
  ly.forEach((v, i) => {
    if (!isNum(v)) return;
    line += `${line && isNum(ly[i - 1]) ? "L" : "M"}${cx(i).toFixed(1)} ${y(v).toFixed(1)}`;
    dots += `<circle cx="${cx(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="2.5" fill="var(--ref)"/>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" role="img">${grid}${bars}<path d="${line}" fill="none" stroke="var(--ref)" stroke-width="1.5" stroke-dasharray="4 3"/>${dots}${ticks}</svg>`;
}

// ---------- charts in the Historie sheets ----------
const clamp01 = (x) => (isNum(x) ? Math.min(1, Math.max(0, x)) : null);
// Values per slot of the period (rows with t, positioned like histChart); rows in one slot are summed.
function histSlots(h, rows, start, get) {
  const n = slotCount(h), out = new Array(n).fill(null);
  for (const b of rows || []) {
    const i = slotOf(h, b.t, start), v = get(b);
    if (i >= 0 && i < n && isNum(v)) out[i] = (out[i] ?? 0) + v;
  }
  return out;
}
function niceAxis(min, max) {
  if (max - min < 1e-9) max = min + 1;
  const span = max - min;
  const step = [1, 2, 2.5, 5, 10].map((f) => f * 10 ** Math.floor(Math.log10(span / 3))).find((s) => span / s <= 4) || span / 3;
  const dg = Math.min(2, (String(+step.toPrecision(6)).split(".")[1] || "").length);
  return { step, dg, top: Math.ceil(max / step - 1e-9) * step, floor: Math.floor(min / step + 1e-9) * step };
}
function slotTicks(h, n, cx, W, H) {
  const every = h.bucket === "month" ? (W < 420 ? 2 : 1) : h.bucket === "hour" ? (W < 420 ? 6 : 3) : h.unit === "week" ? 1 : W < 420 ? 7 : 5;
  return Array.from({ length: n }, (_, i) => i).filter((i) => h.unit === "month" ? (i === 0 || (i + 1) % every === 0) : i % every === 0)
    .map((i) => `<text x="${cx(i).toFixed(1)}" y="${H - 6}" text-anchor="middle" class="ax">${slotLabel(h, i)}</text>`).join("");
}
// Bars per slot, stacked (a neg series, or a negative value, goes below zero); ly: last year's same
// period as a grey dashed line with dots; mark: a dark tick per slot (e.g. the total of a stack);
// line: a series on its own axis at the right (degree days). pct: values are 0-1, axis 0-100 %.
// absAxis: labels below zero without a minus (export is an amount below the line).
// sum: the name of a stack's total in the label.
export function periodChart(h, o, width) {
  const n = slotCount(h), rows = o.rows || h.buckets, f = o.fmt;
  const series = o.bars.map((b) => histSlots(h, rows, h.start, b.get));
  const lyV = o.ly ? histSlots(h, h.ly_buckets, h.ly_start, o.ly.get) : [];
  const markV = o.mark ? histSlots(h, rows, h.start, o.mark.get) : [];
  const lineV = o.line ? histSlots(h, rows, h.start, o.line.get) : [];
  if (![...series.flat(), ...lyV, ...lineV].some(isNum)) return '<p class="empty">Geen gegevens in deze periode.</p>';
  const signed = (k, i) => { const v = series[k][i]; return isNum(v) ? (o.bars[k].neg ? -v : v) : null; };
  let max = 0, min = 0;
  for (let i = 0; i < n; i++) {
    let up = 0, dn = 0;
    o.bars.forEach((_, k) => { const v = signed(k, i); if (v > 0) up += v; else if (v < 0) dn += v; });
    max = Math.max(max, up, lyV[i] ?? 0, markV[i] ?? 0); min = Math.min(min, dn, lyV[i] ?? 0, markV[i] ?? 0);
  }
  if (o.pct) { min = 0; max = 1; }
  if (-min < max * 0.02) min = 0; // a few Wh of export doesn't earn a band below zero (as dayChart)
  const W = Math.max(300, Math.round(width || 600)), H = Math.round(Math.max(minH, Math.min(280, W * 0.34)));
  const L = 44, R = o.line ? 36 : 6, T = 10, B = 24;
  const ax = o.pct ? { step: 0.25, dg: 0, top: 1, floor: 0 } : niceAxis(min, max);
  const y = (v) => T + ((ax.top - v) / (ax.top - ax.floor)) * (H - T - B);
  const slotW = (W - L - R) / n, cx = (i) => L + slotW * (i + 0.5);
  const bw = Math.max(2, Math.min(24, slotW * 0.62));
  const f1 = (x) => x.toFixed(1);
  let grid = "";
  for (let v = ax.floor; v <= ax.top + 1e-9; v += ax.step) grid += `<line x1="${L}" x2="${W - R}" y1="${f1(y(v))}" y2="${f1(y(v))}" class="g"/><text x="${L - 6}" y="${f1(y(v) + 4)}" text-anchor="end" class="ax">${o.pct ? fmt[0].format(v * 100) + "%" : fmt[ax.dg].format(Math.abs(v) < 1e-9 ? 0 : o.absAxis ? Math.abs(v) : v)}</text>`;
  const cols = Array.from({ length: n }, (_, i) => {
    let up = 0, dn = 0;
    const rects = o.bars.map((b, k) => {
      const v = signed(k, i);
      if (!isNum(v) || Math.abs(v) < 1e-9) return "";
      const from = v > 0 ? up : dn, to = from + v;
      if (v > 0) up = to; else dn = to;
      return `<rect x="${f1(cx(i) - bw / 2)}" y="${f1(Math.min(y(from), y(to)))}" width="${f1(bw)}" height="${f1(Math.max(1, Math.abs(y(to) - y(from))))}" rx="1.5" fill="${b.color}"/>`;
    }).join("");
    const mk = isNum(markV[i]) ? `<line x1="${f1(cx(i) - bw / 2 - 2)}" x2="${f1(cx(i) + bw / 2 + 2)}" y1="${f1(y(markV[i]))}" y2="${f1(y(markV[i]))}" stroke="var(--fg)" stroke-width="2"/>` : "";
    const tip = [o.sum && series.some((s) => isNum(s[i])) ? `${o.sum} ${f(series.reduce((a, s) => a + (s[i] ?? 0), 0))}` : null, ...o.bars.map((b, k) => isNum(series[k][i]) ? `${b.label} ${f(series[k][i])}` : null),
      o.mark && isNum(markV[i]) ? `${o.mark.label} ${f(markV[i])}` : null,
      o.line && isNum(lineV[i]) ? `${o.line.label} ${o.line.fmt(lineV[i])}` : null,
      o.ly && isNum(lyV[i]) ? `${lyName(h)} ${f(lyV[i])}` : null].filter(Boolean).join(" · ");
    return tip ? `<g><title>${slotLabel(h, i)}: ${tip}</title><rect x="${f1(cx(i) - slotW / 2)}" y="${T}" width="${f1(slotW)}" height="${H - T - B}" fill="transparent"/>${rects}${mk}</g>` : "";
  }).join("");
  const path = (vals, yf) => { let d = ""; vals.forEach((v, i) => { if (isNum(v)) d += `${d && isNum(vals[i - 1]) ? "L" : "M"}${f1(cx(i))} ${f1(yf(v))}`; }); return d; };
  let ly = "";
  if (o.ly) ly = `<path d="${path(lyV, y)}" fill="none" stroke="var(--ref)" stroke-width="1.5" stroke-dasharray="4 3"/>` + lyV.map((v, i) => isNum(v) ? `<circle cx="${f1(cx(i))}" cy="${f1(y(v))}" r="2.5" fill="var(--ref)"/>` : "").join("");
  let rl = "";
  if (o.line && lineV.some(isNum)) {
    const a2 = niceAxis(0, Math.max(...lineV.filter(isNum)));
    const y2 = (v) => T + ((a2.top - v) / a2.top) * (H - T - B);
    rl = `<path d="${path(lineV, y2)}" fill="none" stroke="${o.line.color}" stroke-width="2" stroke-linejoin="round"/>` +
      lineV.map((v, i) => isNum(v) ? `<circle cx="${f1(cx(i))}" cy="${f1(y2(v))}" r="2" fill="${o.line.color}"/>` : "").join("") +
      [a2.top, a2.top / 2, 0].map((v) => `<text x="${W - R + 4}" y="${f1(y2(v) + 4)}" class="ax">${fmt[Number.isInteger(v) ? 0 : 1].format(v)}</text>`).join("");
  }
  const zero = ax.floor < 0 ? `<line x1="${L}" x2="${W - R}" y1="${f1(y(0))}" y2="${f1(y(0))}" class="g" style="stroke:var(--muted);opacity:.5"/>` : "";
  return `<svg viewBox="0 0 ${W} ${H}" role="img">${grid}${zero}${cols}${ly}${rl}${slotTicks(h, n, cx, W, H)}</svg>`;
}
// Running total through the period, against last year's same period (grey dashed): ahead or behind.
// This period's line stops at the last slot with data (a running period).
function cumulChart(h, get, color, f, width) {
  const n = slotCount(h);
  const run = (vals) => {
    let last = -1, s = 0;
    vals.forEach((v, i) => { if (isNum(v)) last = i; });
    return vals.map((v, i) => (i > last ? null : (s += isNum(v) ? v : 0)));
  };
  const now = run(histSlots(h, h.buckets, h.start, get)), ly = run(histSlots(h, h.ly_buckets, h.ly_start, get));
  if (![...now, ...ly].some(isNum)) return '<p class="empty">Geen gegevens in deze periode.</p>';
  const W = Math.max(300, Math.round(width || 600)), H = Math.round(Math.max(minH, Math.min(280, W * 0.34)));
  const L = 44, R = 6, T = 10, B = 24;
  const ax = niceAxis(0, Math.max(...[...now, ...ly].filter(isNum)));
  const y = (v) => T + ((ax.top - v) / ax.top) * (H - T - B);
  const slotW = (W - L - R) / n, cx = (i) => L + slotW * (i + 0.5);
  const f1 = (x) => x.toFixed(1);
  let grid = "";
  for (let v = 0; v <= ax.top + 1e-9; v += ax.step) grid += `<line x1="${L}" x2="${W - R}" y1="${f1(y(v))}" y2="${f1(y(v))}" class="g"/><text x="${L - 6}" y="${f1(y(v) + 4)}" text-anchor="end" class="ax">${fmt[ax.dg].format(v)}</text>`;
  const path = (vals) => { let d = ""; vals.forEach((v, i) => { if (isNum(v)) d += `${d ? "L" : "M"}${f1(cx(i))} ${f1(y(v))}`; }); return d; };
  const hits = Array.from({ length: n }, (_, i) => isNum(now[i]) || isNum(ly[i])
    ? `<rect x="${f1(cx(i) - slotW / 2)}" y="${T}" width="${f1(slotW)}" height="${H - T - B}" fill="transparent"><title>t/m ${slotLabel(h, i)}: ${isNum(now[i]) ? f(now[i]) : "—"}${isNum(ly[i]) ? ` (${lyName(h)} ${f(ly[i])})` : ""}</title></rect>` : "").join("");
  const endDot = (vals, c) => { const i = vals.map(isNum).lastIndexOf(true); return i < 0 ? "" : `<circle cx="${f1(cx(i))}" cy="${f1(y(vals[i]))}" r="3" fill="${c}"/>`; };
  return `<svg viewBox="0 0 ${W} ${H}" role="img">${grid}<path d="${path(ly)}" fill="none" stroke="var(--ref)" stroke-width="1.5" stroke-dasharray="4 3"/>${endDot(ly, "var(--ref)")}<path d="${path(now)}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round"/>${endDot(now, color)}${hits}${slotTicks(h, n, cx, W, H)}</svg>`;
}

// The chart of each Historie sheet: { legend, svg(width), heading?, note? } (heading: above a sheet's
// second chart; note: how the per-hour figures are made, shown for a day instead of the general
// per-hour line), or null when the unit has none.
const kwhF = (h) => (x) => `${fmt[h.bucket === "hour" ? 2 : 1].format(x)} kWh`;
const pctF = (x) => `${fmt[0].format(x * 100)} %`;
const selfOf = (b) => (b.consumption_kwh > 0 && isNum(b.import_kwh) ? clamp01((isNum(b.self_used_kwh) ? b.self_used_kwh : b.consumption_kwh - b.import_kwh) / b.consumption_kwh) : null);
const benutOf = (h) => { // not for the edges of the day: a few Wh say nothing
  const gmax = Math.max(0, ...(h.buckets || []).map((b) => b.generated_kwh).filter(isNum));
  return (b) => (b.generated_kwh > 0.03 * gmax && b.generated_kwh > 0 && isNum(b.export_kwh) ? clamp01((b.generated_kwh - b.export_kwh) / b.generated_kwh) : null);
};
export const HIST_CHARTS = {
  cumul: (key, color, label) => (h) => ({
    legend: `${lineLg("deze periode", color)}${dash(lyName(h))}<span>${label}, opgeteld</span>`,
    svg: (w) => cumulChart(h, (b) => b[key], color, kwhF(h), w),
  }),
  hzelfv: (h) => ({
    legend: `${sq("var(--deel)", "deel van het verbruik uit eigen zon")}`,
    svg: (w) => {
      return periodChart(h, { pct: true, fmt: pctF, bars: [{ label: "zelfvoorzienend", color: "var(--deel)", get: selfOf }] }, w);
    },
    note: "(verbruik − afgenomen) ÷ verbruik; het verbruik komt uit het gemiddelde vermogen, afgenomen uit de teller, dus bij weinig verbruik is een uur een paar procent onzeker",
  }),
  hbenut: (h) => {
    return {
      legend: `${sq("var(--deel)", "deel van de zon")}`,
      svg: (w) => {
        return periodChart(h, { pct: true, fmt: pctF, bars: [{ label: "zelf benut", color: "var(--deel)", get: benutOf(h) }] }, w);
      },
      note: "(opgewekt − teruggeleverd) ÷ opgewekt; opgewekt uit het gemiddelde vermogen, teruggeleverd uit de teller",
    };
  },
  hnet: (h) => ({
    legend: `${sq("var(--uit)", "afgenomen")}${sq("var(--eigen)", "teruggeleverd (onder de lijn)")}<span>kWh</span>`,
    svg: (w) => periodChart(h, { fmt: kwhF(h), absAxis: true, bars: [{ label: "afgenomen", color: "var(--uit)", get: (b) => b.import_kwh }, { label: "teruggeleverd", color: "var(--eigen)", neg: true, get: (b) => b.export_kwh }] }, w),
    note: "uit de tellers van de slimme meter: de stand aan het begin van het volgende uur − die aan het begin van dit uur; opgeteld gelijk aan het dagtotaal",
  }),
  hrekening: (h) => (h.bucket === "hour" ? null : {
    legend: `${sq("var(--uit)", "stroom")}${sq("var(--gas)", "gas")}${sq("var(--accent)", "vaste kosten")}${h.buckets.some((b) => b.feedin_cost_eur > 0) ? sq("var(--warn)", "terugleverkosten") : ""}${sq("var(--eigen)", "teruglevering (onder de lijn)")}<span><i class="ln" style="--c:var(--fg)"></i>totaal</span>${dash(`totaal ${lyName(h)}`)}`,
    svg: (w) => periodChart(h, { fmt: (x) => eur(x, 2), bars: [
      { label: "stroom", color: "var(--uit)", get: (b) => b.import_eur }, { label: "gas", color: "var(--gas)", get: (b) => b.gas_eur },
      { label: "vaste kosten", color: "var(--accent)", get: (b) => b.fixed_eur }, { label: "terugleverkosten", color: "var(--warn)", get: (b) => b.feedin_cost_eur },
      { label: "teruglevering", color: "var(--eigen)", neg: true, get: (b) => b.export_eur }],
      mark: { label: "totaal", get: (b) => b.net_eur }, ly: { get: (b) => b.net_eur } }, w),
  }),
  hgas: (h) => (h.bucket === "hour" ? {
    legend: `${sq("var(--gas)", "gas")}<span>m³ per uur</span>`,
    svg: (w) => periodChart(h, { fmt: (x) => `${fmt[2].format(x)} m³`, bars: [{ label: "gas", color: "var(--gas)", get: (b) => b.gas_m3 }] }, w),
    note: "uit de stand van de gasmeter (elke 5 minuten, vroeger elk half uur): de stand aan het begin van het volgende uur − die aan het begin van dit uur",
  } : {
    heading: "Gas en graaddagen",
    legend: `${sq("var(--gas)", "gas (m³, links)")}${lineLg("graaddagen (rechts)", "var(--accent)")}`,
    svg: (w) => periodChart(h, { fmt: (x) => `${fmt[1].format(x)} m³`, bars: [{ label: "gas", color: "var(--gas)", get: (b) => b.gas_m3 }],
      line: { label: "graaddagen", color: "var(--accent)", get: (b) => b.degree_days, fmt: (x) => fmt[1].format(x) } }, w),
  }),
  hgpg: (h) => {
    if (h.bucket === "hour") return null;
    const get = (b) => (b.degree_days >= 5 ? b.gas_dd_m3 / b.degree_days : null);
    return {
      heading: "Gas per graaddag",
      legend: `${sq("var(--gas)", "m³ per graaddag")}${dash(lyName(h))}<span>alleen ${h.bucket === "month" ? "maanden" : "dagen"} met minstens 5 graaddagen</span>`,
      svg: (w) => periodChart(h, { fmt: (x) => `${fmt[2].format(x)} m³`, bars: [{ label: "per graaddag", color: "var(--gas)", get }], ly: { get } }, w),
    };
  },
};
HIST_CHARTS.hopgewekt = HIST_CHARTS.cumul("generated_kwh", "var(--zon)", "kWh opgewekt");
HIST_CHARTS.hverbruik = HIST_CHARTS.cumul("consumption_kwh", "var(--huis)", "kWh verbruikt");
// The car: kWh per day (per month for a year) and place, from app_history_car's buckets. Only the places
// chosen in the legend: its colours are buttons (#hist-places), this is the line after them.
const PLACES = [
  { id: "home", label: "thuis", color: "var(--huis)", get: (b) => b.home_kwh }, { id: "work", label: "werk", color: "var(--deel)", get: (b) => b.work_kwh },
  { id: "public", label: "onderweg", color: "var(--accent)", get: (b) => b.public_kwh }];
const carPlaces = () => PLACES.filter((p) => state.hist.places.has(p.id));
function carChart(h) {
  const c = h?.car;
  if (!c || h.bucket === "hour" || !c.buckets) return null;
  return {
    legend: "<span>kWh, op de dag waarop de laadbeurt begon</span>",
    svg: (w) => periodChart(h, { rows: c.buckets, fmt: (x) => `${fmt[1].format(x)} kWh`, bars: carPlaces() }, w),
  };
}
// kWh of the chosen places in one bucket, and in a list of totals per place
const carKwh = (b) => { const v = carPlaces().map((p) => p.get(b)).filter(isNum); return v.length ? v.reduce((x, y) => x + y, 0) : null; };
const carSum = (list) => (list || []).filter((p) => state.hist.places.has(p.kind)).reduce((a, p) => a + (p.kwh ?? 0), 0);
// Home sessions arrive in batches: are the ones of this period (partly) missing from what is shown?
const carLate = (c) => state.hist.places.has("home") && carHome(c) !== "ok";
// A sheet's chart number i, drawn by sheets.js once the sheet is open.
export const histChartBlock = (c, i) => `${c.heading ? `<h3 class="sub">${c.heading}</h3>` : ""}<div class="chart" data-hschart="${i}"></div><p class="legend">${c.legend}</p>`;

// ---------- the screen ----------
// Everything the chart can show, in the order of the rows. total and get read a totals object; f formats
// it; sheet is its pop-up; chart(h, width) its picture, legend the line under it.
// title: the name above the chart, when the row's says more.
// In Meer waarden: rows and get(h) its values per slot (default: buckets[key]), cc its colour there when its own
// is another row's too, ring open dots (colours that a colour-blind eye mixes up), daily: no figures per hour.
// fine: small amounts (a plug) with two decimals
const amount = (x, u, fine) => (!isNum(x) ? "—" : `${fmt[Math.abs(x) >= 100 ? 0 : fine && Math.abs(x) < 10 ? 2 : 1].format(x)} ${u}`);
const perBucket = (key, color) => ({
  svg: (h, w) => histChart(h, key, color, w, key === "gas_m3" || h.bucket === "hour" ? 2 : 1),
  legend: (h) => `${sq(color, "deze periode")}${h.ly_buckets.some((b) => isNum(b[key])) ? dash(lyName(h)) : ""}`, // a day has it for sun and use only
});
const fromSheet = (key) => ({ svg: (h, w) => HIST_CHARTS[key](h).svg(w), legend: (h) => HIST_CHARTS[key](h).legend });
const MEASURES = [
  { id: "use", name: "Verbruik", c: "--huis", key: "consumption_kwh", u: "kWh", sheet: "hverbruik", ...perBucket("consumption_kwh", "var(--huis)") },
  { id: "sun", name: "Opgewekt", c: "--zon", key: "generated_kwh", u: "kWh", sheet: "hopgewekt", ...perBucket("generated_kwh", "var(--zon)") },
  { id: "imp", name: "Afgenomen", c: "--uit", key: "import_kwh", u: "kWh", sheet: "hnet", ...fromSheet("hnet") },
  { id: "gas", name: "Gas", c: "--gas", key: "gas_m3", u: "m³", sheet: "hgas", ...perBucket("gas_m3", "var(--gas)") },
  { id: "bat", name: "Batterij geladen", more: "de batterij", c: "--bat", u: "kWh", sheet: "hbatterij", rows: (h) => h.soc?.kwh || [], get: () => (b) => b.charged, daily: true, // per hour only its power is known, which adds up to more than its counter
    total: (h) => h.battery?.charged_kwh, svg: (h, w) => histSocSvg(h, w),
    legend: (h) => (h.soc?.ranges?.length || h.soc?.points?.length ? `${sq("var(--bat)", "laden")}${sq("var(--bat-uit)", "ontladen")}<span>${h.unit === "day" ? "kW" : "kWh"}</span>` : "") },
  { id: "ben", name: "Zelf benut", c: "--deel", key: "self_consumption", u: "%", sheet: "hbenut", get: benutOf, ...fromSheet("hbenut") },
  { id: "self", name: "Zelfvoorzienend", c: "--deel", key: "self_sufficiency", u: "%", sheet: "hzelfv", get: () => selfOf, cc: "#3a5bd9", ...fromSheet("hzelfv") },
  { id: "cost", name: "Kosten", c: "--accent", key: "net_eur", u: "€", sheet: "hrekening", daily: true, ...perBucket("net_eur", "var(--accent)") },
  { id: "car", title: "Auto geladen", get name() { const l = carPlaces(); return `Auto geladen${l.length < PLACES.length ? `, ${l.map((p) => p.label).join(" en ")}` : ""}`; }, more: "de auto", c: "--huis", u: "kWh", sheet: "hauto", hidden: (h) => h.unit === "day", cc: "var(--eigen)", ring: true,
    rows: (h) => h.car?.buckets || [], get: () => carKwh,
    total: (h) => (!h.car || carNoData(h.car) || (carPlaces().every((p) => p.id === "home") && carHome(h.car) === "none") ? null : carSum(h.car.places)), // not in yet is not 0 kWh
    ly: (h) => (carLy(h.car) && !carLate(h.car) ? carSum(h.car.ly_places) : null),
    svg: (h, w) => carChart(h)?.svg(w) ?? '<p class="empty">Geen gegevens in deze periode.</p>', legend: (h) => carChart(h)?.legend ?? "" },
];
// ---------- Stekkers: the plugs' own rows (h.plugs: app_history_plugs, 083) ----------
// The period as one plug's ("" = all together), so everything that draws or compares a period works for a plug.
export function plugPeriod(h, name) {
  const get = (b) => (name ? b.kwh[name] : Object.values(b.kwh).reduce((x, y) => x + y, 0)), flat = (l) => (l || []).map((b) => ({ t: b.t, kwh: get(b) }));
  const x = h.plugs, p = (name ? x?.plugs.find((q) => q.name === name) : x?.all) || {};
  const one = { ...h, fine: true, buckets: flat(x?.buckets), ly_buckets: flat(x?.ly_buckets), totals: p, ly_totals: { kwh: p.ly_kwh } };
  // together: a year in which one of the plugs wasn't measured would look like a drop
  if (!name) one.whole = +(x?.plugs || []).filter((q) => isNum(q.kwh)).every((q) => isNum(q.ly_kwh) && lyWhole(plugPeriod(h, q.name), "kwh"));
  return one;
}
// Its colour follows the order in which the plugs were first seen, whatever the rows' order.
export const plugColor = (h, name) => { const i = (h?.plugs?.plugs || []).findIndex((p) => p.name === name); return i >= 0 && i < 5 ? `--p${i + 1}` : "--muted"; };
const plugEmpty = (h) => {
  const x = h.plugs, end = new Date(h.end);
  if (!x?.first) return "Geen gegevens over de stekkers.";
  if (end <= new Date(x.first)) return `Geen gegevens: de stekkers worden gemeten sinds ${dmyTs(x.first)}.`;
  return h.bucket === "hour" && isNum(x.all?.kwh) && x.first_hour && end <= new Date(x.first_hour) ? `Per uur zijn er metingen sinds ${dmyTs(x.first_hour)}.` : "Geen gegevens in deze periode.";
};
function plugMeasures(h) {
  const names = (h.plugs?.plugs || []).map((p) => p.name).sort((a, b) => plugLabel(a).localeCompare(plugLabel(b)));
  const row = (name) => {
    const x = plugPeriod(h, name);
    return { key: "kwh", u: "kWh", fine: true, plug: true, rows: () => x.buckets, total: () => x.totals.kwh, lyAny: () => x.ly_totals.kwh, ly: () => (lyWhole(x, "kwh") ? x.ly_totals.kwh : null), period: x };
  };
  const all = row(""), draw = (m, svg) => (h2, w) => (m.period.buckets.length ? svg(w) : `<p class="empty">${plugEmpty(h)}</p>`);
  const stack = (w) => periodChart({ ...h, buckets: h.plugs.buckets, ly_buckets: h.plugs.ly_buckets }, { fmt: (x) => amount(x, "kWh", true), sum: "samen",
    bars: names.map((n) => ({ label: plugLabel(n), color: `var(${plugColor(h, n)})`, get: (b) => b.kwh[n] })),
    ly: all.period.whole ? { get: (b) => Object.values(b.kwh).reduce((x, y) => x + y, 0) } : null }, w);
  return [{ id: "all", name: "Samen", more: "alle stekkers", c: "--fg", sheet: "hplugs", lines: true, ...all, svg: draw(all, stack),
    legend: () => (all.period.buckets.length ? names.map((n) => sq(`var(${plugColor(h, n)})`, esc(plugLabel(n)))).join("") + (all.period.whole && all.period.ly_buckets.length ? dash(lyName(h)) : "") : "") },
  ...names.map((n) => {
    const m = row(n), c = plugColor(h, n);
    return { id: `p:${n}`, name: plugLabel(n), more: plugLabel(n), c, sheet: `hplug:${n}`, ...m, svg: draw(m, (w) => histChart(m.period, "kwh", `var(${c})`, w, h.bucket === "month" ? 1 : 2)),
      legend: () => (m.period.buckets.length ? `${sq(`var(${c})`, "deze periode")}${m.period.ly_buckets.some((b) => isNum(b.kwh)) ? dash(lyName(h)) : ""}` : "") };
  })];
}
const measures = (h) => (state.hist.what === "plugs" ? plugMeasures(h) : MEASURES);
const totalOf = (m, h) => (m.total ? m.total(h) : h.totals?.[m.key]) ?? null;
const lastYearOf = (m, h) => (m.ly ? m.ly(h) : m.key && lyWhole(h, m.key) ? h.ly_totals?.[m.key] : null) ?? null;
const show = (m, x) => (m.u === "%" ? (isNum(x) ? pctF(x) : "—") : m.u === "€" ? eur(x, Math.abs(x) >= 100 ? 0 : 2) : amount(x, m.u, m.fine));
// "+5 %" (or "−3 pt" for a share) against the same days last year
function change(m, a, b) {
  if (!isNum(a) || !isNum(b)) return "";
  const n = Math.round(m.u === "%" ? (a - b) * 100 : Math.abs(b) > 0.05 && b > 0 ? (a / b - 1) * 100 : NaN);
  return Number.isNaN(n) ? "" : `${n > 0 ? "+" : n < 0 ? "−" : ""}${fmt[0].format(Math.abs(n))} ${m.u === "%" ? "pt" : "%"}`;
}
// The line under the value: the change, against what, and the one thing the number doesn't say by itself.
function compareLine(m, h, a, b) {
  const d = change(m, a, b), T = h.totals || {}, year = lyName(h), some = isNum(m.lyAny ? m.lyAny(h) : h.ly_totals?.[m.key]);
  const against = h.running && h.unit === "day" ? `tegen heel die dag in ${year}` : h.running ? `tegen ${year} tot dezelfde dag` : `tegen ${year}`;
  const parts = [!isNum(a) ? "geen gegevens in deze periode" : d ? `${d} ${against}` : isNum(b) ? `${year}: ${show(m, b)}` : some ? `${year} is niet compleet` : `geen gegevens van ${year}`];
  if (m.id === "imp" && isNum(T.export_kwh)) parts.push(`teruggeleverd ${amount(T.export_kwh, "kWh")}`);
  if (m.plug && isNum(a) && T.consumption_kwh > 0) parts.push(`${fmt[0].format((a / T.consumption_kwh) * 100)} % van het huis`);
  if (m.id === "bat" && h.battery) return `ontladen ${amount(h.battery.discharged_kwh, "kWh")}`;
  if (m.id === "car" && h.car?.last_home && !carNoData(h.car) && carLate(h.car)) return `thuisladen staat erin tot ${dmyTs(h.car.last_home)}`;
  return parts.join(" · ");
}

// ---------- Meer waarden: the chosen rows under each other, one strip per unit on the same time axis ----------
const UNITS = ["kWh", "%", "m³", "€"];
const colorOf = (m) => (state.hist.picks && m.cc) || `var(${m.c})`;
function compareHtml(h, chosen, width) {
  const n = slotCount(h), noHour = (m) => m.daily && h.bucket === "hour";
  const vals = new Map(chosen.map((m) => [m, noHour(m) ? [] : histSlots(h, m.rows ? m.rows(h) : h.buckets, h.start, m.get ? m.get(h) : (b) => b[m.key])]));
  const any = Array.from({ length: n }, (_, i) => chosen.some((m) => isNum(vals.get(m)[i]))); // the same slots in every strip, so the label reads them all
  const strips = UNITS.map((u) => [u, chosen.filter((m) => m.u === u && !noHour(m))]).filter(([, l]) => l.length), without = chosen.filter(noHour);
  const W = Math.max(300, Math.round(width || 600)), H = ([280, 200, 160, 135][strips.length - 1] ?? 0) - (W < 420 ? 30 : 0);
  return strips.map(([u, list], k) => {
    const legend = `<p class="legend">${list.map((m) => (list.length === 1 ? sq(colorOf(m), m.name) : m.ring ? `<span><i class="ring" style="--c:${colorOf(m)}"></i>${m.name}</span>` : lineLg(m.name, colorOf(m)))).join("")}<span>${u} per ${{ hour: "uur", day: "dag", month: "maand" }[h.bucket]}</span></p>`;
    if (!list.some((m) => vals.get(m).some(isNum))) return `${legend}<p class="empty">${list[0].plug ? plugEmpty(h) : "Geen gegevens in deze periode."}</p>`;
    return legend + compareStrip(h, u, list.map((m) => ({ m, v: vals.get(m) })), any, W, H, k === strips.length - 1);
  }).join("") + without.map((m) => `<p class="empty">${m.name}: alleen per dag, niet per uur.</p>`).join("");
}
// One row in a strip: bars, as on its own. More: a line each (dots, so a lone day shows too).
function compareStrip(h, u, list, any, W, H, axis) {
  const n = any.length, L = 44, R = 6, T = 8, B = axis ? 24 : 8, f1 = (x) => x.toFixed(1), all = list.flatMap((s) => s.v).filter(isNum);
  const ax = u === "%" ? { step: 0.5, dg: 0, top: 1, floor: 0 } : niceAxis(Math.min(0, ...all), Math.max(0.1, ...all));
  const y = (v) => T + ((ax.top - v) / (ax.top - ax.floor)) * (H - T - B), slotW = (W - L - R) / n, cx = (i) => L + slotW * (i + 0.5);
  const text = (x) => (!isNum(x) ? "—" : u === "%" ? pctF(x) : u === "€" ? eur(x, 2) : `${fmt[h.bucket === "hour" || (list[0].m.fine && h.bucket !== "month") ? 2 : 1].format(x)} ${u}`);
  let grid = "";
  for (let v = ax.floor; v <= ax.top + 1e-9; v += ax.step) grid += `<line x1="${L}" x2="${W - R}" y1="${f1(y(v))}" y2="${f1(y(v))}" class="g"/><text x="${L - 6}" y="${f1(y(v) + 4)}" text-anchor="end" class="ax">${u === "%" ? `${fmt[0].format(v * 100)}%` : fmt[ax.dg].format(v)}</text>`;
  const bw = Math.max(2, Math.min(24, slotW * 0.62)), r = slotW < 14 ? 2 : 3;
  const marks = list.map(({ m, v }) => {
    const c = colorOf(m);
    if (list.length === 1) return v.map((x, i) => (isNum(x) && x !== 0 ? `<rect x="${f1(cx(i) - bw / 2)}" y="${f1(Math.min(y(x), y(0)))}" width="${f1(bw)}" height="${f1(Math.max(1, Math.abs(y(0) - y(x))))}" rx="${f1(Math.min(4, bw / 3))}" fill="${c}"/>` : "")).join("");
    let d = "";
    v.forEach((x, i) => { if (isNum(x)) d += `${isNum(v[i - 1]) ? "L" : "M"}${f1(cx(i))} ${f1(y(x))}`; });
    return `<path d="${d}" fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round"/>${v.map((x, i) => (isNum(x) ? `<circle cx="${f1(cx(i))}" cy="${f1(y(x))}" r="${m.ring ? r + 1 : r}" ${m.ring ? `fill="var(--card)" stroke="${c}" stroke-width="2"` : `fill="${c}"`}/>` : "")).join("")}`;
  }).join("");
  const hits = any.map((on, i) => (on ? `<rect x="${f1(cx(i) - slotW / 2)}" y="${T}" width="${f1(slotW)}" height="${H - T - B}" fill="transparent"><title>${slotLabel(h, i)}: ${list.map(({ m, v }) => `${m.name} ${text(v[i])}`).join(" · ")}</title></rect>` : "")).join("");
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${list.map(({ m }) => m.name).join(", ")}">${grid}${marks}${hits}${axis ? slotTicks(h, n, cx, W, H) : ""}</svg>`;
}

const chosenRow = () => state.hist[state.hist.what === "plugs" ? "plug" : "measure"];
const chooseRow = (id) => { state.hist[state.hist.what === "plugs" ? "plug" : "measure"] = id; };
export function renderHistory() {
  const h = state.hist.data;
  $$("[data-hunit]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.hunit === state.hist.unit));
  $$("[data-hwhat]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.hwhat === state.hist.what));
  $("#hist-label").textContent = h ? histLabel(h) : "Laden…";
  $("#hist-next").disabled = !h || histShift(h, 1) > todayIso();
  $("#hist-prev").disabled = !h || (h.first_day && new Date(h.start) <= new Date(h.first_day));
  if (!h) return;
  const vs = $("#hist-vs"), p0 = ymd(h.start), y0 = yearOf(h.unit, p0);
  const years = yearsBack(h.unit, p0, h.first_day).map((n) => `<option>${y0 - n}</option>`).join("");
  if (vs.shownHtml !== years) { vs.innerHTML = years; vs.shownHtml = years; } // left alone while it is open
  vs.value = lyName(h);
  const shown = measures(h).filter((m) => !m.hidden?.(h));
  const cur = shown.find((m) => m.id === chosenRow()) || shown[0]; // a day has no car: show the first row, keep the choice
  const a = totalOf(cur, h), b = lastYearOf(cur, h);
  const picks = state.hist.picks, chosen = picks && shown.filter((m) => picks.has(m.id));
  if (chosen && !chosen.length) chosen.push(cur); // only the car was chosen, and this is a day
  $("#hist-cmp").textContent = picks ? "Klaar" : "Meer waarden";
  for (const el of [$("#hist-card"), $("[data-hrows]")]) el.classList.toggle("multi", !!picks);
  $("#hist-more").hidden = $("#hist-about").hidden = !!picks;
  setV("h-name", picks ? "Meer waarden" : cur.title || cur.name); // the car's places are in its legend
  setV("h-val", show(cur, a).replace(/^([\d.,]+) (.+)$/, "$1<small>$2</small>"));
  setV("h-cmp", !picks ? compareLine(cur, h, a, b) : chosen.length < 2 ? "Kies in de lijst wat je erbij wilt zien." : "");
  setV("h-more", `Meer over ${cur.more || cur.name.toLowerCase()}`);
  $("#hist-more").dataset.sheet = $("#hist-part").dataset.part = cur.sheet; // a phone opens the details, a wide screen has them under the chart
  $("#hist-places").hidden = !!picks || cur.id !== "car";
  $$("[data-hplace]").forEach((b) => b.setAttribute("aria-pressed", state.hist.places.has(b.dataset.hplace)));
  const box = $("[data-hchart]"), hourCost = cur.id === "cost" && h.bucket === "hour";
  box.classList.toggle("lines", !!picks || !!cur.lines); // its label: a line per value, beside the finger (touch.js)
  box.innerHTML = picks ? compareHtml(h, chosen, box.clientWidth) : hourCost ? '<p class="empty">Kosten zijn er per dag, niet per uur.</p>' : atLeast(wide.matches ? 250 : 0, () => cur.svg(h, box.clientWidth));
  setV("h-legend", picks || hourCost ? "" : cur.legend(h));
  // a day that isn't over has only last year's whole day to compare with: the line under the big value says so, a bare % can't
  const partDay = h.running && h.unit === "day";
  const rows = $("[data-hrows]"), html = shown.map((m) => `<button type="button" class="row" data-hm="${esc(m.id)}" aria-pressed="${chosen ? chosen.includes(m) : m === cur}" style="--c:${colorOf(m)}"><i class="dot"></i><span class="l">${esc(m.name)}</span><b>${show(m, totalOf(m, h))}</b>${partDay ? "" : `<span class="d">${change(m, totalOf(m, h), lastYearOf(m, h))}</span>`}</button>`).join("");
  if (rows.shownHtml !== html) {
    const focus = rows.contains(document.activeElement) ? document.activeElement.dataset.hm : null;
    rows.innerHTML = html; rows.shownHtml = html;
    if (focus) $(`[data-hm="${CSS.escape(focus)}"]`, rows)?.focus({ preventScroll: true });
  }
}

// The car (not for a day: sessions run across midnight).
// The other year counts only when (nearly) all of it lies after the first session; before that "—", not 0 kWh.
export const carLy = (c) => !!c && !!c.first && new Date(c.first) - new Date(c.ly_start) <= (new Date(c.ly_compare_end) - new Date(c.ly_start)) * 0.1;
// "none": the period starts after the newest imported home session; "part": it runs past it.
export function carHome(c) {
  if (!c?.last_home) return "none";
  const after = new Date(c.last_home).getTime() + 86400000;
  if (new Date(c.start).getTime() > after) return "none";
  return new Date(c.end).getTime() > after && after < Date.now() ? "part" : "ok";
}
export const carNoData = (c) => (c?.first && new Date(c.end) <= new Date(c.first) ? `—: laadgegevens beginnen ${dmyTs(c.first)}` : "");
// The battery in this period (app_history.battery = battery_loss(), 077): no last year, it is new.
// Days counted from the later of the period's start and the first battery reading, up to now.
export function histBatteryDays(h) {
  const b = h?.battery;
  if (!b) return 0;
  const from = Math.max(new Date(h.start).getTime(), new Date(b.first_time).getTime()), to = Math.min(new Date(h.end).getTime(), Date.now());
  return Math.max(0, (to - from) / 86400000);
}

// The chosen year for a period, in years back; last year when the choice isn't earlier or has no data.
function backFor(unit, date) {
  const day = date.split("-").map(Number), n = yearOf(unit, day) - (state.hist.vs ?? 0);
  return state.hist.vs && yearsBack(unit, day, state.hist.data?.first_day).includes(n) ? n : 1;
}
let histSeq = 0;
export async function fetchHistory() {
  const seq = ++histSeq;
  if (state.hist.onToday) state.hist.anchor = todayIso(); // an app left open past midnight moves to the new day
  const date = state.hist.anchor || todayIso(), back = backFor(state.hist.unit, date), q = new URLSearchParams({ unit: state.hist.unit, date, back });
  try {
    const r = await fetch(`/api/history?${q}`, { cache: "no-store", credentials: "same-origin" });
    // the running period (the one holding today) follows the date; a past one stays put
    if (r.ok && seq === histSeq) { const j = await r.json(); if (j.data) { state.hist.data = { ...j.data, back }; state.hist.onToday = !!j.data.running; } }
  } catch { /* offline: keep what we have */ }
  if (seq === histSeq) { renderHistory(); refreshSheet(); prefetchPrevHistory(); }
}
// Ask the server for the period before the shown one, so "vorige" answers from its cache (an uncached
// period costs ~0.1 s of SQL). Once per shown period, not on the running period's minute refresh, and
// not before the first day of data. The answer is not used here; the server keeps it 5 minutes.
let histPrefetched = "";
function prefetchPrevHistory() {
  const h = state.hist.data;
  if (!h || new Date(h.start) <= new Date(h.first_day)) return;
  const date = histShift(h, -1), back = backFor(h.unit, date), key = `${h.unit} ${h.start} ${back}`;
  if (key === histPrefetched) return;
  histPrefetched = key;
  const q = new URLSearchParams({ unit: h.unit, date, back });
  fetch(`/api/history?${q}`, { cache: "no-store", credentials: "same-origin" }).catch(() => {});
}
$("#hist-vs").addEventListener("change", (e) => {
  const y = Number(e.target.value), h = state.hist.data;
  state.hist.vs = y === yearOf(h.unit, ymd(h.start)) - 1 ? null : y; // last year moves along with the period, another year stays
  hideTip(); fetchHistory();
});
// Huis or Stekkers: each keeps its own row; the period, the year and Meer waarden stay as they are.
function setWhat(what) {
  state.hist.what = what;
  if (state.hist.picks) state.hist.picks = new Set([chosenRow()]);
  hideTip(); renderHistory(); refreshSheet();
}
function histGo(anchor) { state.hist.anchor = anchor; state.hist.onToday = anchor === todayIso(); fetchHistory(); }
document.addEventListener("click", (e) => {
  const w = e.target.closest("[data-hwhat]"), to = e.target.closest("a[data-hplug]"); // a link to Historie, with this plug
  if (w) { setWhat(w.dataset.hwhat); return; }
  if (to) { state.hist.plug = to.dataset.hplug; state.hist.picks = null; setWhat("plugs"); return; }
  const u = e.target.closest("[data-hunit]");
  if (u) { state.hist.unit = u.dataset.hunit; state.hist.anchor = todayIso(); state.hist.onToday = true; fetchHistory(); return; }
  const place = e.target.closest("[data-hplace]");
  if (place) {
    const p = state.hist.places, id = place.dataset.hplace;
    if (!p.delete(id)) p.add(id);
    if (!p.size) p.add(id); // one stays
    hideTip(); renderHistory();
    return;
  }
  const m = e.target.closest("[data-hm]");
  if (m && state.hist.picks) {
    const p = state.hist.picks, id = m.dataset.hm, y = m.getBoundingClientRect().top;
    if (!p.delete(id)) p.add(id);
    if (!p.size) p.add(id); // one stays
    hideTip(); renderHistory();
    // on a phone the rows are under the chart, which grows or shrinks: keep this one under the finger
    scrollBy(0, $(`[data-hm="${CSS.escape(id)}"]`).getBoundingClientRect().top - y);
    return;
  }
  if (e.target.closest("#hist-cmp") && state.hist.data) {
    const p = state.hist.picks;
    if (p && !p.has(chosenRow())) chooseRow(measures(state.hist.data).find((x) => p.has(x.id)).id);
    state.hist.picks = p ? null : new Set([chosenRow()]);
    hideTip(); renderHistory(); refreshSheet();
    return;
  }
  if (m) {
    chooseRow(m.dataset.hm); hideTip(); renderHistory(); refreshSheet();
    // on a phone the rows can be below the chart they change: bring it back into view
    const card = $("#hist-card");
    if (card.getBoundingClientRect().top < 0) card.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    return;
  }
  if (e.target.closest("#hist-prev") && state.hist.data) histGo(histShift(state.hist.data, -1));
  if (e.target.closest("#hist-next") && state.hist.data) histGo(histShift(state.hist.data, 1));
});
