import { createIcon, make } from '../../lib/ui-controls.js';
import { chapterTypeLabels } from './catalog-groups.js';

const statusLabels = { unread: '未读', reading: '在读', read: '已读', changed: '已更新' };

export function refreshChapterStatus(entries, store) {
  for (const button of entries.querySelectorAll('.catalogStatus')) {
    const status = store.status(button.dataset.chapterId);
    if (status === button.dataset.status) continue;
    const read = status === 'read';
    button.dataset.status = status;
    button.querySelector('span').textContent = statusLabels[status];
    button.setAttribute('aria-pressed', String(read));
    button.title = read ? '标为未读并重置本篇位置' : `${statusLabels[status]}，标为已读`;
    button.setAttribute('aria-description', button.title);
  }
}

function chapterStatus(chapter, store, statusError) {
  const button = document
    .getElementById('catalogStatusTemplate')
    .content.firstElementChild.cloneNode(true);
  button.dataset.chapterId = chapter.id;
  const label = [chapter.code, chapter.tag, chapter.title].filter(Boolean).join(' · ');
  button.setAttribute('aria-label', `${label} 标记已读`);
  button.onclick = async () => {
    if (button.hasAttribute('aria-busy')) return;
    button.setAttribute('aria-busy', 'true');
    statusError.hidden = true;
    try {
      await store.markChapter(chapter.id, button.dataset.status !== 'read');
    } catch {
      statusError.textContent = '未能保存阅读状态，请检查浏览器的存储设置。';
      statusError.hidden = false;
    } finally {
      button.removeAttribute('aria-busy');
    }
  };
  return button;
}

export function chapterRow(entry, isCurrent, { store, choose, statusError, eventsById }) {
  const { chapter, index, label, reference } = entry;
  const row = make('li', 'catalogEntry');
  const button = make('button', 'catalogChapter');
  button.type = 'button';
  const fallback = chapterTypeLabels[chapter.type] ?? chapter.type ?? '剧情';
  const code = label || chapter.code || chapter.tag || fallback;
  const metadata = label
    ? [chapter.code, eventsById?.get(chapter.eventId)?.name, chapter.tag]
    : [chapter.tag !== code && (chapter.tag || fallback)];
  const description = make('span', 'catalogChapterTitle', chapter.title);
  const descriptionMeta = metadata.filter(Boolean).join(' · ');
  const inlineMeta = !label && descriptionMeta.length <= 6;
  if (!inlineMeta && descriptionMeta)
    description.append(make('small', 'catalogChapterMeta', descriptionMeta));
  const marker = make('span', 'catalogChapterMarker', isCurrent ? '当前' : '');
  if (!isCurrent) marker.append(createIcon('chevron-right'));
  marker.setAttribute('aria-hidden', 'true');
  button.append(make('span', 'catalogChapterCode', code), description);
  if (inlineMeta && descriptionMeta)
    button.append(make('span', 'catalogChapterMeta', descriptionMeta));
  button.append(marker);
  if (isCurrent) button.setAttribute('aria-current', 'true');
  button.onclick = () => choose(chapter.id, index);
  row.append(button, chapterStatus(chapter, store, statusError));
  if (typeof reference?.url === 'string' && reference.url.startsWith('https://')) {
    const link = make('a', 'chronologyReference uiLink', '年表参考');
    link.append(createIcon('external-link'));
    link.href = reference.url;
    link.title = reference.title;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    row.append(link);
  }
  return row;
}
