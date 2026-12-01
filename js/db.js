// Banco local no iPhone (IndexedDB). É a fonte primária: o app funciona sem internet.
export const TABLES = ['accounts', 'categories', 'cards', 'transactions', 'goals', 'goal_entries'];
const DB_NAME = 'financas';
const DB_VERSION = 2; // v2: objetivos (goals, goal_entries)

let dbPromise;
export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const t of TABLES) if (!db.objectStoreNames.contains(t)) db.createObjectStore(t, { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

const done = (tx) => new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });

export async function getAll(store) {
  const db = await openDB();
  return new Promise((res, rej) => {
    const r = db.transaction(store).objectStore(store).getAll();
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}

export async function putMany(store, rows) {
  if (!rows.length) return;
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  const os = tx.objectStore(store);
  for (const r of rows) os.put(r);
  await done(tx);
}

export async function getMeta(key) {
  const db = await openDB();
  return new Promise((res, rej) => {
    const r = db.transaction('meta').objectStore('meta').get(key);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}

export async function setMeta(key, value) {
  const db = await openDB();
  const tx = db.transaction('meta', 'readwrite');
  tx.objectStore('meta').put(value, key);
  await done(tx);
}

export async function clearAll() {
  const db = await openDB();
  const tx = db.transaction([...TABLES, 'meta'], 'readwrite');
  for (const t of [...TABLES, 'meta']) tx.objectStore(t).clear();
  await done(tx);
}
