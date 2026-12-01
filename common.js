// Shared code of the members pages: Firebase init (official gstatic CDN, exact pinned version)
// and DOM rendering. SECURITY NOTE: the protection of the content lives in firestore.rules,
// never in this client code. Nothing here ever assigns HTML: only textContent / createElement.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { parseMarkdown, safeVideoUrl } from "./util.js";

export const BANNER = "PAPER TRADING (operaciones simuladas) · No es asesoramiento financiero · Los resultados pasados no garantizan resultados futuros";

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
export function renderMarkdown(container, text) {
  parseMarkdown(text).forEach(function (b) {
    if (b.type === "h") container.appendChild(h("h" + (b.level + 2), null, ...inlines(b.inlines)));
    else if (b.type === "p") container.appendChild(h("p", null, ...inlines(b.inlines)));
    else if (b.type === "ul" || b.type === "ol") {
      container.appendChild(h(b.type, null, ...b.items.map(function (it) { return h("li", null, ...inlines(it)); })));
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

export function contentCard(d) {
  const body = h("div", { class: "body" });
  renderMarkdown(body, d.body || "");
  return h("details", { class: "card", open: d.kind === "aviso" ? "" : false },
    h("summary", null, h("span", { class: "badge " + (KINDS[d.kind] ? d.kind : "aviso") }, KINDS[d.kind] || "Aviso"), " ", h("b", null, d.title || "(sin título)")),
    body, videoLink(d.videoUrl));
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
