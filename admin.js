// Panel de administración. Solo funciona si existe admins/{uid} (lo crea Luis a mano en la consola).
// La seguridad real son las reglas de Firestore; esta página solo ofrece la interfaz.
import { signInWithEmailAndPassword, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc, collection, query, orderBy
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { initFirebase, h, clear, contentCard, authMessage } from "./common.js?v=7efbd68bed";
import { safeVideoUrl, decodeFingerprint, memberFingerprint } from "./util.js?v=7efbd68bed";

const $ = function (id) { return document.getElementById(id); };
function say(text, ok) { const m = $("msg"); m.textContent = text || ""; m.className = "msg " + (ok ? "ok" : "err"); }
function show(which) { ["view-config", "view-auth", "view-denied", "view-admin"].forEach(function (id) { $(id).hidden = id !== which; }); }
function fmtDate(ts) { try { return ts && ts.toDate ? ts.toDate().toLocaleString("es-ES") : ""; } catch (e) { return ""; } }

let fb = null;
let editingId = null;
let memberRows = [];   // members already loaded in the list (used by the leak decoder)

async function loadMembers() {
  const body = $("members-body");
  clear(body);
  const snap = await getDocs(collection(fb.db, "members"));
  const rows = snap.docs.map(function (d) { return { id: d.id, ...d.data() }; });
  memberRows = rows;
  rows.sort(function (a, b) { return (b.createdAt ? b.createdAt.seconds : 0) - (a.createdAt ? a.createdAt.seconds : 0); });
  rows.forEach(function (m) {
    body.appendChild(h("tr", null,
      h("td", null, m.email || m.id), h("td", null, fmtDate(m.createdAt)),
      h("td", { class: "status " + (m.active ? "up" : "mut") }, m.active ? "Activo" : "Pendiente"),
      h("td", null, h("button", { type: "button", class: "btn btn--ghost btn--sm", onclick: async function () {
        try { await updateDoc(doc(fb.db, "members", m.id), { active: !m.active }); await loadMembers(); } catch (e) { say(authMessage(e)); }
      } }, m.active ? "Desactivar" : "Activar"))));
  });
  if (!rows.length) body.appendChild(h("tr", null, h("td", { colspan: "4", class: "mut" }, "Todavía no hay miembros.")));
}

function fillForm(id, d) {
  editingId = id;
  $("c-title").value = d ? d.title || "" : "";
  $("c-kind").value = d ? d.kind || "leccion" : "leccion";
  $("c-order").value = d ? d.order : "";
  $("c-published").checked = d ? d.published === true : true;
  $("c-video").value = d ? d.videoUrl || "" : "";
  $("c-body").value = d ? d.body || "" : "";
  $("c-id").textContent = id ? "Editando: " + id : "Nuevo contenido";
  renderPreview();
}

function renderPreview() {
  const box = $("preview");
  clear(box);
  box.appendChild(contentCard({ title: $("c-title").value, kind: $("c-kind").value, body: $("c-body").value, videoUrl: $("c-video").value }));
}

async function loadContent() {
  const list = $("content-list");
  clear(list);
  const snap = await getDocs(query(collection(fb.db, "content"), orderBy("order")));
  snap.docs.forEach(function (d) {
    const c = d.data();
    list.appendChild(h("tr", null,
      h("td", null, String(c.order)), h("td", null, c.kind || ""), h("td", null, c.title || ""),
      h("td", { class: "status " + (c.published ? "up" : "mut") }, c.published ? "Publicado" : "Borrador"),
      h("td", null,
        h("button", { type: "button", class: "btn btn--ghost btn--sm", onclick: function () { fillForm(d.id, c); window.scrollTo(0, $("editor").offsetTop); } }, "Editar"), " ",
        h("button", { type: "button", class: "btn btn--danger btn--sm", onclick: async function () {
          if (!confirm("¿Eliminar «" + (c.title || d.id) + "»?")) return;
          try { await deleteDoc(doc(fb.db, "content", d.id)); await loadContent(); } catch (e) { say(authMessage(e)); }
        } }, "Eliminar"))));
  });
  if (!snap.docs.length) list.appendChild(h("tr", null, h("td", { colspan: "5", class: "mut" }, "Sin contenido todavía. Usa «Importar contenido (archivo .json)».")));
}

async function saveContent(ev) {
  ev.preventDefault(); say("");
  const video = $("c-video").value.trim();
  if (video && !safeVideoUrl(video)) { say("El vídeo debe ser un enlace https de YouTube o Vimeo."); return; }
  const order = Number($("c-order").value);
  if (!isFinite(order) || $("c-title").value.trim() === "") { say("Pon un título y un número de orden."); return; }
  const data = { title: $("c-title").value.trim(), kind: $("c-kind").value, body: $("c-body").value,
    order: order, published: $("c-published").checked };
  if (video) data.videoUrl = video;
  try {
    if (editingId) await setDoc(doc(fb.db, "content", editingId), data);
    else await addDoc(collection(fb.db, "content"), data);
    say("Guardado.", true); fillForm(null, null); await loadContent();
  } catch (e) { say(authMessage(e)); }
}

// The seed file is NOT published on the public site (anyone could read it there):
// the admin picks members/seed-content.json from their own computer.
async function importSeedFile(file) {
  if (!file) return;
  if (!confirm("Esto crea o sobrescribe el contenido inicial (mismos identificadores). ¿Continuar?")) return;
  try {
    const items = JSON.parse(await file.text());
    for (const it of items) {
      const data = { title: it.title, kind: it.kind, body: it.body, order: it.order, published: it.published === true };
      if (it.videoUrl && safeVideoUrl(it.videoUrl)) data.videoUrl = it.videoUrl;
      await setDoc(doc(fb.db, "content", it.id), data);
    }
    say("Contenido inicial importado (" + items.length + " elementos).", true); await loadContent();
  } catch (e) { say(authMessage(e)); }
}

// Leak decoder: reads the invisible zero-width fingerprint and compares it with SHA-256(uid)[0..32 bits] of every loaded member.
async function findLeak() {
  const out = $("fp-result");
  const hex = decodeFingerprint($("fp-text").value);
  if (!hex) { out.textContent = "No se encontró ninguna huella en ese texto."; out.className = "msg err"; return; }
  let found = null;
  try {
    for (const m of memberRows) {
      if (await memberFingerprint(m.id, globalThis.crypto) === hex) { found = m; break; }
    }
  } catch (e) { out.textContent = "Este navegador no puede calcular la huella (usa https)."; out.className = "msg err"; return; }
  out.textContent = found ? "Huella " + hex + ": " + (found.email || found.id) : "Huella " + hex + ": no encontrado.";
  out.className = "msg " + (found ? "ok" : "err");
}

async function main() {
  fb = await initFirebase();
  if (!fb) { show("view-config"); return; }
  $("form-login").addEventListener("submit", async function (ev) {
    ev.preventDefault(); say("");
    try { await signInWithEmailAndPassword(fb.auth, $("login-email").value.trim(), $("login-pass").value); } catch (e) { say(authMessage(e)); }
  });
  $("btn-logout").addEventListener("click", function () { signOut(fb.auth); });
  $("btn-logout2").addEventListener("click", function () { signOut(fb.auth); });
  $("btn-fp").addEventListener("click", findLeak);
  $("form-content").addEventListener("submit", saveContent);
  $("btn-new").addEventListener("click", function () { fillForm(null, null); });
  $("btn-seed").addEventListener("click", function () { $("seed-file").click(); });
  $("seed-file").addEventListener("change", function (ev) { importSeedFile(ev.target.files[0]); ev.target.value = ""; });
  ["c-title", "c-kind", "c-body", "c-video"].forEach(function (id) { $(id).addEventListener("input", renderPreview); });
  onAuthStateChanged(fb.auth, async function (user) {
    if (!user) { show("view-auth"); return; }
    let isAdmin = false;
    try { isAdmin = (await getDoc(doc(fb.db, "admins", user.uid))).exists(); } catch (e) { isAdmin = false; }
    if (!isAdmin) { show("view-denied"); return; }
    show("view-admin");
    $("who").textContent = user.email;
    fillForm(null, null);
    try { await loadMembers(); await loadContent(); } catch (e) { say(authMessage(e)); }
  });
}
main();
