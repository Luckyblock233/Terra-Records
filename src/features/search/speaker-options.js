import { directoryMatcher } from '../../lib/directory-search.js';
import { chapterTypeLabels } from '../catalog/catalog-groups.js';

const collator = new Intl.Collator('zh-CN', { numeric: true });

export function speakerStories(catalog) {
  const owners = new Map();
  for (const operator of catalog.operators) {
    for (const chapter of operator.recordChapters ?? []) owners.set(chapter, operator.name);
  }
  const records = new Map();
  for (const { id, eventId } of catalog.chapters) {
    if (owners.has(id)) records.set(eventId, owners.get(id));
  }
  const stories = new Map();
  for (const { id, name, type } of catalog.events) {
    const owner = records.get(id);
    stories.set(id, {
      id,
      type: owner ? 'RECORD' : type,
      label: owner ? owner + ' · ' + name : name,
    });
  }
  const types = { ...chapterTypeLabels, RECORD: '干员秘录' };
  const groups = Object.entries(types).map(([type, label]) => {
    const events = [...stories.values()].filter((story) => story.type === type);
    if (type !== 'MAINLINE') events.sort((a, b) => collator.compare(a.label, b.label));
    return { type, label, events };
  });
  return { stories, groups: groups.filter((group) => group.events.length) };
}

// The selected story constrains the candidates, not the eventual full-corpus search.
export function speakerOptions(
  entries,
  {
    operators,
    query = '',
    matchesOperator,
    partner,
    shared,
    sharedOnly,
    stories,
    type,
    event,
    frequency,
    names,
  },
) {
  const contains = directoryMatcher(query);
  const needle = query.trim().toLowerCase();
  const options = [];
  for (const { name, total, operators: profiles, eventIds } of entries) {
    if (name === partner || operators !== Boolean(profiles.length)) continue;
    const count = shared?.get(name) ?? 0;
    if (partner && sharedOnly && !count) continue;
    let detail;
    if (operators) {
      const profile = profiles.find(
        (op) =>
          matchesOperator(op) &&
          contains(op.name, op.id, ...(op.names ?? []), ...(op.professions ?? [])),
      );
      if (!profile) continue;
      detail = [
        profile.name !== name && profile.name,
        ...(profile.professions ?? []),
        ...(profile.birthplaces ?? []),
      ]
        .filter(Boolean)
        .join(' · ');
    } else {
      if (names && !names.has(name)) continue;
      if (frequency === 'single' && total !== 1) continue;
      if (frequency === 'multiple' && total < 2) continue;
      if (frequency === 'frequent' && total < 10) continue;
      const id = eventIds.find((id) => {
        const story = stories.get(id);
        return (
          (!type || story?.type === type) &&
          (!event || event === id) &&
          contains(name, story?.label)
        );
      });
      if (!id && (type || event || !contains(name))) continue;
      detail = stories.get(id)?.label;
    }
    const key = name.toLowerCase();
    const rank =
      !needle || key === needle ? 0 : key.startsWith(needle) ? 1 : key.includes(needle) ? 2 : 3;
    options.push({ name, total, detail, count, rank });
  }
  return options.sort(
    (a, b) =>
      a.rank - b.rank || b.count - a.count || b.total - a.total || collator.compare(a.name, b.name),
  );
}
