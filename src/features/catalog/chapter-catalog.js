import {
  groupActivityReleases,
  groupCatalogReleases,
  undatedReleaseYear,
} from './activity-calendar.js';
import {
  catalogEventGroup,
  chapterTypeLabels,
  groupCatalogChapters,
  operatorRecordIds,
  selectCatalogGroup,
} from './catalog-groups.js';
import { indexStoryChronology, undatedStoryYear } from './chronology.js';
import { chapterRow, refreshChapterStatus } from './chapter-entries.js';
import { decorateDisclosure, make, setSortDirection } from '../../lib/ui-controls.js';

const $ = (id) => document.getElementById(id);

function revealIn(scroller, target) {
  if (!target || !scroller.contains(target) || !scroller.clientHeight) return;
  const frame = scroller.getBoundingClientRect();
  const row = target.getBoundingClientRect();
  if (row.top < frame.top || row.bottom > frame.bottom)
    scroller.scrollTop += row.top - frame.top - (frame.height - row.height) / 2;
}

export function initChapterCatalog({
  getPosition,
  getHistory,
  onSelect,
  onResume,
  eventsById,
  chaptersByEvent,
  chaptersById,
}) {
  const dialog = $('chapterPanel');
  const trigger = $('catalogToggle');
  const railGroup = $('railGroupCatalog');
  const readingShortcut = $('catalogCurrent');
  const tree = $('tree');
  const search = $('catalogSearch');
  const sortControl = $('sort');
  const typeControl = $('type');
  const direction = $('catalogDirection');
  const directions = new Map();
  const previous = $('catalogPrevGroup');
  const next = $('catalogNextGroup');
  const backToTop = $('catalogBackToTop');
  const sortPickers = {
    release: $('releaseYearPicker'),
    storyline: $('storylinePicker'),
    'activity-year': $('activityYearPicker'),
    chronology: $('chronologyPicker'),
  };
  const reset = $('catalogReset');
  const indexScroll = $('catalogIndexScroll');
  const scroll = $('catalogScroll');
  const entries = $('catalogEntries');
  const title = $('catalogGroupTitle');
  const context = $('catalogGroupContext');
  const count = $('catalogGroupCount');
  const resume = $('catalogResume');
  const statusError = $('catalogStatusError');
  const narrow = matchMedia('(max-width: 760px)');
  let catalog;
  let recordIds;
  let activityYears;
  let releaseYears;
  let groups = [];
  let groupButtons = [];
  let activeGroup = -1;
  let storyChronology;
  let renderedPosition;
  let selectedButton;
  let displayedGroup;
  let opener = trigger;
  let indexReturnScroll = 0;

  function choose(id, index) {
    dialog.close();
    onSelect(id, index);
  }

  // Keep focus and the catalog's scroll offset when another tab updates a chapter.
  function refreshHistory() {
    if (!dialog.open) return;
    const store = getHistory();
    refreshChapterStatus(entries, store);
    // Dated chronology groups span multiple events, so they have no single resume target.
    const first = displayedGroup?.entries[0];
    const amount = displayedGroup?.entries.length ?? 0;
    const dated = first?.index !== undefined;
    const group = first && !dated && store.group(first.chapter.eventId);
    count.hidden = !amount;
    count.textContent =
      group && amount === group.total
        ? `已读 ${group.read} / ${group.total} 篇`
        : `${amount} ${dated ? '条纪年定位' : '篇'}`;
    resume.hidden = !group?.updatedAt || group.availability === 'missing';
    if (resume.hidden) return;
    const action = group.availability === 'changed' ? '从头阅读' : '续读';
    const label = [action, group.code, group.tag, group.title].filter(Boolean).join(' · ');
    $('catalogResumeLabel').textContent = label;
    resume.title = label;
    resume.onclick = () => {
      dialog.close();
      onResume(group.chapterId);
    };
  }

  function updateControls() {
    const sort = sortControl.value;
    for (const [mode, picker] of Object.entries(sortPickers)) picker.hidden = sort !== mode;
    const activityOnly = sort === 'activity-year';
    for (const option of typeControl.options) {
      option.disabled = option.hidden =
        activityOnly &&
        option.value !== '' &&
        !['ACTIVITY', 'MINI_ACTIVITY'].includes(option.value);
    }
    if (typeControl.selectedOptions[0]?.disabled) typeControl.value = '';
    typeControl.options[0].textContent = activityOnly ? '全部活动' : '全部类型';
    const byOpening = sort === 'release' || activityOnly;
    const order = directions.get(sort) ?? (byOpening ? 'desc' : 'asc');
    direction.hidden =
      sort === 'storyline' ||
      (sort === 'chronology' && Boolean($('chronologyYear').value)) ||
      (sort === 'release' && $('releaseYear').value === undatedReleaseYear);
    const labels =
      byOpening || sort === 'chronology'
        ? ['最早', '最新']
        : sort === 'name'
          ? ['A–Z', 'Z–A']
          : ['正序', '倒序'];
    setSortDirection(direction, order, labels);
    reset.hidden =
      !search.value.trim() && !typeControl.value && sort === 'source' && order === 'asc';
  }

  function showGroup(group, button, position) {
    selectedButton?.removeAttribute('aria-current');
    selectedButton = button;
    button?.setAttribute('aria-current', 'true');
    activeGroup = groups.indexOf(group);
    $('catalogGroupNavigation').hidden = activeGroup < 0 || groups.length < 2;
    previous.disabled = activeGroup <= 0;
    next.disabled = activeGroup < 0 || activeGroup >= groups.length - 1;
    previous.title = previous.disabled ? '上一组' : `上一组 · ${groups[activeGroup - 1].label}`;
    next.title = next.disabled ? '下一组' : `下一组 · ${groups[activeGroup + 1].label}`;
    title.textContent = group?.label ?? '没有匹配的篇章';
    context.textContent = [group?.category, group?.date].filter(Boolean).join(' · ');
    context.hidden = !context.textContent;
    displayedGroup = group;
    if (group?.entries.length) {
      const ledger = make('ol', 'catalogLedger');
      const related = group.entries.filter(({ chapter }) => chapter.id === position.chapterId);
      const current = related.find(({ index }) => index === position.index) ?? related[0];
      const options = { store: getHistory(), choose, statusError, eventsById };
      for (const entry of group.entries)
        ledger.append(chapterRow(entry, entry === current, options));
      entries.replaceChildren(ledger);
    } else {
      entries.replaceChildren(
        make('p', 'hint', group ? '暂无关联章节。' : '试试其他关键词或筛选条件。'),
      );
    }
    statusError.hidden = true;
    refreshHistory();
    scroll.scrollTop = 0;
    revealIn(scroll, entries.querySelector('[aria-current]'));
  }

  function openGroup(group, button, position, moveFocus) {
    indexReturnScroll = indexScroll.scrollTop;
    dialog.dataset.step = 'chapters';
    showGroup(group, button, position);
    if (moveFocus || narrow.matches) title.focus({ preventScroll: true });
  }

  function showReadingGroup(event) {
    const position = getPosition();
    const chapter = chaptersById.get(position.chapterId);
    event ??= eventsById.get(chapter?.eventId);
    if (!event) return;
    const chapters = chaptersByEvent.get(event.id).filter(({ id }) => !recordIds.has(id));
    const group = catalogEventGroup(event, chapters);
    openGroup(group, readingShortcut, position, true);
  }
  readingShortcut.onclick = () => showReadingGroup();

  function moveGroup(delta) {
    const index = activeGroup + delta;
    const button = groupButtons[index];
    if (!button) return;
    const section = button.closest('details');
    if (section) section.open = true;
    showGroup(groups[index], button, renderedPosition);
    revealIn(indexScroll, button);
    if (previous.disabled || next.disabled)
      (previous.disabled ? next : previous).focus({ preventScroll: true });
  }
  previous.onclick = () => moveGroup(-1);
  next.onclick = () => moveGroup(1);

  function renderIndex(position, startAtTop = false) {
    updateControls();
    const sort = sortControl.value;
    const query = search.value.trim();
    const keepUndatedOpen = tree.querySelector('.catalogUndated')?.open;
    const sections = groupCatalogChapters({
      catalog,
      eventsById,
      chaptersByEvent,
      activityYears,
      releaseYears,
      direction: direction.value,
      storyChronology,
      sort,
      query,
      type: typeControl.value,
      year: sort === 'storyline' ? '' : sortPickers[sort]?.querySelector('select').value,
      storylineId: $('storylineSelect').value,
    });
    groups = sections.flatMap((section) => section.groups);
    // An explicit sort should expose the first result, even if the in-progress chapter is last.
    const target = startAtTop
      ? (groups.find(({ entries }) => entries.length) ?? groups[0])
      : selectCatalogGroup(groups, position);
    groupButtons = [];
    $('catalogEmpty').hidden = Boolean(groups.length);
    const total = groups.reduce((sum, group) => sum + group.entries.length, 0);
    const unit = sort === 'chronology' ? '条' : '篇';
    $('catalogMatchCount').textContent =
      `${groups.length} 组 · ${total.toLocaleString('zh-CN')} ${unit}`;
    const index = document.createDocumentFragment();
    let targetButton;
    for (const section of sections) {
      const block = make(section.collapsible ? 'details' : 'section');
      if (section.collapsible) {
        block.className = 'catalogUndated';
        block.open = Boolean(keepUndatedOpen || section.groups.includes(target));
        block.append(decorateDisclosure(make('summary', 'catalogIndexLabel', section.label)));
      } else if (section.label) {
        block.append(make('h4', 'catalogIndexLabel', section.label));
      }
      for (const group of section.groups) {
        const button = make('button', 'catalogGroup');
        button.type = 'button';
        groupButtons.push(button);
        button.setAttribute('aria-controls', 'catalogStage');
        const amount = group.entries.length;
        const unit = group.entries[0]?.index === undefined ? '篇' : '条';
        const meta = make('span', 'catalogGroupMeta', amount ? `${amount} ${unit}` : '暂无');
        if (group.date) {
          const time = make('time', '', sort === 'release' ? group.date : group.date.slice(5));
          time.dateTime = group.date;
          meta.append(time);
        }
        const label = make('span', 'catalogGroupLabel');
        label.append(make('strong', '', group.label));
        if (group.category && group.category !== section.label && sort !== 'chronology')
          label.append(make('span', 'catalogGroupKind', group.category));
        button.append(label, meta);
        button.onclick = (event) => openGroup(group, button, renderedPosition, event.detail === 0);
        if (group === target) targetButton = button;
        block.append(button);
      }
      index.append(block);
    }
    tree.replaceChildren(index);
    renderedPosition = position;
    indexReturnScroll = 0;
    indexScroll.scrollTop = 0;
    showGroup(target, targetButton, position);
    revealIn(indexScroll, targetButton);
  }

  function addOption(select, value, label) {
    const option = make('option', '', label);
    option.value = value;
    $(select).append(option);
  }

  function setData(data) {
    catalog = data;
    getHistory().subscribe(refreshHistory);
    recordIds = operatorRecordIds(catalog);
    const chapters = catalog.chapters.filter((chapter) => !recordIds.has(chapter.id));
    if (catalog.storylines?.length) {
      $('storylineOption').hidden = false;
      $('storylineOption').disabled = false;
      for (const storyline of catalog.storylines)
        addOption('storylineSelect', storyline.id, storyline.name);
    }
    for (const type of [...new Set(chapters.map((chapter) => chapter.type))].sort())
      addOption('type', type, chapterTypeLabels[type] ?? type);
    const readable = new Set(chapters.map(({ eventId }) => eventId));
    const events = catalog.events.filter(({ id }) => readable.has(id));
    releaseYears = groupCatalogReleases(events);
    for (const { year } of releaseYears)
      addOption('releaseYear', year, year === undatedReleaseYear ? '未注明年份' : `${year} 年`);
    activityYears = groupActivityReleases(events);
    for (const { year } of activityYears) addOption('activityYear', year, `${year} 年`);
    storyChronology = indexStoryChronology(chapters, catalog.chronology);
    for (const year of storyChronology.years) addOption('chronologyYear', year, `${year} 年`);
    addOption('chronologyYear', undatedStoryYear, '时间待考');
    trigger.disabled = false;
  }

  function openCatalog(source, targetEvent) {
    if (!catalog || dialog.open) return;
    opener = source;
    const position = getPosition();
    const chapter = chaptersById.get(position.chapterId);
    const event = eventsById.get(chapter?.eventId);
    const readingGroupOnly = Boolean(targetEvent || (source === railGroup && event));
    dialog.dataset.scope = readingGroupOnly ? 'reading-group' : 'all';
    dialog.dataset.step = 'groups';
    $('chapterPanelTitle').textContent = source === railGroup ? '当前篇章目录' : '章节目录';
    statusError.hidden = true;
    dialog.showModal();
    opener.setAttribute('aria-expanded', 'true');
    readingShortcut.hidden = !event || recordIds.has(chapter.id);
    if (event) {
      $('catalogCurrentMeta').textContent = `当前 · ${event.name}`;
      $('catalogCurrentTitle').textContent = chapter.title;
    }
    if (readingGroupOnly) {
      showReadingGroup(targetEvent);
      // The full catalog must restore its own filters and selection on the next open.
      renderedPosition = undefined;
      return;
    }
    if (
      !renderedPosition ||
      renderedPosition.chapterId !== position.chapterId ||
      (sortControl.value === 'chronology' && renderedPosition.index !== position.index)
    ) {
      renderIndex(position);
    } else {
      refreshHistory();
      revealIn(indexScroll, selectedButton);
    }
  }
  function openEvent(eventId) {
    const event = eventsById.get(eventId);
    if (event && chaptersByEvent.get(eventId)?.some(({ id }) => !recordIds.has(id)))
      openCatalog(trigger, event);
  }
  trigger.onclick = () => openCatalog(trigger);
  railGroup.onclick = () => openCatalog(railGroup);
  $('catalogGroupsBack').onclick = () => {
    dialog.dataset.step = 'groups';
    indexScroll.scrollTop = indexReturnScroll;
    (selectedButton ?? search).focus({ preventScroll: true });
    revealIn(indexScroll, selectedButton);
  };
  function clearFilters(resetOrder) {
    search.value = '';
    if (resetOrder) {
      sortControl.value = 'source';
      directions.clear();
      $('storylineSelect').selectedIndex = 0;
    }
    typeControl.value = '';
    $('activityYear').value = '';
    $('releaseYear').value = '';
    $('chronologyYear').value = '';
    dialog.dataset.step = 'groups';
    renderIndex(getPosition(), !resetOrder);
    search.focus({ preventScroll: true });
  }
  reset.onclick = () => clearFilters(true);
  $('catalogClearFilters').onclick = () => clearFilters(false);
  $('catalogClose').onclick = () => dialog.close();
  search.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'Enter' && selectedButton) {
      event.preventDefault();
      selectedButton.click();
    }
    if (event.key === 'Escape') {
      // Search inputs otherwise consume Escape to clear the query.
      event.preventDefault();
      dialog.close();
    }
  });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    opener.setAttribute('aria-expanded', 'false');
    if (!document.querySelector('dialog[open]'))
      (opener.getClientRects().length ? opener : trigger).focus({ preventScroll: true });
  });
  window.addEventListener('reader:viewchange', () => {
    if (dialog.open) dialog.close();
  });
  indexScroll.addEventListener('scroll', () => {
    backToTop.hidden = indexScroll.scrollTop < 80;
  });
  backToTop.onclick = () => {
    indexScroll.scrollTo({
      top: 0,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  };
  function refresh() {
    if (!dialog.open) return;
    dialog.dataset.step = 'groups';
    renderIndex(getPosition(), true);
  }
  direction.onclick = () => {
    directions.set(sortControl.value, direction.value === 'desc' ? 'asc' : 'desc');
    refresh();
  };
  for (const select of dialog.querySelectorAll('.catalogControls select'))
    select.addEventListener('change', refresh);
  search.addEventListener('input', (event) => {
    if (!event.isComposing) refresh();
  });
  search.addEventListener('compositionend', refresh);
  return { setData, openEvent };
}
