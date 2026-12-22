import assert from 'node:assert/strict';
import test from 'node:test';
import {
  RECAP_CONTEXT_RADIUS,
  buildRecapExcerpts,
  selectReadRecap,
} from '../../src/features/operators/read-recap.js';

const speaker = '阿米娅';
const hash = (letter) => letter.repeat(64);

function chapter(id, eventId, sha256, extra = {}) {
  return {
    id,
    eventId,
    title: id + ' 篇名',
    code: id.toUpperCase(),
    tag: '行动前',
    speakers: [speaker],
    sha256,
    ...extra,
  };
}

function record(chapter, extra = {}) {
  return {
    chapterId: chapter.id,
    eventId: chapter.eventId,
    sourceHash: chapter.sha256,
    updatedAt: '2026-12-20T10:00:00.000Z',
    statusAt: '2026-12-20T10:00:00.000Z',
    status: 'read',
    ...extra,
  };
}

test('read recap includes only current, valid read chapters and orders them by personal reading time', () => {
  const first = chapter('first', 'event-z', hash('1'));
  const skipped = chapter('skipped', 'event-z', hash('2'));
  const second = chapter('second', 'event-a', hash('3'));
  const recent = chapter('recent', 'event-z', hash('4'));
  const stale = chapter('stale', 'event-z', hash('5'));
  const otherEvent = chapter('otherEvent', 'event-z', hash('6'));
  const otherSpeaker = chapter('otherSpeaker', 'event-z', hash('7'), { speakers: ['凯尔希'] });
  const manual = chapter('manual', 'event-a', hash('8'));
  const catalog = {
    events: [
      { id: 'event-z', name: '较晚开放的活动' },
      { id: 'event-a', name: '较早开放的活动' },
    ],
    chapters: [first, skipped, second, recent, stale, otherEvent, otherSpeaker, manual],
  };
  const rows = new Map([
    [
      first.id,
      record(first, {
        updatedAt: '2026-12-21T10:00:00.000Z',
        statusAt: '2026-12-21T10:00:00.000Z',
      }),
    ],
    [skipped.id, record(skipped, { status: 'reading', updatedAt: '2026-12-23T10:00:00.000Z' })],
    [
      second.id,
      record(second, {
        updatedAt: '2026-12-20T10:00:00.000Z',
        statusAt: '2026-12-20T10:00:00.000Z',
      }),
    ],
    [
      recent.id,
      record(recent, {
        updatedAt: '2026-12-22T10:00:00.000Z',
        statusAt: '2026-12-20T10:00:00.000Z',
      }),
    ],
    [stale.id, record(stale, { sourceHash: hash('9') })],
    [otherEvent.id, record(otherEvent, { eventId: 'event-other' })],
    [otherSpeaker.id, record(otherSpeaker)],
    [manual.id, record(manual, { updatedAt: null, statusAt: '2026-12-19T10:00:00.000Z' })],
  ]);
  const history = { get: (id) => rows.get(id) };

  const recap = selectReadRecap(catalog, history, speaker);
  assert.deepEqual(
    recap.map(({ chapter }) => chapter.id),
    ['recent', 'first', 'second', 'manual'],
  );
  assert.deepEqual(
    recap.map(({ eventName }) => eventName),
    ['较晚开放的活动', '较晚开放的活动', '较早开放的活动', '较早开放的活动'],
  );
  assert.equal(recap[0].readAt, '2026-12-22T10:00:00.000Z');
  assert.equal(selectReadRecap(catalog, history, '').length, 0);
  assert.equal(selectReadRecap(catalog, { get: () => undefined }, speaker).length, 0);
});

test('a changed source, unread status or removed chapter removes its recap entry', () => {
  const kept = chapter('kept', 'event', hash('a'));
  const changed = chapter('changed', 'event', hash('b'));
  const unread = chapter('unread', 'event', hash('c'));
  const catalog = { events: [], chapters: [kept, changed, unread] };
  const rows = new Map([
    [kept.id, record(kept)],
    [changed.id, record(changed)],
    [unread.id, record(unread)],
  ]);
  const history = { get: (id) => rows.get(id) };
  assert.deepEqual(
    selectReadRecap(catalog, history, speaker).map(({ chapter }) => chapter.id),
    ['changed', 'kept', 'unread'],
  );
  rows.set(changed.id, record(changed, { sourceHash: hash('d') }));
  rows.set(unread.id, record(unread, { status: 'unread', updatedAt: null }));
  assert.deepEqual(
    selectReadRecap(catalog, history, speaker).map(({ chapter }) => chapter.id),
    ['kept'],
  );
  const removed = { events: [], chapters: [changed, unread] };
  assert.equal(selectReadRecap(removed, history, speaker).length, 0);
});

test('recap excerpts contain only prose around the speaker, with nearby runs merged', () => {
  const lines = [
    { index: 0, kind: 'command', speaker: '', text: '' },
    { index: 1, kind: 'narration', speaker: '', text: '旁白一' },
    { index: 2, kind: 'dialogue', speaker: '甲', text: '甲一' },
    { index: 3, kind: 'dialogue', speaker, text: '<i>目标一</i>' },
    { index: 4, kind: 'choice', speaker: '', text: '' },
    { index: 5, kind: 'dialogue', speaker: '乙', text: '乙一' },
    { index: 6, kind: 'dialogue', speaker, text: '目标二' },
    { index: 7, kind: 'command', speaker: '', text: '' },
    { index: 8, kind: 'text', speaker: '', text: '旁白二' },
    { index: 9, kind: 'dialogue', speaker: '乙', text: '乙二' },
    { index: 10, kind: 'dialogue', speaker: '甲', text: '甲二' },
    { index: 11, kind: 'narration', speaker: '', text: '旁白三' },
    { index: 12, kind: 'dialogue', speaker, text: '目标三' },
    { index: 13, kind: 'dialogue', speaker: '乙', text: '乙三' },
  ];
  assert.equal(RECAP_CONTEXT_RADIUS, 2);
  const excerpts = buildRecapExcerpts(lines, speaker, 1);
  assert.equal(excerpts.length, 2);
  assert.deepEqual(
    excerpts[0].lines.map(({ index }) => index),
    [2, 3, 5, 6, 8],
  );
  assert.deepEqual(
    excerpts[1].lines.map(({ index }) => index),
    [11, 12, 13],
  );
  assert.deepEqual(
    excerpts[0].lines.filter(({ focus }) => focus).map(({ text }) => text),
    ['目标一', '目标二'],
  );
  assert.deepEqual(
    excerpts[1].lines.filter(({ focus }) => focus).map(({ text }) => text),
    ['目标三'],
  );
  assert.deepEqual(
    excerpts[0].lines.filter(({ focus }) => !focus).map(({ text }) => text),
    ['甲一', '乙一', '旁白二'],
  );
});

test('context never crosses chapter boundaries or includes stage directions and choices', () => {
  const lines = [
    { index: 0, kind: 'command', speaker: '', text: '' },
    { index: 1, kind: 'dialogue', speaker: '甲', text: '前文' },
    { index: 2, kind: 'choice', speaker: '', text: '' },
    { index: 3, kind: 'dialogue', speaker, text: '目标' },
    { index: 4, kind: 'branch', speaker: '', text: '' },
    { index: 5, kind: 'narration', speaker: '', text: '后文' },
    { index: 6, kind: 'command', speaker: '', text: '' },
  ];
  const excerpts = buildRecapExcerpts(lines, speaker);
  assert.equal(excerpts.length, 1);
  assert.equal(excerpts[0].start, 1);
  assert.equal(excerpts[0].end, 5);
  assert.deepEqual(
    excerpts[0].lines.map(({ index }) => index),
    [1, 3, 5],
  );
  assert.equal(buildRecapExcerpts(lines, '凯尔希').length, 0);
  assert.equal(buildRecapExcerpts(lines, '').length, 0);
});
