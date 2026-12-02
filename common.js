// Shared code of the members pages: Firebase init (official gstatic CDN, exact pinned version)
// and DOM rendering. SECURITY NOTE: the protection of the content lives in firestore.rules,
// never in this client code. Nothing here ever assigns HTML: only textContent / createElement.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { parseMarkdown, safeVideoUrl, alertSignal, isDailyAlert, formatSessionDate, embedFingerprint } from "./util.js";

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
  children.forEach(function (c) {
    if (c == null || c === false) return;
    el.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
  });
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

export function alertCard(d, wm, i) {
  const sig = alertSignal(d) || { cls: "badge--none", label: "ALERTA" };
  const date = formatSessionDate(d.alertDate);
  const body = h("div", { class: "alert-body" });
  renderMarkdown(body, d.body || "", { skipFirstHeading: true, fingerprint: wm && wm.fp });
  const price = d.price != null && d.price !== "" ? String(d.price) : "";
  const card = h("article", Object.assign({ class: "alert-star glass tilt no-copy" + (typeof i === "number" ? " enter " : " ") + sig.cls.replace("badge--", "alert-star--"), "aria-labelledby": "alert-title" }, enterAttrs(i)),
    h("div", { class: "alert-head z2" },
      h("span", { class: "badge badge--xl " + sig.cls }, sig.label),
      d.symbol ? h("span", { class: "alert-symbol num" }, String(d.symbol)) : null,
      price ? h("span", { class: "alert-price num" }, price) : null),
    date ? h("p", { class: "alert-date z1" }, "Sesión de mercado: ", h("time", { class: "num", datetime: String(d.alertDate) }, date)) : null,
    h("h2", { id: "alert-title", class: "alert-title" }, d.title || "Alerta del día"),
    body, videoLink(d.videoUrl), wm && wm.label ? watermark(wm.label) : null);
  // DETERRENT ONLY, NOT SECURITY: user-select:none (CSS .no-copy) and this handler make casual copy/paste harder, but
  // anyone can still screenshot or retype. The watermark + fingerprint are what identify a leak.
  card.addEventListener("copy", function (ev) { ev.preventDefault(); });
  return card;
}

// Alert card for the daily-alert doc, collapsible card for everything else.
// wm = {label, fp} (optional): visible watermark text and invisible fingerprint hex of the signed-in member.
// i (optional index): plays the staggered entrance animation (omitted in the admin preview so it does not replay per keystroke).
export function itemCard(d, wm, i) { return isDailyAlert(d) ? alertCard(d, wm, i) : contentCard(d, wm, i); }

// Visible watermark: tilted, repeated, semi-transparent text. DOM + CSS only (spans), aria-hidden, no pointer events.
export function watermark(label) {
  const grid = h("div", { class: "wm-grid" });
  for (let i = 0; i < 48; i++) grid.appendChild(h("span", null, label));
  return h("div", { class: "wm", "aria-hidden": "true" }, grid);
}

export function contentCard(d, wm, i) {
  const body = h("div", { class: "body" });
  renderMarkdown(body, d.body || "");
  return h("details", Object.assign({ class: "card" + (typeof i === "number" ? " enter" : ""), open: d.kind === "aviso" ? "" : false }, enterAttrs(i)),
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
