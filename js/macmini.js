// Receive files and their OCR text from Flynn's Mac mini (flight-search) over Tailscale.
// Only the Mac mini address that the user typed in Settings is contacted. Nothing is uploaded:
// the app only asks for the list, the text and the files, with plain GET requests.

const BASE_KEY = 'fk-mac-base';
const CATS_KEY = 'fk-mac-cats';
const LAST_KEY = 'fk-mac-last';

export function loadBase() { return localStorage.getItem(BASE_KEY) || ''; }
export function saveBase(v) { if (v) localStorage.setItem(BASE_KEY, v); else localStorage.removeItem(BASE_KEY); }
export function loadCats() {
  try { const v = JSON.parse(localStorage.getItem(CATS_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch (_) { return []; }
}
export function saveCats(list) { localStorage.setItem(CATS_KEY, JSON.stringify(list)); }
export function loadLast() { const v = Number(localStorage.getItem(LAST_KEY)); return Number.isFinite(v) && v > 0 ? v : null; }
export function saveLast(ts) { localStorage.setItem(LAST_KEY, String(ts)); }

// Accepts "macmini.tail1234.ts.net" or a full https address. Returns '' when it can't be used.
export function normalizeBase(input) {
  let s = (input || '').trim();
  if (!s) return '';
  if (!/^[a-z]+:\/\//i.test(s)) s = `https://${s}`;
  let u;
  try { u = new URL(s); } catch (_) { return ''; }
  if (u.protocol !== 'https:' || u.username || u.password) return '';
  return u.origin;
}

export const KINDS = ['pdf', 'image', 'text', 'html'];

export function rev(d) { return `${d.size}-${d.mtime}`; }

// Compare the Mac mini list with what this device already received.
// Only documents in the chosen categories are received. Documents that the Mac mini
// no longer lists in those categories are offered for removal, never removed silently.
export function planSync(manifest, localDocs, cats) {
  const want = new Set(cats);
  const remote = new Map();
  for (const d of (manifest && manifest.docs) || []) {
    if (!d || typeof d.path !== 'string' || !KINDS.includes(d.kind)) continue;
    const path = d.path.normalize('NFC');
    if (!want.has(d.category)) continue;
    remote.set(path, { ...d, path });
  }
  const local = new Map();
  for (const d of localDocs) if (d.source === 'mac' && d.macPath) local.set(d.macPath, d);
  const add = []; const update = []; const remove = []; let same = 0;
  for (const [path, d] of remote) {
    const l = local.get(path);
    if (!l) add.push(d);
    else if (l.macRev !== rev(d)) update.push({ remote: d, local: l });
    else same++;
  }
  for (const [path, l] of local) if (!remote.has(path) && want.has(l.macCategory)) remove.push(l);
  return { add, update, remove, same };
}

// Category name -> { count, bytes } from the manifest.
export function categoryStats(manifest) {
  const out = new Map();
  for (const d of (manifest && manifest.docs) || []) {
    if (!d || !KINDS.includes(d.kind)) continue;
    const c = out.get(d.category) || { count: 0, bytes: 0 };
    c.count++; c.bytes += Number(d.size) || 0;
    out.set(d.category, c);
  }
  return out;
}

export class MacError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}

async function get(base, path, as, fetchImpl) {
  let res;
  try {
    res = await fetchImpl(`${base}${path}`, { method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store' });
  } catch (e) {
    throw new MacError('network', '맥미니에 연결하지 못했어요. 이 기기와 맥미니에서 Tailscale이 켜져 있는지, 주소가 맞는지 봐 주세요.');
  }
  if (res.status === 403) throw new MacError('denied', '맥미니가 접근을 막았어요. 이 기기가 Flynn의 Tailscale 계정으로 로그인돼 있는지 봐 주세요.');
  if (res.status === 404) throw new MacError('missing', '맥미니에서 찾지 못했어요.');
  if (!res.ok) throw new MacError('server', `맥미니가 오류를 돌려줬어요 (${res.status}).`);
  return as === 'json' ? res.json() : res.blob();
}

export function fetchManifest(base, fetchImpl = fetch) {
  return get(base, '/api/kit/manifest', 'json', fetchImpl).then((m) => {
    if (!m || m.api !== 1 || !Array.isArray(m.docs)) throw new MacError('format', '맥미니가 보낸 목록 형식을 읽지 못했어요. 맥미니 쪽 프로그램을 업데이트해 주세요.');
    return m;
  });
}

export async function fetchText(base, path, fetchImpl = fetch) {
  const r = await get(base, `/api/kit/text?p=${encodeURIComponent(path)}`, 'json', fetchImpl);
  const pages = Array.isArray(r && r.pages) ? r.pages : [];
  return pages
    .filter((p) => p && Number.isInteger(p.page) && typeof p.text === 'string')
    .map((p) => ({ page: p.page, text: p.text }));
}

export function fetchFile(base, path, fetchImpl = fetch) {
  return get(base, `/file?p=${encodeURIComponent(path)}`, 'blob', fetchImpl);
}
