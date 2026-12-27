// Chart values by finger or mouse, and swiping a sheet down to close it.

import { $, $$ } from "./util.js";

// ---------- chart values by finger or mouse, swipe a sheet down to close it ----------
// Every chart carries its values as SVG <title>s, one per bar or slot. The browser's own tooltip for
// them is slow, sits at the cursor and doesn't exist on a phone, so the titles become data-tip
// attributes (tipItems) and the app shows them itself: the nearest slot's text in a label above the
// chart, with a guide line through the slot.
// - Finger: a tap or a slide on the chart shows the value there. The label stays after the finger
//   lifts, until the next touch somewhere else.
// - Mouse: hovering is enough; the label follows the cursor and goes when it leaves the chart.
// Sheets are redrawn on every live update (refreshSheet) and screens on new data, so the label keeps
// its chart and slot by position and follows.
const SVGNS = "http://www.w3.org/2000/svg";
const tipBox = Object.assign(document.createElement("div"), { className: "tip", hidden: true });
const tipGuides = [0, 1, 2, 3].map( // one per picture in a chart
  () => { const l = document.createElementNS(SVGNS, "line"); l.setAttribute("class", "tip-guide"); return l; });
function guide(line, svg, n) {
  const bb = n.getBBox(), cx = (bb.x + bb.width / 2).toFixed(1);
  if (line.parentNode !== svg) svg.insertBefore(line, svg.firstChild); // behind the bars
  for (const [k, v] of [["x1", cx], ["x2", cx], ["y1", 4], ["y2", svg.viewBox.baseVal.height - 22]]) if (line.getAttribute(k) !== String(v)) line.setAttribute(k, v);
  return cx;
}
let tipAt = null;   // { root, n, slotN, mouse }: the nth chart of the open sheet or of the screen, the slot, and whether a mouse put it there
let scrub = null;   // the finger on a chart: { id, at }
const tipObserver = new MutationObserver((recs) => { if (recs.some((r) => r.target !== tipBox)) requestAnimationFrame(showTip); });

// A chart's slots: elements with a data-tip. Fresh drawings still carry <title>s; they move into data-tip
// here, so the browser's own tooltip never shows on top of the app's label.
function tipItems(svg) {
  for (const t of $$("title", svg)) { t.parentNode.setAttribute("data-tip", t.textContent); t.remove(); }
  return $$("[data-tip]", svg);
}
// A chart by its place: which one of the sheet or of the screen in view (both are redrawn on new data).
const place = (svg) => { const box = svg.closest(".chart"), root = box.closest("#sheet") ? "#sheet-body" : "main:not([hidden])"; return { root, n: $$(`${root} .chart`).indexOf(box) }; };
const samePlace = (a, b) => a.root === b.root && a.n === b.n;
// a chart may be several pictures under each other (level and power; Historie's comparison): sub says which one
function tipChart(at) { const box = $$(`${at.root} .chart`)[at.n]; return box ? $$("svg", box)[at.sub || 0] : null; }
// The slot under or nearest to x (horizontal distance first, vertical second: bar-only titles have gaps).
function slotAt(svg, x, y) {
  let best = -1, bestD = Infinity;
  tipItems(svg).forEach((n, i) => {
    const r = n.getBoundingClientRect();
    if (!r.width) return;
    const d = Math.max(r.left - x, x - r.right, 0) * 1000 + Math.max(r.top - y, y - r.bottom, 0);
    if (d < bestD) { bestD = d; best = i; }
  });
  return best;
}
function showTip() {
  if (!tipAt) return;
  const svg = tipChart(tipAt), n = svg && tipItems(svg)[tipAt.slotN];
  if (!n) { hideTip(); return; }
  const vb = svg.viewBox.baseVal, cx = guide(tipGuides[0], svg, n);
  // several pictures (level, and power under it): the label reads all of them at the same moment
  const parts = $$("svg", svg.closest(".chart")), r = n.getBoundingClientRect(), mid = r.left + r.width / 2;
  const slots = parts.map((p) => (p === svg ? n : tipItems(p)[slotAt(p, mid, 0)])).filter(Boolean);
  const others = slots.filter((m) => m !== n);
  tipGuides.slice(1).forEach((l, i) => { if (others[i]) guide(l, others[i].ownerSVGElement, others[i]); else l.remove(); });
  const dlg = $("#sheet"), inSheet = dlg.contains(svg), home = inSheet ? dlg : document.body; // the open sheet is in the top layer
  if (tipBox.parentNode !== home) home.append(tipBox);
  const texts = slots.map((x) => x.getAttribute("data-tip"));
  const line = texts.length > 1 ? [texts[0].replace(/ \(grenzen.*\)$/, ""), ...texts.slice(1).map((t) => t.replace(/^.*?(: | · )/, ""))].join(" · ") : texts[0];
  // many values (.chart.lines): a line each, next to the slot instead of over the chart
  const lines = svg.closest(".chart").classList.contains("lines"), text = lines ? line.replace(": ", "\n").replaceAll(" · ", "\n") : line;
  if (tipBox.textContent !== text) tipBox.textContent = text;
  tipBox.hidden = false;
  const sr = svg.getBoundingClientRect(), w = tipBox.offsetWidth, h = tipBox.offsetHeight;
  const px = sr.left + (cx / vb.width) * sr.width;
  if (lines) {
    const gap = 14, right = px + gap + w <= innerWidth - 8;
    tipBox.style.left = `${Math.round(right ? px + gap : Math.max(8, px - gap - w))}px`;
    tipBox.style.top = `${Math.round(Math.max(6, Math.min(sr.top + 4, innerHeight - h - 8)))}px`;
    return;
  }
  const ceiling = inSheet ? dlg.getBoundingClientRect().top + 6 : 6;
  tipBox.style.left = `${Math.round(Math.min(Math.max(px - w / 2, 8), innerWidth - w - 8))}px`;
  tipBox.style.top = `${Math.round(sr.top - h - 6 >= ceiling ? sr.top - h - 6 : sr.top + 4)}px`;
}
export function hideTip() {
  tipAt = null;
  tipObserver.disconnect();
  tipBox.hidden = true;
  tipGuides.forEach((l) => l.remove());
}
function tipTo(at, e, mouse) {
  const svg = tipChart(at);
  if (!svg) return;
  const slotN = slotAt(svg, e.clientX, e.clientY);
  if (slotN < 0) return;
  if (tipAt && samePlace(tipAt, at) && tipAt.sub === at.sub && tipAt.slotN === slotN && tipAt.mouse === mouse) return;
  if (!tipAt) tipObserver.observe(document.body, { childList: true, subtree: true });
  tipAt = { ...at, slotN, mouse };
  showTip();
}
const at = (svg) => ({ ...place(svg), sub: $$("svg", svg.closest(".chart")).indexOf(svg) });
// The mouse over a chart, or off it.
function hoverTo(e) {
  const svg = e.target.closest?.(".chart svg");
  if (!svg) { if (tipAt?.mouse) hideTip(); return; }
  tipTo(at(svg), e, true);
}
document.addEventListener("pointerdown", (e) => {
  scrub = null;
  if (e.pointerType === "mouse") return;
  const svg = e.target.closest?.(".chart svg");
  if (!svg) { hideTip(); return; }
  if (e.target.hasPointerCapture?.(e.pointerId)) e.target.releasePointerCapture(e.pointerId); // the slot under the finger may be redrawn
  scrub = { id: e.pointerId, at: at(svg) };
  tipTo(scrub.at, e, false);
}, true);
document.addEventListener("pointermove", (e) => {
  if (e.pointerType === "mouse") { hoverTo(e); return; }
  if (scrub && e.pointerId === scrub.id) tipTo(scrub.at, e, false);
});
document.addEventListener("pointerup", () => { scrub = null; });
document.addEventListener("pointercancel", () => { if (scrub) hideTip(); scrub = null; }); // the page took over: a vertical scroll
document.addEventListener("pointerout", (e) => { // off the chart onto nothing that moves, or out of the window
  if (e.pointerType === "mouse" && tipAt?.mouse && !e.relatedTarget?.closest?.(".chart svg")) hideTip();
});
document.addEventListener("scroll", () => { if (tipAt) showTip(); }, { capture: true, passive: true });
addEventListener("resize", () => { if (tipAt) showTip(); });

// The sheet follows a finger pulled down from its top and closes past ~a quarter of its height or on
// a quick flick; otherwise it springs back. Only while the sheet is scrolled to the top (otherwise a
// pull scrolls it up), and not from a chart (there a finger reads values). Touch events, not pointer
// events: the pull has to cancel the browser's own scrolling, decided on the first move.
{
  const dlg = $("#sheet");
  let drag = null;
  dlg.addEventListener("touchstart", (e) => {
    drag = null;
    if (e.touches.length !== 1 || dlg.scrollTop > 0 || e.target.closest(".chart svg")) return;
    const t = e.touches[0];
    drag = { x0: t.clientX, y0: t.clientY, dy: 0, on: null, lastY: t.clientY, lastT: e.timeStamp, v: 0 };
  }, { passive: true });
  dlg.addEventListener("touchmove", (e) => {
    if (!drag) return;
    const t = e.touches[0], dy = t.clientY - drag.y0;
    if (drag.on === null) {
      drag.on = dy > 0 && dy >= Math.abs(t.clientX - drag.x0) && dlg.scrollTop <= 0 && e.cancelable;
      if (!drag.on) { drag = null; return; }
      hideTip();
      dlg.classList.add("dragging");
    }
    e.preventDefault();
    if (e.timeStamp > drag.lastT) drag.v = (t.clientY - drag.lastY) / (e.timeStamp - drag.lastT);
    drag.lastY = t.clientY; drag.lastT = e.timeStamp; drag.dy = Math.max(0, dy);
    dlg.style.transform = `translateY(${drag.dy}px)`;
  }, { passive: false });
  const end = () => {
    if (!drag?.on) { drag = null; return; }
    const { dy, v } = drag;
    drag = null;
    dlg.classList.remove("dragging");
    if (dy > Math.min(140, dlg.offsetHeight * 0.25) || (v > 0.5 && dy > 24)) {
      dlg.style.transform = `translateY(${dlg.offsetHeight + 40}px)`;
      setTimeout(() => dlg.close(), 200);
    } else dlg.style.transform = "";
  };
  dlg.addEventListener("touchend", end);
  dlg.addEventListener("touchcancel", end);
  dlg.addEventListener("close", () => {
    dlg.classList.add("dragging"); // no slide-back animation on the way out
    dlg.style.transform = "";
    requestAnimationFrame(() => dlg.classList.remove("dragging"));
    if (tipAt?.root === "#sheet-body") hideTip();
  });
}
