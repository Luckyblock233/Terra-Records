const beijingDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function activityReleaseDate(startTime) {
  if (!Number.isSafeInteger(startTime) || startTime <= 0) return null;
  const opened = new Date(startTime * 1000);
  if (!Number.isFinite(opened.getTime())) return null;
  const { year, month, day } = Object.fromEntries(
    beijingDate.formatToParts(opened).map(({ type, value }) => [type, value]),
  );
  // A millisecond timestamp from the game era lands beyond year 9999 if read as seconds.
  return year.length === 4 ? { year, date: `${month}-${day}` } : null;
}

export const undatedReleaseYear = 'undated';

export function groupCatalogReleases(events) {
  const byYear = new Map();
  const undated = [];
  for (const event of events) {
    const release = activityReleaseDate(event.startTime);
    if (!release) {
      undated.push({ event });
      continue;
    }
    const { year, date } = release;
    if (!byYear.has(year)) byYear.set(year, []);
    byYear.get(year).push({ event, date });
  }
  const years = Array.from(byYear, ([year, events]) => ({
    year,
    events: events.sort((a, b) => b.event.startTime - a.event.startTime),
  })).sort((a, b) => b.year - a.year);
  if (undated.length) years.push({ year: undatedReleaseYear, events: undated });
  return years;
}

export function groupActivityReleases(events) {
  const activities = events.filter(({ type }) => type === 'ACTIVITY' || type === 'MINI_ACTIVITY');
  return groupCatalogReleases(activities).filter(({ year }) => year !== undatedReleaseYear);
}
