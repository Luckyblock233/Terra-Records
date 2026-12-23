import { appendSearchShard, queryRecords } from './search-engine.js';
import { readData } from '../../lib/static-data.js';

let catalog, dataset;
async function load() {
  const manifest = await readData('data/search-manifest.json');
  if (manifest.snapshot !== catalog.snapshot) throw Error('检索数据版本已更新，请刷新页面');
  const records = [];
  // Load sequentially to bound peak memory on mobile devices.
  for (const [i, name] of manifest.shards.entries()) {
    appendSearchShard(records, await readData(`data/${name}`));
    self.postMessage({ loaded: i + 1, total: manifest.shards.length });
  }
  return records;
}
self.onmessage = async ({ data: { id, directory, params } }) => {
  try {
    catalog ??= directory;
    dataset ??= load().catch((error) => {
      dataset = null;
      throw error;
    });
    self.postMessage({ id, result: queryRecords(await dataset, catalog, params) });
  } catch (error) {
    self.postMessage({ id, error: error.message });
  }
};
