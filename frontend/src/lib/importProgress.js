// Keeps an unfinished website list import in this browser, so a reload or a
// closed tab doesn't lose it. Only what the wizard already works with is kept
// (site names, counts and choices), never the file itself. IndexedDB because a
// long list can be larger than localStorage allows.
const DAYS = 14;

function run(mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('classguard-import', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('progress');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('progress', mode);
      const req = fn(tx.objectStore('progress'));
      tx.oncomplete = () => { db.close(); resolve(req?.result); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
}

// Private windows can refuse storage. The wizard still works then, so these
// answer null instead of failing. Each account has its own saved import.
export const loadProgress = userId => run('readonly', s => s.get(userId))
  .then(p => (p && Date.now() - p.savedAt < DAYS * 86_400_000 ? p : null)).catch(() => null);
export const saveProgress = (userId, progress) => run('readwrite', s => s.put({ ...progress, savedAt: Date.now() }, userId)).then(() => true).catch(() => null);
export const clearProgress = userId => run('readwrite', s => s.delete(userId)).catch(() => null);
