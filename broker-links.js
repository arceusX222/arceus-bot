// «Abrir en mi bróker»: links to the PUBLIC ticker page of a broker, opened in a new tab.
// Educational helper only: no login, no account data, no orders. Only the chosen broker id is kept (localStorage).
export const PREF_KEY = "arceus.preferredBroker";
export const NOTICE = "Tú decides la cantidad y confirmas en tu bróker. Contenido educativo, no asesoría financiera.";
export const NO_TRADE = "Hoy no hay operación";
const ETFS = { SPY: "nysearca", QQQ: "nasdaq", IWM: "nysearca", DIA: "nysearca" };

// Each url() was checked by hand (HTTP 200, public page) for SPY on 2026-12-12. E*TRADE and Interactive Brokers have
// no public quote page without login, so they open the broker's public home page (generic: true).
export const BROKERS = [
  { id: "robinhood", name: "Robinhood", url: function (s) { return "https://robinhood.com/us/en/stocks/" + s + "/"; } },
  { id: "webull", name: "Webull", url: function (s) { return "https://www.webull.com/quote/" + (ETFS[s] || "nasdaq") + "-" + s.toLowerCase(); } },
  { id: "public", name: "Public", url: function (s) { return "https://public.com/stocks/" + s.toLowerCase(); } },
  { id: "etrade", name: "E*TRADE", generic: true, url: function () { return "https://us.etrade.com/home"; } },
  { id: "schwab", name: "Schwab", url: function (s) { return "https://www.schwab.com/research/" + (ETFS[s] ? "etfs" : "stocks") + "/quotes/summary/" + s.toLowerCase(); } },
  { id: "fidelity", name: "Fidelity", url: function (s) { return "https://digital.fidelity.com/prgw/digital/research/quote/dashboard/summary?symbol=" + s; } },
  { id: "ibkr", name: "Interactive Brokers", generic: true, url: function () { return "https://www.interactivebrokers.com/en/home.php"; } },
  { id: "tradingview", name: "TradingView", url: function (s) { return "https://www.tradingview.com/symbols/" + s + "/"; } }
];

export function cleanSymbol(sym) {
  const s = String(sym == null ? "" : sym).trim().toUpperCase();
  return /^[A-Z]{1,5}$/.test(s) ? s : null;
}
export function findBroker(id) { return BROKERS.find(function (b) { return b.id === id; }) || null; }
export function brokerUrl(id, sym) {
  const b = findBroker(id), s = cleanSymbol(sym);
  if (!b || !s) return null;
  const u = b.url(s);
  return /^https:\/\/[a-z0-9.-]+\//.test(u) ? u : null;
}
function store(st) { try { return st || window.localStorage; } catch (e) { return null; } }
export function getPreferred(st) {
  try { const s = store(st); const id = s && s.getItem(PREF_KEY); return findBroker(id) ? id : null; } catch (e) { return null; }
}
export function setPreferred(id, st) {
  try { const s = store(st); if (!s) return; if (findBroker(id)) s.setItem(PREF_KEY, id); else s.removeItem(PREF_KEY); } catch (e) { /* private mode */ }
}
// What the control should show: hidden (no valid symbol / inconsistent alert), disabled (NADA) or active.
export function linkState(view, sym) {
  if (!view || !view.ok || !cleanSymbol(sym)) return "hidden";
  return view.code === "NONE" ? "disabled" : "active";
}

function el(tag, attrs, kids) {
  const n = document.createElement(tag);
  Object.keys(attrs || {}).forEach(function (k) { if (attrs[k] != null) n.setAttribute(k, attrs[k]); });
  (kids || []).forEach(function (c) { if (c != null) n.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
  return n;
}

export function brokerLinks(view, sym, st) {
  const state = linkState(view, sym);
  if (state === "hidden") return null;
  const box = el("div", { class: "open-broker z2" });
  const note = el("p", { class: "open-broker-note" }, [NOTICE]);
  if (state === "disabled") {
    box.appendChild(el("button", { type: "button", class: "open-broker-btn", disabled: "", "aria-disabled": "true" }, [NO_TRADE]));
    box.appendChild(note);
    return box;
  }
  const s = cleanSymbol(sym);
  const row = el("div", { class: "open-broker-row" });
  const main = el("a", { class: "open-broker-btn", target: "_blank", rel: "noopener noreferrer" });
  const toggle = el("button", { type: "button", class: "open-broker-toggle", "aria-haspopup": "true", "aria-expanded": "false" });
  const menu = el("ul", { class: "open-broker-menu", role: "menu", hidden: "" });
  function setOpen(open) {
    if (open) menu.removeAttribute("hidden"); else menu.setAttribute("hidden", "");
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
  }
  function paint() {
    const pref = getPreferred(st), b = pref && findBroker(pref);
    if (b) {
      main.removeAttribute("hidden");
      main.setAttribute("href", brokerUrl(b.id, s));
      main.textContent = "Abrir en " + b.name;
      toggle.textContent = "Cambiar bróker";
    } else {
      main.setAttribute("hidden", "");
      main.removeAttribute("href");
      toggle.textContent = "Abrir en mi bróker ▾";
    }
  }
  BROKERS.forEach(function (b) {
    const a = el("a", { role: "menuitem", href: brokerUrl(b.id, s), target: "_blank", rel: "noopener noreferrer", "data-broker": b.id },
      [b.name + (b.generic ? " (web)" : "")]);
    a.addEventListener("click", function () { setPreferred(b.id, st); setOpen(false); paint(); });
    menu.appendChild(el("li", { role: "none" }, [a]));
  });
  toggle.addEventListener("click", function () { setOpen(menu.hasAttribute("hidden")); });
  box.addEventListener("keydown", function (ev) { if (ev.key === "Escape") { setOpen(false); toggle.focus(); } });
  row.appendChild(main); row.appendChild(toggle);
  box.appendChild(row); box.appendChild(menu); box.appendChild(note);
  paint();
  return box;
}
