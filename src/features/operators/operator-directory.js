import { directoryMatcher } from '../../lib/directory-search.js';

const collator = new Intl.Collator('zh-CN', { numeric: true, ignorePunctuation: true });

export function operatorMaterials(operator) {
  return [
    operator.hasArchive && '档案',
    operator.hasModules && '模组',
    operator.recordChapters?.length && '秘录',
  ].filter(Boolean);
}

export function selectOperators(
  operators,
  { query = '', sort = 'name', matches = () => true } = {},
) {
  const contains = directoryMatcher(query);
  return operators
    .filter(
      (op) =>
        matches(op) && contains(op.name, op.id, ...(op.names ?? []), ...(op.professions ?? [])),
    )
    .sort((a, b) => {
      if (sort === 'latest' || sort === 'earliest') {
        // Keep undated operators last in both directions, and break ties by name.
        if (a.releaseDate && b.releaseDate) {
          const date = a.releaseDate.localeCompare(b.releaseDate);
          if (date) return sort === 'latest' ? -date : date;
        } else if (a.releaseDate) return -1;
        else if (b.releaseDate) return 1;
      }
      const name = collator.compare(a.name, b.name);
      return (sort === 'name-desc' ? -name : name) || collator.compare(a.id, b.id);
    });
}
