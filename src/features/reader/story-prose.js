import { createIcon } from '../../lib/ui-controls.js';

const kindNames = {
  dialogue: '对白',
  text: '文本指令',
  choice: '选项',
  branch: '分支标记',
  command: '脚本指令',
};

// Hash the full source speaker label so it keeps the same color across chapters.
function speakerColor(name) {
  let hash = 2166136261;
  for (const c of name) {
    hash ^= c.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  const h = hash >>> 0;
  const hue = ((h / 4294967296) * 360).toFixed(6),
    s = 50 + ((h >>> 20) % 20);
  return `light-dark(hsl(${hue} ${s}% ${24 + ((h >>> 16) % 4)}%), hsl(${hue} ${s}% ${74 + ((h >>> 16) % 7)}%))`;
}

export function plainStoryText(text) {
  // Each script record already has its own paragraph. Keep layout breaks inside it.
  return String(text ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/\\r\\n|\\[rn]|\r\n?/g, '\n')
    .replace(/\\t/g, '\t')
    .replace(/^[\n\t]+|[\n\t]+$/g, '');
}

export const nicknameTag = '{@nickname}';

export function hasStoryContent(line) {
  if (line.kind === 'choice' || line.kind === 'branch') return true;
  return Boolean(line.text && plainStoryText(line.text).trim());
}

export function isReadingText(line) {
  return ['dialogue', 'narration', 'text'].includes(line.kind) && hasStoryContent(line);
}

export function storyLineText(line) {
  if (line.text) return plainStoryText(line.text);
  const attrs = line.raw.attributes || {};
  return line.kind === 'choice' ? plainStoryText(attrs.options) : JSON.stringify(attrs);
}

function bindCharacterButton(button, name, open) {
  button.type = 'button';
  button.setAttribute('aria-label', `查看「${name}」的角色资料`);
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-controls', 'operatorDialog');
  button.onclick = (event) => {
    event.stopPropagation();
    open(button);
  };
}

export function appendStoryText(
  parent,
  source,
  { keyword, playerName, findMentions, openMention } = {},
) {
  const parts = source.split(nicknameTag);
  const nickname = playerName || nicknameTag;
  const text = parts.join(nickname);
  const low = keyword && text.toLocaleLowerCase();
  const needle = keyword?.toLocaleLowerCase();
  let offset = 0;
  let highlight = needle ? low.indexOf(needle) : -1;

  function appendText(container, end) {
    while (highlight !== -1 && highlight < end) {
      if (offset < highlight) container.append(text.slice(offset, highlight));
      const highlightEnd = highlight + keyword.length;
      const mark = document.createElement('mark');
      mark.textContent = text.slice(Math.max(offset, highlight), Math.min(end, highlightEnd));
      container.append(mark);
      offset = Math.min(end, highlightEnd);
      if (offset < highlightEnd) return;
      highlight = low.indexOf(needle, offset);
    }
    if (offset < end) container.append(text.slice(offset, end));
    offset = end;
  }

  // Match characters only in the original prose, even if the player chose an operator's name.
  for (const [i, part] of parts.entries()) {
    if (i > 0) {
      const span = document.createElement('span');
      span.className = 'playerName';
      appendText(span, offset + nickname.length);
      parent.append(span);
    }
    const start = offset;
    for (const { index, name, target } of findMentions?.(part) ?? []) {
      appendText(parent, start + index);
      const button = document.createElement('button');
      button.className = 'characterMention';
      bindCharacterButton(button, name, (trigger) => openMention(target, trigger));
      appendText(button, start + index + name.length);
      parent.append(button);
    }
    appendText(parent, start + part.length);
  }
}

export function createStoryLine(
  line,
  {
    text = storyLineText(line),
    keyword,
    playerName,
    openSpeaker,
    findMentions,
    openMention,
    openReference,
  } = {},
) {
  const row = document.createElement('article');
  row.className = `line ${line.kind}`;
  if (line.speaker || line.kind !== 'narration') {
    const head = document.createElement('div');
    const speakerButton = Boolean(line.speaker && openSpeaker);
    const label = document.createElement(speakerButton ? 'button' : 'span');
    head.className = 'lineHead';
    if (line.speaker) {
      label.className = 'speakerName';
      row.style.setProperty('--speaker-color', speakerColor(line.speaker));
    }
    if (speakerButton) bindCharacterButton(label, line.speaker, openSpeaker);
    appendStoryText(label, plainStoryText(line.speaker || kindNames[line.kind]), {
      keyword: line.speaker ? keyword : '',
      playerName,
    });
    head.append(label);
    row.append(head);
  }
  if (text !== null) {
    const reading = isReadingText(line);
    if (reading) row.dataset.readingIndex = line.index;
    const paragraph = document.createElement('p');
    appendStoryText(paragraph, text, {
      keyword,
      playerName,
      findMentions: openMention && reading ? findMentions : undefined,
      openMention,
    });
    row.append(paragraph);
  }
  if (isReadingText(line) && openReference) {
    row.classList.add('referenceable');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'referenceCaptureButton';
    button.title = '加入引用清单';
    button.setAttribute(
      'aria-label',
      `将${line.speaker ? `「${line.speaker}」的` : '这段'}原文加入引用清单`,
    );
    button.append(createIcon('bookmark-plus'));
    button.onclick = (event) => {
      event.stopPropagation();
      openReference();
    };
    row.append(button);
  }
  return row;
}

export function storyChoices(line) {
  const { options, values } = line.raw.attributes || {};
  const keys = String(values || '').split(';');
  return String(options || '')
    .split(';')
    .map((label, index) => ({ label, target: line.raw.targetLine?.['option' + keys[index]] }));
}

export function storyChoiceDestination(chapter, target) {
  if (!target || chapter.meta.optionTrace === false) return null;
  const id = Number(String(target).replace(/^line/, ''));
  return chapter.lines.find((line) => line.sourceId === id) ?? null;
}
