import { readFile, writeFile, mkdir, rm, readdir } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { pinyin } from 'pinyin-pro';
import { parseCharacterNames } from '../src/lib/character-names.js';
import { plainStoryText } from '../src/features/reader/story-prose.js';
import { createStoryArtworkResolver } from '../src/features/scenes/story-art.js';
import { createStoryCoverResolver } from '../src/features/scenes/story-covers.js';
import { readStoryCatalog } from '../src/lib/story-catalog.js';
import { expandChapter } from '../src/lib/static-data.js';
import { operatorRecordIds } from '../src/features/catalog/catalog-groups.js';
const read = async (p) => JSON.parse(await readFile(p, 'utf8'));
const write = async (p, data) => writeFile(p, JSON.stringify(data));
// Export only public, reproducible content.
const out = 'public/data';
const { catalog, directory: source } = await readStoryCatalog();
const lock = await read('config/data-source.json');
if (catalog.snapshot.id !== lock.sha256)
  throw Error('Data snapshot differs from config/data-source.json; run data:bootstrap');
await mkdir(`${out}/chapters`, { recursive: true });
await rm(`${out}/story-music.json`, { force: true });
await rm('public/figure-source.json', { force: true });
const operators = catalog.operators ?? [];
const { dates: releaseDates } = await read('config/operator-release-dates.json');
const tagLabels = new Set(catalog.events.map(({ name }) => name).filter(Boolean));
await mkdir(`${out}/operators`, { recursive: true });
for (const operator of operators) {
  if (!/^char_[0-9a-zA-Z_]+$/.test(operator.id)) throw Error('Invalid operator ID');
  const path = `operators/${operator.id}.json`;
  const profile = await read(`${source}/${path}`);
  if (
    profile.id !== operator.id ||
    profile.name !== operator.name ||
    Boolean(profile.archive.length) !== operator.hasArchive ||
    Boolean(profile.modules.length) !== operator.hasModules
  )
    throw Error(`Operator profile does not match catalog: ${operator.id}`);
  if (Object.hasOwn(releaseDates, operator.id)) operator.releaseDate = releaseDates[operator.id];
  for (const facet of ['professions', 'birthplaces', 'races']) {
    for (const label of operator[facet] ?? []) tagLabels.add(label);
  }
  await write(`${out}/${path}`, profile);
}
catalog.operatorTagInitials = Object.fromEntries(
  [...tagLabels].map((label) => {
    const initials = pinyin(label.normalize('NFKC'), { pattern: 'first', toneType: 'none' });
    return [label, initials.match(/[a-z0-9]/i)?.[0].toUpperCase() ?? ''];
  }),
);
const records = await read(`${source}/search.json`);
const speakersWithLines = new Set();
for (const record of records) {
  record.text = plainStoryText(record.text);
  if (record.speaker && record.text.trim()) speakersWithLines.add(record.speaker);
}
catalog.speakersWithLines = [...speakersWithLines].sort();
catalog.characterNames = [
  ...parseCharacterNames(await readFile('config/character-names.txt', 'utf8')),
]
  .filter(([, enabled]) => enabled)
  .map(([name]) => name);
// Keep source tables and reports in the local projection only.
const { inventory, events, chapters, ...directory } = catalog;
await write(`${out}/catalog.json`, {
  ...directory,
  events: events.map(({ id, name, type, startTime }) => ({ id, name, type, startTime })),
  chapters: chapters.map(({ refs, textCount, optionTrace, hasChoices, ...chapter }) => chapter),
});

const coverSource = await read('config/story-cover-source.json');
const sceneArtwork = createStoryArtworkResolver(await read('config/scene-source.json'));
const readStoryCover = createStoryCoverResolver(coverSource, sceneArtwork, catalog.events);
const recordIds = operatorRecordIds(catalog);
await write(
  `${out}/reading-covers.json`,
  catalog.chapters
    .filter(({ id }) => !recordIds.has(id))
    .map((chapter) => {
      const { id, eventId, sha256, lineCount, code, title, tag } = chapter;
      const { eventName, cover } = readStoryCover(chapter);
      return { id, eventId, sha256, lineCount, eventName, code, title, tag, cover };
    }),
);

for (const { id } of chapters) {
  const path = `chapters/${id}.json`;
  const doc = await read(`${source}/${path}`);
  const { lines, ...chapter } = doc;
  const compact = { ...chapter, kinds: lines.map((line) => line.kind) };
  // Keep the full projection if a future source has fields we cannot reconstruct.
  await write(`${out}/${path}`, isDeepStrictEqual(expandChapter(compact), doc) ? compact : doc);
}
// Consecutive rows share a chapter ID. Keep source order even across shard boundaries.
const shards = [];
for (let i = 0; i < records.length; i += 20000) {
  const name = `search-${shards.length}.json`;
  const groups = [];
  for (const { chapter, index, speaker, text } of records.slice(i, i + 20000)) {
    if (groups.at(-1)?.[0] !== chapter) groups.push([chapter, []]);
    groups.at(-1)[1].push([index, speaker, text]);
  }
  await write(`${out}/${name}`, groups);
  shards.push(name);
}
await write(`${out}/search-manifest.json`, { snapshot: catalog.snapshot.id, shards });

// A smaller snapshot must not republish files left over from an earlier export.
async function prune(folder, pattern, keep) {
  for (const name of await readdir(folder)) {
    if (pattern.test(name) && !keep.has(name)) await rm(`${folder}/${name}`);
  }
}
await prune(out, /^search-\d+\.json$/, new Set(shards));
await prune(
  `${out}/chapters`,
  /^[a-f0-9]{24}\.json$/,
  new Set(chapters.map(({ id }) => `${id}.json`)),
);
await prune(
  `${out}/operators`,
  /^char_\w+\.json$/,
  new Set(operators.map(({ id }) => `${id}.json`)),
);
console.log(
  `Exported ${catalog.chapters.length} chapters and ${records.length} searchable lines (${shards.length} shards).`,
);
