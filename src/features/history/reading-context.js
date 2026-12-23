import { resolveReadingPosition } from '../reader/reading-session.js';

// A copied URL has no browser entry. A restored entry can have a different selected
// paragraph from the one in the address bar (automatic scene selection during scrolling).
export function resolveVisit(chapters, hash, entry, saved) {
  const [id, line] = hash.slice(1).split('/');
  const sameEntry = entry?.chapterId === id && (!entry.entryHash || entry.entryHash === hash);
  const explicit = /^\d+$/.test(line ?? '');
  const temporary = sameEntry ? (entry.temporary ?? explicit) : explicit;
  if (sameEntry && entry.sourceHash !== chapters.find((c) => c.id === id)?.sha256)
    return { chapterId: id, index: null, temporary, restored: true, changed: true };
  return {
    ...resolveReadingPosition(chapters, hash, sameEntry ? entry : saved, null, {
      resumeEntry: sameEntry,
    }),
    ...(sameEntry && entry.filteredView && { filteredView: entry.filteredView }),
    temporary,
    restored: sameEntry,
  };
}

export function reachedEnd({ prose, temporary, atEnd, moved, next, selected, short }) {
  return Boolean(prose && !temporary && atEnd && (moved || selected || (short && next)));
}

// Only user input can turn a scroll into progress. Reflow, scrollIntoView, restoring a
// browser entry and the scene preview can all produce scroll events without reading.
export function observeReading(main, canRead) {
  let moved, selected, until, readInView;
  function reset() {
    readInView = false;
    moved = selected = false;
    until = 0;
  }
  function expectScroll() {
    if (!canRead()) return;
    until = performance.now() + 800;
  }
  main.addEventListener('wheel', expectScroll, { passive: true });
  main.addEventListener('touchmove', expectScroll, { passive: true });
  main.addEventListener('pointerdown', (event) => {
    if (event.target === main) expectScroll();
  });
  document.addEventListener('keydown', (event) => {
    if (!['PageDown', 'PageUp', 'Home', 'End', ' ', 'ArrowDown', 'ArrowUp'].includes(event.key))
      return;
    if (event.target.closest?.('input,select,textarea,button,a,summary,[contenteditable]')) return;
    expectScroll();
  });
  main.addEventListener(
    'scroll',
    () => {
      if (performance.now() > until || !canRead()) return;
      moved = true;
      until = performance.now() + 350;
    },
    { passive: true },
  );
  for (const name of ['resize', 'reader:beforeappearance', 'reader:viewchange'])
    window.addEventListener(name, reset);
  reset();
  return {
    reset,
    select() {
      if (canRead()) selected = true;
    },
    consume(atEnd, next = false) {
      const prose = canRead();
      readInView ||= prose && (moved || selected);
      const complete = reachedEnd({
        prose,
        atEnd,
        short: main.scrollHeight <= main.clientHeight + 1,
        moved: moved || (next && readInView),
        selected,
        next,
      });
      const active = moved || selected || complete;
      moved = selected = false;
      return { active, complete };
    },
  };
}
