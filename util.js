// Pure helpers (no DOM, no Firebase): safe Markdown parsing and URL checks.
// The parser returns a plain data structure; common.js turns it into DOM nodes
// with textContent only, so text coming from the database is never interpreted as HTML.

export function safeHref(url) {
  try {
    const u = new URL(String(url));
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch (e) { return null; }
}

const VIDEO_HOSTS = ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "vimeo.com", "www.vimeo.com"];

// Only https links to YouTube / Vimeo are accepted as video links (shown as a plain link, never an embedded player).
export function safeVideoUrl(url) {
  try {
    const u = new URL(String(url));
    return u.protocol === "https:" && VIDEO_HOSTS.indexOf(u.hostname) >= 0 ? u.href : null;
  } catch (e) { return null; }
}

const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g;

export function parseInline(text) {
  const out = [];
  String(text).split(INLINE).forEach(function (part) {
    if (!part) return;
    if (part.slice(0, 2) === "**" && part.slice(-2) === "**" && part.length > 4) out.push({ t: "b", v: part.slice(2, -2) });
    else if (part[0] === "`" && part.slice(-1) === "`" && part.length > 2) out.push({ t: "code", v: part.slice(1, -1) });
    else {
      const m = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
      const href = m ? safeHref(m[2]) : null;
      if (m && href) out.push({ t: "a", v: m[1], href: href });
      else out.push({ t: "text", v: part });
    }
  });
  return out;
}

// Supported: # / ## / ### headings, "- " or "* " bullets, "1. " lists, | tables |, paragraphs, **bold**, `code`, [text](https://...).
export function parseMarkdown(text) {
  const blocks = [];
  const lines = String(text == null ? "" : text).replace(/\r\n?/g, "\n").split("\n");
  let para = [], list = null, table = null;
  function flush() {
    if (para.length) { blocks.push({ type: "p", inlines: parseInline(para.join(" ")) }); para = []; }
    if (list) { blocks.push(list); list = null; }
    if (table) { blocks.push(table); table = null; }
  }
  lines.forEach(function (raw) {
    const line = raw.replace(/\s+$/, "");
    let m;
    if (!line.trim()) { flush(); return; }
    if ((m = /^(#{1,3})\s+(.*)$/.exec(line))) { flush(); blocks.push({ type: "h", level: m[1].length, inlines: parseInline(m[2]) }); return; }
    if ((m = /^\s*[-*]\s+(.*)$/.exec(line))) {
      if (!list || list.type !== "ul") { flush(); list = { type: "ul", items: [] }; }
      list.items.push(parseInline(m[1])); return;
    }
    if ((m = /^\s*\d+[.)]\s+(.*)$/.exec(line))) {
      if (!list || list.type !== "ol") { flush(); list = { type: "ol", items: [] }; }
      list.items.push(parseInline(m[1])); return;
    }
    if (line.trim()[0] === "|") {
      if (!table) { flush(); table = { type: "table", rows: [] }; }
      const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(function (c) { return c.trim(); });
      if (cells.every(function (c) { return /^:?-{2,}:?$/.test(c); })) return; // separator row
      table.rows.push(cells.map(parseInline)); return;
    }
    if (list || table) flush();
    para.push(line.trim());
  });
  flush();
  return blocks;
}

// Backup access code from the store (ARCX-XXXX-XXXX-XXXX-XXXX). Accepts lower case, spaces and missing
// dashes; returns the canonical form, or null when it cannot be a valid code.
export function normalizeCode(text) {
  let raw = String(text == null ? "" : text).toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (raw.length === 20 && raw.slice(0, 4) === "ARCX") raw = raw.slice(4);
  if (!/^[A-Z0-9]{16}$/.test(raw)) return null;
  return "ARCX-" + raw.match(/.{4}/g).join("-");
}

// Spanish message for each answer of POST /api/members/redeem.
export function redeemMessage(status) {
  switch (status) {
    case 200: return "Código canjeado: tu acceso está activado.";
    case 400: return "El código no tiene el formato correcto (ARCX-XXXX-XXXX-XXXX-XXXX).";
    case 401: return "Tu sesión ha caducado. Sal y vuelve a entrar, y prueba otra vez.";
    case 403: return "Primero verifica tu correo (revisa tu bandeja de entrada) y vuelve a intentarlo.";
    case 404: return "Ese código no existe. Revisa que lo has copiado bien.";
    case 409: return "Ese código ya se usó con otra cuenta. Si es un error, contacta con el administrador.";
    case 410: return "Ese código ya no tiene un acceso activo (cancelado, revocado o caducado). Renueva tu compra en la tienda.";
    case 429: return "Demasiados intentos. Espera un minuto y vuelve a probar.";
    case 503: return "La tienda no está disponible ahora mismo. Prueba en unos minutos.";
    default: return "No se pudo canjear el código ahora mismo. Prueba en unos minutos.";
  }
}

// Daily alert ("alerta-hoy"): structured action (BUY/SELL/HOLD/NONE) -> badge class + Spanish label.
// Falls back to the Spanish action word in the title for older documents; unknown -> null.
const SIGNALS = {
  BUY: { cls: "badge--buy", label: "COMPRAR" },
  SELL: { cls: "badge--sell", label: "VENDER" },
  HOLD: { cls: "badge--hold", label: "MANTENER" },
  NONE: { cls: "badge--none", label: "NADA" }
};
export function alertSignal(doc) {
  const a = doc && typeof doc.action === "string" ? doc.action.toUpperCase() : "";
  if (SIGNALS[a]) return SIGNALS[a];
  const t = doc && typeof doc.title === "string" ? doc.title.toUpperCase() : "";
  const m = t.match(/\b(COMPRAR|VENDER|MANTENER|NADA)\b/);
  if (!m) return null;
  return { COMPRAR: SIGNALS.BUY, VENDER: SIGNALS.SELL, MANTENER: SIGNALS.HOLD, NADA: SIGNALS.NONE }[m[1]];
}

// True for the daily-alert document (id "alerta-hoy" or a notice that carries a structured action).
export function isDailyAlert(doc) {
  if (!doc) return false;
  return doc.id === "alerta-hoy" || (doc.kind === "aviso" && typeof doc.action === "string" && !!SIGNALS[doc.action.toUpperCase()]);
}

// "2026-12-03" -> "jueves 3 de diciembre de 2026" (null if not a valid ISO date). Pure, no Intl needed.
const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
export function formatSessionDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso == null ? "" : iso));
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return DIAS[dt.getUTCDay()] + " " + d + " de " + MESES[mo - 1] + " de " + y;
}
