export const REFERENCE_SCHEMA_VERSION = 1;
export const DEFAULT_COLLECTION_NAME = '我的引用清单';
export const MAX_COLLECTION_NAME = 60;
export const REFERENCE_KINDS = ['story', 'archive', 'module'];

export const referenceKindLabels = {
  story: '剧情',
  archive: '干员档案',
  module: '干员模组',
};

export function newId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function normalizeCollectionName(value) {
  const name = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!name) throw new Error('请输入清单名称。');
  if ([...name].length > MAX_COLLECTION_NAME)
    throw new Error(`清单名称不能超过 ${MAX_COLLECTION_NAME} 个字符。`);
  return name;
}

function normalizeNewlines(value) {
  return typeof value === 'string' ? value.replace(/\r\n?/g, '\n') : '';
}

export function referenceKey(reference) {
  const source = reference?.source;
  if (reference?.kind === 'story') return `story:${source?.chapterId}:${source?.index}`;
  if (reference?.kind === 'archive') return `archive:${source?.operatorId}:${source?.pointer}`;
  if (reference?.kind === 'module') return `module:${source?.operatorId}:${source?.moduleId}`;
  throw new Error('无法识别这条引用的来源。');
}

export function isReferenceItem(value) {
  return Boolean(
    value &&
      typeof value.id === 'string' &&
      REFERENCE_KINDS.includes(value.kind) &&
      typeof value.quote === 'string' &&
      value.quote.trim() &&
      typeof value.annotation === 'string' &&
      typeof value.addedAt === 'string' &&
      value.source &&
      typeof value.source === 'object',
  );
}

export function isCollectionRecord(value) {
  return Boolean(
    value &&
      value.schemaVersion === REFERENCE_SCHEMA_VERSION &&
      typeof value.id === 'string' &&
      typeof value.name === 'string' &&
      value.name.trim() &&
      typeof value.createdAt === 'string' &&
      typeof value.updatedAt === 'string' &&
      Array.isArray(value.items) &&
      value.items.every(isReferenceItem),
  );
}

export function createReferenceItem(
  reference,
  { id = newId(), now = new Date().toISOString() } = {},
) {
  if (!REFERENCE_KINDS.includes(reference?.kind)) throw new Error('无法识别这条引用的来源。');
  const quote = normalizeNewlines(reference.quote).trim();
  if (!quote) throw new Error('原文为空，无法加入引用清单。');
  referenceKey(reference);
  return {
    id,
    kind: reference.kind,
    quote,
    speaker: typeof reference.speaker === 'string' ? reference.speaker : '',
    annotation: '',
    addedAt: now,
    source: { ...reference.source },
  };
}

export function createCollectionRecord(
  name,
  { id = newId(), now = new Date().toISOString() } = {},
) {
  return {
    schemaVersion: REFERENCE_SCHEMA_VERSION,
    id,
    name: normalizeCollectionName(name),
    createdAt: now,
    updatedAt: now,
    items: [],
  };
}

export function appendReference(
  collection,
  reference,
  { id = newId(), now = new Date().toISOString() } = {},
) {
  const key = referenceKey(reference);
  const existing = collection.items.find((item) => referenceKey(item) === key);
  if (existing) return { collection, added: false, itemId: existing.id };
  const item = createReferenceItem(reference, { id, now });
  return {
    collection: { ...collection, updatedAt: now, items: [...collection.items, item] },
    added: true,
    itemId: item.id,
  };
}

export function moveReference(collection, itemId, direction, now = new Date().toISOString()) {
  const index = collection.items.findIndex((item) => item.id === itemId);
  const target = index + direction;
  if (index < 0 || Math.abs(direction) !== 1 || target < 0 || target >= collection.items.length)
    return { collection, moved: false };
  const items = [...collection.items];
  [items[index], items[target]] = [items[target], items[index]];
  return { collection: { ...collection, updatedAt: now, items }, moved: true };
}

export function removeReference(collection, itemId, now = new Date().toISOString()) {
  const index = collection.items.findIndex((item) => item.id === itemId);
  if (index < 0) return { collection, removed: null, index: -1 };
  const removed = collection.items[index];
  return {
    collection: {
      ...collection,
      updatedAt: now,
      items: collection.items.filter((item) => item.id !== itemId),
    },
    removed,
    index,
  };
}

export function restoreReference(collection, item, index, now = new Date().toISOString()) {
  if (!isReferenceItem(item)) throw new Error('无法恢复无效的引用。');
  const key = referenceKey(item);
  const existing = collection.items.find((entry) => referenceKey(entry) === key);
  // A fresh, unedited capture of the same passage can be replaced by the original.
  // Do not discard a newer source or an annotation written after the removal.
  if (
    collection.items.some((entry) => entry.id === item.id) ||
    (existing &&
      (existing.quote !== item.quote ||
        existing.source.snapshotId !== item.source.snapshotId ||
        (existing.annotation && existing.annotation !== item.annotation)))
  )
    return { collection, restored: false };
  const items = collection.items.filter((entry) => entry !== existing);
  const target = Math.max(
    0,
    Math.min(Number.isInteger(index) ? index : items.length, items.length),
  );
  items.splice(target, 0, item);
  return { collection: { ...collection, updatedAt: now, items }, restored: true };
}

export function updateReferenceAnnotation(
  collection,
  itemId,
  annotation,
  now = new Date().toISOString(),
) {
  const value = normalizeNewlines(annotation);
  const index = collection.items.findIndex((item) => item.id === itemId);
  if (index < 0) throw new Error('未找到要批注的引用。');
  if (collection.items[index].annotation === value) return { collection, changed: false };
  const items = [...collection.items];
  items[index] = { ...items[index], annotation: value };
  return { collection: { ...collection, updatedAt: now, items }, changed: true };
}

export function renameReferenceCollection(collection, name, now = new Date().toISOString()) {
  const next = normalizeCollectionName(name);
  if (collection.name === next) return { collection, changed: false };
  return {
    collection: { ...collection, name: next, updatedAt: now },
    changed: true,
  };
}
