import { isReadingText, storyLineText } from '../reader/story-prose.js';

export const RECAP_CONTEXT_RADIUS = 2;

export function currentReadRecord(chapter, history) {
  const record = history?.get?.(chapter.id);
  if (
    record?.status === 'read' &&
    record.sourceHash === chapter.sha256 &&
    record.eventId === chapter.eventId
  )
    return record;
}

// Filter before returning any chapter metadata to the view. A recap must never leak
// titles or prose from chapters the reader has not finished in the current source revision.
export function selectReadRecap(catalog, history, speaker) {
  if (!speaker) return [];
  const eventNames = new Map((catalog.events ?? []).map((event) => [event.id, event.name]));
  const entries = [];
  for (const chapter of catalog.chapters ?? []) {
    if (!chapter.speakers?.includes(speaker)) continue;
    const record = currentReadRecord(chapter, history);
    if (!record) continue;
    entries.push({
      chapter,
      record,
      eventName: eventNames.get(chapter.eventId) ?? '',
      readAt: record.updatedAt ?? record.statusAt ?? '',
    });
  }
  return entries.sort(
    (left, right) =>
      right.readAt.localeCompare(left.readAt) ||
      right.record.statusAt.localeCompare(left.record.statusAt) ||
      left.chapter.id.localeCompare(right.chapter.id),
  );
}

// Build small, non-overlapping prose excerpts around the speaker's lines. Context comes
// only from the selected chapter, so read records cannot pull in later chapters.
export function buildRecapExcerpts(lines, speaker, radius = RECAP_CONTEXT_RADIUS) {
  if (!speaker) return [];
  const distance = Math.max(0, Math.min(10, Math.trunc(radius)));
  const prose = lines.filter(isReadingText).map((line) => ({
    index: line.index,
    speaker: line.speaker ?? '',
    text: storyLineText(line),
    focus: line.speaker === speaker,
  }));
  const ranges = [];
  for (const [position, line] of prose.entries()) {
    if (!line.focus) continue;
    const start = Math.max(0, position - distance);
    const end = Math.min(prose.length - 1, position + distance);
    const previous = ranges.at(-1);
    if (previous && start <= previous.end + 1) previous.end = Math.max(previous.end, end);
    else ranges.push({ start, end });
  }
  return ranges.map(({ start, end }) => ({
    start: prose[start].index,
    end: prose[end].index,
    lines: prose.slice(start, end + 1),
  }));
}
