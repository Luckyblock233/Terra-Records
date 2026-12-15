import { checkpoint, pendingRecords, discardPending, discardDeletedPositions } from './pending.js';
import { openDatabase, synchronizeHistory, transact } from './database.js';
import {
  availability,
  historyGroups,
  markRecord,
  migrateLegacy,
  savePosition,
  validRecord,
} from './records.js';

const staleMessage = '剧情数据已更新，请刷新页面后再保存进度。';
const memoryMessage = '浏览器存储不可用，阅读记录仅在本页有效。';
const failureMessage = '未能保存阅读历史，请检查浏览器存储空间。';

function isOlder(snapshot, state) {
  return (
    state?.id !== snapshot.id && Date.parse(state?.publishedAt) > Date.parse(snapshot.publishedAt)
  );
}

export async function openHistory(snapshot, metadata, excluded = new Set()) {
  const chapters = new Map();
  const byEvent = new Map();
  for (const chapter of metadata) {
    if (excluded.has(chapter.id)) continue;
    chapters.set(chapter.id, chapter);
    if (!byEvent.has(chapter.eventId)) byEvent.set(chapter.eventId, []);
    byEvent.get(chapter.eventId).push(chapter);
  }
  const records = new Map();
  const saving = new Map();
  const pending = pendingRecords();
  const listeners = new Set();
  const valid = (row) => validRecord(row, chapters) && !excluded.has(row.chapterId);
  let db,
    broadcast,
    warning = '',
    cachedGroups;

  function groups() {
    return (cachedGroups ??= historyGroups(records.values(), chapters, byEvent));
  }
  function publish() {
    cachedGroups = undefined;
    for (const listener of listeners) listener();
  }
  function apply({ rows, put, remove, clear }, id) {
    if (clear || (rows && !id)) records.clear();
    if (rows && id) records.delete(id);
    for (const row of rows ?? []) if (valid(row)) records.set(row.chapterId, row);
    for (const row of put ?? []) records.set(row.chapterId, row);
    for (const key of remove ?? []) records.delete(key);
    publish();
  }
  async function refresh(id) {
    try {
      const result = await transact(db, id);
      if (isOlder(snapshot, result.state)) warning = staleMessage;
      apply(result, id);
    } catch {
      warning = failureMessage;
      publish();
    }
  }

  function initialize(rows, state) {
    if (isOlder(snapshot, state)) {
      warning = staleMessage;
      return { rows };
    }
    const next = {
      id: snapshot.id,
      publishedAt: snapshot.publishedAt,
      migrated: state.migrated === true,
      deletedAt: state.deletedAt,
    };
    const existing = new Map(rows.filter(valid).map((row) => [row.chapterId, row]));
    const recovered = new Map();
    if (!next.migrated) {
      try {
        const legacy = migrateLegacy(localStorage, chapters, excluded);
        for (const row of legacy)
          if (!existing.has(row.chapterId)) recovered.set(row.chapterId, row);
        next.migrated = true;
      } catch {
        // A browser may block localStorage independently of IndexedDB. Retry next time.
      }
    }
    for (const { record } of pending.values()) {
      if (!valid(record) || !record.updatedAt || record.updatedAt <= state.deletedAt) continue;
      const chapter = chapters.get(record.chapterId);
      const before = existing.get(record.chapterId) ?? recovered.get(record.chapterId);
      if (before && (before.updatedAt >= record.updatedAt || before.statusAt > record.updatedAt))
        continue;
      if (chapter?.sha256 !== record.sourceHash) {
        if (!before) recovered.set(record.chapterId, record);
      } else {
        recovered.set(
          record.chapterId,
          savePosition(
            before,
            chapter,
            record.snapshotId,
            record,
            record.status === 'read',
            record.updatedAt,
          ),
        );
      }
    }
    return { rows, put: [...recovered.values()], state: next, changed: state.id !== snapshot.id };
  }
  try {
    db = await openDatabase();
    const initial = await transact(db, null, initialize);
    broadcast = synchronizeHistory(refresh);
    apply(initial);
    if (initial.state) discardPending(pending);
    if (initial.put?.length || initial.changed) broadcast();
  } catch {
    // Keep original keys intact, including when the migration transaction ran out of space.
    if (db) {
      try {
        const { rows, state } = await transact(db, null);
        apply(initialize(rows, state ?? {}));
      } catch {
        /* No durable store is available. */
      }
    }
    // Without the durable migration flag we cannot tell whether legacy keys were deleted.
    db = null;
    warning = memoryMessage;
  }

  async function commit(id, compute) {
    const update = (rows, state) => {
      if (isOlder(snapshot, state)) throw new Error(staleMessage);
      const result = compute(rows.filter(valid));
      if (result.clear || result.remove)
        result.state = { ...state, migrated: true, deletedAt: new Date().toISOString() };
      if (result.put?.some((row) => !valid(row))) throw new Error('无效的篇章位置。');
      return result;
    };
    let result;
    try {
      result = db
        ? await transact(db, id, update)
        : update(id ? [records.get(id)].filter(Boolean) : [...records.values()], {});
    } catch (error) {
      if (error.message === staleMessage || error instanceof DOMException) {
        warning = error.message === staleMessage ? staleMessage : failureMessage;
        publish();
        throw new Error(warning);
      }
      throw error;
    }
    if (db && (result.clear || result.remove))
      discardDeletedPositions(result.remove, result.state.deletedAt);
    if (db && warning === failureMessage) warning = '';
    apply(result);
    if (db) broadcast(id);
  }
  return {
    groups,
    group: (id) => groups().find((group) => group.eventId === id),
    latest: () => groups().find((group) => group.updatedAt),
    get: (id) => records.get(id),
    status(id) {
      const row = records.get(id);
      if (!row) return 'unread';
      return availability(row, chapters) === 'current' ? row.status : 'changed';
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get warning() {
      return warning;
    },
    checkpoint() {
      if (db && warning !== staleMessage) checkpoint(saving.values());
    },
    async save(position, complete = false) {
      const id = position.chapterId;
      const time = new Date().toISOString();
      const make = (previous) =>
        savePosition(previous, chapters.get(id), snapshot.id, position, complete, time);
      const row = make(saving.get(id) ?? records.get(id));
      saving.set(id, row);
      try {
        await commit(id, ([previous]) => ({ put: [make(previous)] }));
      } finally {
        if (saving.get(id) === row) saving.delete(id);
      }
    },
    markChapter(id, read) {
      const time = new Date().toISOString();
      return commit(id, ([previous]) => ({
        put: [markRecord(previous, chapters.get(id), snapshot.id, read, time)],
      }));
    },
    remove: (eventId) =>
      commit(null, (rows) => ({
        remove: rows
          .filter((r) => (chapters.get(r.chapterId)?.eventId ?? r.eventId) === eventId)
          .map((r) => r.chapterId),
      })),
    clear: () => commit(null, () => ({ clear: true })),
  };
}
