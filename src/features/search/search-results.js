import { contextLines } from './search-engine.js';
import { readChapter } from '../../lib/static-data.js';
import { plainStoryText } from '../reader/story-prose.js';
import {
  createIcon,
  decorateControl,
  decorateDisclosure,
  make,
  setControlLabel,
} from '../../lib/ui-controls.js';

function highlight(target, source, query) {
  const lower = source.toLowerCase();
  const needle = query.toLowerCase();
  let start = 0;
  let at;
  while (needle && (at = lower.indexOf(needle, start)) >= 0) {
    target.append(source.slice(start, at), make('mark', '', source.slice(at, at + query.length)));
    start = at + query.length;
  }
  target.append(source.slice(start));
}

const labels = {
  choice: '选项',
  branch: '分支标记',
  narration: '旁白',
  command: '脚本指令',
  text: '文本',
};

function lineButton(line, record, params, navigate, context = false) {
  const button = make('button', context ? 'contextLine' : 'result');
  button.type = 'button';
  const hit = line.index === record.index || line.index === record.partner?.index;
  if (context && hit) button.classList.add('contextHit');
  const name = line.speaker?.trim();
  const person = params.people?.indexOf(name);
  if (person >= 0) button.dataset.person = String(person);
  const speaker = make('strong');
  const text = make('span', 'quoteText');
  const query = params.q ?? '';
  highlight(speaker, name || labels[line.kind] || '正文', params.field === 'text' ? '' : query);
  const needle = params.field === 'speaker' ? '' : query;
  const start = context
    ? 0
    : Math.max(0, line.text.toLowerCase().indexOf(needle.toLowerCase()) - 45);
  const snippet = context
    ? line.text
    : (start ? '…' : '') +
      line.text.slice(start, start + 220) +
      (line.text.length > start + 220 ? '…' : '');
  highlight(text, snippet, needle);
  const locator = make('small', 'lineNumber', '#' + line.index);
  locator.append(createIcon('arrow-up-right'));
  button.append(speaker, text, locator);
  button.title = '查看原文段落 #' + line.index;
  button.onclick = () => navigate(record.chapter, line.index, query, button);
  return button;
}

// Load full chapters only on demand. Distant hits have separate windows, overlapping ones merge.
function contextPanel(record, params, navigate) {
  const details = make('details', 'searchContext');
  const summary = decorateDisclosure(
    make('summary', '', record.partner ? '前后文与台词' : '前后文'),
  );
  if (record.counts && params.distance === 'chapter') {
    summary.append(
      make(
        'small',
        '',
        params.people.map((name, i) => name + ' ' + record.counts[i] + ' 句').join(' · '),
      ),
    );
  }
  const status = make('p', 'hint');
  status.setAttribute('role', 'status');
  const body = make('div', 'contextBody');
  const more = decorateControl(make('button', 'contextMore', '更多上下文'), 'list-plus');
  more.type = 'button';
  more.hidden = true;
  const source = make('details', 'searchSource');
  source.append(decorateDisclosure(make('summary', '', '来源')));
  source.hidden = true;
  const dialogue = decorateControl(
    make('button', 'onlyPair', '只看本篇两人台词'),
    'message-square',
  );
  dialogue.type = 'button';
  dialogue.hidden = true;
  details.append(summary, dialogue, status, body, more, source);
  const hits = record.partner ? [record, record.partner] : [record];
  const indices = hits.map((r) => r.index);
  let doc;
  let radius = 3;
  let pairOnly = false;
  function render() {
    const fragment = document.createDocumentFragment();
    if (pairOnly) {
      for (const line of doc.lines) {
        if (!params.people.includes(line.speaker?.trim())) continue;
        const text = plainStoryText(line.text);
        if (text.trim())
          fragment.append(lineButton({ ...line, text }, record, params, navigate, true));
      }
      status.textContent = '按原文顺序显示两人的全部台词，已省略其他内容。';
      more.hidden = true;
    } else {
      const windows = indices.map((index) => contextLines(doc, index, radius));
      const first = windows[0];
      const last = windows.at(-1);
      let lastIndex = -1;
      for (const window of windows) {
        if (lastIndex >= 0 && window.lines[0].index > lastIndex && record.gap > radius * 2)
          fragment.append(make('div', 'contextGap', '中间省略部分内容'));
        for (const line of window.lines) {
          if (line.index <= lastIndex) continue;
          fragment.append(lineButton(line, record, params, navigate, true));
          lastIndex = line.index;
        }
      }
      status.textContent =
        '前 ' +
        first.beforeCount +
        ' 条 · 后 ' +
        last.afterCount +
        ' 条，按原文顺序显示，可能含不同分支。';
      more.hidden = radius >= 20 || !(first.hasEarlier || last.hasLater || record.gap > radius * 2);
      setControlLabel(more, '展开至前后各 ' + (radius < 8 ? 8 : 20) + ' 条');
    }
    body.replaceChildren(fragment);
    if (record.partner) {
      dialogue.hidden = false;
      dialogue.setAttribute('aria-pressed', String(pairOnly));
      setControlLabel(dialogue, pairOnly ? '显示前后文' : '只看本篇两人台词');
    }
  }

  async function load() {
    if (doc || more.disabled) return;
    more.disabled = true;
    status.textContent = '正在读取篇章…';
    try {
      const chapter = await readChapter(record.chapter);
      const paths = indices.map((index) => {
        const line = chapter.lines[index];
        if (!line) throw Error('篇章版本已更新，请刷新页面。');
        return `#${index} · 源行 ${line.sourceId ?? '—'} · ${labels[line.kind] || '对白'} · ${line.pointer}`;
      });
      doc = chapter;
      render();
      source.append(make('p', '', [record.member, ...paths].join('\n')));
      source.hidden = false;
    } catch (error) {
      doc = null;
      status.textContent = '读取失败，' + error.message;
      more.hidden = false;
      setControlLabel(more, '重试');
    } finally {
      more.disabled = false;
    }
  }
  details.ontoggle = () => {
    if (details.open) load();
  };
  more.onclick = () => {
    if (!doc) return load();
    radius = radius < 8 ? 8 : 20;
    render();
  };
  dialogue.onclick = () => {
    pairOnly = !pairOnly;
    render();
  };
  return details;
}

export function renderSearchResults(data, params, navigate) {
  const fragment = document.createDocumentFragment();
  let previous;
  for (const record of data.results) {
    if (previous !== record.chapter) {
      const heading = make('h3', 'searchGroup');
      heading.append(
        make('span', 'groupEvent', record.eventName),
        make(
          'span',
          'groupTitle',
          [record.code, record.title, record.tag].filter(Boolean).join(' '),
        ),
      );
      if (params.distance !== 'chapter')
        heading.append(make('small', '', record.count + (record.partner ? ' 组' : ' 条')));
      fragment.append(heading);
      previous = record.chapter;
    }
    const hit = make('article', 'searchHit');
    hit.append(lineButton(record, record, params, navigate));
    if (record.partner) {
      hit.append(
        make('div', 'lineGap', record.gap ? '相隔 ' + record.gap + ' 条' : '紧邻发言'),
        lineButton(record.partner, record, params, navigate),
      );
    }
    hit.append(contextPanel(record, params, navigate));
    fragment.append(hit);
  }
  return fragment;
}
