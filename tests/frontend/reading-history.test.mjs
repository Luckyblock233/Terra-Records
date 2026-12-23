import test from 'node:test';
import assert from 'node:assert/strict';
import { openHistory } from '../../src/features/history/history-store.js';
import {
  migrateLegacy,
  validRecord,
  markRecord,
  savePosition,
  historyGroups,
} from '../../src/features/history/records.js';
import { reachedEnd, resolveVisit } from '../../src/features/history/reading-context.js';
import { resolveReadingPosition } from '../../src/features/reader/reading-session.js';

const snapshot = { id: '1'.repeat(64), publishedAt: '2026-02-01T00:00:00Z' };
const older = '2'.repeat(64);
const at = (n) => new Date(1_770_000_000_000 + n * 1000).toISOString();
const chapter = (key, eventId = 'one') => ({
  id: key.repeat(24),
  sha256: key.repeat(64),
  lineCount: 100,
  eventId,
  title: '篇' + key,
  eventName: eventId,
});
const a = chapter('a'),
  b = chapter('b'),
  c = chapter('c', 'two');
const index = (list) => new Map(list.map((ch) => [ch.id, ch]));
const chapters = index([a, b, c]);
const position = (ch, n = 12) => ({
  chapterId: ch.id,
  index: n,
  anchorIndex: 50,
  anchorOffset: -7.5,
  percent: 48,
});
const save = (ch, n = 1, read = false) =>
  savePosition(null, ch, older, position(ch, n), read, at(n));

test('first visit, independent event and chapter positions, and unrelated manual marks', async () => {
  // The same store API works while IndexedDB and localStorage are unavailable.
  const store = await openHistory(snapshot, [a, b, c]);
  assert.deepEqual(store.groups(), []);
  assert.equal(store.latest(), undefined);
  assert.equal(store.status(a.id), 'unread');
  assert.equal(resolveReadingPosition([a, b, c], '').chapterId, a.id);
  await store.save(position(b), true);
  assert.equal(store.status(a.id), 'unread');
  assert.equal(store.group('one').read, 1);
  await store.save(position(c, 2));
  assert.equal(store.group('one').chapterId, b.id);
  assert.equal(store.group('two').index, 2);
  await store.markChapter(a.id, true);
  assert.equal(store.group('one').chapterId, b.id);
  assert.equal(store.group('one').read, 2);
  await store.save(position(b, 5));
  assert.equal(store.status(b.id), 'read');
  await store.markChapter(b.id, false);
  assert.equal(store.status(b.id), 'unread');
  assert.equal(store.get(b.id).anchorIndex, null);
  await store.save(position(c), true);
  assert.equal(store.group('two').status, 'read');
  assert.equal(store.status(c.id), 'read');
  await store.remove('one');
  assert.equal(store.latest().chapterId, c.id);
  await store.clear();
  assert.equal(store.groups().length, 0);
});

test('visits reorder groups, marking does not, new and updated chapters do not count as read', () => {
  const rows = [save(b, 1, true), save(c, 2), save(a, 3, true)];
  const list = (catalog = chapters, one = [a, b]) =>
    historyGroups(
      rows,
      catalog,
      new Map([
        ['one', one],
        ['two', [c]],
      ]),
    );
  assert.deepEqual(
    list().map((g) => [g.eventId, g.read, g.total]),
    [
      ['one', 2, 2],
      ['two', 0, 1],
    ],
  );
  const extra = chapter('d');
  assert.equal(list(index([a, b, c, extra]), [a, b, extra])[0].total, 3);
  assert.equal(list(index([a, b, c, extra]), [a, b, extra])[0].read, 2);
  const changed = { ...a, sha256: 'f'.repeat(64) };
  assert.equal(list(index([changed, b, c]))[0].availability, 'changed');
  assert.equal(list(index([changed, b, c]))[0].read, 1);
  assert.equal(list(index([b, c]), [b])[0].availability, 'missing');
  rows[1] = markRecord(rows[1], c, snapshot.id, true, at(4));
  assert.equal(list()[0].chapterId, a.id);
  rows[1] = savePosition(rows[1], c, snapshot.id, position(c), false, at(5));
  assert.equal(list()[0].chapterId, c.id);
  assert.equal(list()[0].read, 1);
  const stale = savePosition(rows[1], c, snapshot.id, position(c, 1), false, at(4));
  assert.equal(stale.index, 12);
});

test('old keys: newest valid position wins regardless of enumeration, bad records are isolated', () => {
  const keys = new Map();
  const add = (key, record) =>
    keys.set('terra-reading-position-' + key.repeat(64), JSON.stringify(record));
  add('1', save(a, 5));
  add('2', save(a, 2));
  add('3', { ...save(a, 6), index: 100 });
  add('4', { ...save(a, 7), sourceHash: 'bad' });
  add('5', { ...save(a, 8), updatedAt: 'not a date' });
  add('6', { ...save(a, 9), anchorIndex: -1 });
  add('7', save(c, 3));
  keys.set('terra-source-notes-' + older + '-last', b.id);
  keys.set('terra-reading-position-' + older, '{');
  keys.set('terra-source-notes-' + older, 'private');
  const storage = {
    length: keys.size,
    key: (i) => [...keys.keys()][i],
    getItem: (k) => keys.get(k),
  };
  const rows = migrateLegacy(storage, chapters, new Set([c.id]));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].index, 5);
  assert.equal(rows[0].snapshotId, snapshot.id);
  assert.equal(rows[1].chapterId, b.id);
  assert.equal(rows[1].index, null);
  assert.deepEqual(migrateLegacy(storage, chapters, new Set([c.id])), rows);
  assert.equal(storage.length, keys.size);
});

test('only verified positions cross snapshots, explicit links and restored entries remain distinct', () => {
  const saved = save(a, 4, true);
  const hash = '#' + a.id;
  const anchor = { chapterId: a.id, index: 4, anchorIndex: 50, anchorOffset: -7.5 };
  assert.deepEqual(resolveReadingPosition([a], hash, saved), anchor);
  assert.deepEqual(resolveVisit([a], hash + '/9', null, saved), {
    chapterId: a.id,
    index: 9,
    temporary: true,
    restored: false,
  });
  const entry = { ...saved, entryHash: hash + '/9', fromScroll: true, temporary: true };
  assert.deepEqual(resolveVisit([a], hash + '/9', entry, saved), {
    ...anchor,
    fromScroll: true,
    temporary: true,
    restored: true,
  });
  assert.equal(
    resolveVisit([a], hash + '/9', { ...entry, temporary: false }, saved).temporary,
    false,
  );
  assert.equal(resolveVisit([a], hash + '/10', entry, saved).index, 10);
  const changed = { ...a, sha256: '8'.repeat(64) };
  for (const target of [
    resolveVisit([changed], hash + '/9', entry, saved),
    resolveVisit([changed], hash, null, saved),
  ]) {
    assert.equal(target.index, null);
    assert.equal(target.anchorIndex, undefined);
  }
  assert.equal(resolveVisit([changed], hash + '/9', null, saved).index, 9);
  assert.equal(
    savePosition(saved, changed, snapshot.id, position(changed), false, at(6)).status,
    'reading',
  );
});

test('a filtered view stays with its browser entry and never replaces the prose anchor', () => {
  const saved = save(a, 4, true);
  const hash = '#' + a.id + '/9';
  const filteredView = {
    mode: 'all',
    speaker: '能天使',
    find: '叙拉古',
    index: 9,
    fromScroll: false,
    scrollTop: 312,
  };
  const entry = { ...saved, entryHash: hash, temporary: false, filteredView };
  const restored = resolveVisit([a], hash, entry, saved);
  assert.deepEqual(restored.filteredView, filteredView);
  assert.equal(restored.index, saved.index);
  assert.equal(restored.anchorIndex, saved.anchorIndex);
  assert.equal(restored.temporary, false);
  assert.equal(resolveVisit([a], hash, null, saved).filteredView, undefined);
  assert.equal(resolveVisit([a], '#' + a.id + '/10', entry, saved).filteredView, undefined);
  const changed = { ...a, sha256: '8'.repeat(64) };
  assert.equal(resolveVisit([changed], hash, entry, saved).filteredView, undefined);
});

test('opening, restoring, filtering and temporary lookups cannot complete chapters', () => {
  const end = { prose: true, atEnd: true };
  assert.equal(reachedEnd(end), false);
  assert.equal(reachedEnd({ ...end, next: true }), false);
  assert.equal(reachedEnd({ ...end, moved: true }), true);
  assert.equal(reachedEnd({ ...end, selected: true }), true);
  assert.equal(reachedEnd({ ...end, moved: true, next: true }), true);
  assert.equal(reachedEnd({ ...end, moved: true, atEnd: false, next: true }), false);
  assert.equal(reachedEnd({ ...end, short: true }), false);
  assert.equal(reachedEnd({ ...end, short: true, next: true }), true);
  assert.equal(reachedEnd({ ...end, short: true, selected: true }), true);
  for (const short of [true, false]) {
    for (const skip of [{ temporary: true }, { prose: false }])
      assert.equal(
        reachedEnd({ ...end, short, moved: true, selected: true, next: true, ...skip }),
        false,
      );
  }
});

test('a group completes automatically in any order and reopens if a chapter is reset, added or changed', async () => {
  const store = await openHistory(snapshot, [a, b, c]);
  await store.save(position(b), true);
  assert.equal(store.group('one').status, 'reading');
  await store.save(position(a), true);
  assert.equal(store.group('one').status, 'read');
  await store.save(position(a, 9));
  assert.equal(store.group('one').status, 'read');
  const rows = [store.get(a.id), store.get(b.id)];
  for (const list of [
    [a, b, chapter('d')],
    [a, { ...b, sha256: 'f'.repeat(64) }],
  ]) {
    const [group] = historyGroups(rows, index(list), new Map([['one', list]]));
    assert.equal(group.status, 'reading');
  }
  await store.markChapter(a.id, false);
  assert.equal(store.group('one').status, 'reading');
  await store.save(position(a), true);
  assert.equal(store.group('one').status, 'read');
});

test('reject corrupt stored records without losing other valid chapters', () => {
  const now = Date.now();
  const record = save(a);
  const invalid = [
    { chapterId: '../invalid' },
    { sourceHash: '1'.repeat(63) },
    { snapshotId: 'z'.repeat(64) },
    { eventId: 'another' },
    { eventId: '<br>' },
    { index: -1 },
    { index: 1.3 },
    { index: 100 },
    { index: '2' },
    { anchorIndex: 100 },
    { anchorIndex: Number.MAX_SAFE_INTEGER, sourceHash: 'd'.repeat(64) },
    { anchorOffset: 1e15 },
    { anchorOffset: '-22' },
    { updatedAt: '2026-02-31T12:00:00.000Z' },
    { updatedAt: new Date(now + 3600_000).toISOString() },
    { statusAt: null },
    { percent: -1 },
    { percent: 101 },
    { status: 'unknown' },
    { manual: 1 },
    { title: '' },
    { eventName: 'x'.repeat(257) },
    { raw: 'body' },
  ];

  assert.equal(validRecord(record, chapters, now), true);
  for (const values of invalid)
    assert.equal(validRecord({ ...record, ...values }, chapters, now), false);
});
