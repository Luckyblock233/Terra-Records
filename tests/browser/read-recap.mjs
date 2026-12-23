// Optional production acceptance test for Issue #5. Use a preview URL or serve dist/ directly:
// node tests/browser/read-recap.mjs [http://127.0.0.1:4321/Terra-Records/]
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { expandChapter } from '../../src/lib/static-data.js';
import { buildRecapExcerpts } from '../../src/features/operators/read-recap.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const base = new URL(process.argv[2] || 'http://localhost:4321/Terra-Records/');
if (!base.pathname.endsWith('/')) base.pathname += '/';
const catalog = JSON.parse(
  await readFile(new URL('../../public/data/catalog.json', import.meta.url), 'utf8'),
);
const ids = {
  readOlder: '850821161174d270acd3a8f2',
  unread: 'ad41bd192e177fe10e192163',
  readRecent: '472df38d4f9c907c351b776a',
  reading: '27e29d1eca2c0d36e5a01920',
  changed: '027778bed01880ed411c022a',
  operator: 'char_103_angel',
};
const titles = {
  readOlder: '雨落无声',
  unread: '荣誉之人',
  readRecent: '万箭所指',
  reading: '苦夜惊雷',
  changed: '恒久法则',
};
const event = catalog.events.find(({ id }) => id === 'act21side');
const chapter = (id) => catalog.chapters.find((entry) => entry.id === id);
const chapterData = async (id) =>
  JSON.parse(
    await readFile(new URL(`../../public/data/chapters/${id}.json`, import.meta.url), 'utf8'),
  );

function record(id, { status, updatedAt, index = null, percent, sourceHash }) {
  const entry = chapter(id);
  return {
    chapterId: id,
    eventId: entry.eventId,
    sourceHash: sourceHash ?? entry.sha256,
    snapshotId: catalog.snapshot.id,
    index,
    anchorIndex: index,
    anchorOffset: null,
    percent,
    updatedAt,
    status,
    statusAt: updatedAt ?? '2026-12-18T10:00:00.000Z',
    manual: false,
    eventName: event.name,
    title: entry.title,
  };
}

const records = [
  record(ids.readOlder, {
    status: 'read',
    updatedAt: '2026-12-20T12:00:00.000Z',
    index: 31,
    percent: 100,
  }),
  record(ids.unread, { status: 'unread', updatedAt: null, percent: 0 }),
  record(ids.readRecent, {
    status: 'read',
    updatedAt: '2026-12-21T12:00:00.000Z',
    index: 12,
    percent: 100,
  }),
  record(ids.reading, {
    status: 'reading',
    updatedAt: '2026-12-22T12:00:00.000Z',
    index: 11,
    percent: 50,
  }),
  record(ids.changed, {
    status: 'read',
    updatedAt: '2026-12-19T12:00:00.000Z',
    index: 1,
    percent: 100,
    sourceHash: '0'.repeat(64),
  }),
];

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
const context = await browser.newContext({
  viewport: { width: 1366, height: 900 },
  reducedMotion: 'reduce',
});
await context.route('**/*', async (route) => {
  const url = new URL(route.request().url());
  if (url.origin !== base.origin) return route.abort();
  if (process.argv[2]) return route.continue();
  if (!url.pathname.startsWith(base.pathname)) return route.abort();
  const relative =
    url.pathname.slice(base.pathname.length) + (url.pathname.endsWith('/') ? 'index.html' : '');
  return route.fulfill({ path: fileURLToPath(new URL('../../dist/' + relative, import.meta.url)) });
});
const errors = [];
function watch(page) {
  page.on('pageerror', (error) => errors.push(error.message));
  return page;
}
const page = watch(await context.newPage());

async function seedHistory() {
  await page.goto(new URL('favicon.svg', base).href);
  await page.evaluate(
    async ({ rows, state }) => {
      await new Promise((resolve, reject) => {
        const request = indexedDB.open('terra-reading-history', 1);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains('chapters'))
            db.createObjectStore('chapters', { keyPath: 'chapterId' });
          if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
        };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const transaction = db.transaction(['chapters', 'meta'], 'readwrite');
          for (const row of rows) transaction.objectStore('chapters').put(row);
          transaction.objectStore('meta').put(state, 'state');
          transaction.oncomplete = () => {
            db.close();
            resolve();
          };
          transaction.onerror = () => reject(transaction.error);
        };
      });
    },
    {
      rows: records,
      state: { id: catalog.snapshot.id, publishedAt: catalog.snapshot.publishedAt, migrated: true },
    },
  );
}

async function readStoredHistory() {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open('terra-reading-history', 1);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          // Queue behind any in-flight focus refresh, including its readonly transaction.
          const get = db.transaction('chapters', 'readwrite').objectStore('chapters').getAll();
          get.onsuccess = () => {
            db.close();
            resolve(
              get.result.map(({ chapterId, status, updatedAt, index, anchorIndex, percent }) => ({
                chapterId,
                status,
                updatedAt,
                index,
                anchorIndex,
                percent,
              })),
            );
          };
          get.onerror = () => reject(get.error);
        };
      }),
  );
}

async function expandFirstChapter(target) {
  const first = target.locator('#operatorRecap .recapChapter summary').first();
  await first.waitFor();
  assert.equal(await target.locator('.recapChapter[open], .recapLine').count(), 0);
  await first.click();
}

async function checkScrollableRecap(target) {
  await target.waitForSelector('#operatorRecap .recapChapter[open] .recapLine');
  const body = target.locator('.recapChapter[open] .recapBody');
  const scrolls = await body.evaluate((el) => {
    const title = el.parentElement.querySelector('summary');
    const top = title.getBoundingClientRect().top;
    el.scrollTop = el.scrollHeight;
    return (
      /^(auto|scroll)$/.test(getComputedStyle(el).overflowY) &&
      el.clientHeight < window.innerHeight &&
      el.scrollTop > 0 &&
      title.getBoundingClientRect().top === top
    );
  });
  assert.ok(scrolls, 'Long excerpts should scroll inside the chapter with its title in place');
}

async function openRecapFromCurrentLine(index = 11) {
  await page.locator(`#line-${index} button.speakerName`).click();
  await page.waitForSelector('#operatorDialog[open]');
  await expandFirstChapter(page);
  await page.waitForSelector('#operatorRecap .recapChapter[open] .recapLine');
  assert.equal(await page.locator('#operatorSectionTitle').innerText(), '已读回顾');
  assert.ok(await page.locator('#operatorRecap').isVisible());
  assert.equal(
    await page.locator('#operatorSections [data-section="recap"]').getAttribute('aria-current'),
    'page',
  );
  const sectionTypography = await page
    .locator('#operatorSections > :is(a, button)')
    .evaluateAll((links) =>
      links.map((link) => {
        const style = getComputedStyle(link);
        return {
          section: link.dataset.section,
          size: style.fontSize,
          weight: style.fontWeight,
          family: style.fontFamily,
          lineHeight: style.lineHeight,
        };
      }),
    );
  assert.ok(sectionTypography.length > 1);
  for (const entry of sectionTypography)
    assert.deepEqual(
      { ...entry, section: 'all' },
      { ...sectionTypography[0], section: 'all' },
      `section typography differs for ${entry.section}`,
    );
}

async function closeOperatorDialog() {
  await page.locator('#operatorClose').click();
  await page.waitForSelector('#operatorDialog', { state: 'hidden' });
}

const readingIds = async (target = page) =>
  target
    .locator('.recapChapter')
    .evaluateAll((entries) => entries.map((entry) => entry.dataset.chapterId));
const readingText = () => page.locator('#operatorRecap').innerText();
const readerState = () =>
  page.evaluate(() => ({
    url: location.href,
    selected: document.querySelector('#content .selected')?.id,
    scroll: document.querySelector('#readerView main').scrollTop,
    speaker: document.querySelector('#speaker').value,
  }));

async function checkStaleChapter(id, expectedIds) {
  const stale = watch(await context.newPage());
  // The catalog and saved hash agree, but a newer chapter file has already been deployed.
  await stale.route(`**/data/chapters/${id}.json`, async (route) => {
    const data = await chapterData(id);
    data.meta.sha256 = 'f'.repeat(64);
    await route.fulfill({ json: data });
  });
  await stale.goto(new URL(`operators/#${ids.operator}/recap`, base).href);
  await expandFirstChapter(stale);
  await stale.locator(`.recapChapter[data-chapter-id="${id}"]`).waitFor({ state: 'detached' });
  if (expectedIds.length) {
    await expandFirstChapter(stale);
    await stale
      .locator(`.recapChapter[data-chapter-id="${expectedIds[0]}"][open] .recapLine`)
      .first()
      .waitFor();
  } else {
    await stale.locator('#operatorRecap .recapEmpty').filter({ hasText: '暂无已读内容' }).waitFor();
  }
  assert.deepEqual(await readingIds(stale), expectedIds);
  assert.ok(!(await stale.locator('#operatorRecap').innerText()).includes(chapter(id).title));
  await stale.close();
}

try {
  await seedHistory();
  await page.goto(new URL('reader/', base).href);
  await page.waitForSelector('html:not([data-startup]) #title');
  await page.waitForFunction(
    (title) => document.querySelector('#title')?.textContent === title,
    titles.reading,
  );
  await page.waitForSelector('#line-11.selected');
  await page.waitForTimeout(500);
  const original = await readerState();
  assert.equal(original.selected, 'line-11');
  const historyBefore = await readStoredHistory();

  // Clicking a speaker name opens the recap by default. Only valid read chapters appear.
  await openRecapFromCurrentLine();
  assert.deepEqual(await readingIds(), [ids.readRecent, ids.readOlder]);
  assert.equal(await page.locator('#operatorRecap > .recapList:only-child').count(), 1);
  for (const title of ['万箭所指', '雨落无声']) assert.ok((await readingText()).includes(title));
  for (const hidden of ['IS-2', titles.unread, 'IS-4', titles.reading, 'IS-5', titles.changed])
    assert.equal((await readingText()).includes(hidden), false, `recap leaked ${hidden}`);
  assert.equal(
    await page
      .locator('#operatorRecap')
      .textContent()
      .then((text) => text.includes('恒久法则')),
    false,
  );
  assert.equal(
    await page.locator('.recapChapter[open]').getAttribute('data-chapter-id'),
    ids.readRecent,
  );

  const recentDocument = expandChapter(await chapterData(ids.readRecent));
  const expectedExcerpts = buildRecapExcerpts(recentDocument.lines, '能天使');
  const expectedQuotes = expectedExcerpts.flatMap(({ lines }) =>
    lines.filter(({ focus }) => focus).map(({ text }) => text),
  );
  const expectedContexts = expectedExcerpts.flatMap(({ lines }) =>
    lines.filter(({ focus }) => !focus).map(({ text }) => text),
  );
  assert.deepEqual(
    await page.locator('.recapChapter[open] .recapQuote').allInnerTexts(),
    expectedQuotes,
  );
  assert.deepEqual(
    await page.locator('.recapChapter[open] .recapContextText').allInnerTexts(),
    expectedContexts,
  );
  assert.ok(expectedContexts.length > 0);
  assert.match(await page.locator('.recapChapter[open] .recapChapterMeta').innerText(), /最近阅读/);
  assert.match(await page.locator('.recapChapter[open] .recapChapterMeta').innerText(), /叙拉古人/);
  assert.equal(await page.locator('.recapChapter[open] .recapLine').count(), expectedQuotes.length);
  assert.doesNotMatch(await readingText(), /\d+\s*条发言|\d+\s*处上下文节选|回到原文/);
  assert.equal(
    await page.locator('.recapChapter[open] button.recapLine[aria-label*="回到原文"]').count(),
    expectedQuotes.length,
  );
  await checkScrollableRecap(page);

  // Regaining window focus refreshes IndexedDB without collapsing or replacing the older excerpt.
  const older = page.locator(`.recapChapter[data-chapter-id="${ids.readOlder}"]`);
  await older.locator('summary').click();
  await older.locator('.recapLine').focus();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  assert.deepEqual(await readStoredHistory(), historyBefore);
  assert.equal(await older.locator('.recapLine:focus').count(), 1);
  assert.equal(await page.locator('.recapChapter[open]').count(), 2);

  // Closing the recap returns to the current paragraph and its existing progress.
  await closeOperatorDialog();
  assert.equal(await page.locator('#content .selected').getAttribute('id'), 'line-11');
  assert.equal(page.url(), original.url);
  assert.equal(await page.locator('#backToRecap').isHidden(), true);

  // A recap line temporarily opens its original paragraph and leaves the saved history untouched.
  await openRecapFromCurrentLine();
  const firstRecapLine = page.locator('.recapChapter[open] .recapLine').first();
  const jumpIndex = Number(await firstRecapLine.getAttribute('data-line-index'));
  await firstRecapLine.click();
  await page.waitForFunction(({ id, index }) => location.hash === `#${id}/${index}`, {
    id: ids.readRecent,
    index: jumpIndex,
  });
  await page.waitForSelector(`#line-${jumpIndex}.selected`);
  await page.waitForSelector('#backToRecap:not([hidden])');
  assert.equal(await page.locator('#title').innerText(), titles.readRecent);
  assert.ok(await page.locator('#adoptReadingPosition').isVisible());
  assert.equal(await page.locator('#operatorDialog').getAttribute('open'), null);
  assert.deepEqual(await readStoredHistory(), historyBefore);

  await page.locator('#backToRecap').click();
  await page.waitForSelector('#title:text-is("苦夜惊雷")');
  await page.waitForSelector('#line-11.selected');
  await page.waitForTimeout(400);
  assert.deepEqual(await readerState(), original);
  assert.equal(await page.locator('#backToRecap').isHidden(), true);
  assert.equal(await page.locator('#adoptReadingPosition').isHidden(), true);
  assert.deepEqual(await readStoredHistory(), historyBefore);

  // A filtered selection may differ from the saved resume position.
  await page.selectOption('#speaker', { label: '能天使' });
  const line = page.locator('#line-50');
  await line.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await line.click({ position: { x: 4, y: 4 } });
  const filtered = await readerState();
  assert.equal(filtered.selected, 'line-50');
  assert.equal(filtered.speaker, '能天使');
  await openRecapFromCurrentLine(50);
  await firstRecapLine.click();
  await page.locator('#backToRecap').click();
  await page.waitForSelector('#title:text-is("苦夜惊雷")');
  await page.waitForSelector('#line-50.selected');
  assert.deepEqual(await readerState(), filtered);
  assert.deepEqual(await readStoredHistory(), historyBefore);
  await page.click('#clearFilters');

  await checkStaleChapter(ids.readRecent, [ids.readOlder]);

  // The standalone operator profile routes to the same recap.
  const standalone = watch(await context.newPage());
  await standalone.setViewportSize({ width: 390, height: 844 });
  await standalone.goto(new URL(`operators/#${ids.operator}/recap`, base).href);
  await expandFirstChapter(standalone);
  await checkScrollableRecap(standalone);
  assert.deepEqual(await readingIds(standalone), [ids.readRecent, ids.readOlder]);
  assert.equal(await standalone.locator('#operatorSectionTitle').innerText(), '已读回顾');
  await standalone.setViewportSize({ width: 1366, height: 900 });
  const standaloneBody = standalone.locator('.recapChapter[open] .recapBody');
  const longHeight = await standaloneBody.evaluate((el) => el.clientHeight);

  // Unmarking a chapter as read removes its title and dialogue from the next recap.
  await page.locator('#openReaderHistory').click();
  await page.waitForSelector('#readingHistory[open]');
  await page.locator('.historyEntry [data-action="catalog"]').first().click();
  const status = page.locator(`.historyEntry .catalogStatus[data-chapter-id="${ids.readRecent}"]`);
  await status.waitFor();
  assert.equal(await status.getAttribute('data-status'), 'read');
  await status.click();
  await page.waitForFunction(
    (id) =>
      document.querySelector(`.historyEntry .catalogStatus[data-chapter-id="${id}"]`)?.dataset
        .status === 'unread',
    ids.readRecent,
  );
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#readingHistory', { state: 'hidden' });

  await openRecapFromCurrentLine();
  assert.deepEqual(await readingIds(), [ids.readOlder]);
  assert.equal((await readingText()).includes(titles.readRecent), false);
  assert.equal(await page.locator('.recapChapter[open] .recapLine').count(), 1);
  await closeOperatorDialog();

  // The already-open standalone profile updates through the shared reading-history store.
  await standalone.waitForFunction(() => document.querySelectorAll('.recapChapter').length === 1);
  assert.deepEqual(await readingIds(standalone), [ids.readOlder]);
  await expandFirstChapter(standalone);
  await standaloneBody.locator('.recapLine').waitFor();
  assert.ok(
    await standaloneBody.evaluate(
      (el, cap) => el.clientHeight < cap && el.clientHeight === el.scrollHeight,
      longHeight,
    ),
    'Short excerpts should fit their content without filling the height limit',
  );
  await standalone.goto(new URL('operators/#char_003_kalts/recap', base).href);
  await standalone.waitForFunction(() =>
    document.querySelector('#operatorRecap')?.textContent.includes('暂无已读内容'),
  );
  assert.equal(await standalone.locator('.recapChapter').count(), 0);
  await standalone.goto(new URL(`operators/#${ids.operator}/recap`, base).href);
  await standalone.locator('.recapChapter').waitFor();
  assert.equal(await standalone.locator('.recapChapter[open]').count(), 0);
  await standalone.close();
  await checkStaleChapter(ids.readOlder, []);

  // An operator record can look up ordinary stories without entering history itself.
  const remaining = await readStoredHistory();
  await page.goto(new URL('reader/record/#chapter=8ada6355914be8e710a88f8c&line=39', base).href);
  await page.waitForSelector('#line-39.selected');
  await openRecapFromCurrentLine(39);
  assert.deepEqual(await readingIds(), [ids.readOlder]);
  assert.deepEqual(await readStoredHistory(), remaining);

  // In 15-17 the same sentence names Kal'tsit in both languages.
  await page.goto(new URL('reader/#849cfea493e7257d6895e88f/48', base).href);
  await page.waitForSelector('#line-48.selected');
  for (const name of ["Kal'tsit", '凯尔希']) {
    await page.locator('#line-48 .characterMention').filter({ hasText: name }).click();
    await page.waitForSelector('#operatorDialog[open] #operatorSections [aria-current]');
    assert.equal(await page.locator('#operatorSectionTitle').innerText(), '已读回顾', name);
    await closeOperatorDialog();
  }

  assert.deepEqual(errors, []);
  console.log(
    'PASS  Read recap filtering, order, context, collapse, scrolling, focus, return, stale and unread removal, records and aliases',
  );
} finally {
  await browser.close();
}
