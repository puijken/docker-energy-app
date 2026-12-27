// One subject = one maker, shown as a pop-up or as (part of) a page; all built the same way:
//   title · the value · one short line · the chart · a few facts · "Hoe berekend"
// A maker returns { t, v, s, body, facts, more, how, link, after }:
//   t title, v the value, s the line under it, body the chart (chart: one that may stand beside the rest), facts [[label, value]], more HTML under the
//   facts, how [text or [label, text]] (method, caveats, source), link a Grafana link's key or a URL,
//   after(el) draws the charts inside el.
// A subject looks the same wherever it is opened from; "kosten:maand" passes "maand" to the maker.
// Pop-up: any [data-sheet="key"]. Page: a [data-part="key"] element in index.html, filled by refreshParts();
// data-brief there shows only the value and the chart, data-split puts the chart beside the facts,
// data-open shows a folded list unfolded.

import { $, $$, clock, esc, eur, fmt, hm, isNum, kwh, num, pct, plain, power, state, todayData, todaySavings, TZ, unit, viaBattery, wide } from "./util.js";
import { approx, plugLabel, sources, warnings, weekday } from "./home.js";
import { atLeast, carHome, carLy, carNoData, HIST_CHARTS, histBatteryDays, histChartBlock, histLabel, lyName, lyWhole, periodChart, plugColor, plugPeriod } from "./history.js";
import { backgroundSources, backgroundWarnings, CHEV, batteryDaysSvg, cellsChart, contractKey, contractPrices, dmy, dmyTs, eur0, fetchMoney, monthChart,
  nightChart, price, socChart, watt, yearKwh } from "./screens.js";
import { chartBlock, dash, drawChart, dayChart, lineLg, maybeFetchDetail, maybeFetchSolar, minHeight,
  outdoorPoints, outdoorRange, peakHour, solarChart, sq, stringsInfo, yesterdaySoFar } from "./detail.js";
import { hideTip } from "./touch.js";

// ---------- building blocks ----------
const kwh0 = (x) => (isNum(x) ? `${fmt[0].format(x)} kWh` : "—");
const share = (a, b) => (isNum(a) && isNum(b) && b > 0 ? `${fmt[0].format((a / b) * 100)} %` : "—");
// money coming in: a minus, but never "−€ 0,00"
const credit = (x, d = 2) => eur(isNum(x) && Math.abs(x) >= 0.5 * 10 ** -d ? -x : x, d);
const signed = (x, u) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${fmt[0].format(Math.abs(x))}${u}`;
const legend = (...parts) => `<p class="legend">${parts.filter(Boolean).join("")}</p>`;
// Horizontal bars for a split: [[label, value, colour]]; a negative value is money or energy the other way.
const hbars = (list, f) => {
  const max = Math.max(...list.map(([, v]) => Math.abs(v ?? 0)), 1e-9);
  return `<div class="hbars">${list.map(([l, v, c]) => `<span>${l}</span><i style="--c:${c};width:${isNum(v) ? ((Math.abs(v) / max) * 100).toFixed(1) : 0}%"></i><b>${f(v)}</b>`).join("")}</div>`;
};
const BAT_LEGEND = legend(sq("var(--bat)", "laden (boven)"), sq("var(--bat-uit)", "ontladen (onder)"));
// The weather station's name comes from the server's WEATHER_STATION (site-specific, kept out of this
// public repo); without it the texts say "het meetstation".
const station = () => (state.config.weatherStation ? `meetstation ${esc(state.config.weatherStation)}` : "het meetstation");
const liveNote = () => {
  const d = state.live?.data;
  return d?.flow_time ? `Nu: de meting van ${clock(d.flow_time)}, elke ${fmt[0].format(state.config.liveInterval)} s nieuw.` : "Nu: geen meting in de laatste 5 minuten, daarom “—”.";
};
const ESTIMATE = "Zonder batterij = het verbruik min de zon zoals je vorige omvormer die had geleverd (gemeten rendement). Dat is de enige aanname, daarom “≈”.";
const SALDEREN = "Tot en met 2026 met salderen per afrekenperiode. De vaste terugleverkosten per dag zitten er dan niet in: die liggen pas bij de jaarafrekening vast.";
const FEEDIN = "Zonder salderen: teruglevering levert de terugleververgoeding op en kost terugleverkosten per kWh.";

// Money figures belong to Geld, which keeps them fresh; a pop-up on another screen reads them itself, at
// most once a minute.
const asked = {};
function ask(screen, fetcher) {
  if (location.hash === `#${screen}` || Date.now() - (asked[screen] || 0) < 60000) return;
  asked[screen] = Date.now();
  fetcher();
}

const SHEETS = {
  // the method behind a part of a wide page
  how(key) { const p = make(key); return p?.how && { t: `${p.t}: hoe berekend`, html: `<div class="how">${howText(p.how, p.link)}</div>` }; },
  // ---------- today ----------
  zon() {
    const d = state.live?.data, t = todayData(), day = state.solar?.data || null, f = state.today?.forecast;
    maybeFetchSolar();
    const info = stringsInfo(day);
    const to = [["huis", d?.flow_sun_house_w], ["batterij", d?.flow_sun_bat_w], ["net", d?.flow_sun_grid_w]].filter(([, w]) => w >= 10);
    return { t: "Zon vandaag", v: kwh(t?.generated_kwh),
      s: d?.flow_time ? `nu ${plain(power(d.solar_w))}${to.length ? ` naar ${to.length === 1 ? to[0][0] : to.map(([n, w]) => `${n} ${plain(power(w))}`).join(", ")}` : ""}` : "",
      body: `${info.lines}<div class="chart" data-solar-chart></div>${day ? info.legend : ""}`,
      facts: [
        ["Zelf benut", t && isNum(t.self_consumption) ? plain(pct(t.self_consumption)) : "—"],
        ["Nog verwacht vandaag", plain(approx(f?.rest_today_kwh))],
      ],
      how: [
        "Opgewekt is het zonvermogen dat de batterij meldt, opgeteld sinds 00:00. Zelf benut is alles wat niet naar het net ging.",
        info.table,
        "Per string is spanning × stroom, vóór het omzetten. Opgeteld komt dat een paar procent lager uit dan Opgewekt.",
        "Lage spanning: onder 150 V terwijl er stroom loopt. Een string werkt normaal op 250–300 V en levert dan minder dan hij kan.",
        "Leveren zon en batterij tegelijk aan het huis, dan is de verdeling geschat naar verhouding.",
        liveNote(),
      ], link: "day", after: (el) => {
        const box = $("[data-solar-chart]", el);
        if (box) box.innerHTML = solarChart(day, box.clientWidth, minHeight(el));
      } };
  },
  benut() {
    const t = todayData(), gen = t?.generated_kwh, out = t?.export_kwh, ok = isNum(gen) && isNum(out) && gen > 0;
    const bat = ok ? Math.min(gen, Math.max(0, (t.battery_charged_kwh ?? 0) - (t.battery_in_kwh ?? 0))) : null, house = ok ? Math.max(0, gen - bat - out) : null;
    return { t: "Zelf benut vandaag", v: pct(t?.self_consumption), s: isNum(gen) ? `van ${num(gen)} kWh zon` : "nog geen zon vandaag",
      body: ok ? hbars([["Naar het huis", house, "var(--huis)"], ["Naar de batterij", bat, "var(--bat)"], ["Naar het net", out, "var(--eigen)"]], (v) => `${num(v)} kWh`) : "",
      how: [
        "Zelf benut is alles wat niet naar het net ging: (opgewekt − teruggeleverd) ÷ opgewekt.",
        "Naar de batterij is wat er in de cellen ging, zonder wat uit het stopcontact kwam. Naar het huis is de rest, met het verlies bij omzetten erin.",
        "De tellers van de batterij lopen in stappen van 0,1 kWh.",
      ], link: "day" };
  },
  huis() {
    const d = state.live?.data, x = state.detail?.data, t = todayData();
    maybeFetchDetail();
    // today so far from the same hourly figures as yesterday (the counters' day total runs ~1 % higher)
    const y = yesterdaySoFar(x?.hours), now = (x?.hours || []).reduce((a, h) => (isNum(h.house_kwh) ? (a ?? 0) + h.house_kwh : a), null);
    const plugs = x?.plugs || [], sum = plugs.reduce((a, p) => a + (isNum(p.today_kwh) ? p.today_kwh : 0), 0);
    return { t: "Verbruik vandaag", v: kwh(t?.consumption_kwh), s: d?.flow_time ? `nu ${plain(power(Math.max(0, d.house_w)))}` : "",
      body: chartBlock("huis", legend(sq("var(--huis)", "vandaag"), dash("gisteren"), "<span>kWh per uur</span>")),
      facts: [
        ["Tegen gisteren, zelfde tijd", isNum(y) && isNum(now) && y > 0 ? signed((now / y - 1) * 100, " %") : "—"],
        ["Vannacht gemiddeld", x?.night ? `${fmt[0].format(x.night.w)} W${x.night.car ? ", auto laadde" : ""}` : "—"],
        ["Waarvan stekkers", plugs.length ? `${num(sum)} kWh` : "—"],
      ],
      how: [
        "Afgenomen − teruggeleverd + uit de batterij − batterij uit het stopcontact. Auto en stekkers zitten erin.",
        t && isNum(t.consumption_kwh) && `Vandaag: ${num(t.import_kwh)} − ${num(t.export_kwh)} + ${num(t.battery_out_kwh)} − ${num(t.battery_in_kwh)} = ${num(t.consumption_kwh)} kWh.`,
        "De staafjes komen uit het gemiddelde vermogen per uur en tellen op tot een paar procent minder dan het dagtotaal, dat uit de tellers komt.",
        "Vannacht is 01:00–05:00. De auto wordt herkend aan een uur van 1,5 kW of meer, of een sprong van 0,8 kW.",
        liveNote(),
      ], link: "day",
      after: drawChart("huis", { bars: [{ key: "house_kwh", color: "var(--huis)", label: "vandaag" }], tick: { key: "y_house_kwh", label: "gisteren" } }) };
  },
  net() {
    const d = state.live?.data, x = state.detail?.data, t = todayData(), g = d?.grid_w, ef = x?.export_full;
    maybeFetchDetail();
    return { t: "Net vandaag", v: unit(num(t?.import_kwh), "kWh afgenomen"),
      s: !d?.flow_time || !isNum(g) ? "" : g >= 10 ? `nu ${plain(power(g))} afname` : g <= -10 ? `nu ${plain(power(-g))} teruglevering` : "nu bijna niets",
      body: chartBlock("net", legend(sq("var(--uit)", "afgenomen"), sq("var(--eigen)", "teruggeleverd (onder)"), "<span>kWh per uur</span>")),
      facts: [
        ["Teruggeleverd", plain(kwh(t?.export_kwh))],
        ef?.export_full_kwh >= 0.05 && ["Waarvan met volle batterij", `${num(ef.export_full_kwh)} kWh`],
        ["Zelfvoorzienend", plain(pct(t?.self_sufficiency))],
        ["Meeste afname", peakHour(x?.hours, "import_kwh", "kWh", 1)],
      ],
      how: [
        "Uit de tellers van de slimme meter, normaal- en daltarief samen.",
        `Zelfvoorzienend is het deel van het verbruik dat niet van het net kwam${t && isNum(t.self_used_kwh) ? `: ${num(t.self_used_kwh)} van ${num(t.consumption_kwh)} kWh` : ""}.`,
        "Met volle batterij: teruggeleverd in uren waarin de batterij 99 % bereikte, dus wat ze niet meer kon bewaren.",
        liveNote(),
      ], link: "day",
      after: drawChart("net", { bars: [{ key: "import_kwh", color: "var(--uit)", label: "afgenomen" }, { key: "export_kwh", color: "var(--eigen)", neg: true, label: "teruggeleverd" }], digits: 1 }) };
  },
  // gas and the outdoor temperature: one chart holds both
  gas() {
    const d = state.live?.data, t = todayData(), x = state.detail?.data;
    maybeFetchDetail();
    return { t: "Gas vandaag", v: isNum(t?.gas_m3) ? unit(num(t.gas_m3, 2), "m³") : "—", s: isNum(t?.gas_eur) ? eur(t.gas_eur) : "",
      body: chartBlock("gas", legend(sq("var(--gas)", "gas (m³ per uur)"), lineLg("buiten (°C, rechts)", "var(--muted)"))),
      facts: [
        ["Buiten nu", isNum(d?.outdoor_c) ? `${num(d.outdoor_c)} °C` : "—"],
        ["Buiten vandaag", outdoorRange()],
        ["Meeste gas", peakHour(x?.hours, "gas_m3", "m³", 2)],
      ],
      how: [
        "Uit de gasmeter, die elke 5 minuten zijn stand meldt: verwarming, warm water en koken samen. Kosten tegen de contractprijs.",
        `Buiten: Buienradar, ${station()}${d?.outdoor_time ? `, meting van ${hm(d.outdoor_time)}` : "; geen meting in de laatste 3 uur"}.`,
      ], link: "period",
      after: drawChart("gas", { bars: [{ key: "gas_m3", color: "var(--gas)", label: "gas m³" }], line: { points: outdoorPoints(), color: "var(--muted)" }, digits: 1 }) };
  },
  verwacht() {
    const n = state.config.forecastNotes || {}, f = state.today?.forecast, t = todayData(), has = f && f.tomorrow_hours >= 24;
    return { t: "Zon morgen", v: has ? approx(f.tomorrow_kwh) : "—", s: has ? weekday(1) : "nog geen verwachting voor morgen",
      facts: [
        ["Vandaag nog", plain(approx(f?.rest_today_kwh))],
        ["Vandaag hele dag", plain(approx(f?.today_kwh))],
        ["Vandaag opgewekt tot nu", plain(kwh(t?.generated_kwh))],
      ],
      how: [
        `De weersverwachting van Open-Meteo per uur en per dakvlak, maal wat elke string echt opwekt per eenheid zon. Elk uur nieuw${f?.fetched_at ? `, laatst om ${hm(f.fetched_at)}` : ""}.`,
        n.planes && ["Dakvlakken", esc(n.planes)], n.accuracy && ["Hoe goed", esc(n.accuracy)], n.location && ["Locatie", esc(n.location)],
      ], link: "period" };
  },
  plugs() {
    const x = state.detail?.data, live = Object.fromEntries((state.live?.data?.plugs || []).map((p) => [p.name, p]));
    maybeFetchDetail();
    const day = Object.fromEntries((x?.plugs || []).map((p) => [p.name, p])), year = Object.fromEntries((state.meer?.plugs_30d || []).map((p) => [p.name, p]));
    const names = [...new Set([...Object.keys(live), ...Object.keys(day), ...Object.keys(year)])]
      .sort((a, b) => (year[b]?.per_year_eur ?? 0) - (year[a]?.per_year_eur ?? 0) || plugLabel(a).localeCompare(plugLabel(b)));
    const sum = (o, k) => { const v = Object.values(o).map((p) => p[k]).filter(isNum); return v.length ? v.reduce((a, b) => a + b, 0) : null; };
    const cells = (w, k, e) => `<td>${plain(power(w))}</td><td>${num(k)} kWh</td><td>${eur0(e)}</td>`;
    return { t: "Stekkers", v: power(sum(live, "w")), s: "nu samen",
      body: names.length ? `<table class="t27 wide"><thead><tr><th></th><th>nu</th><th>vandaag</th><th>per jaar</th></tr></thead><tbody>${names.map((n) =>
        `<tr data-sheet="plug:${esc(n)}"><th scope="row"><button type="button" data-sheet="plug:${esc(n)}">${esc(plugLabel(n))}</button></th>${cells(live[n]?.w, day[n]?.today_kwh, year[n]?.per_year_eur)}</tr>`).join("")
      }<tr class="sum"><th scope="row">Samen</th>${cells(sum(live, "w"), sum(day, "today_kwh"), sum(year, "per_year_eur"))}</tr></tbody></table>` : "<p>Geen stekker meldde zich vandaag.</p>",
      more: '<p><a href="#historie" data-hplug="all">Historie van de stekkers ›</a></p>',
      how: [
        "De stekkers zitten al in het verbruik van het huis. Een stekker die zich 15 minuten niet meldt, toont “—” bij nu.",
        "Per jaar: de laatste 30 volle dagen, doorgerekend naar 365 dagen tegen de stroomprijs van nu.",
      ], link: "plugs" };
  },
  // One plug (key "plug:<name>"): today per hour against its usual day.
  plug(name) {
    const x = state.detail?.data, t = todayData();
    maybeFetchDetail();
    const l = (state.live?.data?.plugs || []).find((q) => q.name === name), p = (x?.plugs || []).find((q) => q.name === name);
    const hours = (x?.hours || []).map((h, i) => ({ hour: h.hour, w: p?.w?.[i], uw: p?.uw?.[i] }));
    return { t: esc(plugLabel(name)), v: kwh(p?.today_kwh, 2), s: l ? `vandaag · nu ${plain(power(l.w))}` : "vandaag · nu geen melding",
      body: chartBlock("plug", legend(sq("var(--huis)", "vandaag"), dash("gewoonlijk"), "<span>W per uur</span>")),
      facts: [
        ["Tegen gewoonlijk, zelfde tijd", isNum(p?.today_kwh) && p.usual_sofar_kwh > 0 ? signed((p.today_kwh / p.usual_sofar_kwh - 1) * 100, " %") : "—"],
        ["Gewoonlijk per dag", isNum(p?.usual_kwh) ? `${num(p.usual_kwh, 2)} kWh` : "—"],
        ["Deel van het huis", share(p?.today_kwh, t?.consumption_kwh)],
      ],
      more: `<p><a href="#historie" data-hplug="p:${esc(name)}">Historie van ${esc(plugLabel(name))} ›</a></p><p><a href="#stekkers">Alle stekkers ›</a></p>`,
      how: ["Gewoonlijk is de mediaan van de laatste 14 dagen, per uur en tot dezelfde tijd.", l && `Laatste melding om ${hm(l.time)}; een stekker meldt zich op zijn eigen moment.`],
      link: "plugs", after: (el) => {
        const box = $('[data-dchart="plug"]', el);
        if (box) box.innerHTML = x && !p ? '<p class="empty">Deze stekker meldde zich vandaag niet.</p>'
          : dayChart(x && { hours }, { bars: [{ key: "w", color: "var(--huis)", label: "vandaag" }], tick: { key: "uw", label: "gewoonlijk" }, width: box.clientWidth, minH: minHeight(el), tipFmt: (v) => `${fmt[0].format(v)} W` });
      } };
  },

  // ---------- money ----------
  // "kosten:dag", "kosten:maand" or "kosten:jaar"
  kosten(p = "dag") {
    const m = state.money, y = state.moneyYear, b = p === "dag" ? todayData() : p === "maand" ? m?.bill_month : m?.bill_year;
    const ended = !!(p === "dag" ? b?.salderen_ended : m?.salderen_ended), sv = p === "dag" ? todaySavings()?.savings_eur : p === "maand" ? m?.savings?.month_eur : null;
    const power1 = b && isNum(b.import_eur) ? b.import_eur - (b.export_eur ?? 0) + (b.feedin_cost_eur ?? 0) : null;
    const cents = p === "jaar" ? 0 : 2;
    const chart = p === "jaar" && y ? HIST_CHARTS.hrekening(y) : null;
    return { t: { dag: "Kosten vandaag", maand: "Kosten deze maand", jaar: "Kosten dit jaar" }[p], v: eur(b?.net_eur, cents),
      s: p === "jaar" && isNum(y?.ly_totals?.net_eur) ? `vorig jaar tot dezelfde dag ${eur0(y.ly_totals.net_eur)}` : "tot nu, met stroom, gas en vaste kosten",
      body: hbars([["Stroom", power1, power1 < 0 ? "var(--eigen)" : "var(--uit)"], ["Gas", b?.gas_eur, "var(--gas)"], ["Vast", b?.fixed_eur, "var(--accent)"]], (v) => eur(v, cents)),
      chart: chart ? `<div class="chart" data-hschart="0"></div>${legend(chart.legend)}` : "",
      facts: [
        ["Afgenomen", b ? `${eur(b.import_eur, cents)}${isNum(b.import_kwh) ? ` · ${num(b.import_kwh, p === "dag" ? 1 : 0)} kWh` : ""}` : "—"],
        ["Teruglevering", b ? `${credit(b.export_eur, cents)}${isNum(b.export_kwh) ? ` · ${num(b.export_kwh, p === "dag" ? 1 : 0)} kWh` : ""}` : "—"],
        ended && ["Terugleverkosten", eur(b?.feedin_cost_eur, cents)],
        isNum(sv) && ["Bespaard door de batterij", `≈ ${eur(sv)}`],
      ],
      how: ["De meterstanden maal de prijzen van het contract dat toen gold.", ended ? FEEDIN : SALDEREN], link: "money",
      after: chart ? drawCharts([chart]) : undefined };
  },
  // "bespaard:dag", "bespaard:maand" or "bespaard:totaal": the tapped one is the value, the others are facts
  bespaard(p = "dag") {
    const s = todaySavings(), sv = state.money?.savings, cost = state.config.batteryPriceEur;
    ask("geld", fetchMoney);
    const all = [["dag", "Vandaag", s?.savings_eur ?? sv?.today_eur], ["maand", "Deze maand", sv?.month_eur], ["totaal", "Sinds installatie", sv?.total_eur]];
    const [, label, v] = all.find(([k]) => k === p), ca = (x) => (isNum(x) ? `≈ ${eur(x)}` : "—");
    return { t: "Bespaard door de batterij", v: ca(v), s: `${label.toLowerCase()}, zonder salderen`,
      facts: [
        ...all.filter(([k]) => k !== p).map(([, l, x]) => [l, ca(x)]),
        cost && isNum(sv?.total_eur) && ["Terugverdiend", `${fmt[1].format((Math.max(0, sv.total_eur) / cost) * 100)} % van ${eur0(cost)}`],
      ],
      how: [
        "De rekening zonder batterij min de rekening met batterij, volgens de regels vanaf 2027. Tot en met 2026 met de prijzen van het eerste contract zonder salderen.",
        ESTIMATE,
        s && `Vandaag: ${eur(s.cost_without_eur)} − ${eur(s.cost_with_eur)}. Afname ${num(s.import_without_kwh, 1)} kWh zonder en ${num(s.import_with_kwh, 1)} kWh met batterij, teruglevering ${num(s.export_without_kwh, 1)} en ${num(s.export_with_kwh, 1)} kWh.`,
        s && `Prijzen per kWh: afname € ${num(s.p_import, 4)}, terugleververgoeding € ${num(s.p_feedin, 4)}, terugleverkosten € ${num(s.p_feedin_cost, 4)}.`,
        sv?.since && `Sinds ${dmyTs(sv.since)}${isNum(sv.days) ? `, ${sv.days} dagen` : ""}. Vandaag elke 5 minuten bijgewerkt, eerdere dagen elk uur.`,
      ], link: "money" };
  },
  g2027() {
    const b = state.money?.bill_2027, y = state.money?.bill_year, d = b && isNum(b.net_eur) && isNum(b.real_eur) ? b.net_eur - b.real_eur : null;
    return { t: "Dit jaar met de regels van 2027", v: b ? `≈ ${eur0(b.net_eur)}` : "—",
      s: isNum(d) ? `${eur0(Math.abs(d))} ${d >= 0 ? "meer" : "minder"} dan de echte ${eur0(b.real_eur)}` : "",
      body: b && y ? `<table class="t27 wide"><thead><tr><th></th><th>echt</th><th>2027</th></tr></thead><tbody>${[["Stroom", y.import_eur, b.import_eur], ["Teruglevering", -(y.export_eur ?? 0), -(b.export_eur ?? 0)],
        ["Gas", y.gas_eur, b.gas_eur], ["Vast", y.fixed_eur, b.fixed_eur]].map(([l, a, c]) => `<tr><th scope="row">${l}</th><td>${eur0(a)}</td><td>${eur0(c)}</td></tr>`).join("")}<tr class="sum"><th scope="row">Samen</th><td>${eur0(b.real_eur)}</td><td>≈ ${eur0(b.net_eur)}</td></tr></tbody></table>` : "",
      how: [
        "Het verbruik van 1 januari tot nu, tegen de contractprijzen voor 2027 en zonder salderen.",
        "Met de batterij het hele jaar was er minder teruggeleverd, en ook de prijzen verschillen. Het is dus een rekenvoorbeeld.",
        b && `Afname: ${num(b.import_kwh, 0)} kWh × € ${num(b.p_import, 5)}. Teruglevering: ${num(b.export_kwh, 0)} kWh × (€ ${num(b.p_feedin, 4)} − € ${num(b.p_feedin_cost, 5)}).`,
        b && `Gas: ${num(b.gas_m3, 0)} m³${isNum(b.gas_factor) && Math.abs(b.gas_factor - 1) > 1e-9 ? ` × ${num(b.gas_factor, 3)}` : ""} × € ${num(b.p_gas, 4)}. Vast: ${b.days} dagen × € ${num(b.p_fixed, 4)}.`,
      ], link: "money" };
  },
  gsalderen() {
    const b = state.money?.bill_salderen, h = state.moneyYear, months = b?.months || [];
    const d = b && isNum(b.real_eur) && isNum(b.salderen_eur) ? b.real_eur - b.salderen_eur : null;
    const tbl = months.length ? `<table class="t27"><thead><tr><th>Teruglevering</th><th>kWh</th><th>netto</th><th>zelf gebruikt</th></tr></thead><tbody>${
      months.map((m) => `<tr><th scope="row">${new Date(m.month).toLocaleDateString("nl-NL", { month: "short", timeZone: TZ })}</th><td>${num(m.export_kwh, 0)}</td><td>${eur(m.net_eur)}</td><td>${eur0(m.at_import_eur)}</td></tr>`).join("")
    }</tbody></table>` : "";
    return { t: "Salderen voorbij", v: isNum(d) ? `${d >= 0 ? "+" : "−"}${eur0(Math.abs(d))}` : "—",
      s: isNum(d) ? `zoveel ${d >= 0 ? "kost" : "scheelt"} het einde van salderen dit jaar tot nu` : "",
      body: `<div class="chart" data-gsalchart></div>${legend(sq("var(--uit)", "echt"), lineLg("met salderen", "var(--fg)"), "<span>€ per maand</span>")}`,
      facts: [["Echt", eur0(b?.real_eur)], ["Met salderen", b ? `≈ ${eur0(b.salderen_eur)}` : "—"], ["Waarvan terugleverkosten", eur(b?.feedin_cost_eur)]],
      more: tbl,
      how: [
        "Dezelfde dagen, kWh, m³ en prijzen; alleen de regel verschilt.",
        b && `Met salderen: ${isNum(b.netted_share) ? fmt[0].format(b.netted_share * 100) : "—"} % van de teruglevering verrekend tegen de stroomprijs, tot de afname op is, met het vaste bedrag van het laatste contract met salderen (${isNum(b.band_eur_per_day) ? `${price(b.band_eur_per_day, 2)} per dag` : "—"}).`,
        b && `Teruggeleverd: ${kwh0(b.export_kwh)}, ${eur(b.export_credit_eur)} vergoeding. Zelf gebruikt was dat ${eur0(b.export_at_import_eur)} waard.`,
        "Met de batterij gaat er minder naar het net, dus ook minder dat salderen nog had opgeleverd.",
      ], link: "money", after: (el) => {
        const box = $("[data-gsalchart]", el);
        if (box) box.innerHTML = h && months.length
          ? periodChart(h, { fmt: (x) => eur(x, 0), rows: months.map((m) => ({ ...m, t: m.month })),
              bars: [{ label: "echt", color: "var(--uit)", get: (r) => r.real_eur }],
              mark: { label: "met salderen", get: (r) => r.salderen_eur } }, box.clientWidth)
          : '<p class="empty">Laden…</p>';
      } };
  },
  contract() {
    const c = (state.contracts?.contracts || []).find((x) => x.id === contractKey);
    if (!c) return { t: "Contract", v: "—" };
    const elec = c.kind !== "gas", gas = c.kind !== "stroom";
    const band = isNum(c.feedin_band_from) ? `staffel ${fmt[0].format(c.feedin_band_from)}${isNum(c.feedin_band_to) ? `–${fmt[0].format(c.feedin_band_to)}` : "+"} kWh per jaar` : null;
    const cents = (x) => price(x, Math.abs(x * 100 - Math.round(x * 100)) > 1e-6 ? 4 : 2);
    const feedin = isNum(c.feedin_cost_eur) ? `≈ ${eur(c.feedin_cost_eur)}` : c.feedin_cost_per_kwh ? `${price(c.feedin_cost_per_kwh, 5)} per kWh` : c.feedin_bands ? "bij de jaarafrekening" : null;
    const feedinHow = isNum(c.feedin_cost_eur)
      ? `Terugleverkosten: ${isNum(c.feedin_eur_per_day) ? `${band}, ${cents(c.feedin_eur_per_day)} × ${c.el_days} dagen` : `${kwh0(c.export_kwh)} × ${price(c.feedin_cost_per_kwh, 5)}`}. Ze zitten in het totaal; de jaarafrekening kan iets afwijken.`
      : c.feedin_cost_per_kwh ? "Terugleverkosten zitten niet in het totaal."
      : c.feedin_bands ? "Terugleverkosten: een vast bedrag per dag volgens een staffel op de teruglevering per jaar. Dat ligt pas bij de jaarafrekening vast en zit niet in het totaal." : null;
    const factor = isNum(c.gas_factor) && Math.abs(c.gas_factor - 1) > 1e-9 ? c.gas_factor : null;
    // one-off discounts from the contract letter: counted once the term is over (app_contracts)
    const disc = c.discounts || [];
    return { t: esc(c.name), v: eur(c.net_eur), s: `${dmy(c.start)} – ${dmy(c.end)}${c.status !== "afgelopen" ? ` · ${c.status}` : ""}`,
      facts: [
        c.days && ["Per dag", `${eur(c.net_eur / c.days)}, ${c.days} dagen`],
        elec && c.days && ["Stroom afgenomen", `${eur(c.import_eur)} · ${kwh0(c.import_kwh)}`],
        elec && c.days && ["Teruglevering", `${credit(c.export_eur)} · ${kwh0(c.export_kwh)}`],
        gas && c.gas_days && ["Gas", `${eur(c.gas_eur)} · ${fmt[0].format(c.gas_m3)} m³`],
        c.days && ["Vaste kosten", eur(c.fixed_eur)],
        feedin && ["Terugleverkosten", feedin],
        ...disc.map((d) => ["Korting", eur(d.eur)]),
        ["Salderen", c.salderen ? "ja" : "nee"],
        elec && c.days && ["Zelfvoorzienend", plain(pct(c.self_sufficiency))],
      ],
      more: `<p class="s-note">Prijzen: ${contractPrices(c)}</p>`,
      how: [
        c.days ? `Gemeten van ${dmyTs(c.first_day)} tot en met ${dmyTs(c.last_day)}, per dag met het contract dat toen gold.` : "Geen meetgegevens in deze looptijd.",
        feedinHow,
        gas && c.gas_days && factor && `Gas: ${fmt[0].format(c.gas_m3)} m³ gemeten × ${fmt[3].format(factor)} = ${fmt[0].format(c.gas_m3 * factor)} m³ gefactureerd.`,
        disc.length && `Korting: ${disc.map((d) => `${eur(d.eur)}, ${esc(d.note)}`).join("; ")}. ${isNum(c.discount_counted_eur) ? "Die zit in het totaal, maar niet in de dagbedragen op Geld."
          : c.status === "afgelopen" ? "Die zit niet in het totaal (geen meetgegevens)." : "Die komt op de jaarafrekening en zit nog niet in het totaal."}`,
        elec && c.days && `Zon en verbruik: ${kwh0(c.generated_kwh)} opgewekt, ${kwh0(c.consumption_kwh)} verbruikt.`,
        "Prijzen uit de tariefbladen en contractbrieven.",
      ], link: "money" };
  },

  // ---------- battery ----------
  // batterij and b30 fill the lower card of the Batterij screen (its switch picks one)
  batterij() {
    const d = state.live?.data, b = state.battery, sm = b?.summary, t = todayData();
    return { t: "Batterij vandaag", v: isNum(d?.soc) ? unit(fmt[0].format(d.soc), "%") : "—",
      s: isNum(t?.battery_charged_kwh) ? `geladen ${num(t.battery_charged_kwh)} · ontladen ${num(t.battery_discharged_kwh)} kWh` : "",
      body: `<div class="chart" data-bsoc></div>${BAT_LEGEND}`,
      facts: [
        ["Laadniveau vandaag", sm && isNum(sm.min_soc) ? `${fmt[0].format(sm.min_soc)}–${fmt[0].format(sm.max_soc)} %` : "—"],
        ["Geladen vandaag", `${plain(kwh(t?.battery_charged_kwh))}${t?.battery_in_kwh >= 0.05 ? `, ${num(t.battery_in_kwh)} uit het stopcontact` : ""}`],
        ["Ontladen vandaag", plain(kwh(t?.battery_discharged_kwh))],
        sm && isNum(sm.temp_min_c) && ["Temperatuur vandaag", `${fmt[0].format(sm.temp_min_c)}–${fmt[0].format(sm.temp_max_c)} °C`],
      ],
      how: [
        `Nog beschikbaar is het laadniveau boven de ondergrens maal de capaciteit${d && isNum(d.soc) && isNum(d.discharge_limit_soc) ? `: (${fmt[0].format(d.soc)} % − ${fmt[0].format(d.discharge_limit_soc)} %) × ${num(d.rated_kwh)} kWh` : ""}. De grenzen (gestippeld) stel je in de Anker-app in.`,
        "Geladen en ontladen komen uit de tellers van de batterij, in stappen van 0,1 kWh. In huis komt minder aan door het omzetten.",
        "Boven: het laadniveau per 5 minuten, groen vanaf 50 %, geel vanaf 20 %, daaronder rood. Onder: het gemiddelde vermogen in kW.",
        liveNote(),
      ], link: "battery", after: (el) => {
        const box = $("[data-bsoc]", el);
        if (box) box.innerHTML = b?.soc && b.day_start
          ? socChart(b.soc, b.day_start, b.day_end, box.clientWidth, { axis: false }) + cellsChart(b.soc, b.day_start, b.day_end, box.clientWidth, { strip: true })
          : '<p class="empty">Laden…</p>';
      } };
  },
  b30() {
    const b = state.battery, days = (b?.days || []).filter((r) => isNum(r.charged) || isNum(r.discharged));
    const sum = (k) => days.reduce((a, r) => a + (isNum(r[k]) ? r[k] : 0), 0), lv = days.flatMap((r) => [r.min, r.max]).filter(isNum);
    return { t: "Batterij, laatste 30 dagen", v: days.length ? unit(num(sum("charged")), "kWh geladen") : "—", s: days.length ? `ontladen ${num(sum("discharged"))} kWh` : "",
      body: `<div class="chart" data-b30s></div>${BAT_LEGEND}`,
      facts: [
        ["Geladen", days.length ? `${num(sum("charged"))} kWh` : "—"],
        ["Ontladen", days.length ? `${num(sum("discharged"))} kWh` : "—"],
        ["Geladen per dag", days.length ? `${num(sum("charged") / days.length)} kWh` : "—"],
        ["Laadniveau", lv.length ? `${fmt[0].format(Math.min(...lv))}–${fmt[0].format(Math.max(...lv))} %` : "—"],
      ],
      how: ["Boven: per dag van het laagste tot het hoogste laadniveau. Onder: kWh per dag uit de tellers van de batterij. Vandaag telt tot het laatste hele uur."],
      link: "battery", after: (el) => { const box = $("[data-b30s]", el); if (box) box.innerHTML = batteryDaysSvg(b, box.clientWidth) || '<p class="empty">Laden…</p>'; } };
  },
  gezondheid() {
    const sm = state.battery?.summary;
    return { t: "Gezondheid", v: isNum(sm?.soh) ? unit(fmt[0].format(sm.soh), "%") : "—", s: "zoals de batterij zelf meldt",
      facts: [
        ["Temperatuur vandaag", sm && isNum(sm.temp_min_c) ? `${fmt[0].format(sm.temp_min_c)}–${fmt[0].format(sm.temp_max_c)} °C` : "—"],
        ["Capaciteit", plain(kwh(sm?.rated_kwh))],
        ["Volle cycli", num(sm?.full_cycles)],
        ["Geladen sinds nieuw", plain(kwh(sm?.charged_total_kwh))],
        ["Ontladen sinds nieuw", plain(kwh(sm?.discharged_total_kwh))],
        ["Stand-by", isNum(sm?.standby_w_30d) ? `${num(sm.standby_w_30d)} W` : "—"],
      ],
      how: [
        "Gezondheid (SOH) is de capaciteit die over is. Verkocht als 7 kWh.",
        "Volle cycli: geladen sinds nieuw ÷ capaciteit. Twee keer half laden telt als één.",
        `Stand-by: wat de batterij uit haar cellen gebruikt als ze stilstaat, gemiddeld over 30 dagen${isNum(sm?.standby_kwh_day_30d) ? `. Een hele dag stil kost ${num(sm.standby_kwh_day_30d, 2)} kWh` : ""}.`,
        sm?.first_reading && `De tellers lopen sinds de batterij nieuw is; de app leest ze sinds ${dmyTs(sm.first_reading)}.`,
      ], link: "tech" };
  },
  rendement() {
    const sm = state.battery?.summary, dir = sm?.eff_direct_30d, via = viaBattery(sm);
    const p = (v) => (isNum(v) ? `${fmt[0].format(v * 100)} %` : "—"), loss = isNum(sm?.loss_30d_kwh);
    return { t: "Rendement", v: isNum(via) ? `≈ ${unit(fmt[0].format(via * 100), "%")}` : "—", s: "van de zon komt via de batterij in huis",
      body: hbars([["Meteen", dir, "var(--huis)"], ["Via batterij", via, "var(--bat)"]], p),
      facts: [
        ["Verlies in 30 dagen", loss ? plain(kwh(sm.loss_30d_kwh)) : "—"],
        ["Deel van wat erin ging", loss ? share(sm.loss_30d_kwh, sm.loss_in_30d_kwh) : "—"],
        ["Rendement van de cellen", p(sm?.cell_efficiency_30d)],
      ],
      how: [
        `Via de batterij: zon naar cellen ${p(sm?.eff_solar_30d)} × in de cellen ${p(sm?.cell_efficiency_30d)} × cellen naar huis ${p(sm?.eff_battery_30d)}.`,
        "Meteen: gemeten terwijl de batterij stilstaat (vol of op haar reserve).",
        `Uit het stopcontact naar de cellen: ${p(sm?.eff_socket_30d)}.`,
        "Verlies = zon in + stopcontact in + uit de cellen − in de cellen − naar het huis, over de laatste 30 volle dagen.",
        "Rendement van de cellen = (ontladen + verschil in opgeslagen energie) ÷ geladen, vanaf 3 kWh geladen.",
        "Een vermogensband telt pas vanaf 5 minuten metingen. Stand-by telt niet mee.",
      ], link: "battery" };
  },

  // ---------- Historie: the selected period against the same period in another year ----------
  // the plugs together, and one plug (key "hplug:<name>")
  hplugs() {
    const h = state.hist.data, all = h?.plugs?.all, T = h?.totals, k = (x) => `${num(x, x < 100 ? 1 : 0)} kWh`;
    const list = [...(h?.plugs?.plugs || [])].sort((a, b) => (b.kwh ?? -1) - (a.kwh ?? -1));
    const cells = (p) => `<td>${isNum(p?.kwh) ? k(p.kwh) : "—"}</td><td>${eur(p?.eur)}</td><td>${share(p?.kwh, T?.consumption_kwh)}</td>`;
    return { t: "Stekkers", v: isNum(all?.kwh) ? unit(num(all.kwh), "kWh") : "—", s: period(h),
      body: list.length ? `<table class="t27 wide"><thead><tr><th></th><th>gebruikt</th><th>kosten</th><th>van het huis</th></tr></thead><tbody>${list.map((p) =>
        `<tr data-sheet="hplug:${esc(p.name)}"><th scope="row"><button type="button" data-sheet="hplug:${esc(p.name)}">${esc(plugLabel(p.name))}</button></th>${cells(p)}</tr>`).join("")
      }<tr class="sum"><th scope="row">Samen</th>${cells(all)}</tr></tbody></table>` : "<p>Geen gegevens over de stekkers.</p>",
      facts: plugFacts(h, all), more: '<p><a href="#stekkers">Stekkers nu ›</a></p>', how: plugHow(h), link: histLink("plugs") };
  },
  hplug(name) {
    const h = state.hist.data, p = h?.plugs?.plugs.find((q) => q.name === name), x = h?.plugs ? plugPeriod(h, name) : null;
    return { ...histSheet(esc(plugLabel(name)), "kwh", "kWh", plugHow(h, p), [
      ...plugFacts(h, p), ["Kosten, tegen de stroomprijs", eur(p?.eur)], ["Deel van het huis", share(p?.kwh, h?.totals?.consumption_kwh)],
    ], x ? [HIST_CHARTS.cumul("kwh", `var(${plugColor(h, name)})`, "kWh")] : [], x), link: histLink("plugs") };
  },
  hopgewekt() { return histSheet("Opgewekt", "generated_kwh", "kWh", ["De opbrengst per dag opgeteld: tot 13 november 2026 uit de omvormer, daarna het zonvermogen dat de batterij meldt."], [], ["hopgewekt"]); },
  hverbruik() { return histSheet("Verbruik", "consumption_kwh", "kWh", ["Per dag: afgenomen − teruggeleverd + zelf geleverd (de zon, of sinds de batterij wat die aan het huis gaf). Auto en stekkers zitten erin."], [], ["hverbruik"]); },
  hzelfv() { return histSheet("Zelfvoorzienend", "self_sufficiency", "%", ["Het deel van het verbruik dat uit eigen zon kwam, direct of via de batterij, over de hele periode."]); },
  hbenut() { return histSheet("Zelf benut", "self_consumption", "%", ["Het deel van de zon dat niet naar het net ging: (opgewekt − teruggeleverd) ÷ opgewekt, over de hele periode."]); },
  hnet() {
    const h = state.hist.data, ef = h?.export_full, T = h?.totals, Y = h?.ly_totals, perHour = h?.bucket !== "hour" && exportByHour(ef);
    return histSheet("Afgenomen", "import_kwh", "kWh", ["De standen van de slimme meter, normaal- en daltarief samen.",
      "Met volle batterij: teruggeleverd in uren waarin de batterij 99 % bereikte, dus wat ze niet meer kon bewaren.",
      perHour && ["Teruglevering per klokuur", perHour]], [
      ["Teruggeleverd", `${plain(kwh(T?.export_kwh))}${isNum(Y?.export_kwh) ? `, ${lyName(h)}: ${num(Y.export_kwh)}` : ""}`],
      ef?.export_full_kwh >= 0.05 && ["Waarvan met volle batterij", `${num(ef.export_full_kwh)} kWh`],
    ]);
  },
  hrekening() {
    const h = state.hist.data, T = h?.totals;
    return histSheet("Kosten", "net_eur", "€", ["Per dag de meterstanden maal de prijzen van het contract dat toen gold.", "Tot en met 2026 met salderen per afrekenperiode, vanaf 2027 met terugleverkosten per teruggeleverde kWh."], [
      ["Stroom", T && isNum(T.import_eur) ? eur(T.import_eur - (T.export_eur ?? 0) + (T.feedin_cost_eur ?? 0)) : "—"], ["Gas", eur(T?.gas_eur)], ["Vaste kosten", eur(T?.fixed_eur)],
    ], ["hrekening"]);
  },
  // gas, degree days and gas per degree day belong together: how much, how cold, how frugal
  hgas() {
    const h = state.hist.data, T = h?.totals, Y = h?.ly_totals, f = (x, d) => (isNum(x) ? fmt[d].format(x) : "—");
    const part = T && isNum(T.degree_days_n) && T.degree_days_n < T.days && h.unit !== "day" ? ` Nu zijn er ${T.degree_days_n} van de ${T.days} dagen binnen.` : "";
    return histSheet("Gas", "gas_m3", "m³", [
      "De stand van de gasmeter per dag; warm water en koken tellen mee (samen ongeveer 0,2 m³ per dag), dus 's zomers is het gas per graaddag hoog.",
      "Graaddagen zeggen hoe koud het was: per dag 17 °C min het daggemiddelde buiten, × 1,1 in nov–feb, × 1,0 in mrt en okt, × 0,8 in apr–sep. Die 17 °C past het best bij 5½ jaar gasverbruik van dit huis; Mindergas rekent anders en telt er meer.",
      `KNMI (${station()}) meldt een dag pas 1–2 dagen later. Tot dan telt die dag niet mee, ook niet bij ${lyName(h)}.${part}`,
      "Gas per graaddag: lager is zuiniger gestookt, los van het weer. Vanaf 5 graaddagen.",
    ], [
      ["Graaddagen", `${f(T?.degree_days, 0)}, ${lyName(h)}: ${f(Y?.degree_days, 0)}`],
      ["Gas per graaddag", `${f(T?.gas_per_degree_day, 2)} m³, ${lyName(h)}: ${f(Y?.gas_per_degree_day, 2)}`],
    ], h?.unit === "day" ? [] : ["hgas", "hgpg"]); // the screen itself has a day per hour
  },
  hbatterij() {
    const h = state.hist.data, b = h?.battery, s = h?.soc, d = h?.unit === "day" ? 2 : 1, k = (x) => (isNum(x) ? `${fmt[d].format(x)} kWh` : "—");
    const days = histBatteryDays(h), lv = s?.unit === "day" ? (s.points || []).map((p) => p.soc) : (s?.ranges || []).flatMap((r) => [r.min, r.max]), ok = lv.filter(isNum);
    return { t: "Batterij", v: b ? unit(num(b.charged_kwh, d), "kWh geladen") : "—", s: `${b ? `ontladen ${k(b.discharged_kwh)} · ` : ""}${period(h)}`,
      facts: [
        ["Laadniveau", ok.length ? `${fmt[0].format(Math.min(...ok))}–${fmt[0].format(Math.max(...ok))} %` : "—"],
        ["Naar het huis", b ? `${k(b.ac_out_kwh)}${h.unit !== "day" && days >= 1.5 ? `, ${num(b.ac_out_kwh / days, 1)} per dag` : ""}` : "—"],
        ["Verlies bij omzetten", b ? `${k(b.loss_kwh)}${(b.pv_kwh ?? 0) + (b.socket_kwh ?? 0) >= 0.5 ? `, ${share(b.loss_kwh, (b.pv_kwh ?? 0) + (b.socket_kwh ?? 0))}` : ""}` : "—"],
        ["Volle cycli", b && b.rated_kwh > 0 ? num(b.charged_kwh / b.rated_kwh, d) : "—"],
      ],
      how: [
        b?.first_time && `Metingen sinds ${dmyTs(b.first_time)}, dus er is nog geen jaar om mee te vergelijken.`,
        "Naar het huis: wat het apparaat leverde, zon en cellen samen. Daarom meer dan ontladen.",
        b && `Verlies = zon in (${k(b.pv_kwh)}) + stopcontact in (${k(b.socket_kwh)}) + ontladen − geladen − naar het huis. De tellers lopen in stappen van 0,1 kWh, dus op één dag is het grof.`,
        "Boven: van het laagste tot het hoogste laadniveau (een dag: per 5 minuten). Onder: kWh, voor een dag kW.",
      ], link: "battery" };
  },
  hauto() {
    const h = state.hist.data, c = h?.car, by = (list) => Object.fromEntries((list || []).map((p) => [p.kind, p]));
    const now = by(c?.places), ly = carLy(c) ? by(c.ly_places) : null, none = !c || carNoData(c), late = c && !none && carHome(c) === "none", part = c && !none && carHome(c) === "part";
    const place = (p) => (p ? `${kwh0(p.kwh)}, ${p.sessions} keer` : "niet geladen"), card = (p) => (p ? `${place(p)}, ${eur(p.billed_eur)}` : "niet geladen");
    const total = (c?.places || []).reduce((a, p) => a + (p.kwh ?? 0), 0);
    return { t: "Auto geladen", v: none ? "—" : kwh(total, 0), s: none || period(h),
      facts: [
        ["Thuis", none ? "—" : late ? "nog niet binnen" : place(now.home)],
        now.home && ["Waarvan eigen zon", `${kwh0(now.home.solar_kwh)}, ${share(now.home.solar_kwh, now.home.kwh)}`],
        now.home && ["Thuis: vergoed − kosten", eur(c.net_eur)],
        ["Werk", none ? "—" : card(now.work)],
        ["Onderweg", none ? "—" : card(now.public)],
      ],
      more: late || part ? `<p class="s-note">Thuisladen staat erin tot ${dmyTs(c.last_home)}; de rest komt nog binnen.</p>` : "",
      how: [
        "Een laadbeurt telt op de dag waarop hij begon. Bedragen voor werk en onderweg staan op de laadpas.",
        now.home && `Thuis: ${eur(now.home.reimbursed_eur)} vergoed − ${eur(now.home.real_cost_eur)} werkelijke kosten.`,
        ly && `${lyName(h)}: thuis ${kwh0(ly.home?.kwh ?? 0)} (vergoed − kosten ${eur(c.ly_net_eur)}), werk ${kwh0(ly.work?.kwh ?? 0)}, onderweg ${kwh0(ly.public?.kwh ?? 0)}.`,
        c?.last_session && `Laatste laadbeurt: ${dmyTs(c.last_session.time)}, ${plain(kwh(c.last_session.kwh))}.`,
      ], link: histLink("car") };
  },

  // ---------- Meer ----------
  mbasis() {
    const u = state.meer?.usage, cars = (u?.nights || []).filter((x) => x.car).length, w = (x) => plain(watt(x));
    return { t: "Basislast", v: watt(u?.median_30), s: "gewoonlijk tussen 01:00 en 05:00",
      body: `<div class="chart" data-mnights></div>${legend(sq("var(--huis)", "W per nacht"), sq("var(--ref)", "auto laadde thuis"), dash("gewoonlijk"))}
        <h3 class="sub">Per maand</h3><div class="chart" data-mmonths></div>${legend(sq("var(--huis)", "W per maand"), dash("laatste 12 maanden"))}`,
      facts: [
        ["Vannacht", u?.last ? `${w(u.last.w)}${u.last.car ? ", auto laadde" : ""}` : "—"],
        ["Zelfde nachten vorig jaar", w(u?.ly_median_30)],
        ["Laatste 12 maanden", w(u?.median_365)],
        ["Is per jaar", isNum(u?.median_365) ? `≈ ${yearKwh(u.median_365)}` : "—"],
        ["12 maanden daarvoor", w(u?.prev_median_365)],
      ],
      how: [
        "Per nacht het gemiddelde verbruik van het huis. Gewoonlijk is de mediaan van de laatste 30 nachten, zodat een uitschieter niet meetelt.",
        `Nachten waarin de auto laadde tellen niet mee${cars ? ` (${cars} van de laatste ${u.nights.length})` : ""}. Ze zijn te herkennen aan een uur van 1,5 kW of meer, of een sprong van 0,8 kW.`,
        "'s Winters ligt de basislast hoger: ketel en pomp gebruiken 50–75 W als de verwarming 's nachts brandt. Vergelijk dus met dezelfde nachten vorig jaar.",
        "Vóór 13 november 2026 is het wat de slimme meter 's nachts afnam; zonder batterij was dat het hele huis.",
      ], link: "day", after: (el) => {
        const nights = $("[data-mnights]", el), box = $("[data-mmonths]", el);
        if (nights) nights.innerHTML = u?.nights?.length ? nightChart(u.nights, u.median_30, nights.clientWidth) : '<p class="empty">Laden…</p>';
        if (box) box.innerHTML = u?.months?.length ? monthChart(u.months, u.median_365, box.clientWidth) : '<p class="empty">Laden…</p>';
      } };
  },
  records() {
    const r = state.meer?.records, yr = new Date().getFullYear();
    const my = (d) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("nl-NL", { month: "long", year: "numeric", timeZone: "UTC" }) : "—");
    const day = (x) => (x?.best_day ? `${plain(kwh(x.best_day_kwh))}, ${dmy(x.best_day)}` : "—"), month = (x) => (x?.best_month ? `${plain(kwh(x.best_month_kwh, 0))}, ${my(x.best_month)}` : "—");
    return { t: "Beste zonnedag", v: kwh(r?.all?.best_day_kwh), s: r?.all?.best_day ? dmy(r.all.best_day) : "",
      facts: [
        ["Beste maand", month(r?.all)], [`Beste dag ${yr}`, day(r?.year)], [`Beste maand ${yr}`, month(r?.year)],
        [`Gemiddelde dag ${yr}`, plain(kwh(r?.year?.avg_day_kwh))], ["Gemiddelde dag, alle jaren", plain(kwh(r?.all?.avg_day_kwh))],
      ],
      how: [`Uit de dagtotalen${r?.since ? ` sinds ${dmyTs(r.since)}` : ""}, tot en met gisteren. Een dag boven 45 kWh telt niet: dat is een meetfout.`], link: "period" };
  },
  status() {
    const w = [...warnings(), ...backgroundWarnings()], all = [...sources(), ...backgroundSources()];
    const led = (ok) => `<span class="led" style="background:var(${ok === null ? "--ref" : ok ? "--ok" : "--warn"})"></span>`;
    return { t: "", v: `<span class="s-word" style="color:var(${!state.live ? "--muted" : w.length ? "--warn-text" : "--ok-text"})">${!state.live ? "Laden…" : w.length ? `${w.length} ${w.length === 1 ? "melding" : "meldingen"}` : "Alles werkt"}</span>`,
      s: isNum(sources()[0].age) ? `laatste meting ${sources()[0].text}` : "geen meting in de laatste 5 minuten",
      body: w.length ? `<ul class="warns">${w.map((x) => `<li>${esc(x.text)}</li>`).join("")}</ul>` : "",
      fold: [`Alle ${all.length} bronnen`, factsHtml(all.map((s) => [esc(s.name), led(s.ok) + esc(s.text)]))],
      how: ["Een bron is te laat als de laatste melding ouder is dan normaal voor die bron. Eén verouderde bron maakt de andere cijfers niet verkeerd."], link: "tech" };
  },
};

const longDay = (iso) => new Date(iso).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric", timeZone: TZ });
const plugFacts = (h, p) => (h?.unit === "day" ? [] : [
  ["Gemiddeld per dag", isNum(p?.per_day_kwh) ? `${num(p.per_day_kwh, 2)} kWh` : "—"],
  ["Hoogste dag", isNum(p?.max_kwh) ? `${num(p.max_kwh, 1)} kWh, ${new Date(p.max_day).toLocaleDateString("nl-NL", { day: "numeric", month: "short", timeZone: TZ })}` : "—"],
]);
const plugHow = (h, p) => [
  "Gemeten door de teller in de stekker zelf. De stekkers zitten al in het verbruik van het huis.",
  "Kosten: de kWh van elke dag maal de stroomprijs van die dag, alsof alles van het net kwam.",
  h?.plugs?.first && `Gemeten sinds ${longDay(p?.first || h.plugs.first)}, per uur sinds ${longDay(h.plugs.first_hour)}.`,
];

// How the figures per hour are made, for a day in Historie.
const NOTES = {
  kwh: () => "Per uur: de stand van de teller aan het begin van het volgende uur − die aan het begin van dit uur. De teller telt per 0,01 kWh.",
  self_sufficiency: (h) => HIST_CHARTS.hzelfv(h).note, self_consumption: (h) => HIST_CHARTS.hbenut(h).note,
  import_kwh: (h) => HIST_CHARTS.hnet(h).note, gas_m3: (h) => HIST_CHARTS.hgas(h).note,
};
const period = (h) => (h ? `${histLabel(h)}${h.running ? ", tot nu" : ""}` : "—");
// Average export per local clock hour over the period (by_hour, kWh per day), as small bars.
function exportByHour(ef) {
  const v = ef?.by_hour;
  if (!Array.isArray(v) || !v.some((x) => x >= 0.005)) return null; // nothing to see below 0,01 kWh per day
  const W = 300, H = 64, B = 16, max = Math.max(...v), bw = W / 24;
  const bars = v.map((x, i) => { const h = (x / max) * (H - B - 4); return `<rect x="${(i * bw + 1).toFixed(1)}" y="${(H - B - h).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${h.toFixed(1)}" fill="var(--eigen)"><title>${i}–${i + 1} uur: ${num(x, 2)} kWh per dag</title></rect>`; }).join("");
  const ticks = [0, 6, 12, 18].map((i) => `<text x="${(i * bw + 1).toFixed(1)}" y="${H - 2}" font-size="13" fill="var(--muted)">${i}:00</text>`).join("");
  const peak = v.indexOf(max);
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Teruglevering per klokuur">${bars}${ticks}</svg>De meeste tussen ${peak}:00 en ${peak + 1}:00, ${num(max, 2)} kWh per dag.`;
}
const drawCharts = (list) => (el) => list.forEach((c, i) => { const box = $(`[data-hschart="${i}"]`, el); if (box) box.innerHTML = atLeast(box.closest(".side") ? 230 : 0, () => c.svg(box.clientWidth)); });

// A Historie total: the selected period, its chart, and the same period last year.
// facts: extra rows; charts: HIST_CHARTS keys or makers (the screen itself already shows the subject per day); h: a plug's period
function histSheet(title, key, u, how, facts = [], charts = [], h = state.hist.data) {
  const small = (x) => (h?.fine && Math.abs(x) < 10 ? 2 : 1), a = h?.totals?.[key], b = h?.ly_totals?.[key], pc = u === "%";
  const f = (x) => (!isNum(x) ? "—" : pc ? `${fmt[0].format(x * 100)} %` : u === "€" ? eur(x) : `${fmt[small(x)].format(x)} ${u}`);
  const delta = !isNum(a) || !isNum(b) ? "" : !lyWhole(h, key) ? ", niet compleet" : pc ? `, ${signed((a - b) * 100, " pt")}` : b > 0 ? `, ${signed((a / b - 1) * 100, " %")}` : "";
  const list = charts.map((k) => h && (typeof k === "function" ? k : HIST_CHARTS[k])?.(h)).filter(Boolean), note = h && NOTES[key]?.(h);
  const day = (iso, back = 0) => new Date(new Date(iso).getTime() - back).toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric", timeZone: TZ });
  return { t: title, v: pc ? pct(a) : u === "€" ? eur(a) : isNum(a) ? unit(fmt[small(a)].format(a), u) : "—", s: period(h),
    body: list.map((c, i) => histChartBlock(c, i)).join(""),
    facts: [[lyName(h), `${f(b)}${delta}`], ...facts],
    how: [...how, h && `${lyName(h)}: ${day(h.ly_start)} – ${day(h.ly_compare_end, 3600000)}.`,
      h?.bucket === "hour" && (note || "Per uur komt uit het gemiddelde vermogen, het dagtotaal uit de tellers. Ze kunnen een paar procent verschillen.")],
    link: histLink(), after: drawCharts(list) };
}
// Grafana with the shown period: a day opens Dag, longer periods Periode; the car its own dashboard.
function histLink(key) {
  const h = state.hist.data, base = state.config.links[key || (h?.unit === "day" ? "day" : "period")];
  if (!base || !h) return null;
  const u = new URL(base, location.href); // the configured link may carry its own range: replace it
  u.searchParams.set("from", String(new Date(h.start).getTime()));
  u.searchParams.set("to", String(Math.min(new Date(h.end).getTime(), Date.now())));
  return u.toString();
}

// ---------- one part: the same HTML in a pop-up and on a page ----------
const openFolds = new Set(); // which folds are open, so a redraw keeps them; a new sheet starts closed
const factsHtml = (facts) => { const l = (facts || []).filter(Boolean); return l.length ? `<dl class="facts">${l.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>` : ""; };
function foldHtml(id, label, html) {
  const on = openFolds.has(id);
  return `<div class="fold"><button type="button" class="fold-btn" data-fold="${esc(id)}" aria-expanded="${on}">${label}</button><div class="fold-body"${on ? "" : " hidden"}>${html}</div></div>`;
}
const howText = (how, link) => {
  const text = how.filter(Boolean).map((p) => (Array.isArray(p) ? `<p><b>${p[0]}</b><br>${p[1]}</p>` : p.startsWith("<") ? p : `<p>${p}</p>`)).join("");
  const href = link && (state.config.links[link] || (/^https?:/.test(link) ? link : ""));
  return text + (href ? `<p><a href="${esc(href)}" target="_blank" rel="noopener">Open in Grafana ›</a></p>` : "");
};
// "Hoe berekend": folded in a pop-up and on a phone's page; on a wide page a pop-up of its own ("how:<key>"),
// because unfolding it there stretches the card and everything beside it.
const howHtml = (id, how, link) => (wide.matches && id.startsWith("page:")
  ? `<div class="fold"><button type="button" class="fold-btn pop" data-sheet="how:${esc(id.slice(5, -4))}">Hoe berekend${CHEV}</button></div>`
  : foldHtml(id, "Hoe berekend", howText(how, link)));
document.addEventListener("click", (e) => {
  const b = e.target.closest?.(".fold-btn[data-fold]");
  if (!b) return;
  const id = b.dataset.fold, on = !openFolds.has(id);
  if (on) openFolds.add(id); else openFolds.delete(id);
  b.setAttribute("aria-expanded", on);
  b.nextElementSibling.hidden = !on;
});
function make(key) {
  const i = key.indexOf(":"), f = SHEETS[i < 0 ? key : key.slice(0, i)]; // "plug:tv": the maker "plug" for "tv"
  return f ? f(i < 0 ? undefined : key.slice(i + 1)) : null;
}
// id: where it stands ("sheet", "page"), so a fold there is its own; head false: without the value
function partHtml(p, id, head = true, split = false) {
  const chart = p.chart || "", top = head ? `<p class="big s-val num">${p.v}</p>${p.s ? `<p class="s-sub">${p.s}</p>` : ""}` : "", body = p.body || "";
  const rest = `${factsHtml(p.facts)}${p.more || ""}${p.fold ? foldHtml(`${id}/more`, ...p.fold) : ""}${p.how ? howHtml(`${id}/how`, p.how, p.link) : ""}`;
  if (split && chart) return `<div class="split side"><div>${top}${body}${rest}</div><div>${chart}</div></div>`;
  return split && top + body ? `<div class="split"><div>${top}${body}</div><div>${rest}</div></div>` : top + body + chart + rest;
}
// A brief part: a head that opens the rest (data-flat: only a title, its bubble opens the rest), and the chart. The head's elements stay and only their text
// changes, so a click or the focus survives the live updates.
function briefPart(box, key, p) {
  if (box.shownKey !== key) {
    const flat = "flat" in box.dataset, inner = `<span class="l">${p.t}<small></small></span><b></b>${flat ? "" : CHEV}`;
    box.innerHTML = `${flat ? `<div class="row head">${inner}</div>` : box.dataset.href ? `<a class="row head" href="${box.dataset.href}">${inner}</a>` : `<button type="button" class="row head" data-sheet="${esc(key)}">${inner}</button>`}<div></div>`;
    box.shownKey = key;
  }
  for (const [el, html] of [[$(".head small", box), p.s || ""], [$(".head b", box), p.v], [box.lastElementChild, p.body || ""]]) {
    if (el.shownHtml !== html) { el.innerHTML = html; el.shownHtml = html; }
  }
}
// The Stekkers page on a wide screen: a card with today's chart for every plug.
function plugCards(box) {
  const names = [...new Set([...(state.live?.data?.plugs || []), ...(state.detail?.data?.plugs || [])].map((p) => p.name))].sort((a, b) => plugLabel(a).localeCompare(plugLabel(b)));
  if (box.shownNames === names.join()) return;
  box.shownNames = names.join();
  box.innerHTML = names.map((n) => `<section class="card" data-part="plug:${esc(n)}" data-brief></section>`).join("");
}
const inView = (el) => el.getClientRects().length > 0; // not a phone's part on a wide screen, or the reverse
// Redraw the parts of the page in view. The HTML is replaced only when it changed, so a focused button
// keeps its focus; the charts are drawn anew each time.
export function refreshParts() {
  if (wide.matches) $$("main:not([hidden]) [data-plugcards]").forEach(plugCards);
  for (const box of $$("main:not([hidden]) [data-part]").filter(inView)) {
    const key = box.dataset.part, p = make(key);
    if (!p) continue;
    if ("brief" in box.dataset) { briefPart(box, key, p); p.after?.(box); continue; }
    if ("open" in box.dataset && p.fold) { p.more = p.fold[1]; p.fold = null; } // room enough: not folded
    const html = partHtml(p, `page:${key}`, !("nohead" in box.dataset), "split" in box.dataset);
    if (box.shownHtml !== html) { box.innerHTML = html; box.shownHtml = html; }
    p.after?.(box);
  }
}

// ---------- open, redraw, close ----------
function openSheet(key) {
  const dlg = $("#sheet"), fresh = !dlg.open || dlg.dataset.key !== key;
  if (fresh) openFolds.delete("sheet/how");
  const p = make(key), body = $("#sheet-body");
  if (!p) return;
  $("#sheet-title").innerHTML = p.t;
  body.innerHTML = p.html ?? partHtml(p, "sheet");
  // a new sheet (also one opened from inside another) starts at its top without a label; a redraw of
  // the same one keeps both
  if (fresh) { hideTip(); dlg.scrollTop = 0; }
  dlg.dataset.key = key;
  if (!dlg.open) dlg.showModal();
  p.after?.(body); // drawn once the sheet is open, so a chart can take the sheet's real width
}
// New data: redraw the open pop-up and the parts on the page behind it.
export function refreshSheet() {
  const dlg = $("#sheet");
  if (dlg.open && dlg.dataset.key) openSheet(dlg.dataset.key);
  refreshParts();
}

document.addEventListener("click", (e) => {
  if (e.target.closest('#sheet a[href^="#"]:not([data-sheet])')) $("#sheet").close();
  const el = e.target.closest("[data-sheet]");
  if (!el) return;
  e.preventDefault();
  openSheet(el.dataset.sheet);
});
document.addEventListener("keydown", (e) => {
  if ((e.key === "Enter" || e.key === " ") && e.target.matches?.("g[data-sheet]")) { e.preventDefault(); openSheet(e.target.dataset.sheet); }
});
$("#sheet").addEventListener("click", (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
