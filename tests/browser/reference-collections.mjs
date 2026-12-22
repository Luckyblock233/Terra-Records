// Optional production acceptance test. Use a preview URL or serve dist/ directly:
// node tests/browser/reference-collections.mjs [http://127.0.0.1:4321/Terra-Records/]
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const dist = fileURLToPath(new URL('../../dist/', import.meta.url));
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};
let server;
let base;

if (process.argv[2]) base = new URL(process.argv[2]);
else {
  const prefix = '/Terra-Records/';
  const root = path.resolve(dist);
  server = createServer(async (request, response) => {
    try {
      const pathname = new URL(request.url, 'http://localhost').pathname;
      if (!pathname.startsWith(prefix)) throw new Error('not found');
      let relative = decodeURIComponent(pathname.slice(prefix.length));
      if (!relative || relative.endsWith('/')) relative += 'index.html';
      const file = path.resolve(root, relative);
      if (!file.startsWith(root + path.sep)) throw new Error('not found');
      const body = await readFile(file);
      response.writeHead(200, {
        'content-type':
          contentTypes[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
      });
      response.end(body);
    } catch {
      response.writeHead(404).end('Not found');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = new URL(`http://127.0.0.1:${server.address().port}/Terra-Records/`);
}
if (!base.pathname.endsWith('/')) base.pathname += '/';

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
const context = await browser.newContext({
  viewport: { width: 1366, height: 900 },
  reducedMotion: 'reduce',
});
const errors = [];
await context.route('**/*', (route) => {
  if (new URL(route.request().url()).origin === base.origin) return route.continue();
  return route.abort();
});
function watch(page) {
  page.on('pageerror', (error) => errors.push(error.message));
  return page;
}
const page = watch(await context.newPage());
const pageAt = (relative) => page.goto(new URL(relative.replace(/^\//, ''), base).href);
const items = () => page.locator('#referenceItems .referenceItem');
const kinds = async () => items().evaluateAll((rows) => rows.map((row) => row.dataset.kind));
async function waitForItemCount(count) {
  await page.waitForFunction(
    (expected) => document.querySelectorAll('#referenceItems .referenceItem').length === expected,
    count,
    { polling: 50 },
  );
}
async function waitForKinds(expected) {
  await page.waitForFunction(
    (wanted) =>
      JSON.stringify(
        [...document.querySelectorAll('#referenceItems .referenceItem')].map(
          (row) => row.dataset.kind,
        ),
      ) === JSON.stringify(wanted),
    expected,
  );
}
async function openReferences(trigger = '#openReaderReferences') {
  await page.locator(trigger).click();
  await page.waitForSelector('#referenceCollections[open]');
  await page.waitForFunction(() => !document.querySelector('#referencesExport')?.disabled);
}
async function saveName(value) {
  await page.waitForSelector('#referenceNameDialog[open]');
  await page.locator('#referenceNameInput').fill(value);
  await page.locator('#referenceNameForm button[type="submit"]').click();
  await page.waitForSelector('#referenceNameDialog', { state: 'hidden' });
}
async function confirmCapture({ target, newName } = {}) {
  await page.waitForSelector('#referenceCaptureDialog[open]');
  if (newName !== undefined) {
    if (await page.locator('#referenceCaptureNewFields').isHidden()) {
      await page.locator('#referenceCaptureNew').click();
    }
    await page.locator('#referenceCaptureNewName').fill(newName);
  } else if (target !== undefined) {
    await page.locator('#referenceCaptureSelect').selectOption({ label: target });
  }
  await page.locator('#referenceCaptureSubmit').click();
  await page.waitForSelector('#referenceCaptureDialog', { state: 'hidden' });
  await page.waitForSelector('#referenceNotice:not([hidden])');
}
async function showNoticeAndOpen() {
  await page.waitForSelector('#referenceNotice:not([hidden])');
  await page.locator('#referenceNotice button', { hasText: '查看清单' }).click();
  await page.waitForSelector('#referenceCollections[open] .referenceItem');
}
async function targetFor(link) {
  const target = watch(await context.newPage());
  await target.goto(new URL(link, base).href);
  return target;
}

try {
  // Capture one story paragraph, name the collection, and exercise multiple collections.
  await pageAt('reader/#2bb7ec7bc69958d273c09237/88');
  await page.waitForSelector('html:not([data-startup]) #line-88.referenceable');
  assert.ok(await page.locator('#line-88 > .referenceCaptureButton').isVisible());
  await page.locator('#line-88 > .referenceCaptureButton').click();
  await page.waitForSelector('#referenceCaptureDialog[open]');
  assert.equal(await page.locator('#referenceCaptureKind').innerText(), '剧情');
  assert.match(await page.locator('#referenceCaptureQuote').innerText(), /叙拉古重逢/);
  assert.equal(await page.locator('#referenceCaptureSelect').inputValue(), '__new__');
  assert.ok(await page.locator('#referenceCaptureNewFields').isVisible());
  await confirmCapture({ newName: '我的引用清单' });
  assert.match(await page.locator('#referenceNotice').innerText(), /已加入「我的引用清单」/);
  assert.equal(await page.locator('#openReaderReferences [data-reference-count]').innerText(), '1');
  await showNoticeAndOpen();
  assert.equal(await items().count(), 1);
  assert.equal(await page.locator('#referenceItems .referenceKind').innerText(), '剧情');
  const storyCitation = await page.locator('#referenceItems .referenceCitation').innerText();
  for (const part of ['叙拉古人', 'IS-2', '荣誉之人', '行动前'])
    assert.ok(storyCitation.includes(part));
  assert.match(await page.locator('#referenceItems .referenceSpeaker').innerText(), /拉普兰德/);
  assert.match(await page.locator('#referenceItems .referenceQuote').innerText(), /叙拉古重逢/);
  await page.locator('#referenceRename').click();
  await saveName('莱茵生命的研究伦理');
  await page.locator('#referenceCreate').click();
  await saveName('第二份清单');
  await waitForItemCount(0);
  assert.match(await page.locator('#referenceEmptyText').innerText(), /还没有原文/);
  await page.locator('#referenceCollectionSelect').selectOption({ label: '第二份清单（0）' });
  await page.locator('#referenceCreate').click();
  await saveName('待删除清单');
  await page.locator('#referenceCollectionSelect').selectOption({ label: '待删除清单（0）' });
  page.once('dialog', (dialog) => dialog.accept());
  await page.locator('#referenceDelete').click();
  await page.waitForFunction(() =>
    [...document.querySelectorAll('#referenceCollectionSelect option')].every(
      (option) => option.textContent !== '待删除清单（0）',
    ),
  );
  await page
    .locator('#referenceCollectionSelect')
    .selectOption({ label: '莱茵生命的研究伦理（1）' });
  await page.locator('#referencesClose').click();
  await page.waitForSelector('#referenceCollections', { state: 'hidden' });

  // Capture an archive entry from a collapsed section and the first module of the same operator.
  await pageAt('operators/#char_103_angel/archive');
  const archiveRecord = page.locator('.operatorRecord').nth(1);
  await archiveRecord.locator(':scope > .operatorRecordTitle').click();
  const archiveEntry = archiveRecord
    .locator('.operatorEntry[data-reference-kind="archive"]')
    .first();
  await archiveEntry.locator(':scope > .referenceCaptureButton').click();
  await page.waitForSelector('#referenceCaptureDialog[open]');
  assert.equal(
    await page.locator('#referenceCaptureSelect option:checked').innerText(),
    '莱茵生命的研究伦理（1 条）',
  );
  assert.ok(
    (await page.locator('#referenceCaptureSelect option').allInnerTexts()).includes(
      '第二份清单（0 条）',
    ),
  );
  await confirmCapture({ target: '第二份清单（0 条）' });
  assert.match(await page.locator('#referenceNotice').innerText(), /已加入「第二份清单」/);
  await showNoticeAndOpen();
  await waitForItemCount(1);
  assert.equal(
    await page.locator('.referenceItem[data-kind="archive"] .referenceCitation').innerText(),
    '干员档案 · 能天使 · 综合体检测试',
  );
  await page.locator('#referencesClose').click();
  await archiveEntry.locator(':scope > .referenceCaptureButton').click();
  await confirmCapture({ target: '莱茵生命的研究伦理（1 条）' });
  assert.match(await page.locator('#referenceNotice').innerText(), /已加入「莱茵生命的研究伦理」/);
  await page.locator('#referenceNotice button', { hasText: '查看清单' }).click();
  await waitForItemCount(2);
  const archiveHref = await page
    .locator('.referenceItem[data-kind="archive"] [data-reference-link]')
    .getAttribute('href');
  assert.match(
    archiveHref,
    /^\/Terra-Records\/operators\/\?ref=archive%3A.*#char_103_angel\/archive$/,
  );
  await page.locator('#referencesClose').click();
  await page.locator('#operatorSections a[data-section="modules"]').click();
  const moduleEntry = page.locator('.operatorEntry[data-reference-kind="module"]').first();
  await moduleEntry.waitFor();
  await moduleEntry.locator(':scope > .referenceCaptureButton').click();
  await confirmCapture({ target: '莱茵生命的研究伦理（2 条）' });
  await page.locator('#referenceNotice button', { hasText: '查看清单' }).click();
  await waitForItemCount(3);
  assert.equal(
    await page.locator('.referenceItem[data-kind="module"] .referenceCitation').innerText(),
    '干员模组 · 能天使 · 能天使的杰作',
  );
  assert.deepEqual(await kinds(), ['story', 'archive', 'module']);

  // Two annotations remain visually and structurally separate from the source text.
  await page
    .locator('.referenceItem[data-kind="story"] textarea')
    .fill('第一处批注：重点核对发言者的立场。');
  await page.waitForFunction(
    () =>
      document.querySelector('.referenceItem[data-kind="story"] .referenceSave')?.textContent ===
      '已保存',
  );
  await page
    .locator('.referenceItem[data-kind="module"] textarea')
    .fill('第二处批注：与档案中的经历互相印证。');
  await page.waitForFunction(
    () =>
      document.querySelector('.referenceItem[data-kind="module"] .referenceSave')?.textContent ===
      '已保存',
  );
  assert.equal(await page.locator('.referenceItem textarea').count(), 3);
  assert.match(
    await page.locator('.referenceItem[data-kind="story"] .referenceQuote').innerText(),
    /叙拉古重逢/,
  );
  assert.equal(
    await page.locator('.referenceItem[data-kind="story"] textarea').inputValue(),
    '第一处批注：重点核对发言者的立场。',
  );

  // Move the module to the front, then remove and restore the archive item.
  for (let move = 0; move < 2; move++) {
    await page.locator('.referenceItem[data-kind="module"] [data-reference-action="up"]').click();
    await waitForKinds(
      move === 0 ? ['story', 'module', 'archive'] : ['module', 'story', 'archive'],
    );
  }
  assert.deepEqual(await kinds(), ['module', 'story', 'archive']);
  assert.equal(
    await page.evaluate(() => document.activeElement?.closest('.referenceItem')?.dataset.kind),
    'module',
  );
  await page
    .locator('.referenceItem[data-kind="archive"] [data-reference-action="remove"]')
    .click();
  await waitForItemCount(2);
  assert.deepEqual(await kinds(), ['module', 'story']);
  await page.waitForFunction(() =>
    document.querySelector('#referenceStatus')?.textContent.includes('已移除第 3 条引用'),
  );
  await page.locator('#referenceUndo').waitFor({ state: 'visible' });
  await page.locator('#referenceUndo').click();
  await waitForItemCount(3);
  assert.deepEqual(await kinds(), ['module', 'story', 'archive']);
  assert.equal(await page.locator('#referenceUndo').isVisible(), false);

  // Reload: the named collection, order and both annotations are still editable.
  await page.locator('#referencesClose').click();
  await page.reload();
  await page.waitForSelector('#openReferences:enabled');
  await page.locator('#openReferences').click();
  await page.waitForSelector('#referenceCollections[open] .referenceItem');
  assert.deepEqual(await kinds(), ['module', 'story', 'archive']);
  assert.equal(
    await page.locator('#referenceCollectionSelect option:checked').innerText(),
    '莱茵生命的研究伦理（3）',
  );
  assert.equal(
    await page.locator('.referenceItem[data-kind="story"] textarea').inputValue(),
    '第一处批注：重点核对发言者的立场。',
  );
  assert.equal(
    await page.locator('.referenceItem[data-kind="module"] textarea').inputValue(),
    '第二处批注：与档案中的经历互相印证。',
  );
  assert.equal(await page.locator('.referenceItem[data-kind="archive"] textarea').inputValue(), '');

  // Following source links locates the archive item in a now-expanded section and highlights it.
  await page.locator('.referenceItem[data-kind="archive"] [data-reference-link]').click();
  await page.waitForSelector(
    '#operatorDetail .operatorEntry.referenceTarget[data-reference-kind="archive"]',
  );
  assert.equal(await page.locator('#operatorSectionTitle').innerText(), '干员档案');
  assert.equal(
    await page
      .locator('.operatorEntry.referenceTarget')
      .evaluate((entry) => entry.closest('details').open),
    true,
  );
  assert.match(
    await page.locator('.operatorEntry.referenceTarget .operatorNarrative').first().innerText(),
    /物理强度/,
  );
  await page.waitForSelector('#openReferences:enabled');
  await page.locator('#openReferences').click();
  await page.waitForSelector('#referenceCollections[open] .referenceItem');
  await page.locator('.referenceItem[data-kind="module"] [data-reference-link]').click();
  await page.waitForSelector(
    '#operatorDetail .operatorEntry.referenceTarget[data-reference-kind="module"]',
  );
  assert.equal(await page.locator('#operatorSectionTitle').innerText(), '干员模组');
  assert.equal(
    await page
      .locator('.operatorEntry.referenceTarget')
      .evaluate((entry) => entry.closest('details').open),
    true,
  );
  await page.waitForSelector('#openReferences:enabled');
  await page.locator('#openReferences').click();
  await page.waitForSelector('#referenceCollections[open] .referenceItem');
  await page.locator('.referenceItem[data-kind="story"] [data-reference-link]').click();
  await page.waitForSelector('html:not([data-startup]) #line-88.selected');
  assert.match(
    await page.locator('#line-88 > .referenceCaptureButton').getAttribute('aria-label'),
    /拉普兰德/,
  );

  // Export the stored order, verify separation and click every exported public link locally.
  await openReferences();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#referencesExport').click(),
  ]);
  assert.match(download.suggestedFilename(), /^莱茵生命的研究伦理-\d{8}\.md$/);
  const markdown = await readFile(await download.path(), 'utf8');
  assert.match(markdown, /^# 引用清单：莱茵生命的研究伦理/);
  const sections = markdown.split(/^## \d+\. 原文$/m).slice(1);
  assert.equal(sections.length, 3);
  assert.match(sections[0], /能天使的杰作/);
  assert.match(sections[1], /拉普兰德/);
  assert.match(sections[2], /综合体检测试/);
  assert.ok(
    sections[0].indexOf('第二处批注：与档案中的经历互相印证。') > sections[0].indexOf('**出处**'),
  );
  assert.ok(
    sections[1].indexOf('第一处批注：重点核对发言者的立场。') > sections[1].indexOf('**出处**'),
  );
  assert.equal(sections[2].includes('### 我的批注'), false);
  const exportedLinks = [...markdown.matchAll(/\[查看原文\]\(<([^>]+)>\)/g)].map(
    (match) => match[1],
  );
  assert.equal(exportedLinks.length, 3);
  for (const link of exportedLinks)
    assert.ok(link.startsWith('https://luckyblock233.github.io/Terra-Records/'));
  const localLinks = exportedLinks.map((link) => {
    const url = new URL(link);
    return url.pathname + url.search + url.hash;
  });
  const exportedModule = await targetFor(localLinks[0]);
  await exportedModule.waitForSelector(
    '#operatorDetail .operatorEntry.referenceTarget[data-reference-kind="module"]',
  );
  assert.equal(await exportedModule.locator('#operatorSectionTitle').innerText(), '干员模组');
  await exportedModule.close();
  const exportedStory = await targetFor(localLinks[1]);
  await exportedStory.waitForSelector('html:not([data-startup]) #line-88.selected');
  assert.match(await exportedStory.locator('#title').innerText(), /荣誉之人/);
  await exportedStory.close();
  const exportedArchive = await targetFor(localLinks[2]);
  await exportedArchive.waitForSelector(
    '#operatorDetail .operatorEntry.referenceTarget[data-reference-kind="archive"]',
  );
  assert.equal(
    await exportedArchive
      .locator('.operatorEntry.referenceTarget')
      .evaluate((entry) => entry.closest('details').open),
    true,
  );
  await exportedArchive.close();
  const missingTarget = await targetFor(
    'operators/?ref=module%3Anot-in-this-snapshot#char_103_angel/modules',
  );
  await missingTarget.waitForFunction(() =>
    document.querySelector('#operatorStatus')?.textContent.includes('未找到这条引用的出处'),
  );
  await missingTarget.close();

  // The drawer and the site header fit a narrow phone viewport with persisted items.
  await page.locator('#referencesClose').click();
  await page.setViewportSize({ width: 320, height: 812 });
  await pageAt('');
  await page.waitForSelector('#openReferences:enabled');
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    'home page should not overflow at 320px with the new header action',
  );
  await page.locator('#openReferences').click();
  await page.waitForSelector('#referenceCollections[open] .referenceItem');
  const drawerWidth = await page.locator('#referenceCollections').evaluate((dialog) => ({
    scrollWidth: dialog.scrollWidth,
    clientWidth: dialog.clientWidth,
    wider: [...dialog.querySelectorAll('*')]
      .filter(
        (element) =>
          element.getBoundingClientRect().right > dialog.getBoundingClientRect().right + 1,
      )
      .slice(0, 8)
      .map((element) => `${element.tagName}.${element.className}`),
  }));
  assert.ok(
    drawerWidth.scrollWidth <= drawerWidth.clientWidth,
    `reference drawer should not overflow at 320px: ${JSON.stringify(drawerWidth)}`,
  );
  assert.equal(await items().count(), 3);

  // Capturing from the operator dialog inside the reader also works above the modal.
  await page.setViewportSize({ width: 1366, height: 900 });
  await pageAt('reader/#2bb7ec7bc69958d273c09237/88');
  await page.waitForSelector('html:not([data-startup]) #line-88 button.speakerName');
  await page.locator('#line-88 button.speakerName').first().click();
  await page.waitForSelector('#operatorDialog[open] .operatorEntry[data-reference-kind="archive"]');
  await page
    .locator(
      '#operatorDialog[open] .operatorEntry[data-reference-kind="archive"] > .referenceCaptureButton',
    )
    .first()
    .click();
  await page.waitForSelector('#referenceCaptureDialog[open]');
  assert.equal(await page.locator('#operatorDialog').getAttribute('open'), '');
  await confirmCapture();
  await page.waitForSelector('#operatorDialog[open] #referenceNotice:not([hidden])');
  await page.locator('#referenceNotice button', { hasText: '查看清单' }).click();
  await page.waitForSelector('#referenceCollections[open] .referenceItem');
  assert.equal(await page.locator('#operatorDialog').getAttribute('open'), '');
  await page.locator('#referencesClose').click();
  await page.waitForFunction(() => document.activeElement?.id === 'openOperatorReferences');
  assert.equal(await page.locator('#operatorDialog').getAttribute('open'), '');
  assert.deepEqual(errors, []);
  console.log(
    'PASS  Mixed-source references, named collections, annotations, ordering, persistence, source links and Markdown export',
  );
} finally {
  await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
}
