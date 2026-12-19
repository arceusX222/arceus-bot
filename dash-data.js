// Panel ARCEUS: pure data helpers (no DOM, no Firebase) so they can be tested in node. Only real data: missing
// values become "—", never a made-up number.
export const HISTORY_ID = "historial-alertas";
export const PERF_ID = "rendimiento-spy";
export const SIM_LABEL = "simulado 2019-2026";
export const SECTIONS = [
  { id: "inicio", label: "Inicio", short: "Inicio", icon: "M3 11 12 4l9 7v9h-6v-6H9v6H3z" },
  { id: "grafico", label: "Gráfico", short: "Gráfico", icon: "M4 19V5M4 19h16M8 15l4-5 3 3 5-6" },
  { id: "historial", label: "Historial", short: "Historial", icon: "M12 7v5l3 2M3 12a9 9 0 1 0 3-6.7M3 4v4h4" },
  { id: "rendimiento", label: "Rendimiento", short: "Rendim.", icon: "M5 20V10M12 20V4M19 20v-7" },
  { id: "lecciones", label: "Lecciones", short: "Lecciones", icon: "M4 5h7a2 2 0 0 1 2 2v12a2 2 0 0 0-2-2H4zM20 5h-7a2 2 0 0 0-2 2v12a2 2 0 0 1 2-2h7z" },
  { id: "cuenta", label: "Mi cuenta", short: "Cuenta", icon: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0" }
];
export const RANGES = [{ v: "30", label: "Últimos 30 días" }, { v: "90", label: "Últimos 90 días" }, { v: "all", label: "Todo" }];
export const ACTION_ES = { BUY: "COMPRAR", SELL: "VENDER", HOLD: "MANTENER", NONE: "NADA" };

// ---- pure helpers (tested in node) ------------------------------------------------------------------
export function sectionFromHash(hash) {
  const id = String(hash || "").replace(/^#/, "");
  return SECTIONS.some(function (s) { return s.id === id; }) ? id : "inicio";
}
export function greeting(date) {
  const hr = date.getHours();
  return hr >= 5 && hr < 12 ? "Buenos días" : hr >= 12 && hr < 20 ? "Buenas tardes" : "Buenas noches";
}
export function longDate(date) {
  return date.toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" });
}
export function isoDay(date) {
  const p = function (n) { return String(n).padStart(2, "0"); };
  return date.getFullYear() + "-" + p(date.getMonth() + 1) + "-" + p(date.getDate());
}
function dayNum(iso) { const p = String(iso).split("-").map(Number); return Date.UTC(p[0], p[1] - 1, p[2]) / 864e5; }
export function shortDay(iso) {
  const p = String(iso).split("-").map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2])).toLocaleDateString("es-ES", { day: "numeric", month: "short", timeZone: "UTC" });
}
export function num(x, nd) {
  return Number(x).toLocaleString("es-ES", { minimumFractionDigits: nd, maximumFractionDigits: nd });
}
export function pct(x, nd, sign) {
  if (x == null || !isFinite(x)) return "—";
  return (sign && x > 0 ? "+" : "") + num(x, nd == null ? 1 : nd) + " %";
}
export function docData(doc) {
  if (!doc || typeof doc.data !== "string") return null;
  try { const d = JSON.parse(doc.data); return d && typeof d === "object" ? d : null; } catch (e) { return null; }
}
export function historyRows(doc) {
  const d = docData(doc);
  if (!d || !Array.isArray(d.rows)) return [];
  return d.rows.filter(function (r) { return r && /^\d{4}-\d{2}-\d{2}$/.test(r.d) && ACTION_ES[r.a]; });
}
export function perfData(doc) {
  const d = docData(doc);
  if (!d || !d.model || !d.bh || !Array.isArray(d.curve) || !Array.isArray(d.months)) return null;
  return d;
}
export function filterRows(rows, range, todayIso) {
  if (range === "all") return rows.slice();
  const days = Number(range) || 30;
  const t = dayNum(todayIso);
  return rows.filter(function (r) { return t - dayNum(r.d) < days; });
}
export function toCSV(rows) {
  const out = ["fecha_sesion,senal,precio_cierre_previo,resultado_pct"];
  rows.forEach(function (r) {
    out.push([r.d, ACTION_ES[r.a], r.p == null ? "" : r.p, r.r == null ? "" : r.r].join(","));
  });
  return out.join("\n") + "\n";
}
// Days since the last real BUY/SELL alert; with none yet, days since the history starts (signal=false).
export function daysSinceSignal(rows, todayIso) {
  if (!rows.length) return null;
  const sig = rows.filter(function (r) { return r.a === "BUY" || r.a === "SELL"; });
  const ref = sig.length ? sig[sig.length - 1] : rows[0];
  return { days: Math.max(0, Math.round(dayNum(todayIso) - dayNum(ref.d))), since: ref.d, signal: sig.length > 0 };
}
export function kpis(o) {
  const p = o.perf, ds = daysSinceSignal(o.rows || [], o.today);
  return [
    { id: "acierto", label: "Acierto histórico", value: p && p.model.win != null ? pct(p.model.win, 1) : "—",
      note: p ? SIM_LABEL + " · " + p.model.trades + " operaciones" : "sin datos todavía" },
    { id: "operaciones", label: "Operaciones", value: p ? String(p.model.trades) : "—",
      note: p ? SIM_LABEL + " · cerradas" : "sin datos todavía" },
    { id: "dias", label: "Días desde la última señal", value: ds ? String(ds.days) : "—",
      note: !ds ? "sin historial todavía" : ds.signal ? "última: " + shortDay(ds.since)
        : "sin COMPRAR ni VENDER desde el " + shortDay(ds.since) + " (inicio del registro)" },
    { id: "suscripcion", label: "Suscripción", value: o.admin ? "Admin" : o.active ? "Activa" : "Pendiente",
      note: o.admin ? "acceso de administrador" : "gestiónala en Mi cuenta" }
  ];
}
export function notices(alertDoc, lessonDoc) {
  const out = [];
  if (alertDoc && alertDoc.alertDate) {
    const a = ACTION_ES[String(alertDoc.action || "").toUpperCase()] || "";
    out.push({ key: "alerta:" + alertDoc.alertDate + ":" + a, href: "#inicio",
      text: a && a !== "NADA" ? "Nueva señal: " + a + " " + (alertDoc.symbol || "SPY") : "Alerta del día: hoy no hay operación",
      date: alertDoc.alertDate });
  }
  if (lessonDoc && lessonDoc.alertDate) out.push({ key: "leccion:" + lessonDoc.alertDate, href: "#inicio", text: "Nueva lección: Por qué hoy", date: lessonDoc.alertDate });
  return out;
}
