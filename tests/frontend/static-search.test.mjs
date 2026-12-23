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

const pair = { mode: 'pair', people: ['甲', '乙'], distance: 'near' };

test('pair search counts all nonempty speeches and uses only the closest ends of each turn', () => {
  const records = [
    ['a', 0, '甲', '开头'],
    ['a', 2, ' 甲', '前一句'],
    ['a', 3, '甲', '  '],
    ['a', 7, '乙 ', '回应'],
    ['a', 8, '乙', '继续'],
    ['a', 11, '', '旁白'],
    ['a', 13, '甲', '再答'],
    ['a', 14, '乙', '结尾'],
  ];
  const result = queryRecords(records, catalog, { ...pair, people: ['甲 ', ' 乙'] });
  assert.equal(result.query, '');
  assert.equal(result.total, 3);
  assert.deepEqual(result.results[0], {
    id: 'a',
    eventId: 'e',
    eventName: '主线',
    count: 3,
    chapter: 'a',
    index: 2,
    speaker: ' 甲',
    text: '前一句',
    partner: { index: 7, speaker: '乙 ', text: '回应' },
    gap: 0,
    counts: [3, 3],
  });
  assert.deepEqual(
    result.results.map(({ index, partner, gap }) => [index, partner.index, gap]),
    [
      [2, 7, 0],
      [8, 13, 1],
      [13, 14, 0],
    ],
  );
  const adjacent = queryRecords(records, catalog, { ...pair, distance: 'adjacent' });
  assert.deepEqual(
    adjacent.results.map((hit) => hit.index),
    [2, 13],
  );
});

test('pair distance counts readable records, not script indices, whitespace or name fragments', () => {
  const records = [
    ['a', 0, 'Ace', '开头'],
    ['a', 3, '乙', '\n\t'],
    ['a', 4, 'ace', '大小写不同'],
    ['a', 5, '乙的声音', '称呼不同'],
    ['a', 6, '', '旁白提到乙'],
    ['a', 8, '？？？', 'Ace'],
    ['a', 9, '', '选项'],
    ['a', 40, '乙', '间隔五条'],
    ...Array.from({ length: 6 }, (_, i) => ['a', 41 + i, '丙', '其他发言']),
    ['a', 50, 'Ace', '间隔六条'],
  ];
  const params = { ...pair, people: ['Ace', '乙'] };
  const result = queryRecords(records, catalog, params);
  assert.equal(result.total, 1);
  assert.equal(result.results[0].gap, 5);
  assert.equal(result.results[0].partner.index, 40);
  assert.deepEqual(result.results[0].counts, [2, 1]);
  const reversed = queryRecords(records, catalog, { ...params, people: ['乙', 'Ace'] });
  assert.deepEqual(reversed.results, [{ ...result.results[0], counts: [1, 2] }]);
  assert.equal(queryRecords(records, catalog, { ...params, distance: 'adjacent' }).total, 0);
});

test('chapter pairs keep the first closest exchange per chapter without a distance limit', () => {
  const records = [
    ['a', 0, '乙', '第一句'],
    ['a', 1, '', '旁白'],
    ['a', 2, '甲', '第二句'],
    ['a', 3, '乙', '第三句'],
    ['a', 4, '甲', '第四句'],
    ['b', 0, '乙', '第五句'],
    ...Array.from({ length: 6 }, (_, i) => ['b', i + 1, '', '旁白']),
    ['b', 7, '甲', '第六句'],
  ];
  const result = queryRecords(records, catalog, { ...pair, distance: 'chapter' });
  assert.deepEqual(
    result.results.map(({ chapter, index, partner, gap, counts }) => [
      chapter,
      index,
      partner.index,
      gap,
      counts,
    ]),
    [
      ['a', 2, 3, 0, [2, 2]],
      ['b', 0, 7, 6, [1, 1]],
    ],
  );
  assert.deepEqual(
    result.chapters.map(({ count }) => count),
    [1, 1],
  );
  const split = [records[3], records.at(-1)];
  for (const distance of ['chapter', 'near', 'adjacent']) {
    const empty = queryRecords(split, catalog, { ...pair, distance });
    assert.deepEqual([empty.total, empty.globalTotal, empty.chapterCount], [0, 0, 0]);
  }
});

test('pair search continues across shards and preserves global counts with chapter pagination', () => {
  const records = [];
  const turns = Array.from({ length: 52 }, (_, i) => [i, i % 2 ? '乙' : '甲', '台词']);
  appendSearchShard(records, [['a', turns.slice(0, 50)]]);
  appendSearchShard(records, [
    ['a', turns.slice(50)],
    ['b', turns.slice(0, 2)],
  ]);
  const result = queryRecords(records, catalog, { ...pair, chapter: 'a', page: '2' });
  assert.equal(result.total, 51);
  assert.equal(result.globalTotal, 52);
  assert.equal(result.chapterCount, 2);
  assert.deepEqual(
    result.chapters.map(({ count }) => count),
    [51, 1],
  );
  assert.deepEqual([result.page, result.pages, result.start, result.end], [2, 2, 51, 51]);
  assert.equal(result.results.length, 1);
  assert.equal(result.results[0].index, 50);
  assert.equal(result.results[0].partner.index, 51);
  assert.deepEqual(result.results[0].counts, [26, 26]);
  assert.equal(queryRecords(records, catalog, pair).results.length, 50);
});

test('pair search requires two different full labels and a valid distance', () => {
  for (const people of [
    undefined,
    null,
    '甲乙',
    ['甲'],
    ['甲', '乙', '丙'],
    [1, '乙'],
    ['甲', ' '],
  ]) {
    assert.throws(() => queryRecords(rows, catalog, { ...pair, people }), /发言人/);
  }
  assert.throws(() => queryRecords(rows, catalog, { ...pair, people: ['甲', ' 甲 '] }), /不同/);
  for (const distance of [undefined, null, 'all', 0, 'constructor']) {
    assert.throws(() => queryRecords(rows, catalog, { ...pair, distance }), /间距/);
  }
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
