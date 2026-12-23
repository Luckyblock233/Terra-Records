let worker,
  sequence = 0;
const pending = new Map();
export async function search(params, catalog, onProgress) {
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
      if (data.loaded) {
        for (const p of pending.values()) p.onProgress?.(data.loaded, data.total);
        return;
      }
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
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject, onProgress });
    worker.postMessage({ id, directory, params });
  });
}
