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
export function redeemMessage(status, body) {
  if (isSuspended(status, body)) return body.error.trim();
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

// ONE source of truth for the daily alert: doc.action (BUY / SELL / HOLD / NONE). The visible title is rebuilt from it,
// and the Markdown body (and the broker panel) are shown only if every action the document declares elsewhere —
// body heading "# NADA SPY", "Acción del modelo: NADA." and the stored title — is that same one. Anything else
// (missing action, body without a declared action, any disagreement) => ok:false: show a warning, never a signal.
const WORD_TO_CODE = { COMPRAR: "BUY", VENDER: "SELL", MANTENER: "HOLD", NADA: "NONE" };
const WORDS = "(COMPRAR|VENDER|MANTENER|NADA)";
export function declaredActions(doc) {
  const out = [];
  const body = doc && typeof doc.body === "string" ? doc.body : "";
  const head = body.split("\n").find(function (l) { return l.trim() !== ""; }) || "";
  const hm = new RegExp("^#\\s+" + WORDS + "\\b", "i").exec(head.trim());
  if (hm) out.push(WORD_TO_CODE[hm[1].toUpperCase()]);
  const re = new RegExp("Acci[oó]n del modelo:\\s*\\**\\s*" + WORDS + "\\b", "gi");
  let m;
  while ((m = re.exec(body)) !== null) out.push(WORD_TO_CODE[m[1].toUpperCase()]);
  const bodyHasAction = out.length > 0;
  const tm = doc && typeof doc.title === "string" ? new RegExp("\\b" + WORDS + "\\b", "i").exec(doc.title) : null;
  if (tm) out.push(WORD_TO_CODE[tm[1].toUpperCase()]);
  return { codes: out, bodyHasAction: bodyHasAction };
}
export const ALERT_MISMATCH_MESSAGE = "Esta alerta no se puede mostrar: su texto no coincide con su señal. No operes con ella y avisa al administrador.";
export function dailyAlertView(doc) {
  const code = doc && typeof doc.action === "string" ? doc.action.toUpperCase() : "";
  if (!SIGNALS[code]) return { ok: false, code: null, sig: null, title: "Alerta del día", reason: "no-action" };
  const sig = SIGNALS[code];
  const sym = doc.symbol ? String(doc.symbol) : "";
  const title = "Señal del modelo: " + sig.label + (sym ? " " + sym : "");
  const d = declaredActions(doc);
  if (!d.bodyHasAction) return { ok: false, code: code, sig: null, title: "Alerta del día", reason: "body-undeclared" };
  const bad = d.codes.filter(function (c) { return c !== code; });
  if (bad.length) return { ok: false, code: code, sig: null, title: "Alerta del día", reason: "mismatch" };
  return { ok: true, code: code, sig: sig, title: title, reason: null };
}

// The daily lesson (content/leccion-hoy) is shown only if it tells the SAME story as the alert: the alert itself is
// consistent, the lesson is consistent on its own (same declared-action checks) and both share action and session date.
export const LESSON_ID = "leccion-hoy";
export function lessonView(lesson, alertDoc) {
  if (!lesson || lesson.id !== LESSON_ID) return { ok: false, reason: "no-lesson" };
  const a = dailyAlertView(alertDoc), l = dailyAlertView(lesson);
  if (!a.ok) return { ok: false, reason: "alert-not-ok" };
  if (!l.ok) return { ok: false, reason: "lesson-" + l.reason };
  if (l.code !== a.code) return { ok: false, reason: "action-differs" };
  if (!alertDoc.alertDate || lesson.alertDate !== alertDoc.alertDate) return { ok: false, reason: "date-differs" };
  return { ok: true, reason: null, code: l.code };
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

// ---- One device per member -------------------------------------------------------------------
// The deviceId is a random, non-secret identifier of this browser. The real enforcement is server side
// (store binds it, firestore.rules compare the `device` token claim with members/{uid}.activeDeviceId).
const B64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

export function isValidDeviceId(id) {
  return typeof id === "string" && id.length >= 22 && id.length <= 64 && /^[A-Za-z0-9_-]+$/.test(id);
}

// 24 random bytes -> 32 base64url characters (no padding). `cryptoObj` = globalThis.crypto (injectable for tests).
export function generateDeviceId(cryptoObj) {
  if (!cryptoObj || typeof cryptoObj.getRandomValues !== "function") throw new Error("crypto no disponible");
  const bytes = cryptoObj.getRandomValues(new Uint8Array(24));
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += B64URL[(n >> 18) & 63] + B64URL[(n >> 12) & 63] + B64URL[(n >> 6) & 63] + B64URL[n & 63];
  }
  return out;
}

// Reads the stored id (if valid) or creates + stores a new one. Storage may throw or be null: then the id lives
// only as long as the caller keeps the returned value (the caller caches it in memory).
export const DEVICE_KEY = "arceus_device_id";
export function loadOrCreateDeviceId(storage, cryptoObj) {
  try {
    const cur = storage ? storage.getItem(DEVICE_KEY) : null;
    if (isValidDeviceId(cur)) return cur;
  } catch (e) { /* storage blocked */ }
  const id = generateDeviceId(cryptoObj);
  try { if (storage) storage.setItem(DEVICE_KEY, id); } catch (e) { /* keep in memory */ }
  return id;
}

// Spanish message for the error answers of POST /api/members/device/bind and /confirm.
// status 0 = no answer (asleep, offline, timeout). body = parsed JSON ({error, attemptsLeft}) or null.
// Suspended account (server answers 403 {error:"Cuenta suspendida. Contacta soporte."}): show exactly that, offer nothing else.
export function isSuspended(status, body) {
  return status === 403 && !!body && typeof body.error === "string" && /suspendid/i.test(body.error);
}
export const SUSPENDED_MESSAGE = "Cuenta suspendida. Contacta soporte.";

export function deviceErrorMessage(status, body) {
  const err = body && typeof body.error === "string" ? body.error.trim() : "";
  if (isSuspended(status, body)) return err;
  const specific = err && err.length <= 120 ? err : "";     // server text when present and short (e.g. "Espera un minuto antes de pedir otro código")
  switch (status) {
    case 400: return "No se pudo procesar la solicitud. Recarga la página e inténtalo de nuevo.";
    case 401: return "Tu sesión ha caducado. Sal y vuelve a entrar, y prueba otra vez.";
    case 403: return "Primero verifica tu correo (revisa tu bandeja de entrada) y vuelve a intentarlo.";
    case 404: return "No hay ningún código pendiente. Pide uno nuevo.";
    case 410: return "El código ha caducado. Pide uno nuevo.";
    case 422: {
      const n = body && Number.isInteger(body.attemptsLeft) ? body.attemptsLeft : null;
      return "Código incorrecto." + (n === null ? "" : n === 1 ? " Te queda 1 intento." : " Te quedan " + n + " intentos.");
    }
    case 429:
      return /dispositivo|cambi/i.test(err)
        ? "Has cambiado de dispositivo demasiadas veces; contacta con soporte."
        : specific || "Demasiados intentos. Espera unos minutos y vuelve a probarlo.";
    case 503: return specific || "El servicio no está disponible ahora mismo. Prueba más tarde.";
    default: return "No se pudo conectar con el servicio ahora mismo. Prueba en unos minutos.";
  }
}

// ---- Anti-sharing (deterrents, NOT security: a determined person can always retype or screenshot) ----------------
// "ana.lopez@gmail.com" -> "a***z@gmail.com"; anything that is not an email -> "***".
export function maskEmail(email) {
  const s = String(email == null ? "" : email).trim();
  const at = s.lastIndexOf("@");
  if (at < 1 || at === s.length - 1) return "***";
  const local = s.slice(0, at), domain = s.slice(at + 1);
  return (local.length <= 2 ? local[0] : local[0] + "***" + local[local.length - 1]) + (local.length <= 2 ? "***" : "") + "@" + domain;
}

const MESES_CORTOS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
// Date -> "02 dic"
export function formatShortDate(date) {
  const d = date instanceof Date && !isNaN(date) ? date : new Date();
  return String(d.getDate()).padStart(2, "0") + " " + MESES_CORTOS[d.getMonth()];
}

export function watermarkLabel(email, date) { return maskEmail(email) + " · " + formatShortDate(date); }

// Invisible fingerprint: hex -> zero-width characters. U+200D = start/end marker, U+200B = bit 0, U+200C = bit 1.
const ZW0 = "\u200B", ZW1 = "\u200C", ZWM = "\u200D";
export function encodeFingerprint(hex) {
  const s = String(hex == null ? "" : hex).toLowerCase();
  if (!/^[0-9a-f]+$/.test(s)) return "";
  let bits = "";
  for (const c of s) bits += parseInt(c, 16).toString(2).padStart(4, "0");
  return ZWM + bits.replace(/0/g, ZW0).replace(/1/g, ZW1) + ZWM;
}
// First complete fingerprint found anywhere in `text` (other text around it and repeats are fine) -> hex, or null.
export function decodeFingerprint(text) {
  const re = /\u200D([\u200B\u200C]+)\u200D/g;
  const s = String(text == null ? "" : text);
  let m;
  while ((m = re.exec(s))) {
    const z = m[1];
    if (z.length % 4 !== 0) { re.lastIndex = m.index + 1; continue; }
    let hex = "";
    for (let i = 0; i < z.length; i += 4) {
      hex += parseInt(z.slice(i, i + 4).replace(/\u200B/g, "0").replace(/\u200C/g, "1"), 2).toString(16);
    }
    return hex;
  }
  return null;
}
// Inserts the fingerprint right after the first word of `text` (or at the end if it is a single word).
export function embedFingerprint(text, hex) {
  const s = String(text);
  const fp = encodeFingerprint(hex);
  if (!fp || !s.trim()) return s;
  const m = /^\s*\S+/.exec(s);
  const at = m ? m[0].length : s.length;
  return s.slice(0, at) + fp + s.slice(at);
}
// First 32 bits of SHA-256(uid) as 8 hex chars (crypto.subtle; injectable for tests). Same value used by the admin decoder.
export async function memberFingerprint(uid, cryptoObj) {
  const buf = await cryptoObj.subtle.digest("SHA-256", new TextEncoder().encode(String(uid)));
  return Array.from(new Uint8Array(buf).slice(0, 4)).map(function (b) { return b.toString(16).padStart(2, "0"); }).join("");
}

// ---- Data freshness (same rule as the public page) ----------------------------------------------
// Pure: `now` is a Date passed by the caller, so tests use fixed dates. Times are New York (market) times.
function nyParts(date) {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  const o = {};
  f.formatToParts(date).forEach(function (p) { o[p.type] = p.value; });
  return { y: +o.year, mo: +o.month, d: +o.day, min: (+o.hour) * 60 + (+o.minute) };
}
function isoOf(y, mo, d) { return String(y).padStart(4, "0") + "-" + String(mo).padStart(2, "0") + "-" + String(d).padStart(2, "0"); }

// Last weekday (Mon-Fri) whose close is already processed: today if it is a weekday and it is >= 17:30 in New York,
// otherwise the previous weekday. Returns "YYYY-MM-DD". Holidays are not modelled on purpose.
export function expectedLastBar(now) {
  const p = nyParts(now instanceof Date ? now : new Date(now));
  const t = new Date(Date.UTC(p.y, p.mo - 1, p.d));
  const dow = t.getUTCDay();
  if (!(dow >= 1 && dow <= 5 && p.min >= 17 * 60 + 30)) {
    do { t.setUTCDate(t.getUTCDate() - 1); } while (t.getUTCDay() === 0 || t.getUTCDay() === 6);
  }
  return isoOf(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

// Accepts "YYYY-MM-DD[...]", a Date, a Firestore Timestamp ({toDate}/{seconds}); returns "YYYY-MM-DD" or null.
function toIsoDay(v) {
  if (v == null || v === "") return null;
  if (typeof v === "string") { const m = /^(\d{4}-\d{2}-\d{2})/.exec(v); return m && formatSessionDate(m[1]) ? m[1] : null; }
  let dt = null;
  if (v instanceof Date) dt = v;
  else if (typeof v.toDate === "function") { try { dt = v.toDate(); } catch (e) { dt = null; } }
  else if (typeof v.seconds === "number") dt = new Date(v.seconds * 1000);
  if (!dt || isNaN(dt)) return null;
  const p = nyParts(dt);
  return isoOf(p.y, p.mo, p.d);
}

// -> { state: "ok" | "late", text, lastBar, expected } or null when there is no usable date.
export function freshness(lastBar, now) {
  const iso = toIsoDay(lastBar);
  if (!iso) return null;
  const expected = expectedLastBar(now);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  const dow = DIAS[new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay()];
  const day = dow + " " + (+m[3]) + " de " + MESES[+m[2] - 1];
  return iso >= expected
    ? { state: "ok", text: "Datos al cierre del " + day, lastBar: iso, expected: expected }
    : { state: "late", text: "Datos con retraso: la última actualización es del " + day + ".", lastBar: iso, expected: expected };
}
