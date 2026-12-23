import assert from 'node:assert/strict';
import test from 'node:test';
import { createSpeakerDirectory } from '../../src/features/search/speaker-directory.js';

test('only indexed tags are selectable, with exact case preferred over unique case folding', () => {
  const { entries, resolve, sharedCounts } = createSpeakerDirectory({
    speakersWithLines: [' 能天使', '能天使 ', ' ', ' Ace', 'Ace', 'Stormeye', 'stormeye', '？？？'],
    chapters: [{ id: 'a', eventId: 'e', speakers: ['能天使', '老朋友', 'Ace'] }],
  });
  assert.deepEqual(
    entries.map(({ name }) => name),
    ['能天使', 'Ace', 'Stormeye', 'stormeye', '？？？'],
  );
  assert.equal(resolve(' 能天使 '), '能天使');
  assert.equal(resolve(' ACE '), 'Ace');
  assert.equal(resolve('Stormeye'), 'Stormeye');
  assert.equal(resolve('stormeye'), 'stormeye');
  assert.equal(resolve('STORMEYE'), '');
  assert.equal(resolve('能天'), '');
  assert.equal(resolve('老朋友'), '');
  assert.equal(resolve('  '), '');
  assert.equal(resolve('？？？'), '？？？');
  assert.deepEqual(sharedCounts('ace'), new Map([['能天使', 1]]));
  assert.deepEqual(sharedCounts('老朋友'), new Map());
  assert.deepEqual(sharedCounts('STORMEYE'), new Map());
});

test('counts distinct chapters per tag and orders events by count, then catalog order', () => {
  const { entries, sharedCounts } = createSpeakerDirectory({
    speakersWithLines: ['甲', '乙', '丙', '丁'],
    chapters: [
      { id: 'a', eventId: 'first', speakers: [' 甲', '甲 ', '乙', '乙'] },
      { id: 'a', eventId: 'first', speakers: ['甲', '乙', '丙'] },
      { id: 'b', eventId: 'most', speakers: ['甲', '丙'] },
      { id: 'c', eventId: 'last', speakers: ['甲'] },
      { id: 'd', eventId: 'most', speakers: ['甲', '乙'] },
      { id: 'e', eventId: 'other', speakers: ['丁'] },
    ],
  });
  assert.deepEqual(entries[0], {
    name: '甲',
    total: 4,
    operators: [],
    eventIds: ['most', 'first', 'last'],
  });
  assert.deepEqual(
    sharedCounts(' 甲 '),
    new Map([
      ['乙', 2],
      ['丙', 2],
    ]),
  );
  assert.deepEqual(
    sharedCounts('乙'),
    new Map([
      ['甲', 2],
      ['丙', 1],
    ]),
  );
  assert.deepEqual(sharedCounts('丁'), new Map());
});

test('operator aliases decorate individual tags without merging their appearances', () => {
  const texas = { id: 'x', name: '德克萨斯', names: ['Texas', 'Texas', '同名'] };
  const other = { id: 'y', name: '同名' };
  const { entries, operators, sharedCounts } = createSpeakerDirectory({
    speakersWithLines: ['德克萨斯', 'Texas', 'texas', '同名'],
    operators: [texas, { ...texas }, other, { id: 'z', name: '未发言' }],
    chapters: [
      { id: 'a', eventId: 'one', speakers: ['德克萨斯', '同名'] },
      { id: 'b', eventId: 'two', speakers: ['Texas', 'texas'] },
    ],
  });
  assert.deepEqual(operators, [texas, other]);
  assert.deepEqual(
    entries.map((entry) => entry.operators),
    [[texas], [texas], [], [texas, other]],
  );
  assert.deepEqual(entries[0].eventIds, ['one']);
  assert.deepEqual(entries[1].eventIds, ['two']);
  assert.deepEqual(sharedCounts('Texas'), new Map([['texas', 1]]));
  assert.deepEqual(sharedCounts('德克萨斯'), new Map([['同名', 1]]));
});
