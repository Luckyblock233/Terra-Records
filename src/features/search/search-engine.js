import { hasStoryContent, plainStoryText } from '../reader/story-prose.js';

export function appendSearchShard(records, shard) {
  // The browser may still have flat rows cached from the previous deployment.
  for (const row of shard) {
    const [id, rows] = row;
    if (Array.isArray(rows)) {
      for (const [index, speaker, text] of rows) records.push([id, index, speaker, text]);
    } else records.push(row);
  }
}

function literalMatches(records, query, field) {
  if (!query || query.length > 100) throw Error('请输入 1–100 个字符');
  const needle = query.toLowerCase();
  return records.filter(
    (r) =>
      (field !== 'speaker' && r[3].toLowerCase().includes(needle)) ||
      (field !== 'text' && r[2].toLowerCase().includes(needle)),
  );
}

const pairDistances = new Map([
  ['chapter', Infinity],
  ['near', 5],
  ['adjacent', 0],
]);

function pairMatches(records, { people, distance }) {
  const names = Array.isArray(people)
    ? people.map((name) => (typeof name === 'string' ? name.trim() : ''))
    : [];
  if (names.length !== 2 || !names[0] || !names[1]) throw Error('请输入两名发言人的完整标签');
  if (names[0] === names[1]) throw Error('请选择两名不同的发言人');
  const maxGap = pairDistances.get(distance);
  if (maxGap === undefined) throw Error('请选择有效的发言间距');

  const matches = [];
  let chapter, counts, previous, closest;
  let gap = 0;
  // Shards are already joined in source order. Commands omitted from the index do not add distance.
  for (const row of records) {
    const [id, index, speaker, text] = row;
    if (chapter !== id) {
      chapter = id;
      // All hits in this chapter share the final totals, even those before the last speech.
      counts = [0, 0];
      previous = null;
      closest = null;
      gap = 0;
    }
    if (!text.trim()) continue;
    const person = names.indexOf(speaker.trim());
    if (person < 0) {
      gap++;
      continue;
    }
    counts[person]++;
    if (previous && previous.person !== person && gap <= maxGap) {
      const details = { partner: { index, speaker, text }, gap, counts };
      if (distance !== 'chapter') matches.push([...previous.row, details]);
      else if (!closest || gap < closest.gap) {
        if (closest) matches.pop();
        matches.push([...previous.row, details]);
        closest = details;
      }
    }
    // Keep the last line of a turn, so A A B B yields only the inner A → B pair.
    previous = { row, person };
    gap = 0;
  }
  return matches;
}

export function queryRecords(records, catalog, params) {
  const pair = params.mode === 'pair';
  const query = pair ? '' : (params.q || '').trim();
  const matches = pair
    ? pairMatches(records, params)
    : literalMatches(records, query, params.field);
  const counts = new Map();
  matches.forEach((r) => counts.set(r[0], (counts.get(r[0]) || 0) + 1));
  const events = new Map(catalog.events.map((e) => [e.id, e.name]));
  const chapters = catalog.chapters
    .filter((c) => counts.has(c.id))
    .map((c) => ({ ...c, eventName: events.get(c.eventId) || c.eventId, count: counts.get(c.id) }));
  const meta = new Map(chapters.map((c) => [c.id, c]));
  const visible = params.chapter ? matches.filter((r) => r[0] === params.chapter) : matches;
  const total = visible.length,
    pages = Math.max(1, Math.ceil(total / 50));
  const page = Math.max(1, Math.min(Number(params.page) || 1, pages));
  const offset = (page - 1) * 50;
  return {
    query,
    page,
    pages,
    total,
    globalTotal: matches.length,
    chapterCount: chapters.length,
    chapters,
    start: total ? offset + 1 : 0,
    end: Math.min(total, offset + 50),
    results: visible.slice(offset, offset + 50).map(([chapter, index, speaker, text, details]) => ({
      ...meta.get(chapter),
      chapter,
      index,
      speaker,
      text,
      ...details,
    })),
  };
}

export function contextLines(doc, index, radius) {
  const readable = doc.lines.filter((l) => hasStoryContent(l) || l.index === index);
  const center = readable.findIndex((l) => l.index === index);
  if (center < 0) throw Error('段落编号无效');
  const start = Math.max(0, center - radius),
    end = Math.min(readable.length, center + radius + 1);
  return {
    beforeCount: center - start,
    afterCount: end - center - 1,
    hasEarlier: start > 0,
    hasLater: end < readable.length,
    lines: readable.slice(start, end).map((l) => ({
      ...l,
      text: plainStoryText(
        l.text ||
          (l.kind === 'branch'
            ? '分支引用：' + (l.raw.attributes?.references ?? '未提供')
            : l.raw.attributes?.options),
      ),
    })),
  };
}
