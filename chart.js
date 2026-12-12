// SPY candle chart under the daily verdict. Data: Firestore doc content/grafico-spy (built by live/member_chart.py,
// deterministic, no AI). The chart library (TradingView Lightweight Charts, Apache-2.0, hosted in vendor/) is loaded
// only when the chart scrolls into view. Educational only: no orders, no account data.
export const CHART_ID = "grafico-spy";
export const LIB_URL = "./vendor/lightweight-charts-5.4.0.js";
export const NO_TRADE = "Hoy el modelo no ve operación";
const COLORS = { up: "#4ee3a4", down: "#ff7d86", support: "#4ee3a4", resistance: "#ff7d86", entry: "#9a8cff",
  sma: "#f4bf5b", text: "#bcc3d6", grid: "rgba(255,255,255,.06)" };

function num(x) { return typeof x === "number" && isFinite(x); }
function isDate(s) { return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s); }

// Validates the doc and that it belongs to the SAME session as the alert (never a chart of another day).
export function chartView(doc, alertDoc) {
  if (!doc || doc.id !== CHART_ID) return { ok: false, reason: "no-chart" };
  if (!alertDoc || !doc.lastBarDate || doc.lastBarDate !== alertDoc.lastBarDate) return { ok: false, reason: "date-differs" };
  if (String(doc.action || "") !== String(alertDoc.action || "").toUpperCase()) return { ok: false, reason: "action-differs" };
  let data;
  try { data = JSON.parse(doc.data); } catch (e) { return { ok: false, reason: "bad-json" }; }
  const bars = data && Array.isArray(data.bars) ? data.bars.filter(function (b) {
    return b && isDate(b.t) && num(b.o) && num(b.h) && num(b.l) && num(b.c) && b.l <= Math.min(b.o, b.c) && b.h >= Math.max(b.o, b.c);
  }) : [];
  if (bars.length < 10 || bars.length !== data.bars.length) return { ok: false, reason: "bad-bars" };
  const levels = (Array.isArray(data.levels) ? data.levels : []).filter(function (l) {
    return l && (l.kind === "support" || l.kind === "resistance") && num(l.price) && typeof l.text === "string";
  }).slice(0, 6);
  const sma = Array.isArray(data.sma200) ? data.sma200 : [];
  const tr = data.trade || {};
  const entry = doc.action === "BUY" && num(tr.entry) ? tr.entry : null;
  return { ok: true, bars: bars, levels: levels, sma: sma, entry: entry,
    tradeText: typeof tr.text === "string" ? tr.text : NO_TRADE + ".", action: doc.action, symbol: String(doc.symbol || "SPY") };
}

// Plain objects handed to the library (pure: tested in node).
export function seriesData(view) {
  const candles = view.bars.map(function (b) { return { time: b.t, open: b.o, high: b.h, low: b.l, close: b.c }; });
  const sma = [];
  view.bars.forEach(function (b, i) { if (num(view.sma[i])) sma.push({ time: b.t, value: view.sma[i] }); });
  const lines = view.levels.map(function (l) {
    return { price: l.price, color: COLORS[l.kind], title: l.kind === "support" ? "Soporte" : "Resistencia", lineStyle: 2 };
  });
  if (view.entry != null) lines.push({ price: view.entry, color: COLORS.entry, title: "Entrada", lineStyle: 0 });
  return { candles: candles, sma: sma, lines: lines };
}

function el(tag, attrs, kids) {
  const n = document.createElement(tag);
  Object.keys(attrs || {}).forEach(function (k) { if (attrs[k] != null) n.setAttribute(k, attrs[k]); });
  (kids || []).forEach(function (c) { if (c != null) n.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
  return n;
}

async function draw(box, view, loader) {
  const L = await loader();
  const sd = seriesData(view);
  const chart = L.createChart(box, {
    autoSize: true,
    layout: { background: { type: "solid", color: "transparent" }, textColor: COLORS.text, attributionLogo: true },
    grid: { vertLines: { color: COLORS.grid }, horzLines: { color: COLORS.grid } },
    rightPriceScale: { borderVisible: false }, timeScale: { borderVisible: false },
    handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
    handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: true }
  });
  const candles = chart.addSeries(L.CandlestickSeries, { upColor: COLORS.up, downColor: COLORS.down, borderVisible: false,
    wickUpColor: COLORS.up, wickDownColor: COLORS.down, priceLineVisible: false });
  candles.setData(sd.candles);
  sd.lines.forEach(function (l) {
    candles.createPriceLine({ price: l.price, color: l.color, lineWidth: 1, lineStyle: l.lineStyle, axisLabelVisible: true, title: l.title });
  });
  if (sd.sma.length) {
    const s = chart.addSeries(L.LineSeries, { color: COLORS.sma, lineWidth: 1, priceLineVisible: false, lastValueVisible: false,
      crosshairMarkerVisible: false });
    s.setData(sd.sma);
  }
  chart.timeScale().fitContent();
  return chart;
}

export function chartCard(view, opts) {
  const o = opts || {};
  const box = el("div", { class: "chart-canvas", role: "img",
    "aria-label": "Gráfico de velas diarias de " + view.symbol + " de los últimos 6 meses con soportes, resistencias y la media de 200 días" });
  const status = el("p", { class: "chart-status mut" }, ["Cargando gráfico…"]);
  box.appendChild(status);
  const notes = el("ul", { class: "chart-notes" }, view.levels.map(function (l) {
    return el("li", { class: "chart-note chart-note--" + l.kind }, [l.text]);
  }).concat([
    el("li", { class: "chart-note chart-note--sma" }, ["Línea amarilla: media de 200 días, el filtro de tendencia del modelo."]),
    el("li", { class: "chart-note chart-note--trade" + (view.entry != null ? " chart-note--entry" : "") }, [view.tradeText])
  ]));
  const wrap = el("section", { class: "chart z2", "aria-label": "Gráfico de " + view.symbol }, [
    el("h3", { class: "chart-title" }, ["Gráfico de " + view.symbol + " (velas diarias)"]),
    el("p", { class: "chart-hint mut" }, ["Arrastra para moverte y usa la rueda o pellizca para hacer zoom."]),
    box, notes]);
  const loader = o.loader || function () { return import(LIB_URL); };
  let started = false;
  function start() {
    if (started) return; started = true;
    draw(box, view, loader).then(function () { status.remove(); })
      .catch(function () { status.textContent = "No se pudo cargar el gráfico. Recarga la página."; });
  }
  if (typeof IntersectionObserver === "function" && !o.eager) {
    const io = new IntersectionObserver(function (entries) {
      if (entries.some(function (e) { return e.isIntersecting; })) { io.disconnect(); start(); }
    }, { rootMargin: "200px" });
    // Observe only once the card is in the page: an element observed while detached may never be reported.
    let tries = 0;
    (function watch() {
      if (box.isConnected) io.observe(box);
      else if (++tries < 600) requestAnimationFrame(watch);
    })();
  } else {
    start();
  }
  return wrap;
}
