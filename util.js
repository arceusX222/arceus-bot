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
