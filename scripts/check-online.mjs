import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import { parseCharacterNames } from '../src/lib/character-names.js';
import { siteName } from '../src/lib/site.js';
import { resolveReadingPosition } from '../src/features/reader/reading-session.js';
const read = (path) => readFile(path, 'utf8');
const page = await read('src/components/reader/ReaderWorkspace.astro');
const pages = {
  home: await read('dist/index.html'),
  reader: await read('dist/reader/index.html'),
  record: await read('dist/reader/record/index.html'),
  operators: await read('dist/operators/index.html'),
  acknowledgements: await read('dist/acknowledgements/index.html'),
};
const app = await read('src/features/reader/app.js');
const config = await read('astro.config.mjs');
const fontStylesheet = new URL('https://example.org/Terra-Records/assets/fonts/fonts.css');
assert.match(config, /base:\s*['"]\/Terra-Records['"]/);
assert.match(config, /output:\s*['"]static['"]/);
assert.match(page, /import.*reader\/app\.js/);
const [readmeHeading] = (await read('README.md')).split(/\r?\n/, 1);
const banner = readmeHeading.match(/^\[!\[([^\]]+)\]\(([^)]+)\)\]\(([^)]+)\)$/);
if (banner) {
  const [, alt, image, link] = banner;
  assert.ok(alt.startsWith(siteName), 'README banner must include the site name');
  assert.equal(image, '.github/assets/homepage.gif');
  assert.equal(link, 'https://Luckyblock233.github.io/Terra-Records/');
  assert.match((await readFile(image)).toString('ascii', 0, 6), /^GIF8[79]a$/);
} else {
  assert.equal(readmeHeading, '# ' + siteName);
}
for (const [name, html] of Object.entries(pages)) {
  const title = html.match(/<title>([^<]+)<\/title>/)?.[1];
  if (name === 'home') assert.equal(title, siteName);
  else assert.ok(title?.endsWith(' · ' + siteName), name + ': incorrect site name in title');
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(new Set(ids).size, ids.length, `${name}: duplicate component IDs`);
  assert.doesNotMatch(
    html,
    /id="(?:inspectorToggle|notesPanel|notesPane|saveNote|bookmark|exportExcerpt|readerFiltersToggle)"|data-excerpt-base/,
  );
  assert.ok(ids.includes('themeToggle'), `${name}: missing theme control`);
  for (const [, attributes, content] of html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) {
    const label = attributes.match(/\bid="([^"]+)"/)?.[1] ?? content.replace(/<[^>]*>/g, '').trim();
    assert.match(
      attributes,
      /\btype="(?:button|submit|reset)"/,
      `${name}: missing type on ${label}`,
    );
    assert.match(content, /<svg\b[^>]*\baria-hidden="true"/, `${name}: missing SVG on ${label}`);
    if (/\bdata-open-references\b/.test(attributes)) {
      assert.doesNotMatch(attributes, /\bdisabled\b/, `${name}: disabled #${label}`);
      assert.doesNotMatch(
        content,
        /data-reference-count|referenceCount/,
        `${name}: badge on #${label}`,
      );
    }
    assert.ok(
      /\baria-(?:label|labelledby)="[^"]+"/.test(attributes) ||
        content.replace(/<[^>]*>/g, '').trim(),
      `${name}: missing accessible label on ${label}`,
    );
  }
  for (const id of ['readerNav', 'operatorNav', 'thanksNav']) {
    assert.ok(ids.includes(id), `${name}: missing #${id}`);
  }
  assert.ok(!ids.includes('homeNav'), `${name}: unexpected #homeNav`);
  const header = html.match(/<header\b[^>]*\bappHeader\b[^>]*>([\s\S]*?)<\/header>/)?.[1] ?? '';
  assert.match(header, /<a\b[^>]*\bid="operatorNav"[^>]*\bhref="\/Terra-Records\/operators\/"/);
  if (name !== 'record')
    assert.match(
      header,
      /<button\b[^>]*\bid="openHeaderHistory"[^>]*data-open-history[^>]*aria-label="阅读历史"/,
    );
  const searchLinks =
    header.match(/<a\b[^>]*\bhref="\/Terra-Records\/reader\/#search"[^>]*>/g) ?? [];
  assert.equal(searchLinks.length, 1, `${name}: expected one header search link`);
  assert.match(searchLinks[0], /\bid="openGlobalSearch"/);
  assert.match(searchLinks[0], /\baria-label="全文检索"/);
  const githubLinks =
    header.match(/<a\b[^>]*\bhref="https:\/\/github\.com\/Luckyblock233\/Terra-Records"[^>]*>/g) ??
    [];
  assert.equal(githubLinks.length, 1, `${name}: expected one GitHub repository link in the header`);
  assert.match(githubLinks[0], /\baria-label="[^"]*GitHub[^"]*"/);
  assert.doesNotMatch(header, /<(?:form|input)\b/, `${name}: unexpected header search form`);
  assert.match(html, /src="\/Terra-Records\/preferences\.js\?v=archive-14"/);
  assert.ok(html.includes(`href="${fontStylesheet.pathname}"`), `${name}: missing font stylesheet`);
  assert.match(html, /href="\/Terra-Records\/acknowledgements\/"/);
}
for (const name of ['home', 'reader', 'operators', 'acknowledgements']) {
  for (const id of [
    'openReferences',
    'referenceCollections',
    'referenceItems',
    'referencesExport',
    'referenceDeleteDialog',
    'referenceDeleteCancel',
    'referenceDeleteConfirm',
    'referenceCaptureDialog',
    'referenceCaptureSelect',
    'referenceCaptureSubmit',
  ])
    assert.ok(pages[name].includes(`id="${id}"`), `${name}: missing #${id}`);
}
assert.doesNotMatch(
  pages.record,
  /data-open-references|id="(?:referenceCollections|referenceItems)"/,
);
assert.match(pages.reader, /id="openReaderReferences"/);
assert.match(pages.home, /id="referenceNameDialog"/);
assert.match(pages.reader, /id="openOperatorReferences"/);
for (const [scene, pattern] of [
  ['home-reading', /id="homeRead"[^>]*href="\/Terra-Records\/reader\/"/],
  ['home-explore', /<form\b[^>]*action="\/Terra-Records\/reader\/"[\s\S]*id="homeQuery"/],
  ['home-versions', /id="homeThanks"[^>]*href="\/Terra-Records\/acknowledgements\/"/],
]) {
  const section = pages.home.match(
    new RegExp(`<section\\b[^>]*id="${scene}"[^>]*>([\\s\\S]*?)</section>`),
  );
  assert.match(section?.[1] ?? '', pattern, `home: unexpected entry points in #${scene}`);
}
assert.doesNotMatch(pages.home, /id="(?:readerView|searchView)"/);
assert.doesNotMatch(pages.reader, /id="homeView"/);
for (const html of [pages.reader, pages.record]) {
  assert.match(html, /id="readerRailToggle"[^>]*aria-controls="readerRailTools"/);
  assert.doesNotMatch(html, /id="readerRailClose"|<h2\b[^>]*>\s*阅读工具\s*<\/h2>/);
  assert.deepEqual(
    [...html.matchAll(/<h2\b[^>]*\bclass="railSectionLabel"[^>]*>\s*([^<]+?)\s*<\/h2>/g)].map(
      ([, heading]) => heading,
    ),
    ['当前阅读', '显示', '筛选与原文', '阅读偏好'],
  );
  assert.match(html, /<button\b[^>]*id="readerSiteToggle"[^>]*aria-controls="readerSiteNav"/);
  const readerSiteNav =
    html.match(/<nav\b[^>]*id="readerSiteNav"[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? '';
  assert.doesNotMatch(readerSiteNav, /data-open-history|阅读历史/);
  const links = [...readerSiteNav.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)];
  assert.deepEqual(
    links.map(([, href]) => href),
    ['', 'reader/#search', 'operators/', 'acknowledgements/'].map(
      (path) => '/Terra-Records/' + path,
    ),
  );
  assert.equal(links[0][2].replace(/<[^>]*>/g, '').trim(), '首页');
  for (const [, , content] of links) {
    assert.match(content, /<svg\b[^>]*aria-hidden="true"/);
  }
  const filters = html.match(
    /<div\b[^>]*id="readerRailTools"[^>]*>[\s\S]*?<section\b[^>]*id="readerFilters"([^>]*)>([\s\S]*?)<\/section>/,
  );
  assert.ok(filters, 'reader: missing inline filters in the sidebar');
  assert.doesNotMatch(filters[1], /\bhidden\b|role="dialog"/);
  assert.doesNotMatch(filters[2], /id="subtitle"/);
  assert.match(filters[2], /<h2\b[^>]*id="readerFiltersTitle"[^>]*>\s*筛选与原文\s*<\/h2>/);
  assert.match(
    filters[2],
    /<button\b[^>]*id="readerFindToggle"[^>]*aria-label="篇内查找"[^>]*aria-controls="readerFindPanel"/,
  );
  assert.match(html, /id="readerFindPanel"[^>]*role="search"/);
  assert.match(filters[2], /<select\b[^>]*id="mode"/);
  assert.match(filters[2], /<select\b[^>]*id="speaker"/);
  const clearFilters = filters[2].match(
    /<button\b[^>]*id="clearFilters"[^>]*>([\s\S]*?)<\/button>/,
  );
  assert.match(clearFilters?.[0] ?? '', /aria-label="清除筛选与查找"/);
  assert.equal(clearFilters[1].replace(/<[^>]*>/g, '').trim(), '');
  const settings =
    html.match(
      /<section\b[^>]*aria-labelledby="readerTypeTitle"[^>]*>([\s\S]*?)<\/section>/,
    )?.[1] ?? '';
  assert.match(settings, /<label\b[^>]*for="playerName"[^>]*>\s*玩家姓名\s*<\/label>/);
  const firstControl = settings.match(/<(?:input|select|button)\b[^>]*>/)?.[0] ?? '';
  assert.match(firstControl, /^<input\b[^>]*id="playerName"/);
  assert.match(firstControl, /\bmaxlength="16"/);
  assert.doesNotMatch(firstControl, /\b(?:placeholder|title|aria-describedby)=/);
  assert.doesNotMatch(settings, /id="playerNameHint"/);
}
assert.doesNotMatch(pages.reader, /id="(?:readingSettings|readingSettingsToggle)"/);
assert.match(pages.reader, /<dialog\b[^>]*\bid="operatorDialog"/);
assert.match(pages.operators, /<main\b[^>]*\bid="operatorPage"/);
for (const name of ['reader', 'operators']) {
  assert.match(pages[name], /id="operatorTitleName"/);
  assert.match(pages[name], /id="operatorTitleAppellation"[^>]*hidden/);
}
for (const name of ['home', 'operators', 'acknowledgements']) {
  assert.doesNotMatch(pages[name], /id="(?:operatorDialog|operatorClose)"/);
}
assert.match(pages.reader, /<dialog\b[^>]*\bid="chapterPanel"/);
for (const name of ['home', 'reader', 'operators', 'acknowledgements']) {
  assert.match(pages[name], /<button\b[^>]*data-open-history[^>]*aria-controls="readingHistory"/);
  assert.match(pages[name], /<dialog\b[^>]*id="readingHistory"/);
  assert.doesNotMatch(pages[name], /id="history(?:Import|Export|File)"|data-action="mark"/);
  for (const id of [
    'historySearch',
    'historyStatus',
    'historyEntries',
    'historyEntry',
    'historyClear',
  ])
    assert.ok(pages[name].includes(`id="${id}"`), `${name}: missing #${id}`);
}
assert.doesNotMatch(pages.record, /data-open-history|id="readingHistory"/);
assert.match(pages.reader, /id="adoptReadingPosition"/);
assert.match(pages.reader, /id="backToRecap"/);
for (const name of ['reader', 'operators']) assert.match(pages[name], /id="operatorRecap"/);
assert.doesNotMatch(
  pages.reader,
  /id="(?:chapterGallery[^"]*|chapterDescriptor|notesBehavior|storySceneCaption|storyMusicToggle)"/,
);
assert.equal([...pages.reader.matchAll(/id="catalogToggle"/g)].length, 1);
const readerRail =
  pages.reader.match(/<aside\b[^>]*\bid="readerRail"[^>]*>([\s\S]*?)<\/aside>/)?.[1] ?? '';
assert.match(
  readerRail,
  /<button\b[^>]*\bid="catalogToggle"[^>]*\baria-controls="chapterPanel"[^>]*>[\s\S]*?<section\b[^>]*\bid="railContext"/,
  'reader: the chapter catalog entry should precede the current chapter section',
);
const railContext =
  readerRail.match(
    /<section\b[^>]*\bid="railContext"[^>]*\baria-labelledby="railCurrentTitle"[^>]*>([\s\S]*?)<\/section>/,
  )?.[1] ?? '';
assert.match(readerRail, /<h2\b[^>]*\bid="readerDisplayTitle"[^>]*>\s*显示\s*<\/h2>/);
const displayControls =
  readerRail.match(
    /<div\b[^>]*\baria-labelledby="readerDisplayTitle"[^>]*>([\s\S]*?)<\/div>/,
  )?.[1] ?? '';
for (const id of ['storySceneToggle', 'readerThemeToggle', 'readerRailFocus']) {
  assert.match(displayControls, new RegExp(`id="${id}"`));
}
const readingControls =
  readerRail.match(/<div\b[^>]*\baria-labelledby="readerTypeTitle"[^>]*>([\s\S]*?)<\/div>/)?.[1] ??
  '';
assert.doesNotMatch(readerRail, /<h2\b[^>]*>\s*(?:显示与阅读|阅读显示|阅读设置)\s*<\/h2>/);
for (const id of ['readingFont', 'lineSpacing', 'compactToggle']) {
  assert.match(readingControls, new RegExp(`id="${id}"`));
}
const fontSelector =
  readingControls.match(/<select\b[^>]*\bid="readingFont"[^>]*>([\s\S]*?)<\/select>/)?.[1] ?? '';
assert.deepEqual(
  [...fontSelector.matchAll(/<option\b[^>]*value="([^"]+)"[^>]*>\s*([^<]+?)\s*<\/option>/g)].map(
    ([, value, label]) => [value, label],
  ),
  [
    ['noto', 'Noto 宋体'],
    ['smiley', '得意黑'],
    ['huiwen', '汇文明朝'],
    ['xiangcui', '香萃打字机体'],
    ['sans', '清晰黑体'],
  ],
);
assert.match(readingControls, /<select\b[^>]*\bid="size"/);
assert.match(
  railContext,
  /\bid="railChapterPosition"[\s\S]*?\bid="railCurrentTitle"[^>]*\baria-current="page"/,
  'reader: missing group position or current chapter marker',
);
assert.match(
  railContext,
  /<button\b[^>]*\bid="railGroupCatalog"[^>]*\baria-controls="chapterPanel"/,
  'reader: missing the current group catalog entry',
);
const catalogFilters =
  pages.reader.match(/<div\b[^>]*id="catalogFilters"[^>]*>[\s\S]*?<\/div>/)?.[0] ?? '';
assert.doesNotMatch(catalogFilters, /<div\b[^>]*\bhidden\b/);
for (const id of ['sort', 'catalogDirection', 'type'])
  assert.match(
    catalogFilters,
    new RegExp(`<(?:button|select)\\b[^>]*id="${id}"[^>]*aria-controls="tree"`),
  );
assert.match(pages.reader, /<button\b[^>]*id="catalogCurrent"[^>]*aria-controls="catalogStage"/);
assert.match(pages.reader, /<button\b[^>]*id="openReaderHistory"[^>]*data-open-history/);
for (const name of ['reader', 'home', 'operators', 'acknowledgements']) {
  assert.match(pages[name], /<button\b[^>]*class="[^"]*\bcatalogStatus\b[^"]*"[^>]*aria-pressed=/);
  assert.doesNotMatch(pages[name], /<select\b[^>]*class="[^"]*\bcatalogStatus\b/);
}
assert.doesNotMatch(pages.reader, /id="(?:figureToggle|figureCard|focusFigureSlot)"/);
assert.doesNotMatch(pages.reader, /id="(?:focusToggle|exitFocus)"/);
assert.doesNotMatch(pages.reader, /<input\b(?=[^>]*\bid="find")(?=[^>]*\bplaceholder=)[^>]*>/);
assert.doesNotMatch(app, /['"]lineNo['"]/);
for (const html of [pages.reader, pages.operators]) {
  assert.match(html, /<button\b[^>]*id="operatorPreviewOpen"[^>]*aria-controls="figureViewer"/);
  assert.match(html, /<dialog\b[^>]*id="figureViewer"/);
  const recordReader = html.match(/<dialog\b[^>]*id="recordReader"[^>]*>([\s\S]*?)<\/dialog>/)?.[1];
  assert.match(recordReader ?? '', /id="recordReaderHost"/);
  assert.match(recordReader ?? '', /id="recordReaderLoadingBack"/);
  assert.doesNotMatch(recordReader ?? '', /id="(?:readerView|chapterPanel|readerRail)"/);
}
for (const id of [
  'readerView',
  'readerRail',
  'readerTools',
  'readerFocusToggle',
  'readerRailFocus',
  'readerFindToggle',
  'readerFilters',
  'readerRailToggle',
  'storySceneToggle',
  'storyScene',
  'storyScenePortraitMode',
  'mobileReaderBar',
  'content',
  'readingProgressBar',
]) {
  assert.match(pages.record, new RegExp(`id="${id}"`), `record: missing shared control #${id}`);
}
assert.match(pages.record, /id="readerCatalogHome"[^>]*>\s*<button\b[^>]*id="recordReaderBack"/);
assert.doesNotMatch(pages.record, /<button\b[^>]*id="railGroupCatalog"/);
for (const id of ['readerPaging', 'prev', 'next']) {
  assert.match(pages.record, new RegExp(`id="${id}"[^>]*\\bhidden\\b`));
}
assert.doesNotMatch(
  pages.record,
  /id="(?:catalogToggle|chapterPanel|recordReader|archiveStartup)"/,
);
assert.match(pages.reader, /<\/main>\s*<div\b[^>]*id="readingProgress"/);
assert.doesNotMatch(pages.acknowledgements, /id="(?:readerView|homeView)"/);
assert.match(pages.home, /id="homePublishedAt"[^>]*datetime=/);
for (const html of [pages.home, pages.reader]) {
  assert.match(html, /id="archiveStartup"/);
  const startupCrystal =
    html.match(/id="startupCrystal"[^>]*>\s*(<svg\b[\s\S]*?<\/svg>)/)?.[1] ?? '';
  assert.match(startupCrystal, /class="originiumLoadingForm"/);
  assert.match(html, /id="startupProgress"/);
  assert.match(html, /src="\/Terra-Records\/startup\.js\?v=2"/);
}
const homeIntro = pages.home.split('id="home-intro"')[1]?.split('id="home-reading"')[0] ?? '';
assert.equal(
  homeIntro.match(/<h1\b[^>]*\bid="homeTitle"[^>]*>([^<]+)<\/h1>/)?.[1].trim(),
  siteName,
);
assert.match(homeIntro, /<canvas\b[^>]*\bdata-wordmark="Terra Records"/);
assert.match(homeIntro, /class="heroOriginium"[^>]*>\s*<svg\b/);
assert.doesNotMatch(homeIntro, /class="originiumLoadingForm"/);
assert.match(homeIntro, /\bdata-startup-target\b/);
assert.doesNotMatch(homeIntro, /<(?:img|picture|video)\b/);
const homeQuery = homeIntro.match(/<input\b[^>]*\bid="homeQuery"[^>]*>/)?.[0] ?? '';
assert.match(homeQuery, /\bname="q"/);
assert.match(homeQuery, /\bautocomplete="off"/);
assert.match(homeIntro, /<button\b[^>]*\bid="homeSearch"[^>]*\btype="submit"/);
const fontCss = await read('dist/assets/fonts/fonts.css');
const fontUrls = [...fontCss.matchAll(/url\(['"]?([^'")]+)['"]?\)/g)].map(
  ([, src]) => new URL(src, fontStylesheet).href,
);
const fontSources = JSON.parse(await read('dist/assets/fonts/source.json'));
assert.equal(fontUrls.length, Object.keys(fontSources).length);
for (const [font, { name, license }] of Object.entries(fontSources)) {
  assert.ok(fontUrls.includes(new URL(font, fontStylesheet).href), `Invalid font URL: ${font}`);
  assert.ok(pages.acknowledgements.includes(name), `Missing font credit: ${name}`);
  await access(`dist/assets/fonts/${font}`);
  await access(`dist/assets/fonts/${license}`);
}
for (const asset of ['startup.js', 'data/reading-covers.json']) await access(`dist/${asset}`);
assert.match(await read('src/lib/static-data.js'), /fetch\(sitePath\(path\)\)/);
for (const file of [
  'src/features/reader/app.js',
  'src/features/history/history-dialog.js',
  'src/features/history/site-history.js',
  'src/features/catalog/chapter-entries.js',
  'src/features/history/history-store.js',
  'src/features/history/records.js',
  'src/features/history/reading-context.js',
  'src/features/history/pending.js',
  'src/features/history/database.js',
  'src/features/catalog/activity-calendar.js',
  'src/features/reader/navigation.js',
  'src/features/catalog/catalog-groups.js',
  'src/features/catalog/chapter-catalog.js',
  'src/features/search/corpus-search.js',
  'src/features/operators/operator-library.js',
  'src/features/operators/operator-card.js',
  'src/features/operators/record-reader.js',
  'src/features/operators/operator-filters.js',
  'src/features/operators/speaker-search.js',
  'src/features/reader/story-prose.js',
  'src/features/figures/figure-viewer.js',
  'src/features/reader/reading-session.js',
  'src/features/scenes/scene-preview.js',
  'src/features/scenes/scene-window.js',
  'src/scripts/operators.js',
  'public/preferences.js',
]) {
  const source = await read(file);
  assert.doesNotMatch(source, /['"`]\/api\//, `${file} reintroduced a server API`);
  // Check direct DOM dependencies: upstream UI changes must arrive with matching markup.
  const ids = [...source.matchAll(/(?:\$|getElementById)\(['"]([^'"]+)['"]\)/g)].map((m) => m[1]);
  for (const id of ids) {
    const target =
      { recordReaderBack: 'record', operatorBackToFilters: 'operators' }[id] ?? 'reader';
    assert.ok(pages[target].includes(`id="${id}"`), `${file}: missing #${id} in ${target} page`);
    if (
      [
        'src/features/operators/operator-library.js',
        'src/features/operators/operator-card.js',
        'src/features/operators/record-reader.js',
        'src/features/figures/figure-viewer.js',
      ].includes(file) &&
      !['operatorDialog', 'operatorClose'].includes(id)
    )
      assert.ok(pages.operators.includes(`id="${id}"`), `${file}: missing #${id} in operator page`);
  }
}
for (const id of [
  'homeView',
  'homeRead',
  'homeReadLabel',
  'homeResumeLabel',
  'sources',
  'sourceDialog',
  'closeDialog',
])
  assert.ok(pages.home.includes(`id="${id}"`), `home: missing #${id}`);
for (const file of [
  'src/lib/static-data.js',
  'src/features/search/static-search.js',
  'src/features/figures/static-figures.js',
  'public/preferences.js',
])
  await access(file);
const built = await read('dist/index.html');
assert.match(built, /\/Terra-Records\/_astro\//);
const catalog = JSON.parse(await read('dist/data/catalog.json'));
const homeOperatorCount = pages.home.match(
  /<dd\b[^>]*\bid="homeOperatorCount"[^>]*>([^<]*)<\/dd>/,
)?.[1];
assert.equal(
  homeOperatorCount,
  (catalog.operators ?? []).length.toLocaleString('zh-CN'),
  'home: the displayed operator count should match the catalog',
);
const readingCovers = JSON.parse(await read('dist/data/reading-covers.json'));
const coversByChapter = new Map(readingCovers.map(({ id, cover }) => [id, cover ?? null]));
const recordIds = new Set(
  (catalog.operators ?? []).flatMap(({ recordChapters }) => recordChapters ?? []),
);
const readerChapters = catalog.chapters.filter(({ id }) => !recordIds.has(id));
assert.deepEqual(
  readingCovers.map(({ id, eventId, sha256, lineCount }) => [id, eventId, sha256, lineCount]),
  readerChapters.map(({ id, eventId, sha256, lineCount }) => [id, eventId, sha256, lineCount]),
  'home and reader must validate positions against the same ordinary chapters',
);
const { chapterId: firstReadingId } = resolveReadingPosition(readerChapters, '', null, null);
const homeCover = pages.home.match(/<img\b[^>]*\bid="homeReadingCover"[^>]*>/)?.[0];
assert.ok(homeCover, 'home: missing resume image');
assert.equal(
  homeCover.match(/\bsrc="([^"]+)"/)?.[1] ?? null,
  coversByChapter.get(firstReadingId),
  'home: the first-visit cover should match the default chapter',
);
const recentStoriesSection =
  pages.home.match(
    /<section\b[^>]*\baria-labelledby="recentStoriesTitle"[^>]*>([\s\S]*?)<\/section>/,
  )?.[1] ?? '';
const storyCards = [
  ...recentStoriesSection.matchAll(
    /<a\b[^>]*href="\/Terra-Records\/reader\/#([^"]+)"[^>]*>([\s\S]*?)<\/a>/g,
  ),
];
const readerEventIds = new Set(readerChapters.map(({ eventId }) => eventId));
const recentStoryIds = catalog.events
  .filter(
    ({ id, type }) =>
      ['MAINLINE', 'ACTIVITY', 'MINI_ACTIVITY'].includes(type) && readerEventIds.has(id),
  )
  .sort((a, b) => (b.startTime ?? 0) - (a.startTime ?? 0))
  .slice(0, 4)
  .map(
    ({ id }) =>
      readerChapters.filter(({ eventId }) => eventId === id).sort((a, b) => a.sort - b.sort)[0].id,
  );
assert.deepEqual(
  storyCards.map(([, id]) => id),
  recentStoryIds,
  'home: story cards should link to the first chapters of the most recent events in order',
);
for (const [, id, card] of storyCards) {
  assert.doesNotMatch(card, /<p\b/, `home: recent story card has extra metadata (${id})`);
  assert.equal(
    card.match(/<img\b[^>]*\bsrc="([^"]+)"/)?.[1] ?? null,
    coversByChapter.get(id),
    `home: recent story cover should match the linked chapter (${id})`,
  );
}
const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
const recentOperators = (catalog.operators ?? [])
  .filter(({ releaseDate }) => releaseDate && releaseDate <= today)
  .sort((a, b) => b.releaseDate.localeCompare(a.releaseDate))
  .slice(0, 4);
const recentOperatorsSection =
  pages.home.match(/<section\b[^>]*\bid="home-operators"[^>]*>([\s\S]*?)<\/section>/)?.[1] ?? '';
const operatorCards = [
  ...recentOperatorsSection.matchAll(
    /<a\b[^>]*href="\/Terra-Records\/operators\/#([^"]+)"[^>]*>([\s\S]*?)<\/a>/g,
  ),
];
assert.deepEqual(
  operatorCards.map(([, id]) => id),
  recentOperators.map(({ id }) => id),
  'home: operator cards should link to the most recent releases in order',
);
const portraitSource = JSON.parse(await read('config/operator-portrait-source.json'));
const portraitBase = `https://raw.githubusercontent.com/${portraitSource.repo}/${portraitSource.commit}/`;
for (const [, id, card] of operatorCards) {
  assert.doesNotMatch(card, /<(?:p|time)\b/, `home: operator card has extra metadata (${id})`);
  const path = Object.hasOwn(portraitSource.overrides, id)
    ? portraitSource.overrides[id]
    : `${portraitSource.directory}/${id}/${id}_1.png`;
  const artwork = card.match(/<img\b[^>]*>/)?.[0];
  assert.equal(
    artwork?.match(/\bsrc="([^"]+)"/)?.[1],
    path ? new URL(path, portraitBase).href : undefined,
    `home: operator artwork should match the pinned source (${id})`,
  );
  if (artwork)
    assert.match(artwork, /\bdata-upper-body\b/, `home: missing portrait framing (${id})`);
}
const characterNames = parseCharacterNames(await read('config/character-names.txt'));
assert.deepEqual(
  catalog.characterNames,
  [...characterNames].filter(([, enabled]) => enabled).map(([name]) => name),
);
const chaptersById = new Map(catalog.chapters.map((chapter) => [chapter.id, chapter]));
const eventIds = new Set(catalog.events.map((event) => event.id));
for (const mark of catalog.chronology ?? []) {
  const chapter = chaptersById.get(mark.chapterId);
  assert.ok(chapter, `Chronology anchor references an unknown chapter: ${mark.chapterId}`);
  assert.ok(Number.isInteger(mark.index) && mark.index >= 0 && mark.index < chapter.lineCount);
  assert.ok(
    Number.isInteger(mark.year) && Number.isInteger(mark.endYear) && mark.endYear >= mark.year,
  );
  assert.ok(mark.label);
}
const lock = JSON.parse(await read('config/data-source.json'));
assert.equal(catalog.snapshot.id, lock.sha256);
await assert.rejects(access('dist/data/story-music.json'), { code: 'ENOENT' });
assert.deepEqual(Object.keys(catalog.snapshot).sort(), [
  'id',
  'publishedAt',
  'releaseTag',
  'releaseUrl',
]);
assert.ok(
  Number.isFinite(Date.parse(catalog.snapshot.publishedAt)),
  'Missing release publication date',
);
assert.ok(catalog.chapters.length > 0);
for (const chapter of catalog.chapters) await access(`dist/data/chapters/${chapter.id}.json`);
for (const operator of catalog.operators ?? []) {
  const detail = JSON.parse(await read(`dist/data/operators/${operator.id}.json`));
  assert.equal(detail.id, operator.id);
  assert.equal(detail.name, operator.name);
  assert.equal(detail.archive.length > 0, operator.hasArchive);
  assert.equal(detail.modules.length > 0, operator.hasModules);
  for (const id of operator.recordChapters ?? [])
    assert.ok(chaptersById.has(id), `Unknown operator record chapter: ${id}`);
  for (const id of operator.storyEvents ?? [])
    assert.ok(eventIds.has(id), `Unknown operator story group: ${id}`);
}
const manifest = JSON.parse(await read('dist/data/search-manifest.json'));
assert.equal(manifest.snapshot, catalog.snapshot.id);
for (const shard of manifest.shards) {
  const groups = JSON.parse(await read(`dist/data/${shard}`));
  for (const [id, rows] of groups) {
    const chapter = chaptersById.get(id);
    assert.ok(chapter && rows.length, `Invalid search group in ${shard}: ${id}`);
    for (const [index, speaker, text] of rows) {
      assert.ok(Number.isInteger(index) && index >= 0 && index < chapter.lineCount);
      assert.ok(typeof speaker === 'string' && typeof text === 'string');
    }
  }
}
console.log(
  `Online compatibility passed: ${catalog.chapters.length} chapters, ${manifest.shards.length} search shards.`,
);
