import { sitePath } from '../../lib/routes.js';
import { readData } from '../../lib/static-data.js';
import { initHistoryDialog } from './history-dialog.js';
import { openHistory } from './history-store.js';

// Outside the reader the compact cover index already contains the full event lists.
let loadingStore;
export function loadSiteHistory() {
  loadingStore ??= (async () => {
    const { snapshotId, snapshotPublishedAt, recordIds } =
      document.getElementById('readingHistory').dataset;
    const chapters = await readData('data/reading-covers.json');
    if (!chapters.every((chapter) => chapter.eventId)) throw Error('剧情目录需要刷新。');
    return openHistory(
      { id: snapshotId, publishedAt: snapshotPublishedAt },
      chapters,
      new Set(recordIds.split(' ')),
    );
  })().catch((error) => {
    loadingStore = null;
    throw error;
  });
  return loadingStore;
}

export async function initSiteHistory({ eager = false } = {}) {
  const store = eager ? await loadSiteHistory() : null;
  initHistoryDialog({
    store,
    loadStore: loadSiteHistory,
    onResume: (id) => location.assign(sitePath('reader/#' + id)),
  });
  return store;
}
