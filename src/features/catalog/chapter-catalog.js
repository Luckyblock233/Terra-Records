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
import { createIcon, decorateDisclosure, setSortDirection } from '../../lib/ui-controls.js';

const $ = (id) => document.getElementById(id);
function make(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function revealIn(scroller, target) {
  if (!target || !scroller.contains(target) || !scroller.clientHeight) return;
  const frame = scroller.getBoundingClientRect();
  const row = target.getBoundingClientRect();
  if (row.top < frame.top || row.bottom > frame.bottom)
    scroller.scrollTop += row.top - frame.top - (frame.height - row.height) / 2;
}

export function initChapterCatalog({
  getPosition,
  onSelect,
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
  let opener = trigger;
  let indexReturnScroll = 0;

  function choose(id, index) {
    const position = getPosition();
    dialog.close();
    if (id === position.chapterId && index === undefined) return;
    onSelect(id, index);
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

  function chapterRow(entry, isCurrent) {
    const { chapter, index, label, reference } = entry;
    const row = make('li', 'catalogEntry');
    const button = make('button', 'catalogChapter');
    button.type = 'button';
    const fallback = chapterTypeLabels[chapter.type] ?? chapter.type;
    const code = label || chapter.code || chapter.tag || fallback;
    const metadata = label
      ? [chapter.code, eventsById.get(chapter.eventId)?.name, chapter.tag]
      : [chapter.tag !== code && (chapter.tag || fallback)];
    const description = make('span', 'catalogChapterTitle', chapter.title);
    const descriptionMeta = metadata.filter(Boolean).join(' · ');
    const inlineMeta = !label && descriptionMeta.length <= 6;
    if (!inlineMeta && descriptionMeta)
      description.append(make('small', 'catalogChapterMeta', descriptionMeta));
    const marker = make('span', 'catalogChapterMarker', isCurrent ? '在读' : '');
    if (!isCurrent) marker.append(createIcon('chevron-right'));
    marker.setAttribute('aria-hidden', 'true');
    button.append(make('span', 'catalogChapterCode', code), description);
    if (inlineMeta && descriptionMeta)
      button.append(make('span', 'catalogChapterMeta', descriptionMeta));
    button.append(marker);
    if (isCurrent) button.setAttribute('aria-current', 'true');
    button.onclick = () => choose(chapter.id, index);
    row.append(button);
    if (typeof reference?.url === 'string' && reference.url.startsWith('https://')) {
      const link = make('a', 'chronologyReference uiLink', '年表参考');
      link.append(createIcon('external-link'));
      link.href = reference.url;
      link.title = reference.title;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      row.append(link);
    }
    return row;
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
    const amount = group?.entries.length ?? 0;
    count.textContent = amount
      ? `${amount} ${group.entries[0].index === undefined ? '篇' : '条纪年定位'}`
      : '';
    count.hidden = !count.textContent;
    if (group?.entries.length) {
      const ledger = make('ol', 'catalogLedger');
      const related = group.entries.filter(({ chapter }) => chapter.id === position.chapterId);
      const current = related.find(({ index }) => index === position.index) ?? related[0];
      for (const entry of group.entries) ledger.append(chapterRow(entry, entry === current));
      entries.replaceChildren(ledger);
    } else {
      entries.replaceChildren(
        make('p', 'hint', group ? '暂无关联章节。' : '试试其他关键词或筛选条件。'),
      );
    }
    scroll.scrollTop = 0;
    revealIn(scroll, entries.querySelector('[aria-current]'));
  }

  function openGroup(group, button, position, moveFocus) {
    indexReturnScroll = indexScroll.scrollTop;
    dialog.dataset.step = 'chapters';
    showGroup(group, button, position);
    if (moveFocus || narrow.matches) title.focus({ preventScroll: true });
  }

  function showReadingGroup() {
    const position = getPosition();
    const chapter = chaptersById.get(position.chapterId);
    const event = eventsById.get(chapter?.eventId);
    if (!event) return;
    const chapters = chaptersByEvent.get(event.id).filter(({ id }) => !recordIds.has(id));
    const group = catalogEventGroup(event, chapters);
    openGroup(group, readingShortcut, position, true);
  }
  readingShortcut.onclick = showReadingGroup;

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

  function openCatalog(source) {
    if (!catalog || dialog.open) return;
    opener = source;
    const position = getPosition();
    const chapter = chaptersById.get(position.chapterId);
    const event = eventsById.get(chapter?.eventId);
    const readingGroupOnly = source === railGroup && Boolean(event);
    dialog.dataset.scope = readingGroupOnly ? 'reading-group' : 'all';
    dialog.dataset.step = 'groups';
    $('chapterPanelTitle').textContent = readingGroupOnly ? '当前篇章目录' : '章节目录';
    dialog.showModal();
    opener.setAttribute('aria-expanded', 'true');
    readingShortcut.hidden = !event || recordIds.has(chapter.id);
    if (event) {
      $('catalogCurrentMeta').textContent = `在读 · ${event.name}`;
      $('catalogCurrentTitle').textContent = chapter.title;
    }
    if (readingGroupOnly) {
      showReadingGroup();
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
    } else revealIn(indexScroll, selectedButton);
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
  return { setData };
}
