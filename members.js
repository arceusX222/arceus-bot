// Zona de miembros: login / registro / recuperar contraseña / contenido.
// La protección real está en firestore.rules: aunque alguien manipule este código,
// el servidor solo entrega `content` a miembros verificados y activados.
import {
  createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, onAuthStateChanged,
  sendEmailVerification, sendPasswordResetEmail
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  doc, getDoc, setDoc, collection, getDocs, query, where, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { initFirebase, h, clear, itemCard, authMessage } from "./common.js";
import { normalizeCode, redeemMessage, isDailyAlert } from "./util.js";

// Online store (Stripe). Paying there activates members/{uid} through its server (firebase-admin);
// the client only asks the store to re-check the purchase for the signed-in, verified email.
const STORE = "https://arceus-store.onrender.com";

const $ = function (id) { return document.getElementById(id); };
const msg = $("msg");
function say(text, ok) { msg.textContent = text || ""; msg.className = "msg " + (ok ? "ok" : "err"); }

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

// Returns true/false from the store, or null if it could not answer (asleep, not configured, offline).
async function claimPurchase(user) {
  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, 60000);   // free Render plan: cold start 30-50 s
  try {
    const token = await user.getIdToken(true);
    const r = await fetch(STORE + "/api/members/claim", {
      method: "POST", headers: { Authorization: "Bearer " + token }, signal: ctrl.signal
    });
    if (!r.ok) return null;
    const data = await r.json();
    return data && data.active === true;
  } catch (e) { return null; } finally { clearTimeout(timer); }
}

// Returns the HTTP status of POST /api/members/redeem (0 = no answer: asleep, offline, timeout).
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
    return r.status;
  } catch (e) { return 0; } finally { clearTimeout(timer); }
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
    btn.disabled = true; note.textContent = "Canjeando… (puede tardar hasta un minuto)"; note.className = "msg";
    const status = await redeemCode(user, code);
    btn.disabled = false;
    note.textContent = redeemMessage(status); note.className = "msg " + (status === 200 ? "ok" : "err");
    if (status === 200) setTimeout(function () { renderArea(fb, fb.auth.currentUser); }, 800);
  });
  return form;
}

async function renderArea(fb, user) {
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
  let active = false;
  try { active = await ensureMemberDoc(fb, user); } catch (e) { say(authMessage(e)); }
  if (!active) {
    const wait = h("p", { class: "mut" }, "Comprobando si tienes una compra con este correo… (puede tardar hasta un minuto)");
    box.appendChild(wait);
    const claimed = await claimPurchase(user);
    if (claimed) {
      try { active = await ensureMemberDoc(fb, user); } catch (e) { say(authMessage(e)); }
    }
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
  try {
    // The rules only allow this query when it is restricted to published documents.
    const snap = await getDocs(query(collection(fb.db, "content"), where("published", "==", true)));
    const items = snap.docs.map(function (d) { return d.data(); });
    items.sort(function (a, b) {
      return (isDailyAlert(b) - isDailyAlert(a)) || ((a.order || 0) - (b.order || 0));
    });
    if (!items.length) box.appendChild(h("p", { class: "mut" }, "Todavía no hay contenido publicado."));
    // The daily alert (order 0) is the star: shown first and big; the rest are collapsible cards below.
    items.forEach(function (d) { box.appendChild(itemCard(d)); });
  } catch (e) {
    box.appendChild(h("div", { class: "box" }, h("b", null, "No se pudo cargar el contenido."), h("p", null, authMessage(e))));
  }
}

async function main() {
  const fb = await initFirebase();
  if (!fb) { show("view-config"); return; }

  $("form-login").addEventListener("submit", async function (ev) {
    ev.preventDefault(); say("");
    try { await signInWithEmailAndPassword(fb.auth, $("login-email").value.trim(), $("login-pass").value); } catch (e) { say(authMessage(e)); }
  });
  $("form-register").addEventListener("submit", async function (ev) {
    ev.preventDefault(); say("");
    if ($("reg-pass").value !== $("reg-pass2").value) { say("Las contraseñas no coinciden."); return; }
    try {
      const cred = await createUserWithEmailAndPassword(fb.auth, $("reg-email").value.trim(), $("reg-pass").value);
      await sendEmailVerification(cred.user);
      await setDoc(doc(fb.db, "members", cred.user.uid), { email: cred.user.email, createdAt: serverTimestamp(), active: false });
      say("Cuenta creada. Te hemos enviado un correo para verificarla.", true);
    } catch (e) { say(authMessage(e)); }
  });
  $("btn-reset").addEventListener("click", async function () {
    const email = $("login-email").value.trim();
    if (!email) { say("Escribe tu correo arriba y vuelve a pulsar."); return; }
    try { await sendPasswordResetEmail(fb.auth, email); say("Si el correo existe, recibirás un enlace para cambiar la contraseña.", true); } catch (e) { say(authMessage(e)); }
  });
  $("btn-logout").addEventListener("click", function () { signOut(fb.auth); });
  function pickTab(register) {
    $("form-login").hidden = register; $("form-register").hidden = !register;
    $("tab-login").setAttribute("aria-pressed", register ? "false" : "true");
    $("tab-register").setAttribute("aria-pressed", register ? "true" : "false");
  }
  $("tab-login").addEventListener("click", function () { pickTab(false); });
  $("tab-register").addEventListener("click", function () { pickTab(true); });

  onAuthStateChanged(fb.auth, function (user) {
    if (user) renderArea(fb, user); else show("view-auth");
  });
}
main();
