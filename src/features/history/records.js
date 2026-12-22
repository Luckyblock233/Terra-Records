import { readReadingHistory } from '../reader/reading-session.js';

const clockSkew = 5 * 60 * 1000;
const fields = [
  'chapterId',
  'eventId',
  'sourceHash',
  'snapshotId',
  'index',
  'anchorIndex',
  'anchorOffset',
  'percent',
  'updatedAt',
  'status',
  'statusAt',
  'manual',
  'eventName',
  'title',
];

function hasFields(value, keys) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function isHash(value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

function isTime(value, now) {
  if (typeof value !== 'string' || value.length !== 24) return false;
  const time = Date.parse(value);
  return time >= 0 && time <= now + clockSkew && new Date(time).toISOString() === value;
}

function isName(value) {
  return (
    typeof value === 'string' &&
    value.length <= 256 &&
    value.trim().length > 0 &&
    !/[\x00-\x1f\x7f]/.test(value)
  );
}

export function validRecord(record, chapters, now = Date.now()) {
  if (!hasFields(record, fields)) return false;
  const { chapterId, eventId, sourceHash, anchorOffset, updatedAt, percent } = record;
  const chapter = chapters.get(chapterId);
  const current = chapter && chapter.sha256 === sourceHash;
  // Indices in a retired revision have no relationship to the new text's length.
  const limit = current ? chapter.lineCount : 1_000_000;
  const validIndex = (index) =>
    index === null || (Number.isInteger(index) && index >= 0 && index < limit);
  return (
    typeof chapterId === 'string' &&
    /^[0-9a-f]{24}$/.test(chapterId) &&
    typeof eventId === 'string' &&
    /^[a-zA-Z0-9_-]{1,128}$/.test(eventId) &&
    (!current || eventId === chapter.eventId) &&
    isHash(sourceHash) &&
    isHash(record.snapshotId) &&
    validIndex(record.index) &&
    validIndex(record.anchorIndex) &&
    (anchorOffset === null ||
      (Number.isFinite(anchorOffset) && Math.abs(anchorOffset) <= 100_000)) &&
    Number.isInteger(percent) &&
    percent >= 0 &&
    percent <= 100 &&
    (updatedAt === null || isTime(updatedAt, now)) &&
    isTime(record.statusAt, now) &&
    ['read', 'reading', 'unread'].includes(record.status) &&
    typeof record.manual === 'boolean' &&
    isName(record.eventName) &&
    isName(record.title)
  );
}

function compareRecords(a, b) {
  const left = a.updatedAt ?? '';
  const right = b.updatedAt ?? '';
  if (left !== right) return left > right ? -1 : 1;
  return a.chapterId === b.chapterId ? 0 : a.chapterId < b.chapterId ? -1 : 1;
}

function newRecord(chapter, snapshotId, time) {
  return {
    chapterId: chapter.id,
    eventId: chapter.eventId,
    sourceHash: chapter.sha256,
    snapshotId,
    eventName: chapter.eventName || chapter.eventId,
    title: chapter.title,
    index: null,
    anchorIndex: null,
    anchorOffset: null,
    percent: 0,
    updatedAt: null,
    status: 'unread',
    statusAt: time,
    manual: false,
  };
}

export function availability(record, chapters) {
  const chapter = chapters.get(record.chapterId);
  if (!chapter) return 'missing';
  return chapter.sha256 === record.sourceHash ? 'current' : 'changed';
}

export function savePosition(previous, chapter, snapshotId, position, complete, time) {
  if (previous?.updatedAt > time) return previous;
  const old = previous?.sourceHash === chapter.sha256 ? previous : null;
  const next = newRecord(chapter, snapshotId, time);
  const status = complete || old?.status === 'read' ? 'read' : 'reading';
  const unchanged = old?.status === status;
  return {
    ...next,
    index: position.index,
    anchorIndex: position.anchorIndex ?? null,
    anchorOffset: position.anchorOffset ?? null,
    percent: position.percent,
    updatedAt: time,
    status,
    statusAt: unchanged ? old.statusAt : time,
    manual: unchanged && old.manual,
  };
}

// Marking chapters never moves the resume pointer. Resetting also drops the old scroll target.
export function markRecord(previous, chapter, snapshotId, read, time) {
  const base = newRecord(chapter, snapshotId, time);
  const same = previous?.sourceHash === chapter.sha256;
  return {
    ...(same && read ? previous : base),
    updatedAt: previous?.updatedAt ?? null,
    status: read ? 'read' : 'unread',
    manual: true,
    statusAt: time,
  };
}

export function historyGroups(records, chapters, byEvent) {
  const groups = new Map();
  for (const record of [...records].sort(compareRecords)) {
    const chapter = chapters.get(record.chapterId);
    const eventId = chapter?.eventId ?? record.eventId;
    if (!groups.has(eventId)) {
      const members = byEvent.get(eventId) ?? [];
      groups.set(eventId, {
        ...record,
        eventId,
        eventName: members[0]?.eventName || record.eventName,
        title: chapter?.title ?? record.title,
        code: chapter?.code,
        tag: chapter?.tag,
        cover: chapter?.cover,
        chapters: members,
        total: members.length,
        read: 0,
        availability: availability(record, chapters),
      });
    }
    if (chapter?.sha256 === record.sourceHash && record.status === 'read')
      groups.get(eventId).read++;
  }
  // Completion follows the current catalog, including newly added and revised chapters.
  for (const group of groups.values())
    group.status = group.total > 0 && group.read === group.total ? 'read' : 'reading';
  return [...groups.values()];
}

const epoch = new Date(0).toISOString();

function legacyRecord(saved, snapshotId, chapters, now) {
  const chapter = chapters.get(saved?.chapterId);
  if (!saved || typeof saved.chapterId !== 'string') return;
  const time = saved.updatedAt ?? epoch;
  const item = newRecord(
    chapter ?? {
      id: saved.chapterId,
      eventId: saved.eventId || 'legacy_' + saved.chapterId,
      eventName: saved.eventName || '旧版剧情',
      title: saved.title || saved.chapterId,
    },
    snapshotId,
    time,
  );
  item.updatedAt = time;
  item.status = 'reading';
  item.sourceHash = saved.sourceHash;
  item.index = saved.index;
  item.anchorIndex = Object.hasOwn(saved, 'anchorIndex') ? saved.anchorIndex : saved.index;
  item.anchorOffset = saved.anchorOffset ?? null;
  if (!validRecord(item, chapters, now) || Date.parse(time) > now) return;
  if (chapter?.sha256 === item.sourceHash)
    item.percent = Math.round((100 * (item.anchorIndex ?? item.index ?? 0)) / chapter.lineCount);
  return item;
}

// The old chapter-only key has no hash. It can name a chapter, never a paragraph.
export function migrateLegacy(storage, chapters, excluded, now = Date.now()) {
  const snapshots = new Set();
  for (let i = 0; i < storage.length; i++) {
    const match =
      /^(?:terra-reading-position-([0-9a-f]{64})|terra-source-notes-([0-9a-f]{64})-last)$/.exec(
        storage.key(i),
      );
    if (match) snapshots.add(match[1] ?? match[2]);
  }
  const records = new Map();
  for (const id of snapshots) {
    const { previous, last } = readReadingHistory(id, storage);
    let item = legacyRecord(previous, id, chapters, now);
    if ((!item || excluded.has(item.chapterId)) && chapters.has(last)) {
      item = legacyRecord(
        { chapterId: last, sourceHash: chapters.get(last).sha256, index: null },
        id,
        chapters,
        now,
      );
    }
    if (!item || excluded.has(item.chapterId)) continue;
    const prior = records.get(item.chapterId);
    if (!prior || compareRecords(item, prior) < 0) records.set(item.chapterId, item);
  }
  return [...records.values()];
}
