import * as db from './db.js';
import { Index } from './search.js';
import { kindOf, extractPdf, extractText, extractHtml, pdfjsLib, PDF_OPTS } from './extract.js';
import { classify, parseRules, loadRulesText, saveRulesText, DEFAULT_RULES, OTHER } from './classify.js';

export const APP_VERSION = '0.2.0';

const $ = (id) => document.getElementById(id);
const index = new Index();
let docs = new Map(); // id -> doc
let lastTerms = [];
let rulesText = loadRulesText();
let rules = parseRules(rulesText);
let activeCat = null; // null = 전체

// ---------- small helpers ----------
function el(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const c of children) if (c != null) e.append(c);
  return e;
}

function fmtBytes(n) {
  if (n == null || isNaN(n)) return '미확인';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
}

function fmtDate(ts) {
  const d = new Date(ts);
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

let toastTimer = null;
function toast(msg, action) {
  const t = $('toast');
  t.replaceChildren(el('span', { text: msg }));
  if (action) t.append(el('button', { text: action.label, onclick: () => { t.classList.add('hidden'); action.run(); } }));
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  if (!action) toastTimer = setTimeout(() => t.classList.add('hidden'), 3500);
}

// ---------- tabs & network ----------
function showTab(name) {
  document.querySelectorAll('.tab').forEach((s) => s.classList.toggle('active', s.id === `tab-${name}`));
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  if (name === 'settings') refreshStorage();
}
document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));

function refreshNet() {
  const on = navigator.onLine;
  $('net').textContent = on ? '온라인' : '오프라인';
  $('net').classList.toggle('offline', !on);
}
window.addEventListener('online', refreshNet);
window.addEventListener('offline', refreshNet);

// ---------- documents ----------
async function loadAll() {
  const list = await db.getDocs();
  docs = new Map(list.map((d) => [d.id, d]));
  await applyRules();
  index.clear();
  const pages = await db.getAllPages();
  for (const p of pages) index.add(p.docId, p.page, p.text);
  renderDocs();
  $('search-info').textContent = docs.size
    ? `자료 ${docs.size}개, ${index.size}쪽에서 검색해요.`
    : '아직 불러온 자료가 없어요. 자료 탭에서 파일을 불러오세요.';
}

// Category order: rule order, then any hand-picked ones, then 기타.
function categories() {
  const out = [];
  for (const r of rules) if (!out.includes(r.category)) out.push(r.category);
  for (const d of docs.values()) if (d.category && !out.includes(d.category) && d.category !== OTHER) out.push(d.category);
  out.push(OTHER);
  return out;
}

// Re-sort every document that was not sorted by hand. Saves only changes.
async function applyRules() {
  for (const d of docs.values()) {
    if (d.catManual) continue;
    const cat = classify(d.path || d.name, rules);
    if (d.category !== cat) {
      d.category = cat;
      await db.putDoc(d);
    }
  }
}

function renderChips() {
  const box = $('cat-filter');
  box.replaceChildren();
  if (!docs.size) return;
  const counts = new Map();
  for (const d of docs.values()) counts.set(d.category || OTHER, (counts.get(d.category || OTHER) || 0) + 1);
  if (activeCat && !counts.has(activeCat)) activeCat = null;
  const chip = (label, cat) => el('button', {
    class: activeCat === cat ? 'on' : '', text: label,
    onclick: () => { activeCat = cat; renderChips(); if ($('q').value.trim()) runSearch($('q').value); },
  });
  box.append(chip(`전체 ${docs.size}`, null));
  for (const c of categories()) if (counts.has(c)) box.append(chip(`${c} ${counts.get(c)}`, c));
}

function renderDocs() {
  renderChips();
  const ul = $('doc-list');
  ul.replaceChildren();
  const list = [...docs.values()].sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  if (!list.length) {
    ul.append(el('li', {}, el('span', { class: 'muted', text: '불러온 자료가 없어요.' })));
    return;
  }
  const cats = categories();
  const groups = new Map(cats.map((c) => [c, []]));
  for (const d of list) (groups.get(d.category) || groups.get(OTHER)).push(d);
  for (const [cat, items] of groups) {
    if (!items.length) continue;
    ul.append(el('li', { class: 'cat-head-row' }, el('div', { class: 'cat-head', text: `${cat} (${items.length})` })));
    for (const d of items) ul.append(docRow(d, cats));
  }
}

function docRow(d, cats) {
  const meta = `${d.type.toUpperCase()} · ${d.pageCount || 0}쪽 · ${fmtBytes(d.size)} · ${fmtDate(d.addedAt)}`;
  const main = el('div', { class: 'd-main', onclick: () => openViewer(d.id, 1) },
    el('div', { class: 'd-name', text: d.name }),
    d.path && d.path !== d.name ? el('div', { class: 'd-path', text: d.path }) : null,
    el('div', { class: 'd-meta', text: meta }),
    d.status === 'error' ? el('div', { class: 'd-err', text: `글자를 읽지 못했어요: ${d.error || '미확인'}` }) : null,
  );
  const del = el('button', {
    class: 'btn danger', text: '삭제',
    onclick: async () => {
      if (!confirm(`'${d.name}'을(를) 이 기기에서 지울까요?`)) return;
      await db.deleteDoc(d.id);
      index.removeDoc(d.id);
      docs.delete(d.id);
      renderDocs();
      toast('지웠어요.');
    },
  });
  const sel = el('select', { 'aria-label': '분류 바꾸기' });
  for (const c of cats) sel.append(el('option', { value: c, text: c }));
  sel.append(el('option', { value: '__auto', text: '자동으로 되돌리기' }));
  sel.value = d.category || OTHER;
  sel.addEventListener('change', async () => {
    if (sel.value === '__auto') {
      d.catManual = false;
      d.category = classify(d.path || d.name, rules);
    } else {
      d.catManual = true;
      d.category = sel.value;
    }
    await db.putDoc(d);
    renderDocs();
  });
  return el('li', {}, main, el('div', { class: 'd-side' }, sel, del));
}

async function importFiles(fileList) {
  const files = [...fileList];
  if (!files.length) return;
  if (navigator.storage && navigator.storage.persist) {
    try { await navigator.storage.persist(); } catch (_) { /* ignore */ }
  }
  const prog = $('import-progress');
  const bar = $('import-bar');
  const txt = $('import-text');
  prog.classList.remove('hidden');
  let added = 0; let skipped = 0; let failed = 0; let unsupported = 0;
  for (let fi = 0; fi < files.length; fi++) {
    const f = files[fi];
    const kind = kindOf(f);
    const label = `${fi + 1}/${files.length} ${f.name}`;
    txt.textContent = label;
    bar.style.width = `${(fi / files.length) * 100}%`;
    if (f.name.startsWith('.')) continue; // hidden system files (.DS_Store 등)
    if (!kind) { unsupported++; continue; }
    const dup = [...docs.values()].find((d) => d.name === f.name && d.size === f.size);
    if (dup) { skipped++; continue; }
    const id = (crypto.randomUUID && crypto.randomUUID()) || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const doc = {
      id, name: f.name, path: f.webkitRelativePath || f.name, type: kind,
      size: f.size, addedAt: Date.now(), pageCount: 0, status: 'ok',
    };
    doc.category = classify(doc.path, rules);
    doc.catManual = false;
    let pages = [];
    try {
      if (kind === 'pdf') {
        pages = await extractPdf(f, (i, n) => {
          txt.textContent = `${label} (${i}/${n}쪽)`;
          bar.style.width = `${((fi + i / n) / files.length) * 100}%`;
        });
      } else if (kind === 'html') {
        pages = await extractHtml(f);
      } else {
        pages = await extractText(f);
      }
    } catch (e) {
      doc.status = 'error';
      doc.error = (e && e.message) || String(e);
      failed++;
    }
    doc.pageCount = pages.length;
    try {
      await db.putFile(id, f);
      await db.putPages(pages.map((p) => ({ docId: id, page: p.page, text: p.text })));
      await db.putDoc(doc);
    } catch (e) {
      await db.deleteDoc(id).catch(() => {});
      prog.classList.add('hidden');
      alert(`저장하지 못했어요. 저장 공간이 부족할 수 있어요.\n${(e && e.message) || e}`);
      await loadAll();
      return;
    }
    docs.set(id, doc);
    for (const p of pages) index.add(id, p.page, p.text);
    added++;
  }
  bar.style.width = '100%';
  prog.classList.add('hidden');
  renderDocs();
  $('search-info').textContent = `자료 ${docs.size}개, ${index.size}쪽에서 검색해요.`;
  const parts = [`${added}개 불러왔어요`];
  if (skipped) parts.push(`${skipped}개는 이미 있어서 건너뛰었어요`);
  if (unsupported) parts.push(`${unsupported}개는 지원하지 않는 형식이라 건너뛰었어요`);
  if (failed) parts.push(`${failed}개는 글자를 읽지 못했어요`);
  toast(parts.join(', ') + '.');
}

$('file-input').addEventListener('change', async (e) => {
  await importFiles(e.target.files);
  e.target.value = '';
});
$('folder-input').addEventListener('change', async (e) => {
  await importFiles(e.target.files);
  e.target.value = '';
});
if (!('webkitdirectory' in document.createElement('input'))) $('folder-label').classList.add('hidden');

// ---------- search ----------
$('search-form').addEventListener('submit', (e) => {
  e.preventDefault();
  runSearch($('q').value);
  $('q').blur();
});

function runSearch(q) {
  const ol = $('results');
  ol.replaceChildren();
  const query = q.trim();
  if (!query) { $('search-info').textContent = ''; return; }
  const t0 = performance.now();
  const keep = activeCat ? (id) => (docs.get(id)?.category || OTHER) === activeCat : null;
  const { results, total } = index.search(query, 200, keep);
  lastTerms = query.normalize('NFC').toLowerCase().split(/\s+/).filter(Boolean);
  const ms = Math.round(performance.now() - t0);
  $('search-info').textContent = total
    ? `${total}쪽에서 찾았어요${total > results.length ? ` (위에서 ${results.length}개만 보여요)` : ''}. ${ms}ms`
    : '찾은 결과가 없어요.';
  for (const r of results) {
    const d = docs.get(r.docId);
    if (!d) continue;
    const snip = el('div', { class: 'r-snip' });
    for (const part of r.snippet) snip.append(part.hit ? el('mark', { text: part.text }) : document.createTextNode(part.text));
    ol.append(el('li', { onclick: () => openViewer(r.docId, r.page) },
      el('div', { class: 'r-head' },
        el('span', { class: 'r-doc' }, d.name, el('span', { class: 'r-cat', text: d.category || OTHER })),
        el('span', { class: 'r-page', text: `${r.page}쪽` })),
      snip));
  }
}

// ---------- viewer ----------
const viewer = { docId: null, page: 1, total: 1, pdf: null, url: null };

async function openViewer(docId, page) {
  const d = docs.get(docId);
  if (!d) return;
  await closeViewer(false);
  viewer.docId = docId;
  viewer.total = Math.max(1, d.pageCount || 1);
  $('v-title').textContent = d.name;
  $('viewer').classList.remove('hidden');
  if (d.type === 'pdf' && d.status !== 'error') {
    try {
      const blob = await db.getFile(docId);
      const data = new Uint8Array(await blob.arrayBuffer());
      viewer.pdf = await pdfjsLib.getDocument({ data, ...PDF_OPTS }).promise;
      viewer.total = viewer.pdf.numPages;
    } catch (e) {
      viewer.pdf = null;
    }
  }
  await showPage(page);
}

async function showPage(n) {
  viewer.page = Math.min(Math.max(1, n), viewer.total);
  $('v-page').textContent = `${viewer.page} / ${viewer.total}`;
  $('v-prev').disabled = viewer.page <= 1;
  $('v-next').disabled = viewer.page >= viewer.total;
  const body = $('v-body');
  body.replaceChildren();
  body.scrollTop = 0;
  const rec = await db.getPage(viewer.docId, viewer.page);
  const pageText = rec ? rec.text.normalize('NFC').toLowerCase() : '';
  const found = lastTerms.filter((t) => pageText.includes(t) || pageText.replace(/\s+/g, '').includes(t));
  const hint = $('v-hint');
  if (found.length) {
    hint.textContent = `이 쪽에 있는 검색어: ${found.join(', ')}`;
    hint.classList.remove('hidden');
  } else {
    hint.classList.add('hidden');
  }
  if (viewer.pdf) {
    const page = await viewer.pdf.getPage(viewer.page);
    const base = page.getViewport({ scale: 1 });
    const width = Math.max(320, body.clientWidth - 24);
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const vp = page.getViewport({ scale: (width / base.width) * dpr });
    const canvas = el('canvas');
    canvas.width = Math.floor(vp.width);
    canvas.height = Math.floor(vp.height);
    canvas.style.width = `${Math.floor(vp.width / dpr)}px`;
    body.append(canvas);
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
    page.cleanup();
  } else {
    body.append(el('pre', { text: rec ? rec.text : '(내용 없음)' }));
  }
}

async function closeViewer(hide = true) {
  if (viewer.pdf) { try { await viewer.pdf.destroy(); } catch (_) { /* ignore */ } }
  viewer.pdf = null;
  viewer.docId = null;
  $('v-body').replaceChildren();
  if (hide) $('viewer').classList.add('hidden');
}

$('v-close').addEventListener('click', () => closeViewer());
$('v-prev').addEventListener('click', () => showPage(viewer.page - 1));
$('v-next').addEventListener('click', () => showPage(viewer.page + 1));
document.addEventListener('keydown', (e) => {
  if ($('viewer').classList.contains('hidden')) return;
  if (e.key === 'Escape') closeViewer();
  if (e.key === 'ArrowLeft') showPage(viewer.page - 1);
  if (e.key === 'ArrowRight') showPage(viewer.page + 1);
});

// ---------- settings ----------
$('rules').value = rulesText;
$('btn-rules-save').addEventListener('click', async () => {
  const text = $('rules').value;
  const parsed = parseRules(text);
  if (!parsed.length) { toast('규칙을 하나도 읽지 못했어요. "분류: 단어, 단어" 형식인지 봐 주세요.'); return; }
  rulesText = text; rules = parsed;
  saveRulesText(text);
  await applyRules();
  renderDocs();
  toast(`규칙 ${parsed.length}줄로 다시 분류했어요.`);
});
$('btn-rules-reset').addEventListener('click', () => { $('rules').value = DEFAULT_RULES; toast('기본 규칙을 넣었어요. 저장을 눌러야 적용돼요.'); });

async function refreshStorage() {
  const dl = $('storage-info');
  dl.replaceChildren();
  const add = (k, v) => { dl.append(el('dt', { text: k }), el('dd', { text: v })); };
  let used = null; let quota = null; let persisted = null;
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const est = await navigator.storage.estimate();
      used = est.usage; quota = est.quota;
    }
    if (navigator.storage && navigator.storage.persisted) persisted = await navigator.storage.persisted();
  } catch (_) { /* ignore */ }
  add('불러온 자료', `${docs.size}개 · ${index.size}쪽`);
  add('사용 중', fmtBytes(used));
  add('쓸 수 있는 한도', fmtBytes(quota));
  add('지워지지 않게 유지', persisted === null ? '미확인' : persisted ? '예' : '아니요');
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  add('홈 화면 앱으로 실행', standalone ? '예' : '아니요 (사파리에서 홈 화면에 추가하세요)');
}

$('btn-persist').addEventListener('click', async () => {
  if (!(navigator.storage && navigator.storage.persist)) { toast('이 브라우저는 지원하지 않아요.'); return; }
  const ok = await navigator.storage.persist();
  toast(ok ? '유지하도록 설정됐어요.' : '브라우저가 요청을 받아주지 않았어요.');
  refreshStorage();
});

$('btn-wipe').addEventListener('click', async () => {
  if (!confirm('이 기기에 불러온 자료를 모두 지울까요? 되돌릴 수 없어요.')) return;
  await db.wipeAll();
  await loadAll();
  refreshStorage();
  toast('모두 지웠어요.');
});

// ---------- service worker (offline) ----------
$('app-version').textContent = APP_VERSION;

async function setupSW() {
  if (!('serviceWorker' in navigator)) { $('sw-state').textContent = '이 브라우저는 지원하지 않아요'; return; }
  try {
    const reg = await navigator.serviceWorker.register('./sw.js');
    const ready = () => { $('sw-state').textContent = navigator.serviceWorker.controller ? '준비됨' : '다음 실행부터 준비됨'; };
    ready();
    navigator.serviceWorker.addEventListener('controllerchange', ready);
    const offerUpdate = (w) => toast('새 버전이 있어요.', {
      label: '적용',
      run: () => { sessionStorage.setItem('fk-update', '1'); w.postMessage('skipWaiting'); },
    });
    if (reg.waiting && navigator.serviceWorker.controller) offerUpdate(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      if (!w) return;
      w.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) offerUpdate(w);
      });
    });
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloading || !sessionStorage.getItem('fk-update')) return;
      reloading = true;
      sessionStorage.removeItem('fk-update');
      location.reload();
    });
    $('btn-update').addEventListener('click', async () => {
      if (!navigator.onLine) { toast('인터넷이 연결됐을 때 확인할 수 있어요.'); return; }
      sessionStorage.setItem('fk-update', '1');
      await reg.update();
      if (!reg.installing && !reg.waiting) toast('최신 버전이에요.');
    });
  } catch (e) {
    $('sw-state').textContent = `설정하지 못했어요: ${(e && e.message) || e}`;
  }
}

refreshNet();
setupSW();
loadAll().catch((e) => { $('search-info').textContent = `자료를 읽지 못했어요: ${(e && e.message) || e}`; });
