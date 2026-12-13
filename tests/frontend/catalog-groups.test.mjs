import assert from 'node:assert/strict';
import test from 'node:test';
import {
  catalogEventGroup,
  groupCatalogChapters,
  selectCatalogGroup,
} from '../../src/features/catalog/catalog-groups.js';
import {
  groupActivityReleases,
  groupCatalogReleases,
} from '../../src/features/catalog/activity-calendar.js';
import { indexStoryChronology, undatedStoryYear } from '../../src/features/catalog/chronology.js';

const events = [
  { id: 'event10', name: '旧港', type: 'ACTIVITY', startTime: 1704067200 },
  { id: 'main2', name: '无名之路', type: 'MAINLINE' },
  { id: 'event2', name: '潮声', type: 'MINI_ACTIVITY', startTime: 1735689600 },
];
const chapters = [
  { id: 'harbor', eventId: 'event10', type: 'ACTIVITY', title: '午前', code: 'H-1', lineCount: 20 },
  { id: 'road', eventId: 'main2', type: 'MAINLINE', title: '启程', lineCount: 20 },
  { id: 'tide', eventId: 'event2', type: 'MINI_ACTIVITY', title: '岸边', lineCount: 20 },
];
const marker = {
  chapterId: 'road',
  index: 5,
  year: 1096,
  endYear: 1097,
  label: '跨年纪行',
  reference: { url: 'https://example.com/' },
};
const storyline = {
  id: 'arc',
  locations: [
    { type: 'BEFORE', eventId: 'event10', name: '旧港' },
    { type: 'MAINLINE_SPLIT', name: '下一乐章' },
    { type: 'AFTER', eventId: 'main2', name: '无名之路' },
  ],
};
function group(filters) {
  return groupCatalogChapters({
    catalog: { events, storylines: [storyline] },
    eventsById: new Map(events.map((event) => [event.id, event])),
    chaptersByEvent: new Map(
      events.map(({ id }) => [id, chapters.filter(({ eventId }) => id === eventId)]),
    ),
    activityYears: groupActivityReleases(events),
    storyChronology: indexStoryChronology(chapters, [
      marker,
      { chapterId: 'road', index: 10, year: 1099, endYear: 1099, label: '归来' },
    ]),
    ...filters,
  });
}

function labels(filters) {
  return group(filters).flatMap(({ groups }) => groups.map(({ label }) => label));
}

test('the split catalog keeps source order and applies title, group, code and type filters', () => {
  assert.deepEqual(
    group({ sort: 'source' }).map(({ groups }) => groups.map(({ label }) => label)),
    [['无名之路'], ['潮声', '旧港']],
  );
  assert.equal(
    group({ sort: 'source', query: 'h-1' })[0].groups[0].entries[0].chapter.id,
    'harbor',
  );
  assert.equal(group({ sort: 'source', query: '旧港' })[0].groups[0].label, '旧港');
  assert.deepEqual(group({ sort: 'source', query: '旧港', type: 'MAINLINE' }), []);
});

test('the group index preserves the official opening year and the storyline sections', () => {
  const [year] = group({ sort: 'activity-year', year: '2025' });
  assert.equal(year.label, '2025 年');
  assert.equal(year.groups[0].date, '2025-01-01');
  const [before, after] = group({ sort: 'storyline', storylineId: 'arc' });
  assert.equal(before.groups[0].label, '前置 · 旧港');
  assert.equal(after.label, '下一乐章');
  assert.equal(after.groups[0].label, '后续 · 无名之路');
});

test('terms can match across fields, including alternate storyline titles and chronology labels', () => {
  assert.deepEqual(labels({ query: ' 午前　ｈ－１  旧港 活动 ' }), ['旧港']);
  assert.deepEqual(labels({ query: '旧港 岸边' }), []);
  assert.deepEqual(labels({ sort: 'chronology', query: '纪行 主线' }), ['1096 年']);
  const alias = { ...storyline, locations: [{ ...storyline.locations[0], name: '远航' }] };
  const filters = {
    sort: 'storyline',
    storylineId: 'arc',
    catalog: { events, storylines: [alias] },
  };
  assert.deepEqual(labels({ ...filters, query: '远航 旧港' }), ['前置 · 远航']);
});

test('group order changes preserve the mainline section, reading order and fixed storyline', () => {
  const [first] = chapters;
  const chaptersByEvent = new Map([
    [first.eventId, [first, { ...first, id: 'later' }]],
    [chapters[1].eventId, [chapters[1]]],
    [chapters[2].eventId, [chapters[2]]],
  ]);
  const filters = { sort: 'source', direction: 'desc', chaptersByEvent };
  assert.deepEqual(labels(filters), ['无名之路', '旧港', '潮声']);
  assert.deepEqual(
    group(filters)[1].groups[0].entries.map(({ chapter }) => chapter.id),
    ['harbor', 'later'],
  );
  assert.deepEqual(labels({ ...filters, sort: 'storyline', storylineId: 'arc' }), [
    '前置 · 旧港',
    '后续 · 无名之路',
  ]);
  assert.deepEqual(labels({ sort: 'chronology', direction: 'desc' }), [
    '1099 年',
    '1096 年',
    '旧港',
    '潮声',
  ]);
});

test('name sorting uses Chinese collation and natural numbers across all groups', () => {
  const named = events.map((event, index) => ({
    ...event,
    name: ['潮声 10', '无名', '潮声 2'][index],
  }));
  const filters = { sort: 'name', catalog: { events: named } };
  assert.deepEqual(labels(filters), ['潮声 2', '潮声 10', '无名']);
  assert.deepEqual(labels({ ...filters, direction: 'desc' }), ['无名', '潮声 10', '潮声 2']);
});

test('release filters use local dates and keep undated events last in both directions', () => {
  const filters = { sort: 'release', releaseYears: groupCatalogReleases(events) };
  assert.deepEqual(labels(filters), ['潮声', '旧港', '无名之路']);
  assert.deepEqual(labels({ ...filters, direction: 'asc' }), ['旧港', '潮声', '无名之路']);
  assert.deepEqual(labels({ ...filters, year: 'undated' }), ['无名之路']);
  assert.deepEqual(labels({ ...filters, year: '2024', type: 'MAINLINE' }), []);
  const [year] = group({ ...filters, year: '2024' });
  assert.deepEqual(
    year.groups.map(({ date }) => date),
    ['2024-01-01'],
  );
  assert.deepEqual(labels({ sort: 'activity-year', direction: 'asc' }), ['旧港', '潮声']);
});

test('ascending openings keep simultaneous releases stable without mutating the year index', () => {
  const sameYear = events.map((event, index) => ({
    ...event,
    type: 'ACTIVITY',
    startTime: index === 0 ? 1704153600 : 1704067200,
  }));
  const activityYears = groupActivityReleases(sameYear);
  const filters = { sort: 'activity-year', activityYears };
  assert.deepEqual(labels({ ...filters, direction: 'asc' }), ['无名之路', '潮声', '旧港']);
  assert.deepEqual(labels(filters), ['旧港', '无名之路', '潮声']);
});

test('the reading shortcut retains the complete event in chapter order', () => {
  const [event] = events;
  const [chapter] = chapters;
  const laterChapter = { ...chapter, id: 'harbor-later', code: 'H-2', title: '夜里' };
  const readingGroup = catalogEventGroup(event, [chapter, laterChapter]);
  assert.equal(readingGroup.label, event.name);
  assert.deepEqual(readingGroup.entries, [{ chapter }, { chapter: laterChapter }]);
});

test('linked operator records are left out of the chapter index and its searches', () => {
  const event = { id: 'record1', name: '回忆', type: 'NONE' };
  const chapter = { id: 'memory', eventId: event.id, type: 'NONE', title: '故乡', lineCount: 20 };
  const library = {
    catalog: { events: [...events, event], operators: [{ recordChapters: [chapter.id] }] },
    eventsById: new Map([...events, event].map((entry) => [entry.id, entry])),
    chaptersByEvent: new Map(
      [...events, event].map(({ id }) => [
        id,
        [...chapters, chapter].filter(({ eventId }) => eventId === id),
      ]),
    ),
    storyChronology: indexStoryChronology(
      [...chapters, chapter],
      [{ chapterId: chapter.id, index: 0, year: 1090, endYear: 1090 }],
    ),
  };
  for (const sort of ['source', 'name', 'release', 'chronology']) {
    assert.deepEqual(group({ ...library, sort, query: '故乡' }), []);
    const groups = group({ ...library, sort }).flatMap(({ groups }) => groups);
    assert.ok(groups.length);
    assert.ok(
      groups.every(({ entries }) => entries.every(({ chapter }) => chapter.id !== 'memory')),
    );
  }
  assert.deepEqual(catalogEventGroup(event, [chapter]).entries, [{ chapter }]);
});

test('the chronology stage retains the exact paragraph anchors and the pending-date groups', () => {
  const [section] = group({ sort: 'chronology', year: '1097' });
  assert.equal(section.groups[0].entries[0].index, 5);
  assert.equal(section.groups[0].entries[0].reference, marker.reference);
  const [undated] = group({ sort: 'chronology', year: undatedStoryYear });
  assert.equal(undated.label, '时间待考');
  assert.deepEqual(
    undated.groups.map(({ entries }) => entries[0].chapter.id),
    ['harbor', 'tide'],
  );
  const all = group({ sort: 'chronology' }).flatMap(({ groups }) => groups);
  assert.equal(selectCatalogGroup(all, { chapterId: 'road', index: 10 }).key, 'year:1099');
  assert.equal(selectCatalogGroup(all, { chapterId: 'road' }, 'year:1099').key, 'year:1099');
});
