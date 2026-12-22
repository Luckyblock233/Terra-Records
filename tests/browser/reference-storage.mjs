// Run with Playwright. No build, game data or preview server is needed.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = new URL('../../src/features/references/', import.meta.url);
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
const context = await browser.newContext();
await context.route('**/*', async (route) => {
  const path = new URL(route.request().url()).pathname;
  if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<title>Test</title>' });
  if (!['/store.js', '/model.js'].includes(path)) return route.abort();
  return route.fulfill({
    body: await readFile(new URL(path.slice(1), root)),
    contentType: 'text/javascript',
  });
});

async function openTab(broadcast = true, url = 'http://localhost/') {
  const page = await context.newPage();
  await page.goto(url);
  await page.evaluate(async (broadcast) => {
    if (!broadcast) Object.defineProperty(window, 'BroadcastChannel', { value: undefined });
    const { openReferenceStore } = await import('/store.js');
    window.store = await openReferenceStore();
    window.changes = [];
    store.subscribe(({ type }) => changes.push(type));
    window.story = (index) => ({
      kind: 'story',
      source: { chapterId: 'chapter', index },
      quote: '原文 ' + index,
    });
    window.readDisk = async () => {
      const fresh = await openReferenceStore();
      const records = fresh.list();
      fresh.close();
      return records;
    };
  }, broadcast);
  return page;
}

async function checkCollectionNames() {
  // A separate origin keeps these records isolated. Neither tab sees the other's broadcasts.
  const url = 'http://localhost:4321/';
  const a = await openTab(false, url);
  const b = await openTab(false, url);
  const create = (tab, name) => tab.evaluate((name) => store.createCollection(name), name);
  const rename = (tab, id, name) =>
    tab.evaluate(({ id, name }) => store.renameCollection(id, name), { id, name });
  const state = () =>
    a.evaluate(async () => ({
      active: store.activeCollection(),
      remembered: localStorage.getItem('terra-reference-active-v1'),
      records: await readDisk(),
    }));
  const first = await create(a, '  A   组 ');
  const second = await create(b, 'a 组');
  assert.equal(first.name, 'A 组');
  assert.deepEqual(await rename(a, first.id, 'A\t组'), first);
  await a.evaluate((id) => store.addReference(story(1), id), first.id);
  const before = await state();
  await assert.rejects(create(a, ' a   组 '), /名称已存在/);
  await assert.rejects(rename(a, first.id, 'a\t组'), /名称已存在/);
  assert.deepEqual(await state(), before);

  async function claim(...writes) {
    const results = await Promise.allSettled(writes);
    const wins = results.filter(({ status }) => status === 'fulfilled');
    assert.equal(wins.length, 1);
    assert.match(results.find(({ status }) => status === 'rejected').reason.message, /名称已存在/);
    return wins[0].value;
  }
  const created = await claim(create(a, '  同  名 '), create(b, '同 名'));
  const renamed = await claim(rename(a, first.id, '新 名'), rename(b, second.id, ' 新\t名 '));
  const records = await a.evaluate(() => readDisk());
  assert.equal(records.length, 3);
  assert.equal(records.filter(({ name }) => name === '同 名').length, 1);
  for (const old of before.records) {
    const current = records.find(({ id }) => id === old.id);
    const expected =
      old.id === renamed.id ? { ...old, name: '新 名', updatedAt: renamed.updatedAt } : old;
    assert.deepEqual(current, expected);
  }

  await b.evaluate(() => store.refresh());
  await a.evaluate((id) => store.deleteCollection(id), created.id);
  const reused = await create(b, '同 名');
  assert.notEqual(reused.id, created.id);

  // Simulate an older version that allowed duplicate names.
  await b.evaluate(
    (row) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('terra-reference-collections');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction('collections', 'readwrite');
          tx.oncomplete = () => resolve();
          tx.onabort = () => reject(tx.error);
          tx.objectStore('collections').add({ ...row, id: 'legacy' });
          open.result.close();
        };
      }),
    reused,
  );
  await b.evaluate(() => store.refresh());
  assert.deepEqual(await rename(b, reused.id, ' 同   名 '), reused);
  await assert.rejects(create(a, '同 名'), /名称已存在/);
  await b.evaluate(() => store.addReference(story(2), 'legacy'));
  const legacy = (await b.evaluate(() => readDisk())).filter(({ name }) => name === '同 名');
  assert.equal(legacy.length, 2);
  assert.deepEqual(
    legacy.find(({ id }) => id === reused.id),
    reused,
  );
  assert.equal(legacy.find(({ id }) => id === 'legacy').items.length, 1);
  console.log('PASS  Atomic collection names, deletion, reuse and legacy duplicates');
}

try {
  // Disable notifications so each write starts with a genuinely stale local cache.
  const a = await openTab(false);
  await assert.rejects(
    a.evaluate(() => store.addReference({ ...story(0), quote: '' })),
    /原文为空/,
  );
  assert.deepEqual(await a.evaluate(() => readDisk()), []);
  const [first, second] = await a.evaluate(() =>
    Promise.all([store.addReference(story(0)), store.addReference(story(1))]),
  );
  const id = first.collectionId;
  assert.equal(second.collectionId, id);
  const b = await openTab(false);
  const save = (tab, item, note) =>
    tab.evaluate(({ item, note }) => store.setAnnotation(item.collectionId, item.itemId, note), {
      item,
      note,
    });
  assert.deepEqual(await Promise.all([save(a, first, '甲'), save(b, second, '乙')]), [true, true]);
  assert.deepEqual(
    await b.evaluate(async () => (await readDisk())[0].items.map((item) => item.annotation)),
    ['甲', '乙'],
  );
  const add = (tab, index) =>
    tab.evaluate(({ id, index }) => store.addReference(story(index), id), { id, index });
  await Promise.all([add(a, 2), add(b, 3)]);
  const duplicate = await Promise.all([add(a, 4), add(b, 4)]);
  assert.equal(duplicate[0].itemId, duplicate[1].itemId);
  assert.equal(duplicate.filter(({ added }) => added).length, 1);
  const [saved] = await a.evaluate(() => readDisk());
  assert.deepEqual(saved.items.map((item) => item.source.index).sort(), [0, 1, 2, 3, 4]);
  assert.deepEqual(
    saved.items.slice(0, 2).map((item) => item.annotation),
    ['甲', '乙'],
  );
  console.log('PASS  Concurrent annotations, additions and deduplication without broadcasts');

  await a.evaluate((id) => store.renameCollection(id, '已改名'), id);
  const removed = await b.evaluate(
    (item) => store.removeItem(item.collectionId, item.itemId),
    first,
  );
  assert.equal(removed.collection.name, '已改名');
  await assert.rejects(save(a, first, '过期'), /未找到/);
  await a.evaluate((item) => store.moveItem(item.collectionId, item.itemId, 1), second);
  await b.evaluate(
    ({ collection, removed, index }) => store.restoreItem(collection.id, removed, index),
    removed,
  );
  const [restored] = await a.evaluate(() => readDisk());
  assert.equal(restored.items[0].annotation, '甲');
  assert.equal(restored.items[2].annotation, '乙');
  assert.deepEqual(
    await a.evaluate(async () => {
      changes.length = 0;
      window.dispatchEvent(new Event('focus'));
      await store.flush();
      return [store.activeCollection(), changes];
    }),
    [restored, ['external']],
  );
  assert.deepEqual(
    await a.evaluate(async () => {
      changes.length = 0;
      await store.refresh();
      return changes;
    }),
    [],
  );
  console.log(
    'PASS  Stale edits preserve renames and ordering, focus refresh skips unchanged data',
  );

  // Fail after put has queued a real write. Both the durable and cached versions must survive.
  const failure = await a.evaluate(async (item) => {
    changes.length = 0;
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      original.apply(this, args);
      throw new DOMException('Quota', 'QuotaExceededError');
    };
    let reason;
    try {
      await store.setAnnotation(item.collectionId, item.itemId, '不应保存');
    } catch (error) {
      reason = error.name;
    } finally {
      IDBObjectStore.prototype.put = original;
    }
    return [reason, store.activeCollection(), await readDisk(), changes];
  }, first);
  assert.deepEqual(failure, ['QuotaExceededError', restored, [restored], []]);
  // A duplicate ID rejects asynchronously, after IDBObjectStore.add has returned.
  await assert.rejects(
    a.evaluate(async () => {
      crypto.randomUUID = () => store.activeId();
      try {
        await store.createCollection('重复 ID');
      } finally {
        delete crypto.randomUUID;
      }
    }),
    /ConstraintError/,
  );
  assert.deepEqual(await a.evaluate(async () => [store.list(), await readDisk(), changes]), [
    [restored],
    [restored],
    [],
  ]);
  assert.equal(await save(a, first, '恢复保存'), true);
  await b.evaluate(async () => {
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    await store.flush();
  });
  assert.equal(await b.evaluate(() => store.activeCollection().items[0].annotation), '恢复保存');
  await a.evaluate((id) => store.deleteCollection(id), id);
  await assert.rejects(save(b, first, '过期'), /已不存在/);
  assert.equal(await b.evaluate((id) => store.get(id), id), null);
  await assert.rejects(add(b, 5), /已不存在/);
  assert.deepEqual(await b.evaluate(() => readDisk()), []);
  console.log('PASS  Atomic rollback and stale writes cannot resurrect deleted collections');

  const sender = await openTab();
  const receiver = await openTab();
  const created = await sender.evaluate(() => store.createCollection('广播'));
  await receiver.waitForFunction((id) => store.get(id)?.name === '广播', created.id);
  await receiver.evaluate((id) => store.deleteCollection(id), created.id);
  await sender.waitForFunction((id) => !store.get(id), created.id);
  console.log('PASS  BroadcastChannel keeps open tabs in sync');
  await checkCollectionNames();
} finally {
  await browser.close();
}
