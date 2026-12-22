// Run with Playwright and public/data/catalog.json. No preview server is needed.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = new URL('../../', import.meta.url);
const catalog = JSON.parse(await readFile(new URL('public/data/catalog.json', root), 'utf8'));
const chapters = catalog.chapters.filter((ch) => ['CW-5', 'BB-2'].includes(ch.code));
assert.equal(chapters.length, 4);
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
const context = await browser.newContext();
// Give local modules a shared, isolated browser origin to exercise real IndexedDB transactions.
await context.route('**/*', async (route) => {
  const path = new URL(route.request().url()).pathname;
  if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<title>Test</title>' });
  if (!/^\/src\/features\/(history|reader)\/[\w-]+\.js$/.test(path)) return route.abort();
  return route.fulfill({
    body: await readFile(new URL(path.slice(1), root)),
    contentType: 'text/javascript',
  });
});

async function openTab() {
  const tab = await context.newPage();
  await tab.goto('http://localhost/');
  await tab.evaluate(
    async ({ chapters, snapshot }) => {
      const { openHistory } = await import('/src/features/history/history-store.js');
      window.source = chapters;
      window.openStore = (meta = snapshot, list = chapters) => openHistory(meta, list);
      window.position = (i) => ({
        chapterId: chapters[i].id,
        index: i,
        anchorIndex: i + 1,
        anchorOffset: -5,
        percent: i * 10,
      });
    },
    { chapters, snapshot: catalog.snapshot },
  );
  return tab;
}

try {
  const a = await openTab();
  const b = await openTab();
  const migrated = await a.evaluate(async () => {
    const old = {
      ...position(1),
      sourceHash: source[1].sha256,
      updatedAt: new Date().toISOString(),
    };
    localStorage.setItem('terra-reading-position-' + 'a'.repeat(64), JSON.stringify(old));
    localStorage.setItem('terra-reading-position-' + 'b'.repeat(64), '{');
    window.store = await openStore();
    return store.groups();
  });
  assert.equal(migrated.length, 1);
  assert.equal(migrated[0].anchorOffset, -5);
  assert.equal(migrated[0].chapterId, chapters[1].id);
  await b.evaluate(async () => {
    window.store = await openStore();
  });
  await Promise.all([
    a.evaluate(() => store.save(position(2))),
    b.evaluate(() => store.save(position(3), true)),
  ]);
  await a.waitForFunction(() => store.status(source[3].id) === 'read');
  await b.waitForFunction(() => store.status(source[2].id) === 'reading');
  const oldKey = 'terra-reading-position-' + 'a'.repeat(64);
  assert.ok(await a.evaluate((key) => localStorage.getItem(key), oldKey));
  await a.evaluate(() => store.remove(source[1].eventId));
  assert.equal(await a.evaluate((key) => localStorage.getItem(key), oldKey), null);
  await b.waitForFunction(() => !store.get(source[1].id));
  assert.deepEqual(
    await b.evaluate(async () => {
      const reopened = await openStore();
      return [reopened.groups().length, ...source.map(({ id }) => reopened.status(id))];
    }),
    [1, 'unread', 'unread', 'reading', 'read'],
  );
  await b.evaluate(() => store.clear());
  // Even if a pre-upgrade tab writes its old position back, migration must not run twice.
  await a.evaluate(({ key, raw }) => localStorage.setItem(key, JSON.stringify(raw)), {
    key: oldKey,
    raw: migrated[0],
  });
  await a.waitForFunction(() => !store.latest());
  assert.equal(await a.evaluate(async () => (await openStore()).groups().length), 0);
  console.log('PASS  Migration, multi-tab synchronization and persistent deletion');

  // Even a failure after queuing the new mark must leave both the cache and the disk intact.
  await a.evaluate(() => store.save(position(0)));
  const result = await a.evaluate(async () => {
    const id = source[0].id;
    const before = store.get(id);
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      original.apply(this, args);
      throw new DOMException('Quota', 'QuotaExceededError');
    };
    let rejected = false;
    try {
      await store.markChapter(id, true);
    } catch {
      rejected = true;
    } finally {
      IDBObjectStore.prototype.put = original;
    }
    const durable = await openStore();
    return { before, rejected, cached: store.get(id), stored: durable.get(id) };
  });
  assert.ok(result.rejected);
  assert.equal(result.before.status, 'reading');
  assert.deepEqual(result.cached, result.before);
  assert.deepEqual(result.stored, result.before);
  const blocked = await openTab();
  assert.equal(
    await blocked.evaluate(async () => {
      Object.defineProperty(window, 'indexedDB', { value: undefined });
      return (await openStore()).groups().length;
    }),
    0,
  );
  const denied = await openTab();
  const memory = await denied.evaluate(async () => {
    for (const key of ['indexedDB', 'localStorage'])
      Object.defineProperty(window, key, {
        get() {
          throw new DOMException('Denied', 'SecurityError');
        },
      });
    const temporary = await openStore();
    await temporary.save(position(1));
    return [Boolean(temporary.warning), temporary.latest().chapterId];
  });
  assert.deepEqual(memory, [true, chapters[1].id]);
  console.log('PASS  Atomic rollback on quota failure and in-memory fallback');

  const next = {
    id: 'c'.repeat(64),
    publishedAt: new Date(Date.parse(catalog.snapshot.publishedAt) + 86400000).toISOString(),
  };
  const changed = await b.evaluate(async (snapshot) => {
    const list = structuredClone(source);
    list[0].sha256 = 'd'.repeat(64);
    window.newer = await openStore(snapshot, list);
    return newer.latest().availability;
  }, next);
  assert.equal(changed, 'changed');
  await assert.rejects(a.evaluate(() => store.save(position(0))));
  await b.evaluate(() => newer.save(position(0)));
  assert.equal(await b.evaluate(() => newer.latest().sourceHash), 'd'.repeat(64));
  console.log('PASS  Modified source and stale tab write protection');
} finally {
  await browser.close();
}
