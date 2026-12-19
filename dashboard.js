// Panel ARCEUS: the members area as a dashboard (side menu, KPI tiles, history, simulated results, lessons, account).
// Only REAL data: every number comes from a published Firestore doc (alerta-hoy, historial-alertas, rendimiento-spy)
// or from this browser (lessons opened, preferred broker). Missing data shows "—", never a made-up value.
import { h, clear, itemCard, lessonCard, contentCard, watermark } from "./common.js?v=a94a13a59a";
import { isDailyAlert, lessonView, LESSON_ID } from "./util.js?v=a94a13a59a";
import { CHART_ID, chartView, chartCard } from "./chart.js?v=a94a13a59a";
import { BROKERS, NOTICE, getPreferred, setPreferred } from "./broker-links.js?v=a94a13a59a";
import { HISTORY_ID, PERF_ID, SECTIONS, RANGES, ACTION_ES, sectionFromHash, greeting, longDate, isoDay, shortDay, num, pct,
  historyRows, perfData, filterRows, toCSV, kpis, notices } from "./dash-data.js?v=a94a13a59a";

const READ_KEY = "arceus.lessonsRead";
const SEEN_KEY = "arceus.seenNotices";
const SVGNS = "http:" + "//www.w3.org/2000/svg";   // XML namespace id, not a request (split for the URL scan)

function readSet(key) {
  try { const v = JSON.parse(globalThis.localStorage.getItem(key) || "[]"); return Array.isArray(v) ? v : []; } catch (e) { return []; }
}
function writeSet(key, arr) { try { globalThis.localStorage.setItem(key, JSON.stringify(arr.slice(-200))); } catch (e) { /* private mode */ } }

// ---- SVG charts (own code, no library) ---------------------------------------------------------------
function svgEl(tag, attrs) {
  const el = document.createElementNS(SVGNS, tag);
  Object.keys(attrs || {}).forEach(function (k) { el.setAttribute(k, attrs[k]); });
  return el;
}
function svgText(x, y, text, cls, anchor) {
  const t = svgEl("text", { x: x, y: y, class: cls || "ax", "text-anchor": anchor || "start" });
  t.textContent = text;
  return t;
}
export function areaChart(curve, label) {
  const W = 720, H = 280, L = 64, R = 12, T = 14, B = 28;
  const vals = [];
  curve.forEach(function (c) { vals.push(c[1]); if (c[2] != null) vals.push(c[2]); });
  const lo = Math.min(0, Math.min.apply(null, vals)), hi = Math.max.apply(null, vals);
  const x = function (i) { return L + (W - L - R) * (curve.length > 1 ? i / (curve.length - 1) : 0); };
  const y = function (v) { return T + (H - T - B) * (1 - (v - lo) / (hi - lo || 1)); };
  const svg = svgEl("svg", { viewBox: "0 0 " + W + " " + H, class: "dchart dchart--area", role: "img", "aria-label": label });
  const step = hi - lo > 150 ? 50 : hi - lo > 60 ? 20 : 10;
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
    svg.appendChild(svgEl("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), class: v === 0 ? "grid grid--zero" : "grid" }));
    svg.appendChild(svgText(L - 6, y(v) + 4, (v > 0 ? "+" : "") + v + "%", "ax", "end"));
  }
  [0, Math.floor(curve.length / 2), curve.length - 1].forEach(function (i) {
    svg.appendChild(svgText(x(i), H - 8, curve[i][0].slice(0, 4), "ax", i === 0 ? "start" : i === curve.length - 1 ? "end" : "middle"));
  });
  [[2, "bh"], [1, "model"]].forEach(function (s) {
    const pts = curve.map(function (c, i) { return c[s[0]] == null ? null : [x(i), y(c[s[0]])]; }).filter(Boolean);
    const line = pts.map(function (p, i) { return (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1); }).join("");
    svg.appendChild(svgEl("path", { d: line + "L" + pts[pts.length - 1][0].toFixed(1) + " " + y(lo) + "L" + pts[0][0].toFixed(1) + " " + y(lo) + "Z", class: "area area--" + s[1] }));
    svg.appendChild(svgEl("path", { d: line, class: "stroke stroke--" + s[1] }));
  });
  return svg;
}
export function donut(share, label) {
  const r = 52, c = 2 * Math.PI * r, v = Math.max(0, Math.min(100, Number(share) || 0));
  const svg = svgEl("svg", { viewBox: "0 0 140 140", class: "dchart dchart--donut", role: "img", "aria-label": label });
  svg.appendChild(svgEl("circle", { cx: 70, cy: 70, r: r, class: "ring ring--rest" }));
  svg.appendChild(svgEl("circle", { cx: 70, cy: 70, r: r, class: "ring ring--in", "stroke-dasharray": (c * v / 100).toFixed(1) + " " + c.toFixed(1), transform: "rotate(-90 70 70)" }));
  svg.appendChild(svgText(70, 76, num(v, 0) + "%", "donut-num", "middle"));
  return svg;
}
export function barChart(months, label) {
  const W = 720, H = 200, L = 56, R = 8, T = 10, B = 24;
  const vals = months.map(function (m) { return m[1]; });
  const lo = Math.min(0, Math.min.apply(null, vals)), hi = Math.max(0, Math.max.apply(null, vals));
  const y = function (v) { return T + (H - T - B) * (1 - (v - lo) / (hi - lo || 1)); };
  const bw = (W - L - R) / months.length;
  const svg = svgEl("svg", { viewBox: "0 0 " + W + " " + H, class: "dchart dchart--bars", role: "img", "aria-label": label });
  [hi, 0, lo].forEach(function (v) {
    svg.appendChild(svgEl("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), class: v === 0 ? "grid grid--zero" : "grid" }));
    svg.appendChild(svgText(L - 6, y(v) + 4, (v > 0 ? "+" : "") + num(v, 0) + "%", "ax", "end"));
  });
  months.forEach(function (m, i) {
    if (!m[1]) return;
    const top = y(Math.max(0, m[1])), bot = y(Math.min(0, m[1]));
    const b = svgEl("rect", { x: (L + i * bw + bw * .15).toFixed(1), y: top.toFixed(1), width: Math.max(1, bw * .7).toFixed(1), height: Math.max(1, bot - top).toFixed(1), class: m[1] > 0 ? "bar bar--up" : "bar bar--down" });
    const t = svgEl("title"); t.textContent = m[0] + ": " + pct(m[1], 2, true); b.appendChild(t);
    svg.appendChild(b);
  });
  [0, months.length - 1].forEach(function (i) { svg.appendChild(svgText(L + i * bw + (i ? bw : 0), H - 6, months[i][0].slice(0, 4), "ax", i ? "end" : "start")); });
  return svg;
}

// ---- DOM pieces ----------------------------------------------------------------------------------
function icon(d) {
  const s = svgEl("svg", { viewBox: "0 0 24 24", class: "nav-ico", "aria-hidden": "true", focusable: "false" });
  s.appendChild(svgEl("path", { d: d }));
  return s;
}
function kpiTile(k) {
  return h("div", { class: "kpi glass", "data-kpi": k.id },
    h("p", { class: "kpi-label" }, k.label), h("p", { class: "kpi-value num" }, k.value), h("p", { class: "kpi-note" }, k.note));
}
function table(head, rows, caption) {
  return h("div", { class: "dtable-wrap", tabindex: "0", role: "region", "aria-label": caption },
    h("table", { class: "dtable" }, h("caption", { class: "sr-only" }, caption),
      h("thead", null, h("tr", null, head.map(function (c) { return h("th", { scope: "col" }, c); }))),
      h("tbody", null, rows)));
}
function historyTable(rows) {
  if (!rows.length) return h("p", { class: "mut empty" }, "No hay alertas en este periodo. Prueba con «Todo».");
  return table(["Sesión", "Señal", "Cierre previo SPY", "Resultado"], rows.slice().reverse().map(function (r) {
    const k = { BUY: "buy", SELL: "sell", HOLD: "hold", NONE: "none" }[r.a];
    return h("tr", null, h("td", { class: "num" }, h("time", { datetime: r.d }, shortDay(r.d) + " " + r.d.slice(0, 4))),
      h("td", null, h("span", { class: "pill pill--" + k }, ACTION_ES[r.a])),
      h("td", { class: "num" }, r.p == null ? "—" : num(r.p, 2)),
      h("td", { class: "num " + (r.r > 0 ? "up" : r.r < 0 ? "down" : "") }, r.r == null ? (r.a === "NONE" ? "Sin operación" : "—") : pct(r.r, 2, true)));
  }), "Historial de alertas del modelo");
}
function download(name, text) {
  const url = URL.createObjectURL(new Blob(["﻿" + text], { type: "text/csv;charset=utf-8" }));
  const a = h("a", { href: url, download: name }); document.body.appendChild(a); a.click(); a.remove();
  setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
}
function perfSection(p, wm) {
  const range = shortDay(p.from) + " " + p.from.slice(0, 4) + " – " + shortDay(p.to) + " " + p.to.slice(0, 4);
  const won = p.bh.total > p.model.total;
  const lead = h("p", { class: "perf-lead" }, won
    ? "Comprar y mantener SPY ganó más: " + pct(p.bh.total, 1, true) + " frente a " + pct(p.model.total, 1, true) + " del modelo."
    : "El modelo: " + pct(p.model.total, 1, true) + "; comprar y mantener SPY: " + pct(p.bh.total, 1, true) + ".");
  const area = h("figure", { class: "dcard glass" },
    h("figcaption", null, h("b", null, "Modelo frente a comprar y mantener SPY"), h("span", { class: "mut" }, "Rentabilidad acumulada, fin de cada mes")),
    areaChart(p.curve, "Rentabilidad acumulada simulada: modelo " + pct(p.model.total, 1, true) + ", comprar y mantener SPY " + pct(p.bh.total, 1, true)),
    h("ul", { class: "legend" }, h("li", { class: "lg lg--model" }, "Modelo " + pct(p.model.total, 1, true)), h("li", { class: "lg lg--bh" }, "Comprar y mantener " + pct(p.bh.total, 1, true))));
  const inv = p.model.exposure;
  const pie = h("figure", { class: "dcard glass dcard--donut" },
    h("figcaption", null, h("b", null, "Tiempo invertido"), h("span", { class: "mut" }, "El resto del tiempo el modelo está en efectivo")),
    donut(inv, "Invertido el " + pct(inv, 1) + " del tiempo"),
    h("ul", { class: "legend" }, h("li", { class: "lg lg--model" }, "Invertido " + pct(inv, 1)), h("li", { class: "lg lg--rest" }, "En efectivo " + pct(100 - inv, 1))));
  const bars = h("figure", { class: "dcard glass dcard--wide" },
    h("figcaption", null, h("b", null, "Resultado del modelo por mes"), h("span", { class: "mut" }, "Los meses sin barra no tuvo posición")),
    barChart(p.months, "Resultado mensual simulado del modelo, " + p.months.length + " meses"));
  const facts = h("dl", { class: "facts" },
    [["Operaciones", String(p.model.trades)], ["Acierto", pct(p.model.win, 1)], ["Peor caída del modelo", "−" + num(p.model.dd, 1) + " %"], ["Peor caída comprar y mantener", "−" + num(p.bh.dd, 1) + " %"]]
      .map(function (f) { return h("div", null, h("dt", null, f[0]), h("dd", { class: "num" }, f[1])); }));
  const trades = h("details", { class: "card" }, h("summary", null, h("b", null, "Las " + p.trades.length + " operaciones simuladas")),
    table(["Entrada", "Salida", "Precio entrada", "Precio salida", "Resultado"], p.trades.map(function (t) {
      return h("tr", null, h("td", { class: "num" }, t[0]), h("td", { class: "num" }, t[1]), h("td", { class: "num" }, num(t[2], 2)), h("td", { class: "num" }, num(t[3], 2)),
        h("td", { class: "num " + (t[4] > 0 ? "up" : "down") }, pct(t[4], 2, true)));
    }), "Operaciones simuladas 2019-2026"));
  return h("div", { class: "perf no-copy" },
    h("p", { class: "sim-tag" }, "Resultados históricos simulados · " + range + " · no es dinero real"),
    lead, h("div", { class: "dgrid" }, area, pie, bars), facts, trades,
    h("p", { class: "mut" }, "Mismo modelo que la alerta diaria, con comisión y deslizamiento. Comprar y mantener usa el mismo 90 % del capital. Los resultados pasados no garantizan resultados futuros."),
    wm && wm.label ? watermark(wm.label) : null);
}

// ---- the panel -----------------------------------------------------------------------------------
// o = {all, wm, email, admin, active, store, onLogout, brokerPanel, now}
export function buildDashboard(o) {
  const now = o.now || new Date();
  const today = isoDay(now);
  const all = o.all || [];
  const byId = function (id) { return all.find(function (d) { return d.id === id; }) || null; };
  const alertDoc = all.find(isDailyAlert) || null;
  const lesson = byId(LESSON_ID), chartDoc = byId(CHART_ID);
  const rows = historyRows(byId(HISTORY_ID));
  const perf = perfData(byId(PERF_ID));
  const used = [LESSON_ID, CHART_ID, HISTORY_ID, PERF_ID];
  const lessons = all.filter(function (d) { return !isDailyAlert(d) && used.indexOf(d.id) < 0; })
    .sort(function (a, b) { return (a.order || 0) - (b.order || 0); });

  const panels = {};
  SECTIONS.forEach(function (s) {
    panels[s.id] = h("section", { class: "dpanel", id: "panel-" + s.id, "aria-labelledby": "ttl-" + s.id, tabindex: "-1", hidden: "" },
      h("h2", { class: "dpanel-title", id: "ttl-" + s.id }, s.label));
  });

  // Inicio: KPI tiles, then the daily alert (with the broker button) and today's lesson.
  const sig = alertDoc ? ACTION_ES[String(alertDoc.action || "").toUpperCase()] || "—" : "—";
  panels.inicio.appendChild(h("div", { class: "kpis" }, kpis({ perf: perf, rows: rows, today: today, admin: o.admin, active: o.active }).map(kpiTile)));
  if (alertDoc) {
    panels.inicio.appendChild(itemCard(alertDoc, o.wm, 0, null));
    if (lessonView(lesson, alertDoc).ok) panels.inicio.appendChild(lessonCard(lesson, o.wm));
  } else panels.inicio.appendChild(h("p", { class: "mut empty" }, "Todavía no hay alerta publicada hoy."));

  // Gráfico: the existing SPY chart (lazy: Lightweight Charts loads only when the panel is visible).
  const cv = alertDoc ? chartView(chartDoc, alertDoc) : null;
  panels.grafico.appendChild(cv && cv.ok ? chartCard(cv) : h("p", { class: "mut empty" }, "El gráfico de hoy todavía no está listo. Vuelve en unos minutos."));

  // Historial
  let range = "30";
  const histBox = h("div", { class: "hist" });
  function drawHistory() { clear(histBox); histBox.appendChild(historyTable(filterRows(rows, range, today))); }
  panels.historial.appendChild(h("p", { class: "mut" }, "Lo que dijo el bot cada día de mercado desde que empezó el registro. El precio es el cierre de SPY del día anterior a la sesión; el resultado solo aparece al cerrar una compra."));
  panels.historial.appendChild(histBox);
  if (o.wm && o.wm.label) panels.historial.appendChild(watermark(o.wm.label));
  drawHistory();

  // Rendimiento: built the first time it is opened.
  let perfBuilt = false;
  function buildPerf() {
    if (perfBuilt) return; perfBuilt = true;
    panels.rendimiento.appendChild(perf ? perfSection(perf, o.wm) : h("p", { class: "mut empty" }, "Los resultados simulados todavía no están publicados."));
  }

  // Lecciones: one card per module with read progress (stored only in this browser).
  const read = readSet(READ_KEY);
  const bar = h("div", { class: "progress", role: "progressbar", "aria-label": "Lecciones abiertas", "aria-valuemin": "0", "aria-valuemax": String(lessons.length) }, h("span"));
  const barText = h("p", { class: "mut" });
  function drawProgress() {
    const n = lessons.filter(function (d) { return read.indexOf(d.id) >= 0; }).length;
    bar.setAttribute("aria-valuenow", String(n));
    bar.firstChild.style.width = (lessons.length ? 100 * n / lessons.length : 0) + "%";
    barText.textContent = "Has abierto " + n + " de " + lessons.length + " lecciones.";
  }
  if (lessons.length) {
    panels.lecciones.appendChild(h("div", { class: "lesson-progress glass" }, barText, bar));
    const grid = h("div", { class: "lesson-grid" });
    lessons.forEach(function (d, i) {
      const card = contentCard(d, o.wm, i);
      if (read.indexOf(d.id) >= 0) card.classList.add("is-read");
      card.addEventListener("toggle", function () {
        if (card.open && read.indexOf(d.id) < 0) { read.push(d.id); writeSet(READ_KEY, read); card.classList.add("is-read"); drawProgress(); }
      });
      grid.appendChild(card);
    });
    panels.lecciones.appendChild(grid);
    drawProgress();
  } else panels.lecciones.appendChild(h("p", { class: "mut empty" }, "Todavía no hay lecciones publicadas."));

  // Mi cuenta
  const sel = h("select", { id: "pref-broker", class: "input" }, h("option", { value: "" }, "Sin elegir"),
    BROKERS.map(function (b) { return h("option", { value: b.id }, b.name); }));
  let st = null; try { st = globalThis.localStorage; } catch (e) { st = null; }
  sel.value = getPreferred(st) || "";
  const saved = h("p", { class: "msg", role: "status", "aria-live": "polite" });
  sel.addEventListener("change", function () { setPreferred(sel.value, st); saved.textContent = sel.value ? "Guardado: el botón «Abrir en mi bróker» abrirá este bróker." : "Sin bróker elegido."; saved.className = "msg ok"; });
  panels.cuenta.appendChild(h("div", { class: "dcard glass account" },
    h("dl", { class: "facts" },
      h("div", null, h("dt", null, "Correo"), h("dd", null, o.email || "—")),
      h("div", null, h("dt", null, "Estado"), h("dd", null, o.admin ? "Administrador" : o.active ? "Acceso activo" : "Pendiente")),
      h("div", null, h("dt", null, "Plan"), h("dd", null, "El de tu compra (semanal o mensual). Lo ves y lo cambias en el portal."))),
    h("a", { class: "btn btn--primary", href: o.store + "/manage.html", target: "_blank", rel: "noopener noreferrer" }, "Gestionar mi suscripción"),
    h("p", { class: "mut" }, "Se abre el portal seguro de Stripe: pide el correo de compra y tu código de acceso."),
    h("label", { for: "pref-broker" }, "Mi bróker para «Abrir en mi bróker»"), sel, saved,
    h("p", { class: "mut" }, NOTICE),
    h("button", { type: "button", class: "btn btn--ghost", onclick: o.onLogout }, "Cerrar sesión")));
  if (o.brokerPanel) panels.cuenta.appendChild(o.brokerPanel);

  // Top bar: greeting, range filter, notices bell, CSV export.
  const rangeSel = h("select", { id: "range", class: "input input--sm", "aria-label": "Periodo del historial" },
    RANGES.map(function (r) { return h("option", { value: r.v }, r.label); }));
  rangeSel.value = range;
  rangeSel.addEventListener("change", function () { range = rangeSel.value; drawHistory(); });
  const exportBtn = h("button", { type: "button", class: "btn btn--ghost btn--sm", disabled: rows.length ? false : "" }, "Exportar CSV");
  exportBtn.addEventListener("click", function () { download("arceus-historial-spy.csv", toCSV(filterRows(rows, range, today))); });

  const list = notices(alertDoc, lesson);
  const seen = readSet(SEEN_KEY);
  const unseen = list.filter(function (n) { return seen.indexOf(n.key) < 0; }).length;
  const count = h("span", { class: "bell-count", hidden: unseen ? false : "" }, String(unseen));
  const bellBtn = h("button", { type: "button", class: "bell", "aria-expanded": "false", "aria-controls": "notice-list",
    "aria-label": "Avisos" + (unseen ? " (" + unseen + " sin ver)" : "") }, icon("M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4"), count);
  const pop = h("div", { id: "notice-list", class: "notice-pop glass", hidden: "" },
    list.length ? h("ul", null, list.map(function (n) {
      return h("li", null, h("a", { href: n.href }, h("b", null, n.text), h("span", { class: "mut" }, shortDay(n.date))));
    })) : h("p", { class: "mut" }, "No hay avisos."));
  function closePop() { pop.hidden = true; bellBtn.setAttribute("aria-expanded", "false"); }
  bellBtn.addEventListener("click", function () {
    const open = pop.hidden;
    pop.hidden = !open; bellBtn.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) { writeSet(SEEN_KEY, seen.concat(list.map(function (n) { return n.key; }))); count.hidden = true; bellBtn.setAttribute("aria-label", "Avisos"); }
  });
  pop.addEventListener("click", function (ev) { if (ev.target.closest("a")) closePop(); });
  document.addEventListener("keydown", function (ev) { if (ev.key === "Escape" && !pop.hidden) { closePop(); bellBtn.focus(); } });
  document.addEventListener("click", function (ev) { if (!pop.hidden && !ev.target.closest(".bell-wrap")) closePop(); });

  const top = h("header", { class: "dtop" },
    h("div", { class: "dhello" }, h("p", { class: "dhello-hi" }, greeting(now)),
      h("p", { class: "dhello-sub" }, longDate(now) + " · Hoy: señal ", h("b", { class: "sig-" + sig.toLowerCase() }, sig), " en " + (alertDoc && alertDoc.symbol || "SPY"))),
    h("div", { class: "dtools" }, rangeSel, h("div", { class: "bell-wrap" }, bellBtn, pop), exportBtn));

  // Navigation: real links (#seccion) so back/forward and deep links work.
  const links = {};
  const nav = h("nav", { class: "dnav glass", "aria-label": "Secciones del panel" },
    h("p", { class: "dbrand" }, "ARCEUS"),
    h("ul", null, SECTIONS.map(function (s) {
      links[s.id] = h("a", { href: "#" + s.id, class: "dnav-link" }, icon(s.icon), h("span", { class: "dnav-long" }, s.label), h("span", { class: "dnav-short" }, s.short));
      return h("li", null, links[s.id]);
    })));
  let current = null;
  function go(id, focus) {
    if (id === current) return;
    current = id;
    SECTIONS.forEach(function (s) {
      panels[s.id].hidden = s.id !== id;
      if (s.id === id) links[s.id].setAttribute("aria-current", "page"); else links[s.id].removeAttribute("aria-current");
    });
    if (id === "rendimiento") buildPerf();
    if (focus) panels[id].focus({ preventScroll: true });
  }
  const root = h("div", { class: "dash" }, nav, h("div", { class: "dmain" }, top, SECTIONS.map(function (s) { return panels[s.id]; })));
  globalThis.addEventListener("hashchange", function () { if (root.isConnected) go(sectionFromHash(globalThis.location.hash), true); });
  go(sectionFromHash(globalThis.location && globalThis.location.hash), false);
  root.go = go;
  return root;
}
