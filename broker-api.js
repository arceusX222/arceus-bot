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
};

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

// Vuelta del OAuth: miembros.html#broker=ok | #broker=error&code=XXX
export function parseBrokerHash(hash) {
  const m = /^#?broker=(ok|error)(?:&code=([A-Z_]{1,40}))?$/.exec(String(hash || ""));
  if (!m) return null;
  return { ok: m[1] === "ok", code: m[2] || null };
}

// La URL de autorización solo se sigue si es de Alpaca (defensa ante un servidor comprometido o un mock mal hecho).
export function isSafeAuthUrl(url) {
  return typeof url === "string" && url.startsWith(ALPACA_AUTH_PREFIX) && !/[\s<>"']/.test(url);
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
      return { ok: r.ok, status: r.status, body: body, code: r.ok ? null : (err && err.code) || fallback, message: err && err.message };
    } catch (e) {
      const timeout = e && e.name === "AbortError";
      return { ok: false, status: 0, body: null, code: timeout ? "TIMEOUT" : "NETWORK" };
    } finally { clearTimeout(timer); }
  }
  return {
    status: function () { return call("GET", "/api/broker/status"); },
    connect: function (env) { return call("GET", "/api/broker/connect?env=" + (env === "live" ? "live" : "paper")); },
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
    const base = { confirmEnabled: true, liveEnabled: false, allowedSymbols: allowed.slice(), limits: { maxNotionalHard: 100, usedToday: st.usedToday } };
    if (!st.connected) return Object.assign({ connected: false, env: null }, base);
    return Object.assign({ connected: true, env: "paper", accountMasked: "PA3…7D", tradingBlocked: false, buyingPower: 100000, accountOk: true, settings: Object.assign({}, st.settings) }, base);
  }
  return {
    _state: st,
    status: function () { return ok(status()); },
    connect: function () { return ok({ url: ALPACA_AUTH_PREFIX + "response_type=code&client_id=MOCK&scope=trading&env=paper" }); },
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
      st.previews[id] = { used: false, notional: n, qty: qty, symbol: tk.symbol, side: tk.side, exp: Date.now() + 15 * 60000 };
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
