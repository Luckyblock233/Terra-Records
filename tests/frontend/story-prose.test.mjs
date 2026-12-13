import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appendStoryText,
  hasStoryContent,
  isReadingText,
  plainStoryText,
  storyChoiceDestination,
  storyChoices,
  storyLineText,
} from '../../src/features/reader/story-prose.js';

test('story records decode layout escapes without changing source text or ordinary backslashes', () => {
  const text = '<i>\\n\\n第一行。\\r\\n\\r\\n第二行。\\r查询\\t结果\\n</i>';
  const line = { kind: 'text', text, raw: { prop: 'Sticker', attributes: { text } } };
  assert.equal(storyLineText(line), '第一行。\n\n第二行。\n查询\t结果');
  assert.equal(line.raw.attributes.text, text);
  assert.equal(plainStoryText('晴 \\ 能见度 14 公里'), '晴 \\ 能见度 14 公里');
  assert.equal(plainStoryText('甲\r\n乙\t丙'), '甲\n乙\t丙');
  const empty = { kind: 'text', text: '\\n\\t\\r\\n' };
  assert.equal(hasStoryContent(empty), false);
  assert.equal(isReadingText(empty), false);
});

test('nickname slots preserve the prefix, literal characters, highlights and character links', (t) => {
  function createElement(tag) {
    return {
      tag,
      children: [],
      append(child) {
        this.children.push(child);
      },
      setAttribute() {},
    };
  }
  globalThis.document = { createElement };
  t.after(() => delete globalThis.document);
  const text = (node) =>
    typeof node === 'string' ? node : (node.textContent ?? node.children.map(text).join(''));
  const source = 'Dr.{@nickname}，小舟和{@nickname}。';
  for (const playerName of ['', '小舟', '<b>$&']) {
    const paragraph = createElement('p');
    const name = playerName || '{@nickname}';
    appendStoryText(paragraph, source, {
      playerName,
      keyword: 'dr.' + name,
      findMentions: (part) =>
        [...part.matchAll(/小舟/g)].map(({ index }) => ({ index, name: '小舟' })),
      openMention() {},
    });
    assert.equal(text(paragraph), `Dr.${name}，小舟和${name}。`);
    const slots = paragraph.children.filter((node) => node.className === 'playerName');
    assert.deepEqual(slots.map(text), [name, name]);
    assert.equal(slots[0].children[0].tag, 'mark');
    assert.deepEqual(paragraph.children.filter((node) => node.tag === 'button').map(text), [
      '小舟',
    ]);
  }
});

test('reading surfaces keep story text and choices while skipping empty stage directions', () => {
  assert.equal(hasStoryContent({ kind: 'command', text: '' }), false);
  assert.equal(hasStoryContent({ kind: 'dialogue', text: '白天见。' }), true);
  assert.equal(hasStoryContent({ kind: 'branch', text: '' }), true);
  const choice = {
    kind: 'choice',
    text: '',
    raw: { attributes: { options: '留下;离开', values: 'A;B' }, targetLine: { optionA: 'line8' } },
  };
  assert.equal(hasStoryContent(choice), true);
  assert.deepEqual(storyChoices(choice), [
    { label: '留下', target: 'line8' },
    { label: '离开', target: undefined },
  ]);
  assert.equal(storyLineText(choice), '留下;离开');
  assert.equal(plainStoryText('<i>白天见。</i>'), '白天见。');
});

test('record choices resolve by source line and honor unreliable branch metadata', () => {
  const target = { index: 1, sourceId: 8 };
  const chapter = { meta: {}, lines: [{ index: 8, sourceId: 4 }, target] };
  assert.equal(storyChoiceDestination(chapter, 'line8'), target);
  assert.equal(storyChoiceDestination(chapter, 'line7'), null);
  chapter.meta.optionTrace = false;
  assert.equal(storyChoiceDestination(chapter, 'line8'), null);
});
