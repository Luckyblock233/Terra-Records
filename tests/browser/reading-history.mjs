// Optional production smoke test. Use a local preview with real story data and Playwright.
// node tests/browser/reading-history.mjs http://localhost:4321/Terra-Records/
// Omit the URL to serve dist/ directly through Playwright without a network listener.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const base = new URL(process.argv[2] || 'http://localhost:4321/Terra-Records/');
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
const errors = [];

async function openPage(mobile = false) {
  const page = await browser.newPage({
    baseURL: base.href,
    viewport: mobile ? { width: 375, height: 812 } : { width: 1366, height: 900 },
    hasTouch: mobile,
    isMobile: mobile,
    reducedMotion: 'reduce',
  });
  page.on('pageerror', (error) => errors.push(error.message));
  // Exercise the built reader independently of the artwork host.
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== base.origin) return route.abort();
    if (process.argv[2]) return route.continue();
    if (!url.pathname.startsWith(base.pathname)) return route.abort();
    const relative =
      url.pathname.slice(base.pathname.length) + (url.pathname.endsWith('/') ? 'index.html' : '');
    const path = fileURLToPath(new URL('../../dist/' + relative, import.meta.url));
    await route.fulfill({ path });
  });
  await page.goto('./');
  return page;
}

const entry = (chapter) => `.historyEntry[data-chapter-id="${chapter.id}"]`;
const lines = '#content [data-reading-index]';
async function checkChapter(page, chapter) {
  await page.waitForURL((url) => url.hash.split('/')[0] === '#' + chapter.id);
  await page.waitForSelector(lines);
  assert.equal(await page.textContent('#title'), chapter.title);
}

async function openHistory(page, viaMenu = false) {
  if (await page.isVisible('#readerView')) {
    if (viaMenu) {
      await page.click(
        (await page.isVisible('#readerSiteToggle')) ? '#readerSiteToggle' : '#readerRailToggle',
      );
      await page.click('#readerSiteNav [data-open-history]');
    } else await page.click('#openReaderHistory');
  } else await page.click('#openHeaderHistory');
  await page.waitForSelector('#readingHistory[open]');
  for (const id of ['readingHistory', 'historyScroll']) {
    assert.ok(await page.locator('#' + id).evaluate((el) => el.scrollWidth <= el.clientWidth), id);
  }
}

async function choose(page, chapter) {
  await page.click('#catalogToggle');
  await page.fill(
    '#catalogSearch',
    chapter.code ? chapter.code + ' ' + chapter.tag : chapter.title,
  );
  await page.press('#catalogSearch', 'Enter');
  await page.locator('.catalogChapter').filter({ hasText: chapter.title }).first().click();
  await checkChapter(page, chapter);
}

async function selectParagraph(page, n) {
  const line = page.locator(lines).nth(n);
  await line.click({ position: { x: 4, y: 4 } });
  const index = await line.getAttribute('data-reading-index');
  await page.waitForSelector('#line-' + index + '.selected');
  return index;
}

async function checkCompletion(page, chapter) {
  await page.selectOption('#mode', 'all');
  await page
    .locator(lines)
    .last()
    .click({ position: { x: 4, y: 4 } });
  await page.selectOption('#mode', 'raw');
  await page.click('#clearFilters');
  await page.selectOption('#speaker', { index: 1 });
  await page
    .locator(lines)
    .last()
    .click({ position: { x: 4, y: 4 } });
  await page.click('#clearFilters');
  await page.click('#railGroupCatalog');
  await page.waitForSelector('.catalogChapter[aria-current] + .catalogStatus[data-status=reading]');
  await page.keyboard.press('Escape');
  await page.locator(lines).first().hover();
  await page.mouse.wheel(0, 100000);
  await page.waitForFunction(() => {
    const main = document.querySelector('#readerView main');
    return main.scrollTop > 0 && main.scrollTop + main.clientHeight >= main.scrollHeight - 1;
  });
  await openHistory(page, true);
  await page
    .locator(entry(chapter) + ' .historyProgress')
    .filter({ hasText: /已读 1 \// })
    .waitFor();
  await page.keyboard.press('Escape');
}

async function checkGroupCompletion(page, group, partial) {
  await choose(page, group[0]);
  for (const [i, chapter] of group.entries()) {
    if (i) {
      await page.click('#next');
      await checkChapter(page, chapter);
    }
    // The final paragraph is visible here, with some trailing padding still below the fold.
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await page.locator(lines).first().hover();
    const delta = await page
      .locator('#readerView main')
      .evaluate((main) => main.scrollHeight - main.clientHeight - main.scrollTop - 30);
    assert.ok(delta > 0);
    await page.mouse.wheel(0, delta);
    await page.waitForFunction(() => {
      const main = document.querySelector('#readerView main');
      return Math.abs(main.scrollHeight - main.clientHeight - main.scrollTop - 30) <= 1;
    });
    await openHistory(page);
    const status = i + 1 === group.length ? 'read' : 'reading';
    await page
      .locator(entry(chapter) + '[data-status=' + status + '] .historyProgress')
      .filter({ hasText: `已读 ${i + 1} / ${group.length} 篇` })
      .waitFor();
    if (status === 'reading') await page.keyboard.press('Escape');
  }
  await page.selectOption('#historyStatus', 'read');
  assert.equal(await page.locator('.historyEntry').count(), 1);
  assert.ok(await page.isVisible(entry(group.at(-1))));
  await page.selectOption('#historyStatus', 'reading');
  assert.equal(await page.locator('.historyEntry').count(), 1);
  assert.match(await page.textContent(entry(partial) + ' .historyProgress'), /已读 1 \//);
  await page.keyboard.press('Escape');
}

async function checkOperators(page) {
  await page.goto('operators/#char_103_angel/records');
  const link = page.locator('.operatorRecordList a').first();
  await link.click();
  const frame = page.frameLocator('#recordReaderFrame');
  await frame.locator(lines).first().waitFor();
  await frame.locator('#recordReaderBack').click();
  await page.waitForSelector('#recordReader', { state: 'hidden' });
  assert.ok(await link.isVisible());
  await page.click('#operatorSections [data-section=speech]');
  await page.locator('.speakerGroup > summary').first().click();
  await page.locator('.speakerChapter > summary:visible').first().click();
  await page.locator('.speakerLine').first().click();
  await page.waitForSelector('#adoptReadingPosition');
  await page.goBack();
  await page.waitForSelector('#operatorSpeech');
}

async function checkSearch(page) {
  await page.click('#readerSiteToggle');
  await page.click('#readerSiteSearch');
  await page.fill('#globalQuery', '切尔诺伯格');
  await page.press('#globalQuery', 'Enter');
  await page.locator('.searchContext summary').first().click({ timeout: 60000 });
  await page.locator('.contextLine:not(.contextHit)').first().click();
  await page.waitForSelector('#adoptReadingPosition');
  assert.match(await page.textContent('#searchHighlightLabel'), /切尔诺伯格/);
  await page.click('#backToSearch');
  await page.waitForSelector('.searchContext[open] .contextHit');
  await page.locator('.searchHit .result').first().click();
  await page.waitForSelector('#adoptReadingPosition');
  await page.goBack();
  await page.waitForSelector('.searchContext[open] .contextHit');
  await page.goForward();
  await page.waitForSelector('#adoptReadingPosition');
  await page.reload();
  await page.waitForSelector('#adoptReadingPosition');
  assert.match(await page.textContent('#searchHighlightLabel'), /切尔诺伯格/);
  await page.click('#backToSearch');
  await page.waitForSelector('#results .result', { timeout: 60000 });
  assert.equal(await page.inputValue('#globalQuery'), '切尔诺伯格');
}

async function checkClear(page, chapter) {
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.click('#historyClear');
  assert.ok(await page.isVisible(entry(chapter)));
  page.once('dialog', (dialog) => dialog.accept());
  await page.click('#historyClear');
  await page.waitForSelector('#historyEmpty');
  await page.reload();
  await openHistory(page);
  await page.waitForSelector('#historyEmpty');
  assert.equal(await page.getAttribute('html', 'data-theme'), 'light');
  assert.equal(
    await page.evaluate(() => localStorage.getItem('terra-reader-player-name-v1')),
    'ExampleName',
  );
}

async function checkInlineCatalog(page, chapter, viaMenu = false) {
  const url = page.url();
  const position = () =>
    page.evaluate(() => ({
      scroll: window.scrollY,
      reader: document.querySelector('#readerView main')?.scrollTop,
      selection: document.querySelector('#content .selected')?.id,
    }));
  const initial = await position();
  await openHistory(page, viaMenu);
  await page.fill('#historySearch', chapter.code);
  const catalog = entry(chapter) + ' [data-action=catalog]';
  await page.click(catalog);
  await page.waitForSelector(entry(chapter) + ' .catalogChapter');
  assert.equal(page.url(), url);
  assert.equal(await page.getAttribute(catalog, 'aria-expanded'), 'true');
  assert.equal(await page.locator('dialog[open]').count(), 1);
  assert.ok(await page.isVisible('#readingHistory'));
  await page.keyboard.press('Escape');
  await page.waitForSelector(catalog + '[aria-expanded=false]:focus');
  assert.equal(await page.inputValue('#historySearch'), chapter.code);
  await page.keyboard.press('Escape');
  await page.waitForSelector('#readingHistory', { state: 'hidden' });
  assert.equal(page.url(), url);
  assert.deepEqual(await position(), initial);
}

async function checkMobile(chapter) {
  const mobile = await openPage(true);
  for (const width of [320, 360, 375, 390, 420, 430, 500, 850]) {
    await mobile.setViewportSize({ width, height: 812 });
    assert.ok(
      await mobile
        .locator('.appHeader')
        .evaluate(
          (header) =>
            header.scrollWidth <= header.clientWidth &&
            header.querySelector('#openHeaderHistory').getBoundingClientRect().width >= 32,
        ),
      'header at ' + width,
    );
  }
  await mobile.setViewportSize({ width: 375, height: 812 });
  await mobile.goto('reader/#' + chapter.id);
  await checkChapter(mobile, chapter);
  const selected = await selectParagraph(mobile, 8);
  await mobile.goto('./');
  await openHistory(mobile);
  await mobile.selectOption('#historyStatus', 'reading');
  await mobile.waitForSelector(entry(chapter) + '[data-status=reading]');
  assert.equal(await mobile.locator('.historyEntry').count(), 1);
  await mobile.tap(entry(chapter) + ' [data-action=resume]');
  await checkChapter(mobile, chapter);
  await mobile.waitForSelector('#line-' + selected + '.selected');
  await checkInlineCatalog(mobile, chapter, true);
  const url = mobile.url();
  await openHistory(mobile);
  await mobile.tap(entry(chapter) + ' [data-action=catalog]');
  await mobile.waitForSelector('#historyEntries .catalogChapter[aria-current]');
  assert.equal(mobile.url(), url);
  assert.ok(
    await mobile.locator('#historyScroll').evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  const toggle = '#historyEntries .catalogChapter[aria-current] + button.catalogStatus';
  await mobile.tap(toggle);
  await mobile.waitForSelector(toggle + '[aria-pressed=true][data-status=read]');
  assert.match(await mobile.textContent(entry(chapter) + ' .historyProgress'), /已读 1 \//);
  await mobile.keyboard.press('Escape');
  await mobile.waitForSelector('#historyEntries [data-action=catalog][aria-expanded=false]');
  await mobile.tap(entry(chapter) + ' [data-action=catalog]');
  await mobile.waitForSelector(toggle + '[aria-pressed=true]');
  await mobile.tap('#historyClose');
  await mobile.waitForSelector('#readingHistory', { state: 'hidden' });
  await mobile.tap('#catalogToggle');
  await mobile.tap('#catalogCurrent');
  await mobile.waitForSelector(
    '#catalogEntries .catalogChapter[aria-current] + .catalogStatus[aria-pressed=true]',
  );
  assert.match(await mobile.textContent('#catalogGroupCount'), /已读 1 \//);
  await mobile.keyboard.press('Escape');
  await mobile.waitForSelector('#chapterPanel', { state: 'hidden' });
}

try {
  const page = await openPage();
  const { chapters } = await page.evaluate(async () => (await fetch('data/catalog.json')).json());
  const action = (code) => chapters.find((ch) => ch.code === code && ch.tag === '行动后');
  const first = action('CW-5');
  const second = action('BB-2');
  await openHistory(page);
  await page.waitForSelector('#historyEmpty');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#openHeaderHistory:focus');
  await page.click('#homeView [data-open-history]');
  await page.waitForSelector('#historyEmpty');
  await page.click('#historyClose');
  await page.click('#homeRead');
  const start = chapters.find((ch) => ch.type === 'MAINLINE');
  await checkChapter(page, start);
  await checkCompletion(page, start);
  const group = chapters.filter((ch) => ch.eventId === 'act6d5'); // 洪炉示岁
  assert.ok(group.length >= 3);
  await checkGroupCompletion(page, group, start);
  console.log('PASS  Prose completion, filter exclusions and automatic group status');
  await choose(page, first);
  await page.click('#railGroupCatalog');
  const status = `button.catalogStatus[data-chapter-id="${first.id}"]`;
  await page.waitForSelector(status + '[data-status=reading][aria-pressed=false]');
  for (const key of [null, 'Space', 'Enter']) {
    if (key) await page.keyboard.press(key);
    else await page.click(status);
    const read = key !== 'Space';
    const value = read ? 'read' : 'unread';
    await page.waitForSelector(status + `:focus[data-status="${value}"][aria-pressed="${read}"]`);
    assert.equal((await page.textContent(status)).trim(), read ? '已读' : '未读');
    assert.ok((await page.textContent('#catalogGroupCount')).startsWith(`已读 ${read ? 1 : 0} /`));
  }
  await page.keyboard.press('Escape');
  await page.fill('#playerName', 'ExampleName');
  await page.click('#readerThemeToggle');
  await page.selectOption('#readingFont', 'sans');
  await page.selectOption('#size', 'large');
  await page.selectOption('#lineSpacing', 'loose');
  await page.click('#storySceneToggle');
  await page.click('#storySceneToggle');
  const selection = await selectParagraph(page, 30);
  await page.mouse.wheel(0, 1150);
  await page.waitForFunction(
    () => document.querySelector('.line.selected').getBoundingClientRect().bottom < 0,
  );
  const anchor = await page.locator('#readerView main').evaluate((el) => {
    const top = el.getBoundingClientRect().top;
    const row = [...el.querySelectorAll('[data-reading-index]')].find(
      (node) => node.getBoundingClientRect().bottom > top,
    );
    return { id: row.id, offset: row.getBoundingClientRect().top - top };
  });
  await page.reload();
  await checkChapter(page, first);
  await page.waitForSelector('#line-' + selection + '.selected');
  await page.waitForFunction(
    ({ id, offset }) =>
      Math.abs(
        document.getElementById(id).getBoundingClientRect().top -
          document.querySelector('#readerView main').getBoundingClientRect().top -
          offset,
      ) < 3,
    anchor,
  );
  console.log('PASS  Independent selection and scroll restoration');

  await checkInlineCatalog(page, first);
  await choose(page, second);
  await selectParagraph(page, 8);
  const target = await page.locator(lines).nth(20).getAttribute('data-reading-index');
  await openHistory(page);
  assert.equal(
    await page.locator('.historyEntry').first().getAttribute('data-chapter-id'),
    second.id,
  );
  assert.ok(await page.isVisible(entry(group.at(-1)) + '[data-status=read]'));
  assert.match(await page.textContent(entry(second) + ' .historyProgress'), /已读 0 \//);
  await page.fill('#historySearch', first.code);
  assert.ok(await page.isVisible(entry(first) + '[data-status=reading]'));
  const total = chapters.filter((ch) => ch.eventId === first.eventId).length;
  assert.ok(
    (await page.textContent(entry(first) + ' .historyProgress')).includes(`已读 1 / ${total} 篇`),
  );
  assert.equal(await page.locator('.historyEntry:visible').count(), 1);
  await page.click(entry(first) + ' [data-action=resume]');
  await checkChapter(page, first);
  await page.waitForSelector('#line-' + selection + '.selected');
  const blockedChapter = '**/data/chapters/' + second.id + '.json';
  await page.route(blockedChapter, (route) => route.abort());
  await page.evaluate((id) => {
    location.hash = '#' + id + '/40';
  }, second.id);
  await page.waitForSelector('#toast');
  await checkChapter(page, first);
  await page.unroute(blockedChapter);
  await checkSearch(page);
  await checkInlineCatalog(page, first);
  assert.equal(await page.inputValue('#globalQuery'), '切尔诺伯格');
  await checkOperators(page);
  for (const path of ['operators/', 'acknowledgements/']) {
    await page.goto(path);
    await checkInlineCatalog(page, first);
    await page.waitForSelector('#openHeaderHistory:focus');
  }
  console.log('PASS  Header history and in-place catalogs across pages');
  await page.goto('./');
  await page.waitForSelector('#homeReadingQuote');
  assert.equal(await page.textContent('#homeResumeLabel'), first.title);
  await page.click('#homeRead');
  await checkChapter(page, first);
  await page.waitForSelector('#line-' + selection + '.selected');
  console.log('PASS  Group progress, search and operator lookups, home resume');

  await page.goto('reader/#' + second.id + '/' + target);
  await page.waitForSelector('#adoptReadingPosition');
  await page.waitForSelector('#line-' + target + '.selected');
  await page.reload();
  await page.waitForSelector('#adoptReadingPosition');
  const adopted = await selectParagraph(page, 25);
  await page.click('#adoptReadingPosition');
  await page.waitForSelector('#adoptReadingPosition', { state: 'hidden' });
  await page.goto('./');
  await page.waitForSelector('#homeReadingQuote');
  assert.equal(await page.textContent('#homeResumeLabel'), second.title);
  await openHistory(page);
  await page.click(entry(second) + ' [data-action=resume]');
  await page.waitForSelector('#line-' + adopted + '.selected');
  await page.goto('./');
  await openHistory(page);
  await page.click(entry(first) + ' [data-action=catalog]');
  assert.equal(page.url(), base.href);
  assert.equal(await page.textContent(entry(first) + ' h3'), '孤星');
  assert.equal(await page.locator('#historyEntries .catalogChapter').count(), total);
  const inlineStatus = '#historyEntries ' + status;
  await page.waitForSelector(inlineStatus + '[aria-pressed=true]');
  await page
    .locator('#historyEntries .catalogEntry')
    .filter({ has: page.locator(status) })
    .locator('.catalogChapter')
    .click();
  await checkChapter(page, first);
  await page.waitForSelector('#line-' + selection + '.selected');
  await page.click('#railGroupCatalog');
  await page.click('#catalogResume');
  await page.waitForSelector('#line-' + selection + '.selected');
  await page.goto('reader/#' + first.id + '/' + selection);
  await page.waitForSelector('#adoptReadingPosition');
  await page.click('#next');
  await page.waitForFunction((id) => !location.hash.startsWith('#' + id), first.id);
  assert.equal(await page.isVisible('#adoptReadingPosition'), false);
  await page.goto('./');
  await openHistory(page);
  await checkClear(page, second);
  await checkMobile(second);
  assert.deepEqual(errors, []);
  console.log('PASS  Deep links, adoption, clear, mobile catalog and resume');
} finally {
  await browser.close();
}
