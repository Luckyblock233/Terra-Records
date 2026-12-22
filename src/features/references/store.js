import {
  appendReference,
  createCollectionRecord,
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
    return '浏览器存储空间不足，未能保存引用清单。请导出后清理浏览器数据。';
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

  function putRecord(record) {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      transaction.oncomplete = () => resolve();
      transaction.onabort = transaction.onerror = () =>
        reject(transaction.error ?? new Error('引用清单保存失败。'));
      transaction.objectStore(STORE_NAME).put(record);
    });
  }

  function deleteRecord(id) {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      transaction.oncomplete = () => resolve();
      transaction.onabort = transaction.onerror = () =>
        reject(transaction.error ?? new Error('引用清单保存失败。'));
      transaction.objectStore(STORE_NAME).delete(id);
    });
  }

  async function refreshFromStorage() {
    await serialize(async () => {
      const rows = await requestResult(
        db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAll(),
      );
      collections.clear();
      for (const row of rows) if (isCollectionRecord(row)) collections.set(row.id, row);
      resolveActive();
      publish({ type: 'external' });
    });
  }

  try {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = () => {
      void refreshFromStorage().catch(() => {
        publish({ type: 'storage-error' });
      });
    };
  } catch {
    // Older browsers and restored pages can still refresh manually on focus.
  }

  function mutate(collectionId, update, { broadcast = true } = {}) {
    return serialize(async () => {
      const current = collections.get(collectionId);
      if (!current) throw new Error('这份引用清单已不存在，请重新选择清单。');
      const result = update(current);
      if (result.collection !== current) {
        await putRecord(result.collection);
        collections.set(collectionId, result.collection);
      }
      if (broadcast) announce({ type: 'changed', collectionId });
      return result;
    });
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
      await serialize(async () => {
        await putRecord(record);
        collections.set(record.id, record);
        rememberActive(record.id);
        announce({ type: 'created', collectionId: record.id });
      });
      return record;
    },
    async renameCollection(id, name) {
      const result = await mutate(id, (current) =>
        renameReferenceCollection(current, name, new Date().toISOString()),
      );
      return result.collection;
    },
    async deleteCollection(id) {
      await serialize(async () => {
        if (!collections.has(id)) return;
        await deleteRecord(id);
        collections.delete(id);
        if (activeId === id) rememberActive(fallbackActive());
        announce({ type: 'deleted', collectionId: id });
      });
    },
    async addReference(reference, requestedCollectionId = null) {
      return serialize(async () => {
        let id = requestedCollectionId ?? resolveActive();
        let collection = id ? collections.get(id) : null;
        if (requestedCollectionId && !collection)
          throw new Error('所选引用清单已不存在，请重新选择清单。');
        if (!collection) {
          collection = createCollectionRecord('我的引用清单');
          await putRecord(collection);
          collections.set(collection.id, collection);
          rememberActive(collection.id);
          id = collection.id;
        }
        const now = new Date().toISOString();
        const result = appendReference(collection, reference, { now });
        if (result.added) {
          await putRecord(result.collection);
          collections.set(id, result.collection);
          announce({ type: 'added', collectionId: id, itemId: result.itemId });
        }
        return { collectionId: id, itemId: result.itemId, added: result.added };
      });
    },
    async moveItem(collectionId, itemId, direction) {
      const result = await mutate(
        collectionId,
        (current) => moveReference(current, itemId, direction, new Date().toISOString()),
        { broadcast: false },
      );
      if (result.moved) announce({ type: 'moved', collectionId, itemId });
      return result.moved;
    },
    async removeItem(collectionId, itemId) {
      const result = await mutate(
        collectionId,
        (current) => removeReference(current, itemId, new Date().toISOString()),
        { broadcast: false },
      );
      if (result.removed) announce({ type: 'removed', collectionId, itemId });
      return result;
    },
    async restoreItem(collectionId, item, index) {
      const result = await mutate(
        collectionId,
        (current) => restoreReference(current, item, index, new Date().toISOString()),
        { broadcast: false },
      );
      if (result.restored) announce({ type: 'restored', collectionId, itemId: item.id });
      return result.restored;
    },
    async setAnnotation(collectionId, itemId, annotation) {
      let changed = false;
      await serialize(async () => {
        const current = collections.get(collectionId);
        if (!current) throw new Error('这份引用清单已不存在，请重新选择清单。');
        const result = updateReferenceAnnotation(
          current,
          itemId,
          annotation,
          new Date().toISOString(),
        );
        changed = result.changed;
        if (!changed) return;
        await putRecord(result.collection);
        collections.set(collectionId, result.collection);
        announce({ type: 'annotation', collectionId, itemId, source: 'local' });
      });
      return changed;
    },
    refresh: refreshFromStorage,
    flush() {
      return writeTail;
    },
    close() {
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
