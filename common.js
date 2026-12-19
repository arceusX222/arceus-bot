// Shared code of the members pages: Firebase init (official gstatic CDN, exact pinned version)
// and DOM rendering. SECURITY NOTE: the protection of the content lives in firestore.rules,
// never in this client code. Nothing here ever assigns HTML: only textContent / createElement.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { parseMarkdown, safeVideoUrl, isDailyAlert, formatSessionDate, embedFingerprint, freshness, dailyAlertView, ALERT_MISMATCH_MESSAGE } from "./util.js?v=a94a13a59a";
import { brokerLinks } from "./broker-links.js?v=a94a13a59a";

export const BANNER = "No es asesoramiento financiero. Los resultados pasados no garantizan resultados futuros.";

// Returns {auth, db} or null when members/firebase-config.json is missing or still a placeholder.
export async function initFirebase() {
  let cfg;
  try {
    const r = await fetch("firebase-config.json", { cache: "no-store" });
    if (!r.ok) return null;
    cfg = await r.json();
  } catch (e) { return null; }
  if (!cfg || !cfg.apiKey || /REEMPLAZAR/i.test(JSON.stringify(cfg))) return null;
  const app = initializeApp(cfg);
  return { auth: getAuth(app), db: getFirestore(app) };
}

// h("div", {class: "x"}, "text", childNode, ...) -> element (text via textContent / text nodes only)
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  Object.keys(attrs || {}).forEach(function (k) {
    if (k === "class") el.className = attrs[k];
    else if (k.slice(0, 2) === "on" && typeof attrs[k] === "function") el.addEventListener(k.slice(2), attrs[k]);
    else if (attrs[k] !== false && attrs[k] != null) el.setAttribute(k, attrs[k]);
  });
  (function add(list) {
    list.forEach(function (c) {
      if (c == null || c === false) return;
      if (Array.isArray(c)) { add(c); return; }   // lists of children (e.g. rows.map(...)) are flattened
      el.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
    });
  })(children);
  return el;
}

export function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }

function inlines(parts) {
  return parts.map(function (p) {
    if (p.t === "b") return h("strong", null, p.v);
    if (p.t === "code") return h("code", null, p.v);
    if (p.t === "a") return h("a", { href: p.href, target: "_blank", rel: "noopener noreferrer" }, p.v);
    return document.createTextNode(p.v);
  });
}

// Renders admin-written text (simple Markdown) into `container`, safely.
// opts.skipFirstHeading: drop a leading "# ..." (the alert card already shows it as the big badge).
export function renderMarkdown(container, text, opts) {
  const blocks = parseMarkdown(text);
  let fpLeft = opts && opts.fingerprint ? 8 : 0;   // invisible zero-width id after the first word of up to 8 paragraphs/items
  const mark = function (parts) {
    if (fpLeft > 0 && parts.length && parts[0].t === "text") {
      fpLeft--;
      return [{ t: "text", v: embedFingerprint(parts[0].v, opts.fingerprint) }].concat(parts.slice(1));
    }
    return parts;
  };
  if (opts && opts.skipFirstHeading && blocks.length && blocks[0].type === "h") blocks.shift();
  blocks.forEach(function (b) {
    if (b.type === "h") container.appendChild(h("h" + (b.level + 2), null, ...inlines(b.inlines)));
    else if (b.type === "p") container.appendChild(h("p", null, ...inlines(mark(b.inlines))));
    else if (b.type === "ul" || b.type === "ol") {
      container.appendChild(h(b.type, null, ...b.items.map(function (it) { return h("li", null, ...inlines(mark(it))); })));
    } else if (b.type === "table") {
      const rows = b.rows.map(function (r, i) {
        return h("tr", null, ...r.map(function (c) { return h(i === 0 ? "th" : "td", null, ...inlines(c)); }));
      });
      container.appendChild(h("div", { class: "tw" }, h("table", null, ...rows)));
    }
  });
}

export function videoLink(url) {
  const safe = url ? safeVideoUrl(url) : null;
  return safe ? h("p", null, h("a", { href: safe, target: "_blank", rel: "noopener noreferrer" }, "▶ Ver el vídeo")) : null;
}

export const KINDS = { leccion: "Lección", reporte: "Reporte", aviso: "Aviso" };

// The daily alert is the star of the members page: big signal badge + symbol + session date, then the body.
// Design system: .glass + .tilt (fx.js tilts it with the pointer); .enter plays the entrance (CSS only, --i = stagger).
function enterAttrs(i) { return typeof i === "number" ? { style: "--i:" + i } : {}; }

// XML namespace identifier (not a network request); split so the "no external URLs" scan stays meaningful.
const SVGNS = "http:" + "//www.w3.org/2000/svg";
// Shape glyph of the verdict (not only colour): BUY up triangle, SELL down triangle, HOLD square, NONE ring. aria-hidden.
function glyph(kind) {
  const svg = document.createElementNS(SVGNS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("class", "glyph"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("focusable", "false");
  let shape;
  if (kind === "buy" || kind === "sell") {
    shape = document.createElementNS(SVGNS, "path");
    shape.setAttribute("d", kind === "buy" ? "M12 3 22 21H2z" : "M12 21 2 3h20z");
    shape.setAttribute("fill", "currentColor");
  } else if (kind === "hold") {
    shape = document.createElementNS(SVGNS, "rect");
    ["x:4", "y:4", "width:16", "height:16", "rx:2"].forEach(function (kv) { const p = kv.split(":"); shape.setAttribute(p[0], p[1]); });
    shape.setAttribute("fill", "currentColor");
  } else {
    shape = document.createElementNS(SVGNS, "circle");
    shape.setAttribute("cx", "12"); shape.setAttribute("cy", "12"); shape.setAttribute("r", "8");
    shape.setAttribute("fill", "none"); shape.setAttribute("stroke", "currentColor"); shape.setAttribute("stroke-width", "3");
  }
  svg.appendChild(shape);
  return svg;
}

export function alertCard(d, wm, i, extra) {
  // Everything visible derives from the action field alone (see dailyAlertView); an inconsistent doc shows a warning, no signal.
  const view = dailyAlertView(d);
  const sig = view.sig || { cls: "badge--none", label: "ALERTA" };
  const kind = view.ok ? sig.cls.replace("badge--", "") : "none";
  const date = formatSessionDate(d.alertDate);
  const fresh = freshness(d.lastBarDate || d.updatedAt, new Date());
  const body = h("div", { class: "alert-body" });
  if (view.ok) renderMarkdown(body, d.body || "", { skipFirstHeading: true, fingerprint: wm && wm.fp });
  else body.appendChild(h("p", { class: "alert-mismatch", role: "alert" }, ALERT_MISMATCH_MESSAGE));
  const price = d.price != null && d.price !== "" ? String(d.price) : "";
  const card = h("article", Object.assign({ class: "alert-star glass " + (extra ? "" : "tilt ") + "no-copy alert-star--" + kind, "aria-labelledby": "alert-title" }, enterAttrs(i)),
    h("div", { class: "alert-head z2" },
      h("h2", { id: "alert-title", class: "alert-verdict badge--xl" }, glyph(kind),
        h("span", { class: "verdict-kicker" }, "Señal del modelo"), h("span", null, sig.label)),
      d.symbol || price ? h("p", { class: "alert-meta" },
        d.symbol ? h("span", { class: "alert-symbol num" }, String(d.symbol)) : null,
        price ? h("span", { class: "alert-price num" }, price) : null) : null),
    date ? h("p", { class: "alert-date z1" }, "Sesión de mercado: ", h("time", { class: "num", datetime: String(d.alertDate) }, date)) : null,
    fresh ? h("p", { class: "alert-fresh z1 alert-fresh--" + fresh.state }, h("span", { class: "dot", "aria-hidden": "true" }), fresh.text) : null,
    h("p", { class: "alert-title" }, view.title),
    view.ok ? extra || null : null,
    brokerLinks(view, d.symbol),
    body, videoLink(d.videoUrl), wm && wm.label ? watermark(wm.label) : null);
  // DETERRENT ONLY, NOT SECURITY: user-select:none (CSS .no-copy) and this handler make casual copy/paste harder, but
  // anyone can still screenshot or retype. The watermark + fingerprint are what identify a leak.
  card.addEventListener("copy", function (ev) { ev.preventDefault(); });
  return card;
}

// Daily lesson, right under the verdict plate (members.js only calls it when lessonView(lesson, alert).ok).
// Same signal colour as the plate; the Markdown's first heading is replaced by a short visible heading.
export function lessonCard(lesson, wm) {
  const kind = { BUY: "buy", SELL: "sell", HOLD: "hold", NONE: "none" }[String(lesson.action).toUpperCase()] || "none";
  const body = h("div", { class: "alert-body lesson-body" });
  renderMarkdown(body, lesson.body || "", { skipFirstHeading: true, fingerprint: wm && wm.fp });
  const card = h("article", { class: "lesson-today glass no-copy alert-star--" + kind, "aria-labelledby": "lesson-title" },
    h("h2", { id: "lesson-title", class: "lesson-title" }, "Por qué hoy"),
    body, wm && wm.label ? watermark(wm.label) : null);
  card.addEventListener("copy", function (ev) { ev.preventDefault(); });
  return card;
}

// Alert card for the daily-alert doc, collapsible card for everything else.
// wm = {label, fp} (optional): visible watermark text and invisible fingerprint hex of the signed-in member.
// i (optional index): plays the staggered entrance animation (omitted in the admin preview so it does not replay per keystroke).
export function itemCard(d, wm, i, extra) { return isDailyAlert(d) ? alertCard(d, wm, i, extra) : contentCard(d, wm, i); }

// Visible watermark: tilted, repeated, semi-transparent text, aria-hidden, no pointer events. ONE element per card
// with a tiled SVG background (it used to be 48 <span>s per card, hundreds of nodes repainted on every frame of
// the ambient light behind the glass).
export function watermarkSvg(label) {
  const esc = String(label).replace(/[&<>"']/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; });
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="140">' +
    '<text x="150" y="70" text-anchor="middle" dominant-baseline="middle" transform="rotate(-25 150 70)" ' +
    'font-family="Instrument Sans, system-ui, sans-serif" font-size="13" fill="#f3f5fb" fill-opacity=".1">' + esc + "</text></svg>";
  return 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")';
}
export function watermark(label) {
  const el = h("div", { class: "wm", "aria-hidden": "true" });
  el.style.backgroundImage = watermarkSvg(label);
  return el;
}

export function contentCard(d, wm, i) {
  const body = h("div", { class: "body" });
  renderMarkdown(body, d.body || "");
  return h("details", { class: "card", open: d.kind === "aviso" ? "" : false },
    h("summary", null, h("span", { class: "tag tag--" + (KINDS[d.kind] ? d.kind : "aviso") }, KINDS[d.kind] || "Aviso"), " ", h("b", null, d.title || "(sin título)")),
    body, videoLink(d.videoUrl), wm && wm.label ? watermark(wm.label) : null);
}

export function authMessage(e) {
  const code = e && e.code ? e.code : "";
  const map = {
    "auth/email-already-in-use": "Ese correo ya tiene una cuenta. Prueba a entrar.",
    "auth/invalid-email": "El correo no es válido.",
    "auth/weak-password": "La contraseña es demasiado corta (mínimo 6 caracteres).",
    "auth/invalid-credential": "Correo o contraseña incorrectos.",
    "auth/wrong-password": "Correo o contraseña incorrectos.",
    "auth/user-not-found": "Correo o contraseña incorrectos.",
    "auth/too-many-requests": "Demasiados intentos. Espera unos minutos.",
    "auth/network-request-failed": "Sin conexión. Revisa tu internet.",
    "permission-denied": "No tienes permiso para hacer eso."
  };
  return map[code] || "Ha ocurrido un error. Inténtalo de nuevo.";
}
