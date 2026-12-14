import { sitePath } from './routes.js';

export async function readData(path) {
  const response = await fetch(sitePath(path));
  if (!response.ok) throw Error(`数据加载失败 (${response.status})`);
  return response.json();
}

// The Python projection classifies each line. Its other fields already exist in storyList.
export function expandChapter(doc) {
  if (doc.lines) return doc;
  const { kinds, ...chapter } = doc;
  chapter.lines = chapter.raw.storyList.map((raw, index) => {
    const kind = kinds[index];
    const attrs = raw.attributes ?? {};
    return {
      index,
      sourceId: raw.id ?? null,
      pointer: `/storyList/${index}`,
      kind,
      speaker: kind === 'dialogue' ? attrs.name : '',
      text: attrs.content ?? attrs.text ?? '',
      raw,
    };
  });
  return chapter;
}

export async function readChapter(id) {
  return expandChapter(await readData(`data/chapters/${encodeURIComponent(id)}.json`));
}
