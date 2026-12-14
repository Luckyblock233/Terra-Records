import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendSearchShard,
  queryRecords,
  contextLines,
} from '../../src/features/search/search-engine.js';
import { expandChapter } from '../../src/lib/static-data.js';
const catalog = {
  events: [{ id: 'e', name: '主线' }],
  chapters: [
    { id: 'a', eventId: 'e' },
    { id: 'b', eventId: 'e' },
  ],
};
const rows = Array.from({ length: 65 }, (_, i) => [i < 60 ? 'a' : 'b', i, '阿米娅', '博士，HELLO']);
test('grouped shards and cached flat rows preserve order across chapter boundaries', () => {
  const records = [];
  appendSearchShard(records, [['a', 2, '甲', '第一行']]);
  appendSearchShard(records, [
    ['a', [[5, '乙', '第二行']]],
    [
      'b',
      [
        [0, '', '第三行'],
        [7, '甲', '第四行'],
      ],
    ],
  ]);
  const result = queryRecords(records, catalog, { q: '行' });
  assert.deepEqual(
    result.results.map(({ chapter, index }) => [chapter, index]),
    [
      ['a', 2],
      ['a', 5],
      ['b', 0],
      ['b', 7],
    ],
  );
  assert.equal(result.globalTotal, 4);
});

test('literal search paginates and preserves global counts under chapter filter', () => {
  const result = queryRecords(rows, catalog, { q: 'hello', chapter: 'a', page: '2' });
  assert.equal(result.total, 60);
  assert.equal(result.globalTotal, 65);
  assert.equal(result.chapterCount, 2);
  assert.equal(result.results.length, 10);
  assert.equal(result.start, 51);
  assert.equal(result.end, 60);
});
test('single Chinese character, field filtering, empty results and invalid queries', () => {
  assert.equal(queryRecords(rows, catalog, { q: '娅', field: 'speaker' }).total, 65);
  assert.equal(queryRecords(rows, catalog, { q: '娅', field: 'text' }).total, 0);
  const empty = queryRecords(rows, catalog, { q: '[', page: '99' });
  assert.deepEqual([empty.total, empty.page, empty.pages, empty.start, empty.end], [0, 1, 1, 0, 0]);
  const last = queryRecords(rows, catalog, { q: '博士', page: 999 });
  assert.deepEqual([last.page, last.start, last.end], [2, 51, 65]);
  assert.deepEqual(
    last.chapters.map(({ count }) => count),
    [60, 5],
  );
  assert.throws(() => queryRecords(rows, catalog, { q: ' ' }));
});

test('compact chapters preserve source IDs, pointers and command rows in context', () => {
  const raw = {
    storyList: [
      { id: 81, prop: 'Name', attributes: { name: '甲', content: '前文' } },
      { id: 97, prop: 'Background', attributes: { name: '背景' } },
      { id: 101, prop: 'Subtitle', attributes: { text: '后文' } },
    ],
  };
  const doc = expandChapter({ raw, kinds: ['dialogue', 'command', 'text'] });
  assert.equal(doc.lines[1].raw, raw.storyList[1]);
  assert.deepEqual(
    doc.lines.map(({ index, sourceId, pointer, speaker, text }) => [
      index,
      sourceId,
      pointer,
      speaker,
      text,
    ]),
    [
      [0, 81, '/storyList/0', '甲', '前文'],
      [1, 97, '/storyList/1', '', ''],
      [2, 101, '/storyList/2', '', '后文'],
    ],
  );
  assert.deepEqual(
    contextLines(doc, 1, 1).lines.map((line) => line.sourceId),
    [81, 97, 101],
  );
  assert.equal(expandChapter(doc), doc);
});
test('context retains branch markers and original source indices', () => {
  const lines = [
    { index: 0, kind: 'command', text: '', raw: {} },
    { index: 1, kind: 'dialogue', text: '之前', raw: {} },
    { index: 2, kind: 'branch', text: '', raw: { attributes: { references: 'A' } } },
    { index: 3, kind: 'dialogue', text: '命中', raw: {} },
    { index: 4, kind: 'choice', text: '', raw: { attributes: { options: '继续' } } },
  ];
  const result = contextLines({ lines }, 3, 1);
  assert.deepEqual(
    result.lines.map((l) => l.index),
    [2, 3, 4],
  );
  assert.equal(result.lines[0].text, '分支引用：A');
  assert.equal(result.lines[2].text, '继续');
  assert.equal(result.hasEarlier, true);
  assert.equal(result.hasLater, false);
});

test('search context uses the same line breaks as the reader and skips layout-only rows', () => {
  const lines = [
    { index: 0, kind: 'text', text: '\\n\\n前文', raw: {} },
    { index: 1, kind: 'text', text: '\\n', raw: {} },
    { index: 2, kind: 'text', text: '<i>命中\\r\\n下一行</i>', raw: {} },
    { index: 3, kind: 'choice', text: '', raw: { attributes: { options: '\\n继续' } } },
  ];
  const result = contextLines({ lines }, 2, 1);
  assert.deepEqual(
    result.lines.map((line) => line.text),
    ['前文', '命中\n下一行', '继续'],
  );
});
