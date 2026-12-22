import { readChapter } from '../../lib/static-data.js';
import { createIcon, decorateControl, decorateDisclosure, make } from '../../lib/ui-controls.js';
import { selectReadRecap, buildRecapExcerpts } from './read-recap.js';

const readTime = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function formatReadTime(value) {
  const time = Date.parse(value);
  return Number.isFinite(time) && time > 0 ? readTime.format(new Date(time)) : '';
}

function recapLine(chapterId, line, openLine) {
  const button = make('button', 'recapLine');
  button.type = 'button';
  button.dataset.lineIndex = String(line.index);
  button.setAttribute('aria-label', `回到原文：第 ${line.index} 段，${line.speaker}`);
  const head = make('span', 'recapLineHead');
  head.append(
    make('span', 'recapSpeaker', line.speaker),
    make('span', 'recapLineAction', '回到原文'),
  );
  head.append(createIcon('arrow-up-right'));
  button.append(head, make('span', 'recapQuote', line.text));
  button.onclick = () => openLine(chapterId, line.index, button);
  return button;
}

function recapContext(line) {
  const row = make('div', 'recapContext');
  row.append(
    make('span', 'recapContextSpeaker', line.speaker || '旁白'),
    make('span', 'recapContextText', line.text),
  );
  return row;
}

function renderChapter(entry, { results, catalog, speaker, history, openLine }) {
  const item = make('li', 'recapChapterItem');
  const details = make('details', 'recapChapter');
  details.dataset.chapterId = entry.chapter.id;
  const summary = make('summary', 'recapChapterTitle');
  const heading = make('span', 'recapChapterHeading');
  heading.append(
    make(
      'strong',
      'recapChapterName',
      [entry.chapter.code, entry.chapter.title].filter(Boolean).join(' · '),
    ),
  );
  const when = formatReadTime(entry.readAt);
  heading.append(
    make(
      'span',
      'recapChapterMeta',
      [
        entry.eventName,
        entry.chapter.tag,
        when && `${entry.record.updatedAt ? '最近阅读' : '标记已读'} ${when}`,
      ]
        .filter(Boolean)
        .join(' · '),
    ),
  );
  summary.append(heading);
  decorateDisclosure(summary);
  const status = make('p', 'speakerStatus');
  status.setAttribute('role', 'status');
  const body = make('div', 'recapBody');
  details.append(summary, status, body);
  item.append(details);

  let loading = false;
  let loaded = false;
  async function load() {
    if (loading || loaded || !details.open) return;
    if (!results.contains(item)) return;
    loading = true;
    status.textContent = '正在读取台词与上下文…';
    body.replaceChildren();
    try {
      const document = await readChapter(entry.chapter.id);
      if (!results.contains(item)) return;
      const stillRead = selectReadRecap(catalog, history, speaker).some(
        (candidate) => candidate.chapter.id === entry.chapter.id,
      );
      if (!stillRead || document.meta.sha256 !== entry.record.sourceHash) {
        loaded = true;
        status.textContent = '这篇的原文或已读状态已变化，不再显示回顾内容。';
        details.classList.add('recapStale');
        return;
      }
      const excerpts = buildRecapExcerpts(document.lines, speaker);
      if (!excerpts.length) {
        loaded = true;
        status.textContent = '本篇已读内容中没有可回顾的发言。';
        return;
      }
      const count = excerpts.reduce(
        (total, excerpt) => total + excerpt.lines.filter((line) => line.focus).length,
        0,
      );
      for (const excerpt of excerpts) {
        const block = make('div', 'recapExcerpt');
        for (const line of excerpt.lines)
          block.append(
            line.focus ? recapLine(entry.chapter.id, line, openLine) : recapContext(line),
          );
        body.append(block);
      }
      status.textContent = `${count} 条发言 · ${excerpts.length} 处上下文节选`;
      loaded = true;
    } catch (error) {
      if (!results.contains(item)) return;
      status.textContent = `读取失败：${error.message}`;
      const retry = make('button', 'uiButton uiButtonQuiet', '重试读取回顾');
      retry.type = 'button';
      decorateControl(retry, 'refresh-cw');
      retry.onclick = () => {
        loading = false;
        load();
      };
      body.replaceChildren(retry);
    } finally {
      loading = false;
    }
  }
  details.addEventListener('toggle', () => {
    if (details.open) load();
  });
  return { item, details, load };
}

export function renderReadRecap(results, { catalog, speaker, history, openLine }) {
  results.classList.add('recapResults');
  const entries = selectReadRecap(catalog, history, speaker);
  results.replaceChildren();
  if (!entries.length) {
    const empty = make('div', 'recapEmpty');
    empty.append(
      make('strong', '', '暂无已读内容'),
      make(
        'p',
        'hint',
        speaker
          ? '读完一篇当前版本仍有效的剧情后，这里会显示该角色的发言与上下文。'
          : '这份资料没有可用的发言标签，暂时无法整理已读回顾。',
      ),
    );
    results.append(empty);
    return entries;
  }
  const summary = make(
    'p',
    'speakerStatus recapSummary',
    `已读篇章 ${entries.length} 篇 · 按最近阅读时间排列`,
  );
  const hint = make(
    'p',
    'hint recapHint',
    '这里只显示当前版本中仍为已读的篇章。点角色台词会临时回到原文，返回后回到刚才的段落。',
  );
  const list = make('ol', 'recapList');
  const chapters = entries.map((entry) =>
    renderChapter(entry, { results, catalog, speaker, history, openLine }),
  );
  for (const chapter of chapters) list.append(chapter.item);
  results.append(summary, hint, list);
  // Open the most recently read chapter so the recap is immediately useful.
  chapters[0].details.open = true;
  void chapters[0].load();
  return entries;
}
