// Optional operator title acceptance test. Use a preview URL or serve dist/ directly:
// node tests/browser/operator-appellations.mjs [http://127.0.0.1:4321/Terra-Records/]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const base = new URL(process.argv[2] || 'http://localhost:4321/Terra-Records/');
if (!base.pathname.endsWith('/')) base.pathname += '/';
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
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));

const samples = [
  ['char_103_angel', '能天使', 'Exusiai'],
  ['char_195_glassb', '真理', 'Истина'],
  ['char_4064_mlynar', '玛恩纳', 'Młynar'],
  ['char_4000_jnight', '正义骑士号', '"Justice Knight"'],
  ['char_616_pithst', '盟约·辅助干员', 'Alliance/Supportive Opertator'],
  ['char_4179_monstr', 'Mon3tr', 'Mon3tr'],
  ['char_1016_agoat2', '纯烬艾雅法拉', 'Eyjafjalla the Hvít Aska'],
];

async function titleState() {
  return page.locator('#operatorTitle').evaluate((heading) => {
    const name = heading.querySelector('#operatorTitleName');
    const appellation = heading.querySelector('#operatorTitleAppellation');
    const nameRect = name.getBoundingClientRect();
    const appellationRect = appellation.getBoundingClientRect();
    const sidebar = heading.closest('.operatorSidebar').getBoundingClientRect();
    return {
      name: name.textContent,
      appellation: appellation.textContent,
      hidden: appellation.hidden,
      visible: appellation.checkVisibility(),
      nameFont: parseFloat(getComputedStyle(name).fontSize),
      appellationFont: parseFloat(getComputedStyle(appellation).fontSize),
      nameRect: nameRect.toJSON(),
      appellationRect: appellationRect.toJSON(),
      sidebarRight: sidebar.right,
    };
  });
}

try {
  await page.goto(new URL('operators/', base).href);
  await page.waitForSelector('#operatorTitleName');
  assert.equal((await titleState()).hidden, true, 'the directory heading has no appellation');

  for (const [id, name, appellation] of samples) {
    await page.goto(new URL(`operators/#${id}`, base).href);
    await page.waitForFunction(
      (expected) => document.querySelector('#operatorTitleName')?.textContent === expected,
      name,
    );
    await page.waitForSelector('#operatorTitleAppellation:not([hidden])');
    const title = await titleState();
    assert.equal(title.appellation, appellation);
    assert.equal(title.visible, true);
    assert.ok(title.appellationFont > 0 && title.appellationFont < title.nameFont);
    assert.equal(await page.locator('#operatorIdentityKind').innerText(), '干员记录');
    assert.equal(await page.locator('#operatorIdentityMeta').isHidden(), true);
    assert.equal((await page.locator('.operatorHeading').innerText()).includes('char_'), false);
  }

  await page.goto(new URL('operators/#char_103_angel', base).href);
  await page.waitForSelector('#operatorTitleAppellation:not([hidden])');
  const desktop = await titleState();
  assert.ok(Math.abs(desktop.appellationRect.left - desktop.nameRect.left) < 1);
  assert.ok(desktop.appellationRect.top >= desktop.nameRect.bottom);
  assert.ok(desktop.appellationRect.right <= desktop.sidebarRight);

  await page.setViewportSize({ width: 320, height: 812 });
  await page.goto(new URL('operators/#char_1016_agoat2', base).href);
  await page.waitForSelector('#operatorTitleAppellation:not([hidden])');
  const mobile = await titleState();
  assert.equal(mobile.appellation, 'Eyjafjalla the Hvít Aska');
  assert.ok(Math.abs(mobile.appellationRect.left - mobile.nameRect.left) < 1);
  assert.ok(mobile.appellationRect.top >= mobile.nameRect.bottom);
  assert.ok(mobile.appellationRect.left <= mobile.appellationRect.right);
  assert.ok(mobile.appellationRect.right <= mobile.sidebarRight + 0.5);
  assert.ok(
    await page
      .locator('.operatorSidebar')
      .evaluate((sidebar) => sidebar.scrollWidth <= sidebar.clientWidth),
  );
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));

  // The same shared title is used when opening an operator from a speaker name in the reader.
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(new URL('reader/#2bb7ec7bc69958d273c09237/88', base).href);
  await page.waitForSelector('html:not([data-startup]) #line-88 button.speakerName');
  await page.locator('#line-88 button.speakerName').first().click();
  await page.waitForSelector('#operatorDialog[open] #operatorTitleAppellation:not([hidden])');
  const dialog = await titleState();
  assert.equal(dialog.name, '拉普兰德');
  assert.equal(dialog.appellation, 'Lappland');
  assert.ok(dialog.appellationFont < dialog.nameFont);
  assert.equal(await page.locator('#operatorIdentityMeta').isHidden(), true);
  assert.equal((await page.locator('.operatorHeading').innerText()).includes('char_'), false);
  await page.locator('#operatorClose').click();
  await page.waitForSelector('#operatorDialog', { state: 'hidden' });

  assert.deepEqual(errors, []);
  console.log(
    'PASS  Operator appellations preserve source spelling, sit below the title, and fit mobile',
  );
} finally {
  await browser.close();
}
