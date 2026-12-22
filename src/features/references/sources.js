import { sitePath } from '../../lib/routes.js';
import { isReadingText, storyLineText } from '../reader/story-prose.js';
import { referenceKindLabels } from './model.js';

// Capture normalized source text and provenance, never rendered DOM text.
export function createStoryReference({ catalog, chapter, line }) {
  if (!catalog?.snapshot?.id || !chapter?.meta?.id) throw new Error('剧情数据尚未加载完成。');
  if (!isReadingText(line)) throw new Error('这里不是可引用的剧情正文。');
  const meta = chapter.meta;
  const event = catalog.events?.find(({ id }) => id === meta.eventId);
  return {
    kind: 'story',
    quote: storyLineText(line),
    speaker: line.speaker ?? '',
    source: {
      snapshotId: catalog.snapshot.id,
      chapterId: meta.id,
      chapterSourceHash: meta.sha256,
      index: line.index,
      sourceId: line.sourceId ?? null,
      pointer: line.pointer,
      eventId: meta.eventId,
      eventName: event?.name ?? meta.eventId ?? '',
      chapterTitle: meta.title ?? '',
      code: meta.code ?? '',
      tag: meta.tag ?? '',
    },
  };
}

export function createArchiveReference({ snapshotId, detail, record, entry }) {
  if (!snapshotId || !detail?.id || !record || !entry) throw new Error('档案数据尚未加载完成。');
  const formIds = [...(entry.forms ?? [])];
  const formNames = new Map((detail.forms ?? []).map(({ id, name }) => [id, name]));
  return {
    kind: 'archive',
    quote: entry.text,
    speaker: '',
    source: {
      snapshotId,
      operatorId: detail.id,
      operatorName: detail.name,
      sectionTitle: record.title ?? '',
      pointer: entry.pointer,
      formIds,
      formNames: formIds.map((id) => formNames.get(id) || id),
    },
  };
}

export function createModuleReference({ snapshotId, detail, module: record }) {
  if (!snapshotId || !detail?.id || !record?.id) throw new Error('模组数据尚未加载完成。');
  return {
    kind: 'module',
    quote: record.text,
    speaker: '',
    source: {
      snapshotId,
      operatorId: detail.id,
      operatorName: detail.name,
      moduleId: record.id,
      moduleName: record.name ?? record.id,
      pointer: record.pointer,
      formId: record.formId ?? '',
    },
  };
}

export function citationParts(item) {
  const { kind, source = {} } = item;
  if (kind === 'story') {
    const chapter = [source.code, source.chapterTitle].filter(Boolean).join(' ');
    return {
      title: source.eventName || source.eventId,
      detail: [chapter, source.tag].filter(Boolean).join(' · '),
    };
  }
  if (kind === 'archive') {
    const forms = source.formNames ?? source.formIds ?? [];
    const formLabel =
      forms.length === 1 && [source.operatorName, source.operatorId].includes(forms[0])
        ? ''
        : forms.join('、');
    return {
      title: source.operatorName,
      detail: [source.sectionTitle, formLabel].filter(Boolean).join(' · '),
    };
  }
  if (kind === 'module') return { title: source.operatorName, detail: source.moduleName };
  return { title: '', detail: '' };
}

export function citationText(item) {
  const { title, detail } = citationParts(item);
  const kind = item.kind === 'story' ? '' : referenceKindLabels[item.kind];
  return [kind, title, detail].filter(Boolean).join(' · ');
}

function operatorReferenceToken(source) {
  if (source.kind === 'archive') return `archive:${source.pointer}`;
  if (source.kind === 'module') return `module:${source.moduleId}`;
  return '';
}

export function operatorReferenceHref(source, base) {
  const token = operatorReferenceToken(source);
  const section = source.kind === 'module' ? 'modules' : 'archive';
  if (!token || !source.operatorId) return sitePath('operators/', base);
  const params = new URLSearchParams({ ref: token });
  return `${sitePath('operators/', base)}?${params}#${encodeURIComponent(source.operatorId)}/${section}`;
}

export function referenceHref(reference, base) {
  const { source, kind } = reference;
  if (kind === 'story')
    return `${sitePath('reader/', base)}#${encodeURIComponent(source.chapterId)}/${source.index}`;
  return operatorReferenceHref({ ...source, kind }, base);
}

export function absoluteReferenceUrl(reference, { siteOrigin, base }) {
  return new URL(referenceHref(reference, base), siteOrigin).href;
}

export function parseOperatorReferenceQuery(search) {
  const token = new URLSearchParams(search).get('ref');
  if (token?.startsWith('archive:') && token.length > 'archive:'.length)
    return { kind: 'archive', key: token.slice('archive:'.length) };
  if (token?.startsWith('module:') && token.length > 'module:'.length)
    return { kind: 'module', key: token.slice('module:'.length) };
  return null;
}

export function operatorSectionForReference(reference) {
  if (reference?.kind === 'archive') return 'archive';
  if (reference?.kind === 'module') return 'modules';
  return null;
}
