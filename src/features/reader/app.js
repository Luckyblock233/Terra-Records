import { siteUrl } from '../../lib/static-data.js';
import { initReaderNavigation, showView } from './navigation.js';
import { createCharacterMatcher } from './character-mentions.js';
import { initChapterCatalog } from '../catalog/chapter-catalog.js';
import { initCorpusSearch, setSearchSnapshot } from '../search/corpus-search.js';
import { initOperatorLibrary } from '../operators/operator-library.js';
import { legacyOperatorPath, operatorPagePath } from '../../lib/routes.js';
import { initFigureViewer } from '../figures/figure-viewer.js';
import { initRecordReader } from '../operators/record-reader.js';
import {
  RECORD_READER_READY,
  RECORD_READER_RETURN,
  operatorRecordParts,
  recordReaderRequest,
} from '../operators/operator-records.js';
import { initReaderScenePreview } from '../scenes/scene-preview.js';
import { createIcon } from '../../lib/ui-controls.js';
import {
  appendStoryText,
  createStoryLine,
  hasStoryContent,
  isReadingText,
  nicknameTag,
  plainStoryText as plain,
  storyChoiceDestination,
  storyChoices,
  storyLineText,
} from './story-prose.js';
import {
  initReadingProgress,
  initReadingSession,
  readReadingHistory,
  resolveReadingPosition,
  saveReadingPosition,
} from './reading-session.js';
const $ = (id) => document.getElementById(id);
const workspace = $('readerView');
const readingMain = workspace.querySelector('main');
const recordRequest = workspace.hasAttribute('data-record-reader')
  ? recordReaderRequest(location.hash)
  : null;
const make = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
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
let searchReturn;
let readerReturn;
let resumePosition = null;
let dataBase = 'data';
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
async function json(url) {
  const r = await fetch(siteUrl(url));
  if (!r.ok) throw Error(`${r.status} ${await r.text()}`);
  return r.json();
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
  const openMention = (target, button) => operatorLibrary.show(target, button);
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
      text: l.kind === 'choice' && mode === 'read' && !highlightQuery ? l.text || null : text,
      keyword: highlightQuery,
      playerName,
      openSpeaker: (label) =>
        operatorLibrary.show({ speaker: l.speaker, line: l, chapter: current }, label),
      findMentions,
      openMention,
    });
    if (selected?.index === l.index) row.classList.add('selected');
    row.id = 'line-' + l.index;
    if (isReadingText(l)) row.dataset.readingIndex = l.index;
    row.tabIndex = 0;
    if (l.kind === 'choice') {
      for (const { label, target } of storyChoices(l)) {
        const destination = storyChoiceDestination(current, target);
        const detail = mode === 'all' && target ? target : destination ? '' : '仅供查看';
        const labelText = [plain(label) || '选项', detail].filter(Boolean).join(' · ');
        const caption = make('span');
        appendStoryText(caption, labelText, { playerName });
        if (recordRequest && !destination) {
          caption.className = 'readingChoiceText';
          row.append(caption);
          continue;
        }
        const button = make('button', 'uiButton');
        button.type = 'button';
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
function rememberPosition(index, anchorIndex, anchorOffset) {
  resumePosition = { chapterId: current.meta.id, index, anchorIndex, anchorOffset };
  if (!recordRequest)
    saveReadingPosition(catalog.snapshot.id, current.meta, index, anchorIndex, anchorOffset);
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
  rememberPosition(index, resumePosition?.anchorIndex, resumePosition?.anchorOffset);
}
function jump(index, selectionOptions) {
  if (!current || !Number.isInteger(index) || index < 0 || index >= current.lines.length) return;
  $('speaker').value = '';
  $('find').value = '';
  if ($('mode').value === 'raw') $('mode').value = 'all';
  const target = current.lines[index];
  if (target && !target.text && !['choice', 'branch'].includes(target.kind))
    $('mode').value = 'all';
  renderContent();
  selectLine(index, selectionOptions);
  $('line-' + index)?.scrollIntoView({ block: 'center', behavior: 'instant' });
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
    : '全部分支按原文件顺序展示，点击选项可跳转。';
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
    button.onclick = chapter ? () => navigate(chapter.id) : null;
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
    anchorIndex,
    anchorOffset,
    preserveLocation = false,
    fromScroll = false,
  } = {},
) {
  if (!byId.has(id)) return;
  if (recordRequest && !recordParts.some((chapter) => chapter.id === id)) {
    window.open(
      siteUrl(`reader/#${id}${Number.isInteger(index) ? `/${index}` : ''}`),
      '_blank',
      'noopener',
    );
    return;
  }
  if (openRecordChapter(id, index, { keyword })) return;
  readingProgress.flush();
  showView('reader');
  $('backToSearch').hidden = !fromSearch;
  if (!recordRequest && !preserveLocation && !fromSearch && history.state?.searchResult)
    history.replaceState(null, '');
  const version = ++request;
  loadingChapter = true;
  try {
    const c = await json(`${dataBase}/chapters/${id}.json`);
    if (version !== request) return;
    current = c;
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
    renderContent();
    if (Number.isInteger(index) && index >= 0 && index < c.lines.length)
      jump(index, { preserveLocation, fromScroll });
    else {
      readingMain.scrollTop = 0;
      if (!recordRequest && !preserveLocation)
        history.replaceState(null, '', location.pathname + '#' + id);
      rememberPosition(null);
    }
    readingProgress.restore(anchorIndex, anchorOffset);
    if (anchorIndex !== undefined) {
      scenePreview.refresh();
      rememberPosition(selected?.index ?? null, anchorIndex, anchorOffset);
    }
  } catch (e) {
    toast('读取章节失败：' + e.message);
  } finally {
    if (version === request) loadingChapter = false;
  }
}
for (const id of ['mode', 'speaker', 'find'])
  $(id).addEventListener(id === 'find' ? 'input' : 'change', renderContent);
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
const chapterCatalog = recordRequest
  ? null
  : initChapterCatalog({
      getPosition: () => ({ chapterId: current?.meta.id, index: selected?.index }),
      onSelect: navigate,
      eventsById,
      chaptersByEvent,
      chaptersById: byId,
    });
const readingProgress = initReadingProgress({
  isProse,
  isTracking: () => isReading() && isProse(),
  saveAnchor: (anchorIndex, anchorOffset) => {
    const index = selected?.index ?? null;
    if (
      index !== resumePosition?.index ||
      anchorIndex !== resumePosition?.anchorIndex ||
      anchorOffset !== resumePosition?.anchorOffset
    )
      rememberPosition(index, anchorIndex, anchorOffset);
  },
});
const scenePreview = initReaderScenePreview({
  visibleIndex: readingProgress.visibleIndex,
  fullyVisibleIndex: readingProgress.fullyVisibleIndex,
  getSelection: () => ({ line: selected, fromScroll: selectedByScroll }),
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
  history.replaceState(
    {
      ...history.state,
      readerPosition: {
        ...resumePosition,
        entryHash: location.hash,
        fromScroll: selectedByScroll && selected?.index === resumePosition.index,
        sourceHash: current.meta.sha256,
      },
    },
    '',
  );
}
function pushReaderLocation(hash) {
  if (location.hash === hash) return;
  rememberReaderEntry();
  history.pushState(null, '', location.pathname + hash);
}
function openPage(view, push = true) {
  readingProgress.flush();
  if (push && view === 'search' && isReading() && current) {
    readerReturn = { address: location.href, chapter: current, scrollTop: readingMain.scrollTop };
  }
  if (push) pushReaderLocation('#' + view);
  request++;
  loadingChapter = false;
  showView(view);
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
    return;
  }
  if (resumePosition) navigate(resumePosition.chapterId, resumePosition.index, resumePosition);
}
function openSearch(query = '', field = 'all', push = true) {
  openPage('search', push);
  searchReturn = null;
  const params = new URLSearchParams();
  if (query) params.set('q', query);
  if (field === 'text') params.set('field', field);
  history.replaceState(null, '', location.pathname + (params.size ? '?' + params : '') + '#search');
  if (query) {
    $('globalQuery').value = query;
    $('searchField').value = field;
    $('searchGo').click();
  }
  $('globalQuery').focus({ preventScroll: true });
  $('searchView').scrollTop = 0;
}
function rememberSearchResults(button) {
  searchReturn = { url: location.href, scrollTop: $('searchView').scrollTop, button };
}
function openSearchResult(id, index, query, button = document.activeElement) {
  if (openRecordChapter(id, index, { keyword: query, trigger: button })) return;
  rememberSearchResults(button);
  history.pushState(
    { searchResult: searchReturn.url, searchKeyword: query },
    '',
    `${location.pathname}#${id}/${index}`,
  );
  navigate(id, index, { keyword: query, fromSearch: true });
}
function openSearchFromUrl() {
  if (searchReturn?.url === location.href) {
    openPage('search', false);
    const target = searchReturn.button;
    (target?.isConnected ? target : $('searchTitle')).focus({ preventScroll: true });
    $('searchView').scrollTop = searchReturn.scrollTop;
    return;
  }
  const params = new URLSearchParams(location.search);
  openSearch(params.get('q') || '', params.get('field') === 'text' ? 'text' : 'all', false);
}
function openRecordChapter(id, index, options = {}) {
  const owner = recordOwners.get(id);
  if (!recordReader || !owner) return false;
  recordReader.open(byId.get(id), owner, { ...options, index });
  return true;
}
const operatorLibrary = initOperatorLibrary(
  () => catalog,
  (id, index, _speaker, trigger) => {
    if (recordRequest) return navigate(id, index);
    if (openRecordChapter(id, index, { trigger })) return;
    readingProgress.flush();
    pushReaderLocation(`#${id}/${index}`);
    navigate(id, index);
  },
  {
    openImage,
    readRecord: recordReader?.open,
    recordLinkTarget: recordRequest ? '_blank' : undefined,
  },
);
function redirectOperatorBookmark() {
  const path = legacyOperatorPath(location.hash);
  if (!path) return false;
  location.replace(path);
  return true;
}
function speakerRouteFromUrl() {
  const speaker = new URLSearchParams(location.search).get('speaker');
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
  });
}
$('backToSearch').onclick = () => history.back();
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
function resolveReaderLocation(hash, saved, legacyId) {
  const entry = history.state?.readerPosition;
  const useEntry = entry?.chapterId === hash.slice(1).split('/')[0];
  return resolveReadingPosition(catalog.chapters, hash, useEntry ? entry : saved, legacyId, {
    resumeEntry: useEntry,
  });
}
function restoreHistory() {
  if (recordReader.restoreHistory() || redirectOperatorBookmark() || !catalog) return;
  const hash = location.hash;
  const route = speakerRouteFromUrl();
  if (route) return openSpeakerFromUrl(route);
  operatorLibrary.close(false);
  if (hash === '#home') return location.assign(siteUrl(''));
  if (!hash || hash === '#reader') return resumeReader();
  if (hash === '#search') return openSearchFromUrl();
  if (!byId.has(hash.slice(1).split('/')[0])) return;
  if (
    document.documentElement.dataset.view === 'search' &&
    readerReturn?.address === location.href &&
    readerReturn.chapter === current
  )
    return showCurrentReader();
  const target = resolveReaderLocation(hash);
  if (openRecordChapter(target.chapterId, target.index, { direct: true })) return;
  const fromSearch = !!searchReturn && history.state?.searchResult === searchReturn.url;
  navigate(target.chapterId, target.index, {
    ...target,
    keyword: fromSearch ? history.state.searchKeyword : '',
    fromSearch,
  });
}
if (!recordRequest) {
  let historyTimer;
  for (const event of ['popstate', 'hashchange']) {
    window.addEventListener(event, () => {
      clearTimeout(historyTimer);
      historyTimer = setTimeout(restoreHistory, 0);
    });
  }
  initCorpusSearch(openSearchResult);
}
$('clearSearchHighlight').onclick = () => {
  searchHighlight = '';
  renderContent();
  if (selected) $('line-' + selected.index)?.focus({ preventScroll: true });
};
async function loadReader() {
  dataBase = 'data';
  catalog = await json(dataBase + '/catalog.json');
  findCharacterMentions = createCharacterMatcher(catalog);
  window.dispatchEvent(new Event('archive:catalog'));
  setSearchSnapshot(catalog.snapshot.id);
  for (const event of catalog.events) eventsById.set(event.id, event);
  for (const chapter of catalog.chapters) {
    byId.set(chapter.id, chapter);
    if (!chaptersByEvent.has(chapter.eventId)) chaptersByEvent.set(chapter.eventId, []);
    chaptersByEvent.get(chapter.eventId).push(chapter);
  }
  for (const operator of catalog.operators ?? [])
    for (const id of operator.recordChapters ?? [])
      if (byId.has(id)) recordOwners.set(id, operator);
  chapterCatalog?.setData(catalog);
  if (recordRequest) {
    const { chapterId, index, keyword } = recordRequest;
    recordOwner = recordOwners.get(chapterId);
    if (!recordOwner) throw new Error('未找到这篇干员秘录。');
    recordParts = operatorRecordParts(byId.get(chapterId), recordOwner, byId);
    await navigate(chapterId, index, { keyword });
    return;
  }
  const { last, previous } = readReadingHistory(catalog.snapshot.id);
  const readerChapters = catalog.chapters.filter((chapter) => !recordOwners.has(chapter.id));
  resumePosition = resolveReadingPosition(readerChapters, '', previous, last);
  if (speakerRouteFromUrl()) {
    await navigate(resumePosition.chapterId, resumePosition.index, {
      ...resumePosition,
      preserveLocation: true,
    });
    const route = speakerRouteFromUrl();
    window.dispatchEvent(new Event('archive:ready'));
    if (route) openSpeakerFromUrl(route);
  } else if (byId.has(location.hash.slice(1).split('/')[0])) {
    const initial = resolveReaderLocation(location.hash, previous, last);
    if (!openRecordChapter(initial.chapterId, initial.index, { direct: true }))
      await navigate(initial.chapterId, initial.index, initial);
  } else if (location.hash === '#search' || new URLSearchParams(location.search).has('q')) {
    window.dispatchEvent(new Event('archive:ready'));
    openSearchFromUrl();
  } else {
    await navigate(resumePosition.chapterId, resumePosition.index, resumePosition);
  }
}
try {
  if (recordRequest || !redirectOperatorBookmark()) await loadReader();
} catch (e) {
  $('content').textContent = '资料库加载失败，请检查网络连接后刷新页面。\n' + e.message;
} finally {
  window.dispatchEvent(new Event('archive:ready'));
}
