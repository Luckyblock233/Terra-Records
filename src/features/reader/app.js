import { browserEntry, rememberDeparture } from '../history/pending.js';
import { openHistory } from '../history/history-store.js';
import { initHistoryDialog } from '../history/history-dialog.js';
import { observeReading, resolveVisit } from '../history/reading-context.js';
import { readChapter, readData } from '../../lib/static-data.js';
import { initReaderNavigation, showView } from './navigation.js';
import { createCharacterMatcher } from './character-mentions.js';
import { initChapterCatalog } from '../catalog/chapter-catalog.js';
import { initCorpusSearch } from '../search/corpus-search.js';
import { initOperatorLibrary } from '../operators/operator-library.js';
import { legacyOperatorPath, operatorPagePath, sitePath } from '../../lib/routes.js';
import { initFigureViewer } from '../figures/figure-viewer.js';
import { initRecordReader } from '../operators/record-reader.js';
import {
  RECORD_READER_READY,
  RECORD_READER_RETURN,
  operatorRecordParts,
  recordReaderRequest,
} from '../operators/operator-records.js';
import { initReaderScenePreview } from '../scenes/scene-preview.js';
import { getReferenceCollections } from '../references/references-dialog.js';
import { createStoryReference } from '../references/sources.js';
import { createIcon, make } from '../../lib/ui-controls.js';
import {
  appendStoryText,
  createStoryLine,
  hasStoryContent,
  nicknameTag,
  plainStoryText as plain,
  storyChoiceDestination,
  storyChoices,
  storyLineText,
} from './story-prose.js';
import {
  initReadingLayout,
  initReadingProgress,
  initReadingSession,
  resolveReadingPosition,
} from './reading-session.js';
const $ = (id) => document.getElementById(id);
const workspace = $('readerView');
const readingMain = workspace.querySelector('main');
const recordRequest = workspace.hasAttribute('data-record-reader')
  ? recordReaderRequest(location.hash)
  : null;
let catalog,
  findCharacterMentions,
  current,
  selected,
  selectedByScroll = false,
  request = 0;
const byId = new Map();
const eventsById = new Map();
const chaptersByEvent = new Map();
const recordOwners = new Map();
let recordOwner;
let recordParts = [];
let sceneChapter;
let loadingChapter = false;
let searchHighlight = '';
let applySearch;
let searchReturn;
let readerReturn;
let resumePosition = null;
let readingHistory;
let historyPromise;
let temporary = false;
let warned = false;
let visitId;
function updateReadingContext() {
  $('backToRecap').hidden = !temporary || !history.state?.recapReturn || recordRequest;
  $('readingContext').hidden = !temporary && $('backToSearch').hidden && $('backToRecap').hidden;
  $('readingContextLabel').textContent = temporary ? '临时查阅' : '';
  $('adoptReadingPosition').hidden = !temporary;
}
async function adoptReading() {
  if (!current || !temporary || loadingChapter) return;
  if (!isProse()) clearFilters();
  temporary = false;
  activity.reset();
  const visit = visitId;
  const saved = await readingProgress.flush({ force: true });
  if (visitId !== visit) return;
  temporary = !saved;
  updateReadingContext();
  rememberReaderEntry();
  if (saved) toast(readingHistory.warning || '已设为阅读进度');
}
$('adoptReadingPosition').onclick = adoptReading;
function updateSearchHighlight() {
  $('searchHighlightBar').hidden = !searchHighlight;
  $('searchHighlightLabel').textContent = searchHighlight
    ? `全库检索定位：${searchHighlight} · 仅高亮，保留完整上下文`
    : '';
}
function toast(s) {
  $('toast').textContent = s;
  $('toast').style.display = 'block';
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => ($('toast').style.display = 'none'), 3000);
}
function openCharacter(target, trigger) {
  operatorLibrary.show({ ...target, kind: 'recap' }, trigger);
}
function renderContent() {
  if (!current) return;
  updateSearchHighlight();
  const root = $('content'),
    mode = $('mode').value,
    playerName = $('playerName').value.trim(),
    q = $('find').value.trim(),
    needle = q.toLocaleLowerCase(),
    speaker = $('speaker').value,
    highlightQuery = q || searchHighlight;
  const nextScene = recordRequest && mode === 'raw' ? null : current;
  if (nextScene !== sceneChapter) {
    sceneChapter = nextScene;
    scenePreview.setChapter(nextScene);
  }
  if (recordRequest) {
    const hideSpeaker = mode === 'raw' || !current.meta.speakers.length;
    $('speaker').hidden = hideSpeaker;
    $('speakerLabel').hidden = hideSpeaker;
  }
  const filterStatus = [
    q && `匹配「${q}」的段落`,
    speaker && `发言标签「${speaker}」`,
    mode === 'all' && '含脚本指令',
    mode === 'raw' && '源 JSON',
  ].filter(Boolean);
  $('clearFilters').disabled = !filterStatus.length;
  $('readerFindToggle').toggleAttribute('data-query-active', Boolean(q));
  $('readerFilterBar').hidden = !filterStatus.length;
  $('filterStatus').textContent = filterStatus.join(' · ');
  root.replaceChildren();
  if (mode === 'raw') {
    root.append(make('pre', '', JSON.stringify(current.raw, null, 2)));
    readingProgress.refresh();
    scenePreview.refresh();
    return;
  }
  let count = 0;
  const findMentions = (text) => findCharacterMentions(text, current.meta.speakers);
  function matchesQuery(source) {
    if (source.toLocaleLowerCase().includes(needle)) return true;
    if (!playerName || !source.includes(nicknameTag)) return false;
    return source.split(nicknameTag).join(playerName).toLocaleLowerCase().includes(needle);
  }
  for (const l of current.lines) {
    if (mode === 'read' && !hasStoryContent(l)) continue;
    if (speaker && l.speaker !== speaker) continue;
    const text = storyLineText(l);
    if (needle && !matchesQuery(l.speaker + ' ' + text)) continue;
    count++;
    const row = createStoryLine(l, {
      text: l.kind === 'choice' && !l.text && mode === 'read' && !highlightQuery ? null : text,
      keyword: highlightQuery,
      playerName,
      openSpeaker: (label) =>
        openCharacter({ speaker: l.speaker, line: l, chapter: current }, label),
      findMentions,
      openMention: openCharacter,
      openReference: recordRequest
        ? undefined
        : () => {
            void getReferenceCollections().capture(
              createStoryReference({ catalog, chapter: current, line: l }),
            );
          },
    });
    if (selected?.index === l.index) row.classList.add('selected');
    row.id = 'line-' + l.index;
    row.tabIndex = 0;
    if (l.kind === 'choice') {
      for (const { label, target } of storyChoices(l)) {
        const destination = storyChoiceDestination(current, target);
        const option = plain(label) || '选项';
        const labelText = mode === 'all' && target ? `${option} · ${target}` : option;
        const caption = make('span');
        appendStoryText(caption, labelText, { playerName });
        if (recordRequest && !destination) {
          caption.className = 'readingChoiceText';
          row.append(caption);
          continue;
        }
        const button = make('button', 'uiButton');
        button.type = 'button';
        if (!destination) button.setAttribute('aria-description', '此选项无法跳转');
        button.append(caption, createIcon(destination ? 'arrow-right' : 'file-text'));
        button.onclick = (event) => {
          event.stopPropagation();
          if (current.meta.optionTrace === false) return toast('上游 OPTIONTRACE=false，仅供查看');
          if (!destination) return toast('上游未提供可用目标');
          jump(destination.index);
        };
        row.append(button);
      }
    }
    row.onclick = () => selectLine(l.index);
    row.onkeydown = (e) => {
      if (e.target !== row) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectLine(l.index);
      }
    };
    root.append(row);
  }
  if (!count) root.append(make('div', 'empty', '当前条件下没有段落。可清除筛选。'));
  readingProgress.refresh();
  scenePreview.refresh();
}
function selectLine(index, { preserveLocation = false, fromScroll = false } = {}) {
  const line = index === null ? null : current.lines[index];
  if (!line && !(fromScroll && index === null)) return null;
  const previousRow = selected && $('line-' + selected.index);
  const row = line && $('line-' + index);
  previousRow?.classList.remove('selected');
  selected = line;
  selectedByScroll = Boolean(line && fromScroll);
  row?.classList.add('selected');
  if (fromScroll) return selected;
  if (!recordRequest && !preserveLocation)
    history.replaceState(history.state, '', `${location.pathname}#${current.meta.id}/${index}`);
  scenePreview.refresh();
  if (!loadingChapter && isProse()) {
    activity.select();
    readingProgress.flush();
  }
}
function jump(index, selectionOptions) {
  if (!current || !Number.isInteger(index) || index < 0 || index >= current.lines.length) return;
  $('speaker').value = '';
  $('find').value = '';
  if ($('mode').value === 'raw') $('mode').value = 'all';
  const target = current.lines[index];
  if (target && !hasStoryContent(target)) $('mode').value = 'all';
  renderContent();
  $('line-' + index)?.scrollIntoView({ block: 'center', behavior: 'instant' });
  selectLine(index, selectionOptions);
}
function renderChapterNotes({ meta, brief, summary }) {
  const intro = plain(brief).trim();
  $('brief').hidden = !intro;
  $('brief').open = false;
  $('briefText').textContent = intro;

  const synopsis =
    typeof summary === 'string' ? summary.trim() : summary && JSON.stringify(summary);
  $('storySummary').hidden = !synopsis;
  $('storySummary').open = false;
  $('summaryText').textContent = synopsis ?? '';

  const unreliable = meta.optionTrace === false;
  $('notice').hidden = !meta.hasChoices && !unreliable;
  $('notice').open = false;
  $('noticeTitle').textContent = unreliable ? '分支跳转不可靠' : '分支说明';
  $('noticeDetail').textContent = unreliable
    ? '上游标记 OPTIONTRACE=false，已停用分支跳转。请在源 JSON 中核对。'
    : '本篇含分支选项，全部分支按原文件顺序展示，点击选项可跳转。';
}
function renderChapterContext(meta) {
  const siblings = recordRequest ? recordParts : chaptersByEvent.get(meta.eventId);
  const position = siblings.findIndex(({ id }) => id === meta.id);
  const event = recordOwner?.name ?? (eventsById.get(meta.eventId)?.name || '其他剧情');
  $('title').textContent = meta.title;
  const code = $('breadcrumbCode');
  code.hidden = !meta.code;
  code.textContent = meta.code ?? '';
  $('breadcrumbTitle').textContent = meta.title;
  const phase = $('breadcrumbPhase');
  phase.hidden = meta.tag !== '行动前' && meta.tag !== '行动后';
  phase.textContent = phase.hidden ? '' : meta.tag;
  $('chapterEvent').textContent = event;

  const currentTitle = $('railCurrentTitle');
  currentTitle.textContent = meta.title;
  $('railGroupName').textContent = [event, meta.code, meta.tag].filter(Boolean).join(' · ');
  $('railChapterPosition').textContent = `${position + 1} / ${siblings.length}`;
  $('railChapterProgress').max = siblings.length;
  $('railChapterProgress').value = position + 1;
  if (!recordRequest) {
    $('railGroupCatalog').disabled = false;
    $('railGroupCatalog').title = `查看「${event}」完整目录`;
  }
  $('railContext').hidden = false;

  for (const [control, chapter] of [
    ['prev', siblings[position - 1]],
    ['next', siblings[position + 1]],
  ]) {
    const button = $(control);
    button.disabled = !chapter;
    if (recordRequest) button.hidden = !chapter;
    button.title = chapter?.title ?? '';
    button.onclick = chapter
      ? () => {
          if (control === 'next') readingProgress.flush({ next: true });
          navigate(chapter.id);
        }
      : null;
  }
  if (recordRequest) $('readerPaging').hidden = $('prev').hidden && $('next').hidden;
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const heading = $('readerCoverHeading');
    for (const animation of heading.getAnimations()) animation.cancel();
    heading.animate(
      [
        { opacity: 0, transform: 'translateY(7px)' },
        { opacity: 1, transform: 'none' },
      ],
      {
        duration: 220,
        easing: 'ease-out',
      },
    );
  }
}
async function navigate(
  id,
  index,
  {
    keyword = '',
    fromSearch = false,
    temporary: lookup = false,
    restored = false,
    changed = false,
    fromRecap = false,
    filteredView,
    anchorIndex,
    anchorOffset,
    preserveLocation = false,
    fromScroll = false,
  } = {},
) {
  if (!byId.has(id)) return;
  if (recordRequest && !recordParts.some((chapter) => chapter.id === id)) {
    window.open(
      sitePath(`reader/#${id}${Number.isInteger(index) ? `/${index}` : ''}`),
      '_blank',
      'noopener',
    );
    return;
  }
  if (openRecordChapter(id, index, { keyword })) return;
  readingProgress.flush();
  showView('reader');

  const version = ++request;
  loadingChapter = true;
  try {
    const c = await readChapter(id);
    if (version !== request) return;
    if (c.meta.id !== id || c.meta.sha256 !== byId.get(id).sha256)
      throw Error('剧情数据已更新，请刷新页面后重试。');
    current = c;
    visitId = performance.timeOrigin + ':' + version;
    temporary = lookup;
    activity.reset();
    $('backToSearch').hidden = !fromSearch;
    if (!recordRequest && !preserveLocation && !fromSearch && !fromRecap && !restored)
      history.replaceState(null, '');
    updateReadingContext();
    if (!recordRequest) $('mode').value = 'read';
    selected = null;
    selectedByScroll = false;
    resumePosition = { chapterId: id, index: null };
    searchHighlight = typeof keyword === 'string' ? keyword.trim() : '';
    $('speaker').replaceChildren(make('option', '', '全部说话人'));
    $('speaker').firstChild.value = '';
    for (const s of c.meta.speakers) {
      const o = make('option', '', s);
      o.value = s;
      $('speaker').append(o);
    }
    $('find').value = '';
    renderChapterContext(c.meta);
    renderChapterNotes(c);
    if (filteredView) {
      // Filtered selections belong to this browser entry, separate from the prose anchor.
      resumePosition = { chapterId: id, index, anchorIndex, anchorOffset };
      $('mode').value = filteredView.mode;
      $('speaker').value = filteredView.speaker;
      $('find').value = filteredView.find;
      selected = c.lines[filteredView.index] ?? null;
      selectedByScroll = filteredView.fromScroll;
      renderContent();
    } else if (Number.isInteger(index) && index >= 0 && index < c.lines.length)
      jump(index, { preserveLocation, fromScroll });
    else {
      renderContent();
      readingMain.scrollTop = 0;
      if (!recordRequest && !preserveLocation)
        history.replaceState(null, '', location.pathname + '#' + id);
    }
    if ((filteredView || Number.isInteger(anchorIndex)) && document.fonts?.status === 'loading') {
      await document.fonts.ready;
      if (version !== request) return;
    }
    if (filteredView) readingMain.scrollTop = filteredView.scrollTop;
    else readingProgress.restore(anchorIndex, anchorOffset);
    if (filteredView || anchorIndex !== undefined) scenePreview.refresh();
    loadingChapter = false;
    const updated = changed || readingHistory?.status(id) === 'changed';
    if (updated && !temporary) toast('本篇剧情已更新，原阅读位置可能发生变化。');
    readingProgress.flush({ force: !updated && !restored && !preserveLocation });
    if (!preserveLocation && !recordRequest && !isProse()) {
      if (!filteredView) resumePosition.index = selected?.index ?? null;
      saveBrowserPosition();
    }
  } catch (e) {
    if (version !== request) return;
    loadingChapter = false;
    const message = '读取章节失败：' + e.message;
    if ((fromSearch && history.state?.searchResult) || (fromRecap && history.state?.recapReturn))
      history.back();
    else recoverReaderAddress(message);
    toast(message);
  } finally {
    if (version === request) loadingChapter = false;
  }
}
for (const id of ['mode', 'speaker', 'find'])
  $(id).addEventListener(id === 'find' ? 'input' : 'change', () => {
    activity.reset();
    renderContent();
  });
for (const id of ['brief', 'notice', 'storySummary'])
  $(id).addEventListener('toggle', () => window.dispatchEvent(new Event('reader:layoutchange')));
function clearFilters() {
  const index = resumePosition?.anchorIndex ?? selected?.index ?? null;
  $('mode').value = 'read';
  $('speaker').value = '';
  $('find').value = '';
  renderContent();
  readingProgress.restore(index);
  return index;
}
$('clearFilters').onclick = () => {
  clearFilters();
  $('mode').focus({ preventScroll: true });
};
$('readerResetView').onclick = () => {
  const index = clearFilters();
  const target = Number.isInteger(index) ? $('line-' + index) : $('readerFindToggle');
  (target?.getClientRects().length ? target : $('readerRailToggle')).focus({ preventScroll: true });
};
const openImage = initFigureViewer();
const recordReader = recordRequest ? null : initRecordReader();
const isProse = () => $('mode').value === 'read' && !$('speaker').value && !$('find').value.trim();
const isReading = () =>
  !loadingChapter &&
  !recordReader?.isOpen() &&
  document.documentElement.dataset.view === 'reader' &&
  (!recordRequest || window.parent === window || window.frameElement?.getClientRects().length > 0);
const activity = observeReading(
  readingMain,
  () =>
    isReading() &&
    isProse() &&
    !temporary &&
    !recordRequest &&
    !document.querySelector('dialog[open]'),
);
function resumeChapter(id) {
  const saved = readingHistory.get(id);
  if (!byId.has(id) || recordOwners.has(id)) return;
  const target = resolveReadingPosition(catalog.chapters, '#' + id, saved);
  return navigate(id, target.index, target);
}
function selectCatalogChapter(id, index) {
  if (Number.isInteger(index)) return navigate(id, index, { temporary: true });
  if (isReading() && id === current?.meta.id) {
    if (temporary) return adoptReading();
    return;
  }
  return resumeChapter(id);
}
const chapterCatalog = recordRequest
  ? null
  : initChapterCatalog({
      getHistory: () => readingHistory,
      getPosition: () => ({ chapterId: current?.meta.id, index: selected?.index }),
      onResume: resumeChapter,
      onSelect: selectCatalogChapter,
      eventsById,
      chaptersByEvent,
      chaptersById: byId,
    });
const readingProgress = initReadingProgress({
  isProse,
  isTracking: () => isReading() && isProse(),
  saveAnchor: (anchorIndex, anchorOffset, percent, { force = false, next = false, atEnd }) => {
    resumePosition = {
      chapterId: current.meta.id,
      index: selected?.index ?? null,
      anchorIndex,
      anchorOffset,
      percent,
    };
    if (!recordRequest && location.hash.slice(1).split('/')[0] === current.meta.id)
      saveBrowserPosition();
    const { active, complete } = activity.consume(atEnd, next);
    if (temporary || !readingHistory || !(active || force)) return;
    return readingHistory.save(resumePosition, complete).then(
      () => true,
      (error) => {
        if (!warned || force) toast(error.message);
        warned = true;
        return false;
      },
    );
  },
});
if (!recordRequest) {
  // Record the last scroll before opening a modal suppresses reading activity.
  for (const id of ['catalogToggle', 'railGroupCatalog'])
    $(id).addEventListener('click', () => readingProgress.flush(), { capture: true });
  window.addEventListener('pagehide', () => {
    rememberDeparture();
    readingHistory?.checkpoint();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) readingHistory?.checkpoint();
  });
}
const getSelection = () => ({ line: selected, fromScroll: selectedByScroll });
const layout = initReadingLayout(readingMain, getSelection);
const scenePreview = initReaderScenePreview({
  layout,
  visibleIndex: readingProgress.visibleIndex,
  fullyVisibleIndex: readingProgress.fullyVisibleIndex,
  getSelection,
  selectVisibleLine: (index) => selectLine(index, { fromScroll: true }),
  isReading,
  openImage,
  ...(recordRequest && {
    preferencePrefix: 'terra-record',
    defaultEnabled: true,
    requireArtwork: true,
  }),
});
initReadingSession({
  layout,
  getSelected: () => selected,
  selectLine,
  onPlayerNameChange: (name) => {
    if ($('mode').value === 'raw') return;
    if ($('find').value.trim() || searchHighlight) return renderContent();
    for (const span of $('content').querySelectorAll('.playerName')) {
      span.textContent = name || nicknameTag;
    }
  },
  isLoading: () => !isReading(),
  notify: toast,
  record: Boolean(recordRequest),
});
function rememberReaderEntry() {
  if (!isReading() || !current || resumePosition?.chapterId !== current.meta.id) return;
  readingProgress.flush();
  saveBrowserPosition();
}
function saveBrowserPosition() {
  history.replaceState(
    {
      ...history.state,
      readerPosition: {
        ...resumePosition,
        visitId,
        temporary,
        entryHash: location.hash,
        fromScroll: selectedByScroll && selected?.index === resumePosition.index,
        sourceHash: current.meta.sha256,
        ...(!isProse() && {
          filteredView: {
            mode: $('mode').value,
            speaker: $('speaker').value,
            find: $('find').value,
            index: selected?.index ?? null,
            fromScroll: selectedByScroll,
            scrollTop: readingMain.scrollTop,
          },
        }),
      },
    },
    '',
  );
}
function pushReaderLocation(hash, state = null) {
  rememberReaderEntry();
  history.pushState(state, '', location.pathname + hash);
}
function showSearch(push) {
  readingProgress.flush();
  if (push && isReading() && current) {
    readerReturn = { address: location.href, chapter: current, scrollTop: readingMain.scrollTop };
  }
  if (push) pushReaderLocation('#search');
  request++;
  loadingChapter = false;
  showView('search');
}
function showCurrentReader() {
  showView('reader');
  if (readerReturn?.chapter === current) {
    readingMain.scrollTop = readerReturn.scrollTop;
    readingProgress.refresh();
    scenePreview.refresh();
  }
}
function resumeReader() {
  if (!catalog) return toast('资料库尚未载入');
  if (current) {
    if (document.documentElement.dataset.view === 'reader') return;
    showCurrentReader();
    history.pushState(
      null,
      '',
      location.pathname + '#' + current.meta.id + (selected ? '/' + selected.index : ''),
    );
    rememberReaderEntry();
    return;
  }
  const latest = readingHistory?.latest();
  if (latest?.availability === 'missing') return toast('上次阅读的篇章在当前版本不可用。');
  if (latest) return resumeChapter(latest.chapterId);
  if (resumePosition) navigate(resumePosition.chapterId, resumePosition.index, resumePosition);
}
function openSearch(params = new URLSearchParams(), push = true) {
  if (!applySearch) return toast('资料库尚未载入');
  showSearch(push);
  // Returning to a result in this tab can also restore its expanded context.
  if (!push && searchReturn?.url === location.href) {
    const target = searchReturn.button;
    (target?.isConnected ? target : $('searchTitle')).focus({ preventScroll: true });
    $('searchView').scrollTop = searchReturn.scrollTop;
    return;
  }
  searchReturn = null;
  applySearch(params);
}
function isSearchLocation(params) {
  return (
    location.hash === '#search' ||
    (!location.hash && (params.has('q') || params.get('mode') === 'pair'))
  );
}
function openSearchResult(id, index, query = '', button = document.activeElement) {
  if (openRecordChapter(id, index, { keyword: query, trigger: button })) return;
  searchReturn = { url: location.href, scrollTop: $('searchView').scrollTop, button };
  history.pushState(
    { searchResult: searchReturn.url, searchKeyword: query },
    '',
    `${location.pathname}#${id}/${index}`,
  );
  navigate(id, index, { keyword: query, fromSearch: true, temporary: true });
}
function openRecordChapter(id, index, options = {}) {
  const owner = recordOwners.get(id);
  if (!recordReader || !owner) return false;
  recordReader.open(byId.get(id), owner, { ...options, index });
  return true;
}
function openRecapEntry(id, index) {
  if (recordRequest) return navigate(id, index);
  if (openRecordChapter(id, index)) return;
  readingProgress.flush();
  operatorLibrary.close(false);
  pushReaderLocation(`#${id}/${index}`, { recapReturn: true });
  navigate(id, index, { temporary: true, fromRecap: true });
}
// Record readers can look up ordinary chapters, but never get a progress writer.
function loadReaderHistory() {
  historyPromise ??= openHistory(
    catalog.snapshot,
    catalog.chapters.map((chapter) => ({
      ...chapter,
      eventName: eventsById.get(chapter.eventId)?.name,
    })),
    new Set(recordOwners.keys()),
  ).catch((error) => {
    historyPromise = null;
    throw error;
  });
  return historyPromise;
}
const operatorLibrary = initOperatorLibrary(
  () => catalog,
  (id, index, trigger) => {
    if (recordRequest) return navigate(id, index);
    if (openRecordChapter(id, index, { trigger })) return;
    readingProgress.flush();
    pushReaderLocation(`#${id}/${index}`);
    navigate(id, index, { temporary: true });
  },
  {
    openImage,
    readRecord: recordReader?.open,
    recordLinkTarget: recordRequest ? '_blank' : undefined,
    loadHistory: loadReaderHistory,
    openRecapLine: openRecapEntry,
  },
);
function redirectOperatorBookmark() {
  const path = legacyOperatorPath(location.hash);
  if (!path) return false;
  location.replace(path);
  return true;
}
function speakerRouteFromUrl(params = new URLSearchParams(location.search)) {
  const speaker = params.get('speaker');
  return speaker && location.hash === '#search' ? { speaker, kind: 'speech' } : null;
}
function openSpeakerFromUrl(route) {
  const address = location.href;
  const trigger = [$('readerSiteToggle'), $('readerRailToggle'), $('operatorNav')].find(
    (button) => button.getClientRects().length,
  );
  operatorLibrary.show(route, trigger, () => {
    if (location.href !== address) return;
    const search = document.documentElement.dataset.view === 'search';
    const background = search
      ? location.search + '#search'
      : current
        ? '#' + current.meta.id + (selected ? '/' + selected.index : '')
        : '';
    history.replaceState(history.state, '', location.pathname + background);
    if (!search) rememberReaderEntry();
  });
}
$('backToSearch').onclick = () => history.back();
$('backToRecap').onclick = () => history.back();
function returnFromRecord(event) {
  if (window.parent === window) {
    location.assign(operatorPagePath(recordOwner?.id, recordOwner ? 'records' : undefined));
    return;
  }
  const pointer = event?.detail === 1 ? { x: event.clientX, y: event.clientY } : {};
  window.parent.postMessage({ type: RECORD_READER_RETURN, ...pointer }, location.origin);
}

if (recordRequest) {
  $('recordReaderBack').onclick = returnFromRecord;
  document.addEventListener('keydown', (event) => {
    if (
      event.key !== 'Escape' ||
      event.defaultPrevented ||
      event.isComposing ||
      document.querySelector('dialog[open]')
    )
      return;
    event.preventDefault();
    returnFromRecord();
  });
  if (window.parent !== window)
    window.parent.postMessage({ type: RECORD_READER_READY }, location.origin);
} else {
  initReaderNavigation({ read: resumeReader, search: openSearch, leave: rememberReaderEntry });
}
function recoverReaderAddress(message) {
  if (!current) {
    $('content').textContent = message;
    return;
  }
  // A failed deep link must never leave the old text under the new chapter's address.
  const hash = '#' + current.meta.id + (selected ? '/' + selected.index : '');
  if (location.hash !== hash) {
    history.replaceState(null, '', location.pathname + hash);
    rememberReaderEntry();
  }
}
function resolveReaderLocation(hash) {
  const id = hash.slice(1).split('/')[0];
  return resolveVisit(catalog.chapters, hash, browserEntry(), readingHistory.get(id));
}
function restoreHistory({ revealReference = false } = {}) {
  if (recordReader.restoreHistory() || redirectOperatorBookmark() || !readingHistory) return;
  const hash = location.hash;
  const params = new URLSearchParams(location.search);
  const route = speakerRouteFromUrl(params);
  if (route) return openSpeakerFromUrl(route);
  operatorLibrary.close(false);
  if (hash === '#home') return location.assign(sitePath());
  if (isSearchLocation(params)) return openSearch(params, false);
  if (!hash || hash === '#reader') return resumeReader();
  if (!byId.has(hash.slice(1).split('/')[0])) {
    const message = '当前版本未收录此篇。';
    recoverReaderAddress(message);
    return toast(message);
  }
  if (
    !revealReference &&
    document.documentElement.dataset.view === 'search' &&
    readerReturn?.address === location.href &&
    readerReturn.chapter === current
  )
    return showCurrentReader();
  // A repeated source link requests the explicit line, even if this entry has scrolled away.
  const target = revealReference
    ? resolveVisit(catalog.chapters, hash)
    : resolveReaderLocation(hash);
  if (openRecordChapter(target.chapterId, target.index, { direct: true })) return;
  const fromSearch = Boolean(history.state?.searchResult);
  navigate(target.chapterId, target.index, {
    ...target,
    keyword: fromSearch ? history.state.searchKeyword : '',
    fromSearch,
  });
}
if (!recordRequest) {
  let historyTimer;
  window.addEventListener('references:reveal', () => {
    clearTimeout(historyTimer);
    restoreHistory({ revealReference: true });
  });
  for (const event of ['popstate', 'hashchange']) {
    window.addEventListener(event, () => {
      clearTimeout(historyTimer);
      historyTimer = setTimeout(restoreHistory, 0);
    });
  }
}
$('clearSearchHighlight').onclick = () => {
  searchHighlight = '';
  renderContent();
  if (selected) $('line-' + selected.index)?.focus({ preventScroll: true });
};
async function loadReader() {
  catalog = await readData('data/catalog.json');
  findCharacterMentions = createCharacterMatcher(catalog);
  window.dispatchEvent(new Event('archive:catalog'));
  if (!recordRequest) applySearch = initCorpusSearch(openSearchResult, catalog);
  for (const event of catalog.events) eventsById.set(event.id, event);
  for (const chapter of catalog.chapters) {
    byId.set(chapter.id, chapter);
    if (!chaptersByEvent.has(chapter.eventId)) chaptersByEvent.set(chapter.eventId, []);
    chaptersByEvent.get(chapter.eventId).push(chapter);
  }
  for (const operator of catalog.operators ?? [])
    for (const id of operator.recordChapters ?? [])
      if (byId.has(id)) recordOwners.set(id, operator);
  if (recordRequest) {
    const { chapterId, index, keyword } = recordRequest;
    recordOwner = recordOwners.get(chapterId);
    if (!recordOwner) throw new Error('未找到这篇干员秘录。');
    recordParts = operatorRecordParts(byId.get(chapterId), recordOwner, byId);
    await navigate(chapterId, index, { keyword });
    return;
  }
  const readerChapters = catalog.chapters.filter((chapter) => !recordOwners.has(chapter.id));
  readingHistory = await loadReaderHistory();
  chapterCatalog.setData(catalog);
  initHistoryDialog({
    store: readingHistory,
    onResume: resumeChapter,
    currentChapter: () => (isReading() ? current?.meta.id : null),
    onSelect: selectCatalogChapter,
    beforeOpen: () => readingProgress.flush(),
  });
  const latest = readingHistory.latest();
  const previous = latest && readingHistory.get(latest.chapterId);
  resumePosition = resolveReadingPosition(
    readerChapters,
    previous ? '#' + previous.chapterId : '',
    previous,
  );
  const params = new URLSearchParams(location.search);
  const group = params.get('catalog');
  if (speakerRouteFromUrl(params)) {
    await navigate(resumePosition.chapterId, resumePosition.index, {
      ...resumePosition,
      preserveLocation: true,
    });
    const route = speakerRouteFromUrl();
    window.dispatchEvent(new Event('archive:ready'));
    if (route) openSpeakerFromUrl(route);
  } else if (byId.has(location.hash.slice(1).split('/')[0])) {
    const initial = resolveReaderLocation(location.hash);
    if (history.state?.searchResult) {
      initial.fromSearch = true;
      initial.keyword = history.state.searchKeyword;
    }
    if (!openRecordChapter(initial.chapterId, initial.index, { direct: true }))
      await navigate(initial.chapterId, initial.index, initial);
  } else if (isSearchLocation(params)) {
    window.dispatchEvent(new Event('archive:ready'));
    openSearch(params, false);
  } else if (location.hash && /^#[a-f0-9]{24}(?:\/\d+)?$/.test(location.hash)) {
    $('content').textContent = '当前版本未收录此篇。请通过章节目录选择其他篇章。';
  } else {
    const missing = latest?.availability === 'missing';
    if (missing && !group) {
      $('content').textContent =
        '上次阅读的篇章在当前版本不可用，请通过阅读历史或章节目录选择其他篇章。';
      return;
    }
    await navigate(resumePosition.chapterId, resumePosition.index, {
      ...resumePosition,
      restored: Boolean(group),
    });
    if (group) chapterCatalog.openEvent(group);
  }
}
try {
  if (recordRequest || !redirectOperatorBookmark()) await loadReader();
} catch (e) {
  $('content').textContent = '资料库加载失败，请检查网络连接后刷新页面。\n' + e.message;
} finally {
  window.dispatchEvent(new Event('archive:ready'));
}
