// Keyword search over page text, run on this device.
// A page matches when every term appears in it. Spaces inside Korean text
// extracted from PDFs are unreliable, so each term is also tried with all
// whitespace removed.

export function norm(s) {
  return (s || '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ');
}

function squash(s) {
  return s.replace(/\s+/g, '');
}

export class Index {
  constructor() {
    this.pages = []; // { docId, page, n, s }
  }

  clear() { this.pages = []; }

  add(docId, page, text) {
    const n = norm(text);
    this.pages.push({ docId, page, n, s: squash(n) });
  }

  removeDoc(docId) {
    this.pages = this.pages.filter((p) => p.docId !== docId);
  }

  get size() { return this.pages.length; }

  // returns [{ docId, page, score, snippet: [{ text, hit }] }]
  // keep(docId) -> false drops that document's pages from the results.
  search(query, limit = 200, keep = null) {
    const terms = norm(query).split(' ').filter(Boolean);
    if (!terms.length) return { results: [], total: 0 };
    const sterms = terms.map(squash);
    const results = [];
    let total = 0;
    for (const p of this.pages) {
      if (keep && !keep(p.docId)) continue;
      let score = 0;
      let ok = true;
      for (let i = 0; i < terms.length; i++) {
        const c = count(p.n, terms[i]);
        if (c > 0) { score += c; continue; }
        const c2 = count(p.s, sterms[i]);
        if (c2 > 0) { score += c2; continue; }
        ok = false;
        break;
      }
      if (!ok) continue;
      total++;
      results.push({ docId: p.docId, page: p.page, score, p });
    }
    results.sort((a, b) => b.score - a.score || a.page - b.page);
    const top = results.slice(0, limit).map((r) => ({
      docId: r.docId, page: r.page, score: r.score, snippet: snippet(r.p.n, terms),
    }));
    return { results: top, total };
  }
}

function count(hay, needle) {
  if (!needle) return 0;
  let c = 0;
  let i = hay.indexOf(needle);
  while (i !== -1 && c < 1000) { c++; i = hay.indexOf(needle, i + needle.length); }
  return c;
}

// Build a short snippet around the first hit, split into plain and hit parts.
function snippet(text, terms, width = 140) {
  let first = -1;
  for (const t of terms) {
    const i = text.indexOf(t);
    if (i !== -1 && (first === -1 || i < first)) first = i;
  }
  const start = first === -1 ? 0 : Math.max(0, first - Math.floor(width / 3));
  const end = Math.min(text.length, start + width);
  const piece = text.slice(start, end);
  const parts = [];
  if (start > 0) parts.push({ text: '…', hit: false });
  // mark every term occurrence inside the piece
  const marks = [];
  for (const t of terms) {
    let i = piece.indexOf(t);
    while (i !== -1) { marks.push([i, i + t.length]); i = piece.indexOf(t, i + t.length); }
  }
  marks.sort((a, b) => a[0] - b[0]);
  let pos = 0;
  for (const [a, b] of marks) {
    if (a < pos) continue;
    if (a > pos) parts.push({ text: piece.slice(pos, a), hit: false });
    parts.push({ text: piece.slice(a, b), hit: true });
    pos = b;
  }
  if (pos < piece.length) parts.push({ text: piece.slice(pos), hit: false });
  if (end < text.length) parts.push({ text: '…', hit: false });
  return parts;
}
