import { readChapter } from '../../lib/static-data.js';
let worker,
  sequence = 0;
const pending = new Map();
export async function search(params, catalog) {
  let directory;
  if (!worker) {
    // Reuse the reader's directory without cloning large lists of speakers or operators.
    directory = {
      snapshot: catalog.snapshot.id,
      events: catalog.events,
      chapters: catalog.chapters.map(({ id, eventId, code, title, tag, member }) => ({
        id,
        eventId,
        code,
        title,
        tag,
        member,
      })),
    };
    worker = new Worker(new URL('./search-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      const p = pending.get(data.id);
      if (!p) return;
      pending.delete(data.id);
      data.error ? p.reject(Error(data.error)) : p.resolve(data.result);
    };
    worker.onerror = () => {
      pending.forEach((p) => p.reject(Error('搜索线程启动失败，请刷新重试')));
      pending.clear();
      worker.terminate();
      worker = null;
    };
  }
  const result = await new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, directory, params });
  });
  const docs = new Map(
    await Promise.all(
      [...new Set(result.results.map((r) => r.chapter))].map(async (id) => [
        id,
        await readChapter(id),
      ]),
    ),
  );
  result.results = result.results.map((r) => {
    const line = docs.get(r.chapter).lines[r.index];
    return { ...r, sourceId: line.sourceId, pointer: line.pointer, kind: line.kind };
  });
  return result;
}
