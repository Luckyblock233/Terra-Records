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
const item = (kind, target = page) =>
  target.locator(`#referenceItems .referenceItem[data-kind="${kind}"]`);
const kinds = async () => items().evaluateAll((rows) => rows.map((row) => row.dataset.kind));
async function checkPlainTriggers() {
  const triggers = page.locator('[data-open-references]');
  assert.ok((await triggers.count()) > 0);
  assert.equal(await triggers.locator('[data-reference-count], .referenceCount').count(), 0);
  for (const trigger of await triggers.all()) {
    assert.doesNotMatch(await trigger.textContent(), /\d/);
    assert.doesNotMatch((await trigger.getAttribute('title')) ?? '', /\d/);
    assert.equal(await trigger.getAttribute('aria-label'), '引用清单');
  }
}
async function checkCollapsed() {
  const count = await items().count();
  assert.ok(count > 0);
  assert.equal(await items().locator('details > summary.referenceToggle:visible').count(), count);
  assert.equal(await items().locator('details[open]').count(), 0);
  for (const selector of [
    '.referenceOrigin',
    '.referenceKind',
    '.referenceOverview .referenceQuote',
  ])
    assert.equal(await items().locator(`${selector}:visible`).count(), count);
  for (const selector of ['textarea', '.referenceAdded', '.referenceItemActions'])
    assert.equal(await items().locator(`${selector}:visible`).count(), 0);
  const columns = await items()
    .locator('.referenceOverview')
    .evaluateAll((rows) => rows.map((row) => Math.round(row.getBoundingClientRect().left)));
  assert.equal(new Set(columns).size, 1, 'quotes should align across all cards');
  for (const [selector, limit] of [
    ['.referenceQuote', 2],
    ['.referenceNotePreview', 1],
  ]) {
    const fits = await items()
      .locator(`${selector}:visible`)
      .evaluateAll(
        (previews, lines) =>
          previews.every((preview) => {
            const style = getComputedStyle(preview);
            const height =
              preview.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
            return height <= Math.ceil(parseFloat(style.lineHeight) * lines) + 1;
          }),
        limit,
      );
    assert.ok(fits, `${selector} exceeds ${limit} lines`);
  }
}
async function expand(kind, target = page) {
  const row = item(kind, target);
  await row.locator('summary.referenceToggle').click();
  await row.locator('details[open] textarea').waitFor();
  const quote = row.locator('.referenceQuote');
  assert.ok(await quote.isVisible());
  assert.ok(
    await quote.evaluate(
      (el) =>
        getComputedStyle(el).whiteSpace === 'pre-wrap' &&
        el.scrollHeight <= el.clientHeight + 1 &&
        el.scrollWidth <= el.clientWidth + 1,
    ),
    `${kind}: expanded quote should preserve line breaks and show the entire text`,
  );
  assert.ok(await row.locator('.referenceAdded').isVisible());
  assert.ok(await row.locator('.referenceNotePreview').isHidden());
  return row;
}
async function checkSourceAndExpand(kind, label, title, citation, speaker) {
  const row = item(kind);
  async function checkSource() {
    const origin = row.locator('.referenceOrigin');
    assert.ok(await origin.isVisible());
    assert.deepEqual(await origin.locator('.referenceTitle:visible').allInnerTexts(), [title]);
    assert.deepEqual(await origin.locator('.referenceCitation:visible').allInnerTexts(), [
      citation,
    ]);
    assert.equal(await row.locator('.referenceKind svg:visible').count(), 1);
    assert.equal((await row.locator('.referenceKind').innerText()).trim(), label);
    const speakers = origin.locator('.referenceSpeaker:visible');
    if (speaker) assert.ok((await speakers.innerText()).includes(speaker));
    else assert.equal(await speakers.count(), 0);
    const layout = await row.locator('.referenceOverview').evaluate((overview) => {
      const quote = overview.querySelector('.referenceQuote');
      const source = overview.querySelector('.referenceOrigin');
      const fontSize = (element) => parseFloat(getComputedStyle(element).fontSize);
      return {
        above: quote.getBoundingClientRect().bottom <= source.getBoundingClientRect().top + 1,
        larger: [...source.children].every(
          (part) => !part.getClientRects().length || fontSize(quote) > fontSize(part),
        ),
      };
    });
    assert.ok(layout.above, `${kind}: quote should appear above the source`);
    assert.ok(layout.larger, `${kind}: quote should be larger than the source text`);
  }
  await checkSource();
  await expand(kind);
  await checkSource();
  return row;
}
async function editNote(row, text) {
  await row.locator('textarea').fill(text);
  await row.locator('.referenceSave[data-state="saved"]').waitFor();
  assert.equal(await row.locator('.referenceSave').innerText(), '已保存');
}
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
  await checkCollapsed();
}
async function fillCollectionName(dialog, value, duplicate) {
  const input = dialog.locator('input');
  const error = dialog.locator('[role="alert"]');
  if (duplicate) {
    const choices = page.locator(
      '#referenceCollectionSelect option, #referenceCaptureSelect option',
    );
    const before = await choices.allTextContents();
    await input.fill(duplicate);
    await dialog.locator('button[type="submit"]').click();
    await error.waitFor();
    assert.match(await error.innerText(), /名称已存在/);
    assert.ok(await dialog.isVisible());
    assert.equal(await input.inputValue(), duplicate);
    assert.ok(await input.evaluate((el) => document.activeElement === el));
    assert.deepEqual(await choices.allTextContents(), before);
  }
  await input.fill(value);
  assert.equal(await error.textContent(), '');
}
async function saveName(value, duplicate) {
  await page.waitForSelector('#referenceNameDialog[open]');
  await fillCollectionName(page.locator('#referenceNameDialog'), value, duplicate);
  await page.locator('#referenceNameForm button[type="submit"]').click();
  await page.waitForSelector('#referenceNameDialog', { state: 'hidden' });
}
async function confirmCapture({ target, newName, duplicate } = {}) {
  await page.waitForSelector('#referenceCaptureDialog[open]');
  if (newName !== undefined) {
    if (await page.locator('#referenceCaptureNewFields').isHidden()) {
      await page.locator('#referenceCaptureNew').click();
    }
    await fillCollectionName(page.locator('#referenceCaptureDialog'), newName, duplicate);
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
  await checkCollapsed();
}
async function targetFor(link) {
  const target = watch(await context.newPage());
  await target.goto(new URL(link, base).href);
  return target;
}

async function revisitOperatorEntry(kind) {
  const record = page.locator('.operatorRecord:has(.referenceTarget)');
  await record.locator('summary').click();
  assert.equal(await record.evaluate((details) => details.open), false);
  await openReferences('#openReferences');
  const row = await expand(kind);
  const link = row.locator('[data-reference-link]');
  assert.ok(await link.evaluate((anchor) => anchor.href === location.href));
  await link.click();
  await page.waitForSelector(
    '.operatorRecord[open] .referenceTarget[data-reference-kind="' + kind + '"]',
  );
}

async function checkDeleteDialog() {
  const selected = page.locator('#referenceCollectionSelect option:checked');
  const dialog = page.locator('dialog#referenceDeleteDialog');
  for (const action of ['cancel', 'escape', 'confirm']) {
    await page.locator('#referenceDelete').click();
    await dialog.waitFor();
    assert.ok(await dialog.evaluate((el) => el.matches(':modal')));
    assert.match(await dialog.innerText(), /待删除清单/);
    assert.ok(await dialog.locator('#referenceDeleteCancel:focus').isVisible());
    if (action === 'escape') await page.keyboard.press('Escape');
    else if (action === 'cancel') await dialog.locator('#referenceDeleteCancel').click();
    else await dialog.locator('#referenceDeleteConfirm').click();
    await dialog.waitFor({ state: 'hidden' });
    assert.ok(await page.locator('#referenceCollections[open]').isVisible());
    if (action !== 'confirm') assert.equal(await selected.innerText(), '待删除清单');
  }
  assert.deepEqual(await page.locator('#referenceCollectionSelect option').allInnerTexts(), [
    '莱茵生命的研究伦理',
    '第二份清单',
  ]);
}

async function checkUndoAndExport() {
  const note = page.locator('.referenceItem textarea');
  const select = page.locator('#referenceCollectionSelect');
  const save = page.locator('.referenceSave');
  const undo = page.locator('#referenceUndo');
  const capture = async (options) => {
    await page.locator('#line-88 > .referenceCaptureButton').click();
    await confirmCapture(options);
    await showNoticeAndOpen();
  };
  await capture({ newName: '批注测试', duplicate: '  第二份清单  ' });
  assert.deepEqual(await kinds(), ['story']);
  assert.equal(await select.locator('option:checked').innerText(), '批注测试');
  await editNote(await expand('story'), '原批注');
  await page.locator('[data-reference-action=remove]').click();
  await undo.waitFor();
  await page.locator('#referencesClose').click();
  await capture();
  await undo.click();
  await undo.waitFor({ state: 'hidden' });
  assert.ok(await note.isVisible());
  assert.equal(await note.inputValue(), '原批注');

  await page.locator('[data-reference-action=remove]').click();
  await undo.waitFor();
  await page.locator('#referencesClose').click();
  await capture();
  await editNote(await expand('story'), '新的批注');
  await undo.click();
  await page.waitForSelector('#referenceStatus[data-state=error]');
  assert.equal(await note.inputValue(), '新的批注');
  assert.ok(await undo.isVisible());

  // Drive input and export in one task so the transaction is still in progress.
  async function editAndExport({ fail, switchTo }) {
    await page.evaluate(
      ({ fail, switchTo }) => {
        if (fail) {
          const put = IDBObjectStore.prototype.put;
          IDBObjectStore.prototype.put = function (...args) {
            const request = put.apply(this, args);
            if (this.name === 'collections') {
              IDBObjectStore.prototype.put = put;
              request.addEventListener('success', () => this.transaction.abort());
            }
            return request;
          };
        }
        const area = document.querySelector('.referenceItem textarea');
        area.value = fail ? '待重试' : '修改成功';
        area.dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('#referencesExport').click();
        if (switchTo) {
          const picker = document.querySelector('#referenceCollectionSelect');
          picker.value = switchTo;
          picker.dispatchEvent(new Event('change'));
        }
      },
      { fail, switchTo },
    );
  }
  const downloads = [];
  const onDownload = (file) => downloads.push(file.suggestedFilename());
  page.on('download', onDownload);
  await editAndExport({ fail: true });
  await page.waitForSelector('#referenceStatus[data-state=error]');
  assert.equal(await save.getAttribute('data-state'), 'error');
  assert.match(await page.locator('#referenceStatus').innerText(), /导出失败/);
  assert.deepEqual(downloads, []);
  page.off('download', onDownload);

  const failedList = await select.inputValue();
  await select.selectOption({ label: '第二份清单' });
  await checkCollapsed();
  assert.deepEqual(await kinds(), ['archive'], 'rejected capture must leave the other list intact');
  const otherList = await select.inputValue();
  const [other] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#referencesExport').click(),
  ]);
  assert.match(other.suggestedFilename(), /^第二份清单-/);
  await select.selectOption(failedList);
  await checkCollapsed();
  await expand('story');
  assert.equal(await note.inputValue(), '待重试');
  const [retry] = await Promise.all([
    page.waitForEvent('download'),
    editAndExport({ switchTo: otherList }),
  ]);
  assert.match(retry.suggestedFilename(), /^批注测试-/);
  assert.match(await readFile(await retry.path(), 'utf8'), /修改成功/);
  assert.equal(await select.inputValue(), otherList);
}

async function checkEditorDuringSync() {
  const second = await targetFor('');
  await second.click('html:not([data-startup]) #openReferences:enabled');
  const remote = await expand('archive', second);
  const editor = (await expand('story')).locator('textarea');
  await editor.focus();
  await editor.evaluate((el) => el.setSelectionRange(1, 3));
  await editNote(remote, '另一页的批注');
  const archive = item('archive');
  await archive.locator('.referenceNotePreview', { hasText: '另一页的批注' }).waitFor();
  assert.equal(await archive.locator('textarea').inputValue(), '另一页的批注');
  assert.ok(await archive.locator('textarea').isHidden());
  assert.deepEqual(
    await editor.evaluate((el) => [
      document.activeElement === el,
      el.selectionStart,
      el.selectionEnd,
    ]),
    [true, 1, 3],
  );
  await second.close();
}

async function checkPhoneDrawer() {
  const checkWidth = async () => {
    for (const selector of ['#referenceCollections', '#referencesScroll']) {
      const widths = await page
        .locator(selector)
        .evaluate((el) => [el.scrollWidth, el.clientWidth]);
      assert.ok(widths[0] <= widths[1], `${selector} overflows at 320px: ${widths.join(' > ')}`);
    }
  };
  await openReferences('#openReferences');
  assert.equal(await items().count(), 3);
  await checkWidth();
  const row = await expand('module');
  await checkWidth();
  await row.locator('summary.referenceToggle').click();
  await checkCollapsed();
  await page.locator('#referenceDelete').click();
  const dialog = page.locator('#referenceDeleteDialog[open]');
  await dialog.waitFor();
  assert.match(await dialog.innerText(), /3 条引用和批注/);
  assert.ok(
    await dialog.evaluate((el) => {
      const { left, right } = el.getBoundingClientRect();
      return left >= 0 && right <= innerWidth && el.scrollWidth <= el.clientWidth;
    }),
  );
  await dialog.locator('#referenceDeleteCancel').click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await items().count(), 3);
}

try {
  // Capture one story paragraph, name the collection, and exercise multiple collections.
  await pageAt('reader/#2bb7ec7bc69958d273c09237/88');
  await page.waitForSelector('html:not([data-startup]) #line-88.referenceable');
  await page.locator('#openReaderReferences').click();
  await page.locator('#referenceCreateFirst').waitFor();
  assert.ok(await page.locator('#referenceManager').isHidden());
  assert.ok(await page.locator('#referencesExport').isHidden());
  await page.locator('#referenceCreateFirst').click();
  await saveName('初始清单');
  await page.locator('#referenceDelete').click();
  await page.locator('#referenceDeleteConfirm').click();
  await page.locator('#referenceCreateFirst:focus').waitFor();
  await page.locator('#referencesClose').click();
  assert.ok(await page.locator('#line-88 > .referenceCaptureButton').isVisible());
  await page.locator('#line-88 > .referenceCaptureButton').click();
  await page.waitForSelector('#referenceCaptureDialog[open]');
  assert.equal(await page.locator('#referenceCaptureKind').count(), 0);
  assert.match(await page.locator('#referenceCaptureQuote').innerText(), /叙拉古重逢/);
  assert.ok(await page.locator('#referenceCaptureNewFields').isVisible());
  await confirmCapture({ newName: '我的引用清单' });
  assert.match(await page.locator('#referenceNotice').innerText(), /已加入「我的引用清单」/);
  await checkPlainTriggers();
  await showNoticeAndOpen();
  assert.equal(await items().count(), 1);
  const story = item('story');
  const storyToggle = story.locator('summary.referenceToggle');
  assert.match(await story.locator('.referenceQuote').innerText(), /叙拉古重逢/);
  assert.ok(await story.locator('.referenceNotePreview').isHidden());
  await storyToggle.press('Enter');
  await story.locator('details[open] textarea').waitFor();
  assert.ok(await story.locator('.referenceQuote').isVisible());
  assert.ok(await story.locator('.referenceAdded').isVisible());
  await storyToggle.press('Space');
  await checkCollapsed();
  await checkSourceAndExpand('story', '剧情', '叙拉古人', 'IS-2 荣誉之人 · 行动前', '拉普兰德');
  assert.equal(
    await story.locator('.referenceQuote').textContent(),
    (await page.locator('#line-88 > p').textContent()).trim(),
  );
  const quoteBox = await story.locator('.referenceQuote').boundingBox();
  const midline = quoteBox.y + 14;
  await page.mouse.move(quoteBox.x + 2, midline);
  await page.mouse.down();
  await page.mouse.move(quoteBox.x + 130, midline, { steps: 8 });
  await page.mouse.up();
  assert.ok(await page.evaluate(() => window.getSelection().toString().length > 0));
  assert.ok(
    await story.locator('details[open]').isVisible(),
    'selecting the quote must not collapse it',
  );
  await page.locator('#referenceRename').click();
  await saveName('  莱茵生命   考据  ');
  const select = page.locator('#referenceCollectionSelect');
  const firstId = await select.inputValue();
  assert.equal(await select.locator('option:checked').innerText(), '莱茵生命 考据');
  await page.locator('#referenceCreate').click();
  await saveName('第二份清单', ' 莱茵生命  考据 ');
  await waitForItemCount(0);
  assert.match(await page.locator('#referenceEmpty').innerText(), /暂无引用/);
  assert.equal(await select.locator('option:checked').innerText(), '第二份清单');
  await select.selectOption(firstId);
  await page.locator('#referenceRename').click();
  await saveName('莱茵生命的研究伦理', ' 第二份清单 ');
  await page.locator('#referenceRename').click();
  await saveName('  莱茵生命的研究伦理  ');
  assert.equal(await select.inputValue(), firstId);
  assert.deepEqual(await kinds(), ['story']);
  await page.locator('#referenceCreate').click();
  await saveName('待删除清单');
  await checkDeleteDialog();
  await select.selectOption({ label: '莱茵生命的研究伦理' });
  await checkCollapsed();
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
    '莱茵生命的研究伦理',
  );
  assert.ok(
    (await page.locator('#referenceCaptureSelect option').allInnerTexts()).includes('第二份清单'),
  );
  await confirmCapture({ target: '第二份清单' });
  assert.match(await page.locator('#referenceNotice').innerText(), /已加入「第二份清单」/);
  await showNoticeAndOpen();
  await waitForItemCount(1);
  const archiveRow = await checkSourceAndExpand('archive', '档案', '能天使', '综合体检测试');
  assert.equal(
    await archiveRow.locator('.referenceQuote').textContent(),
    (await archiveEntry.locator('.operatorNarrative').textContent()).trim(),
  );
  await page.locator('#referencesClose').click();
  await archiveEntry.locator(':scope > .referenceCaptureButton').click();
  await confirmCapture({ target: '莱茵生命的研究伦理' });
  assert.match(await page.locator('#referenceNotice').innerText(), /已加入「莱茵生命的研究伦理」/);
  await showNoticeAndOpen();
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
  await confirmCapture({ target: '莱茵生命的研究伦理' });
  await showNoticeAndOpen();
  await waitForItemCount(3);
  const moduleRow = await checkSourceAndExpand('module', '模组', '能天使', '能天使的杰作');
  assert.equal(
    await moduleRow.locator('.referenceQuote').textContent(),
    (await moduleEntry.locator('.operatorNarrative').textContent()).trim(),
  );
  assert.deepEqual(await kinds(), ['story', 'archive', 'module']);

  // Two annotations remain visually and structurally separate from the source text.
  await expand('story');
  assert.equal(await items().locator('details[open]').count(), 2);
  await editNote(story, '临时批注');
  await storyToggle.click();
  const preview = story.locator('.referenceNotePreview');
  assert.ok(await preview.isVisible());
  assert.match(await preview.innerText(), /临时批注/);
  assert.ok(await moduleRow.locator('textarea').isVisible());
  await expand('story');
  await editNote(story, '');
  await storyToggle.click();
  assert.ok(await preview.isHidden());
  await expand('story');
  await editNote(story, '第一处批注：重点核对发言者的立场。');
  await storyToggle.click();
  assert.match(await preview.innerText(), /第一处批注/);
  await editNote(moduleRow, '第二处批注：与档案中的经历互相印证。');
  assert.equal(await page.locator('.referenceItem textarea').count(), 3);
  assert.match(await story.locator('.referenceQuote').textContent(), /叙拉古重逢/);
  assert.equal(await story.locator('textarea').inputValue(), '第一处批注：重点核对发言者的立场。');

  // Move the module to the front, then remove and restore the archive item.
  for (let move = 0; move < 2; move++) {
    await moduleRow.locator('[data-reference-action="up"]').click();
    await waitForKinds(
      move === 0 ? ['story', 'module', 'archive'] : ['module', 'story', 'archive'],
    );
    assert.ok(await moduleRow.locator('textarea').isVisible());
    assert.ok(await preview.isVisible());
    assert.equal(await items().locator('details[open]').count(), 1);
  }
  assert.deepEqual(await kinds(), ['module', 'story', 'archive']);
  assert.equal(
    await page.evaluate(() => document.activeElement?.closest('.referenceItem')?.dataset.kind),
    'module',
  );
  const archive = await expand('archive');
  await archive.locator('[data-reference-action="remove"]').click();
  await waitForItemCount(2);
  assert.deepEqual(await kinds(), ['module', 'story']);
  await page.waitForFunction(() =>
    document.querySelector('#referenceStatus')?.textContent.includes('已移除第 3 条'),
  );
  await page.locator('#referenceUndo').waitFor({ state: 'visible' });
  await page.locator('#referenceUndo').click();
  await waitForItemCount(3);
  assert.deepEqual(await kinds(), ['module', 'story', 'archive']);
  await archive.locator('details[open] textarea').waitFor();
  assert.equal(await page.locator('#referenceUndo').isVisible(), false);

  // Closing the drawer or switching collections resets the disclosures, even without a reload.
  await page.locator('#referencesClose').click();
  await openReferences('#openReferences');
  await expand('story');
  await select.selectOption({ label: '第二份清单' });
  await waitForItemCount(1);
  await checkCollapsed();
  await expand('archive');
  await select.selectOption({ label: '莱茵生命的研究伦理' });
  await waitForItemCount(3);
  await checkCollapsed();

  // Reload: the named collection, order and both annotations are still editable.
  await page.locator('#referencesClose').click();
  await page.reload();
  await openReferences('#openReferences');
  assert.deepEqual(await kinds(), ['module', 'story', 'archive']);
  assert.equal(await select.locator('option:checked').innerText(), '莱茵生命的研究伦理');
  assert.match(await preview.innerText(), /第一处批注/);
  assert.match(await moduleRow.locator('.referenceNotePreview').innerText(), /第二处批注/);
  assert.ok(await archive.locator('.referenceNotePreview').isHidden());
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
  await expand('archive');
  await archive.locator('[data-reference-link]').click();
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
  await revisitOperatorEntry('archive');
  await openReferences('#openReferences');
  await expand('module');
  await moduleRow.locator('[data-reference-link]').click();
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
  await revisitOperatorEntry('module');
  await openReferences('#openReferences');
  await expand('story');
  const storyLink = story.locator('[data-reference-link]');
  await storyLink.click();
  await page.waitForSelector('html:not([data-startup]) #line-88.selected');
  assert.match(
    await page.locator('#line-88 > .referenceCaptureButton').getAttribute('aria-label'),
    /拉普兰德/,
  );

  // A repeated link has no hashchange. The selected line may be far outside the viewport.
  await page.locator('#readerView main').evaluate((el) => (el.scrollTop = el.scrollHeight));
  await page.waitForFunction(
    () => document.querySelector('#line-88').getBoundingClientRect().bottom < 0,
  );
  await openReferences();
  await expand('story');
  assert.ok(await storyLink.evaluate((anchor) => anchor.href === location.href));
  await storyLink.click();
  await page.waitForFunction(() => {
    const rect = document.querySelector('#line-88.selected')?.getBoundingClientRect();
    return rect && rect.top >= 0 && rect.bottom <= innerHeight;
  });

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
  await checkEditorDuringSync();

  // The drawer and the site header fit a narrow phone viewport with persisted items.
  await page.locator('#referencesClose').click();
  await page.setViewportSize({ width: 320, height: 812 });
  await pageAt('');
  await page.waitForSelector('#openReferences:enabled');
  await page.evaluate(() => document.fonts.ready);
  for (const width of [561, 560, 521, 520, 501, 500, 461, 460, 381, 380, 341, 340, 320]) {
    await page.setViewportSize({ width, height: 812 });
    assert.ok(
      await page
        .locator('.appHeader')
        .evaluate((header) => header.scrollWidth <= header.clientWidth),
      'fixed navigation overflows at ' + width + 'px',
    );
  }
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    'home page should not overflow at 320px with the new header action',
  );
  await checkPlainTriggers();
  await checkPhoneDrawer();

  // Capturing from the operator dialog inside the reader also works above the modal.
  await page.setViewportSize({ width: 1366, height: 900 });
  await pageAt('reader/#2bb7ec7bc69958d273c09237/88');
  await page.waitForSelector('html:not([data-startup]) #line-88 button.speakerName');
  await page.locator('#line-88 button.speakerName').first().click();
  await page.locator('#operatorSections [data-section="archive"]').click();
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
  await showNoticeAndOpen();
  assert.equal(await page.locator('#operatorDialog').getAttribute('open'), '');
  await page.locator('#referencesClose').click();
  await page.waitForFunction(() => document.activeElement?.id === 'openOperatorReferences');
  assert.equal(await page.locator('#operatorDialog').getAttribute('open'), '');
  await openReferences('#openOperatorReferences');
  await expand('story');
  await storyLink.click();
  await page.waitForSelector('#operatorDialog', { state: 'hidden' });
  await page.waitForSelector('#line-88.selected');
  await checkUndoAndExport();

  // The record reader has no collection dialog, including in the nested operator view.
  await pageAt('reader/record/#chapter=8ada6355914be8e710a88f8c&line=39');
  await page.locator('#line-39 button.speakerName').click();
  await page.locator('#operatorSections [data-section="archive"]').click();
  await page.waitForSelector('#operatorDialog[open] .operatorEntry');
  assert.equal(await page.locator('[data-open-references], .referenceCaptureButton').count(), 0);
  assert.deepEqual(errors, []);
  console.log(
    'PASS  Mixed-source references, named collections, annotations, ordering, persistence, source links and Markdown export',
  );
} finally {
  await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
}
