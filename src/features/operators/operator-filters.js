import { activityReleaseDate } from '../catalog/activity-calendar.js';
import { chapterTypeLabels } from '../catalog/catalog-groups.js';
import { operatorMaterials } from './operator-directory.js';
import { createIcon, setSortDirection } from '../../lib/ui-controls.js';
import { directoryMatcher } from '../../lib/directory-search.js';

const collator = new Intl.Collator('zh-CN', { numeric: true });
const modeRules = {
  category: '同类满足任一项，不同类别同时满足。',
  intersection: '同时满足每一个已选标签。',
  union: '满足任意一个已选标签。',
  difference: '保留指定标签，排除命中其他标签的干员。',
};
const sortOptions = [
  ['initial', '拼音首字母'],
  ['opening', '剧情开放时间'],
  ['operatorRelease', '干员实装日期'],
  ['count', '关联人数'],
];

const materialInitials = { 档案: 'D', 模组: 'M', 秘录: 'M' };

function facetValues(operator, facet) {
  return facet === 'materials' ? operatorMaterials(operator) : (operator[facet] ?? []);
}

export function matchesOperatorTags(operator, selected, mode = 'category', base) {
  if (mode === 'category') {
    for (const [facet, values] of selected) {
      if (values.size && !facetValues(operator, facet).some((value) => values.has(value)))
        return false;
    }
    return true;
  }

  const tags = [...selected].flatMap(([facet, values]) =>
    [...values].map((value) => ({ facet, value })),
  );
  if (!tags.length) return true;
  const matches = ({ facet, value }) => facetValues(operator, facet).includes(value);
  if (mode === 'intersection') return tags.every(matches);
  if (mode === 'union') return tags.some(matches);
  const included =
    tags.find((tag) => tag.facet === base?.facet && tag.value === base?.value) ?? tags[0];
  return matches(included) && tags.every((tag) => tag === included || !matches(tag));
}

function yearOptions(byYear) {
  const years = [...byYear].sort(([a], [b]) => collator.compare(b, a)).map(([, year]) => year);
  return [
    { id: 'all', label: '所有年份', choices: years.flatMap(({ choices }) => choices) },
    ...years,
  ];
}

export function buildOperatorFacet(facet, operators, events, initials = {}) {
  if (facet === 'materials') initials = materialInitials;
  const associations = new Map();
  for (const operator of operators) {
    for (const value of new Set(facetValues(operator, facet))) {
      if (!associations.has(value)) associations.set(value, { operatorCount: 0 });
      const entry = associations.get(value);
      entry.operatorCount++;
      if (!operator.releaseDate || operator.releaseDate < (entry.latestOperatorRelease ?? ''))
        continue;
      if (operator.releaseDate !== entry.latestOperatorRelease) {
        entry.latestOperatorRelease = operator.releaseDate;
        entry.latestOperatorNames = new Set();
      }
      if (operator.name) entry.latestOperatorNames.add(operator.name);
    }
  }
  const tag = (value, label) => ({
    ...associations.get(value),
    facet,
    value,
    label,
    initial: Object.hasOwn(initials, label) ? initials[label] : '',
  });
  if (facet !== 'storyEvents') {
    return {
      choices: [...associations.keys()].map((value) => tag(value, value)),
      types: [],
      years: [],
    };
  }

  const byType = new Map();
  const allYears = new Map();
  const choices = [];
  for (const event of events) {
    if (!associations.has(event.id) || !event.name) continue;
    const type = event.type || 'NONE';
    const typeLabel = chapterTypeLabels[type] ?? '其他';
    const release = activityReleaseDate(event.startTime);
    const year = release?.year ?? '';
    const yearLabel = year ? `${year} 年` : '未注明开放年份';
    const choice = {
      ...tag(event.id, event.name),
      openingTime: release ? event.startTime : null,
      openingDetail: release ? `${typeLabel} · ${year}-${release.date}` : null,
      detail: `${typeLabel} · ${yearLabel}`,
    };
    if (!byType.has(type)) byType.set(type, new Map());
    for (const years of [allYears, byType.get(type)]) {
      if (!years.has(year))
        years.set(year, { id: year || 'undated', label: yearLabel, choices: [] });
      years.get(year).choices.push(choice);
    }
    choices.push(choice);
  }
  const types = [...byType].map(([id, byYear]) => ({
    id,
    label: chapterTypeLabels[id] ?? '其他',
    years: yearOptions(byYear),
  }));
  const typeOrder = Object.keys(chapterTypeLabels);
  types.sort((a, b) => {
    const order = (id) => (typeOrder.includes(id) ? typeOrder.indexOf(id) : typeOrder.length);
    return order(a.id) - order(b.id) || collator.compare(a.label, b.label);
  });
  return { choices, types, years: yearOptions(allYears) };
}

export function operatorFacetYears(model, type) {
  if (!type) return model.years;
  return model.types.find(({ id }) => id === type)?.years ?? [];
}

export function filterOperatorFacetChoices(model, { type, year, query = '' } = {}) {
  let choices = model.choices;
  if (model.types.length) {
    const years = operatorFacetYears(model, type);
    choices = years.find(({ id }) => id === (year || 'all'))?.choices ?? [];
  }
  const matches = directoryMatcher(query);
  return choices.filter((tag) => matches(tag.label, tag.detail, tag.openingDetail, tag.initial));
}

export function sortOperatorFacetChoices(choices, orderBy, direction) {
  const key = {
    initial: 'initial',
    opening: 'openingTime',
    operatorRelease: 'latestOperatorRelease',
    count: 'operatorCount',
  }[orderBy];
  const sign = direction === 'asc' ? 1 : -1;
  return choices.slice().sort((a, b) => {
    const left = a[key] ?? '';
    const right = b[key] ?? '';
    if (left === '' && right !== '') return 1;
    if (right === '' && left !== '') return -1;
    if (left !== right) return left < right ? -sign : sign;
    if (orderBy !== 'initial' && a.operatorCount !== b.operatorCount)
      return b.operatorCount - a.operatorCount;
    const byName = collator.compare(a.label, b.label) || collator.compare(a.value, b.value);
    return orderBy === 'initial' ? sign * byName : byName;
  });
}

function tagDetail(tag, orderBy) {
  if (orderBy === 'opening') return tag.openingDetail ?? tag.detail;
  const note = {
    initial: tag.initial,
    count: `${tag.operatorCount} 位干员`,
    operatorRelease: tag.latestOperatorRelease
      ? `最新实装 ${tag.latestOperatorRelease}`
      : '实装日期未收录',
  }[orderBy];
  return [tag.detail, note].filter(Boolean).join(' · ');
}

export function operatorFacetPages(rowHeights, availableHeight) {
  const pages = [];
  let start = 0;
  let height = 0;
  for (const [index, rowHeight] of rowHeights.entries()) {
    if (index > start && height + rowHeight > availableHeight) {
      pages.push({ start, end: index });
      start = index;
      height = 0;
    }
    height += rowHeight;
  }
  if (start < rowHeights.length) pages.push({ start, end: rowHeights.length });
  return pages;
}

const choiceKey = ({ facet, value }) => `${facet}:${value}`;

export function initOperatorFilters({
  panel,
  toggle,
  tags,
  clear,
  summary,
  rosterQuery,
  onChange,
}) {
  const inside = (id) => panel.querySelector(`#${id}`);
  const heading = inside('operatorFacetTitle');
  const nav = [...panel.querySelectorAll('[data-operator-facet]')];
  const labels = new Map(
    nav.map((button) => [button.dataset.operatorFacet, button.querySelector('strong').textContent]),
  );
  const mode = inside('operatorFilterMode');
  const base = inside('operatorDifferenceBase');
  const selectedList = inside('operatorFilterSelection');
  const keyword = inside('operatorFilterKeyword');
  const query = inside('operatorFacetQuery');
  const type = inside('operatorFacetType');
  const year = inside('operatorFacetYear');
  const orderBy = inside('operatorFacetOrderBy');
  const direction = inside('operatorFacetDirection');
  const releaseNote = inside('operatorFacetReleaseNote');
  const stage = inside('operatorFacetStage');
  const optionList = inside('operatorFacetValues');
  const tagList = inside('operatorFacetList');
  const pager = inside('operatorFacetPager');
  const pageStatus = inside('operatorFacetPage');
  const previous = inside('operatorFacetPrevious');
  const next = inside('operatorFacetNext');
  const closeButton = inside('operatorFiltersClose');
  const selected = new Map();
  const models = new Map();
  const choiceButtons = new Map();
  const preferences = new Map();
  let facet;
  let rows = [];
  let pages = [];
  let page = 0;
  let resizeFrame;
  let selectedByFacet = new Map();

  function labelOf(tag) {
    return `${labels.get(tag.facet)} · ${tag.label}`;
  }

  function renderChips(list) {
    list.replaceChildren(
      ...[...selected].map(([key, tag]) => {
        const row = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'uiButton';
        button.setAttribute('aria-label', `移除筛选 ${labelOf(tag)}`);
        const label = document.createElement('span');
        if (mode.value === 'difference' && selected.size > 1) {
          label.textContent = `${base.value === key ? '保留' : '排除'} · ${tag.label}`;
        } else {
          const category = document.createElement('span');
          category.className = 'operatorChipFacet';
          category.textContent = `${labels.get(tag.facet)} · `;
          label.append(category, tag.label);
        }
        button.title = labelOf(tag);
        button.append(label, createIcon('x'));
        button.onclick = () => {
          const index = [...list.children].indexOf(row);
          selected.delete(key);
          syncSelection();
          const neighbor = list.children[Math.min(index, list.children.length - 1)];
          (neighbor?.firstElementChild ?? (list === selectedList ? mode : toggle)).focus({
            preventScroll: true,
          });
        };
        row.append(button);
        return row;
      }),
    );
  }

  function updateCategoryCounts() {
    for (const button of nav) {
      const key = button.dataset.operatorFacet;
      const count = selectedByFacet.get(key)?.size ?? 0;
      const available = models.get(key).choices.length;
      button.toggleAttribute('data-selected', count > 0);
      const status = count ? `已选 ${count} 项` : `${available} 项`;
      button.querySelector('[data-facet-count]').textContent = status;
      button.setAttribute('aria-label', `${labels.get(key)}，${status}`);
    }
  }

  function updateChoice(button, tag) {
    const active = selected.has(choiceKey(tag));
    if (button.getAttribute('aria-pressed') === String(active)) return;
    button.setAttribute('aria-pressed', String(active));
    button.lastElementChild.replaceWith(createIcon(active ? 'check' : 'plus'));
  }

  function syncSelection() {
    selectedByFacet = new Map();
    for (const { facet, value } of selected.values()) {
      if (!selectedByFacet.has(facet)) selectedByFacet.set(facet, new Set());
      selectedByFacet.get(facet).add(value);
    }
    const previousBase = base.value;
    base.replaceChildren(...[...selected].map(([key, tag]) => new Option(labelOf(tag), key)));
    if (selected.has(previousBase)) base.value = previousBase;
    inside('operatorDifferenceBaseLabel').hidden = mode.value !== 'difference' || selected.size < 2;
    inside('operatorFilterRule').textContent = modeRules[mode.value];
    inside('operatorFilterPicked').hidden =
      tags.hidden =
      clear.hidden =
      summary.hidden =
        !selected.size;
    inside('operatorPickedCount').textContent = `已选 ${selected.size} 项`;
    summary.textContent = `${mode.selectedOptions[0].textContent} · ${selected.size} 个标签`;
    renderChips(tags);
    renderChips(selectedList);
    for (const [button, tag] of choiceButtons) updateChoice(button, tag);
    updateCategoryCounts();
    onChange();
  }

  function showPage() {
    const { start, end } = pages[page] ?? { start: 0, end: 0 };
    for (const [index, row] of rows.entries()) row.hidden = index < start || index >= end;
    pager.hidden = pages.length < 2;
    pageStatus.value = String(page);
    tagList.scrollTop = 0;
    previous.disabled = page === 0;
    next.disabled = page >= pages.length - 1;
  }

  function fitPages() {
    if (!tagList.getClientRects().length) return;

    const focused = rows.findIndex((row) => row.contains(document.activeElement));
    const anchor = focused < 0 ? (pages[page]?.start ?? 0) : focused;
    for (const row of rows) row.hidden = false;
    const heights = rows.map((row) => row.getBoundingClientRect().height);
    const { paddingTop, paddingBottom, overflowY } = getComputedStyle(tagList);
    const padding = parseFloat(paddingTop) + parseFloat(paddingBottom);
    if (overflowY === 'visible') {
      // Short screens scroll the whole dialog, so size pages against the viewport.
      pages = operatorFacetPages(heights, Math.max(360, panel.clientHeight));
    } else {
      const split = () =>
        operatorFacetPages(heights, tagList.getBoundingClientRect().height - padding);
      pager.hidden = true;
      pages = split();
      if (pages.length > 1) {
        pager.hidden = false;
        pages = split();
      }
    }
    if (pageStatus.options.length !== pages.length) {
      pageStatus.replaceChildren(
        ...pages.map((_, i) => new Option(`第 ${i + 1} / ${pages.length} 页`, i)),
      );
    }
    page = Math.max(
      0,
      pages.findIndex(({ end }) => anchor < end),
    );
    showPage();
  }

  function renderValues() {
    const visible = filterOperatorFacetChoices(models.get(facet), {
      query: query.value,
      type: type.value,
      year: year.value,
    });
    const order = orderBy.value;
    const labels =
      order === 'initial'
        ? ['A–Z', 'Z–A']
        : order === 'count'
          ? ['最少', '最多']
          : ['最早', '最新'];
    setSortDirection(direction, direction.value, labels);
    inside('operatorFacetCount').textContent = `${visible.length} 项`;
    releaseNote.hidden = order !== 'operatorRelease';
    choiceButtons.clear();
    rows = sortOperatorFacetChoices(visible, order, direction.value).map((tag) => {
      const row = document.createElement('li');
      const button = document.createElement('button');
      const label = document.createElement('span');
      const title = document.createElement('strong');
      button.className = 'catalogGroup';
      button.type = 'button';
      label.className = 'catalogGroupLabel';
      title.textContent = tag.label;
      label.append(title);
      const detail = tagDetail(tag, order);
      if (detail) {
        const metadata = document.createElement('span');
        metadata.className = 'catalogGroupKind';
        metadata.textContent = detail;
        const names = order === 'operatorRelease' && tag.latestOperatorNames;
        if (names?.size) {
          const operators = document.createElement('span');
          operators.className = 'operatorReleaseNames';
          operators.textContent = `· ${[...names].sort(collator.compare).join('、')}`;
          metadata.append(' ', operators);
        }
        label.append(metadata);
      }
      const key = choiceKey(tag);
      const active = selected.has(key);
      button.setAttribute('aria-pressed', String(active));
      button.append(label, createIcon(active ? 'check' : 'plus'));
      button.onclick = () => {
        const adding = !selected.delete(key);
        if (adding) selected.set(key, tag);
        syncSelection();
        if (adding) selectedList.scrollLeft = selectedList.scrollWidth;
      };
      choiceButtons.set(button, tag);
      row.append(button);
      return row;
    });
    optionList.replaceChildren(...rows);
    inside('operatorFacetEmpty').hidden = Boolean(rows.length);
    pages = [];
    page = 0;
    fitPages();
  }

  function updateYears(preferredYear = year.value) {
    const years = operatorFacetYears(models.get(facet), type.value);
    year.replaceChildren(...years.map(({ id, label }) => new Option(label, id)));
    year.hidden = !years.length;
    if (years.some(({ id }) => id === preferredYear)) year.value = preferredYear;
    renderValues();
  }

  function goToPage(index) {
    page = index;
    showPage();
    if (panel.scrollHeight > panel.clientHeight) tagList.scrollIntoView({ block: 'start' });
    if (previous.disabled && document.activeElement === previous)
      next.focus({ preventScroll: true });
    if (next.disabled && document.activeElement === next) previous.focus({ preventScroll: true });
  }

  function chooseFacet(button) {
    const next = button.dataset.operatorFacet;
    if (facet === next) return;
    if (facet) {
      preferences.set(facet, {
        query: query.value,
        type: type.value,
        year: year.value,
        orderBy: orderBy.value,
        direction: direction.value,
      });
    }
    facet = next;
    const saved = preferences.get(facet);
    query.value = saved?.query ?? '';
    query.placeholder = `搜索${labels.get(facet)}`;
    heading.textContent = labels.get(facet);
    for (const item of nav) item.removeAttribute('aria-current');
    button.setAttribute('aria-current', 'true');
    const { types } = models.get(facet);
    type.replaceChildren(
      new Option('全部类型', ''),
      ...types.map(({ id, label }) => new Option(label, id)),
    );
    type.hidden = !types.length;
    type.value = saved?.type ?? '';
    const sortChoices = sortOptions.filter(([value]) => value !== 'opening' || types.length);
    orderBy.replaceChildren(...sortChoices.map(([value, label]) => new Option(label, value)));
    orderBy.value = saved?.orderBy ?? (types.length ? 'opening' : 'count');
    direction.value = saved?.direction ?? 'desc';
    updateYears(saved?.year ?? 'all');
  }

  function close(restoreFocus = true) {
    if (!panel.open) return;
    panel.close();
    toggle.setAttribute('aria-expanded', 'false');
    if (restoreFocus) toggle.focus({ preventScroll: true });
  }

  for (const button of nav) button.onclick = () => chooseFacet(button);
  toggle.onclick = () => {
    panel.showModal();
    fitPages();
    toggle.setAttribute('aria-expanded', 'true');
    closeButton.focus({ preventScroll: true });
  };
  closeButton.onclick = () => close();
  panel.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  });
  query.addEventListener('input', (event) => {
    if (!event.isComposing) renderValues();
  });
  query.addEventListener('compositionend', renderValues);
  query.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.isComposing) return;
    event.preventDefault();
    close();
  });
  type.onchange = () => updateYears();
  year.onchange = renderValues;
  inside('operatorFacetClear').onclick = () => {
    query.value = '';
    type.value = '';
    updateYears('all');
    query.focus({ preventScroll: true });
  };
  orderBy.onchange = () => {
    direction.value = orderBy.value === 'initial' ? 'asc' : 'desc';
    renderValues();
  };
  direction.onclick = () => {
    direction.value = direction.value === 'asc' ? 'desc' : 'asc';
    renderValues();
  };
  pageStatus.onchange = () => goToPage(Number(pageStatus.value));
  previous.onclick = () => goToPage(page - 1);
  next.onclick = () => goToPage(page + 1);
  mode.onchange = syncSelection;
  base.onchange = syncSelection;
  keyword.onclick = () => {
    rosterQuery.value = '';
    onChange();
    mode.focus({ preventScroll: true });
  };
  for (const button of [clear, inside('operatorFilterReset')]) {
    button.onclick = () => {
      selected.clear();
      syncSelection();
      (panel.open ? mode : toggle).focus({ preventScroll: true });
    };
  }

  function queuePageFit() {
    if (resizeFrame !== undefined || !panel.open) return;
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = undefined;
      fitPages();
    });
  }

  const resize = new ResizeObserver(queuePageFit);
  resize.observe(panel);
  resize.observe(stage);
  resize.observe(heading.closest('.catalogStageHeading'));
  document.fonts?.addEventListener('loadingdone', queuePageFit);

  return {
    close,
    reset() {
      selected.clear();
      mode.value = 'category';
      syncSelection();
    },
    setData(operators, events, initials) {
      for (const button of nav) {
        const key = button.dataset.operatorFacet;
        const model = buildOperatorFacet(key, operators, events, initials);
        models.set(key, model);
        button.hidden = !model.choices.length;
      }
      facet = undefined;
      const first = nav.find((button) => !button.hidden);
      toggle.hidden = !first;
      if (first) chooseFacet(first);
      updateCategoryCounts();
    },
    setResultCount(count) {
      const status = inside('operatorFilterMatchCount');
      status.textContent = `匹配 ${count} 位`;
      status.toggleAttribute('data-empty', !count);
      const queryText = rosterQuery.value.trim();
      keyword.hidden = !queryText;
      keyword.querySelector('span').textContent = `名单搜索 · ${queryText}`;
      keyword.setAttribute('aria-label', `清除名单搜索「${queryText}」`);
    },
    matches: (operator) =>
      matchesOperatorTags(operator, selectedByFacet, mode.value, selected.get(base.value)),
  };
}
