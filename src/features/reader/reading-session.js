const readingPositionKey = (snapshotId) => 'terra-reading-position-' + snapshotId;

// Source indices stay independent of upstream sourceId and of the filtered DOM order.
export function stepReadingIndex(indices, current, direction) {
  if (!indices.length) return null;
  if (!Number.isInteger(current)) return indices[0];
  return direction > 0
    ? (indices.find((index) => index > current) ?? null)
    : (indices.findLast((index) => index < current) ?? null);
}

export function resolveReadingPosition(
  chapters,
  hash,
  saved,
  legacyId,
  { resumeEntry = false, useDefaultChapter = true } = {},
) {
  const lookup = new Map(chapters.map((ch) => [ch.id, ch]));
  const savedChapter = saved && lookup.get(saved.chapterId);
  const validSaved =
    savedChapter &&
    saved.sourceHash === savedChapter.sha256 &&
    (saved.index === null ||
      (Number.isInteger(saved.index) && saved.index >= 0 && saved.index < savedChapter.lineCount));
  const savedAnchor =
    validSaved &&
    (saved.anchorIndex === null ||
      (Number.isInteger(saved.anchorIndex) &&
        saved.anchorIndex >= 0 &&
        saved.anchorIndex < savedChapter.lineCount))
      ? {
          anchorIndex: saved.anchorIndex,
          ...(Number.isInteger(saved.anchorIndex) && Number.isFinite(saved.anchorOffset)
            ? { anchorOffset: saved.anchorOffset }
            : {}),
        }
      : {};
  const [hashId, hashLine] = hash.replace(/^#/, '').split('/');
  if (lookup.has(hashId)) {
    const meta = lookup.get(hashId);
    const sameChapter = validSaved && saved.chapterId === hashId;
    const savedOptions =
      resumeEntry && sameChapter && saved.entryHash === hash && saved.fromScroll
        ? { ...savedAnchor, fromScroll: true }
        : savedAnchor;
    const explicit = /^\d+$/.test(hashLine ?? '') ? Number(hashLine) : null;
    if (explicit !== null && Number.isSafeInteger(explicit) && explicit < meta.lineCount) {
      const resumeAnchor =
        resumeEntry &&
        sameChapter &&
        (saved.entryHash ? saved.entryHash === hash : saved.index === explicit);
      return {
        chapterId: hashId,
        index: resumeAnchor ? saved.index : explicit,
        ...(resumeAnchor ? savedOptions : {}),
      };
    }
    return {
      chapterId: hashId,
      index: sameChapter ? saved.index : null,
      ...(savedChapter?.id === hashId ? savedOptions : {}),
    };
  }
  if (validSaved) return { chapterId: saved.chapterId, index: saved.index, ...savedAnchor };
  if (lookup.has(legacyId)) return { chapterId: legacyId, index: null };
  const initial = useDefaultChapter
    ? (chapters.find((ch) => ch.type === 'MAINLINE')?.id ?? chapters[0]?.id)
    : undefined;
  return { chapterId: initial, index: null };
}

export function readReadingHistory(snapshotId, storage) {
  let last, previous;
  try {
    storage ??= globalThis.localStorage;
    // Older versions kept the last chapter separately from the paragraph position.
    last = storage.getItem(`terra-source-notes-${snapshotId}-last`);
    previous = JSON.parse(storage.getItem(readingPositionKey(snapshotId)) || 'null');
  } catch {
    // A chapter-only entry can still be used if the saved position is malformed.
  }
  return { last, previous };
}

function firstRowAfter(rows, edge) {
  let low = 0;
  let high = rows.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (rows[middle].getBoundingClientRect().bottom <= edge) low = middle + 1;
    else high = middle;
  }
  return low;
}

function readingIndexAt(rows, edge) {
  if (!rows.length) return null;
  const index = Math.min(firstRowAfter(rows, edge), rows.length - 1);
  return Number(rows[index].dataset.readingIndex);
}

export function readingRowFits(row, viewport, floatingWindow) {
  return (
    row.top >= viewport.top &&
    row.bottom <= viewport.bottom &&
    row.left >= viewport.left &&
    row.right <= viewport.right &&
    !(
      floatingWindow &&
      row.top < floatingWindow.bottom &&
      row.bottom > floatingWindow.top &&
      row.left < floatingWindow.right &&
      row.right > floatingWindow.left
    )
  );
}

export function firstFullyVisibleReadingIndex(rows, viewport, floatingWindow) {
  for (let i = firstRowAfter(rows, viewport.top); i < rows.length; i++) {
    const row = rows[i];
    const bounds = row.getBoundingClientRect();
    if (bounds.bottom > viewport.bottom) break;
    if (readingRowFits(bounds, viewport, floatingWindow)) return Number(row.dataset.readingIndex);
  }
  return null;
}

// A selected sentence should keep its place within the readable part of the screen.
// A plain scroll anchor instead keeps the cut through the first visible line.
export function readingLayoutOffset(offset, oldSpace, newSpace) {
  if (newSpace < 0) return Math.max(newSpace, Math.min(offset, 0));
  if (oldSpace <= 0) return 0;
  return Math.round(Math.max(0, Math.min(1, offset / oldSpace)) * newSpace);
}

export function initReadingLayout(main, getSelection) {
  const tools = document.getElementById('readerTools');
  const dock = tools.querySelector('.readerDock');
  const locator = dock.querySelector('.readerLocator');

  function viewport() {
    const { top, bottom, left, right } = main.getBoundingClientRect();
    let edge = Math.max(top, dock.getBoundingClientRect().bottom);
    // The mobile breadcrumb extends below its zero-height dock.
    if (tools.hasAttribute('data-chapter-scrolled'))
      edge = Math.max(edge, locator.getBoundingClientRect().bottom);
    return { top: edge, bottom, left, right };
  }

  function capture() {
    const { scrollTop } = main;
    const { line, fromScroll } = getSelection();
    // At chapter start keep the cover visible, even when the scene chose a speaker.
    if (!scrollTop && (!line || fromScroll)) return { scrollTop };
    const { top, bottom } = viewport();
    const selected = line && document.getElementById('line-' + line.index);
    const rect = selected?.getBoundingClientRect();
    if (rect && rect.bottom > top && rect.top < bottom) {
      return { row: selected, offset: rect.top - top, space: bottom - top - rect.height };
    }
    // A selection left behind while scrolling must not pull the reader back.
    if (!scrollTop) return { scrollTop };
    const rows = main.querySelectorAll('#content .line');
    const row = rows[firstRowAfter(rows, top)];
    return row ? { row, offset: row.getBoundingClientRect().top - top } : { scrollTop };
  }

  function restore(position) {
    if (!position) return;
    if (position.row?.isConnected) {
      const { top, bottom } = viewport();
      const rect = position.row.getBoundingClientRect();
      let offset = position.offset;
      if (position.space !== undefined) {
        const space = bottom - top - rect.height;
        offset = readingLayoutOffset(offset, position.space, space);
        // Rounding scrollTop to a device pixel must not clip the selected row.
        if (space >= 2) offset = Math.max(1, Math.min(space - 1, offset));
      }
      main.scrollTop += rect.top - top - offset;
    } else if ('scrollTop' in position) main.scrollTop = position.scrollTop;
  }

  function change(update) {
    const position = capture();
    window.dispatchEvent(new Event('reader:layoutchange'));
    update();
    restore(position);
  }
  return { viewport, capture, restore, change };
}

function readingTextRects(part) {
  const document = part.ownerDocument;
  const range = document.createRange();
  const walker = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
  const rects = [];
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    range.selectNodeContents(text);
    for (const rect of range.getClientRects()) {
      if (rect.width > 0 && rect.height > 0) rects.push(rect);
    }
  }
  return rects;
}

export function dockedReadingLineCrops(rows, edge, textRects = readingTextRects) {
  const row = rows[firstRowAfter(rows, edge)];
  if (!row?.matches('.line') || row.getBoundingClientRect().top >= edge) return [];

  const crops = [];
  // Speaker and dialogue can have different line heights, so clip their text separately.
  for (const part of row.children) {
    const { top, bottom } = part.getBoundingClientRect();
    if (top >= edge || bottom <= edge) continue;
    let clipBottom = edge;
    for (const rect of textRects(part).sort((a, b) => a.top - b.top)) {
      if (rect.top >= clipBottom) break;
      clipBottom = Math.max(clipBottom, rect.bottom);
    }
    if (clipBottom > edge) crops.push({ part, inset: clipBottom - top });
  }
  return crops;
}

export function initReadingProgress({ isProse, isTracking, saveAnchor }) {
  const main = document.querySelector('#readerView main');
  const progress = document.getElementById('readingProgress');
  const bar = document.getElementById('readingProgressBar');
  const label = document.getElementById('readingProgressLabel');
  let rows = [];
  let timer;
  let frame;

  function visibleEdge() {
    return main.getBoundingClientRect().top;
  }

  // The last sentence can already be visible while there is still blank padding below it.
  // Use its actual edge so text size, docked artwork and mobile layout are all accounted for.
  function atTextEnd() {
    const last = rows[rows.length - 1];
    return Boolean(
      last && last.getBoundingClientRect().bottom <= main.getBoundingClientRect().bottom + 1,
    );
  }

  function percentage(atEnd = atTextEnd()) {
    const max = main.scrollHeight - main.clientHeight;
    if (atEnd || max <= 1) return 100;
    return Math.min(99, Math.max(0, Math.round((100 * main.scrollTop) / max)));
  }

  function updateProgress() {
    const percent = percentage();
    bar.value = percent;
    label.textContent = `${percent}%`;
  }

  function visibleIndex() {
    return readingIndexAt(rows, visibleEdge());
  }

  function fullyVisibleIndex(viewport, floatingWindow) {
    return firstFullyVisibleReadingIndex(rows, viewport, floatingWindow);
  }

  function flush(options = {}) {
    clearTimeout(timer);
    timer = undefined;
    if (!rows.length || !isTracking()) return;
    const atEnd = atTextEnd();
    const progressOptions = { ...options, atEnd };
    if (main.scrollTop < 1) return saveAnchor(null, null, percentage(atEnd), progressOptions);
    const index = visibleIndex();
    const row = document.getElementById(`line-${index}`);
    return saveAnchor(
      index,
      row.getBoundingClientRect().top - visibleEdge(),
      percentage(atEnd),
      progressOptions,
    );
  }

  function refresh() {
    clearTimeout(timer);
    timer = undefined;
    rows = main.querySelectorAll('#content [data-reading-index]');
    progress.hidden = !rows.length || !isProse();
    if (!progress.hidden) updateProgress();
  }

  function restore(anchorIndex, anchorOffset = 0) {
    if (anchorIndex === null) main.scrollTop = 0;
    else if (Number.isInteger(anchorIndex)) {
      const row = document.getElementById(`line-${anchorIndex}`);
      if (row?.matches('[data-reading-index]'))
        main.scrollTop += row.getBoundingClientRect().top - visibleEdge() - anchorOffset;
    }
    if (!progress.hidden) updateProgress();
  }

  main.addEventListener(
    'scroll',
    () => {
      if (!rows.length || !isTracking()) return;
      if (frame === undefined)
        frame = requestAnimationFrame(() => {
          frame = undefined;
          if (!progress.hidden && isTracking()) updateProgress();
        });
      clearTimeout(timer);
      timer = setTimeout(flush, 140);
    },
    { passive: true },
  );
  for (const event of ['resize', 'reader:appearance', 'reader:layoutchange'])
    window.addEventListener(event, () => {
      if (rows.length && isTracking()) requestAnimationFrame(updateProgress);
    });
  window.addEventListener('pagehide', () => flush());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flush();
  });
  return { refresh, restore, flush, visibleIndex, fullyVisibleIndex };
}

export function initPlayerName(input, onChange) {
  const key = 'terra-reader-player-name-v1';
  const width = (character) => (character.codePointAt(0) <= 0x7f ? 1 : 2);
  function limit(value, remaining = input.maxLength) {
    let name = '';
    for (const character of value) {
      remaining -= width(character);
      if (remaining < 0) break;
      name += character;
    }
    return name;
  }
  function restore() {
    try {
      input.value = limit(localStorage.getItem(key) ?? '');
    } catch {
      // Keep the current name when storage is blocked.
    }
  }
  restore();
  function update(event) {
    if (event.isComposing) return;
    // Reserve space for the existing text after the caret when editing in the middle.
    const caret = input.selectionEnd ?? input.value.length;
    const suffix = limit(input.value.slice(caret));
    let remaining = input.maxLength;
    for (const character of suffix) remaining -= width(character);
    const prefix = limit(input.value.slice(0, caret), remaining);
    if (input.value !== prefix + suffix) {
      input.value = prefix + suffix;
      input.setSelectionRange(prefix.length, prefix.length);
    }
    const name = input.value.trim();
    onChange(name);
    try {
      if (name) localStorage.setItem(key, name);
      else localStorage.removeItem(key);
    } catch {
      // The name still applies for this reading session.
    }
  }
  input.addEventListener('input', update);
  input.addEventListener('compositionend', update);
  function syncName() {
    const previous = input.value;
    restore();
    if (input.value !== previous) onChange(input.value.trim());
  }
  window.addEventListener('storage', (event) => {
    if (event.key === key && !document.getElementById('recordReader')?.open) syncName();
  });
  window.addEventListener('reader:recordclosed', syncName);
}

export function initReadingSession({
  layout,
  getSelected,
  selectLine,
  onPlayerNameChange,
  isLoading,
  notify,
  record,
}) {
  const storyPanelKey = 'terra-reader-panels-v1';
  const panelStorageKey = record ? 'terra-record-reader-panels-v1' : storyPanelKey;
  const panelPrefs = {};
  try {
    const saved = JSON.parse(
      localStorage.getItem(panelStorageKey) || localStorage.getItem(storyPanelKey) || '{}',
    );
    for (const key of ['toolsHidden', 'railCollapsed']) {
      if (typeof saved?.[key] === 'boolean') panelPrefs[key] = saved[key];
    }
  } catch {
    // Use the normal defaults when browser storage is unavailable or invalid.
  }
  function savePanelPreference(key, hidden) {
    panelPrefs[key] = hidden;
    try {
      localStorage.setItem(panelStorageKey, JSON.stringify(panelPrefs));
    } catch {
      // Hiding and restoring panels still works without persistent storage.
    }
  }
  const main = document.querySelector('main');
  const tools = document.getElementById('readerTools');
  new IntersectionObserver(
    ([{ boundingClientRect, isIntersecting, rootBounds }]) => {
      const scrolled =
        !isIntersecting && rootBounds?.height > 0 && boundingClientRect.bottom <= rootBounds.top;
      if (scrolled === tools.hasAttribute('data-chapter-scrolled')) return;
      tools.toggleAttribute('data-chapter-scrolled', scrolled);
      window.dispatchEvent(new Event('reader:layoutchange'));
    },
    { root: main },
  ).observe(main.querySelector('.readerCover'));
  const toolsToggle = document.getElementById('readerToolsToggle');
  const toolsShow = document.getElementById('readerToolsShow');
  const focusToggle = document.getElementById('readerFocusToggle');
  const focusHome = focusToggle.parentElement;
  const focusFallback = document.getElementById('readerDisplayHeading');
  const { change: changeReaderLayout, capture: capturePosition, restore: restorePosition } = layout;
  const find = document.getElementById('find');
  const findPanel = document.getElementById('readerFindPanel');
  const findToggle = document.getElementById('readerFindToggle');
  function setFindOpen(open) {
    findPanel.hidden = !open;
    findToggle.setAttribute('aria-expanded', String(open));
  }
  function closeFind(restoreFocus = true) {
    if (findPanel.hidden) return;
    changeReaderLayout(() => setFindOpen(false));
    if (restoreFocus) (railTools.hidden ? railToggle : findToggle).focus({ preventScroll: true });
  }
  findToggle.onclick = () => {
    if (narrow.matches) setRailCollapsed(true);
    if (!findPanel.hidden) return closeFind();
    changeReaderLayout(() => setFindOpen(true));
    find.focus({ preventScroll: true });
  };
  document.getElementById('readerFindClose').onclick = () => closeFind();

  function setToolsHidden(hidden) {
    tools.hidden = hidden;
    toolsToggle.hidden = hidden;
    toolsShow.hidden = !hidden;
    (hidden ? focusFallback : focusHome).prepend(focusToggle);
    if (hidden) setFindOpen(false);
  }
  setToolsHidden(panelPrefs.toolsHidden ?? false);
  toolsToggle.onclick = toolsShow.onclick = () => {
    changeReaderLayout(() => setToolsHidden(!tools.hidden));
    savePanelPreference('toolsHidden', tools.hidden);
    (tools.hidden ? toolsShow : toolsToggle).focus({ preventScroll: true });
  };
  let anchor;
  initPlayerName(document.getElementById('playerName'), (name) =>
    changeReaderLayout(() => onPlayerNameChange(name)),
  );
  window.addEventListener('reader:beforeappearance', () => {
    anchor = capturePosition();
  });
  const view = document.getElementById('readerView');
  const rail = document.getElementById('readerRail');
  const railTools = document.getElementById('readerRailTools');
  const railToggle = document.getElementById('readerRailToggle');
  const catalog = document.getElementById('catalogToggle');
  const mobileBar = document.getElementById('mobileReaderBar');
  const siteHome = document.getElementById('readerSiteHome');
  const siteMobileHome = document.getElementById('readerSiteMobileHome');
  const siteToggle = document.getElementById('readerSiteToggle');
  const siteNav = document.getElementById('readerSiteNav');
  const firstSiteLink = document.getElementById('readerSiteSearch');
  const movableControls = [
    catalog ?? document.getElementById('recordReaderBack'),
    document.getElementById('readerPaging'),
    railToggle,
  ].map((control) => ({ control, home: control.parentElement }));
  const narrow = matchMedia('(max-width: 850px)');
  function setFocusMode(active) {
    changeReaderLayout(() => {
      closeSiteNav();
      if (narrow.matches) setRailCollapsed(true);
      view.toggleAttribute('data-focus-mode', active);
      // Leave the user's toolbar and sidebar preferences untouched.
      const parent = active ? view : tools.hidden ? focusFallback : focusHome;
      parent.prepend(focusToggle);
      focusToggle.setAttribute('aria-pressed', String(active));
      focusToggle.title = active ? '退出专注阅读（Esc）' : '专注阅读';
    });
    (focusToggle.getClientRects().length ? focusToggle : railToggle).focus({ preventScroll: true });
  }
  focusToggle.onclick = () => setFocusMode(!view.hasAttribute('data-focus-mode'));
  function closeSiteNav(restoreFocus = false) {
    if (narrow.matches || siteNav.hidden) return false;
    siteNav.hidden = true;
    siteToggle.setAttribute('aria-expanded', 'false');
    if (restoreFocus) siteToggle.focus({ preventScroll: true });
    return true;
  }
  function setRailCollapsed(collapsed) {
    const restoreFocus = collapsed && railTools.contains(document.activeElement);
    view.dataset.rail = collapsed ? 'collapsed' : 'expanded';
    railTools.hidden = collapsed;
    const label = `${collapsed ? '展开' : '收起'}${narrow.matches ? '阅读工具' : '侧栏'}`;
    railToggle.setAttribute('aria-label', label);
    railToggle.setAttribute('aria-expanded', String(!collapsed));
    railToggle.title = label;
    if (restoreFocus) railToggle.focus({ preventScroll: true });
  }
  function syncToolLocations() {
    const focused = document.activeElement;
    const wasMovable = movableControls.some(({ control }) => control.contains(focused));
    const wasSiteControl = siteHome.contains(focused) || siteNav.contains(focused);
    for (const { control, home } of movableControls) {
      const destination = narrow.matches ? mobileBar : home;
      if (control.parentElement !== destination) destination.append(control);
    }
    const siteDestination = narrow.matches ? siteMobileHome : siteHome;
    if (siteNav.parentElement !== siteDestination) siteDestination.append(siteNav);
    siteNav.hidden = !narrow.matches;
    siteToggle.setAttribute('aria-expanded', 'false');
    mobileBar.hidden = !narrow.matches;
    setRailCollapsed(narrow.matches || panelPrefs.railCollapsed === true);
    if (wasSiteControl) (narrow.matches ? railToggle : siteToggle).focus({ preventScroll: true });
    else if (wasMovable && focused.getClientRects().length) focused.focus({ preventScroll: true });
  }
  syncToolLocations();
  narrow.addEventListener('change', syncToolLocations);
  function closeMobileTools() {
    setRailCollapsed(true);
    railToggle.focus({ preventScroll: true });
  }
  document.getElementById('readerRailClose').onclick = closeMobileTools;
  railToggle.onclick = () => {
    const collapsed = !railTools.hidden;
    if (narrow.matches) {
      setRailCollapsed(collapsed);
      if (!collapsed) {
        railTools.scrollTop = 0;
        firstSiteLink.focus({ preventScroll: true });
      }
      return;
    }
    changeReaderLayout(() => setRailCollapsed(collapsed));
    savePanelPreference('railCollapsed', collapsed);
  };
  siteToggle.onclick = () => {
    if (closeSiteNav(true)) return;
    siteNav.hidden = false;
    siteToggle.setAttribute('aria-expanded', 'true');
    firstSiteLink.focus({ preventScroll: true });
  };
  siteHome.addEventListener('focusout', (event) => {
    if (!siteHome.contains(event.relatedTarget)) closeSiteNav();
  });
  siteNav.addEventListener('click', (event) => {
    if (!event.target.closest('a, [data-open-history]')) return;
    if (narrow.matches) setRailCollapsed(true);
    else closeSiteNav();
  });
  window.addEventListener('reader:viewchange', () => {
    closeSiteNav();
    closeFind(false);
    if (narrow.matches) setRailCollapsed(true);
  });
  catalog?.addEventListener('click', () => closeSiteNav());
  document.getElementById('storySceneToggle').addEventListener('click', () => {
    if (narrow.matches) setRailCollapsed(true);
  });

  window.addEventListener('reader:appearance', async () => {
    const position = anchor;
    restorePosition(position);
    // A downloaded face can rewrap earlier lines after the fallback layout.
    if (position?.row && document.fonts?.status === 'loading') {
      const top = main.scrollTop;
      await document.fonts.ready;
      if (position !== anchor) return;
      if (position.row.isConnected && main.scrollTop === top) restorePosition(position);
    }
    anchor = null;
  });
  function dismissOutsideRail(event) {
    if (document.querySelector('dialog[open]')) return;
    if (!(event.target instanceof Element)) return;
    if (!siteHome.contains(event.target)) closeSiteNav();
    if (
      narrow.matches &&
      !railTools.hidden &&
      !rail.contains(event.target) &&
      !railToggle.contains(event.target)
    )
      setRailCollapsed(true);
  }
  document.addEventListener('pointerdown', dismissOutsideRail);
  document.addEventListener('focusin', dismissOutsideRail);
  document.addEventListener('keydown', (event) => {
    if (
      event.key !== 'Escape' ||
      event.isComposing ||
      event.defaultPrevented ||
      document.querySelector('dialog[open]')
    )
      return;
    if (closeSiteNav(true)) {
      event.preventDefault();
      return;
    }
    if (view.hasAttribute('data-focus-mode')) setFocusMode(false);
    else if (narrow.matches && !railTools.hidden) closeMobileTools();
    else if (!findPanel.hidden) closeFind();
    else return;
    event.preventDefault();
  });
  document.addEventListener('keydown', (event) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return;
    if (document.querySelector('dialog[open]')) return;
    const target = event.target;
    const editing =
      target instanceof Element &&
      target.closest(
        'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]',
      );
    if (editing) return;
    if (!['ArrowUp', 'ArrowDown'].includes(event.key) || isLoading()) return;
    if (
      target !== focusToggle &&
      target instanceof Element &&
      target.closest('button,a,summary,[role="button"]')
    )
      return;
    const rows = document.querySelectorAll('#content .line[data-reading-index]');
    if (!rows.length) return; // Source JSON and an empty filter keep normal browser keys.
    const indices = Array.from(rows, (row) => Number(row.dataset.readingIndex));
    const index = stepReadingIndex(
      indices,
      getSelected()?.index,
      event.key === 'ArrowDown' ? 1 : -1,
    );
    event.preventDefault();
    if (index === null) {
      notify(event.key === 'ArrowDown' ? '已到当前可见文本的最后一段' : '已到当前可见文本的第一段');
      return;
    }
    const row = document.getElementById('line-' + index);
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    selectLine(index);
  });
}
