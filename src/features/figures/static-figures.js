import figureSource from '../../../config/figure-source.json' with { type: 'json' };

const missingFigure = { status: 'missing', message: '固定资源快照中未找到精确对应的立绘。' };

export function portraitOperatorId(ref) {
  if (typeof ref !== 'string' || ref.trim() !== ref) return null;
  const match = /^(?:char|avg(?:new)?)_(\d+_[a-z0-9]+)(?:_[a-z0-9]+)*(?:#\d+)?(?:\$\d+)?$/i.exec(
    ref,
  );
  return match ? `char_${match[1].toLowerCase()}` : null;
}

export function createFigureCatalog(source, listing) {
  const [tree, ...files] = listing.trimEnd().split(/\r?\n/);
  if (tree !== source.directoryTree || !files.length) throw Error('立绘目录与资源快照不一致');
  const paths = new Map(files.map((file) => [file.toLowerCase(), file]));
  const root = `https://raw.githubusercontent.com/${source.repo}/${source.commit}/`;
  const ready = (ref, path) => ({
    status: 'ready',
    ref,
    url: root + `${source.directory}/${path}`.split('/').map(encodeURIComponent).join('/'),
  });
  function resolve(ref) {
    if (typeof ref !== 'string' || !ref) return missingFigure;
    const name = ref + '.png';
    const [base, expression] = ref.split('#', 2);
    const folder = base.split('$', 1)[0];
    const candidates = [name, `${folder}/${name}`];
    if (expression && !ref.includes('$')) {
      candidates.push(`${folder}/${folder.replace(/_[^_]*$/, '')}_${expression}.png`);
      candidates.push(`${folder}/${folder}_${expression}.png`);
    }
    if (!ref.includes('#')) candidates.push(`${folder}/${folder}.png`);
    const path = candidates.map((file) => paths.get(file.toLowerCase())).find(Boolean);
    return path ? ready(ref, path) : missingFigure;
  }

  function findOperatorPortrait(id) {
    const key = id.toLowerCase();
    const storyId = key.slice('char_'.length);
    for (const ref of [key, `${key}_1`, `avg_${storyId}_1#1$1`, `avgnew_${storyId}_1#1$1`]) {
      const figure = resolve(ref);
      if (figure.status === 'ready') return figure;
    }
    for (const path of files) {
      const ref = path.split('/').at(-1).slice(0, -4);
      if (portraitOperatorId(ref) === key) return ready(ref, path);
    }
    return missingFigure;
  }

  return { resolve, findOperatorPortrait };
}

let catalogPromise;
async function readFigurePaths() {
  const { default: url } = await import('../../../config/figure-paths.txt?url');
  const response = await fetch(url);
  if (!response.ok) throw Error('立绘目录暂不可用，请稍后重试');
  return response.text();
}

function loadFigureCatalog() {
  catalogPromise ??= readFigurePaths()
    .then((listing) => createFigureCatalog(figureSource, listing))
    .catch((error) => {
      catalogPromise = undefined;
      throw error;
    });
  return catalogPromise;
}

export async function resolveFigure(ref) {
  return (await loadFigureCatalog()).resolve(ref);
}

export async function resolveOperatorPortrait(id, forms) {
  const catalog = await loadFigureCatalog();
  for (const candidate of new Set([id, ...forms.map((form) => form.id)])) {
    const figure = catalog.findOperatorPortrait(candidate);
    if (figure.status === 'ready') return figure;
  }
  return missingFigure;
}
