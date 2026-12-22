import {
  appendReference,
  createCollectionRecord,
  DEFAULT_COLLECTION_NAME,
  isCollectionRecord,
  moveReference,
  removeReference,
  renameReferenceCollection,
  restoreReference,
  updateReferenceAnnotation,
} from './model.js';

const DATABASE_NAME = 'terra-reference-collections';
const STORE_NAME = 'collections';
const ACTIVE_KEY = 'terra-reference-active-v1';
const CHANNEL_NAME = 'terra-reference-collections';

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('引用清单读写失败。'));
  });
}

// A queue orders writes in this tab only. Keep the read, synchronous edit and write under
// one IndexedDB lock so another tab's committed changes are included even without a broadcast.
function writeCollection(db, id, update) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const records = tx.objectStore(STORE_NAME);
    let previous, result, failure;
    tx.oncomplete = () => resolve({ previous, result });
    tx.onabort = () => reject(failure ?? tx.error ?? new Error('引用清单保存失败。'));

    function abort(error) {
      failure = error;
      tx.abort();
    }

    // Check only new names, in the same transaction as the write. Existing duplicate
    // names from older versions must not prevent edits to their contents.
    function saveWithNewName(collection) {
      const scan = records.openCursor();
      scan.onsuccess = () => {
        try {
          const cursor = scan.result;
          if (!cursor) {
            if (previous) records.put(collection);
            else records.add(collection);
            return;
          }
          if (cursor.primaryKey !== id && cursor.value.name === collection.name)
            throw new Error('清单名称已存在，请换个名称。');
          cursor.continue();
        } catch (error) {
          abort(error);
        }
      };
    }

    function apply(current) {
      try {
        previous = current;
        result = update(current);
        if (result.collection === current) return;
        if (!result.collection) records.delete(id);
        else if (result.collection.name !== current?.name) saveWithNewName(result.collection);
        else records.put(result.collection);
      } catch (error) {
        abort(error);
      }
    }

    if (id === null) return apply(null);
    const read = records.get(id);
    read.onsuccess = () => {
      // A deleted collection must never be recreated by a stale tab.
      if (isCollectionRecord(read.result)) apply(read.result);
    };
  });
}

function sameCollection(left, right) {
  // Two updates can share a millisecond. Existing item contents other than notes are immutable.
  return (
    left === right ||
    (left &&
      right &&
      left.updatedAt === right.updatedAt &&
      left.name === right.name &&
      left.items.length === right.items.length &&
      left.items.every(
        (item, i) => item.id === right.items[i].id && item.annotation === right.items[i].annotation,
      ))
  );
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(new Error('当前浏览器不支持本地存储，无法保存引用清单。'));
      return;
    }
    let open;
    try {
      open = indexedDB.open(DATABASE_NAME, 1);
    } catch {
      reject(new Error('浏览器不允许使用本地存储，无法保存引用清单。'));
      return;
    }
    open.onupgradeneeded = () => {
      if (!open.result.objectStoreNames.contains(STORE_NAME))
        open.result.createObjectStore(STORE_NAME, { keyPath: 'id' });
    };
    open.onerror = open.onblocked = () =>
      reject(new Error('无法打开引用清单存储，请关闭其他页面后重试。'));
    open.onsuccess = () => {
      open.result.onversionchange = () => open.result.close();
      resolve(open.result);
    };
  });
}

export function referenceStorageMessage(error) {
  if (error?.name === 'QuotaExceededError')
    return '浏览器存储空间不足。请先复制未保存的批注，腾出空间后重试。';
  if (error?.name === 'SecurityError' || error?.name === 'InvalidStateError')
    return '浏览器不允许使用本地存储，无法保存引用清单。';
  return error?.message || '引用清单保存失败，请重试。';
}

export async function openReferenceStore() {
  const db = await openDatabase();
  const initial = await requestResult(
    db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAll(),
  );
  const collections = new Map(
    initial.filter(isCollectionRecord).map((record) => [record.id, record]),
  );
  const listeners = new Set();
  let activeId = null;
  let writeTail = Promise.resolve();
  let channel;

  try {
    activeId = localStorage.getItem(ACTIVE_KEY);
  } catch {
    // The active list is a convenience preference; collection data still stays durable.
  }

  function ordered() {
    return [...collections.values()].sort(
      (left, right) =>
        left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id),
    );
  }

  function fallbackActive() {
    return (
      [...collections.values()].sort((left, right) =>
        right.updatedAt.localeCompare(left.updatedAt),
      )[0]?.id ?? null
    );
  }

  function resolveActive() {
    if (activeId && collections.has(activeId)) return activeId;
    activeId = fallbackActive();
    return activeId;
  }

  function rememberActive(id) {
    activeId = id;
    try {
      if (id) localStorage.setItem(ACTIVE_KEY, id);
      else localStorage.removeItem(ACTIVE_KEY);
    } catch {
      // Keep the selection for this page even if the preference cannot be persisted.
    }
  }

  function publish(change) {
    for (const listener of listeners) {
      try {
        listener(change);
      } catch (error) {
        console.error('Reference collection listener failed', error);
      }
    }
  }

  function announce(change) {
    publish(change);
    try {
      channel?.postMessage(change);
    } catch {
      // A closing page can lose its BroadcastChannel before IndexedDB has committed.
    }
  }

  function serialize(action) {
    const current = writeTail.then(action, action);
    writeTail = current.catch(() => {});
    return current;
  }

  async function refreshFromStorage() {
    await serialize(async () => {
      const rows = (
        await requestResult(db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAll())
      ).filter(isCollectionRecord);
      if (
        rows.length === collections.size &&
        rows.every((row) => sameCollection(collections.get(row.id), row))
      )
        return;
      collections.clear();
      for (const row of rows) collections.set(row.id, row);
      resolveActive();
      publish({ type: 'external' });
    });
  }

  function refreshOnChange() {
    void refreshFromStorage().catch(() => publish({ type: 'storage-error' }));
  }

  function onPageShow(event) {
    if (event.persisted) refreshOnChange();
  }

  try {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = refreshOnChange;
  } catch {
    // Recheck on focus even when BroadcastChannel is unavailable.
  }
  window.addEventListener('focus', refreshOnChange);
  window.addEventListener('pageshow', onPageShow);

  async function commit(id, update, change) {
    const { previous, result } = await writeCollection(db, id, update);
    if (!result) {
      if (collections.delete(id)) {
        resolveActive();
        publish({ type: 'external' });
      }
      if (change.type === 'deleted') return;
      throw new Error('这份引用清单已不存在，请重新选择清单。');
    }

    const { collection } = result;
    const collectionId = id ?? collection.id;
    const stale = previous && !sameCollection(collections.get(id), previous);
    if (collection) {
      collections.set(collectionId, collection);
      if (!previous) rememberActive(collectionId);
    } else {
      collections.delete(collectionId);
      if (activeId === collectionId) rememberActive(fallbackActive());
    }
    if (collection !== previous) {
      announce({ ...change, collectionId, ...(result.itemId && { itemId: result.itemId }) });
    }
    // No-op edits and local annotation saves may otherwise hide a concurrent update.
    if (stale && (collection === previous || change.type === 'annotation'))
      publish({ type: 'external' });
    return result;
  }

  function mutate(id, update, change) {
    return serialize(() => commit(id, update, change));
  }

  const store = {
    list: ordered,
    get: (id) => collections.get(id) ?? null,
    activeId: resolveActive,
    activeCollection: () => collections.get(resolveActive()) ?? null,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setActive(id) {
      if (id !== null && !collections.has(id)) return false;
      rememberActive(id);
      publish({ type: 'active', collectionId: id });
      return true;
    },
    async createCollection(name) {
      const record = createCollectionRecord(name);
      await mutate(null, () => ({ collection: record }), { type: 'created' });
      return record;
    },
    async renameCollection(id, name) {
      const result = await mutate(id, (current) => renameReferenceCollection(current, name), {
        type: 'changed',
      });
      return result.collection;
    },
    async deleteCollection(id) {
      await mutate(id, () => ({ collection: null }), { type: 'deleted' });
    },
    async addReference(reference, requestedCollectionId = null) {
      const result = await serialize(() =>
        commit(
          requestedCollectionId ?? resolveActive(),
          (current) =>
            appendReference(current ?? createCollectionRecord(DEFAULT_COLLECTION_NAME), reference),
          { type: 'added' },
        ),
      );
      return { collectionId: result.collection.id, itemId: result.itemId, added: result.added };
    },
    async moveItem(collectionId, itemId, direction) {
      const result = await mutate(
        collectionId,
        (current) => moveReference(current, itemId, direction),
        { type: 'moved', itemId },
      );
      return result.moved;
    },
    async removeItem(collectionId, itemId) {
      return mutate(collectionId, (current) => removeReference(current, itemId), {
        type: 'removed',
        itemId,
      });
    },
    async restoreItem(collectionId, item, index) {
      const result = await mutate(
        collectionId,
        (current) => restoreReference(current, item, index),
        { type: 'restored', itemId: item.id },
      );
      return result.restored;
    },
    async setAnnotation(collectionId, itemId, annotation) {
      const result = await mutate(
        collectionId,
        (current) => updateReferenceAnnotation(current, itemId, annotation),
        { type: 'annotation', itemId, source: 'local' },
      );
      return result.changed;
    },
    refresh: refreshFromStorage,
    flush() {
      return writeTail;
    },
    close() {
      window.removeEventListener('focus', refreshOnChange);
      window.removeEventListener('pageshow', onPageShow);
      try {
        channel?.close();
      } catch {
        // Ignore a channel that failed during page shutdown.
      }
      db.close();
    },
  };
  return store;
}
