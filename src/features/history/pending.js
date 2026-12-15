// An IndexedDB read-modify-write started during pagehide may never get its read callback.
// Journal only in-flight positions, and only as the page is being hidden. The next page
// removes them after a successful transaction, never before.
const prefix = 'terra-reading-pending-v1-';

export function checkpoint(records) {
  try {
    for (const record of records) {
      const key = prefix + record.chapterId;
      const prior = localStorage.getItem(key);
      if (prior) {
        try {
          if (JSON.parse(prior)?.updatedAt > record.updatedAt) continue;
        } catch {
          /* Replace a damaged pending record. */
        }
      }
      localStorage.setItem(key, JSON.stringify(record));
    }
  } catch {
    /* IndexedDB can still complete without this optimization. */
  }
}

export function pendingRecords() {
  const pending = new Map();
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const raw = localStorage.getItem(key);
      try {
        const record = JSON.parse(raw);
        if (key === prefix + record?.chapterId) pending.set(key, { record, raw });
      } catch {
        /* Ignore damaged entries independently. */
      }
    }
  } catch {
    /* Storage may be disabled. */
  }
  return pending;
}

export function discardPending(pending) {
  try {
    for (const [key, { raw }] of pending)
      if (localStorage.getItem(key) === raw) localStorage.removeItem(key);
  } catch {
    /* Recovery is idempotent. */
  }
}

// Only after an explicit, committed deletion. Retired position keys may still exist
// for readers upgrading from a snapshot-specific version. Never touch preferences.
export function discardDeletedPositions(ids, deletedAt) {
  const removed = ids && new Set(ids);
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      const legacy = /^terra-source-notes-[0-9a-f]{64}-last$/.test(key);
      if (
        !legacy &&
        !/^terra-reading-position-[0-9a-f]{64}$/.test(key) &&
        !/^terra-reading-pending-v1-[0-9a-f]{24}$/.test(key)
      )
        continue;
      const raw = localStorage.getItem(key);
      let chapterId = raw;
      if (!legacy) {
        try {
          const row = JSON.parse(raw);
          if (row?.updatedAt > deletedAt) continue;
          chapterId = row?.chapterId;
        } catch {
          chapterId = null;
        }
      }
      if (!removed || removed.has(chapterId)) localStorage.removeItem(key);
    }
  } catch {
    /* The persistent migration and deletion markers still prevent replay. */
  }
}

// Chrome can snapshot history.state before pagehide. Keep the final anchor scoped to
// this one tab and entry, including temporary lookups. Never use it as a shared position.
const departure = 'terra-reader-departure-v1';
export function rememberDeparture() {
  try {
    const entry = history.state?.readerPosition;
    if (entry?.visitId) sessionStorage.setItem(departure, JSON.stringify(entry));
  } catch {
    /* The browser entry remains usable. */
  }
}

export function browserEntry() {
  const entry = history.state?.readerPosition;
  try {
    const last = JSON.parse(sessionStorage.getItem(departure));
    if (
      last?.visitId &&
      last.visitId === entry?.visitId &&
      last.entryHash === location.hash &&
      last.chapterId === entry.chapterId &&
      last.sourceHash === entry.sourceHash &&
      last.temporary === entry.temporary
    )
      return last;
  } catch {
    /* Never replace an explicit link with an unrelated entry. */
  }
  return entry;
}
