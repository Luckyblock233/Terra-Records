import { chapterRow, refreshChapterStatus } from '../catalog/chapter-entries.js';
import { directoryMatcher } from '../../lib/directory-search.js';
import { readData } from '../../lib/static-data.js';

const $ = (id) => document.getElementById(id);
const shortTime = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function readingTime(timestamp) {
  const date = new Date(timestamp);
  const today = new Date();
  const day =
    date.toDateString() === today.toDateString() ? '今天' : date.toLocaleDateString('zh-CN');
  return day + ' ' + shortTime.format(date);
}

export function initHistoryDialog({
  store,
  loadStore,
  onResume,
  onSelect = onResume,
  currentChapter,
  beforeOpen,
}) {
  const dialog = $('readingHistory');
  const search = $('historySearch');
  const status = $('historyStatus');
  const entries = $('historyEntries');
  const empty = $('historyEmpty');
  const result = $('historyResult');
  const clearButton = $('historyClear');
  let opener;
  let busy = false;
  let covers;
  let expanded;
  const scroll = $('historyScroll');

  function collapseCatalog(restoreScroll = false) {
    if (!expanded) return;
    const { toggle, ledger } = expanded;
    toggle.setAttribute('aria-expanded', 'false');
    toggle.querySelector('span').textContent = '目录';
    ledger.hidden = true;
    ledger.replaceChildren();
    if (restoreScroll) scroll.scrollTop = expanded.scrollTop;
    expanded = null;
  }

  function connectCatalog(row, group) {
    const toggle = row.querySelector('[data-action="catalog"]');
    let ledger = row.querySelector('.catalogLedger');
    const { eventId, eventName, chapters } = group;
    toggle.hidden = !chapters.length;
    ledger.id = 'history-group-' + eventId;
    ledger.setAttribute('aria-label', eventName + '篇章目录');
    toggle.setAttribute('aria-controls', ledger.id);
    toggle.setAttribute('aria-expanded', 'false');
    function expand(list, scrollTop) {
      toggle.setAttribute('aria-expanded', 'true');
      toggle.querySelector('span').textContent = '收起';
      if (list) {
        ledger.replaceWith(list);
        ledger = list;
      }
      expanded = { eventId, toggle, ledger, scrollTop };
    }
    // Keep the open list (including keyboard focus) across status changes and tab updates.
    if (expanded?.eventId === eventId) expand(expanded.ledger, expanded.scrollTop);
    toggle.onclick = () => {
      const closing = expanded?.eventId === eventId;
      collapseCatalog(closing);
      if (closing) return;
      const current = currentChapter?.();
      const options = {
        store,
        statusError: result,
        choose(id) {
          dialog.close();
          onSelect(id);
        },
      };
      for (const chapter of chapters)
        ledger.append(chapterRow({ chapter }, chapter.id === current, options));
      refreshChapterStatus(ledger, store);
      expand(null, scroll.scrollTop);
      ledger.hidden = false;
      const bounds = scroll.getBoundingClientRect();
      // Reveal at least the first chapter when expanding a row near the bottom.
      if (
        toggle.getBoundingClientRect().top < bounds.top ||
        ledger.firstElementChild.getBoundingClientRect().bottom > bounds.bottom
      )
        toggle.scrollIntoView({ block: 'start' });
    };
  }

  // The reader's full catalog omits the home page's precomputed cover URLs.
  async function loadCovers() {
    if (
      covers ||
      document.documentElement.dataset.page !== 'reader' ||
      !entries.querySelector('img:not([src])')
    )
      return;
    covers = new Map();
    try {
      const chapters = await readData('data/reading-covers.json');
      for (const chapter of chapters) covers.set(chapter.id, chapter.cover);
      if (dialog.open) render();
    } catch {
      covers = null;
    }
  }

  async function change(action) {
    if (busy) return;
    busy = true;
    result.hidden = false;
    result.textContent = '';
    try {
      result.textContent = (await action()) ?? '';
    } catch (error) {
      result.textContent =
        error instanceof DOMException
          ? '操作失败，请检查浏览器存储权限和可用空间。'
          : error.message;
    } finally {
      busy = false;
    }
  }

  function entry(group) {
    const row = $('historyEntry').content.firstElementChild.cloneNode(true);
    const { eventId, eventName, chapterId, updatedAt, read, total, availability } = group;
    row.dataset.eventId = eventId;
    row.dataset.status = group.status;
    const state = row.querySelector('.historyState');
    state.hidden = !total;
    state.textContent = group.status === 'read' ? '已读' : '在读';
    row.dataset.chapterId = chapterId;
    row.querySelector('h3').textContent = eventName;
    const image = row.querySelector('img');
    const cover = group.cover ?? covers?.get(chapterId);
    if (cover) {
      image.onerror = () => {
        image.hidden = true;
      };
      image.src = cover;
      image.hidden = false;
    }
    const time = row.querySelector('time');
    // Legacy chapter-only entries use the epoch to sort after all dated visits.
    const dated = Date.parse(updatedAt) > 0;
    if (dated) {
      time.dateTime = updatedAt;
      time.textContent = readingTime(updatedAt);
    } else time.hidden = true;
    const missing = availability === 'missing';
    const changed = availability === 'changed';
    row.querySelector('.historyChapter').textContent = [group.code, group.tag, group.title]
      .filter(Boolean)
      .join(' · ');
    const progress = [];
    if (total) progress.push(`已读 ${read} / ${total} 篇`);
    if (!missing && !changed && dated) progress.push(`本篇 ${group.percent}%`);
    row.querySelector('.historyProgress').textContent = progress.join('　');
    if (missing || changed)
      row.querySelector('.historyNotice').textContent = missing
        ? '当前版本未收录此篇。'
        : '本篇剧情已更新，原阅读位置可能发生变化。';

    const resume = row.querySelector('[data-action="resume"]');
    resume.hidden = missing;
    if (changed || !updatedAt) resume.querySelector('span').textContent = '从头阅读';
    resume.onclick = () => {
      dialog.close();
      onResume(chapterId);
    };
    connectCatalog(row, group);
    const remove = row.querySelector('[data-action="remove"]');
    remove.title = `删除「${eventName}」的阅读历史`;
    remove.setAttribute('aria-label', remove.title);
    remove.onclick = () => {
      if (window.confirm(`删除「${eventName}」的所有阅读位置和已读标记？`))
        change(async () => {
          await store.remove(eventId);
          return '已删除该组阅读历史。';
        });
    };
    return row;
  }

  function render() {
    if (!dialog.open || !store) return;
    const groups = store.groups();
    const matches = directoryMatcher(search.value);
    const focus = document.activeElement;
    const focusedId = focus?.closest('.historyEntry')?.dataset.eventId;
    const inCatalog = expanded?.ledger.contains(focus);
    let nextFocus;
    const list = document.createDocumentFragment();
    for (const group of groups) {
      if (status.value && group.status !== status.value) continue;
      if (
        !matches(group.eventName, group.title, group.code, group.tag) &&
        !group.chapters.some((chapter) =>
          matches(group.eventName, chapter.title, chapter.code, chapter.tag),
        )
      )
        continue;
      const row = entry(group);
      if (group.eventId === focusedId)
        nextFocus = inCatalog
          ? focus
          : row.querySelector(`[data-action="${focus.dataset.action}"]:not([hidden])`);
      list.append(row);
    }
    entries.replaceChildren(list);
    if (expanded && !entries.contains(expanded.ledger)) collapseCatalog();
    if (expanded) refreshChapterStatus(expanded.ledger, store);
    empty.hidden = !!entries.childElementCount;
    empty.querySelector('p').textContent = groups.length
      ? '没有匹配的阅读记录。'
      : '还没有阅读记录。';
    clearButton.disabled = !groups.length;
    $('historyWarning').textContent = store.warning ?? '';
    if (focusedId) (nextFocus ?? $('historyClose')).focus({ preventScroll: true });
    loadCovers();
  }

  let loading;
  store?.subscribe(render);
  const historyButtons = document.querySelectorAll('[data-open-history]');
  for (const button of historyButtons) {
    button.disabled = false;
    button.onclick = () => {
      beforeOpen?.();
      opener = button;
      collapseCatalog();
      result.hidden = false;
      result.textContent = '';
      search.value = status.value = '';
      dialog.showModal();
      if (!store) {
        result.textContent = '正在加载阅读历史…';
        empty.hidden = clearButton.disabled = true;
        loading ??= loadStore()
          .then((historyStore) => {
            store = historyStore;
            store.subscribe(render);
            result.textContent = '';
            render();
          })
          .catch(() => {
            loading = null;
            result.textContent = '无法加载阅读历史，请重新打开。';
          });
      }
      render();
      scroll.scrollTop = 0;
    };
  }
  $('historyClose').onclick = () => dialog.close();
  dialog.addEventListener('cancel', (event) => {
    if (!expanded) return;
    event.preventDefault();
    expanded.toggle.focus({ preventScroll: true });
    collapseCatalog(true);
  });
  dialog.addEventListener('close', () => {
    collapseCatalog();
    if (document.querySelector('dialog[open]')) return;
    const control = [opener, ...historyButtons].find((item) => item?.getClientRects().length);
    control?.focus({ preventScroll: true });
  });
  window.addEventListener('reader:viewchange', () => {
    if (dialog.open) dialog.close();
  });
  function filter() {
    collapseCatalog();
    render();
    scroll.scrollTop = 0;
  }
  search.oninput = (event) => {
    if (!event.isComposing) filter();
  };
  search.oncompositionend = status.onchange = filter;
  search.onkeydown = (event) => {
    if (event.key === 'Escape' && !event.isComposing) {
      event.preventDefault();
      dialog.close();
    }
  };
  clearButton.onclick = () => {
    if (window.confirm('清空所有剧情的阅读位置和已读标记？显示设置会保留，此操作无法撤销。'))
      change(async () => {
        await store.clear();
        return '已清空阅读历史。';
      });
  };
}
