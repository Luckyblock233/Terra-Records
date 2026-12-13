import assert from 'node:assert/strict';
import test from 'node:test';
import {
  groupActivityReleases,
  groupCatalogReleases,
} from '../../src/features/catalog/activity-calendar.js';

const unixSeconds = (date) => Date.parse(date) / 1000;

test('groups openings by Beijing year with descending dates and stable ties', () => {
  const previous = {
    id: 'previous',
    type: 'ACTIVITY',
    startTime: unixSeconds('2026-12-31T15:59:59Z'),
  };
  const first = { id: 'first', type: 'ACTIVITY', startTime: unixSeconds('2026-12-31T16:00:00Z') };
  const second = { ...first, id: 'second', type: 'MINI_ACTIVITY' };
  const later = { id: 'later', type: 'ACTIVITY', startTime: unixSeconds('2027-02-03T16:00:00Z') };
  const events = Object.freeze([previous, first, second, later]);

  assert.deepEqual(groupActivityReleases(events), [
    {
      year: '2027',
      events: [
        { event: later, date: '02-04' },
        { event: first, date: '01-01' },
        { event: second, date: '01-01' },
      ],
    },
    { year: '2026', events: [{ event: previous, date: '12-31' }] },
  ]);
});

test('excludes undated or malformed activity openings and non-activity groups', () => {
  const startTime = unixSeconds('2026-11-02T00:00:00Z');
  const invalid = [undefined, null, -1, 0, '1793577600', 1.5, startTime * 1000, Infinity, 1e13];
  const events = [
    ...invalid.map((date) => ({ type: 'ACTIVITY', startTime: date })),
    { type: 'MAINLINE', startTime },
    { type: 'NONE', startTime },
  ];

  assert.deepEqual(groupActivityReleases(events), []);
});

test('all-story openings include non-activities and keep missing or invalid times together', () => {
  const main = { type: 'MAINLINE', startTime: unixSeconds('2025-12-31T16:00:00Z') };
  const undated = { type: 'ROGUELIKE', startTime: null };
  const invalid = { type: 'ACTIVITY', startTime: main.startTime * 1000 };
  assert.deepEqual(groupCatalogReleases([undated, main, invalid]), [
    { year: '2026', events: [{ event: main, date: '01-01' }] },
    { year: 'undated', events: [{ event: undated }, { event: invalid }] },
  ]);
  assert.deepEqual(groupCatalogReleases([]), []);
});
