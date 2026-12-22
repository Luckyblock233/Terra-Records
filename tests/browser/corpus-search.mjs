// Run with Playwright and dist/, or pass a preview URL including the site base path.
// node tests/browser/corpus-search.mjs [http://localhost:4321/Terra-Records/]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
const base = new URL(process.argv[2] || 'http://localhost:4321/Terra-Records/');
const errors = [];

async function serve(route) {
  const url = new URL(route.request().url());
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return route.abort();
  if (process.argv[2]) return route.continue();
  const relative =
    url.pathname.slice(base.pathname.length) + (url.pathname.endsWith('/') ? 'index.html' : '');
  return route.fulfill({ path: fileURLToPath(new URL('../../dist/' + relative, import.meta.url)) });
}

async function checkLayout(page) {
  const overflow = await page
    .locator(
      'html, #searchView, #searchPane, #results, .searchHit, .searchContext[open], ' +
        '#pairChooser[open], .chooserBody, .chooserHeader, .chooserFooter, #pairChoices, #pairOperatorFilters[open]',
    )
    .evaluateAll(async (areas) => {
      await document.fonts.ready;
      return areas
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.id || el.className);
    });
  assert.deepEqual(overflow, [], 'Horizontal overflow at ' + page.viewportSize().width);
}

async function checkChooser(page, lines) {
  const choice = (name) => page.locator('#pairChoices button[data-speaker="' + name + '"]');
  const previous = await lines.allTextContents();
  const url = page.url();
  await page.click('#pairBrowse');
  await page.waitForSelector('#pairChooser[open]');
  await page.fill('#pairNameQuery', '迷迭香');
  await choice('迷迭香').click();
  await page.click('#pairChooserClose');
  assert.equal(page.url(), url);
  assert.equal(await page.inputValue('#pairFirst'), '阿米娅');
  assert.equal(await page.inputValue('#pairSecond'), '凯尔希');
  assert.deepEqual(await lines.allTextContents(), previous);

  await page.click('#searchReset');
  await page.fill('#pairFirst', '乔万');
  await page.click('#pairBrowse');
  assert.equal(await page.inputValue('#pairNameQuery'), '乔万');
  assert.equal(await choice('乔万娜').isVisible(), true);
  await page.click('#pairChooserClose');
  assert.equal(await page.inputValue('#pairFirst'), '乔万');
  await page.fill('#pairFirst', '');
  await page.click('#pairBrowse');
  await page.click('#pairTabOthers');
  await page.click('#pairChoiceNext');
  assert.equal(await page.inputValue('#pairChoicePage'), '1');
  await page.check('#pairNamedOnly');
  assert.equal(await page.inputValue('#pairChoicePage'), '0');
  assert.equal(await choice('？？？').isVisible(), false);
  await page.keyboard.press('Escape');
  await page.waitForSelector('#pairChooser', { state: 'hidden' });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'pairBrowse');
  await page.click('#pairBrowse');
  await page.click('#pairTabOperators');
  await page.click('#pairOperatorToggle');
  const filters = page.locator('#pairOperatorFilters');
  const status = filters.locator('#pairOperatorFilterMatchCount');
  assert.ok(
    await status.evaluate(
      (el) => el.clientHeight <= Math.ceil(parseFloat(getComputedStyle(el).lineHeight)),
    ),
  );
  await filters.locator('[data-operator-facet="professions"]').click();
  await filters.getByRole('searchbox').fill('先锋');
  await filters.getByRole('button', { name: /先锋/ }).click();
  await checkLayout(page);
  await page.click('#pairOperatorFiltersClose');
  await page.fill('#pairNameQuery', '凯尔希');
  assert.equal(await choice('凯尔希').isVisible(), false);
  await page.fill('#pairNameQuery', '德克萨斯');
  await choice('德克萨斯').click();
  assert.equal(await page.inputValue('#pairNameQuery'), '');
  assert.equal(await choice('德克萨斯').isVisible(), false);
  assert.equal(await page.isEnabled('#pairConfirm'), false);

  await page.click('#pairTabOthers');
  await page.uncheck('#pairSharedOnly');
  await page.fill('#pairNameQuery', '霜星');
  await choice('霜星').waitFor();
  await page.check('#pairSharedOnly');
  await choice('霜星').waitFor({ state: 'hidden' });
  await page.fill('#pairNameQuery', '');
  await page.selectOption('#pairStoryType', 'ACTIVITY');
  await page.selectOption('#pairStoryEvent', 'act21side');
  await page.selectOption('#pairFrequency', 'multiple');
  await page.fill('#pairNameQuery', '乔万娜');
  await checkLayout(page);
  await choice('乔万娜').click();
  assert.match(await page.textContent('#pairSelectionStatus'), /同篇发言 [1-9]/);
  await page.click('#pairChooser [data-remove="1"]');
  assert.equal(await page.isEnabled('#pairConfirm'), false);
  await choice('乔万娜').click();
  await page.click('#pairConfirm');
  await page.waitForSelector('#pairChooser', { state: 'hidden' });
  await lines.nth(1).waitFor();
  assert.equal(await page.inputValue('#pairFirst'), '德克萨斯');
  assert.equal(await page.inputValue('#pairSecond'), '乔万娜');
  assert.deepEqual(
    new Set(await lines.locator('strong').allTextContents()),
    new Set(['德克萨斯', '乔万娜']),
  );
}

async function check(width, height, mobile) {
  const page = await browser.newPage({
    baseURL: base.href,
    viewport: { width, height },
    hasTouch: mobile,
    isMobile: mobile,
    reducedMotion: 'reduce',
  });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', serve);
  const catalog = page.waitForResponse('**/data/catalog.json');
  await page.goto('reader/#search');
  const { operators } = await (await catalog).json();
  const records = new Set(operators.flatMap((op) => op.recordChapters ?? []));
  const hit = page.locator('#results .searchHit').first();
  const lines = hit.locator('button.result');
  const waitForHits = () => lines.first().waitFor({ timeout: 60000 });
  const chapters = () =>
    page
      .locator('#searchChapter')
      .evaluate((select) => Array.from(select.options, (option) => option.value).filter(Boolean));

  await page.click('html:not([data-startup]) #searchPairMode');
  assert.equal(await page.inputValue('#pairDistance'), 'chapter');
  const initialStatus = await page.textContent('#searchStatus');
  await page.fill('#pairFirst', '阿米娅');
  await page.fill('#pairSecond', '阿米娅');
  await page.locator('#pairSecond').blur();
  if (await page.isEnabled('#searchGo')) {
    await page.click('#searchGo');
    assert.notEqual(await page.textContent('#searchStatus'), initialStatus);
  }
  assert.equal(await hit.count(), 0);

  await page.fill('#pairSecond', '凯尔');
  const option = page.locator('#pairSecondOptions [role=option]').first();
  await option.waitFor();
  assert.equal(await option.locator('span').textContent(), '凯尔希');
  if (mobile) await option.tap();
  else {
    await page.press('#pairSecond', 'ArrowDown');
    await page.press('#pairSecond', 'Enter');
  }
  assert.equal(await page.inputValue('#pairSecond'), '凯尔希');
  assert.equal(await page.isVisible('#pairSecondOptions'), false);
  assert.equal(await hit.count(), 0);
  await page.click('#searchGo');
  await waitForHits();
  assert.equal(await lines.count(), 2);
  await hit.locator('.searchContext > summary').click();
  await hit.locator('.onlyPair').click();
  const names = await hit.locator('.contextLine strong').allTextContents();
  assert.deepEqual(new Set(names), new Set(['阿米娅', '凯尔希']));
  assert.equal(await hit.locator('.contextHit').count(), 2);
  await hit.locator('.searchSource summary').click();
  assert.match(await hit.locator('.searchSource p').textContent(), /\/storyList\//);
  await checkLayout(page);
  await hit.locator('.searchContext > summary').click();
  const first = await lines.allTextContents();
  await page.click('#searchNext');
  await page.waitForSelector('#searchPrev:enabled');
  assert.notDeepEqual(await lines.allTextContents(), first);
  await page.click('#searchPrev');
  await waitForHits();
  assert.deepEqual(await lines.allTextContents(), first);

  let matches = await chapters();
  const record = matches.find((id) => records.has(id));
  assert.ok(record, 'The pair should have an operator record in common');
  await page.selectOption('#searchChapter', record);
  await waitForHits();
  assert.equal(await page.locator('#results .searchHit').count(), 1);
  await lines.nth(1).click();
  await page.frameLocator('#recordReaderFrame').locator('#recordReaderBack').click();
  await page.waitForSelector('#recordReader', { state: 'hidden' });
  assert.equal(await page.inputValue('#searchChapter'), record);

  await page.selectOption('#searchChapter', '');
  await waitForHits();
  for (const distance of ['near', 'adjacent']) {
    await page.selectOption('#pairDistance', distance);
    await waitForHits();
    assert.equal(await lines.count(), 2);
    const narrowed = await chapters();
    assert.ok(narrowed.length < matches.length, distance + ' should narrow this pair’s chapters');
    matches = narrowed;
  }
  const chapter = matches.find((id) => !records.has(id));
  assert.ok(chapter);
  await page.selectOption('#searchChapter', chapter);
  await waitForHits();
  await page.reload();
  await waitForHits();
  assert.equal(await page.inputValue('#pairFirst'), '阿米娅');
  assert.equal(await page.inputValue('#pairSecond'), '凯尔希');
  assert.equal(await page.inputValue('#pairDistance'), 'adjacent');
  assert.equal(await page.inputValue('#searchChapter'), chapter);

  await hit.locator('.searchContext summary').first().click();
  await hit.locator('.contextHit').first().waitFor();
  await hit.locator('.contextLine:not(.contextHit)').first().waitFor();
  await checkLayout(page);
  const second = await lines.nth(1).textContent();
  await lines.nth(1).click();
  await page.waitForSelector('#adoptReadingPosition');
  assert.equal(new URL(page.url()).hash.split('/')[0], '#' + chapter);
  const speaker = await page.textContent('#content .selected .speakerName');
  assert.ok(['阿米娅', '凯尔希'].includes(speaker) && second.includes(speaker));
  await page.click('#backToSearch');
  await waitForHits();
  assert.equal(await page.inputValue('#searchChapter'), chapter);
  assert.equal(await page.inputValue('#pairDistance'), 'adjacent');
  await checkChooser(page, lines);

  await page.click('#searchKeywordMode');
  await page.waitForSelector('#searchField');
  await page.goto('reader/?q=切尔诺伯格#search');
  await waitForHits();
  assert.equal(await page.inputValue('#globalQuery'), '切尔诺伯格');
  assert.equal(await lines.count(), 1);
  assert.match(await lines.textContent(), /切尔诺伯格/);
  await checkLayout(page);
  await page.selectOption('#searchField', 'speaker');
  await page.waitForSelector('#searchStatus[data-state="empty"]');
  await page.click('#searchReset');
  await page.locator('#searchExamples [data-first]').first().click();
  await waitForHits();
  assert.equal(await lines.count(), 2);
  await checkLayout(page);
  await page.close();
  console.log('PASS  Keyword and pair search at ' + width);
}

try {
  await check(1366, 900, false);
  await check(375, 812, true);
  await check(320, 720, true);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
