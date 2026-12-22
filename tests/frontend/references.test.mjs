import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appendReference,
  createCollectionRecord,
  createReferenceItem,
  isCollectionRecord,
  moveReference,
  normalizeCollectionName,
  referenceKey,
  removeReference,
  renameReferenceCollection,
  restoreReference,
  updateReferenceAnnotation,
} from '../../src/features/references/model.js';
import {
  absoluteReferenceUrl,
  citationParts,
  citationText,
  createArchiveReference,
  createModuleReference,
  createStoryReference,
  operatorSectionForReference,
  parseOperatorReferenceQuery,
  referenceHref,
} from '../../src/features/references/sources.js';
import {
  formatCollectionMarkdown,
  referenceDownloadName,
} from '../../src/features/references/markdown.js';

const now = '2026-12-22T10:00:00.000Z';
const snapshotId = 'a'.repeat(64);
const chapter = {
  meta: {
    id: 'chapter-one',
    eventId: 'event-one',
    title: '荣誉之人',
    code: 'IS-2',
    tag: '行动前',
    sha256: 'b'.repeat(64),
  },
};
const catalog = {
  snapshot: { id: snapshotId },
  events: [{ id: 'event-one', name: '莱茵生命' }],
};
const line = {
  kind: 'dialogue',
  index: 7,
  sourceId: 19,
  pointer: '/storyList/7',
  speaker: '阿米娅',
  text: '<i>第一句\\n第二句</i>',
};
const story = createStoryReference({ catalog, chapter, line });
const detail = {
  id: 'char_103_angel',
  name: '能天使',
  forms: [{ id: 'char_103_angel', name: '能天使' }],
};
const archiveSection = { title: '基础档案' };
const archiveEntry = {
  text: '【代号】能天使\n【出身地】拉特兰',
  forms: ['char_103_angel'],
  pointer:
    'zh_CN/gamedata/excel/handbook_info_table.json#/handbookDict/char_103_angel/storyTextAudio/0/stories/0/storyText',
};
const archive = createArchiveReference({
  snapshotId,
  detail,
  record: archiveSection,
  entry: archiveEntry,
});
const moduleRecord = {
  id: 'uniequip_002_angel',
  name: '能天使的杰作',
  text: '第一段\n第二段',
  formId: 'char_103_angel',
  pointer: 'zh_CN/gamedata/excel/uniequip_table.json#/equipDict/uniequip_002_angel/uniEquipDesc',
};
const moduleReference = createModuleReference({ snapshotId, detail, module: moduleRecord });

test('collection names are normalized and constrained', () => {
  assert.equal(normalizeCollectionName('  莱茵\t生命\n考据  '), '莱茵 生命 考据');
  assert.throws(() => normalizeCollectionName(' \n '), /请输入清单名称/);
  assert.throws(() => normalizeCollectionName('字'.repeat(61)), /不能超过 60/);
});

test('mixed references join one ordered collection, deduplicate by source, and updates do not mutate old snapshots', () => {
  const empty = createCollectionRecord('  研究  清单 ', { id: 'collection', now });
  assert.equal(empty.name, '研究 清单');
  assert.equal(isCollectionRecord(empty), true);
  const first = appendReference(empty, story, { id: 'story-item', now });
  assert.equal(first.added, true);
  assert.equal(empty.items.length, 0);
  assert.equal(first.collection.items[0].quote, '第一句\n第二句');
  assert.equal(first.collection.items[0].speaker, '阿米娅');
  assert.deepEqual(first.collection.items[0].source, story.source);
  assert.equal(first.collection.items[0].source.raw, undefined);

  const duplicate = appendReference(
    first.collection,
    { ...story, quote: '另一个文本' },
    {
      id: 'duplicate',
      now,
    },
  );
  assert.equal(duplicate.added, false);
  assert.equal(duplicate.itemId, 'story-item');
  assert.equal(duplicate.collection, first.collection);
  assert.equal(referenceKey(story), 'story:chapter-one:7');
  assert.equal(referenceKey(archive), `archive:char_103_angel:${archiveEntry.pointer}`);
  assert.equal(referenceKey(moduleReference), 'module:char_103_angel:uniequip_002_angel');

  const withArchive = appendReference(first.collection, archive, { id: 'archive-item', now });
  const withModule = appendReference(withArchive.collection, moduleReference, {
    id: 'module-item',
    now,
  });
  const collection = withModule.collection;
  assert.deepEqual(
    collection.items.map(({ kind }) => kind),
    ['story', 'archive', 'module'],
  );
  assert.equal(isCollectionRecord(collection), true);

  const moved = moveReference(collection, 'module-item', -1, now);
  assert.equal(moved.moved, true);
  assert.deepEqual(
    moved.collection.items.map(({ id }) => id),
    ['story-item', 'module-item', 'archive-item'],
  );
  assert.equal(collection.items[1].id, 'archive-item');
  assert.equal(moveReference(collection, 'story-item', -1, now).moved, false);

  const annotated = updateReferenceAnnotation(moved.collection, 'story-item', '甲\r\n乙', now);
  assert.equal(annotated.changed, true);
  assert.equal(annotated.collection.items[0].annotation, '甲\n乙');
  assert.equal(
    updateReferenceAnnotation(annotated.collection, 'story-item', '甲\n乙', now).changed,
    false,
  );
  assert.throws(
    () => updateReferenceAnnotation(annotated.collection, 'missing', 'x', now),
    /未找到/,
  );

  const renamed = renameReferenceCollection(annotated.collection, '  考据：伦理  ', now);
  assert.equal(renamed.collection.name, '考据：伦理');
  assert.equal(renameReferenceCollection(renamed.collection, '考据：伦理', now).changed, false);
});

test('removing and restoring a single reference keeps its original position', () => {
  let collection = createCollectionRecord('清单', { id: 'c', now });
  for (const [reference, id] of [
    [story, 'one'],
    [archive, 'two'],
    [moduleReference, 'three'],
  ])
    collection = appendReference(collection, reference, { id, now }).collection;

  const removed = removeReference(collection, 'two', now);
  assert.equal(removed.index, 1);
  assert.equal(removed.removed.id, 'two');
  assert.deepEqual(
    removed.collection.items.map(({ id }) => id),
    ['one', 'three'],
  );
  const restored = restoreReference(removed.collection, removed.removed, removed.index, now);
  assert.equal(restored.restored, true);
  assert.deepEqual(
    restored.collection.items.map(({ id }) => id),
    ['one', 'two', 'three'],
  );
  assert.equal(restoreReference(restored.collection, removed.removed, 0, now).restored, false);
});

test('undo restores the original note and position without overwriting a new note or source', () => {
  const original = { ...createReferenceItem(story), annotation: '原批注' };
  const other = createReferenceItem(archive);
  const recaptured = createReferenceItem(story);
  const collection = { ...createCollectionRecord('清单'), items: [other, recaptured] };
  const restored = restoreReference(collection, original, 0);
  assert.equal(restored.restored, true);
  assert.deepEqual(restored.collection.items, [original, other]);
  for (const next of [
    { ...recaptured, annotation: '后来写的批注' },
    { ...recaptured, quote: '变动的原文' },
    { ...recaptured, source: { ...recaptured.source, snapshotId: 'new' } },
  ]) {
    const changed = { ...collection, items: [other, next] };
    const result = restoreReference(changed, original, 0);
    assert.equal(result.restored, false);
    assert.equal(result.collection, changed);
  }
});

test('captured references keep source metadata while using normalized display text', () => {
  assert.equal(story.quote, '第一句\n第二句');
  assert.deepEqual(story.source, {
    snapshotId,
    chapterId: 'chapter-one',
    chapterSourceHash: 'b'.repeat(64),
    index: 7,
    sourceId: 19,
    pointer: '/storyList/7',
    eventId: 'event-one',
    eventName: '莱茵生命',
    chapterTitle: '荣誉之人',
    code: 'IS-2',
    tag: '行动前',
  });
  assert.throws(
    () => createStoryReference({ catalog, chapter, line: { ...line, kind: 'command', text: '' } }),
    /不是可引用/,
  );
  assert.equal(archive.kind, 'archive');
  assert.equal(archive.source.pointer, archiveEntry.pointer);
  assert.deepEqual(archive.source.formIds, ['char_103_angel']);
  assert.equal(moduleReference.kind, 'module');
  assert.equal(moduleReference.source.moduleId, 'uniequip_002_angel');
  assert.equal(moduleReference.source.moduleName, '能天使的杰作');
  assert.equal(citationText(story), '莱茵生命 · IS-2 荣誉之人 · 行动前');
  assert.equal(citationText(archive), '干员档案 · 能天使 · 基础档案');
  assert.equal(citationText(moduleReference), '干员模组 · 能天使 · 能天使的杰作');
});

test('reference cards show the event or operator with a separate source description', () => {
  assert.deepEqual(citationParts(story), { title: '莱茵生命', detail: 'IS-2 荣誉之人 · 行动前' });
  assert.deepEqual(citationParts(archive), { title: '能天使', detail: '基础档案' });
  assert.deepEqual(citationParts(moduleReference), { title: '能天使', detail: '能天使的杰作' });
  assert.deepEqual(citationParts({ kind: 'story', source: { eventId: 'event', tag: '幕间' } }), {
    title: 'event',
    detail: '幕间',
  });
});

test('same-titled archives retain their applicable forms in citations and Markdown', () => {
  const operator = {
    id: 'caster',
    name: '阿米娅',
    forms: [
      { id: 'caster', name: '术师' },
      { id: 'guard', name: '近卫' },
      { id: 'medic', name: '医疗' },
    ],
  };
  const items = [['caster', 'guard'], ['medic']].map((forms, index) =>
    createReferenceItem(
      createArchiveReference({
        snapshotId,
        detail: operator,
        record: archiveSection,
        entry: { text: '档案正文', pointer: `/archive/${index}`, forms },
      }),
    ),
  );
  const citations = [
    '干员档案 · 阿米娅 · 基础档案 · 术师、近卫',
    '干员档案 · 阿米娅 · 基础档案 · 医疗',
  ];
  assert.deepEqual(items.map(citationText), citations);
  assert.equal(citationParts(items[1]).detail, '基础档案 · 医疗');
  const markdown = formatCollectionMarkdown({ name: '形态对照', items });
  for (const citation of citations) assert.ok(markdown.includes(`**出处**：${citation}`));

  const legacy = (item) => ({ ...item, source: { ...item.source, formNames: undefined } });
  assert.equal(citationText(legacy(archive)), citationText(archive));
  assert.equal(citationText(legacy(items[1])), '干员档案 · 阿米娅 · 基础档案 · medic');
  assert.equal(referenceHref(legacy(items[1])), referenceHref(items[1]));
});

test('source links keep the deployment base and round-trip operator targets', () => {
  const base = '/Terra-Records/';
  assert.equal(referenceHref(story, base), '/Terra-Records/reader/#chapter-one/7');
  const archiveHref = referenceHref(archive, base);
  const moduleHref = referenceHref(moduleReference, base);
  assert.match(archiveHref, /^\/Terra-Records\/operators\/\?ref=archive%3Azh_CN%2F/);
  assert.match(archiveHref, /#char_103_angel\/archive$/);
  assert.match(
    moduleHref,
    /^\/Terra-Records\/operators\/\?ref=module%3Auniequip_002_angel#char_103_angel\/modules$/,
  );
  for (const [reference, href, target] of [
    [archive, archiveHref, { kind: 'archive', key: archiveEntry.pointer }],
    [moduleReference, moduleHref, { kind: 'module', key: 'uniequip_002_angel' }],
  ]) {
    const url = new URL(href, 'https://example.test');
    assert.deepEqual(parseOperatorReferenceQuery(url.search), target);
    assert.equal(
      absoluteReferenceUrl(
        { ...reference, source: reference.source },
        { siteOrigin: 'https://example.test', base },
      ),
      url.href,
    );
  }
  assert.deepEqual(operatorSectionForReference(archive), 'archive');
  assert.deepEqual(operatorSectionForReference(moduleReference), 'modules');
  assert.equal(parseOperatorReferenceQuery('?ref=unknown'), null);
  assert.equal(parseOperatorReferenceQuery(''), null);
});

test('Markdown export follows the stored order, separates annotations, and escapes user text', () => {
  let collection = createCollectionRecord('伦理考据', { id: 'collection', now });
  collection = appendReference(collection, story, { id: 'story-item', now }).collection;
  collection = appendReference(collection, archive, { id: 'archive-item', now }).collection;
  collection = appendReference(collection, moduleReference, { id: 'module-item', now }).collection;
  collection = moveReference(collection, 'archive-item', 1, now).collection;
  collection = updateReferenceAnnotation(
    collection,
    'story-item',
    '这是批注。\n\n- 继续查证 # 标签\n1. 编号\n<script>alert(1)</script>\n[链接](javascript:alert(1))',
    now,
  ).collection;
  collection = updateReferenceAnnotation(collection, 'module-item', '第二条批注。', now).collection;
  const markdown = formatCollectionMarkdown(collection, {
    siteOrigin: 'https://example.test',
    base: '/Terra-Records/',
    now: new Date('2026-12-22T10:00:00.000Z'),
  });
  assert.match(markdown, /^# 引用清单：伦理考据/);
  assert.ok(markdown.includes('- 导出时间：2026-12-22T10:00:00.000Z'));
  assert.ok(markdown.includes('- 引用数量：3'));
  assert.ok(markdown.includes(`- 数据快照：\`${snapshotId}\``));
  const first = markdown.indexOf('> 第一句\\\n> 第二句');
  const module = markdown.indexOf('> 第一段\\\n> 第二段');
  const archiveIndex = markdown.indexOf('> 【代号】能天使');
  assert.ok(
    first > 0 && first < module && module < archiveIndex,
    'export must follow reordered items',
  );
  assert.ok(
    markdown.includes(
      '### 我的批注\n\n这是批注。\n\n\\- 继续查证 # 标签\\\n1\\. 编号\\\n\\<script\\>alert(1)\\</script\\>\\\n\\[链接\\](javascript:alert(1))',
    ),
  );
  assert.ok(markdown.includes('### 我的批注\n\n第二条批注。'));
  assert.ok(markdown.includes('https://example.test/Terra-Records/reader/#chapter-one/7'));
  assert.ok(
    markdown.includes('[查看原文](<https://example.test/Terra-Records/operators/?ref=archive%3A'),
  );
  const sections = markdown.split(/^## \d+\. 原文$/m).slice(1);
  assert.equal(sections.length, 3);
  for (const section of sections) {
    const annotation = section.indexOf('### 我的批注');
    assert.ok(section.indexOf('**出处**') > 0);
    if (annotation >= 0) assert.ok(section.indexOf('**出处**') < annotation);
  }
  assert.equal(
    (sections[2].match(/### 我的批注/g) ?? []).length,
    0,
    'empty annotations are omitted',
  );
});

test('download names are safe across platforms and stable for the day', () => {
  const date = new Date('2026-12-22T10:00:00.000Z');
  const name = referenceDownloadName('  研究: A/B?*  ', date);
  assert.match(name, /^研究_ A_B__-20261222\.md$/);
  assert.doesNotMatch(name, /[<>:"/\\|?*]/);
  assert.equal(referenceDownloadName('...', date), '引用清单-20261222.md');
  for (const bad of ['', '...', '  '])
    assert.equal(referenceDownloadName(bad, date), '引用清单-20261222.md');
});
