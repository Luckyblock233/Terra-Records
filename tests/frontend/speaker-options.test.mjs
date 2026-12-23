import test from 'node:test';
import assert from 'node:assert/strict';
import { createSpeakerDirectory } from '../../src/features/search/speaker-directory.js';
import { speakerOptions, speakerStories } from '../../src/features/search/speaker-options.js';

const catalog = {
  operators: [
    { name: '干员甲', names: ['干员甲', 'A'], professions: ['先锋'], recordChapters: ['record'] },
  ],
  events: [
    { id: 'one', type: 'MAINLINE', name: '序幕' },
    { id: 'two', type: 'ACTIVITY', name: '冬日' },
    { id: 'three', type: 'NONE', name: '尾声' },
  ],
  speakersWithLines: ['干员甲', 'A', '小白', '小白的母亲', '信使', '？？？'],
  chapters: [
    { eventId: 'one', speakers: ['干员甲', '小白', '小白的母亲'] },
    { eventId: 'two', speakers: ['干员甲', '小白的母亲', '？？？'] },
    { eventId: 'two', speakers: ['小白', '信使', '？？？'] },
    { eventId: 'three', id: 'record', speakers: ['A', '小白的母亲'] },
  ],
};
const { entries, sharedCounts } = createSpeakerDirectory(catalog);
const { stories, groups } = speakerStories(catalog);
const pick = (filters = {}) => speakerOptions(entries, { operators: false, stories, ...filters });
const names = (filters) => pick(filters).map(({ name }) => name);

test('search matches role and event together and shows the matching story', () => {
  assert.deepEqual(
    groups.map((group) => group.type),
    ['MAINLINE', 'ACTIVITY', 'RECORD'],
  );
  assert.equal(pick({ query: '母亲 尾声' })[0].detail, '干员甲 · 尾声');
  assert.deepEqual(names({ type: 'MAINLINE', query: '冬日' }), []);
  assert.deepEqual(names({ event: 'two', frequency: 'single' }), ['信使']);
  assert.deepEqual(names({ type: 'RECORD', frequency: 'multiple' }), ['小白的母亲']);
  assert.deepEqual(names({ names: new Set(['小白']), type: 'ACTIVITY' }), ['小白']);
  assert.ok(names().includes('？？？'));
});

test('prioritize shared chapters, keep exact searches first, exclude the partner', () => {
  const same = { partner: '干员甲', shared: sharedCounts('干员甲'), sharedOnly: true };
  assert.equal(names(same)[0], '小白的母亲');
  assert.ok(!names(same).includes('信使'));
  assert.equal(names({ ...same, query: '小白' })[0], '小白');
  assert.ok(!names({ partner: '小白' }).includes('小白'));
  assert.equal(pick(same)[0].count, 2);
});

test('operator names and professions work independently of story-only filters', () => {
  const filters = {
    operators: true,
    matchesOperator: (op) => op.professions.includes('先锋'),
    query: '干员 先锋',
    type: 'ACTIVITY',
    frequency: 'frequent',
  };
  assert.deepEqual(names(filters), ['干员甲', 'A']);
  assert.deepEqual(names({ ...filters, matchesOperator: () => false }), []);
});
