const storyArtworkLabels = { image: '插图', background: '背景' };

export function storyImageCue(line) {
  const prop = line.raw?.prop;
  const kind = typeof prop === 'string' ? prop.toLowerCase() : '';
  if (kind !== 'image' && kind !== 'background') return null;
  const image = line.raw.attributes?.image;
  return {
    kind,
    ref: typeof image === 'string' ? image.trim() : '',
    index: line.index,
    pointer: line.pointer,
    sourceId: line.sourceId,
  };
}

export function createStoryArtworkResolver(source) {
  const root = `https://raw.githubusercontent.com/${source.repo}/${source.commit}/`;
  const folders = new Map();
  for (const [kind, directory] of Object.entries(source.directories)) {
    const exact = new Set(directory.files);
    const aliases = new Map();
    for (const file of exact) {
      const key = file.toLowerCase();
      aliases.set(key, aliases.has(key) ? null : file);
    }
    folders.set(kind, { path: directory.path, exact, aliases });
  }
  return ({ kind, ref }) => {
    const folder = folders.get(kind);
    if (!folder || !ref) return null;
    const name = ref + '.png';
    const file = folder.exact.has(name) ? name : folder.aliases.get(name.toLowerCase());
    return file ? root + folder.path + '/' + encodeURIComponent(file) : null;
  };
}

let artworkResolver;
export function loadStoryArtworkResolver() {
  // Vite serves the catalog as a JavaScript module in development.
  artworkResolver ??= import('../../../config/scene-source.json')
    .then(({ default: source }) => createStoryArtworkResolver(source))
    .catch((error) => {
      artworkResolver = undefined;
      throw error;
    });
  return artworkResolver;
}

export function storyArtworkDetails(cue, chapter, url) {
  return {
    ...cue,
    name: storyArtworkLabels[cue.kind],
    field: cue.kind === 'image' ? 'Image' : 'Background',
    member: chapter.member,
    url,
  };
}
