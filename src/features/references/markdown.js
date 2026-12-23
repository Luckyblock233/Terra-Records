import { absoluteReferenceUrl, citationText } from './sources.js';

function oneLine(value) {
  return typeof value === 'string' ? value.replace(/[\r\n\t]+/g, ' ').trim() : '';
}

function escapeMarkdown(text) {
  return text.replace(/[\\`*_~<>[\]&|]/g, '\\$&');
}

function escapeLine(line) {
  return escapeMarkdown(line.trim())
    .replace(/^[#+=-]/, '\\$&')
    .replace(/^(\d{1,9})([.)])(?=\s|$)/, '$1\\$2');
}

function quoteBlock(text) {
  const lines = text.replace(/\r\n?/g, '\n').trimEnd().split('\n');
  return lines
    .map((line, index) => {
      if (!line.trim()) return '>';
      return `> ${escapeLine(line)}${lines[index + 1]?.trim() ? '\\' : ''}`;
    })
    .join('\n');
}

function noteBlock(text) {
  const lines = text.replace(/\r\n?/g, '\n').trim().split('\n');
  return lines
    .map((line, index) => {
      if (!line.trim()) return '';
      return `${escapeLine(line)}${lines[index + 1]?.trim() ? '\\' : ''}`;
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
}

export function formatCollectionMarkdown(
  collection,
  {
    siteOrigin = 'https://Luckyblock233.github.io',
    base = import.meta.env?.BASE_URL ?? '/',
    now = new Date(),
  } = {},
) {
  const blocks = [`# 引用清单：${escapeMarkdown(oneLine(collection.name) || '未命名清单')}`];
  const snapshots = [
    ...new Set(collection.items.map((item) => item.source.snapshotId).filter(Boolean)),
  ];
  const provenance = [`- 导出时间：${now.toISOString()}`, `- 引用数量：${collection.items.length}`];
  if (snapshots.length)
    provenance.push(`- 数据快照：${snapshots.map((id) => `\`${id}\``).join('、')}`);
  blocks.push(provenance.join('\n'));

  for (const [index, item] of collection.items.entries()) {
    const source = [];
    const speaker = oneLine(item.speaker);
    if (speaker) source.push(`**发言**：${escapeMarkdown(speaker)}`);
    source.push(`**出处**：${escapeMarkdown(citationText(item) || '来源未注明')}`);
    const href = absoluteReferenceUrl(item, { siteOrigin, base }).replaceAll('&', '&amp;');
    source.push(`[查看原文](<${href}>)`);
    blocks.push(`## ${index + 1}. 原文\n\n${quoteBlock(item.quote)}\n\n${source.join('\n')}`);
    if (item.annotation.trim()) blocks.push(`### 我的批注\n\n${noteBlock(item.annotation)}`);
  }

  return blocks.join('\n\n') + '\n';
}

export function referenceDownloadName(name, now = new Date()) {
  const stem =
    [...oneLine(name)]
      .slice(0, 48)
      .join('')
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
      .replace(/[. ]+$/g, '')
      .trim() || '引用清单';
  const date = now.toISOString().slice(0, 10).replaceAll('-', '');
  return `${stem}-${date}.md`;
}
