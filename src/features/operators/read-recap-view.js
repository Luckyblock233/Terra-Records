import { readChapter } from '../../lib/static-data.js';
import { createIcon, decorateControl, decorateDisclosure, make } from '../../lib/ui-controls.js';
import { buildRecapExcerpts, currentReadRecord, selectReadRecap } from './read-recap.js';

// A deployment can replace a chapter while this page still has the previous catalog.
// Keep that revision out of subsequent recaps until the catalog is refreshed.
const staleRevisions = new WeakMap();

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
  button.setAttribute('aria-label', `${line.speaker}：${line.text}，回到原文第 ${line.index} 段`);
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

function chapterMeta(entry) {
  const when = formatReadTime(entry.readAt);
  return [
    entry.eventName,
    entry.chapter.tag,
    when && `${entry.record.updatedAt ? '最近阅读' : '标记已读'} ${when}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

function renderChapter(entry, { results, speaker, history, openLine, refresh }) {
  const item = make('li', 'recapChapterItem');
  const details = make('details', 'recapChapter');
  details.dataset.chapterId = entry.chapter.id;
  const summary = make('summary', 'recapChapterTitle');
  const heading = make('span', 'recapChapterHeading');
  const meta = make('span', 'recapChapterMeta');
  heading.append(
    make(
      'strong',
      'recapChapterName',
      [entry.chapter.code, entry.chapter.title].filter(Boolean).join(' · '),
    ),
    meta,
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
      if (
        document.meta?.id !== entry.chapter.id ||
        document.meta.sha256 !== entry.record.sourceHash
      ) {
        staleRevisions.set(entry.chapter, entry.record.sourceHash);
        return refresh();
      }
      if (!currentReadRecord(entry.chapter, history)) return refresh();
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
  details.addEventListener('toggle', load);
  return { item, details, meta, sourceHash: entry.record.sourceHash };
}

export function renderReadRecap(results, { catalog, speaker, history, openLine }) {
  results.classList.add('recapResults');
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
  const summary = make('p', 'speakerStatus recapSummary');
  const hint = make(
    'p',
    'hint recapHint',
    '这里只显示当前版本中仍为已读的篇章。点角色台词会临时回到原文，返回后回到刚才的段落。',
  );
  const list = make('ol', 'recapList');
  const chapters = new Map();

  // Focus and cross-tab notifications can arrive without any relevant change.
  // Reuse the details nodes, including their current focus, excerpts and pending loads.
  function refresh() {
    const entries = selectReadRecap(catalog, history, speaker).filter(
      ({ chapter }) => staleRevisions.get(chapter) !== chapter.sha256,
    );
    const current = new Set(entries.map(({ chapter }) => chapter));
    let openLatest = !chapters.size;
    for (const [chapter, row] of chapters) {
      if (current.has(chapter) && row.sourceHash === chapter.sha256) continue;
      openLatest ||= row.details.open;
      row.item.remove();
      chapters.delete(chapter);
    }
    if (!entries.length) {
      if (!results.contains(empty)) results.replaceChildren(empty);
      return;
    }
    if (!results.contains(list)) results.replaceChildren(summary, hint, list);
    const count = `已读篇章 ${entries.length} 篇 · 按最近阅读时间排列`;
    if (summary.textContent !== count) summary.textContent = count;
    for (const [index, entry] of entries.entries()) {
      let row = chapters.get(entry.chapter);
      if (!row) {
        row = renderChapter(entry, { results, speaker, history, openLine, refresh });
        chapters.set(entry.chapter, row);
      }
      const meta = chapterMeta(entry);
      if (row.meta.textContent !== meta) row.meta.textContent = meta;
      const at = list.children[index];
      if (at !== row.item) list.insertBefore(row.item, at ?? null);
    }
    if (openLatest && !list.querySelector('details[open]'))
      chapters.get(entries[0].chapter).details.open = true;
  }
  refresh();
  return refresh;
}
