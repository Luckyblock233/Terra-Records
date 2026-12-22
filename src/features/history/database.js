const databaseName = 'terra-reading-history';

export function openDatabase() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(databaseName, 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore('chapters', { keyPath: 'chapterId' });
      open.result.createObjectStore('meta');
    };
    open.onerror = open.onblocked = () => reject(new Error('无法打开阅读历史。'));
    open.onsuccess = () => {
      const db = open.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

// Read, decide and write under the same IDB lock. Most writes fetch just one chapter.
// The callback is synchronous so the transaction cannot auto-commit between reading a position and saving its new state.
export function transact(db, id, change) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['chapters', 'meta'], change ? 'readwrite' : 'readonly');
    const chapters = tx.objectStore('chapters');
    const meta = tx.objectStore('meta');
    const state = meta.get('state');
    const read = id ? chapters.get(id) : chapters.getAll();
    let result, failure;
    read.onsuccess = () => {
      try {
        const rows = id ? [read.result].filter(Boolean) : read.result;
        result = change?.(rows, state.result ?? {}) ?? { rows, state: state.result };
        if (result.clear) chapters.clear();
        for (const key of result.remove ?? []) chapters.delete(key);
        for (const row of result.put ?? []) chapters.put(row);
        if (change && result.state) meta.put(result.state, 'state');
      } catch (error) {
        failure = error;
        tx.abort();
      }
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure ?? tx.error ?? new Error('无法保存阅读记录。'));
  });
}

export function synchronizeHistory(refresh) {
  let channel;
  try {
    channel = new BroadcastChannel(databaseName);
    channel.onmessage = ({ data }) => refresh(data);
  } catch {
    // Pages restored from the back-forward cache and older browsers recheck on focus.
  }
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) refresh();
  });
  window.addEventListener('focus', () => refresh());
  return (id) => channel?.postMessage(id);
}
