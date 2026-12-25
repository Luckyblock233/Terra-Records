// Run with a production build and Playwright. Pass a preview URL to use it instead of dist/.
// node tests/browser/reader-view-modes.mjs [http://localhost:4321/Terra-Records/]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
const base = new URL(process.argv[2] || 'http://localhost:4321/Terra-Records/');
const hash = '#2bb7ec7bc69958d273c09237/88'; // IS-2 行动前, 拉普兰德
const errors = [];
const liveArt = process.env.READER_LIVE_ART === '1';

async function serveReader(route, imageWidth) {
  const url = new URL(route.request().url());
  // By default exercise the real scene and speaker cues with deterministic image dimensions.
  if (url.hostname === 'raw.githubusercontent.com' && route.request().resourceType() === 'image') {
    if (liveArt) return route.continue();
    return route.fulfill({
      contentType: 'image/svg+xml',
      headers: { 'access-control-allow-origin': '*' },
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="${imageWidth}" height="900"></svg>`,
    });
  }
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return route.abort();
  if (process.argv[2]) return route.continue();
  const relative =
    url.pathname.slice(base.pathname.length) + (url.pathname.endsWith('/') ? 'index.html' : '');
  return route.fulfill({ path: fileURLToPath(new URL('../../dist/' + relative, import.meta.url)) });
}

async function settle(page) {
  // Scene selection is recomputed on the next frame after a layout change.
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

async function checkPosition(page) {
  await settle(page);
  assert.equal(new URL(page.url()).hash, hash);
  assert.equal(await page.locator('#content .selected').getAttribute('id'), 'line-88');
  assert.ok(
    await page.locator('#line-88').evaluate((line) => {
      const { x, y, width, height } = line.getBoundingClientRect();
      return line.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    }),
    'The selected paragraph must remain in view and clear of the controls',
  );
  const overflow = await page
    .locator('#readerView main, .readerDockActions, #mobileReaderBar, .storySceneToolbar')
    .evaluateAll((areas) =>
      areas.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.id || el.className),
    );
  assert.deepEqual(overflow, [], 'Horizontal overflow at ' + page.viewportSize().width);
}

async function checkStage(page, focused) {
  const { width, height } = page.viewportSize();
  const { stageHeight, gap, rows, aspectError } = await page.evaluate(() => {
    const main = document.querySelector('#readerView main').getBoundingClientRect();
    const stage = document.querySelector('.storySceneStage').getBoundingClientRect();
    const art = document.querySelector('#storySceneOpen img');
    const rows = [...document.querySelectorAll('#content .line[data-reading-index]')].filter(
      (el) => {
        const { top, bottom } = el.getBoundingClientRect();
        return top >= main.top && bottom <= main.bottom;
      },
    );
    return {
      stageHeight: stage.height,
      aspectError: Math.abs(stage.width - (stage.height * art.naturalWidth) / art.naturalHeight),
      gap: stage.top - document.querySelector('#readerView').getBoundingClientRect().top,
      rows: rows.length,
    };
  });
  console.log(
    width,
    focused ? 'focus' : 'normal',
    Math.round(stageHeight),
    'px stage,',
    rows,
    'full paragraphs',
  );
  assert.ok(stageHeight > 0 && stageHeight <= height * (focused ? 0.5 : 0.43) + 1);
  if (height <= 400)
    assert.ok(stageHeight >= 64 && rows >= 1, 'Keep both panes usable in landscape');
  assert.ok(aspectError < 1, 'Loaded artwork and stage should have the same aspect ratio');
  assert.equal(await page.isVisible('.storySceneToolbar'), !focused);
  if (focused) assert.ok(gap <= 1, 'No space reserved for hidden tools');
  if (width === 1280 && height === 720) assert.ok(rows >= (focused ? 6 : 4));
}

async function checkViewer(page, mobile, activate) {
  const markVisible = () =>
    page
      .locator('#storySceneOpen .sceneZoomMark')
      .evaluate((mark) =>
        mark.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
      );
  assert.equal(await markVisible(), false);
  if (!mobile) {
    await page.hover('#storySceneOpen');
    assert.ok(await markVisible());
    await page.hover('#line-88');
    assert.equal(await markVisible(), false);
  }

  // Tapping the picture must still open the viewer without a visible magnifier.
  await activate('#storySceneOpen');
  await page.waitForSelector('#figureViewer[open] #figureZoomIn:enabled');
  const art = page.locator('#figureViewerCanvas img');
  const fit = await art.boundingBox();
  const [w, h] = await art.evaluate((img) => [img.naturalWidth, img.naturalHeight]);
  assert.ok(fit.width > 0 && Math.abs(fit.width - (fit.height * w) / h) < 1);
  const [width, height] = await page
    .locator('#figureViewerViewport')
    .evaluate((viewport) => [viewport.clientWidth, viewport.clientHeight]);
  assert.ok(Math.abs(fit.width - Math.min(width, (height * w) / h)) < 1);
  const dimensions = await page.textContent('#figureViewerDimensions');
  assert.ok(dimensions.replace(/\s/g, '').includes(`${w}×${h}`));
  const clipped = await page
    .locator('#figureViewer :is(button, summary, a):visible')
    .evaluateAll((items) =>
      items
        .filter((item) => {
          const { top, right, bottom, left } = item.getBoundingClientRect();
          return top < -1 || left < -1 || right > innerWidth + 1 || bottom > innerHeight + 1;
        })
        .map((item) => item.id || item.tagName),
    );
  assert.deepEqual(clipped, [], 'Viewer controls should fit within the screen');

  await activate('#figureZoomIn');
  assert.ok((await art.boundingBox()).width > fit.width);
  if (mobile) await activate('#figureZoomOriginal');
  else await page.keyboard.press('1');
  assert.equal((await art.boundingBox()).width, w);
  if (mobile) await activate('#figureZoomFit');
  else await page.keyboard.press('0');
  assert.ok(Math.abs((await art.boundingBox()).width - fit.width) < 1);
  await activate('#figureViewerTrace summary');
  assert.ok(await page.isVisible('#figureViewerSource'));
  if (mobile) await activate('#figureViewerTrace summary');
  else await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#figureViewerSource'), false);
  assert.ok(await page.isVisible('#figureViewer'));
  assert.ok(await page.isVisible('#figureViewerClose'));
  if (mobile) await activate('#figureViewerClose');
  else await page.keyboard.press('Escape');
  await page.waitForSelector('#figureViewer', { state: 'hidden' });
  await checkPosition(page);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'storySceneOpen');
  if (!mobile) {
    await activate('#storyScenePlacement');
    await page.waitForSelector('#storyScene[data-floating]');
    await page.mouse.move(0, 0);
    assert.ok(await markVisible());
    await activate('#storyScenePlacement');
    await page.mouse.move(0, 0);
    assert.equal(await markVisible(), false);
    await checkPosition(page);
  }
}

async function checkModes(width, height, mobile, imageWidth = 1600) {
  const page = await browser.newPage({
    baseURL: base.href,
    viewport: { width, height },
    hasTouch: mobile,
    isMobile: mobile,
    reducedMotion: 'reduce',
  });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) => serveReader(route, imageWidth));
  // An old hidden-toolbar preference must not leave the reader without its controls.
  await page.addInitScript(() => {
    if (location.protocol.startsWith('http'))
      localStorage.setItem('terra-reader-panels-v1', JSON.stringify({ toolsHidden: true }));
  });
  if (width === 1280) {
    // 7-10 has a choice without a jump destination. Keep its original caption and icon.
    await page.goto('reader/#03e6862e3226f1193396a476/103');
    await page.waitForSelector('html:not([data-startup]) #line-103 button.uiButton');
    const choice = page.locator('#line-103 button.uiButton').first();
    assert.equal(await choice.innerText(), '（迷迭香好凶......！）');
    assert.ok(await choice.locator('svg').isVisible());
    const find = page.getByRole('button', { name: '篇内查找', exact: true });
    assert.equal((await find.textContent()).trim(), '');
    assert.ok(await find.locator('svg').isVisible());
    await find.click();
    assert.ok(await page.isVisible('#readerFindPanel'));
    await page.goto('about:blank');
  }
  if (width === 320) {
    // CF-TR-1 has a long stage code, chapter title and phase on the same line.
    await page.goto('reader/#f3460a59ddf62ef3f60f2d79/220');
    await page.waitForSelector(
      'html:not([data-startup]) #readerTools[data-chapter-scrolled] #breadcrumb',
    );
    await settle(page);
    const title = await page.locator('#breadcrumbTitle').boundingBox();
    const phase = await page.locator('#breadcrumbPhase').boundingBox();
    const actions = await page.locator('.readerDockActions').boundingBox();
    assert.ok(title.width > 0 && title.x + title.width <= phase.x);
    assert.ok(phase.x + phase.width <= actions.x, 'Chapter labels must leave room for the buttons');
    await page.goto('about:blank');
  }
  await page.goto('reader/' + hash);
  await page.waitForSelector('html:not([data-startup]) #line-88.selected');
  if (width === 1280) {
    await settle(page);
    const family = (selector) =>
      page
        .locator(selector)
        .first()
        .evaluate((node) => getComputedStyle(node).fontFamily);
    assert.match(await family('#readerRail'), /^"Terra Sans CN"/);
    assert.match(await family('#readerTypeTitle'), /^"Noto Serif SC"/);
    assert.match(await family('#readingFont'), /^"Terra Sans CN"/);
    assert.match(await family('#catalogToggle'), /^"Terra Sans CN"/);
    assert.match(await family('#title'), /^"Noto Serif SC"/);
    assert.match(await family('#content .line.dialogue p'), /^"Noto Serif SC"/);
    assert.match(await family('#content .speakerName'), /^"Noto Serif SC"/);
  }
  assert.equal(await page.textContent('#breadcrumbCode'), 'IS-2');
  assert.equal(await page.textContent('#breadcrumbPhase'), '行动前');
  const activate = (selector) => (mobile ? page.tap(selector) : page.click(selector));
  const focus = '#readerView #readerFocusToggle';
  const scene = '#storySceneToggle';
  assert.ok(await page.isVisible('.readerDockActions #readerFocusToggle'));
  assert.equal(await page.locator('#readerToolsToggle, #readerToolsShow').count(), 0);
  const displayLayout = () =>
    page
      .locator('[aria-labelledby="readerDisplayTitle"].railSection')
      .evaluate((section) => [
        section.offsetHeight,
        section.querySelector('.railDisplayControls').offsetTop,
        section.querySelector('#readerThemeToggle').offsetTop,
      ]);
  assert.equal((await page.textContent(focus)).trim(), '');
  assert.equal(await page.getAttribute(focus, 'aria-label'), '专注阅读');
  if (await page.isVisible('#storyScene')) await activate('#storySceneHide');
  await checkPosition(page);
  if (mobile) {
    await page.waitForSelector('#readerTools[data-chapter-scrolled] #breadcrumb');
    const labels = await page
      .locator('#breadcrumb > span:visible, #mobileReaderBar button span:visible')
      .evaluateAll((items) =>
        items.map((item) => {
          const { fontSize, lineHeight } = getComputedStyle(item);
          return [item.textContent.trim(), fontSize, lineHeight];
        }),
      );
    assert.equal(labels.length, 7);
    for (const [label, size, height] of labels)
      assert.deepEqual([size, height], ['16px', '24px'], `Mobile typography for ${label}`);
  }

  for (const illustrated of [false, true]) {
    if (illustrated) {
      if (!(await page.isVisible(scene))) await activate('#readerRailToggle');
      await activate('#readerThemeToggle');
      await activate(scene);
      await checkPosition(page);
      await page.waitForSelector('#storySceneOpen img');
      await page.waitForSelector('#storySceneCast [data-speaking] img[src*="avg_npc_683_1"]');
      await checkPosition(page);
      await checkStage(page, false);
      if (liveArt) {
        const sizes = await page
          .locator('#storySceneOpen img, #storySceneCast img')
          .evaluateAll((images) =>
            images.map((image) => [image.naturalWidth, image.naturalHeight]),
          );
        assert.ok(sizes.length >= 2 && sizes.every(([w, h]) => w > 0 && h > 0));
        console.log('Loaded artwork sizes', sizes);
      }
      await checkViewer(page, mobile, activate);
    }
    assert.equal(await page.getAttribute(scene, 'aria-checked'), String(illustrated));
    assert.ok(await page.isVisible(focus + ' .enterFocus'));
    assert.equal(await page.isVisible(focus + ' .leaveFocus'), false);
    await activate(focus);
    await page.waitForSelector(
      '#readerView[data-focus-mode] #readerFocusToggle[aria-pressed=true]',
    );
    assert.ok(await page.isVisible(focus + ' .leaveFocus'));
    assert.equal(await page.isVisible(focus + ' .enterFocus'), false);
    const exit = await page.locator(focus).boundingBox();
    assert.ok(exit.width >= 44 && exit.height >= 44);
    assert.ok(exit.x >= width - 72 && exit.x + exit.width <= width && exit.y >= 0 && exit.y <= 24);
    assert.equal(await page.getAttribute('html', 'data-theme'), illustrated ? 'light' : 'dark');
    await checkPosition(page);
    for (const selector of [
      '#readerRail',
      '#readerTools',
      '#mobileReaderBar',
      '#readingContext',
      '#readingProgress',
    ]) {
      assert.equal(
        await page.isVisible(selector),
        false,
        selector + ' should be hidden in focus mode',
      );
    }
    if (illustrated) await checkStage(page, true);
    else {
      const gap = await page
        .locator('#readerView')
        .evaluate(
          (view) =>
            view.querySelector('main').getBoundingClientRect().top -
            view.getBoundingClientRect().top,
        );
      assert.ok(Math.abs(gap) <= 1, `Exit button reserved ${gap}px above the text at ${width}px`);
    }
    if (mobile) await activate(focus);
    else await page.keyboard.press('Escape');
    await page.waitForSelector(
      '#readerView:not([data-focus-mode]) #readerFocusToggle[aria-pressed=false]',
    );
    await checkPosition(page);
    assert.equal(await page.isVisible('#storyScene'), illustrated);
    assert.ok(await page.isVisible('#adoptReadingPosition'));
    assert.ok(await page.isVisible(mobile ? '#mobileReaderBar' : '#readerRailTools'));

    if (mobile) {
      await activate('#readerRailToggle');
      const tools = await page.locator('#readerRailTools').boundingBox();
      const bar = await page.locator('#mobileReaderBar').boundingBox();
      assert.ok(tools.height <= height * 0.6 + 1 && tools.y + tools.height < bar.y);
      const links = await page.locator('#readerSiteNav a').evaluateAll((items) =>
        items.map((link) => {
          const { y, width } = link.getBoundingClientRect();
          return { y, width };
        }),
      );
      assert.equal(links.length, 4);
      for (const link of links) {
        assert.equal(link.y, links[0].y);
        assert.ok(Math.abs(link.width - links[0].width) < 1);
      }
      await page.locator('#compactToggle').scrollIntoViewIfNeeded();
      assert.ok(await page.locator('#readerRailTools').evaluate((panel) => panel.scrollTop > 0));
      await activate('#readerRailToggle');
      assert.ok(await page.isHidden('#readerRailTools'));
      assert.equal(await page.getAttribute('#readerRailToggle', 'aria-expanded'), 'false');
      await activate('#readerRailToggle');
      await page.waitForSelector('#readerSiteIndex:focus');
    }
    const before = await displayLayout();
    assert.equal(await page.locator('.railDisplayControls > button').count(), 3);
    await activate('.railDisplayControls #readerRailFocus');
    await page.waitForSelector('#readerView[data-focus-mode]');
    assert.equal(await page.isVisible('#readerRail'), false);
    assert.equal(await page.isVisible('#readerTools'), false);
    await checkPosition(page);
    if (mobile) await activate(focus);
    else await page.keyboard.press('Escape');
    await checkPosition(page);
    assert.ok(await page.isVisible('.readerDockActions #readerFocusToggle'));
    assert.equal(await page.isVisible('#storyScene'), illustrated);
    assert.equal(
      await page.evaluate(() => document.activeElement.id),
      mobile ? 'readerRailToggle' : 'readerRailFocus',
    );
    if (mobile) await activate('#readerRailToggle');
    assert.deepEqual(await displayLayout(), before);
    if (mobile) {
      if (illustrated) await activate('#readerRailToggle');
      else {
        await page.tap('#readerView main', { position: { x: 40, y: 12 } });
        await checkPosition(page);
      }
      assert.ok(await page.isHidden('#readerRailTools'));
    }
  }
  await activate('#storySceneHide');
  assert.equal(await page.getAttribute(scene, 'aria-checked'), 'false');
  assert.equal(await page.isVisible('#storyScene'), false);
  await checkPosition(page);
  if (!mobile) {
    await activate(focus);
    await page.keyboard.press('ArrowDown');
    await settle(page);
    assert.notEqual(await page.locator('#content .selected').getAttribute('id'), 'line-88');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Escape');
    await checkPosition(page);
  }
  // The old selection must not pull us back after scrolling away in text mode.
  await page.locator('#readerView main').evaluate((main) => {
    main.scrollTop = 0;
  });
  await settle(page);
  if (mobile) await activate('#readerRailToggle');
  await activate(scene);
  await settle(page);
  await activate(focus);
  await settle(page);
  assert.equal(await page.locator('#readerView main').evaluate((main) => main.scrollTop), 0);
  assert.equal(await page.isVisible('#line-88.selected'), false);
  await page.close();
  console.log('PASS  IS-2 paragraph 88 across text, illustrated and focus modes at ' + width);
}

try {
  await checkModes(1280, 720, false);
  await checkModes(1366, 900, false);
  // A 4:3 image changes the initial 16:9 stage height after its request finishes.
  await checkModes(375, 812, true, 1200);
  await checkModes(320, 812, true);
  await checkModes(812, 375, true);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
