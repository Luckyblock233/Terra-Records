export function sitePath(path = '', base = import.meta.env?.BASE_URL ?? '/') {
  return `${base.replace(/\/$/, '')}/${path.replace(/^\//, '')}`;
}

export function operatorPageRoute(hash) {
  if (!hash) return { id: null, kind: null };
  const match = /^#([\w-]+)(?:\/(archive|modules|records|speech|recap))?$/.exec(hash);
  return match ? { id: match[1], kind: match[2] ?? null } : null;
}

export function operatorPagePath(id, kind, base) {
  const hash = id ? `#${encodeURIComponent(id)}${kind ? '/' + kind : ''}` : '';
  return sitePath('operators/', base) + hash;
}

export function legacyOperatorPath(hash, base) {
  if (hash === '#operators') return operatorPagePath(null, null, base);
  const prefix = '#operators/';
  if (!hash.startsWith(prefix)) return null;
  const route = operatorPageRoute('#' + hash.slice(prefix.length));
  return route ? operatorPagePath(route.id, route.kind, base) : null;
}

// Preserve links shared before the reader became an independent page.
export function legacyReaderPath(hash, base) {
  if (!hash || hash === '#home') return null;
  if (!/^#[\w-]+(?:\/\d+)?$/.test(hash)) return null;
  return sitePath('reader/', base) + (hash === '#reader' ? '' : hash);
}
