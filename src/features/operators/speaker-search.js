import { readData } from '../../lib/static-data.js';
import { createIcon, decorateControl, decorateDisclosure } from '../../lib/ui-controls.js';
import { plainStoryText } from '../reader/story-prose.js';

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function renderSpeakerResults(results, catalog, speaker, navigate) {
  results.classList.add('speakerResults');
  const groups = new Map();
  let count = 0;
  for (const chapter of catalog.chapters) {
    if (!chapter.speakers.includes(speaker)) continue;
    if (!groups.has(chapter.eventId)) groups.set(chapter.eventId, []);
    groups.get(chapter.eventId).push(chapter);
    count++;
  }
  results.replaceChildren(
    element('p', `原始发言标签「${speaker}」 · ${groups.size} 组 · ${count} 篇`, 'speakerStatus'),
  );
  if (!count) results.append(element('p', '没有使用该发言标签的篇章。', 'speakerStatus'));

  for (const event of catalog.events) {
    const chapters = groups.get(event.id);
    if (!chapters) continue;
    const group = element('details', undefined, 'speakerGroup');
    group.append(decorateDisclosure(element('summary', `${event.name} · ${chapters.length} 篇`)));
    for (const chapter of chapters) {
      const details = element('details', undefined, 'speakerChapter');
      const title = [chapter.code, chapter.title, chapter.tag].filter(Boolean).join(' · ');
      const status = element('p', '', 'speakerStatus');
      status.setAttribute('role', 'status');
      const body = element('div', undefined, 'speakerChapterLines');
      details.append(decorateDisclosure(element('summary', title)), status, body);
      group.append(details);

      let loading = false;
      let loaded = false;
      async function load() {
        if (loading || loaded) return;
        loading = true;
        status.textContent = '正在读取本篇台词…';
        body.replaceChildren();
        try {
          const doc = await readData(`data/chapters/${encodeURIComponent(chapter.id)}.json`);
          if (!results.contains(details)) return;
          const lines = doc.lines.filter(
            (line) => line.speaker === speaker && plainStoryText(line.text).trim(),
          );
          status.textContent = lines.length ? `${lines.length} 条台词` : '本篇没有非空台词。';
          for (const line of lines) {
            const button = element('button', undefined, 'speakerLine');
            button.type = 'button';
            const meta = element(
              'span',
              `#${line.index} · 源行 ${line.sourceId ?? '—'} · 回到原文`,
              'speakerLineMeta uiLink',
            );
            meta.append(createIcon('arrow-up-right'));
            button.append(element('span', plainStoryText(line.text), 'speakerQuote'), meta);
            button.onclick = () => navigate(chapter.id, line.index, speaker, button);
            body.append(button);
          }
          loaded = true;
        } catch (error) {
          if (!results.contains(details)) return;
          status.textContent = `读取失败：${error.message}`;
          const retry = element('button', '重试读取台词');
          decorateControl(retry, 'refresh-cw');
          retry.type = 'button';
          retry.onclick = load;
          body.append(retry);
        } finally {
          loading = false;
        }
      }
      details.ontoggle = () => {
        if (details.open) load();
      };
    }
    results.append(group);
  }
}
