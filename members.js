// Zona de miembros: login / registro / recuperar contraseña / contenido.
// La protección real está en firestore.rules: aunque alguien manipule este código,
// el servidor solo entrega `content` a miembros verificados y activados.
import {
  createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, onAuthStateChanged,
  sendEmailVerification, sendPasswordResetEmail, signInWithCustomToken
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  doc, getDoc, setDoc, collection, getDocs, query, where, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { initFirebase, h, clear, itemCard, lessonCard, authMessage } from "./common.js?v=9c0f3e2f5d";
import { brokerPanel, onboardingCard } from "./broker.js?v=9c0f3e2f5d";
import { createBrokerApi, createMockApi, mockAllowed, shouldShowOnboarding, ONBOARDING_SKIP_KEY } from "./broker-api.js?v=9c0f3e2f5d";
import { CHART_ID, chartView, chartCard } from "./chart.js?v=9c0f3e2f5d";
import { normalizeCode, redeemMessage, isDailyAlert, lessonView, LESSON_ID, loadOrCreateDeviceId, deviceErrorMessage, watermarkLabel, memberFingerprint, isSuspended, SUSPENDED_MESSAGE } from "./util.js?v=9c0f3e2f5d";

// Online store (Stripe). Paying there activates members/{uid} through its server (firebase-admin);
// the client only asks the store to re-check the purchase for the signed-in, verified email.
const STORE = "https://arceus-store.onrender.com";
// Ticket «Tu cuenta de bróker» (sección aparte, independiente de la alerta). Encendido: /api/broker/* desplegado en la tienda (status sin sesión -> 401).
// Si la tienda responde NOT_DEPLOYED/BROKER_DISABLED el panel se oculta solo; confirmar sigue apagado en el
// servidor (BROKER_CONFIRM_ENABLED) y el front desactiva «Confirmar» mientras confirmEnabled sea false.
// En local, ?brokerMock=1 usa datos simulados (mockAllowed: nunca en GitHub Pages).
const BROKER_UI = false;   // apagado: panel de bróker (cuenta sandbox) oculto para todos; el backend en Render sigue, sin UI
// Onboarding «Vincula tu cuenta de bróker» arriba del todo al entrar. Solo se enciende cuando el OAuth funcione
// (BROKER_UI=true y estado OK); se puede omitir con «Ahora no» y nunca bloquea la alerta ni las lecciones.
const BROKER_ONBOARDING = false;

const $ = function (id) { return document.getElementById(id); };
const msg = $("msg");
function say(text, ok) { msg.textContent = text || ""; msg.className = "msg " + (ok ? "ok" : "err"); }

// Design system micro-interactions (fx.js is optional: without it everything still works).
function busy(btn, on) { if (btn && window.arceusFx) window.arceusFx.loading(btn, on); }
function done(btn) { if (btn && window.arceusFx) window.arceusFx.copied(btn); }

function show(which) {
  ["view-config", "view-auth", "view-area"].forEach(function (id) { $(id).hidden = id !== which; });
}

async function ensureMemberDoc(fb, user) {
  const ref = doc(fb.db, "members", user.uid);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    await setDoc(ref, { email: user.email, createdAt: serverTimestamp(), active: false });
    return false;
  }
  return snap.data().active === true;
}

function storeLink(text) {
  return h("a", { href: STORE, class: "btn btn--primary", target: "_blank", rel: "noopener noreferrer" }, text || "Comprar acceso");
}

// Returns {active, suspended} from the store, or null if it could not answer (asleep, not configured, offline).
async function claimPurchase(user) {
  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, 60000);   // free Render plan: cold start 30-50 s
  try {
    const token = await user.getIdToken(true);
    const r = await fetch(STORE + "/api/members/claim", {
      method: "POST", headers: { Authorization: "Bearer " + token }, signal: ctrl.signal
    });
    let data = null;
    try { data = await r.json(); } catch (e) { data = null; }
    if (isSuspended(r.status, data) || (data && data.suspended === true)) return { active: false, suspended: true };
    if (!r.ok) return null;
    return { active: !!data && data.active === true, suspended: false };
  } catch (e) { return null; } finally { clearTimeout(timer); }
}

// Returns {status, body} of POST /api/members/redeem (status 0 = no answer: asleep, offline, timeout).
async function redeemCode(user, code) {
  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, 60000);
  try {
    const token = await user.getIdToken(true);
    const r = await fetch(STORE + "/api/members/redeem", {
      method: "POST", signal: ctrl.signal,
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ code: code })
    });
    let body = null;
    try { body = await r.json(); } catch (e) { body = null; }
    return { status: r.status, body: body };
  } catch (e) { return { status: 0, body: null }; } finally { clearTimeout(timer); }
}

function redeemBox(fb, user) {
  const input = h("input", { id: "redeem-code", class: "input input--mono", type: "text", autocomplete: "off", spellcheck: "false",
    placeholder: "ARCX-XXXX-XXXX-XXXX-XXXX", maxlength: "40" });
  const note = h("p", { class: "msg", role: "status", "aria-live": "polite" });
  const btn = h("button", { type: "submit", class: "btn btn--primary" }, "Canjear código");
  const form = h("form", { id: "form-redeem", autocomplete: "off" },
    h("label", { for: "redeem-code" }, "¿Compraste con otro correo? Canjea tu código de acceso"),
    input, btn, note);
  form.addEventListener("submit", async function (ev) {
    ev.preventDefault();
    const code = normalizeCode(input.value);
    if (!code) { note.textContent = redeemMessage(400); note.className = "msg err"; return; }
    input.value = code;
    btn.disabled = true; busy(btn, true); note.textContent = "Canjeando… (puede tardar hasta un minuto)"; note.className = "msg";
    const res = await redeemCode(user, code);
    const status = res.status;
    busy(btn, false);
    btn.disabled = isSuspended(status, res.body);      // suspended: nothing more to offer
    if (status === 200) done(btn);
    note.textContent = redeemMessage(status, res.body); note.className = "msg " + (status === 200 ? "ok" : "err");
    if (status === 200) setTimeout(function () { renderArea(fb, fb.auth.currentUser); }, 800);
  });
  return form;
}

// bind is only called from renderArea AFTER ensureMemberDoc created members/{uid} (the store writes activeDeviceId with merge).
// ---- One device per member ------------------------------------------------------------------
// Flow: after login with a verified email (and not admin) the ID token must carry the custom claim
// `device` == this browser's deviceId. If not, the store binds it (POST /api/members/device/bind) and returns a
// customToken; signInWithCustomToken then gives a token WITH that claim. The rules (isActiveDevice) are what
// really protect the content; this is only the UI. New device => 6-digit code by email (/device/confirm).
let deviceIdCache = null;
function getDeviceId() {          // localStorage "arceus_device_id"; if storage fails it lives in memory for the session
  if (!deviceIdCache) {
    let st = null;
    try { st = window.localStorage; } catch (e) { st = null; }
    deviceIdCache = loadOrCreateDeviceId(st, globalThis.crypto);
  }
  return deviceIdCache;
}

// LOOP GUARD (signInWithCustomToken re-triggers onAuthStateChanged / we re-render by hand):
//  1) the gate only binds when claims.device !== deviceId; once the custom token is in, the claim matches and we pass;
//  2) deviceBusy = request in flight: renders started meanwhile return at once;
//  3) justBoundUid: if we JUST bound this uid and the claim is still wrong, show an error, never bind again;
//  4) renderSeq: an older render that resumes after an await stops if a newer one started.
let deviceBusy = false;
let justBoundUid = null;
let renderSeq = 0;

// {status, body}; status 0 = no answer (asleep, offline, timeout 60 s: free Render plan cold start)
async function deviceRequest(user, path, payload) {
  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, 60000);
  try {
    const token = await user.getIdToken();
    const r = await fetch(STORE + path, {
      method: "POST", signal: ctrl.signal,
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    let body = null;
    try { body = await r.json(); } catch (e) { body = null; }
    return { status: r.status, body: body };
  } catch (e) { return { status: 0, body: null }; } finally { clearTimeout(timer); }
}

function devicePanel(fb, user, box, opts) {
  const deviceId = getDeviceId();
  const intro = h("p", null, opts.taken ? "Tu cuenta se abrió en otro dispositivo. Pide un código para usarla aquí." : "Comprobando este dispositivo…");
  const note = h("p", { class: "msg", role: "status", "aria-live": "polite" });
  const reqBtn = h("button", { type: "button", class: "btn btn--primary" }, "Pedir código");
  const input = h("input", { id: "device-code", class: "input input--mono", type: "text", inputmode: "numeric", autocomplete: "one-time-code",
    maxlength: "6", pattern: "[0-9]{6}", placeholder: "123456" });
  const okBtn = h("button", { type: "submit", class: "btn btn--primary" }, "Confirmar código");
  const resendBtn = h("button", { type: "button", class: "btn btn--ghost" }, "Reenviar código");
  const form = h("form", { id: "form-device", autocomplete: "off", hidden: "" },
    h("label", { for: "device-code" }, "Código de 6 dígitos"), input, okBtn, " ", resendBtn);
  reqBtn.hidden = !!opts.auto;
  function setBusy(b) {
    deviceBusy = b;
    [reqBtn, okBtn, resendBtn, input].forEach(function (el) { el.disabled = b; });
  }
  function say2(text, ok) { note.textContent = text || ""; note.className = "msg " + (ok ? "ok" : "err"); }

  async function call(path, payload) {
    if (deviceBusy) return;
    setBusy(true); say2("Conectando… (puede tardar hasta un minuto)", true);
    const r = await deviceRequest(user, path, payload);
    const b = r.body || {};
    if (r.status === 200 && b.status === "bound" && typeof b.customToken === "string") {
      say2("Dispositivo vinculado. Cargando…", true);
      justBoundUid = user.uid;
      try {
        await signInWithCustomToken(fb.auth, b.customToken);
      } catch (e) { justBoundUid = null; setBusy(false); say2(authMessage(e)); return; }
      setBusy(false);
      // The listener only fires when the uid changes, so render by hand (renders are de-duplicated by renderSeq).
      renderArea(fb, fb.auth.currentUser);
      return;
    }
    setBusy(false);
    if (isSuspended(r.status, b)) {      // show exactly the server text; no code box, no more buttons
      intro.textContent = ""; reqBtn.hidden = true; form.hidden = true; say2(b.error.trim());
      return;
    }
    if (r.status === 409 && b.status === "new_device") {
      if (opts.hadClaim) intro.textContent = "Tu cuenta se abrió en otro dispositivo. Pide un código para usarla aquí.";
      else intro.textContent = "Este es un dispositivo nuevo. Confirma que eres tú con el código que te enviamos.";
      reqBtn.hidden = true; form.hidden = false;
      say2("Te enviamos un código a " + (b.emailHint || "tu correo") + ". Caduca en 10 minutos. Revisa también el spam.", true);
      input.focus();
      return;
    }
    say2(deviceErrorMessage(r.status, b));
    if (r.status === 410 || r.status === 404) { input.value = ""; }
  }
  const bind = function () { return call("/api/members/device/bind", { deviceId: deviceId, userAgent: String(navigator.userAgent || "").slice(0, 200) }); };
  reqBtn.addEventListener("click", bind);
  resendBtn.addEventListener("click", bind);
  form.addEventListener("submit", function (ev) {
    ev.preventDefault();
    const code = input.value.replace(/\s+/g, "");
    if (!/^[0-9]{6}$/.test(code)) { say2("Escribe los 6 dígitos del código."); return; }
    call("/api/members/device/confirm", { deviceId: deviceId, code: code });
  });
  box.appendChild(h("div", { class: "box" }, h("b", null, "Un dispositivo por cuenta"), intro, reqBtn, form, note));
  if (opts.auto) bind();
}

async function isAdminUser(fb, user) {   // admins/{uid}: a person may read only their own record
  try { return (await getDoc(doc(fb.db, "admins", user.uid))).exists(); } catch (e) { return false; }
}

async function renderArea(fb, user) {
  if (deviceBusy) return;                 // a bind/confirm request is in flight: its own handler re-renders
  const seq = ++renderSeq;
  const stale = function () { return seq !== renderSeq; };
  show("view-area");
  $("who").textContent = user.email;
  const box = $("area");
  clear(box);
  if (!user.emailVerified) {
    box.appendChild(h("div", { class: "box" },
      h("b", null, "Verifica tu correo"),
      h("p", null, "Te hemos enviado un correo con un enlace. Ábrelo y después pulsa el botón."),
      h("button", { type: "button", class: "btn btn--primary", onclick: async function () {
        try { await user.reload(); await user.getIdToken(true); renderArea(fb, fb.auth.currentUser); } catch (e) { say(authMessage(e)); }
      } }, "Ya lo verifiqué"),
      " ",
      h("button", { type: "button", class: "btn btn--ghost", onclick: async function () {
        try { await sendEmailVerification(user); say("Correo reenviado. Revisa también la carpeta de spam.", true); } catch (e) { say(authMessage(e)); }
      } }, "Reenviar correo")));
    return;
  }
  // Admins skip the device flow entirely (the rules let them read everything).
  const admin = await isAdminUser(fb, user);
  if (stale()) return;
  let active = false;
  try { active = await ensureMemberDoc(fb, user); } catch (e) { say(authMessage(e)); }
  if (stale()) return;
  if (!active) {
    const wait = h("p", { class: "mut" }, "Comprobando si tienes una compra con este correo… (puede tardar hasta un minuto)");
    box.appendChild(wait);
    const claimed = await claimPurchase(user);
    if (stale()) return;
    if (claimed && claimed.suspended) {
      if (wait.parentNode) wait.parentNode.removeChild(wait);
      box.appendChild(h("div", { class: "box" }, h("b", null, SUSPENDED_MESSAGE)));   // no code / redeem boxes
      return;
    }
    if (claimed && claimed.active) {
      try { active = await ensureMemberDoc(fb, user); } catch (e) { say(authMessage(e)); }
    }
    if (stale()) return;
    if (wait.parentNode) wait.parentNode.removeChild(wait);
  }
  if (!active) {
    box.appendChild(h("div", { class: "box" }, h("b", null, "Tu acceso está pendiente."),
      h("p", null, "Si ya pagaste, tu acceso se activa al entrar con el mismo correo que usaste en la compra. Si aún no tienes acceso, puedes comprarlo en la tienda."),
      storeLink("Comprar acceso"), " ",
      h("button", { type: "button", class: "btn btn--ghost", onclick: function () { renderArea(fb, fb.auth.currentUser); } }, "Comprobar de nuevo")));
    box.appendChild(h("div", { class: "box" }, redeemBox(fb, user)));
    return;
  }
  if (!admin) {
    let res = null;
    try { res = await user.getIdTokenResult(); } catch (e) { say(authMessage(e)); return; }
    if (stale()) return;
    const claims = res.claims || {};
    const mine = getDeviceId();
    if (claims.device === mine) {
      // After signInWithCustomToken the ID token must still carry email_verified (the rules require it); the
      // Firebase user record keeps it, but if it were missing we must show an error, not bind again (no loop).
      if (!claims.email_verified) {
        justBoundUid = null;
        box.appendChild(h("div", { class: "box" }, h("b", null, "No se pudo verificar tu sesión."),
          h("p", null, "Tu sesión no conserva el correo verificado. Sal, vuelve a entrar y prueba de nuevo.")));
        return;
      }
      justBoundUid = null;
    } else if (justBoundUid === user.uid) {
      justBoundUid = null;                // just bound and the claim is still wrong: never bind twice in a row
      box.appendChild(h("div", { class: "box" }, h("b", null, "No se pudo vincular este dispositivo."),
        h("p", null, "Sal, vuelve a entrar y prueba de nuevo. Si sigue fallando, contacta con soporte.")));
      return;
    } else {
      devicePanel(fb, user, box, { auto: true, hadClaim: !!claims.device });
      return;
    }
  }
  try {
    // The rules only allow this query when it is restricted to published documents.
    const snap = await getDocs(query(collection(fb.db, "content"), where("published", "==", true)));
    let fp = "";
    try { fp = await memberFingerprint(user.uid, globalThis.crypto); } catch (e) { fp = ""; }   // crypto.subtle needs https
    if (stale()) return;
    const wm = { label: watermarkLabel(user.email, new Date()), fp: fp };
    const all = snap.docs.map(function (d) { return d.data(); });
    // The daily lesson is not a card of its own: it goes under the verdict plate, and only if it matches the alert.
    const lesson = all.find(function (d) { return d.id === LESSON_ID; });
    // The SPY chart goes inside the verdict plate, and only if it belongs to the same session and action as the alert.
    const chartDoc = all.find(function (d) { return d.id === CHART_ID; });
    const items = all.filter(function (d) { return d.id !== LESSON_ID && d.id !== CHART_ID; });
    items.sort(function (a, b) {
      return (isDailyAlert(b) - isDailyAlert(a)) || ((a.order || 0) - (b.order || 0));
    });
    if (!items.length) box.appendChild(h("p", { class: "mut" }, "Todavía no hay contenido publicado."));
    // The daily alert (order 0) is the star: shown first and big; the rest are collapsible cards below.
    items.forEach(function (d, i) {
      const cv = isDailyAlert(d) ? chartView(chartDoc, d) : null;
      box.appendChild(itemCard(d, wm, Math.min(i, 8), cv && cv.ok ? chartCard(cv) : null));
      if (isDailyAlert(d) && lessonView(lesson, d).ok) box.appendChild(lessonCard(lesson, wm));
    });
    // The brokerage ticket is a separate tool, never attached to the verdict plate and never fed by the alert.
    const broker = brokerFor(user);
    if (broker) {
      box.appendChild(broker.panel);
      // The panel is at the bottom (after the alert and lessons): a link at the top jumps to it. Hidden like the
      // panel until /status says this member may see the broker (uiVisible).
      box.insertBefore(broker.link, box.firstChild);
      maybeOnboarding(broker, box);   // not awaited: never blocks
    }
  } catch (e) {
    if (stale()) return;
    if (!admin && e && e.code === "permission-denied") {   // active member but another device took over
      devicePanel(fb, user, box, { auto: false, taken: true, hadClaim: true });
      return;
    }
    box.appendChild(h("div", { class: "box" }, h("b", null, "No se pudo cargar el contenido."), h("p", null, authMessage(e))));
  }
}

function brokerFor(user) {
  const mock = mockAllowed(globalThis.location);
  if (!BROKER_UI && !mock) return null;
  const api = mock ? createMockApi({})
    : createBrokerApi({ base: STORE, getToken: function () { return user.getIdToken(); } });
  // In local mock mode, ?onboarding=1 previews the onboarding card (never on GitHub Pages: mockAllowed).
  const onboarding = BROKER_ONBOARDING || (mock && /[?&]onboarding=1\b/.test(globalThis.location.search || ""));
  const link = h("p", { class: "go-broker", hidden: "" }, h("a", { href: "#mi-broker", class: "btn btn--ghost" }, "Ir a mi bróker"));
  const panel = brokerPanel(api, { requireVisible: true, onShown: function () { link.hidden = false; } });
  return { api: api, panel: panel, link: link, uiEnabled: BROKER_UI || mock, onboarding: onboarding };
}

function onboardingSkipped() {
  try { return globalThis.localStorage.getItem(ONBOARDING_SKIP_KEY) === "1"; } catch (e) { return false; }
}

// Shows the onboarding card at the very top once the server says the account is not linked. Any error: nothing shown.
async function maybeOnboarding(broker, box) {
  if (!broker.onboarding || onboardingSkipped()) return;
  let status = null;
  try { status = await broker.api.status(); } catch (e) { return; }
  if (!box.isConnected) return;
  const show = shouldShowOnboarding({ enabled: broker.onboarding === true, uiEnabled: broker.uiEnabled === true,
    status: status, skipped: onboardingSkipped() });
  if (!show) return;
  const card = onboardingCard(broker.api, { onSkip: function () {
    try { globalThis.localStorage.setItem(ONBOARDING_SKIP_KEY, "1"); } catch (e) { /* private mode: only this visit */ }
  } });
  box.insertBefore(card, box.firstChild);
}

async function main() {
  const fb = await initFirebase();
  if (!fb) { show("view-config"); return; }

  // Messages next to the form (role=alert); the global line at the top stays for everything else.
  function fsay(id, text, ok) { const el = $(id); el.textContent = text || ""; el.className = "msg form-msg " + (text ? (ok ? "ok" : "err") : ""); }
  $("form-login").addEventListener("submit", async function (ev) {
    ev.preventDefault(); say(""); fsay("login-msg", "");
    const sb = ev.submitter; busy(sb, true);
    try { await signInWithEmailAndPassword(fb.auth, $("login-email").value.trim(), $("login-pass").value); } catch (e) { fsay("login-msg", authMessage(e)); } finally { busy(sb, false); }
  });
  $("form-register").addEventListener("submit", async function (ev) {
    ev.preventDefault(); say(""); fsay("reg-msg", "");
    $("reg-pass2").removeAttribute("aria-invalid");
    if ($("reg-pass").value !== $("reg-pass2").value) { $("reg-pass2").setAttribute("aria-invalid", "true"); fsay("reg-msg", "Las contraseñas no coinciden."); $("reg-pass2").focus(); return; }
    const sb = ev.submitter; busy(sb, true);
    try {
      const cred = await createUserWithEmailAndPassword(fb.auth, $("reg-email").value.trim(), $("reg-pass").value);
      await sendEmailVerification(cred.user);
      await setDoc(doc(fb.db, "members", cred.user.uid), { email: cred.user.email, createdAt: serverTimestamp(), active: false });
      fsay("reg-msg", "Cuenta creada. Te hemos enviado un correo para verificarla.", true);
    } catch (e) { fsay("reg-msg", authMessage(e)); } finally { busy(sb, false); }
  });
  $("btn-reset").addEventListener("click", async function () {
    const email = $("login-email").value.trim();
    if (!email) { fsay("login-msg", "Escribe tu correo arriba y vuelve a pulsar."); $("login-email").focus(); return; }
    try { await sendPasswordResetEmail(fb.auth, email); fsay("login-msg", "Si el correo existe, recibirás un enlace para cambiar la contraseña.", true); } catch (e) { fsay("login-msg", authMessage(e)); }
  });
  $("btn-logout").addEventListener("click", function () { signOut(fb.auth); });
  function pickTab(register, focus) {
    $("form-login").hidden = register; $("form-register").hidden = !register;
    [["tab-login", !register], ["tab-register", register]].forEach(function (t) {
      $(t[0]).setAttribute("aria-selected", t[1] ? "true" : "false");
      $(t[0]).setAttribute("tabindex", t[1] ? "0" : "-1");
    });
    if (focus) $(register ? "tab-register" : "tab-login").focus();
  }
  $("tab-login").addEventListener("click", function () { pickTab(false); });
  $("tab-register").addEventListener("click", function () { pickTab(true); });
  ["tab-login", "tab-register"].forEach(function (id) {
    $(id).addEventListener("keydown", function (ev) {     // arrow keys / Home / End move between tabs (WAI-ARIA tabs)
      if (ev.key === "ArrowRight" || ev.key === "ArrowLeft") { ev.preventDefault(); pickTab(id === "tab-login", true); }
      else if (ev.key === "Home") { ev.preventDefault(); pickTab(false, true); }
      else if (ev.key === "End") { ev.preventDefault(); pickTab(true, true); }
    });
  });

  onAuthStateChanged(fb.auth, function (user) {
    if (user) renderArea(fb, user); else show("view-auth");
  });
}
main();
