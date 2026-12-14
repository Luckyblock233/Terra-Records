import { readChapter } from '../../lib/static-data.js';
import { createIcon, decorateControl, decorateDisclosure, make } from '../../lib/ui-controls.js';
import { plainStoryText } from '../reader/story-prose.js';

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
    make('p', 'speakerStatus', `原始发言标签「${speaker}」 · ${groups.size} 组 · ${count} 篇`),
  );
  if (!count) results.append(make('p', 'speakerStatus', '没有使用该发言标签的篇章。'));

  for (const event of catalog.events) {
    const chapters = groups.get(event.id);
    if (!chapters) continue;
    const group = make('details', 'speakerGroup');
    group.append(decorateDisclosure(make('summary', '', `${event.name} · ${chapters.length} 篇`)));
    for (const chapter of chapters) {
      const details = make('details', 'speakerChapter');
      const title = [chapter.code, chapter.title, chapter.tag].filter(Boolean).join(' · ');
      const status = make('p', 'speakerStatus');
      status.setAttribute('role', 'status');
      const body = make('div', 'speakerChapterLines');
      details.append(decorateDisclosure(make('summary', '', title)), status, body);
      group.append(details);

      let loading = false;
      let loaded = false;
      async function load() {
        if (loading || loaded) return;
        loading = true;
        status.textContent = '正在读取本篇台词…';
        body.replaceChildren();
        try {
          const doc = await readChapter(chapter.id);
          if (!results.contains(details)) return;
          let lineCount = 0;
          for (const line of doc.lines) {
            if (line.speaker !== speaker) continue;
            const text = plainStoryText(line.text);
            if (!text.trim()) continue;
            lineCount++;
            const button = make('button', 'speakerLine');
            button.type = 'button';
            const meta = make(
              'span',
              'speakerLineMeta uiLink',
              `#${line.index} · 源行 ${line.sourceId ?? '—'} · 回到原文`,
            );
            meta.append(createIcon('arrow-up-right'));
            button.append(make('span', 'speakerQuote', text), meta);
            button.onclick = () => navigate(chapter.id, line.index, button);
            body.append(button);
          }
          status.textContent = lineCount ? `${lineCount} 条台词` : '本篇没有非空台词。';
          loaded = true;
        } catch (error) {
          if (!results.contains(details)) return;
          status.textContent = `读取失败：${error.message}`;
          const retry = make('button', '', '重试读取台词');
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
