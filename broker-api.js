// Ticket de órdenes de práctica — cliente de /api/broker/* (contrato v2: docs/CONTRATO_API_BROKER.md) y lógica pura.
// Independiente de las alertas: el miembro elige símbolo, operación y cantidad; nada se rellena con la señal del modelo.
// Sin DOM y sin imports: se prueba con node. SEGURIDAD: el servidor revalida TODO (lista blanca, límites, posición);
// lo de aquí solo evita errores obvios del miembro. Nunca se envía una orden sin el clic explícito en «Confirmar».

export const ALPACA_AUTH_PREFIX = "https://app.alpaca.markets/oauth/authorize?";

// Mensajes en español para los códigos de error del contrato. El mensaje del servidor tiene prioridad si viene.
export const BROKER_MESSAGES = {
  NOT_CONNECTED: "Primero vincula tu cuenta de bróker.",
  MARKET_CLOSED: "El mercado está cerrado. Puedes revisar la orden, pero solo se puede confirmar con el mercado abierto.",
  SYMBOL_NOT_ALLOWED: "Ese símbolo no está disponible en el ticket.",
  QTY_EXCEEDS_POSITION: "No tienes tantas acciones de ese símbolo.",
  LIMIT_EXCEEDED: "El importe supera tus límites.",
  INSUFFICIENT_BUYING_POWER: "No tienes poder de compra suficiente en tu cuenta.",
  NO_POSITION: "No tienes ese símbolo en tu cuenta: no hay nada que vender.",
  PREVIEW_EXPIRED: "La revisión caducó. Prepara la orden de nuevo.",
  PREVIEW_USED: "Esa revisión ya se usó. Prepara la orden de nuevo.",
  CONFIRM_DISABLED: "Las órdenes están pausadas temporalmente. Inténtalo más tarde.",
  BROKER_UNAVAILABLE: "Tu bróker no responde ahora mismo. Inténtalo en unos minutos.",
  BROKER_DISABLED: "La conexión con brokers aún no está disponible.",
  NOT_ACTIVE: "Tu acceso de miembro no está activo.",
  DEVICE_MISMATCH: "Tu cuenta se abrió en otro dispositivo. Vuelve a entrar en este.",
  TIMEOUT: "El servidor tarda en responder (puede estar despertando). Inténtalo de nuevo en un momento.",
  NETWORK: "No se pudo conectar con el servidor. Revisa tu conexión.",
  SENT_UNKNOWN: "Esa orden ya se envió. Revisa «Ver mis órdenes» o el panel de tu bróker antes de intentar nada más.",
  UNAUTHORIZED: "Tu sesión caducó. Sal y vuelve a entrar.",
  BAD_REQUEST: "Datos no válidos. Revisa la orden.",
  LIVE_DISABLED: "Solo está disponible la cuenta de práctica (paper).",
  STATE_INVALID: "La vinculación con tu bróker caducó o no es válida. Vuelve a pulsar «Vincular».",
  OAUTH_DENIED: "No se autorizó la vinculación en tu bróker.",
  RATE_LIMITED: "Demasiadas solicitudes. Espera un minuto.",
  PORTAL_NOT_COMPLETED: "No se completó la vinculación en el portal del bróker. Puedes volver a intentarlo.",
  CONSENT_REQUIRED: "Para vincular tu cuenta tienes que marcar la casilla y aceptar los Términos de usuario final de SnapTrade.",
  CONFIRM_LIVE_DISABLED: "Las órdenes con dinero real están desactivadas por ahora: no se envió nada a tu bróker.",
};

// Códigos cuyo texto pone siempre el front (el del servidor puede ser técnico o mencionar códigos internos).
const FRONT_TEXT = ["CONSENT_REQUIRED"];

// Mensaje para un resultado de la API: CONFIRM_DISABLED con reason LIVE_DISABLED (SnapTrade con dinero real
// apagado) tiene su propio texto; el resto va por brokerErrorMessage.
export function resultMessage(res) {
  const r = res || {};
  if (r.code === "CONFIRM_DISABLED" && r.reason === "LIVE_DISABLED") return BROKER_MESSAGES.CONFIRM_LIVE_DISABLED;
  return brokerErrorMessage(r.code, FRONT_TEXT.indexOf(r.code) >= 0 ? null : r.message);
}

// Consentimiento de los End User Terms de SnapTrade (casilla SIN marcar + «Aceptar y continuar»). La prueba
// (consentAt, termsVersion) se envía al backend con /connect, que la guarda y responde CONSENT_REQUIRED si falta.
export const SNAPTRADE_TERMS_URL = "https://snaptrade.com/terms-and-conditions";
export const SNAPTRADE_TERMS_VERSION = "snaptrade-eut-2026-12-04";
export function buildConsent(accepted, nowMs) {
  if (accepted !== true) return null;
  return { consentAt: new Date(nowMs).toISOString(), termsVersion: SNAPTRADE_TERMS_VERSION };
}

// SnapTrade invalida el «order impact» a los 5 min: el front da la revisión por caducada a los 4,5 min de
// recibirla aunque el servidor diga más (reloj del navegador desfasado, o un servidor que no lo limite).
export const PREVIEW_MAX_SECONDS = 270;
export function previewSecondsLeft(expiresAt, receivedAtMs, nowMs) {
  const cap = Math.max(0, Math.floor((receivedAtMs + PREVIEW_MAX_SECONDS * 1000 - nowMs) / 1000));
  return Math.min(secondsLeft(expiresAt, nowMs), cap);
}

export function brokerErrorMessage(code, serverMessage) {
  if (serverMessage && typeof serverMessage === "string") return serverMessage.slice(0, 300);
  return BROKER_MESSAGES[code] || "Algo salió mal. Inténtalo de nuevo.";
}

export const ORDER_STATUS = {
  pending: "Enviando…", accepted: "Aceptada por el bróker", filled: "Ejecutada", partially_filled: "Ejecutada en parte",
  rejected: "Rechazada", canceled: "Cancelada", unknown: "Sin confirmar: compruébala en el panel de tu bróker",
};
export function orderStatusLabel(s) { return ORDER_STATUS[s] || "Estado desconocido"; }

export const SIDE_LABEL = { buy: "Comprar", sell: "Vender" };

export function formatUsd(n) {
  if (typeof n !== "number" || !isFinite(n)) return "—";
  const neg = n < 0;
  const [ent, dec] = Math.abs(n).toFixed(2).split(".");
  return (neg ? "-" : "") + ent.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + "," + dec + " $";
}

export function formatQty(n) {
  if (typeof n !== "number" || !isFinite(n)) return "—";
  return String(Number(n.toFixed(6))).replace(".", ",");
}

// Importe para COMPRAR: número > 0, como mucho 2 decimales, mínimo 1 $, y por debajo de todos los topes conocidos.
// limits = {maxPerOrder, maxNotionalHard, remainingToday}. Devuelve {ok, value} o {ok:false, message}.
export function validateNotional(raw, limits) {
  const text = String(raw == null ? "" : raw).trim().replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return { ok: false, message: "Escribe un importe en dólares, con 2 decimales como mucho (p. ej. 10 o 10,50)." };
  const value = Number(text);
  if (!(value >= 1)) return { ok: false, message: "El importe mínimo es 1 $." };
  const l = limits || {};
  const caps = [["maxPerOrder", "tu máximo por orden"], ["maxNotionalHard", "el tope del servidor"], ["remainingToday", "lo que te queda hoy"]];
  for (const [k, name] of caps) {
    if (typeof l[k] === "number" && value > l[k]) return { ok: false, message: "Supera " + name + " (" + formatUsd(l[k]) + ")." };
  }
  return { ok: true, value: value };
}

// Acciones para VENDER: número > 0 con como mucho 6 decimales. Devuelve {ok, value (string)} o {ok:false, message}.
export function validateQty(raw) {
  const text = String(raw == null ? "" : raw).trim().replace(",", ".");
  if (!/^\d+(\.\d{1,6})?$/.test(text) || !(Number(text) > 0)) return { ok: false, message: "Escribe el número de acciones (p. ej. 1 o 0,5)." };
  return { ok: true, value: String(Number(text)) };
}

// Ticket completo. fields = {symbol, side, amount} tal como los escribe el miembro (todo empieza vacío).
// allowed = lista blanca del servidor. Devuelve {ok, payload} (cuerpo de POST /preview) o {ok:false, field, message}.
export function validateTicket(fields, allowed, limits) {
  const f = fields || {};
  const list = Array.isArray(allowed) ? allowed : [];
  if (!f.symbol || list.indexOf(f.symbol) < 0) return { ok: false, field: "symbol", message: "Elige un símbolo de la lista." };
  if (f.side !== "buy" && f.side !== "sell") return { ok: false, field: "side", message: "Elige Comprar o Vender." };
  if (f.side === "buy") {
    const v = validateNotional(f.amount, limits);
    return v.ok ? { ok: true, payload: { symbol: f.symbol, side: "buy", notional: v.value } } : { ok: false, field: "amount", message: v.message };
  }
  const q = validateQty(f.amount);
  return q.ok ? { ok: true, payload: { symbol: f.symbol, side: "sell", qty: q.value } } : { ok: false, field: "amount", message: q.message };
}

// Orden ya enviada para una revisión concreta (para no reenviar tras un timeout): orderId = "ord_" + id sin "pv_".
export function orderForPreview(list, previewId) {
  const want = "ord_" + String(previewId || "").replace(/^pv_/, "");
  return (list || []).find(function (x) { return x.previewId === previewId || x.orderId === want; }) || null;
}

export function remainingToday(status) {
  const s = (status && status.settings) || {}, l = (status && status.limits) || {};
  if (typeof s.dailyLimit !== "number") return undefined;
  return Math.max(0, Math.round((s.dailyLimit - (l.usedToday || 0)) * 100) / 100);
}

export function secondsLeft(expiresAt, nowMs) {
  const t = Date.parse(expiresAt);
  if (!isFinite(t)) return 0;
  return Math.max(0, Math.floor((t - nowMs) / 1000));
}

// Vuelta del OAuth / portal: miembros.html#broker=ok | #broker=error&code=XXX. El portal de SnapTrade puede añadir
// sus parámetros (?status=SUCCESS|ERROR|ABANDONED, connection_id…) tras el hash o en la query: se toleran, y un
// status distinto de SUCCESS cuenta como vinculación no completada aunque el hash diga ok.
export const PORTAL_PARAMS = ["status", "connection_id", "authorizationId"];
export function parseBrokerHash(hash, search) {
  const raw = String(hash || "").replace(/^#/, "");
  const q = raw.indexOf("?"), head = q < 0 ? raw : raw.slice(0, q), tail = q < 0 ? "" : raw.slice(q + 1);
  const m = /^broker=(ok|error)(?:&code=([A-Z_]{1,40}))?((?:&[A-Za-z_]{1,30}=[A-Za-z0-9_.-]{0,80})*)$/.exec(head);
  if (!m) return null;
  const extra = new URLSearchParams(m[3].slice(1) + "&" + tail + "&" + String(search || "").replace(/^\?/, ""));
  const st = extra.get("status");
  if (m[1] === "ok" && st && st.toUpperCase() !== "SUCCESS") return { ok: false, code: "PORTAL_NOT_COMPLETED" };
  return { ok: m[1] === "ok", code: m[2] || null };
}

// Textos que dependen de la cuenta que devuelve /status (env): práctica (paper) o CUENTA REAL (live, en ámbar).
// Sin cuenta vinculada (env null) los textos son neutros: todavía no sabemos de qué tipo será.
export function envText(env) {
  if (env === "live") return { live: true, badge: "CUENTA REAL — dinero real", cls: "bk-real",
    lead: "Herramienta aparte de las alertas: pon tus propias órdenes en tu cuenta de bróker. Son órdenes con dinero real.",
    newOrder: "Nueva orden (dinero real)",
    warn: "Al pulsar «Confirmar orden» se envía una orden con DINERO REAL a tu cuenta en tu bróker. Puedes perder dinero, incluso todo lo invertido. Solo invierte lo que puedas permitirte perder." };
  if (env === "paper") return { live: false, badge: "PRÁCTICA (paper)", cls: "bk-paper",
    lead: "Herramienta aparte de las alertas: pon tus propias órdenes en tu cuenta de práctica (operaciones simuladas).",
    newOrder: "Nueva orden de práctica",
    warn: "Al pulsar «Confirmar orden» se envía una orden a TU cuenta de práctica (paper) en tu bróker." };
  return { live: false, badge: null, cls: "", lead: "Herramienta aparte de las alertas: pon tus propias órdenes en tu cuenta de bróker.",
    newOrder: "Nueva orden", warn: "Al pulsar «Confirmar orden» se envía una orden a tu cuenta en tu bróker." };
}

// La URL de autorización solo se sigue si es de Alpaca (defensa ante un servidor comprometido o un mock mal hecho).
export const SNAPTRADE_PORTAL_PREFIX = "https://app.snaptrade.com/";
export function isSafeAuthUrl(url) {
  return typeof url === "string" && (url.startsWith(ALPACA_AUTH_PREFIX) || url.startsWith(SNAPTRADE_PORTAL_PREFIX)) && !/[\s<>"']/.test(url);
}

// Onboarding «Vincula tu cuenta de bróker» al entrar: solo con el flag encendido, el panel activo, el estado del
// servidor leído sin error y la cuenta SIN vincular, y si el miembro no lo omitió («Ahora no»). Nunca bloquea nada.
// Nothing of the broker is shown unless /api/broker/status says so for THIS member (uiVisible: true). The store
// decides who sees it (today only the owner, until the broker is live in production). Errors: hidden.
export function brokerVisible(res) {
  return !!(res && res.ok === true && res.body && res.body.uiVisible === true);
}

export const ONBOARDING_SKIP_KEY = "arceus.brokerOnboarding.skipped";
export function shouldShowOnboarding(o) {
  if (!o || o.enabled !== true || o.uiEnabled !== true || o.skipped === true) return false;
  const r = o.status;
  return brokerVisible(r) && r.body.connected === false;
}

// Los mocks solo existen en local: nunca en GitHub Pages.
export function mockAllowed(loc) {
  if (!loc) return false;
  const local = loc.hostname === "localhost" || loc.hostname === "127.0.0.1" || loc.protocol === "file:";
  return local && /[?&]brokerMock=1\b/.test(loc.search || "");
}

// ---- Cliente HTTP ---------------------------------------------------------------------------------------------
// Devuelve siempre {ok, status, body, code}. Nunca lanza. timeout por defecto 60 s (Render gratis duerme).
export function createBrokerApi(opts) {
  const base = opts.base, getToken = opts.getToken, fetchImpl = opts.fetchImpl || globalThis.fetch;
  const timeoutMs = opts.timeoutMs || 60000;
  async function call(method, path, payload) {
    const ctrl = new AbortController();
    const timer = setTimeout(function () { ctrl.abort(); }, timeoutMs);
    try {
      const token = await getToken();
      const init = { method: method, headers: { Authorization: "Bearer " + token }, signal: ctrl.signal, cache: "no-store" };
      if (payload !== undefined) { init.headers["Content-Type"] = "application/json"; init.body = JSON.stringify(payload); }
      const r = await fetchImpl(base + path, init);
      let body = null;
      try { body = await r.json(); } catch (e) { body = null; }
      let err = body && body.error;
      if (typeof err === "string") err = { code: r.status === 429 ? "RATE_LIMITED" : null, message: err };   // formato antiguo
      const fallback = r.status === 404 ? "NOT_DEPLOYED" : r.status === 429 ? "RATE_LIMITED" : r.status === 401 ? "UNAUTHORIZED" : "HTTP_" + r.status;
      return { ok: r.ok, status: r.status, body: body, code: r.ok ? null : (err && err.code) || fallback, message: err && err.message,
        reason: (err && typeof err.reason === "string") ? err.reason : null };
    } catch (e) {
      const timeout = e && e.name === "AbortError";
      return { ok: false, status: 0, body: null, code: timeout ? "TIMEOUT" : "NETWORK" };
    } finally { clearTimeout(timer); }
  }
  let inflight = null;
  return {
    // Panel and onboarding ask at the same time: overlapping calls share ONE request.
    status: function () {
      if (!inflight) inflight = call("GET", "/api/broker/status").finally(function () { inflight = null; });
      return inflight;
    },
    connect: function (env, consent) {
      const q = new URLSearchParams({ env: env === "live" ? "live" : "paper" });
      if (consent) { q.set("consentAt", consent.consentAt); q.set("termsVersion", consent.termsVersion); }
      return call("GET", "/api/broker/connect?" + q.toString());
    },
    settings: function (s) { return call("PUT", "/api/broker/settings", s); },
    preview: function (ticket) { return call("POST", "/api/broker/preview", ticket); },
    confirm: function (previewId) { return call("POST", "/api/broker/confirm", { previewId: previewId }); },
    orders: function () { return call("GET", "/api/broker/orders"); },
    disconnect: function () { return call("POST", "/api/broker/disconnect", {}); },
  };
}

// ---- Mock local (mismo contrato v2) ----------------------------------------------------------------------------
// Simula conexión, lista blanca, posición, revisión con caducidad y confirmación de un solo uso. No sabe nada de alertas.
export function createMockApi(opts) {
  const o = opts || {};
  const st = { connected: !!o.connected, marketOpen: o.marketOpen !== false, position: o.position == null ? 0.1 : o.position,
    price: 734.1, usedToday: 0, previews: {}, orders: [], seq: 0, settings: { defaultNotional: 10, maxPerOrder: 50, dailyLimit: 100 } };
  const allowed = ["SPY", "QQQ", "IWM", "DIA", "VTI"];
  const ok = function (body) { return Promise.resolve({ ok: true, status: 200, body: body, code: null }); };
  const fail = function (status, code) { return Promise.resolve({ ok: false, status: status, body: { error: { code: code } }, code: code }); };
  function status() {
    const base = { uiVisible: o.uiVisible !== false, confirmEnabled: true, liveEnabled: false, allowedSymbols: allowed.slice(), limits: { maxNotionalHard: 100, usedToday: st.usedToday } };
    if (!st.connected) return Object.assign({ connected: false, env: null }, base);
    return Object.assign({ connected: true, env: "paper", accountMasked: "PA3…7D", tradingBlocked: false, buyingPower: 100000, accountOk: true, settings: Object.assign({}, st.settings) }, base);
  }
  return {
    _state: st,
    status: function () { return ok(status()); },
    connect: function (env, consent) {
      if (!consent || !consent.consentAt || !consent.termsVersion) return fail(409, "CONSENT_REQUIRED");
      st.consent = Object.assign({}, consent);
      return ok({ url: SNAPTRADE_PORTAL_PREFIX + "snapTrade/redeemToken?token=MOCK" });
    },
    settings: function (s) { Object.assign(st.settings, s); return ok(Object.assign({}, st.settings)); },
    preview: function (ticket) {
      const tk = ticket || {};
      if (!st.connected) return fail(409, "NOT_CONNECTED");
      if (allowed.indexOf(tk.symbol) < 0) return fail(422, "SYMBOL_NOT_ALLOWED");
      if (tk.side !== "buy" && tk.side !== "sell") return fail(400, "BAD_REQUEST");
      const buy = tk.side === "buy";
      let n, qty = null;
      if (buy) {
        n = tk.notional;
        if (typeof n !== "number" || tk.qty !== undefined) return fail(400, "BAD_REQUEST");
      } else {
        qty = Number(tk.qty);
        if (typeof tk.qty !== "string" || !(qty > 0) || tk.notional !== undefined) return fail(400, "BAD_REQUEST");
        if (!(st.position > 0)) return fail(409, "NO_POSITION");
        if (qty > st.position) return fail(409, "QTY_EXCEEDS_POSITION");
        n = Math.round(qty * st.price * 100) / 100;
      }
      if (n > st.settings.maxPerOrder || n > 100 || n > st.settings.dailyLimit - st.usedToday) return fail(400, "LIMIT_EXCEEDED");
      const id = "pv_mock_" + (++st.seq);
      st.previews[id] = { used: false, notional: n, qty: qty, symbol: tk.symbol, side: tk.side, exp: Date.now() + PREVIEW_MAX_SECONDS * 1000 };
      return ok({ previewId: id, expiresAt: new Date(st.previews[id].exp).toISOString(), env: "paper",
        symbol: tk.symbol, side: tk.side, type: "market", timeInForce: "day",
        notional: buy ? n : null, qty: buy ? null : String(qty), lastPrice: buy ? null : st.price, buyingPower: 100000,
        remainingToday: st.settings.dailyLimit - st.usedToday, marketOpen: st.marketOpen, canConfirm: st.marketOpen,
        warnings: st.marketOpen ? [] : ["MARKET_CLOSED"] });
    },
    confirm: function (previewId) {
      const p = st.previews[previewId];
      if (!p) return fail(400, "PREVIEW_EXPIRED");
      if (p.used) return fail(409, "PREVIEW_USED");                        // como el backend real: sin reenviar
      if (Date.now() > p.exp) return fail(410, "PREVIEW_EXPIRED");
      if (!st.marketOpen) return fail(409, "MARKET_CLOSED");
      p.used = true;
      st.usedToday += p.notional;
      if (p.side === "sell") st.position = Math.max(0, st.position - p.qty);
      const order = { orderId: "ord_mock_" + st.seq, previewId: previewId, clientOrderId: "arceus-mock" + st.seq, alpacaOrderId: "mock-" + st.seq,
        status: "accepted", env: "paper", symbol: p.symbol, side: p.side, notional: p.side === "buy" ? p.notional : null, qty: p.qty,
        submittedAt: new Date().toISOString(), message: "Orden enviada a tu cuenta de práctica (simulada en local)." };
      st.orders.unshift(order);
      return ok(order);
    },
    orders: function () { return ok({ orders: st.orders.slice() }); },
    disconnect: function () { st.connected = false; return ok({ disconnected: true, revokedAtBroker: false }); },
  };
}
