// Ticket de órdenes (práctica o cuenta real según /status): sección propia «Tu cuenta de bróker», SEPARADA de las alertas y lecciones.
// El miembro elige símbolo (lista blanca del servidor), operación y cantidad; todo empieza vacío y NADA se
// rellena con la señal del modelo. Ninguna orden sale sin el clic en «Confirmar orden». El servidor revalida todo.
import { h, clear } from "./common.js?v=7efbd68bed";
import { brokerErrorMessage, orderStatusLabel, SIDE_LABEL, formatUsd, formatQty, validateTicket, remainingToday,
  secondsLeft, parseBrokerHash, isSafeAuthUrl, orderForPreview,
  resultMessage, buildConsent, previewSecondsLeft, SNAPTRADE_TERMS_URL, envText, PORTAL_PARAMS, brokerVisible } from "./broker-api.js?v=7efbd68bed";

// «Vincular» → casilla SIN marcar con los Términos de usuario final de SnapTrade → «Aceptar y continuar».
// Solo con la casilla marcada se pide el enlace de conexión, y el consentimiento (fecha + versión) va al backend.
let consentSeq = 0;
function connectBox(api, label) {
  const id = "bk-consent-" + (++consentSeq);
  const note = h("p", { class: "msg", role: "status" });
  const start = h("button", { type: "button", class: "btn btn--primary" }, label);
  const box = h("input", { type: "checkbox", id: id });
  const accept = h("button", { type: "button", class: "btn btn--primary", disabled: "" }, "Aceptar y continuar");
  const consent = h("div", { class: "bk-consent", hidden: "" },
    h("p", null, "La conexión con tu bróker la hace SnapTrade, un servicio de terceros. Para continuar tienes que aceptar sus términos."),
    h("div", { class: "bk-check" }, box, h("label", { for: id }, "Acepto los Términos de usuario final de SnapTrade")),
    h("p", null, h("a", { href: SNAPTRADE_TERMS_URL, target: "_blank", rel: "noopener noreferrer" }, "Leer los Términos de usuario final de SnapTrade")),
    h("div", { class: "bk-actions" }, accept));
  const el = h("div", { class: "bk-connect" }, start, consent, note);
  function say(text) { note.textContent = text || ""; note.className = "msg" + (text ? " err" : ""); }
  start.addEventListener("click", function () { start.hidden = true; consent.hidden = false; say(""); box.focus(); });
  box.addEventListener("change", function () { accept.disabled = !box.checked; });
  accept.addEventListener("click", async function () {
    const c = buildConsent(box.checked, Date.now());
    if (!c) { say(resultMessage({ code: "CONSENT_REQUIRED" })); return; }
    busy(accept, true); say("");
    const res = await api.connect("paper", c);
    if (res.ok && res.body && isSafeAuthUrl(res.body.url)) { location.assign(res.body.url); return; }
    busy(accept, false); accept.disabled = !box.checked;
    say(res.ok ? "Respuesta inesperada del servidor." : resultMessage(res));
  });
  return el;
}

// Tarjeta de bienvenida que se pone ARRIBA del todo al entrar (members.js decide si mostrarla con
// shouldShowOnboarding). No bloquea: la alerta y las lecciones se cargan igual debajo. «Ahora no» la quita.
export function onboardingCard(api, opts) {
  const o = opts || {};
  const skip = h("button", { type: "button", class: "btn btn--ghost" }, "Ahora no");
  const card = h("section", { class: "onboarding glass", "aria-labelledby": "ob-title" },
    h("h2", { id: "ob-title", class: "bk-title" }, "Vincula tu cuenta de bróker"),
    h("p", null, "Si quieres poner tus propias órdenes desde aquí, vincula tu cuenta de bróker. Es opcional: todo el contenido de miembros sigue disponible igual."),
    h("p", { class: "mut" }, "ARCEUS no puede retirar dinero ni ver tu contraseña, y no envía ninguna orden que tú no confirmes. Puedes desvincularla cuando quieras."),
    connectBox(api, "Vincular tu cuenta de bróker"), h("div", { class: "bk-actions" }, skip));
  skip.addEventListener("click", function () { card.remove(); if (o.onSkip) o.onSkip(); });
  return card;
}

const LEGAL = ["Tú decides qué orden poner: ARCEUS no elige ni envía órdenes por ti.",
  "Esta herramienta no es asesoramiento financiero ni una recomendación.",
  "ARCEUS no es un bróker: los servicios de corretaje los presta tu bróker."];

function busy(btn, on) { if (!btn) return; btn.disabled = on; if (window.arceusFx) window.arceusFx.loading(btn, on); }

function row(label, value, cls) {
  return h("div", { class: "bk-row" }, h("dt", null, label), h("dd", { class: "num" + (cls ? " " + cls : "") }, value));
}

// api: cliente de broker-api.js (real o mock). No recibe la alerta: el ticket es independiente.
// opts.onHidden(): se llama si el backend aún no existe (404) para que el panel no aparezca.
export function brokerPanel(api, opts) {
  const o = opts || {};
  const body = h("div", { class: "bk-body", "aria-live": "polite" });
  const note = h("p", { class: "msg", role: "status" });
  const STEPS = ["Vincular", "Nueva orden", "Revisar y confirmar", "Resultado"];
  const steps = h("ol", { class: "bk-steps", "aria-label": "Pasos" }, ...STEPS.map(function (t) { return h("li", null, t); }));
  // Solo marca el paso actual (aria-current) y los hechos; no toca la lógica.
  function setStep(n) {
    Array.prototype.forEach.call(steps.children, function (li, i) {
      if (i === n) li.setAttribute("aria-current", "step"); else li.removeAttribute("aria-current");
      li.className = i < n ? "is-done" : "";
    });
  }
  const envBadge = h("span", { class: "badge bk-env", hidden: "" });
  const lead = h("p", { class: "bk-lead" }, envText(null).lead);
  let txt = envText(null);
  function applyEnv(env) {                       // the account type comes from /status, never assumed
    txt = envText(env);
    lead.textContent = txt.lead;
    envBadge.textContent = txt.badge || ""; envBadge.hidden = !txt.badge;
    envBadge.className = "badge bk-env" + (txt.live ? " bk-env--real" : "");
  }
  let revealed = !o.requireVisible;             // requireVisible: hidden until /status says uiVisible: true
  const panel = h("section", { class: "broker glass", id: "mi-broker", "aria-labelledby": "bk-title", hidden: revealed ? null : "" },
    h("div", { class: "bk-head" },
      h("h2", { id: "bk-title", class: "bk-title" }, "Tu cuenta de bróker"),
      envBadge),
    lead,
    steps, note, body,
    h("ul", { class: "bk-legal" }, ...LEGAL.map(function (t) { return h("li", null, t); })));
  let status = null, timer = null;

  function add(...xs) { xs.forEach(function (x) { if (x) body.appendChild(x); }); }   // append() would print «null»
  function say(text, ok) { note.textContent = text || ""; note.className = "msg " + (text ? (ok ? "ok" : "err") : ""); }
  function stopTimer() { if (timer) { clearInterval(timer); timer = null; } }
  function fail(res) { say(resultMessage(res)); }

  const back = typeof location !== "undefined" ? parseBrokerHash(location.hash, location.search) : null;
  if (back) {
    say(back.ok ? "Cuenta de bróker vinculada." : brokerErrorMessage(back.code || "", "No se pudo vincular tu bróker."), back.ok);
    try {                                            // drop the hash and the portal's own query params
      const qs = new URLSearchParams(location.search); PORTAL_PARAMS.forEach(function (k) { qs.delete(k); });
      const rest = qs.toString();
      history.replaceState(null, "", location.pathname + (rest ? "?" + rest : ""));
    } catch (e) { /* sin historial: da igual */ }
  }

  async function load() {
    stopTimer(); clear(body);
    body.appendChild(h("p", { class: "mut" }, "Comprobando tu bróker. Si el servidor estaba dormido, puede tardar hasta un minuto."));
    const res = await api.status();
    clear(body);
    if (!res.ok && (res.code === "NOT_DEPLOYED" || res.code === "BROKER_DISABLED")) { panel.hidden = true; if (o.onHidden) o.onHidden(); return; }
    if (!revealed) {                              // members never see the panel, not even an error or «Comprobando…»
      if (!brokerVisible(res)) { panel.hidden = true; if (o.onHidden) o.onHidden(); return; }
      revealed = true; panel.hidden = false; if (o.onShown) o.onShown();
    }
    if (!res.ok) {
      fail(res);
      body.appendChild(h("button", { type: "button", class: "btn btn--ghost", onclick: load }, "Reintentar"));
      return;
    }
    status = res.body || {};
    applyEnv(status.connected ? status.env : null);
    if (!status.connected) return renderDisconnected();
    renderConnected();
  }

  function renderDisconnected() {
    setStep(0);
    add(
      h("p", null, "Vincula tu cuenta de bróker para enviar órdenes que tú decides y revisas antes de confirmarlas."),
      h("p", { class: "mut" }, "ARCEUS no puede retirar dinero ni ver tu contraseña: solo puede enviar órdenes que TÚ confirmes. Puedes revocar el acceso cuando quieras desde aquí o desde el panel de tu bróker."),
      connectBox(api, "Vincular tu cuenta de bróker"));
  }

  function renderConnected() {
    setStep(1);
    const s = status.settings || {}, lim = status.limits || {};
    const left = remainingToday(status);
    body.appendChild(h("dl", { class: "bk-grid" },
      row("Cuenta", status.accountMasked || "—"),
      status.accountOk === false ? row("Saldo", "No se pudo consultar ahora") : row("Poder de compra", formatUsd(status.buyingPower)),
      row("Máximo por orden", formatUsd(s.maxPerOrder)),
      row("Te queda hoy", formatUsd(left))));
    if (status.tradingBlocked) body.appendChild(h("p", { class: "msg err" }, "Tu bróker tiene bloqueada la operativa de tu cuenta."));
    if (status.confirmEnabled === false) body.appendChild(h("p", { class: "msg err" }, brokerErrorMessage("CONFIRM_DISABLED")));

    body.appendChild(ticketForm(s, lim, left));

    const hist = h("div", { class: "bk-hist" });
    const histBtn = h("button", { type: "button", class: "btn btn--ghost btn--sm" }, "Ver mis órdenes");
    histBtn.addEventListener("click", function () { showHistory(hist, histBtn); });
    let armed = false;
    const disc = h("button", { type: "button", class: "btn btn--ghost btn--sm" }, "Desvincular bróker");
    disc.addEventListener("click", async function () {
      if (!armed) { armed = true; disc.textContent = "Pulsa otra vez para desconectar"; return; }
      busy(disc, true);
      const res = await api.disconnect();
      busy(disc, false);
      if (!res.ok) return fail(res);
      say("Desvinculado. También puedes revocar el acceso desde el panel de tu bróker.", true);
      load();
    });
    add(h("div", { class: "bk-actions" }, histBtn, disc), hist);
  }

  // Ticket vacío: símbolo (lista blanca del servidor), operación y cantidad los elige el miembro.
  function ticketForm(s, lim, left) {
    const allowed = Array.isArray(status.allowedSymbols) ? status.allowedSymbols.filter(function (x) { return /^[A-Z.]{1,10}$/.test(x); }) : [];
    const symbol = h("select", { id: "bk-symbol", required: "" },
      h("option", { value: "", selected: "" }, "Elige…"), ...allowed.map(function (x) { return h("option", { value: x }, x); }));
    function sideRadio(value, label) {
      const id = "bk-side-" + value;
      return h("span", { class: "bk-radio" }, h("input", { type: "radio", name: "bk-side", id: id, value: value }), h("label", { for: id }, label));
    }
    const amountLabel = h("label", { for: "bk-amount" }, "Cantidad");
    const amount = h("input", { type: "text", inputmode: "decimal", id: "bk-amount", autocomplete: "off", value: "", "aria-describedby": "bk-hint" });
    const hint = h("p", { id: "bk-hint", class: "mut" }, "Elige Comprar (importe en $) o Vender (número de acciones). Orden a mercado, válida solo hoy. Nada se envía hasta que confirmes.");
    const prep = h("button", { type: "submit", class: "btn btn--primary" }, "Revisar orden");
    const form = h("form", { class: "bk-form", novalidate: "" },
      h("h3", { class: "bk-sub" }, txt.newOrder),
      h("label", { for: "bk-symbol" }, "Símbolo"), symbol,
      h("fieldset", { class: "bk-side" }, h("legend", null, "Operación"), sideRadio("buy", "Comprar"), sideRadio("sell", "Vender")),
      amountLabel, amount, hint, prep);
    function side() { const r = form.querySelector('input[name="bk-side"]:checked'); return r ? r.value : ""; }
    form.addEventListener("change", function () {
      amountLabel.textContent = side() === "buy" ? "Importe a comprar (en $)" : side() === "sell" ? "Acciones a vender" : "Cantidad";
    });
    form.addEventListener("submit", async function (ev) {
      ev.preventDefault();
      const v = validateTicket({ symbol: symbol.value, side: side(), amount: amount.value }, allowed,
        { maxPerOrder: s.maxPerOrder, maxNotionalHard: lim.maxNotionalHard, remainingToday: left });
      if (!v.ok) {
        say(v.message);
        (v.field === "symbol" ? symbol : v.field === "side" ? form.querySelector('input[name="bk-side"]') : amount).focus();
        return;
      }
      say(""); busy(prep, true);
      const res = await api.preview(v.payload);
      busy(prep, false);
      if (!res.ok) return fail(res);
      renderPreview(res.body);
    });
    return form;
  }

  function renderPreview(p) {
    clear(body); stopTimer(); setStep(2);
    const isBuy = p.side === "buy";
    const countdown = h("span", { class: "num" });
    const confirm = h("button", { type: "button", class: "btn btn--primary" }, "Confirmar orden");
    const cancel = h("button", { type: "button", class: "btn btn--ghost" }, "Cancelar");
    const warn = p.warnings || [];
    const closed = warn.indexOf("MARKET_CLOSED") >= 0, liveOff = warn.indexOf("LIVE_DISABLED") >= 0;
    const real = p.env === "live" || txt.live, receivedAt = Date.now();
    const pt = envText(real ? "live" : "paper");
    function tick() {
      const s = previewSecondsLeft(p.expiresAt, receivedAt, Date.now());
      countdown.textContent = Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
      if (s <= 0) { stopTimer(); confirm.disabled = true; say(brokerErrorMessage("PREVIEW_EXPIRED")); }
    }
    add(
      h("h3", { class: "bk-sub" }, "Revisa la orden"),
      h("dl", { class: "bk-grid bk-review" },
        row("Cuenta", pt.badge, pt.cls),
        row("Símbolo", p.symbol || "—"),
        row("Operación", SIDE_LABEL[p.side] || "—", isBuy ? "bk-buy" : "bk-sell"),
        isBuy ? row("Importe", formatUsd(p.notional)) : row("Acciones", formatQty(Number(p.qty))),
        !isBuy && p.lastPrice != null && p.qty != null ? row("Valor estimado", formatUsd(Math.round(Number(p.qty) * p.lastPrice * 100) / 100)) : null,
        p.lastPrice != null ? row("Último precio", formatUsd(p.lastPrice)) : null,
        row("Tipo", "A mercado, solo hoy"),
        row("Poder de compra", formatUsd(p.buyingPower)),
        row("Te queda hoy", formatUsd(p.remainingToday))),
      h("p", { class: "mut" }, "Esta revisión caduca en ", countdown, "."),
      closed ? h("p", { class: "msg err" }, brokerErrorMessage("MARKET_CLOSED")) : null,
      liveOff ? h("p", { class: "msg err" }, resultMessage({ code: "CONFIRM_DISABLED", reason: "LIVE_DISABLED" })) : null,
      h("div", { class: "bk-confirm" + (real ? " bk-confirm--real" : "") },
        h("p", { class: "bk-warn", id: "bk-risk" }, pt.warn),
        h("div", { class: "bk-actions" }, confirm, cancel)));
    confirm.setAttribute("aria-describedby", "bk-risk");
    const paused = status && status.confirmEnabled === false;
    if (paused) add(h("p", { class: "msg err" }, brokerErrorMessage("CONFIRM_DISABLED")));
    if (!p.canConfirm || closed || liveOff || paused) confirm.disabled = true;
    tick(); timer = setInterval(tick, 1000);
    cancel.addEventListener("click", function () { say(""); load(); });
    let sent = false;
    confirm.addEventListener("click", async function () {
      if (sent) return;                                   // un solo envío; los reintentos van por consulta de estado
      sent = true; stopTimer(); cancel.disabled = true; busy(confirm, true);
      say("Enviando la orden. No vuelvas a pulsar.", true);
      // El servidor NO es idempotente por previewId: un segundo confirm da 409 PREVIEW_USED. Por eso, ante timeout o
      // PREVIEW_USED se busca primero ESTA orden en /orders (por su previewId) y solo se reintenta si no existe.
      async function findSent() {
        const r = await api.orders();
        return orderForPreview((r.ok && r.body && r.body.orders) || [], p.previewId);
      }
      const lost = function (r) { return r.code === "TIMEOUT" || r.code === "NETWORK"; };
      let res = await api.confirm(p.previewId);
      if (!res.ok && (lost(res) || res.code === "PREVIEW_USED")) {
        say("Comprobando si la orden llegó. No vuelvas a pulsar.", true);
        let found = await findSent();
        if (!found && lost(res)) {
          res = await api.confirm(p.previewId);          // el primer envío no llegó: un único reintento
          if (!res.ok && (lost(res) || res.code === "PREVIEW_USED")) found = await findSent();
        }
        if (found) { busy(confirm, false); renderResult(found); return; }
        if (!res.ok && res.code === "PREVIEW_USED") res = { ok: false, code: "SENT_UNKNOWN" };
      }
      busy(confirm, false);
      if (!res.ok) { fail(res); cancel.disabled = false; cancel.textContent = "Volver"; return; }
      renderResult(res.body);
    });
  }

  function renderResult(order) {
    clear(body); setStep(3);
    const good = order.status !== "rejected" && order.status !== "canceled";
    say(order.message || (good ? "Orden enviada." : "La orden no se ejecutó."), good);
    add(
      h("dl", { class: "bk-grid" },
        row("Estado", orderStatusLabel(order.status), good ? "bk-buy" : "bk-sell"),
        row("Operación", (SIDE_LABEL[order.side] || "—") + " " + (order.symbol || "")),
        order.notional != null ? row("Importe", formatUsd(order.notional)) : null,
        order.qty != null ? row("Acciones", formatQty(Number(order.qty))) : null,
        row("Id de orden", order.alpacaOrderId || order.orderId || "—")),
      h("p", { class: "mut" }, "El estado puede tardar en actualizarse aquí; el definitivo lo ves en el panel de tu bróker."),
      h("button", { type: "button", class: "btn btn--ghost", onclick: load }, "Volver"));
  }

  async function showHistory(box, btn) {
    busy(btn, true);
    const res = await api.orders();
    busy(btn, false); clear(box);
    if (!res.ok) return fail(res);
    const list = (res.body && res.body.orders) || [];
    if (!list.length) { box.appendChild(h("p", { class: "mut" }, "Todavía no has enviado órdenes.")); return; }
    box.appendChild(h("div", { class: "tw" }, h("table", null,
      h("thead", null, h("tr", null, ...["Fecha", "Operación", "Símbolo", "Importe / acciones", "Cuenta", "Estado"].map(function (t) { return h("th", { scope: "col" }, t); }))),
      h("tbody", null, ...list.map(function (x) {
        return h("tr", null, h("td", { class: "num" }, (x.submittedAt || "").slice(0, 10) || "—"), h("td", null, SIDE_LABEL[x.side] || "—"),
          h("td", null, x.symbol || "—"),
          h("td", { class: "num" }, x.notional != null ? formatUsd(x.notional) : formatQty(Number(x.qty))), h("td", null, x.env === "live" ? "REAL" : "Práctica"),
          h("td", null, orderStatusLabel(x.status)));
      })))));
  }

  load();
  return panel;
}
