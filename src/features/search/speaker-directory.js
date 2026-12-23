function increment(counts, key) {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

export function createSpeakerDirectory(catalog) {
  const tags = new Map();
  const folded = new Map();
  for (const raw of catalog.speakersWithLines) {
    const name = raw.trim();
    if (!name || tags.has(name)) continue;
    tags.set(name, { chapters: [], operators: [] });
    const key = name.toLowerCase();
    // A case-insensitive lookup is safe only when it identifies one original tag.
    folded.set(key, folded.has(key) ? '' : name);
  }
  function resolve(text) {
    const name = typeof text === 'string' ? text.trim() : '';
    return tags.has(name) ? name : (folded.get(name.toLowerCase()) ?? '');
  }

  const selectable = new Map();
  for (const operator of catalog.operators ?? []) {
    for (const name of new Set([operator.name, ...(operator.names ?? [])])) {
      const tag = tags.get(name);
      if (!tag) continue;
      const key = operator.id ?? operator;
      if (!selectable.has(key)) selectable.set(key, operator);
      const profile = selectable.get(key);
      if (!tag.operators.includes(profile)) tag.operators.push(profile);
    }
  }

  // Share each chapter's set across its speakers instead of storing every possible pair.
  const chapters = new Map();
  for (const chapter of catalog.chapters) {
    const key = chapter.id ?? chapter;
    if (!chapters.has(key)) chapters.set(key, { eventId: chapter.eventId, names: new Set() });
    const group = chapters.get(key);
    for (const raw of chapter.speakers) {
      const name = raw.trim();
      const tag = tags.get(name);
      if (!tag || group.names.has(name)) continue;
      group.names.add(name);
      tag.chapters.push(group);
    }
  }
  const entries = Array.from(tags, ([name, { chapters, operators }]) => {
    const counts = new Map();
    for (const { eventId } of chapters) {
      if (eventId) increment(counts, eventId);
    }
    const eventIds = [...counts.keys()].sort((a, b) => counts.get(b) - counts.get(a));
    return { name, total: chapters.length, operators, eventIds };
  });

  function sharedCounts(partner) {
    const counts = new Map();
    const selected = resolve(partner);
    for (const { names } of tags.get(selected)?.chapters ?? []) {
      for (const name of names) {
        if (name !== selected) increment(counts, name);
      }
    }
    return counts;
  }

  return { resolve, entries, operators: [...selectable.values()], sharedCounts };
}
