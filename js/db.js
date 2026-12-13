// IndexedDB storage. Everything stays on this device.
// stores:
//   docs  : { id, name, path, type, size, addedAt, pageCount, status, error }
//   files : { id, blob }
//   pages : { key: "docId:page", docId, page, text }   (index: docId)

const DB_NAME = 'flightkit';
const DB_VERSION = 1;
let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('docs')) db.createObjectStore('docs', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('pages')) {
        const s = db.createObjectStore('pages', { keyPath: 'key' });
        s.createIndex('docId', 'docId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(db, stores, mode = 'readonly') {
  return db.transaction(stores, mode);
}

function done(t) {
  return new Promise((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('transaction aborted'));
  });
}

function reqP(r) {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export async function putDoc(doc) {
  const db = await openDB();
  const t = tx(db, ['docs'], 'readwrite');
  t.objectStore('docs').put(doc);
  return done(t);
}

export async function putFile(id, blob) {
  const db = await openDB();
  const t = tx(db, ['files'], 'readwrite');
  t.objectStore('files').put({ id, blob });
  return done(t);
}

export async function putPages(pages) {
  const db = await openDB();
  const t = tx(db, ['pages'], 'readwrite');
  const s = t.objectStore('pages');
  for (const p of pages) s.put({ key: `${p.docId}:${p.page}`, ...p });
  return done(t);
}

export async function getDocs() {
  const db = await openDB();
  return reqP(tx(db, ['docs']).objectStore('docs').getAll());
}

export async function getFile(id) {
  const db = await openDB();
  const r = await reqP(tx(db, ['files']).objectStore('files').get(id));
  return r ? r.blob : null;
}

export async function getAllPages() {
  const db = await openDB();
  return reqP(tx(db, ['pages']).objectStore('pages').getAll());
}

export async function getPage(docId, page) {
  const db = await openDB();
  return reqP(tx(db, ['pages']).objectStore('pages').get(`${docId}:${page}`));
}

export async function deleteDoc(id) {
  const db = await openDB();
  const t = tx(db, ['docs', 'files', 'pages'], 'readwrite');
  t.objectStore('docs').delete(id);
  t.objectStore('files').delete(id);
  const idx = t.objectStore('pages').index('docId');
  const cur = idx.openKeyCursor(IDBKeyRange.only(id));
  cur.onsuccess = () => {
    const c = cur.result;
    if (c) { t.objectStore('pages').delete(c.primaryKey); c.continue(); }
  };
  return done(t);
}

export async function wipeAll() {
  const db = await openDB();
  const t = tx(db, ['docs', 'files', 'pages'], 'readwrite');
  t.objectStore('docs').clear();
  t.objectStore('files').clear();
  t.objectStore('pages').clear();
  return done(t);
}
