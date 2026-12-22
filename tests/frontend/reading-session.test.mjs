import test from 'node:test';
import assert from 'node:assert/strict';
import { openHistory } from '../../src/features/history/history-store.js';
import {
  firstFullyVisibleReadingIndex,
  initPlayerName,
  readReadingHistory,
  readingLayoutOffset,
  stepReadingIndex,
  resolveReadingPosition,
} from '../../src/features/reader/reading-session.js';

test('player names allow eight Han characters, sixteen ASCII letters or digits, or a mix', (t) => {
  const input = Object.assign(new EventTarget(), {
    maxLength: 16,
    value: '',
    setSelectionRange(start, end) {
      this.selectionEnd = end;
    },
  });
  const changes = [];
  const key = 'terra-reader-player-name-v1';
  const storage = new Map([[key, '一二三四五六七八九']]);
  globalThis.window = new EventTarget();
  globalThis.localStorage = {
    getItem: (key) => storage.get(key),
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };
  t.after(() => {
    delete globalThis.window;
    delete globalThis.localStorage;
  });
  initPlayerName(input, (name) => changes.push(name));
  assert.equal(input.value, '一二三四五六七八');
  for (const [value, expected] of [
    ['一二三四五六七八九', '一二三四五六七八'],
    ['AbCdEfGh123456789', 'AbCdEfGh12345678'],
    ['12345678901234567', '1234567890123456'],
    ['小舟1234来信ABCD9', '小舟1234来信ABCD'],
    ['123456789012345汉', '123456789012345'],
    ['一二三四五六七𠮷八', '一二三四五六七𠮷'],
  ]) {
    input.value = value;
    input.selectionEnd = value.length;
    input.dispatchEvent(new Event('input'));
    assert.equal(input.value, expected);
    assert.equal(changes.at(-1), expected);
    assert.equal(storage.get(key), expected);
  }
  input.value = '一二X三四五六七八';
  input.selectionEnd = 3;
  input.dispatchEvent(new Event('input'));
  assert.equal(input.value, '一二三四五六七八');
  assert.equal(input.selectionEnd, 2);
  input.value = '小舟';
  input.dispatchEvent(Object.assign(new Event('input'), { isComposing: true }));
  assert.notEqual(changes.at(-1), '小舟');
  input.dispatchEvent(new Event('compositionend'));
  assert.equal(storage.get(key), '小舟');
  input.value = '';
  input.selectionEnd = 0;
  input.dispatchEvent(new Event('input'));
  assert.equal(storage.has(key), false);
  assert.deepEqual(changes.slice(-2), ['小舟', '']);
});

const chapters=[{id:'one',sha256:'hash-1',lineCount:12,type:'MAINLINE'},{id:'two',sha256:'hash-2',lineCount:20}];
const saved={chapterId:'two',sourceHash:'hash-2',index:9};
test('up/down follows visible text indices, skipping hidden rows and commands',()=>{
  assert.equal(stepReadingIndex([2,7,98,100],98,1),100);
  assert.equal(stepReadingIndex([2,7,98,100],98,-1),7);
  assert.equal(stepReadingIndex([2,7,100],98,1),100);
  assert.equal(stepReadingIndex([2,7,100],98,-1),7);
});
const readingViewport = { left: 40, right: 600, top: 100, bottom: 300 };
test('changing the stage keeps the selected sentence within the readable area', () => {
  assert.equal(readingLayoutOffset(300, 600, 220), 110);
  assert.equal(readingLayoutOffset(110, 220, 600), 300);
  assert.equal(readingLayoutOffset(590, 600, 180), 177);
  assert.equal(readingLayoutOffset(-12, 600, 180), 0);
  assert.equal(readingLayoutOffset(602, 600, 180), 180);
  assert.equal(readingLayoutOffset(-25, -100, -50), -25);
  assert.equal(readingLayoutOffset(-65, -100, -50), -50);
  assert.equal(readingLayoutOffset(0, 0, 220), 0);
});
const readingRow = (index, top, bottom) => ({
  dataset: { readingIndex: index },
  getBoundingClientRect: () => ({ left: 60, right: 580, top, bottom }),
});

test('automatic selection starts at the first complete row below the reading edge', () => {
  const rows = [readingRow(1, 10, 60), readingRow(3, 60, 140), readingRow(5, 140, 180)];
  assert.equal(firstFullyVisibleReadingIndex(rows, readingViewport), 5);
  assert.equal(firstFullyVisibleReadingIndex(rows.slice(0, 2), readingViewport), null);
  assert.equal(firstFullyVisibleReadingIndex([readingRow(7, 100, 300)], readingViewport), 7);
  assert.equal(firstFullyVisibleReadingIndex([readingRow(7, 100, 301)], readingViewport), null);
});

test('floating scenes only obstruct rows they overlap', () => {
  const rows = [readingRow(5, 110, 150), readingRow(7, 150, 210), readingRow(9, 210, 270)];
  const floating = { left: 400, right: 600, top: 125, bottom: 210 };
  assert.equal(firstFullyVisibleReadingIndex(rows, readingViewport, floating), 9);
  assert.equal(
    firstFullyVisibleReadingIndex(rows, readingViewport, { ...floating, left: 580 }),
    5,
  );
  assert.equal(
    firstFullyVisibleReadingIndex(rows, { ...readingViewport, bottom: 269 }, floating),
    null,
  );
});

test('boundaries do not loop or cross chapters',()=>{
  assert.equal(stepReadingIndex([2,7],7,1),null);
  assert.equal(stepReadingIndex([2,7],2,-1),null);
  assert.equal(stepReadingIndex([],null,1),null);
  assert.equal(stepReadingIndex([2,7],null,1),2);
});
test('opening the root restores saved chapter and paragraph',()=>{
  assert.deepEqual(resolveReadingPosition(chapters,'',saved,'one'),{chapterId:'two',index:9});
});
test('an explicit valid deep link wins over a stored paragraph',()=>{
  assert.deepEqual(resolveReadingPosition(chapters,'#one/7',saved),{chapterId:'one',index:7});
  assert.deepEqual(resolveReadingPosition(chapters,'#two/0',saved),{chapterId:'two',index:0});
});
test('a chapter-only link resumes only that same chapter',()=>{
  assert.deepEqual(resolveReadingPosition(chapters,'#two',saved),{chapterId:'two',index:9});
  assert.deepEqual(resolveReadingPosition(chapters,'#one',saved),{chapterId:'one',index:null});
});
test('scrolling resumes at a separate anchor while an explicit paragraph still wins', () => {
  const scrolled = { ...saved, anchorIndex: 14 };
  const position = { chapterId: 'two', index: 9, anchorIndex: 14 };
  assert.deepEqual(resolveReadingPosition(chapters, '', scrolled), position);
  assert.deepEqual(resolveReadingPosition(chapters, '#two', scrolled), position);
  assert.deepEqual(resolveReadingPosition(chapters, '#two/9', scrolled), { chapterId: 'two', index: 9 });
  assert.deepEqual(resolveReadingPosition(chapters, '#one', scrolled), { chapterId: 'one', index: null });
  assert.deepEqual(resolveReadingPosition(chapters, '', { ...scrolled, anchorIndex: 20 }), { chapterId: 'two', index: 9 });
  assert.deepEqual(resolveReadingPosition(chapters, '', { ...scrolled, sourceHash: 'outdated' }), { chapterId: 'one', index: null });
  assert.deepEqual(resolveReadingPosition(chapters, '', { ...scrolled, index: null, anchorIndex: 0 }), { chapterId: 'two', index: null, anchorIndex: 0 });
});
test('the same browser history entry restores the position within the visible paragraph', () => {
  const entry = { ...saved, anchorIndex: 14, anchorOffset: -27 };
  const position = { chapterId: 'two', index: 9, anchorIndex: 14, anchorOffset: -27 };
  const options = { resumeEntry: true };

  assert.deepEqual(resolveReadingPosition(chapters, '', entry), position);
  assert.deepEqual(resolveReadingPosition(chapters, '#two/9', entry, null, options), position);
  assert.deepEqual(resolveReadingPosition(chapters, '#two/9', entry), { chapterId: 'two', index: 9 });
  assert.deepEqual(resolveReadingPosition(chapters, '#two/5', entry, null, options), {
    chapterId: 'two',
    index: 5,
  });
  assert.deepEqual(
    resolveReadingPosition(chapters, '#two/9', { ...entry, sourceHash: 'outdated' }, null, options),
    { chapterId: 'two', index: 9 },
  );
});
test('history resumes a paragraph selected by scrolling without rewriting the explicit link', () => {
  const entry = {
    ...saved,
    index: 14,
    anchorIndex: 14,
    anchorOffset: -10,
    entryHash: '#two/9',
    fromScroll: true,
  };
  const options = { resumeEntry: true };

  const restored = { chapterId: 'two', index: 14, anchorIndex: 14, anchorOffset: -10, fromScroll: true };

  assert.deepEqual(resolveReadingPosition(chapters, '#two/9', entry, null, options), restored);
  assert.deepEqual(
    resolveReadingPosition(chapters, '#two', { ...entry, entryHash: '#two' }, null, options),
    restored,
  );
  assert.deepEqual(resolveReadingPosition(chapters, '#two/9', entry), { chapterId: 'two', index: 9 });
  assert.deepEqual(resolveReadingPosition(chapters, '#two/5', entry, null, options), {
    chapterId: 'two',
    index: 5,
  });
});
test('mismatched source hash, invalid saved paragraph, and unknown chapters are ignored',()=>{
  for(const bad of [{...saved,sourceHash:'old'},{...saved,index:20},{...saved,index:-1},{...saved,chapterId:'absent'}]){
    assert.deepEqual(resolveReadingPosition(chapters,'',bad,'one'),{chapterId:'one',index:null});
  }
});
test('malformed and out-of-bounds deep links do not become an invalid selection',()=>{
  for(const hash of ['#one/12','#one/-1','#one/NaN','#one/999999999999999999999']){
    assert.deepEqual(resolveReadingPosition(chapters,hash,saved),{chapterId:'one',index:null});
  }
});
test('old chapter-only history still works',()=>{
  assert.deepEqual(resolveReadingPosition(chapters,'',null,'two'),{chapterId:'two',index:null});
});
test('reading history uses the saved position and only the last chapter from legacy storage', () => {
  const entries = new Map([
    ['terra-source-notes-snapshot-last', 'one'],
    ['terra-reading-position-snapshot', JSON.stringify(saved)],
  ]);
  const reads = new Set();
  globalThis.localStorage = {
    getItem(key) {
      reads.add(key);
      return entries.get(key) ?? null;
    },
  };
  try {
    const { previous, last } = readReadingHistory('snapshot');
    assert.deepEqual(resolveReadingPosition(chapters, '', previous, last), {
      chapterId: 'two',
      index: 9,
    });
    entries.set('terra-reading-position-snapshot', '{');
    assert.equal(readReadingHistory('snapshot').last, 'one');
    assert.deepEqual(reads, new Set(entries.keys()));
  } finally {
    delete globalThis.localStorage;
  }
});
test('selection is persisted immediately with snapshot and source hash', async () => {
  const snapshot = { id: '1'.repeat(64), publishedAt: '2026-01-01T00:00:00Z' };
  const meta = { ...chapters[1], id:'a'.repeat(24), sha256:'b'.repeat(64), eventId:'group', title:'篇目' };
  const store = await openHistory(snapshot, [meta]);
  await store.save({ chapterId: meta.id, index: 9, anchorIndex: 14, anchorOffset: -27, percent: 61 });
  const written = store.get(meta.id);
  assert.equal(written.snapshotId, snapshot.id);
  assert.equal(written.index,9);
  assert.equal(written.anchorIndex,14);
  assert.equal(written.anchorOffset,-27);
  assert.equal(written.sourceHash, meta.sha256);
  assert.equal(written.chapterId, meta.id);
  assert.equal(store.latest().chapterId, meta.id);
});
