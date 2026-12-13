import { directoryMatcher } from '../../lib/directory-search.js';
import { groupCatalogReleases, undatedReleaseYear } from './activity-calendar.js';
import { chronologyYears, undatedStoryYear } from './chronology.js';

const collator = new Intl.Collator('zh-CN', { numeric: true });

export const chapterTypeLabels = {
  MAINLINE: '主线',
  ACTIVITY: '活动',
  MINI_ACTIVITY: '小型活动',
  ROGUELIKE: '集成战略',
  EXTRA: '补充',
  NONE: '其他',
};

export function operatorRecordIds(catalog) {
  return new Set((catalog.operators ?? []).flatMap((operator) => operator.recordChapters ?? []));
}

export function catalogEventGroup(
  event,
  chapters,
  { key = `event:${event.id}`, label = event.name, date } = {},
) {
  return {
    key,
    label,
    entries: chapters.map((chapter) => ({ chapter })),
    date,
    category: chapterTypeLabels[event.type] ?? event.type,
  };
}

export function groupCatalogChapters({
  catalog,
  eventsById,
  chaptersByEvent,
  activityYears,
  releaseYears,
  storyChronology,
  sort,
  direction = sort === 'release' || sort === 'activity-year' ? 'desc' : 'asc',
  query = '',
  type,
  year,
  storylineId,
}) {
  const sections = [];
  const records = operatorRecordIds(catalog);
  const matchesQuery = directoryMatcher(query);
  function matches(chapter, eventName, detail) {
    return (
      !records.has(chapter.id) &&
      (!type || chapter.type === type) &&
      matchesQuery(
        eventName,
        detail,
        chapter.title,
        chapter.code,
        chapter.key,
        chapter.tag,
        chapterTypeLabels[chapter.type] ?? chapter.type,
      )
    );
  }
  function eventGroup(event, options = {}) {
    const chapters = options.chapters ?? chaptersByEvent.get(event.id) ?? [];
    const matching = chapters.filter((chapter) =>
      matches(chapter, event.name, options.label ?? options.date),
    );
    if (matching.length) return catalogEventGroup(event, matching, options);
  }
  function section(label, groups, options = {}) {
    const available = groups.filter(Boolean);
    if (available.length) sections.push({ label, groups: available, ...options });
  }

  if (sort === 'storyline') {
    const storyline = catalog.storylines?.find((item) => item.id === storylineId);
    let label = '';
    let groups = [];
    for (const [index, location] of (storyline?.locations ?? []).entries()) {
      if (location.type === 'MAINLINE_SPLIT') {
        section(label, groups);
        label = location.name;
        groups = [];
        continue;
      }
      const prefix = { BEFORE: '前置 · ', AFTER: '后续 · ' }[location.type] ?? '';
      const title = prefix + location.name;
      const event = eventsById.get(location.eventId);
      const key = `storyline:${storyline.id}:${index}`;
      if (event) groups.push(eventGroup(event, { key, label: title }));
      else if (!type && matchesQuery(title)) groups.push({ key, label: title, entries: [] });
    }
    section(label, groups);
  } else if (sort === 'activity-year' || sort === 'release') {
    const byActivity = sort === 'activity-year';
    const years = byActivity
      ? activityYears
      : (releaseYears ?? groupCatalogReleases(catalog.events));
    const dated = [];
    const undated = [];
    for (const { year: opened, events } of direction === 'asc' ? years.slice().reverse() : years) {
      if (year && year !== opened) continue;
      if (opened === undatedReleaseYear) {
        for (const { event } of events) undated.push(eventGroup(event));
        continue;
      }
      // Re-sort within each year so simultaneous openings keep their source order.
      const ordered =
        direction === 'asc'
          ? events.slice().sort((a, b) => a.event.startTime - b.event.startTime)
          : events;
      const groups = ordered.map(({ event, date }) =>
        eventGroup(event, { date: `${opened}-${date}` }),
      );
      if (byActivity) section(`${opened} 年`, groups);
      else dated.push(...groups);
    }
    section('', dated);
    section('开放时间未注明', undated);
  } else if (sort === 'chronology') {
    const dated = storyChronology.dated.filter(({ chapter, label }) =>
      matches(chapter, eventsById.get(chapter.eventId)?.name, label),
    );
    const years = chronologyYears(dated, year);
    const datedGroups = Array.from(years, ([storyYear, entries]) => ({
      key: `year:${storyYear}`,
      label: `${storyYear} 年`,
      category: '泰拉纪年',
      entries,
    }));
    if (direction === 'desc') datedGroups.reverse();
    section('剧情内年份', datedGroups);
    if (!year || year === undatedStoryYear) {
      const groups = [];
      for (const [id, chapters] of storyChronology.undated) {
        const event = eventsById.get(id);
        if (event) groups.push(eventGroup(event, { key: `undated:${id}`, chapters }));
      }
      section('时间待考', groups, { collapsible: !year && !query.trim() && years.size > 0 });
    }
  } else {
    const field = sort === 'name' ? 'name' : 'id';
    const sign = direction === 'desc' ? -1 : 1;
    const events = catalog.events
      .slice()
      .sort((a, b) => sign * collator.compare(a[field], b[field]));
    if (sort === 'name') {
      section(
        '',
        events.map((event) => eventGroup(event)),
      );
      return sections;
    }
    section(
      '主线',
      events.filter((event) => event.type === 'MAINLINE').map((event) => eventGroup(event)),
    );
    section(
      '其他剧情',
      events.filter((event) => event.type !== 'MAINLINE').map((event) => eventGroup(event)),
    );
  }
  return sections;
}

export function selectCatalogGroup(groups, { chapterId, index }, previousKey) {
  return (
    groups.find(({ key }) => key === previousKey) ??
    groups.find(({ entries }) =>
      entries.some((entry) => entry.chapter.id === chapterId && entry.index === index),
    ) ??
    groups.find(({ entries }) => entries.some(({ chapter }) => chapter.id === chapterId)) ??
    groups.find(({ entries }) => entries.length) ??
    groups[0]
  );
}
