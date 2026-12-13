const normalize = (value) => value.normalize('NFKC').toLowerCase();

// Terms may match different fields, for example an event name and a chapter code.
export function directoryMatcher(query) {
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return () => true;
  return (...fields) => {
    const text = normalize(fields.join(' '));
    return terms.every((term) => text.includes(term));
  };
}
